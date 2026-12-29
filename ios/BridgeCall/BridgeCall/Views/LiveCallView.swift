import SwiftUI

struct LiveCallView: View {
    @EnvironmentObject private var vm: BridgeViewModel
    @State private var remotePhone = "+81355501928"
    @State private var callTitle = ""
    @State private var utteranceText = ""
    @State private var utteranceSpeaker = "source"
    @State private var showContacts = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let call = vm.activeCall, call.status != "ended" {
                        activeCallSection(call)
                    } else {
                        dialerSetupSection
                    }
                }
                .padding()
            }
            .background(BridgeTheme.pageBackground)
            .navigationTitle("مكالمة مترجمة ومسجلة")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        showContacts = true
                    } label: {
                        Image(systemName: "person.crop.circle.badge.plus")
                    }
                    .accessibilityLabel("جهات الاتصال")
                }
            }
            .sheet(isPresented: $showContacts) {
                ContactsView { contact in
                    callTitle = "مكالمة مع \(contact.name)"
                    remotePhone = contact.phone
                    vm.targetLanguage = BridgeLanguage.byCode(contact.preferredLang)
                }
            }
        }
    }

    private var dialerSetupSection: some View {
        VStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 10) {
                Text("إعداد المكالمة")
                    .font(.headline)

                if !vm.contacts.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(vm.contacts) { contact in
                                Button {
                                    callTitle = "مكالمة مع \(contact.name)"
                                    remotePhone = contact.phone
                                    vm.targetLanguage = BridgeLanguage.byCode(contact.preferredLang)
                                } label: {
                                    Text("\(BridgeLanguage.byCode(contact.preferredLang).flag) \(contact.name)")
                                        .font(.caption.weight(.semibold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(BridgeTheme.bridgeTeal.opacity(0.12), in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                TextField("اسم الجلسة (اختياري)", text: $callTitle)
                    .textFieldStyle(.roundedBorder)

                HStack {
                    TextField("رقم الهاتف الدولي (+81...)", text: $remotePhone)
                        .keyboardType(.phonePad)
                        .textFieldStyle(.roundedBorder)
                        .onChange(of: remotePhone) { newValue in
                            vm.detectLanguage(forPhone: newValue)
                        }
                }

                HStack {
                    Picker("لغتك", selection: $vm.sourceLanguage) {
                        ForEach(BridgeLanguage.all) { Text($0.displayLabel).tag($0) }
                    }
                    Spacer()
                    Image(systemName: "arrow.left.arrow.right")
                        .foregroundStyle(BridgeTheme.bridgeTeal)
                    Spacer()
                    Picker("لغة الطرف الآخر", selection: $vm.targetLanguage) {
                        ForEach(BridgeLanguage.all) { Text($0.displayLabel).tag($0) }
                    }
                }
            }
            .padding()
            .background(BridgeTheme.cardBackground, in: RoundedRectangle(cornerRadius: 18))

            // Mandatory transparent consent preview
            VStack(alignment: .leading, spacing: 8) {
                Label("إشعار التسجيل التلقائي للطرفين", systemImage: "checkmark.shield.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(BridgeTheme.consentGreen)

                Text("قبل بدء التسجيل، سيُذاع الإشعار بوضوح بلغة كل مشارك تلقائياً:")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                ForEach([vm.sourceLanguage, vm.targetLanguage], id: \.code) { lang in
                    HStack(alignment: .top, spacing: 8) {
                        Text(lang.flag)
                        Text(lang.consentText)
                            .font(.caption)
                    }
                }
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BridgeTheme.consentGreen.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))

            Button {
                Task { await vm.startLiveCall(remotePhone: remotePhone, title: callTitle) }
            } label: {
                Label("بدء المكالمة المترجمة", systemImage: "phone.fill")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
            }
            .buttonStyle(.borderedProminent)
            .tint(BridgeTheme.bridgeTeal)
            .disabled(vm.isBusy)
        }
    }

    private func activeCallSection(_ call: CallSession) -> some View {
        VStack(spacing: 14) {
            // Header card
            VStack(spacing: 10) {
                HStack {
                    VStack(alignment: .leading) {
                        Text(call.title)
                            .font(.headline)
                        Text("\(BridgeLanguage.byCode(call.sourceLang).displayLabel) ⇄ \(BridgeLanguage.byCode(call.targetLang).displayLabel)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if call.isRecording {
                        Label("جاري التسجيل", systemImage: "record.circle.fill")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(BridgeTheme.recordingCoral, in: Capsule())
                    }
                }

                // Independent translate toggles per participant
                HStack(spacing: 10) {
                    Button {
                        Task { await vm.toggleTranslate(forSpeaker: "source") }
                    } label: {
                        Label(
                            "ترجمة لك: \(call.sourceTranslateEnabled ? "مفعّلة" : "متوقفة")",
                            systemImage: "captions.bubble.fill"
                        )
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(call.sourceTranslateEnabled ? BridgeTheme.bridgeTeal : .gray)

                    Button {
                        Task { await vm.toggleTranslate(forSpeaker: "target") }
                    } label: {
                        Label(
                            "ترجمة له: \(call.targetTranslateEnabled ? "مفعّلة" : "متوقفة")",
                            systemImage: "captions.bubble.fill"
                        )
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(call.targetTranslateEnabled ? Color(red: 0.08, green: 0.39, blue: 0.56) : .gray)
                }

                // Consent + Record controls
                HStack(spacing: 10) {
                    if !call.isRecording {
                        Button {
                            Task { await vm.announceConsentAndStartRecording() }
                        } label: {
                            Label("إذاعة الإشعار وبدء التسجيل", systemImage: "waveform.badge.plus")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BridgeTheme.warmAmber)
                    }

                    Button(role: .destructive) {
                        Task { await vm.stopActiveCall() }
                    } label: {
                        Label("إنهاء وحفظ", systemImage: "phone.down.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
            .padding()
            .background(BridgeTheme.cardBackground, in: RoundedRectangle(cornerRadius: 18))

            // Send simulated or typed caption line
            VStack(spacing: 8) {
                Picker("المتحدث", selection: $utteranceSpeaker) {
                    Text(BridgeLanguage.byCode(call.sourceLang).displayLabel).tag("source")
                    Text(BridgeLanguage.byCode(call.targetLang).displayLabel).tag("target")
                }
                .pickerStyle(.segmented)

                HStack {
                    TextField("أرسل جملة للترجمة الفورية...", text: $utteranceText)
                        .textFieldStyle(.roundedBorder)
                    Button {
                        let text = utteranceText
                        utteranceText = ""
                        Task { await vm.sendCallUtterance(speaker: utteranceSpeaker, text: text) }
                    } label: {
                        Image(systemName: "paperplane.fill")
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(BridgeTheme.bridgeTeal)
                }
            }
            .padding()
            .background(BridgeTheme.cardBackground, in: RoundedRectangle(cornerRadius: 16))

            // Live bilingual captions
            VStack(alignment: .leading, spacing: 8) {
                Text("الترجمة النصية المباشرة")
                    .font(.subheadline.weight(.semibold))
                ForEach(vm.activeSegments) { seg in
                    TranscriptBubble(segment: seg) {
                        if let t = seg.translatedText, let l = seg.translatedLang {
                            vm.speech.speak(text: t, language: BridgeLanguage.byCode(l), rate: vm.speechRate)
                        }
                    }
                }
            }
        }
    }
}
