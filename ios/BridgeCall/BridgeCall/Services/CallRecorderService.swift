import Foundation
import AVFoundation

/// Records authorized face-to-face and in-app sessions AFTER upfront
/// multi-language consent disclosure has been played to all participants.
@MainActor
final class CallRecorderService: NSObject, ObservableObject {
    @Published var isRecording = false
    @Published var elapsedSeconds = 0
    @Published var lastFileURL: URL?

    private var recorder: AVAudioRecorder?
    private var timer: Timer?

    func startRecording(
        sessionId: String,
        consentLanguages: [BridgeLanguage],
        speechService: SpeechBridgeService
    ) async throws {
        // Mandatory upfront consent disclosure in every participant's language
        guard !consentLanguages.isEmpty else {
            throw NSError(domain: "BridgeCall.Consent", code: 400, userInfo: [
                NSLocalizedDescriptionKey: "لا يمكن بدء التسجيل قبل تحديد لغة جميع المشاركين لإذاعة الإشعار."
            ])
        }

        await speechService.announceConsent(in: consentLanguages)

        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)

        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let fileURL = docs.appendingPathComponent("\(sessionId).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 44100.0,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
        ]

        recorder = try AVAudioRecorder(url: fileURL, settings: settings)
        recorder?.record()
        lastFileURL = fileURL
        isRecording = true
        elapsedSeconds = 0

        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.elapsedSeconds += 1
            }
        }
    }

    func stopRecording() -> (url: URL?, duration: Int) {
        timer?.invalidate()
        timer = nil
        recorder?.stop()
        recorder = nil
        let duration = elapsedSeconds
        isRecording = false
        return (lastFileURL, duration)
    }
}
