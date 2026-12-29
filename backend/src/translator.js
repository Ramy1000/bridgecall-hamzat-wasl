'use strict';

const { config, resolveTranslationEngine } = require('./config');
const { getLanguage } = require('./languages');

/**
 * Curated multilingual phrasebook for instant zero-key offline/demo translation
 * across greeting, meeting, travel, dining, and emergency scenarios.
 */
const PHRASE_GROUPS = [
  {
    category: 'greeting',
    ar: 'مرحباً، كيف حالك؟',
    en: 'Hello, how are you?',
    ja: 'こんにちは、お元気ですか？',
    fr: 'Bonjour, comment allez-vous ?',
    es: 'Hola, ¿cómo estás?',
    de: 'Hallo, wie geht es Ihnen?',
    tr: 'Merhaba, nasılsınız?',
    zh: '你好，你好吗？',
    ko: '안녕하세요, 잘 지내세요?',
    it: 'Ciao, come stai?',
    pt: 'Olá, como você está?',
    ru: 'Здравствуйте, как дела?',
    hi: 'नमस्ते, आप कैसे हैं?',
    id: 'Halo, apa kabar?',
  },
  {
    category: 'greeting',
    ar: 'يسعدني التعرف عليك والتحدث معك اليوم.',
    en: 'It is a pleasure to meet you and speak with you today.',
    ja: '今日お会いしてお話しできて嬉しいです。',
    fr: 'Je suis ravi de vous rencontrer et de parler avec vous aujourd’hui.',
    es: 'Es un placer conocerte y hablar contigo hoy.',
    de: 'Es freut mich, Sie heute kennenzulernen und mit Ihnen zu sprechen.',
    tr: 'Bugün sizinle tanışmak ve konuşmak çok güzel.',
    zh: '很高兴今天能认识您并与您交流。',
    ko: '오늘 만나서 이야기하게 되어 반갑습니다.',
    it: 'È un piacere conoscerti e parlare con te oggi.',
    pt: 'É um prazer conhecê-lo e falar com você hoje.',
    ru: 'Приятно познакомиться и поговорить с вами сегодня.',
    hi: 'आज आपसे मिलकर और बात करके खुशी हुई।',
    id: 'Senang bertemu dan berbicara dengan Anda hari ini.',
  },
  {
    category: 'communication',
    ar: 'هل يمكنك التحدث ببطء أكثر من فضلك؟',
    en: 'Could you please speak a little more slowly?',
    ja: 'もう少しゆっくり話していただけますか？',
    fr: 'Pouvez-vous parler un peu plus lentement, s’il vous plaît ?',
    es: '¿Podrías hablar un poco más despacio, por favor?',
    de: 'Könnten Sie bitte etwas langsamer sprechen?',
    tr: 'Biraz daha yavaş konuşabilir misiniz lütfen?',
    zh: '请您说得慢一点好吗？',
    ko: '조금 더 천천히 말씀해 주시겠어요?',
    it: 'Potrebbe parlare un po’ più lentamente, per favore?',
    pt: 'Você pode falar um pouco mais devagar, por favor?',
    ru: 'Не могли бы вы говорить немного медленнее?',
    hi: 'क्या आप कृपया थोड़ा धीरे बोल सकते हैं?',
    id: 'Bisakah Anda berbicara sedikit lebih pelan?',
  },
  {
    category: 'business',
    ar: 'نعم، أفهمك جيداً. لنتفق على موعد الاجتماع.',
    en: 'Yes, I understand you clearly. Let us agree on the meeting time.',
    ja: 'はい、よく分かりました。会議の時間を決めましょう。',
    fr: 'Oui, je vous comprends bien. Convenons de l’heure de la réunion.',
    es: 'Sí, te entiendo perfectamente. Acordemos la hora de la reunión.',
    de: 'Ja, ich verstehe Sie gut. Lassen Sie uns die Besprechungszeit vereinbaren.',
    tr: 'Evet, sizi çok iyi anlıyorum. Toplantı saatini kararlaştıralım.',
    zh: '是的，我完全明白。我们来确认一下会议时间吧。',
    ko: '네, 잘 이해했습니다. 회의 시간을 정합시다.',
    it: 'Sì, ti capisco chiaramente. Concordiamo l’orario dell’incontro.',
    pt: 'Sim, entendo você claramente. Vamos combinar o horário da reunião.',
    ru: 'Да, я вас хорошо понимаю. Давайте согласуем время встречи.',
    hi: 'हाँ, मैं आपको स्पष्ट रूप से समझ रहा हूँ। आइए बैठक का समय तय करें।',
    id: 'Ya, saya mengerti dengan jelas. Mari kita sepakati waktu rapatnya.',
  },
  {
    category: 'greeting',
    ar: 'شكراً جزيلاً على وقتك ومساعدتك.',
    en: 'Thank you very much for your time and help.',
    ja: 'お時間とご協力をいただき、本当にありがとうございます。',
    fr: 'Merci beaucoup pour votre temps et votre aide.',
    es: 'Muchas gracias por tu tiempo y tu ayuda.',
    de: 'Vielen Dank für Ihre Zeit und Ihre Hilfe.',
    tr: 'Zamanınız ve yardımınız için çok teşekkür ederim.',
    zh: '非常感谢您的时间和帮助。',
    ko: '시간 내주시고 도와주셔서 정말 감사합니다.',
    it: 'Grazie mille per il tuo tempo e il tuo aiuto.',
    pt: 'Muito obrigado pelo seu tempo e ajuda.',
    ru: 'Большое спасибо за ваше время и помощь.',
    hi: 'आपके समय और मदद के लिए बहुत-बहुत धन्यवाद।',
    id: 'Terima kasih banyak atas waktu dan bantuan Anda.',
  },
  {
    category: 'travel',
    ar: 'أين أقرب محطة قطار؟',
    en: 'Where is the nearest train station?',
    ja: '一番近い駅はどこですか？',
    fr: 'Où est la gare la plus proche ?',
    es: '¿Dónde está la estación de tren más cercana?',
    de: 'Wo ist der nächste Bahnhof?',
    tr: 'En yakın tren istasyonu nerede?',
    zh: '最近的火车站在哪里？',
    ko: '가장 가까운 기차역은 어디인가요?',
    it: 'Dov’è la stazione ferroviaria più vicina?',
    pt: 'Onde fica a estação de trem mais próxima?',
    ru: 'Где ближайший вокзал?',
    hi: 'निकटतम रेलवे स्टेशन कहाँ है?',
    id: 'Di mana stasiun kereta terdekat?',
  },
  {
    category: 'business',
    ar: 'هل يمكنني مراجعة التفاصيل وإرسالها لك بعد المكالمة؟',
    en: 'Can I review the details and send them to you after the call?',
    ja: '詳細を確認して、通話の後に送ってもいいですか？',
    fr: 'Puis-je vérifier les détails et vous les envoyer après l’appel ?',
    es: '¿Puedo revisar los detalles y enviártelos después de la llamada?',
    de: 'Kann ich die Details prüfen und sie Ihnen nach dem Anruf senden?',
    tr: 'Detayları kontrol edip görüşmeden sonra size gönderebilir miyim?',
    zh: '我可以在通话后核对细节再发给您吗？',
    ko: '세부 내용을 확인하고 통화 후에 보내드려도 될까요?',
    it: 'Posso rivedere i dettagli e inviarteli dopo la chiamata?',
    pt: 'Posso revisar os detalhes e enviar para você após a ligação?',
    ru: 'Могу я проверить детали и отправить их вам после звонка?',
    hi: 'क्या मैं विवरण की समीक्षा करके कॉल के बाद आपको भेज सकता हूँ?',
    id: 'Bolehkah saya meninjau detailnya dan mengirimkannya setelah panggilan?',
  },
  {
    category: 'greeting',
    ar: 'إلى اللقاء قريباً، أتمنى لك يوماً سعيداً.',
    en: 'See you soon, I wish you a wonderful day.',
    ja: 'またすぐにお会いしましょう。良い一日をお過ごしください。',
    fr: 'À bientôt, je vous souhaite une excellente journée.',
    es: 'Hasta pronto, te deseo un excelente día.',
    de: 'Bis bald, ich wünsche Ihnen einen schönen Tag.',
    tr: 'Yakında görüşürüz, harika bir gün dilerim.',
    zh: '期待很快再见，祝您有美好的一天。',
    ko: '곧 다시 뵙겠습니다. 좋은 하루 보내세요.',
    it: 'A presto, ti auguro una splendida giornata.',
    pt: 'Até breve, desejo a você um ótimo dia.',
    ru: 'До скорой встречи, желаю вам прекрасного дня.',
    hi: 'जल्द मिलते हैं, आपका दिन शुभ हो।',
    id: 'Sampai jumpa lagi, semoga hari Anda menyenangkan.',
  },
  {
    category: 'travel',
    ar: 'كم ثمن هذا من فضلك؟',
    en: 'How much does this cost, please?',
    ja: 'これはいくらですか？',
    fr: 'Combien coûte ceci, s’il vous plaît ?',
    es: '¿Cuánto cuesta esto, por favor?',
    de: 'Wie viel kostet das bitte?',
    tr: 'Bunun fiyatı ne kadar lütfen?',
    zh: '请问这个多少钱？',
    ko: '이것은 얼마인가요?',
    it: 'Quanto costa questo, per favore?',
    pt: 'Quanto custa isso, por favor?',
    ru: 'Сколько это стоит?',
    hi: 'कृपया इसकी कीमत कितनी है?',
    id: 'Berapa harganya?',
  },
  {
    category: 'emergency',
    ar: 'من فضلك أحتاج مساعدة طبية أو مستشفى قريب.',
    en: 'Please, I need medical help or a nearby hospital.',
    ja: '助けてください、医療の助けか近くの病院が必要です。',
    fr: 'S’il vous plaît, j’ai besoin d’une aide médicale ou d’un hôpital proche.',
    es: 'Por favor, necesito ayuda médica o un hospital cercano.',
    de: 'Bitte, ich brauche medizinische Hilfe oder ein nahegelegenes Krankenhaus.',
    tr: 'Lütfen tıbbi yardıma veya yakın bir hastaneye ihtiyacım var.',
    zh: '请问我需要医疗帮助或附近的医院。',
    ko: '도와주세요, 의료 지원이나 가까운 병원이 필요합니다.',
    it: 'Per favore, ho bisogno di aiuto medico o di un ospedale vicino.',
    pt: 'Por favor, preciso de ajuda médica ou de um hospital próximo.',
    ru: 'Пожалуйста, мне нужна медицинская помощь или ближайшая больница.',
    hi: 'कृपया मुझे चिकित्सा सहायता या नजदीकी अस्पताल की जरूरत है।',
    id: 'Tolong, saya butuh bantuan medis atau rumah sakit terdekat.',
  },
  {
    category: 'business',
    ar: 'ما هو السعر النهائي وموعد التسليم المتوقع؟',
    en: 'What is the final price and expected delivery date?',
    ja: '最終価格と予定の納期を教えていただけますか？',
    fr: 'Quel est le prix final et la date de livraison prévue ?',
    es: '¿Cuál es el precio final y la fecha estimada de entrega?',
    de: 'Wie lautet der Endpreis und der voraussichtliche Liefertermin?',
    tr: 'Son fiyat ve tahmini teslim tarihi nedir?',
    zh: '最终价格和预计交付日期是多少？',
    ko: '최종 가격과 예상 납기일은 언제인가요?',
    it: 'Qual è il prezzo finale e la data di consegna prevista?',
    pt: 'Qual é o preço final e a data prevista de entrega?',
    ru: 'Какова итоговая цена и ожидаемая дата доставки?',
    hi: 'अंतिम कीमत और अपेक्षित डिलीवरी तिथि क्या है?',
    id: 'Berapa harga akhir dan perkiraan tanggal pengiriman?',
  },
  {
    category: 'travel',
    ar: 'لدي حجز باسمي في الفندق.',
    en: 'I have a hotel reservation under my name.',
    ja: '私の名前でホテルの予約があります。',
    fr: 'J’ai une réservation d’hôtel à mon nom.',
    es: 'Tengo una reserva de hotel a mi nombre.',
    de: 'Ich habe eine Hotelreservierung auf meinen Namen.',
    tr: 'Adıma kayıtlı bir otel rezervasyonum var.',
    zh: '我用我的名字预订了酒店。',
    ko: '제 이름으로 호텔 예약이 되어 있습니다.',
    it: 'Ho una prenotazione alberghiera a mio nome.',
    pt: 'Tenho uma reserva de hotel em meu nome.',
    ru: 'У меня забронирован номер в отеле на моё имя.',
    hi: 'मेरे नाम पर होटल में आरक्षण है।',
    id: 'Saya memiliki reservasi hotel atas nama saya.',
  },
];

const KEYWORD_MAP = [
  { keys: ['hello', 'hi', 'hey', 'مرحبا', 'اهلا', 'السلام', 'こんにちは', 'bonjour', 'hola'], index: 0 },
  { keys: ['pleasure', 'meet', 'يسعدني', 'تشرفنا', 'お会い', 'ravi', 'placer'], index: 1 },
  { keys: ['slowly', 'slow', 'ببطء', 'ゆっくり', 'lentement', 'despacio'], index: 2 },
  { keys: ['meeting', 'agree', 'موعد', 'اجتماع', '会議', 'réunion', 'reunión'], index: 3 },
  { keys: ['thank', 'thanks', 'شكرا', 'ありがとう', 'merci', 'gracias'], index: 4 },
  { keys: ['station', 'train', 'محطة', 'قطار', '駅', 'gare', 'estación'], index: 5 },
  { keys: ['details', 'review', 'send', 'تفاصيل', 'ارسل', '詳細', 'détails', 'detalles'], index: 6 },
  { keys: ['bye', 'goodbye', 'see you', 'اللقاء', 'مع السلامه', 'また', 'bientôt', 'pronto'], index: 7 },
  { keys: ['cost', 'how much', 'كم ثمن', 'بكم', 'いくら', 'combien', 'cuanto'], index: 8 },
  { keys: ['hospital', 'medical', 'doctor', 'مستشفي', 'طوارئ', 'طبي', '病院', 'hôpital', 'médica'], index: 9 },
  { keys: ['delivery', 'final price', 'سعر النهائي', 'تسليم', '納期', 'livraison', 'entrega'], index: 10 },
  { keys: ['hotel', 'reservation', 'حجز', 'فندق', '予約', 'hôtel', 'reserva'], index: 11 },
];

/**
 * Normalizes multilingual input, including stripping Arabic diacritics (tashkeel)
 * and unifying alef/hamza/ya/ta-marbuta variants so lookups match naturally.
 */
function normalizeText(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[.,!?؟。、！،:;'"’“”()\-]/g, '')
    .replace(/\s+/g, ' ');
}

function offlineTranslate(text, sourceLang, targetLang) {
  const src = getLanguage(sourceLang)?.code || 'ar';
  const tgt = getLanguage(targetLang)?.code || 'en';
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (src === tgt) return raw;

  const norm = normalizeText(raw);

  // Exact match across any phrasebook group (skip category key)
  for (const group of PHRASE_GROUPS) {
    for (const [k, val] of Object.entries(group)) {
      if (k === 'category') continue;
      if (normalizeText(val) === norm) {
        return group[tgt] || group.en;
      }
    }
  }

  // Keyword intent match for natural demo phrases
  for (const entry of KEYWORD_MAP) {
    if (entry.keys.some((kw) => norm.includes(normalizeText(kw)))) {
      return `${PHRASE_GROUPS[entry.index][tgt] || PHRASE_GROUPS[entry.index].en}`;
    }
  }

  const tgtInfo = getLanguage(tgt);
  return `[${tgtInfo.flag} ${tgtInfo.name} · معاينة دون اتصال] ${raw}`;
}

async function translateWithGemini(text, sourceLang, targetLang) {
  const srcName = getLanguage(sourceLang)?.englishName || sourceLang;
  const tgtName = getLanguage(targetLang)?.englishName || targetLang;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.ai.geminiModel)}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      system_instruction: {
        parts: [
          {
            text: `You are a real-time spoken-call interpreter. Translate accurately and naturally from ${srcName} to ${tgtName}. Return ONLY the translated text without quotes, notes, or explanations.`,
          },
        ],
      },
      contents: [{ parts: [{ text }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
    }),
  });
  if (!res.ok) {
    throw new Error(`Gemini translation failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const translated = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!translated) throw new Error('Gemini returned empty translation');
  return translated;
}

async function translateWithOpenAI(text, sourceLang, targetLang) {
  const srcName = getLanguage(sourceLang)?.englishName || sourceLang;
  const tgtName = getLanguage(targetLang)?.englishName || targetLang;
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.openaiApiKey}`,
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      model: config.ai.openaiModel,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content: `You are a real-time spoken-call interpreter. Translate accurately and naturally from ${srcName} to ${tgtName}. Return ONLY the translated text.`,
        },
        { role: 'user', content: text },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI translation failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const translated = data?.choices?.[0]?.message?.content?.trim();
  if (!translated) throw new Error('OpenAI returned empty translation');
  return translated;
}

async function translateWithDeepL(text, sourceLang, targetLang) {
  const endpoint = config.ai.deeplApiKey.endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate';
  const params = new URLSearchParams({
    text,
    source_lang: sourceLang.toUpperCase(),
    target_lang: targetLang.toUpperCase() === 'EN' ? 'EN-US' : targetLang.toUpperCase(),
  });
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `DeepL-Auth-Key ${config.ai.deeplApiKey}`,
    },
    signal: AbortSignal.timeout(8000),
    body: params.toString(),
  });
  if (!res.ok) {
    throw new Error(`DeepL translation failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const translated = data?.translations?.[0]?.text?.trim();
  if (!translated) throw new Error('DeepL returned empty translation');
  return translated;
}

async function translateWithGoogleGtx(text, sourceLang, targetLang) {
  const sl = sourceLang === 'zh' ? 'zh-CN' : sourceLang;
  const tl = targetLang === 'zh' ? 'zh-CN' : targetLang;
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(7000),
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`GTX failed: HTTP ${res.status}`);
  const data = await res.json();
  const translated = Array.isArray(data?.[0]) ? data[0].map((p) => p?.[0] || '').join('').trim() : '';
  if (!translated) throw new Error('GTX returned empty translation');
  return translated;
}

async function translateText({ text, sourceLang, targetLang }) {
  const startedAt = Date.now();
  const src = getLanguage(sourceLang)?.code || 'ar';
  const tgt = getLanguage(targetLang)?.code || 'en';
  const engine = resolveTranslationEngine();

  if (src === tgt) {
    return {
      originalText: text,
      translatedText: text,
      sourceLang: src,
      targetLang: tgt,
      provider: 'identity',
      latencyMs: 0,
    };
  }

  let translatedText = '';
  let usedProvider = engine;

  try {
    if (engine === 'gemini') {
      translatedText = await translateWithGemini(text, src, tgt);
    } else if (engine === 'openai') {
      translatedText = await translateWithOpenAI(text, src, tgt);
    } else if (engine === 'deepl') {
      translatedText = await translateWithDeepL(text, src, tgt);
    } else {
      // Exact/intent local match first, then free live Google GTX translation for arbitrary sentences
      const localCheck = offlineTranslate(text, src, tgt);
      if (!localCheck.includes('معاينة دون اتصال')) {
        translatedText = localCheck;
        usedProvider = 'offline-phrasebook';
      } else {
        translatedText = await translateWithGoogleGtx(text, src, tgt);
        usedProvider = 'google-translate';
      }
    }
  } catch (err) {
    translatedText = offlineTranslate(text, src, tgt);
    usedProvider = 'offline-fallback';
    return {
      originalText: text,
      translatedText,
      sourceLang: src,
      targetLang: tgt,
      provider: usedProvider,
      latencyMs: Date.now() - startedAt,
      warning: err.message,
    };
  }

  return {
    originalText: text,
    translatedText,
    sourceLang: src,
    targetLang: tgt,
    provider: usedProvider,
    latencyMs: Date.now() - startedAt,
  };
}

function summarizeTranscript(segments, targetLang = 'ar') {
  if (!segments || segments.length === 0) {
    return targetLang === 'ar'
      ? 'لا توجد مقاطع نصية مسجلة لهذه الجلسة بعد.'
      : 'No transcript segments recorded for this session yet.';
  }
  const speakerCount = new Set(segments.filter((s) => s.speaker !== 'system').map((s) => s.speaker)).size || 1;
  const contentSegs = segments.filter((s) => s.speaker !== 'system');
  const displayList = contentSegs.length > 0 ? contentSegs : segments;
  const langs = Array.from(new Set(segments.map((s) => s.originalLang)));
  const langNames = langs.map((c) => getLanguage(c)?.name || c).join(' ⇄ ');
  const firstSnippet = (displayList[0].translatedText || displayList[0].originalText || '').slice(0, 90);
  const lastSnippet = (displayList[displayList.length - 1].translatedText || displayList[displayList.length - 1].originalText || '').slice(0, 90);

  if (targetLang === 'ar') {
    return `ملخص الجلسة (${langNames}): ${displayList.length} رسالة بين ${speakerCount} أطراف. بدأت بـ «${firstSnippet}» وانتهت بـ «${lastSnippet}».`;
  }
  return `Session summary (${langNames}): ${displayList.length} utterances across ${speakerCount} participants. Opened with "${firstSnippet}" and closed with "${lastSnippet}".`;
}

module.exports = {
  PHRASE_GROUPS,
  normalizeText,
  translateText,
  offlineTranslate,
  summarizeTranscript,
};
