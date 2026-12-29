'use strict';

/**
 * Registry of supported languages with:
 * - Native & English names
 * - BCP-47 speech locale
 * - Direction (rtl/ltr)
 * - Twilio <Say> voice & language code
 * - E.164 calling prefixes for automatic caller-language detection
 * - Clear, unambiguous recording consent disclosure text in that language
 */
const LANGUAGES = [
  {
    code: 'ar',
    name: 'العربية',
    englishName: 'Arabic',
    flag: '🇪🇬',
    bcp47: 'ar-EG',
    twilioLang: 'ar-EG',
    twilioVoice: 'Polly.Zeina',
    dir: 'rtl',
    countryPrefixes: ['+20', '+966', '+971', '+965', '+974', '+973', '+968', '+962', '+961', '+964', '+212', '+213', '+216', '+218', '+249', '+967', '+963', '+970'],
    consentText: 'تنبيه: هذه المكالمة يتم تسجيلها الآن. بالاستمرار في المكالمة فأنت توافق على التسجيل.',
    translationOnText: 'تم تشغيل الترجمة الفورية باللغة العربية.',
    sampleGreeting: 'أهلاً وسهلاً! يسعدني التواصل معك، كيف يمكنني مساعدتك اليوم؟',
  },
  {
    code: 'en',
    name: 'English',
    englishName: 'English',
    flag: '🇺🇸',
    bcp47: 'en-US',
    twilioLang: 'en-US',
    twilioVoice: 'Polly.Joanna-Neural',
    dir: 'ltr',
    countryPrefixes: ['+1', '+44', '+61', '+64', '+353'],
    consentText: 'Notice: This call is now being recorded. By staying on the line, you consent to the recording.',
    translationOnText: 'Live translation into English is now active.',
    sampleGreeting: 'Hello! It is great to connect with you. How can I help you today?',
  },
  {
    code: 'ja',
    name: '日本語',
    englishName: 'Japanese',
    flag: '🇯🇵',
    bcp47: 'ja-JP',
    twilioLang: 'ja-JP',
    twilioVoice: 'Polly.Mizuki',
    dir: 'ltr',
    countryPrefixes: ['+81'],
    consentText: 'お知らせ：この通話は録音されています。通話を続けることで、録音に同意したことになります。',
    translationOnText: '日本語へのリアルタイム翻訳が有効になりました。',
    sampleGreeting: 'こんにちは！お話しできて嬉しいです。今日はどのようなご用件ですか？',
  },
  {
    code: 'fr',
    name: 'Français',
    englishName: 'French',
    flag: '🇫🇷',
    bcp47: 'fr-FR',
    twilioLang: 'fr-FR',
    twilioVoice: 'Polly.Lea-Neural',
    dir: 'ltr',
    countryPrefixes: ['+33', '+32', '+41', '+352'],
    consentText: 'Avis : cet appel est en cours d’enregistrement. En restant en ligne, vous acceptez l’enregistrement.',
    translationOnText: 'La traduction en direct en français est maintenant activée.',
    sampleGreeting: 'Bonjour ! Je suis ravi d’échanger avec vous. Comment puis-je vous aider ?',
  },
  {
    code: 'es',
    name: 'Español',
    englishName: 'Spanish',
    flag: '🇪🇸',
    bcp47: 'es-ES',
    twilioLang: 'es-ES',
    twilioVoice: 'Polly.Lucia-Neural',
    dir: 'ltr',
    countryPrefixes: ['+34', '+52', '+54', '+56', '+57', '+51', '+58', '+593'],
    consentText: 'Aviso: esta llamada se está grabando. Al permanecer en la línea, usted acepta la grabación.',
    translationOnText: 'La traducción en vivo al español está ahora activa.',
    sampleGreeting: '¡Hola! Es un gusto hablar contigo. ¿En qué puedo ayudarte hoy?',
  },
  {
    code: 'de',
    name: 'Deutsch',
    englishName: 'German',
    flag: '🇩🇪',
    bcp47: 'de-DE',
    twilioLang: 'de-DE',
    twilioVoice: 'Polly.Vicki-Neural',
    dir: 'ltr',
    countryPrefixes: ['+49', '+43'],
    consentText: 'Hinweis: Dieses Gespräch wird jetzt aufgezeichnet. Wenn Sie in der Leitung bleiben, stimmen Sie der Aufzeichnung zu.',
    translationOnText: 'Die Live-Übersetzung ins Deutsche ist jetzt aktiv.',
    sampleGreeting: 'Hallo! Schön, mit Ihnen zu sprechen. Wie kann ich Ihnen heute helfen?',
  },
  {
    code: 'tr',
    name: 'Türkçe',
    englishName: 'Turkish',
    flag: '🇹🇷',
    bcp47: 'tr-TR',
    twilioLang: 'tr-TR',
    twilioVoice: 'Polly.Filiz',
    dir: 'ltr',
    countryPrefixes: ['+90'],
    consentText: 'Bilgilendirme: Bu görüşme kaydedilmektedir. Hatta kalarak kayda onay vermiş olursunuz.',
    translationOnText: 'Türkçe canlı çeviri şimdi etkin.',
    sampleGreeting: 'Merhaba! Sizinle konuşmak çok güzel. Bugün size nasıl yardımcı olabilirim?',
  },
  {
    code: 'zh',
    name: '中文',
    englishName: 'Chinese',
    flag: '🇨🇳',
    bcp47: 'zh-CN',
    twilioLang: 'zh-CN',
    twilioVoice: 'Polly.Zhiyu-Neural',
    dir: 'ltr',
    countryPrefixes: ['+86', '+852', '+886'],
    consentText: '提示：本通话正在录音。继续通话即表示您同意录音。',
    translationOnText: '中文实时翻译已开启。',
    sampleGreeting: '你好！很高兴与您交流。今天有什么我可以帮您的吗？',
  },
  {
    code: 'ko',
    name: '한국어',
    englishName: 'Korean',
    flag: '🇰🇷',
    bcp47: 'ko-KR',
    twilioLang: 'ko-KR',
    twilioVoice: 'Polly.Seoyeon-Neural',
    dir: 'ltr',
    countryPrefixes: ['+82'],
    consentText: '안내: 이 통화는 녹음되고 있습니다. 통화를 계속하시면 녹음에 동의하는 것으로 간주됩니다.',
    translationOnText: '한국어 실시간 번역이 활성화되었습니다.',
    sampleGreeting: '안녕하세요! 만나서 반갑습니다. 오늘 무엇을 도와드릴까요?',
  },
  {
    code: 'it',
    name: 'Italiano',
    englishName: 'Italian',
    flag: '🇮🇹',
    bcp47: 'it-IT',
    twilioLang: 'it-IT',
    twilioVoice: 'Polly.Bianca-Neural',
    dir: 'ltr',
    countryPrefixes: ['+39'],
    consentText: 'Avviso: questa chiamata è in corso di registrazione. Rimanendo in linea acconsente alla registrazione.',
    translationOnText: 'La traduzione dal vivo in italiano è ora attiva.',
    sampleGreeting: 'Ciao! È un piacere parlare con te. Come posso aiutarti oggi?',
  },
  {
    code: 'pt',
    name: 'Português',
    englishName: 'Portuguese',
    flag: '🇧🇷',
    bcp47: 'pt-BR',
    twilioLang: 'pt-BR',
    twilioVoice: 'Polly.Camila-Neural',
    dir: 'ltr',
    countryPrefixes: ['+55', '+351'],
    consentText: 'Aviso: esta chamada está sendo gravada. Ao permanecer na linha, você concorda com a gravação.',
    translationOnText: 'A tradução ao vivo para português está ativa.',
    sampleGreeting: 'Olá! É um prazer falar com você. Como posso ajudar hoje?',
  },
  {
    code: 'ru',
    name: 'Русский',
    englishName: 'Russian',
    flag: '🇷🇺',
    bcp47: 'ru-RU',
    twilioLang: 'ru-RU',
    twilioVoice: 'Polly.Tatyana',
    dir: 'ltr',
    countryPrefixes: ['+7'],
    consentText: 'Уведомление: этот звонок записывается. Оставаясь на линии, вы соглашаетесь на запись.',
    translationOnText: 'Мгновенный перевод на русский язык включён.',
    sampleGreeting: 'Здравствуйте! Рад пообщаться с вами. Чем я могу вам помочь?',
  },
  {
    code: 'hi',
    name: 'हिन्दी',
    englishName: 'Hindi',
    flag: '🇮🇳',
    bcp47: 'hi-IN',
    twilioLang: 'hi-IN',
    twilioVoice: 'Polly.Aditi',
    dir: 'ltr',
    countryPrefixes: ['+91'],
    consentText: 'सूचना: यह कॉल रिकॉर्ड की जा रही है। कॉल जारी रखकर आप रिकॉर्डिंग के लिए सहमति देते हैं।',
    translationOnText: 'हिन्दी में लाइव अनुवाद अब सक्रिय है।',
    sampleGreeting: 'नमस्ते! आपसे बात करके खुशी हुई। आज मैं आपकी कैसे मदद कर सकता हूँ?',
  },
  {
    code: 'id',
    name: 'Bahasa Indonesia',
    englishName: 'Indonesian',
    flag: '🇮🇩',
    bcp47: 'id-ID',
    twilioLang: 'id-ID',
    twilioVoice: 'Google.id-ID-Standard-A',
    dir: 'ltr',
    countryPrefixes: ['+62'],
    consentText: 'Pemberitahuan: panggilan ini sedang direkam. Dengan tetap terhubung, Anda menyetujui perekaman.',
    translationOnText: 'Terjemahan langsung ke Bahasa Indonesia aktif.',
    sampleGreeting: 'Halo! Senang berbicara dengan Anda. Ada yang bisa saya bantu hari ini?',
  },
];

const LANGUAGE_MAP = new Map(LANGUAGES.map((l) => [l.code, l]));

function getLanguage(code) {
  if (!code) return null;
  const normalized = String(code).trim().toLowerCase().split(/[-_]/)[0];
  return LANGUAGE_MAP.get(normalized) || null;
}

function listLanguages() {
  return LANGUAGES;
}

function detectLanguageFromPhone(phoneNumber, fallback = 'en') {
  if (!phoneNumber || typeof phoneNumber !== 'string') return fallback;
  const cleaned = phoneNumber.replace(/[\s\-()]/g, '');
  if (!cleaned.startsWith('+')) return fallback;

  // Match longest calling prefix first
  let best = null;
  let bestLen = 0;
  for (const lang of LANGUAGES) {
    for (const prefix of lang.countryPrefixes) {
      if (cleaned.startsWith(prefix) && prefix.length > bestLen) {
        best = lang.code;
        bestLen = prefix.length;
      }
    }
  }
  return best || fallback;
}

function isSupportedLanguage(code) {
  return Boolean(getLanguage(code));
}

module.exports = {
  LANGUAGES,
  getLanguage,
  listLanguages,
  detectLanguageFromPhone,
  isSupportedLanguage,
};
