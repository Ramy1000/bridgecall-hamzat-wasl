import SwiftUI

struct FaceToFaceView: View {
    @EnvironmentObject private var vm: BridgeViewModel
    @State private var draftSource = ""
    @State private var draftTarget = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                // Partner panel (rotates 180° when two people sit face-to-face)
                speakerPanel(
                    title: "الطرف الآخر",
                    language: $vm.targetLanguage,
                    side: "target",
                    draftText: $draftTarget,
                    accent: Color(red: 0.08, green: 0.39, blue: 0.56)
                )
                .rotationEffect(.degrees(vm.flipPartnerSide ? 180 : 0))

                // Center language bar
                HStack(spacing: 12) {
                    Button {
                        vm.swapLanguages()
                    } label: {
                        Label("تبديل", systemImage: "arrow.up.arrow.down.circle.fill")
                            .font(.subheadline.weight(.semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(BridgeTheme.bridgeTeal)

                    Button {
                        vm.flipPartnerSide.toggle()
                    } label: {
                        Image(systemName: vm.flipPartnerSide ? "rectangle.portrait.rotate" : "rectangle.portrait")
                    }
                    .buttonStyle(.bordered)
                    .accessibilityLabel("قلب شاشة الطرف الآخر")

                    Spacer()

                    Button {
                        Task { await vm.saveFaceToFaceSession() }
                    } label: {
                        Image(systemName: "square.and.arrow.down")
                    }
                    .disabled(vm.faceToFaceSegments.isEmpty || vm.isBusy)
                    .tint(BridgeTheme.bridgeTeal)
                    .accessibilityLabel("حفظ الجلسة")

                    Button {
                        vm.faceToFaceSegments.removeAll()
                    } label: {
                        Image(systemName: "trash")
                    }
                    .disabled(vm.faceToFaceSegments.isEmpty)
                    .foregroundStyle(.secondary)
                }
                .padding(.horizontal)

                // Live conversation feed
                ScrollView {
                    LazyVStack(spacing: 10) {
                        if vm.faceToFaceSegments.isEmpty {
                            VStack(spacing: 8) {
                                Image(systemName: "globe")
                                    .font(.largeTitle)
                                    .foregroundStyle(BridgeTheme.bridgeTeal.opacity(0.6))
                                Text("همزة وصل بين أي لغتين")
                                    .font(.headline)
                                Text("اضغط الميكروفون أو اكتب جملة لأي طرف وستُترجم وتُنطق فوراً.")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center)
                            }
                            .padding(.vertical, 24)
                        } else {
                            ForEach(vm.faceToFaceSegments) { seg in
                                TranscriptBubble(segment: seg) {
                                    if let translated = seg.translatedText, let lang = seg.translatedLang {
                                        vm.speech.speak(text: translated, language: BridgeLanguage.byCode(lang), rate: vm.speechRate)
                                    }
                                }
                            }
                        }
                    }
                    .padding(.horizontal)
                }

                // Current user panel
                speakerPanel(
                    title: "أنت",
                    language: $vm.sourceLanguage,
                    side: "source",
                    draftText: $draftSource,
                    accent: BridgeTheme.bridgeTeal
                )
            }
            .padding(.vertical, 8)
            .background(BridgeTheme.pageBackground)
            .navigationTitle("همزة وصل · لقاء مباشر")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func speakerPanel(
        title: String,
        language: Binding<BridgeLanguage>,
        side: String,
        draftText: Binding<String>,
        accent: Color
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.caption.weight(.bold))
                    .foregroundStyle(accent)
                Spacer()
                Picker(title, selection: language) {
                    ForEach(BridgeLanguage.all) { lang in
                        Text(lang.displayLabel).tag(lang)
                    }
                }
                .pickerStyle(.menu)
            }

            HStack(spacing: 8) {
                TextField("اكتب أو اضغط الميكروفون...", text: draftText)
                    .textFieldStyle(.roundedBorder)

                Button {
                    let text = draftText.wrappedValue
                    draftText.wrappedValue = ""
                    Task { await vm.translateFaceToFace(speaker: side, text: text) }
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.title2)
                }
                .tint(accent)
                .disabled(draftText.wrappedValue.trimmingCharacters(in: .whitespaces).isEmpty)

                Button {
                    if vm.speech.isListening && vm.speech.activeSpeakerSide == side {
                        vm.speech.stopListening()
                    } else {
                        Task {
                            await vm.speech.startListening(language: language.wrappedValue, side: side) { recognized in
                                Task { await vm.translateFaceToFace(speaker: side, text: recognized) }
                            }
                        }
                    }
                } label: {
                    Image(systemName: vm.speech.isListening && vm.speech.activeSpeakerSide == side ? "stop.circle.fill" : "mic.circle.fill")
                        .font(.title2)
                }
                .tint(vm.speech.isListening && vm.speech.activeSpeakerSide == side ? BridgeTheme.recordingCoral : accent)
            }
        }
        .padding(12)
        .background(BridgeTheme.cardBackground, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal)
    }
}

struct TranscriptBubble: View {
    let segment: TranscriptSegment
    let onPlay: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                let orig = BridgeLanguage.byCode(segment.originalLang)
                Text("\(orig.flag) \(orig.name)")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Button(action: onPlay) {
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.caption)
                }
            }
            Text(segment.originalText)
                .font(.subheadline)
                .environment(\.layoutDirection, BridgeLanguage.byCode(segment.originalLang).isRTL ? .rightToLeft : .leftToRight)
                .frame(maxWidth: .infinity, alignment: BridgeLanguage.byCode(segment.originalLang).isRTL ? .trailing : .leading)
            if let translated = segment.translatedText, let tCode = segment.translatedLang {
                let tgt = BridgeLanguage.byCode(tCode)
                Divider()
                Text("\(tgt.flag) \(translated)")
                    .font(.body.weight(.medium))
                    .foregroundStyle(BridgeTheme.bridgeTealDeep)
                    .environment(\.layoutDirection, tgt.isRTL ? .rightToLeft : .leftToRight)
                    .frame(maxWidth: .infinity, alignment: tgt.isRTL ? .trailing : .leading)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            segment.speaker == "system"
                ? BridgeTheme.warmAmber.opacity(0.14)
                : BridgeTheme.cardBackground,
            in: RoundedRectangle(cornerRadius: 14)
        )
    }
}
