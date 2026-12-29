import Foundation
import SwiftUI

@MainActor
final class BridgeViewModel: ObservableObject {
    @Published var sourceLanguage: BridgeLanguage = BridgeLanguage.byCode("ar")
    @Published var targetLanguage: BridgeLanguage = BridgeLanguage.byCode("ja")
    @Published var serverURL: String {
        didSet {
            api.baseURLString = serverURL
            UserDefaults.standard.set(serverURL, forKey: "bridgecall.serverURL")
        }
    }

    @Published var isConnected = false
    @Published var providerStatus: ProviderStatus?
    @Published var calls: [CallSession] = []
    @Published var contacts: [ContactRecord] = []
    @Published var activeCall: CallSession?
    @Published var activeSegments: [TranscriptSegment] = []
    @Published var faceToFaceSegments: [TranscriptSegment] = []
    @Published var searchQuery = ""
    @Published var isBusy = false
    @Published var alertMessage: String?

    @Published var flipPartnerSide = true
    @Published var autoSpeakTranslations = true
    @Published var speechRate: Float = 0.50

    let api: APIClient
    let speech = SpeechBridgeService()
    let recorder = CallRecorderService()
    let callKit = CallKitManager()

    init() {
        let saved = UserDefaults.standard.string(forKey: "bridgecall.serverURL") ?? "http://localhost:8080"
        self.serverURL = saved
        self.api = APIClient(baseURLString: saved)
    }

    func bootstrap() async {
        await refreshHealth()
        await refreshCalls()
        await refreshContacts()
    }

    func refreshContacts() async {
        if let list = try? await api.listContacts() {
            contacts = list
        }
    }

    func regenerateSummary(for call: CallSession) async -> CallSession? {
        do {
            let res = try await api.summarizeCall(id: call.id, outputLang: call.sourceLang)
            await refreshCalls()
            return res.call
        } catch {
            alertMessage = error.localizedDescription
            return nil
        }
    }

    func refreshHealth() async {
        do {
            let health = try await api.fetchHealth()
            providerStatus = health.providers
            isConnected = true
        } catch {
            isConnected = false
        }
    }

    func refreshCalls() async {
        do {
            calls = try await api.listCalls(query: searchQuery)
            isConnected = true
        } catch {
            isConnected = false
        }
    }

    func swapLanguages() {
        let tmp = sourceLanguage
        sourceLanguage = targetLanguage
        targetLanguage = tmp
    }

    func detectLanguage(forPhone phone: String) {
        if let detected = BridgeLanguage.detect(fromPhone: phone) {
            targetLanguage = detected
        }
    }

    func startLiveCall(remotePhone: String, title: String) async {
        isBusy = true
        defer { isBusy = false }
        do {
            let cleanTitle = title.isEmpty ? "مكالمة مع \(remotePhone.isEmpty ? targetLanguage.englishName : remotePhone)" : title
            let envelope = try await api.createCall(
                title: cleanTitle,
                mode: .call,
                remotePhone: remotePhone,
                sourceLang: sourceLanguage.code,
                targetLang: targetLanguage.code
            )
            activeCall = envelope.call
            activeSegments = envelope.call.segments ?? []

            api.connectLiveCaptions(callId: envelope.call.id) { [weak self] seg in
                guard let self else { return }
                if !self.activeSegments.contains(where: { $0.id == seg.id }) {
                    self.activeSegments.append(seg)
                }
            }

            if !remotePhone.isEmpty {
                callKit.startOutgoingCall(handle: remotePhone, displayName: cleanTitle)
            }
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    /// Plays the upfront recording notice in BOTH participants' languages, then starts recording.
    func announceConsentAndStartRecording() async {
        guard let call = activeCall else { return }
        isBusy = true
        defer { isBusy = false }

        let langs = Array(Set([call.sourceLang, call.targetLang])).map { BridgeLanguage.byCode($0) }
        await speech.announceConsent(in: langs)

        do {
            let ack = try await api.acknowledgeConsent(callId: call.id, languages: langs.map(\.code))
            let started = try await api.startRecording(callId: call.id, announcedLanguages: langs.map(\.code))
            activeCall = started.call
            activeSegments = ack.call.segments ?? activeSegments
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    func stopActiveCall() async {
        guard let call = activeCall else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let res = try await api.stopRecording(callId: call.id, durationSeconds: max(5, activeSegments.count * 6))
            activeCall = res.call
            api.disconnectLiveCaptions()
            callKit.endCurrentCall()
            await refreshCalls()
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    func toggleTranslate(forSpeaker speaker: String) async {
        guard let call = activeCall else { return }
        do {
            let res = try await api.updateCallFlags(
                callId: call.id,
                sourceTranslateEnabled: speaker == "source" ? !call.sourceTranslateEnabled : nil,
                targetTranslateEnabled: speaker == "target" ? !call.targetTranslateEnabled : nil
            )
            activeCall = res.call
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    func sendCallUtterance(speaker: String, text: String) async {
        guard let call = activeCall, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        let orig = speaker == "source" ? call.sourceLang : call.targetLang
        let tgt = speaker == "source" ? call.targetLang : call.sourceLang
        do {
            let res = try await api.sendUtterance(
                callId: call.id,
                speaker: speaker,
                text: text,
                originalLang: orig,
                targetLang: tgt
            )
            if !activeSegments.contains(where: { $0.id == res.segment.id }) {
                activeSegments.append(res.segment)
            }
            if autoSpeakTranslations, let translated = res.segment.translatedText {
                speech.speak(text: translated, language: BridgeLanguage.byCode(tgt), rate: speechRate)
            }
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    func translateFaceToFace(speaker: String, text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let orig = speaker == "source" ? sourceLanguage : targetLanguage
        let tgt = speaker == "source" ? targetLanguage : sourceLanguage

        do {
            let tr = try await api.translate(text: trimmed, sourceLang: orig.code, targetLang: tgt.code)
            let seg = TranscriptSegment(
                id: UUID().uuidString,
                callId: "face_to_face",
                speaker: speaker,
                originalLang: orig.code,
                originalText: trimmed,
                translatedLang: tgt.code,
                translatedText: tr.translatedText,
                provider: tr.provider,
                timestampMs: faceToFaceSegments.count * 5000,
                createdAt: ISO8601DateFormatter().string(from: Date())
            )
            faceToFaceSegments.append(seg)
            if autoSpeakTranslations {
                speech.speak(text: tr.translatedText, language: tgt, rate: speechRate)
            }
        } catch {
            alertMessage = "تعذر الاتصال بالسيرفر للترجمة: \(error.localizedDescription)"
        }
    }

    func saveFaceToFaceSession() async {
        guard !faceToFaceSegments.isEmpty else { return }
        isBusy = true
        defer { isBusy = false }
        let langs = [sourceLanguage, targetLanguage]
        await speech.announceConsent(in: langs)
        do {
            let env = try await api.createCall(
                title: "لقاء مباشر (\(sourceLanguage.englishName) ⇄ \(targetLanguage.englishName))",
                mode: .faceToFace,
                remotePhone: nil,
                sourceLang: sourceLanguage.code,
                targetLang: targetLanguage.code
            )
            _ = try await api.acknowledgeConsent(callId: env.call.id, languages: langs.map(\.code))
            for seg in faceToFaceSegments {
                _ = try await api.sendUtterance(
                    callId: env.call.id,
                    speaker: seg.speaker,
                    text: seg.originalText,
                    originalLang: seg.originalLang,
                    targetLang: seg.translatedLang ?? targetLanguage.code,
                    forceTranslate: true
                )
            }
            _ = try await api.stopRecording(callId: env.call.id, durationSeconds: max(10, faceToFaceSegments.count * 6))
            await refreshCalls()
        } catch {
            alertMessage = error.localizedDescription
        }
    }

    func deleteCall(_ call: CallSession) async {
        do {
            try await api.deleteCall(id: call.id)
            calls.removeAll { $0.id == call.id }
        } catch {
            alertMessage = error.localizedDescription
        }
    }
}
