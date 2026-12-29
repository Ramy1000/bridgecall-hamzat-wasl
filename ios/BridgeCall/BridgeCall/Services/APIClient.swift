import Foundation

enum APIError: LocalizedError {
    case invalidURL
    case badStatus(Int, String)
    case decodingFailed

    var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "عنوان السيرفر غير صالح."
        case let .badStatus(code, message):
            return "خطأ من السيرفر (\(code)): \(message)"
        case .decodingFailed:
            return "تعذرت قراءة استجابة السيرفر."
        }
    }
}

final class APIClient {
    var baseURLString: String
    var apiKey: String = ""
    private let session: URLSession
    private var webSocketTask: URLSessionWebSocketTask?

    init(baseURLString: String = "http://localhost:8080") {
        self.baseURLString = baseURLString
        self.session = URLSession(configuration: .default)
    }

    private func makeURL(path: String, query: [URLQueryItem] = []) throws -> URL {
        let trimmed = baseURLString.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard var components = URLComponents(string: trimmed + path) else {
            throw APIError.invalidURL
        }
        if !query.isEmpty {
            components.queryItems = query
        }
        guard let url = components.url else { throw APIError.invalidURL }
        return url
    }

    private func makeRequest(url: URL, method: String = "GET", body: Encodable? = nil) throws -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !apiKey.isEmpty {
            req.setValue(apiKey, forHTTPHeaderField: "X-API-Key")
        }
        if let body {
            req.httpBody = try JSONEncoder().encode(body)
        }
        return req
    }

    private func send<T: Decodable>(_ req: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw APIError.decodingFailed
        }
        guard (200...299).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? "Unknown error"
            throw APIError.badStatus(http.statusCode, text)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    func fetchHealth() async throws -> HealthResponse {
        let url = try makeURL(path: "/api/health")
        return try await send(makeRequest(url: url))
    }

    func listCalls(query: String = "") async throws -> [CallSession] {
        var items: [URLQueryItem] = []
        if !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
        let url = try makeURL(path: "/api/calls", query: items)
        let res: CallsListResponse = try await send(makeRequest(url: url))
        return res.calls
    }

    func getCall(id: String) async throws -> CallEnvelope {
        let url = try makeURL(path: "/api/calls/\(id)")
        return try await send(makeRequest(url: url))
    }

    func createCall(
        title: String,
        mode: SessionMode,
        remotePhone: String?,
        sourceLang: String,
        targetLang: String
    ) async throws -> CallEnvelope {
        struct Payload: Encodable {
            let title: String
            let mode: String
            let remotePhone: String?
            let sourceLang: String
            let targetLang: String
        }
        let url = try makeURL(path: "/api/calls")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(
            title: title,
            mode: mode.rawValue,
            remotePhone: remotePhone?.isEmpty == true ? nil : remotePhone,
            sourceLang: sourceLang,
            targetLang: targetLang
        )))
    }

    func acknowledgeConsent(callId: String, languages: [String]) async throws -> CallEnvelope {
        struct Payload: Encodable { let languages: [String] }
        let url = try makeURL(path: "/api/calls/\(callId)/consent/acknowledge")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(languages: languages)))
    }

    func startRecording(callId: String, announcedLanguages: [String]) async throws -> CallEnvelope {
        struct Consent: Encodable {
            let announced: Bool
            let languages: [String]
        }
        struct Payload: Encodable { let consent: Consent }
        let url = try makeURL(path: "/api/calls/\(callId)/recording/start")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(
            consent: Consent(announced: true, languages: announcedLanguages)
        )))
    }

    func stopRecording(callId: String, durationSeconds: Int) async throws -> CallEnvelope {
        struct Payload: Encodable { let durationSeconds: Int }
        let url = try makeURL(path: "/api/calls/\(callId)/recording/stop")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(durationSeconds: durationSeconds)))
    }

    func updateCallFlags(
        callId: String,
        sourceTranslateEnabled: Bool? = nil,
        targetTranslateEnabled: Bool? = nil,
        sourceLang: String? = nil,
        targetLang: String? = nil
    ) async throws -> CallEnvelope {
        struct Payload: Encodable {
            let sourceTranslateEnabled: Bool?
            let targetTranslateEnabled: Bool?
            let sourceLang: String?
            let targetLang: String?
        }
        let url = try makeURL(path: "/api/calls/\(callId)")
        return try await send(makeRequest(url: url, method: "PATCH", body: Payload(
            sourceTranslateEnabled: sourceTranslateEnabled,
            targetTranslateEnabled: targetTranslateEnabled,
            sourceLang: sourceLang,
            targetLang: targetLang
        )))
    }

    func sendUtterance(
        callId: String,
        speaker: String,
        text: String,
        originalLang: String,
        targetLang: String,
        forceTranslate: Bool? = nil
    ) async throws -> UtteranceResponse {
        struct Payload: Encodable {
            let speaker: String
            let text: String
            let originalLang: String
            let targetLang: String
            let forceTranslate: Bool?
        }
        let url = try makeURL(path: "/api/calls/\(callId)/utterance")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(
            speaker: speaker,
            text: text,
            originalLang: originalLang,
            targetLang: targetLang,
            forceTranslate: forceTranslate
        )))
    }

    func translate(text: String, sourceLang: String, targetLang: String) async throws -> TranslationResponse {
        struct Payload: Encodable {
            let text: String
            let sourceLang: String
            let targetLang: String
        }
        let url = try makeURL(path: "/api/translate")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(
            text: text,
            sourceLang: sourceLang,
            targetLang: targetLang
        )))
    }

    func uploadAudio(callId: String, fileURL: URL) async throws {
        let data = try Data(contentsOf: fileURL)
        struct Payload: Encodable {
            let audioBase64: String
            let mimeType: String
        }
        let url = try makeURL(path: "/api/calls/\(callId)/audio")
        let req = try makeRequest(url: url, method: "POST", body: Payload(
            audioBase64: data.base64EncodedString(),
            mimeType: "audio/mp4"
        ))
        let (respData, response) = try await session.data(for: req)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let text = String(data: respData, encoding: .utf8) ?? "Upload failed"
            throw APIError.badStatus(http.statusCode, text)
        }
    }

    func deleteCall(id: String) async throws {
        let url = try makeURL(path: "/api/calls/\(id)")
        let (respData, response) = try await session.data(for: makeRequest(url: url, method: "DELETE"))
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let text = String(data: respData, encoding: .utf8) ?? "Delete failed"
            throw APIError.badStatus(http.statusCode, text)
        }
    }

    func listContacts(query: String = "") async throws -> [ContactRecord] {
        var items: [URLQueryItem] = []
        if !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
        let url = try makeURL(path: "/api/contacts", query: items)
        let res: ContactsResponse = try await send(makeRequest(url: url))
        return res.contacts
    }

    func createContact(name: String, phone: String, preferredLang: String, notes: String = "") async throws -> ContactRecord {
        struct Payload: Encodable {
            let name: String
            let phone: String
            let preferredLang: String
            let notes: String
        }
        struct Envelope: Decodable { let contact: ContactRecord }
        let url = try makeURL(path: "/api/contacts")
        let res: Envelope = try await send(makeRequest(url: url, method: "POST", body: Payload(
            name: name, phone: phone, preferredLang: preferredLang, notes: notes
        )))
        return res.contact
    }

    func deleteContact(id: String) async throws {
        let url = try makeURL(path: "/api/contacts/\(id)")
        let (respData, response) = try await session.data(for: makeRequest(url: url, method: "DELETE"))
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let text = String(data: respData, encoding: .utf8) ?? "Delete contact failed"
            throw APIError.badStatus(http.statusCode, text)
        }
    }

    func summarizeCall(id: String, outputLang: String) async throws -> SummaryResponse {
        struct Payload: Encodable { let outputLang: String }
        let url = try makeURL(path: "/api/calls/\(id)/summarize")
        return try await send(makeRequest(url: url, method: "POST", body: Payload(outputLang: outputLang)))
    }

    func audioStreamURL(for call: CallSession) -> URL? {
        guard let relative = call.audioUrl else { return nil }
        return try? makeURL(path: relative)
    }

    func exportURL(callId: String, format: String = "txt") -> URL? {
        try? makeURL(path: "/api/calls/\(callId)/export", query: [URLQueryItem(name: "format", value: format)])
    }

    func connectLiveCaptions(callId: String, onSegment: @escaping (TranscriptSegment) -> Void) {
        disconnectLiveCaptions()
        let wsBase = baseURLString
            .replacingOccurrences(of: "https://", with: "wss://")
            .replacingOccurrences(of: "http://", with: "ws://")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard let url = URL(string: "\(wsBase)/ws/calls/\(callId)") else { return }

        let task = session.webSocketTask(with: url)
        self.webSocketTask = task
        task.resume()
        receiveNext(task: task, onSegment: onSegment)
    }

    private func receiveNext(task: URLSessionWebSocketTask, onSegment: @escaping (TranscriptSegment) -> Void) {
        task.receive { [weak self] result in
            guard case .success(let message) = result else { return }
            if case .string(let jsonString) = message,
               let data = jsonString.data(using: .utf8),
               let wrapper = try? JSONDecoder().decode(WSSegmentEnvelope.self, from: data),
               wrapper.type == "transcript_segment",
               let seg = wrapper.segment {
                DispatchQueue.main.async { onSegment(seg) }
            }
            self?.receiveNext(task: task, onSegment: onSegment)
        }
    }

    func disconnectLiveCaptions() {
        webSocketTask?.cancel(with: .goingAway, reason: nil)
        webSocketTask = nil
    }

    private struct WSSegmentEnvelope: Decodable {
        let type: String
        let segment: TranscriptSegment?
    }
}
