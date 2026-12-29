import Foundation

struct BridgeLanguage: Identifiable, Hashable, Codable {
    let code: String
    let name: String
    let englishName: String
    let flag: String
    let bcp47: String
    let isRTL: Bool
    let countryPrefixes: [String]
    let consentText: String
    let translationOnText: String

    var id: String { code }

    var displayLabel: String { "\(flag) \(name)" }

    static let all: [BridgeLanguage] = [
        BridgeLanguage(
            code: "ar", name: "العربية", englishName: "Arabic", flag: "🇪🇬", bcp47: "ar-EG", isRTL: true,
            countryPrefixes: ["+20", "+966", "+971", "+965", "+974", "+973", "+968", "+962", "+961", "+212", "+213", "+216"],
            consentText: "تنبيه: هذه المكالمة يتم تسجيلها الآن. بالاستمرار في المكالمة فأنت توافق على التسجيل.",
            translationOnText: "تم تشغيل الترجمة الفورية باللغة العربية."
        ),
        BridgeLanguage(
            code: "en", name: "English", englishName: "English", flag: "🇺🇸", bcp47: "en-US", isRTL: false,
            countryPrefixes: ["+1", "+44", "+61", "+64", "+353"],
            consentText: "Notice: This call is now being recorded. By staying on the line, you consent to the recording.",
            translationOnText: "Live translation into English is now active."
        ),
        BridgeLanguage(
            code: "ja", name: "日本語", englishName: "Japanese", flag: "🇯🇵", bcp47: "ja-JP", isRTL: false,
            countryPrefixes: ["+81"],
            consentText: "お知らせ：この通話は録音されています。通話を続けることで、録音に同意したことになります。",
            translationOnText: "日本語へのリアルタイム翻訳が有効になりました。"
        ),
        BridgeLanguage(
            code: "fr", name: "Français", englishName: "French", flag: "🇫🇷", bcp47: "fr-FR", isRTL: false,
            countryPrefixes: ["+33", "+32", "+41"],
            consentText: "Avis : cet appel est en cours d’enregistrement. En restant en ligne, vous acceptez l’enregistrement.",
            translationOnText: "La traduction en direct en français est maintenant activée."
        ),
        BridgeLanguage(
            code: "es", name: "Español", englishName: "Spanish", flag: "🇪🇸", bcp47: "es-ES", isRTL: false,
            countryPrefixes: ["+34", "+52", "+54", "+56", "+57"],
            consentText: "Aviso: esta llamada se está grabando. Al permanecer en la línea, usted acepta la grabación.",
            translationOnText: "La traducción en vivo al español está ahora activa."
        ),
        BridgeLanguage(
            code: "de", name: "Deutsch", englishName: "German", flag: "🇩🇪", bcp47: "de-DE", isRTL: false,
            countryPrefixes: ["+49", "+43"],
            consentText: "Hinweis: Dieses Gespräch wird jetzt aufgezeichnet. Wenn Sie in der Leitung bleiben, stimmen Sie der Aufzeichnung zu.",
            translationOnText: "Die Live-Übersetzung ins Deutsche ist jetzt aktiv."
        ),
        BridgeLanguage(
            code: "tr", name: "Türkçe", englishName: "Turkish", flag: "🇹🇷", bcp47: "tr-TR", isRTL: false,
            countryPrefixes: ["+90"],
            consentText: "Bilgilendirme: Bu görüşme kaydedilmektedir. Hatta kalarak kayda onay vermiş olursunuz.",
            translationOnText: "Türkçe canlı çeviri şimdi etkin."
        ),
        BridgeLanguage(
            code: "zh", name: "中文", englishName: "Chinese", flag: "🇨🇳", bcp47: "zh-CN", isRTL: false,
            countryPrefixes: ["+86", "+852", "+886"],
            consentText: "提示：本通话正在录音。继续通话即表示您同意录音。",
            translationOnText: "中文实时翻译已开启。"
        ),
        BridgeLanguage(
            code: "ko", name: "한국어", englishName: "Korean", flag: "🇰🇷", bcp47: "ko-KR", isRTL: false,
            countryPrefixes: ["+82"],
            consentText: "안내: 이 통화는 녹음되고 있습니다. 통화를 계속하시면 녹음에 동의하는 것으로 간주됩니다.",
            translationOnText: "한국어 실시간 번역이 활성화되었습니다."
        ),
        BridgeLanguage(
            code: "it", name: "Italiano", englishName: "Italian", flag: "🇮🇹", bcp47: "it-IT", isRTL: false,
            countryPrefixes: ["+39"],
            consentText: "Avviso: questa chiamata è in corso di registrazione. Rimanendo in linea acconsente alla registrazione.",
            translationOnText: "La traduzione dal vivo in italiano è ora attiva."
        ),
        BridgeLanguage(
            code: "pt", name: "Português", englishName: "Portuguese", flag: "🇧🇷", bcp47: "pt-BR", isRTL: false,
            countryPrefixes: ["+55", "+351"],
            consentText: "Aviso: esta chamada está sendo gravada. Ao permanecer na linha, você concorda com a gravação.",
            translationOnText: "A tradução ao vivo para português está ativa."
        ),
        BridgeLanguage(
            code: "ru", name: "Русский", englishName: "Russian", flag: "🇷🇺", bcp47: "ru-RU", isRTL: false,
            countryPrefixes: ["+7"],
            consentText: "Уведомление: этот звонок записывается. Оставаясь на линии, вы соглашаетесь на запись.",
            translationOnText: "Мгновенный перевод на русский язык включён."
        ),
        BridgeLanguage(
            code: "hi", name: "हिन्दी", englishName: "Hindi", flag: "🇮🇳", bcp47: "hi-IN", isRTL: false,
            countryPrefixes: ["+91"],
            consentText: "सूचना: यह कॉल रिकॉर्ड की जा रही है। कॉल जारी रखकर आप रिकॉर्डिंग के लिए सहमति देते हैं।",
            translationOnText: "हिन्दी में लाइव अनुवाद अब सक्रिय है।"
        ),
        BridgeLanguage(
            code: "id", name: "Bahasa Indonesia", englishName: "Indonesian", flag: "🇮🇩", bcp47: "id-ID", isRTL: false,
            countryPrefixes: ["+62"],
            consentText: "Pemberitahuan: panggilan ini sedang direkam. Dengan tetap terhubung, Anda menyetujui perekaman.",
            translationOnText: "Terjemahan langsung ke Bahasa Indonesia aktif."
        )
    ]

    static func byCode(_ code: String) -> BridgeLanguage {
        let normalized = code.lowercased().split(separator: "-").first.map(String.init) ?? "en"
        return all.first(where: { $0.code == normalized }) ?? all[1]
    }

    static func detect(fromPhone phone: String) -> BridgeLanguage? {
        let cleaned = phone.replacingOccurrences(of: " ", with: "")
            .replacingOccurrences(of: "-", with: "")
            .replacingOccurrences(of: "(", with: "")
            .replacingOccurrences(of: ")", with: "")
        guard cleaned.hasPrefix("+") else { return nil }
        var best: BridgeLanguage?
        var bestLen = 0
        for lang in all {
            for prefix in lang.countryPrefixes where cleaned.hasPrefix(prefix) && prefix.count > bestLen {
                best = lang
                bestLen = prefix.count
            }
        }
        return best
    }
}
