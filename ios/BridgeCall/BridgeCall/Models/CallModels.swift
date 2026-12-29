import Foundation

enum SessionMode: String, Codable {
    case call
    case faceToFace = "face_to_face"
    case conference
    case imported

    var label: String {
        switch self {
        case .call: return "مكالمة"
        case .faceToFace: return "لقاء مباشر"
        case .conference: return "دمج مكالمات"
        case .imported: return "مستورد"
        }
    }

    var systemImage: String {
        switch self {
        case .call: return "phone.fill"
        case .faceToFace: return "person.2.wave.2.fill"
        case .conference: return "person.3.fill"
        case .imported: return "square.and.arrow.down.fill"
        }
    }
}

struct TranscriptSegment: Identifiable, Codable, Hashable {
    let id: String
    let callId: String
    let speaker: String
    let originalLang: String
    let originalText: String
    let translatedLang: String?
    let translatedText: String?
    let provider: String?
    let timestampMs: Int
    let createdAt: String

    var formattedTime: String {
        let total = max(0, timestampMs / 1000)
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}

struct CallSession: Identifiable, Codable, Hashable {
    let id: String
    var title: String
    var mode: SessionMode
    var status: String
    var remotePhone: String?
    var sourceLang: String
    var targetLang: String
    var translationEnabled: Bool
    var sourceTranslateEnabled: Bool
    var targetTranslateEnabled: Bool
    var isRecording: Bool
    var consentAnnounced: Bool
    var consentLanguages: [String]
    var consentAnnouncedAt: String?
    var durationSeconds: Int
    var audioUrl: String?
    var summary: String?
    var actionItems: [String]?
    var segmentCount: Int?
    var segments: [TranscriptSegment]?
    var createdAt: String
    var endedAt: String?

    var formattedDuration: String {
        String(format: "%02d:%02d", durationSeconds / 60, durationSeconds % 60)
    }
}

struct ContactRecord: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    var phone: String
    var preferredLang: String
    var notes: String?
}

struct ContactsResponse: Codable {
    let contacts: [ContactRecord]
}

struct SummaryResponse: Codable {
    let call: CallSession
    let summary: String
    let actionItems: [String]
    let keyTopics: [String]
    let provider: String
}

struct ConsentAnnouncement: Codable, Hashable {
    let lang: String
    let name: String
    let englishName: String
    let flag: String
    let bcp47: String
    let text: String
}

struct ConsentPlan: Codable {
    let required: Bool
    let languages: [String]
    let announcements: [ConsentAnnouncement]
    let playBeepAfter: Bool
    let summary: String
}

struct TranslationResponse: Codable {
    let originalText: String
    let translatedText: String
    let sourceLang: String
    let targetLang: String
    let provider: String
    let latencyMs: Int
}

struct CallEnvelope: Codable {
    let call: CallSession
    let consentPlan: ConsentPlan?
}

struct CallsListResponse: Codable {
    let calls: [CallSession]
}

struct UtteranceResponse: Codable {
    let segment: TranscriptSegment
    let latencyMs: Int
}

struct ProviderStatus: Codable {
    let twilioConfigured: Bool
    let geminiConfigured: Bool
    let openaiConfigured: Bool
    let deeplConfigured: Bool
    let deepgramConfigured: Bool
    let activeTranslationEngine: String
}

struct HealthResponse: Codable {
    let ok: Bool
    let service: String
    let version: String
    let providers: ProviderStatus
    let callsCount: Int
}
