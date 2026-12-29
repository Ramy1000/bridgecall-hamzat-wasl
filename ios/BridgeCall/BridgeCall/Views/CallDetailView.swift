import SwiftUI
import AVFoundation

struct CallDetailView: View {
    @EnvironmentObject private var vm: BridgeViewModel
    let initialCall: CallSession

    @State private var fullCall: CallSession?
    @State private var player: AVPlayer?
    @State private var isPlaying = false

    private var call: CallSession { fullCall ?? initialCall }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                // Audio player card
                VStack(alignment: .leading, spacing: 10) {
                    Text(call.title)
                        .font(.title3.bold())

                    HStack(spacing: 12) {
                        Text("\(BridgeLanguage.byCode(call.sourceLang).displayLabel) ⇄ \(BridgeLanguage.byCode(call.targetLang).displayLabel)")
                        Spacer()
                        Text(call.formattedDuration)
                            .monospacedDigit()
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)

                    if call.consentAnnounced {
                        Label(
                            "تم إذاعة إشعار التسجيل بوضوح بـ: \(call.consentLanguages.map { BridgeLanguage.byCode($0).name }.joined(separator: "، "))",
                            systemImage: "checkmark.shield.fill"
                        )
                        .font(.caption)
                        .foregroundStyle(BridgeTheme.consentGreen)
                    }

                    HStack(spacing: 12) {
                        Button {
                            togglePlayback()
                        } label: {
                            Label(isPlaying ? "إيقاف مؤقت" : "تشغيل التسجيل", systemImage: isPlaying ? "pause.fill" : "play.fill")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BridgeTheme.bridgeTeal)
                        .disabled(vm.api.audioStreamURL(for: call) == nil)

                        if let exportURL = vm.api.exportURL(callId: call.id, format: "txt") {
                            ShareLink(item: exportURL) {
                                Label("TXT", systemImage: "square.and.arrow.up")
                            }
                            .buttonStyle(.bordered)
                        }

                        if let srtURL = vm.api.exportURL(callId: call.id, format: "srt") {
                            ShareLink(item: srtURL) {
                                Label("SRT", systemImage: "captions.bubble")
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                }
                .padding()
                .background(BridgeTheme.cardBackground, in: RoundedRectangle(cornerRadius: 16))

                // AI summary & action items
                if let summary = call.summary, !summary.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Label("ملخص الجلسة والمهام", systemImage: "sparkles")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(BridgeTheme.bridgeTeal)
                            Spacer()
                            Button("تحديث") {
                                Task {
                                    if let updated = await vm.regenerateSummary(for: call) {
                                        fullCall = updated
                                    }
                                }
                            }
                            .font(.caption.weight(.semibold))
                        }
                        Text(summary)
                            .font(.subheadline)
                        if let items = call.actionItems, !items.isEmpty {
                            Divider()
                            ForEach(items, id: \.self) { item in
                                Label(item, systemImage: "checklist")
                                    .font(.caption)
                            }
                        }
                    }
                    .padding()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(BridgeTheme.bridgeTeal.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                }

                // Bilingual transcript segments
                VStack(alignment: .leading, spacing: 10) {
                    Text("النص المترجم")
                        .font(.headline)
                    ForEach(call.segments ?? []) { seg in
                        TranscriptBubble(segment: seg) {
                            if let translated = seg.translatedText, let lang = seg.translatedLang {
                                vm.speech.speak(text: translated, language: BridgeLanguage.byCode(lang), rate: vm.speechRate)
                            }
                        }
                    }
                }
            }
            .padding()
        }
        .background(BridgeTheme.pageBackground)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if let envelope = try? await vm.api.getCall(id: initialCall.id) {
                fullCall = envelope.call
            }
        }
        .onDisappear {
            player?.pause()
            isPlaying = false
        }
    }

    private func togglePlayback() {
        if isPlaying {
            player?.pause()
            isPlaying = false
            return
        }
        guard let url = vm.api.audioStreamURL(for: call) else { return }
        if player == nil {
            player = AVPlayer(url: url)
        }
        player?.play()
        isPlaying = true
    }
}
