import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var vm: BridgeViewModel

    var body: some View {
        NavigationStack {
            Form {
                Section("اللغات الافتراضية") {
                    Picker("لغتك الأساسية", selection: $vm.sourceLanguage) {
                        ForEach(BridgeLanguage.all) { Text($0.displayLabel).tag($0) }
                    }
                    Picker("لغة الطرف الآخر", selection: $vm.targetLanguage) {
                        ForEach(BridgeLanguage.all) { Text($0.displayLabel).tag($0) }
                    }
                    Toggle("نطق الترجمة تلقائياً", isOn: $vm.autoSpeakTranslations)
                    VStack(alignment: .leading) {
                        Text("سرعة النطق الصوتي")
                            .font(.subheadline)
                        Slider(value: $vm.speechRate, in: 0.35...0.65)
                    }
                }

                Section("معاينة إشعار التسجيل الشفاف (\(BridgeLanguage.all.count) لغة)") {
                    ForEach(BridgeLanguage.all) { lang in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(lang.displayLabel)
                                    .font(.subheadline.weight(.medium))
                                Text(lang.consentText)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                vm.speech.speak(text: lang.consentText, language: lang, rate: vm.speechRate)
                            } label: {
                                Image(systemName: "play.circle.fill")
                                    .font(.title3)
                            }
                        }
                    }
                }

                Section("السيرفر والخدمات") {
                    TextField("Server URL", text: $vm.serverURL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)

                    SecureField("API Key (اختياري)", text: Binding(
                        get: { vm.api.apiKey },
                        set: { vm.api.apiKey = $0 }
                    ))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                    HStack {
                        Text("حالة الاتصال")
                        Spacer()
                        Label(
                            vm.isConnected ? "متصل" : "غير متصل",
                            systemImage: vm.isConnected ? "checkmark.circle.fill" : "xmark.circle.fill"
                        )
                        .foregroundStyle(vm.isConnected ? BridgeTheme.consentGreen : BridgeTheme.recordingCoral)
                    }

                    if let status = vm.providerStatus {
                        LabeledContent("محرك الترجمة", value: status.activeTranslationEngine)
                        LabeledContent("Twilio Voice", value: status.twilioConfigured ? "مفعّل" : "وضع التجربة")
                    }

                    Button("إعادة فحص الاتصال") {
                        Task { await vm.bootstrap() }
                    }
                }
            }
            .navigationTitle("الإعدادات")
        }
    }
}
