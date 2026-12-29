import Foundation
import AVFoundation
import Speech

@MainActor
final class SpeechBridgeService: NSObject, ObservableObject {
    @Published var isListening = false
    @Published var activeSpeakerSide: String?
    @Published var liveRecognizedText = ""
    @Published var lastError: String?

    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private let synthesizer = AVSpeechSynthesizer()
    private var activeUtteranceDelegate: UtteranceCompletionDelegate?

    func requestPermissions() async -> Bool {
        let speechStatus = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status)
            }
        }
        guard speechStatus == .authorized else {
            lastError = "يرجى السماح بصلاحية التعرف على الصوت من الإعدادات."
            return false
        }

        let micGranted = await withCheckedContinuation { continuation in
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                continuation.resume(returning: granted)
            }
        }
        if !micGranted {
            lastError = "يرجى السماح بصلاحية الميكروفون من الإعدادات."
        }
        return micGranted
    }

    func startListening(language: BridgeLanguage, side: String, onFinalText: @escaping (String) -> Void) async {
        stopListening()
        guard await requestPermissions() else { return }

        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language.bcp47)), recognizer.isAvailable else {
            lastError = "التعرف على الصوت غير متاح حالياً للغة \(language.name)."
            return
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetooth])
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            self.recognitionRequest = request

            let inputNode = audioEngine.inputNode
            let format = inputNode.outputFormat(forBus: 0)
            inputNode.removeTap(onBus: 0)
            inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
            }

            audioEngine.prepare()
            try audioEngine.start()
            isListening = true
            activeSpeakerSide = side
            liveRecognizedText = ""

            recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                guard let self else { return }
                Task { @MainActor in
                    if let result {
                        self.liveRecognizedText = result.bestTranscription.formattedString
                        if result.isFinal {
                            let finalStr = result.bestTranscription.formattedString
                            self.stopListening()
                            if !finalStr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                onFinalText(finalStr)
                            }
                        }
                    }
                    if let error {
                        self.lastError = error.localizedDescription
                        self.stopListening()
                    }
                }
            }
        } catch {
            lastError = "تعذر تشغيل الميكروفون: \(error.localizedDescription)"
            stopListening()
        }
    }

    func stopListening() {
        if audioEngine.isRunning {
            audioEngine.stop()
            audioEngine.inputNode.removeTap(onBus: 0)
        }
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        isListening = false
        activeSpeakerSide = nil
    }

    func speak(text: String, language: BridgeLanguage, rate: Float = AVSpeechUtteranceDefaultSpeechRate) {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetooth])
            try session.setActive(true)
        } catch {
            // Continue speaking even if category switch is unavailable in Simulator
        }

        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = AVSpeechSynthesisVoice(language: language.bcp47)
        utterance.rate = min(max(rate, 0.35), 0.65)
        synthesizer.speak(utterance)
    }

    /// Announces the recording disclosure clearly in every participant's own language
    /// sequentially before recording is permitted to begin.
    func announceConsent(in languages: [BridgeLanguage]) async {
        for lang in languages {
            await speakAndWait(text: lang.consentText, language: lang)
        }
    }

    private func speakAndWait(text: String, language: BridgeLanguage) async {
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        await withCheckedContinuation { continuation in
            let delegate = UtteranceCompletionDelegate { [weak self] in
                Task { @MainActor in
                    self?.activeUtteranceDelegate = nil
                    continuation.resume()
                }
            }
            self.activeUtteranceDelegate = delegate
            self.synthesizer.delegate = delegate
            let utterance = AVSpeechUtterance(string: text)
            utterance.voice = AVSpeechSynthesisVoice(language: language.bcp47)
            utterance.rate = AVSpeechUtteranceDefaultSpeechRate
            self.synthesizer.speak(utterance)
        }
    }
}

private final class UtteranceCompletionDelegate: NSObject, AVSpeechSynthesizerDelegate {
    private let onFinish: () -> Void
    private var finished = false

    init(onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        guard !finished else { return }
        finished = true
        onFinish()
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        guard !finished else { return }
        finished = true
        onFinish()
    }
}
