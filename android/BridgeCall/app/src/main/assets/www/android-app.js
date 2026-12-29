'use strict';

(function () {
  const native = window.BridgeNative || null;

  const LANGS = [
    { code: 'ar', name: 'العربية', flag: '🇪🇬', bcp47: 'ar-EG', dir: 'rtl', prefixes: ['+20','+966','+971','+965','+974','+962','+961','+212','+213','+216'], consent: 'تنبيه: هذه المكالمة يتم تسجيلها الآن. بالاستمرار في المكالمة فأنت توافق على التسجيل.' },
    { code: 'en', name: 'English', flag: '🇺🇸', bcp47: 'en-US', dir: 'ltr', prefixes: ['+1','+44','+61','+64'], consent: 'Notice: This call is now being recorded. By staying on the line, you consent to the recording.' },
    { code: 'ja', name: '日本語', flag: '🇯🇵', bcp47: 'ja-JP', dir: 'ltr', prefixes: ['+81'], consent: 'お知らせ：この通話は録音されています。通話を続けることで、録音に同意したことになります。' },
    { code: 'fr', name: 'Français', flag: '🇫🇷', bcp47: 'fr-FR', dir: 'ltr', prefixes: ['+33','+32','+41'], consent: 'Avis : cet appel est en cours d’enregistrement. En restant en ligne, vous acceptez l’enregistrement.' },
    { code: 'es', name: 'Español', flag: '🇪🇸', bcp47: 'es-ES', dir: 'ltr', prefixes: ['+34','+52','+54','+57'], consent: 'Aviso: esta llamada se está grabando. Al permanecer en la línea, usted acepta la grabación.' },
    { code: 'de', name: 'Deutsch', flag: '🇩🇪', bcp47: 'de-DE', dir: 'ltr', prefixes: ['+49','+43'], consent: 'Hinweis: Dieses Gespräch wird jetzt aufgezeichnet. Wenn Sie in der Leitung bleiben, stimmen Sie der Aufzeichnung zu.' },
    { code: 'tr', name: 'Türkçe', flag: '🇹🇷', bcp47: 'tr-TR', dir: 'ltr', prefixes: ['+90'], consent: 'Bilgilendirme: Bu görüşme kaydedilmektedir. Hatta kalarak kayda onay vermiş olursunuz.' },
    { code: 'zh', name: '中文', flag: '🇨🇳', bcp47: 'zh-CN', dir: 'ltr', prefixes: ['+86'], consent: '提示：本通话正在录音。继续通话即表示您同意录音。' },
    { code: 'ko', name: '한국어', flag: '🇰🇷', bcp47: 'ko-KR', dir: 'ltr', prefixes: ['+82'], consent: '안내: 이 통화는 녹음되고 있습니다. 통화를 계속하시면 녹음에 동의하는 것으로 간주됩니다.' },
    { code: 'it', name: 'Italiano', flag: '🇮🇹', bcp47: 'it-IT', dir: 'ltr', prefixes: ['+39'], consent: 'Avviso: questa chiamata è in corso di registrazione.' },
    { code: 'pt', name: 'Português', flag: '🇧🇷', bcp47: 'pt-BR', dir: 'ltr', prefixes: ['+55','+351'], consent: 'Aviso: esta chamada está sendo gravada.' },
    { code: 'ru', name: 'Русский', flag: '🇷🇺', bcp47: 'ru-RU', dir: 'ltr', prefixes: ['+7'], consent: 'Уведомление: этот звонок записывается.' },
    { code: 'hi', name: 'हिन्दी', flag: '🇮🇳', bcp47: 'hi-IN', dir: 'ltr', prefixes: ['+91'], consent: 'सूचना: यह कॉल रिकॉर्ड की जा रही है।' },
    { code: 'id', name: 'Indonesia', flag: '🇮🇩', bcp47: 'id-ID', dir: 'ltr', prefixes: ['+62'], consent: 'Pemberitahuan: panggilan ini sedang direkam.' },
  ];

  // Rich offline phrasebook (MSA + Egyptian Arabic -> 14 languages)
  const PHRASES = [
    { cat: 'greeting', ar: 'كيف حالك؟', en: 'How are you?', ja: 'お元気ですか？', fr: 'Comment allez-vous ?', es: '¿Cómo estás?', de: 'Wie geht es Ihnen?', tr: 'Nasılsınız?', zh: '你好吗？', ko: '잘 지내세요?', it: 'Come stai?', pt: 'Como você está?', ru: 'Как дела?', hi: 'आप कैसे हैं?', id: 'Apa kabar?' },
    { cat: 'greeting', ar: 'مرحباً، كيف حالك؟', en: 'Hello, how are you?', ja: 'こんにちは、お元気ですか？', fr: 'Bonjour, comment allez-vous ?', es: 'Hola, ¿cómo estás?', de: 'Hallo, wie geht es Ihnen?', tr: 'Merhaba, nasılsınız?', zh: '你好，你好吗？', ko: '안녕하세요, 잘 지내세요?', it: 'Ciao, come stai?', pt: 'Olá, como você está?', ru: 'Здравствуйте, как дела?', hi: 'नमस्ते, आप कैसे हैं?', id: 'Halo, apa kabar?' },
    { cat: 'greeting', ar: 'صباح الخير', en: 'Good morning', ja: 'おはようございます', fr: 'Bonjour', es: 'Buenos días', de: 'Guten Morgen', tr: 'Günaydın', zh: '早上好', ko: '좋은 아침입니다', it: 'Buongiorno', pt: 'Bom dia', ru: 'Доброе утро', hi: 'सुप्रभात', id: 'Selamat pagi' },
    { cat: 'greeting', ar: 'مساء الخير', en: 'Good evening', ja: 'こんばんは', fr: 'Bonsoir', es: 'Buenas noches', de: 'Guten Abend', tr: 'İyi akşamlar', zh: '晚上好', ko: '안녕하세요', it: 'Buonasera', pt: 'Boa noite', ru: 'Добрый вечер', hi: 'शुभ संध्या', id: 'Selamat malam' },
    { cat: 'greeting', ar: 'أنا بخير والحمد لله', en: 'I am fine, thank you', ja: '元気です、ありがとうございます', fr: 'Je vais bien, merci', es: 'Estoy bien, gracias', de: 'Mir geht es gut, danke', tr: 'İyiyim, teşekkürler', zh: '我很好，谢谢', ko: '잘 지냅니다, 감사합니다', it: 'Sto bene, grazie', pt: 'Estou bem, obrigado', ru: 'У меня всё хорошо, спасибо', hi: 'मैं ठीक हूँ, धन्यवाद', id: 'Saya baik-baik saja, terima kasih' },
    { cat: 'greeting', ar: 'يسعدني التعرف عليك والتحدث معك اليوم.', en: 'It is a pleasure to meet you today.', ja: '今日お会いしてお話しできて嬉しいです。', fr: 'Je suis ravi de vous rencontrer aujourd’hui.', es: 'Es un placer conocerte hoy.', de: 'Schön, Sie heute kennenzulernen.', tr: 'Bugün tanıştığımıza memnun oldum.', zh: '很高兴今天认识您。', ko: '오늘 만나서 반갑습니다.', it: 'È un piacere conoscerti oggi.', pt: 'É um prazer conhecê-lo hoje.', ru: 'Приятно познакомиться сегодня.', hi: 'आज आपसे मिलकर खुशी हुई।', id: 'Senang bertemu Anda hari ini.' },
    { cat: 'greeting', ar: 'شكراً جزيلاً على وقتك ومساعدتك.', en: 'Thank you very much for your time and help.', ja: 'お時間とご協力をありがとうございます。', fr: 'Merci beaucoup pour votre temps.', es: 'Muchas gracias por tu tiempo.', de: 'Vielen Dank für Ihre Zeit.', tr: 'Zamanınız için çok teşekkür ederim.', zh: '非常感谢您的时间。', ko: '시간 내주셔서 감사합니다.', it: 'Grazie mille per il tuo tempo.', pt: 'Muito obrigado pelo seu tempo.', ru: 'Большое спасибо за ваше время.', hi: 'आपके समय के लिए धन्यवाद।', id: 'Terima kasih banyak.' },
    { cat: 'greeting', ar: 'من فضلك', en: 'Please', ja: 'お願いします', fr: 'S’il vous plaît', es: 'Por favor', de: 'Bitte', tr: 'Lütfen', zh: '请', ko: '부탁합니다', it: 'Per favore', pt: 'Por favor', ru: 'Пожалуйста', hi: 'कृपया', id: 'Tolong' },
    { cat: 'greeting', ar: 'آسف، لا أفهم', en: 'Sorry, I do not understand', ja: 'すみません、分かりません', fr: 'Désolé, je ne comprends pas', es: 'Lo siento, no entiendo', de: 'Entschuldigung, ich verstehe nicht', tr: 'Üzgünüm, anlamıyorum', zh: '抱歉，我不明白', ko: '죄송합니다, 이해하지 못했습니다', it: 'Scusa, non capisco', pt: 'Desculpe, não entendo', ru: 'Извините, я не понимаю', hi: 'माफ़ कीजिए, मैं नहीं समझा', id: 'Maaf, saya tidak mengerti' },
    { cat: 'greeting', ar: 'مع السلامة، إلى اللقاء', en: 'Goodbye, see you soon', ja: 'さようなら、また会いましょう', fr: 'Au revoir, à bientôt', es: 'Adiós, hasta pronto', de: 'Auf Wiedersehen, bis bald', tr: 'Hoşça kalın, görüşürüz', zh: '再见，回头见', ko: '안녕히 가세요, 또 만나요', it: 'Arrivederci, a presto', pt: 'Tchau, até logo', ru: 'До свидания, до скорого', hi: 'अलविदा, जल्द मिलते हैं', id: 'Selamat tinggal, sampai jumpa' },
    { cat: 'travel', ar: 'أين أقرب محطة قطار؟', en: 'Where is the nearest train station?', ja: '一番近い駅はどこですか？', fr: 'Où est la gare la plus proche ?', es: '¿Dónde está la estación más cercana?', de: 'Wo ist der nächste Bahnhof?', tr: 'En yakın tren istasyonu nerede?', zh: '最近的火车站在哪里？', ko: '가장 가까운 역은 어디인가요?', it: 'Dov’è la stazione più vicina?', pt: 'Onde fica a estação mais próxima?', ru: 'Где ближайший вокзал?', hi: 'निकटतम स्टेशन कहाँ है?', id: 'Di mana stasiun terdekat?' },
    { cat: 'travel', ar: 'كم ثمن هذا من فضلك؟', en: 'How much does this cost, please?', ja: 'これはいくらですか？', fr: 'Combien coûte ceci, s’il vous plaît ?', es: '¿Cuánto cuesta esto?', de: 'Wie viel kostet das?', tr: 'Bunun fiyatı ne kadar?', zh: '请问这个多少钱？', ko: '이것은 얼마인가요?', it: 'Quanto costa questo?', pt: 'Quanto custa isso?', ru: 'Сколько это стоит?', hi: 'इसकी कीमत कितनी है?', id: 'Berapa harganya?' },
    { cat: 'travel', ar: 'لدي حجز باسمي في الفندق.', en: 'I have a hotel reservation under my name.', ja: '私の名前でホテルの予約があります。', fr: 'J’ai une réservation d’hôtel à mon nom.', es: 'Tengo una reserva de hotel a mi nombre.', de: 'Ich habe eine Hotelreservierung.', tr: 'Otel rezervasyonum var.', zh: '我有酒店预订。', ko: '호텔 예약이 있습니다.', it: 'Ho una prenotazione in hotel.', pt: 'Tenho reserva no hotel.', ru: 'У меня бронь в отеле.', hi: 'मेरा होटल आरक्षण है।', id: 'Saya punya reservasi hotel.' },
    { cat: 'business', ar: 'نعم، أفهمك جيداً. لنتفق على موعد الاجتماع.', en: 'Yes, let us agree on the meeting time.', ja: 'はい、会議の時間を決めましょう。', fr: 'Oui, convenons de l’heure de la réunion.', es: 'Sí, acordemos la hora de la reunión.', de: 'Ja, vereinbaren wir die Besprechungszeit.', tr: 'Evet, toplantı saatini kararlaştıralım.', zh: '是的，我们来确认会议时间。', ko: '네, 회의 시간을 정합시다.', it: 'Sì, concordiamo la riunione.', pt: 'Sim, vamos combinar a reunião.', ru: 'Да, согласуем время встречи.', hi: 'हाँ, बैठक का समय तय करें।', id: 'Ya, mari sepakati waktu rapat.' },
    { cat: 'business', ar: 'ما هو السعر النهائي وموعد التسليم المتوقع؟', en: 'What is the final price and expected delivery date?', ja: '最終価格と予定の納期を教えていただけますか？', fr: 'Quel est le prix final et la date de livraison ?', es: '¿Cuál es el precio final y la fecha de entrega?', de: 'Wie lautet der Endpreis und Liefertermin?', tr: 'Son fiyat ve teslim tarihi nedir?', zh: '最终价格和交付日期是多少？', ko: '최종 가격과 납기일은 언제인가요?', it: 'Qual è il prezzo finale e la consegna?', pt: 'Qual o preço final e entrega?', ru: 'Какова итоговая цена и доставка?', hi: 'अंतिम कीमत और डिलीवरी कब है?', id: 'Berapa harga akhir dan pengiriman?' },
    { cat: 'emergency', ar: 'من فضلك أحتاج مساعدة طبية أو مستشفى قريب.', en: 'Please, I need medical help or a nearby hospital.', ja: '助けてください、医療の助けか近くの病院が必要です。', fr: 'J’ai besoin d’une aide médicale ou d’un hôpital proche.', es: 'Necesito ayuda médica o un hospital cercano.', de: 'Ich brauche medizinische Hilfe oder ein Krankenhaus.', tr: 'Tıbbi yardıma veya hastaneye ihtiyacım var.', zh: '我需要医疗帮助或附近的医院。', ko: '의료 지원이나 가까운 병원이 필요합니다.', it: 'Ho bisogno di aiuto medico o un ospedale.', pt: 'Preciso de ajuda médica ou hospital.', ru: 'Мне нужна медицинская помощь или больница.', hi: 'मुझे चिकित्सा सहायता या अस्पताल चाहिए।', id: 'Saya butuh bantuan medis atau rumah sakit.' },
  ];

  // Offline intent rules including Egyptian Arabic everyday expressions
  const INTENT_RULES = [
    { re: /كيف حال|عامل اي|عامله اي|ازيك|ازي حضرتك|اخبارك|how are you|お元気|comment allez/, idx: 0 },
    { re: /صباح الخير|صباح النور|good morning|おはよう/, idx: 2 },
    { re: /مساء الخير|مساء النور|good evening|こんばんは/, idx: 3 },
    { re: /انا بخير|انا كويس|الحمد لله|تمام|كله تمام|i am fine/, idx: 4 },
    { re: /يسعدني|تشرفت|تشرفنا|nice to meet|pleasure/, idx: 5 },
    { re: /شكر|متشكر|الف شكر|thank|ありがとう|merci|gracias/, idx: 6 },
    { re: /من فضلك|لو سمحت|ممكن بعد اذنك|please/, idx: 7 },
    { re: /مش فاهم|لا افهم|معرفش|اسف|آسف|sorry|dont understand/, idx: 8 },
    { re: /مع السلامه|باي|الي اللقاء|goodbye|see you|さようなら/, idx: 9 },
    { re: /قطار|محطه|train|station|駅/, idx: 10 },
    { re: /كم ثمن|بكام|السعر كام|how much|cost|いくら/, idx: 11 },
    { re: /حجز|فندق|hotel|reservation|予約/, idx: 12 },
    { re: /اجتماع|موعد|meeting|会議/, idx: 13 },
    { re: /السعر النهائي|تسليم|delivery|final price|納期/, idx: 14 },
    { re: /طبي|مستشفي|اسعاف|طوارئ|medical|hospital|病院/, idx: 15 },
    { re: /مرحبا|اهلا|السلام عليكم|الو|hello|hi|hey|こんにちは/, idx: 1 },
  ];

  const DEFAULT_CONTACTS = [
    { id: 'c1', name: 'Sarah Jenkins', phone: '+14155550199', lang: 'en' },
    { id: 'c2', name: 'Kenji Tanaka', phone: '+81355501928', lang: 'ja' },
    { id: 'c3', name: 'Claire Moreau', phone: '+33142685300', lang: 'fr' },
  ];

  const DEFAULT_LIBRARY = [
    {
      id: 'demo_ar_en',
      title: 'تجربة سريعة — العربية ⇄ الإنجليزية',
      mode: 'face_to_face',
      consent: ['ar', 'en'],
      durationSec: 25,
      audioPath: null,
      segments: [
        { sp: 'source', oL: 'ar', o: 'كيف حالك؟', tL: 'en', t: 'How are you?' },
        { sp: 'target', oL: 'en', o: 'I am fine, thank you', tL: 'ar', t: 'أنا بخير والحمد لله' },
      ],
    },
  ];

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem('bridgecall.android.' + key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },
    set(key, val) {
      try {
        localStorage.setItem('bridgecall.android.' + key, JSON.stringify(val));
      } catch {}
    },
  };

  const state = {
    tab: 'bridge',
    cat: 'all',
    f2f: [],
    callSegs: [],
    recording: false,
    recTimer: null,
    recSec: 0,
    rate: Number(store.get('rate', 1.0)),
    pitch: Number(store.get('pitch', 1.0)),
    tone: String(store.get('tone', 'normal')),
    autoSpeak: store.get('autoSpeak', true) !== false,
    serverUrl: String(store.get('serverUrl', '')),
    geminiKey: String(store.get('geminiKey', '')),
    library: store.get('library', DEFAULT_LIBRARY),
    contacts: store.get('contacts', DEFAULT_CONTACTS),
  };

  const pendingTranslations = new Map();
  let reqCounter = 0;

  const $ = (id) => document.getElementById(id);
  const getLang = (c) => LANGS.find((l) => l.code === c) || LANGS[0];
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const normAr = (s) =>
    String(s || '')
      .trim()
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[.,!?؟。、！،:;'"’“”()]/g, '')
      .replace(/\s+/g, ' ');
  const fmt = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  function toast(msg) {
    if (native && native.toast) {
      native.toast(msg);
      return;
    }
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2800);
  }

  function speak(text, code) {
    if (!text) return;
    const lang = getLang(code);
    if (native && native.speakWithTone) {
      native.speakWithTone(text, lang.code, lang.bcp47, state.rate, state.pitch, state.tone, state.serverUrl);
      return;
    }
    if (native && native.speak) {
      native.speak(text, lang.bcp47, state.rate);
      return;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang.bcp47;
        u.rate = state.rate;
        u.pitch = state.pitch;
        window.speechSynthesis.speak(u);
      } catch {}
    }
  }

  function speakSeq(items) {
    if (native && native.speakSequence) {
      native.speakSequence(JSON.stringify(items), state.rate);
      return;
    }
    items.forEach((it) => speak(it.text, it.code));
  }

  function offlineLookup(text, from, to) {
    if (from === to) return text;
    const n = normAr(text);
    for (const p of PHRASES) {
      for (const [k, v] of Object.entries(p)) {
        if (k !== 'cat' && normAr(v) === n) return p[to] || p.en;
      }
    }
    for (const rule of INTENT_RULES) {
      if (rule.re.test(n)) {
        const hit = PHRASES[rule.idx];
        return hit[to] || hit.en;
      }
    }
    return null;
  }

  function translateViaNative(text, from, to) {
    return new Promise((resolve) => {
      if (!native || !native.translateAsync) {
        resolve({ ok: false, translatedText: '', provider: 'none' });
        return;
      }
      const reqId = 'tr_' + (++reqCounter) + '_' + Date.now();
      const timer = setTimeout(() => {
        pendingTranslations.delete(reqId);
        resolve({ ok: false, translatedText: '', provider: 'timeout' });
      }, 12000);

      pendingTranslations.set(reqId, (detail) => {
        clearTimeout(timer);
        resolve(detail);
      });

      native.translateAsync(reqId, text, from, to, state.serverUrl, state.geminiKey);
    });
  }

  /**
   * Smart multi-layer translator:
   *  1) Same language -> identity
   *  2) If Gemini key or custom server set -> call native async online FIRST
   *  3) Try instant exact/intent offline dictionary (handles Egyptian Arabic!)
   *  4) Otherwise call free live MyMemory HTTPS API via native Java (NO CORS!)
   *  5) Never silently return untranslated source script as if it were translated!
   */
  async function translate(text, from, to) {
    const clean = String(text || '').trim();
    if (!clean) return { text: '', ok: false, provider: 'empty' };
    if (from === to) return { text: clean, ok: true, provider: 'identity' };

    const hasPremiumOnline = Boolean(state.geminiKey || state.serverUrl);
    if (!hasPremiumOnline) {
      const localExact = offlineLookup(clean, from, to);
      // Use offline immediately only when exact match found; otherwise prefer full online translation
      const n = normAr(clean);
      const isExact = PHRASES.some((p) => Object.entries(p).some(([k, v]) => k !== 'cat' && normAr(v) === n));
      if (isExact && localExact) {
        return { text: localExact, ok: true, provider: 'offline-exact' };
      }
    }

    // Live online translation through native Java bridge
    const online = await translateViaNative(clean, from, to);
    if (online && online.ok && online.translatedText) {
      return { text: online.translatedText, ok: true, provider: online.provider };
    }

    // Fallback to offline dictionary intent match
    const localHit = offlineLookup(clean, from, to);
    if (localHit) {
      return { text: localHit, ok: true, provider: 'offline-phrase' };
    }

    return {
      text: 'تعذرت الترجمة — تأكد من الاتصال بالإنترنت أو أضف مفتاح Gemini في الإعدادات.',
      ok: false,
      provider: 'error',
    };
  }

  function fillSelect(el, sel) {
    el.innerHTML = LANGS.map((l) => `<option value="${l.code}" ${l.code === sel ? 'selected' : ''}>${l.flag} ${l.name}</option>`).join('');
  }

  function renderBubble(s) {
    const o = getLang(s.oL);
    const t = s.tL ? getLang(s.tL) : null;
    const lbl = s.sp === 'system' ? 'إشعار التسجيل' : s.sp === 'source' ? 'أنت' : 'الطرف الآخر';
    const speakTargetText = s.ok === false ? s.o : (s.t || s.o);
    const speakTargetLang = s.ok === false ? s.oL : (s.tL || s.oL);
    const badgeProvider = s.provider && s.provider !== 'loading' ? ` · ${esc(s.provider)}` : '';
    return `
      <div class="bubble ${esc(s.sp)}">
        <div class="bubble-meta">
          <span><strong>${lbl}</strong> · ${o.flag} ${o.name}${badgeProvider}</span>
          <span class="bubble-meta-actions">
            <button class="mini-btn" type="button" data-copy="${esc(speakTargetText)}">نسخ</button>
            <button class="mini-btn" type="button" data-say="${esc(speakTargetText)}" data-lang="${esc(speakTargetLang)}">استماع</button>
          </span>
        </div>
        <p class="bubble-orig" dir="${o.dir}">${esc(s.o)}</p>
        ${s.t ? `<p class="bubble-trans" dir="${s.ok === false ? 'rtl' : (t ? t.dir : 'auto')}">${s.ok === false ? '⚠️ ' : (t ? t.flag + ' ' : '')}${esc(s.t)}</p>` : ''}
      </div>`;
  }

  function bindBubble(root) {
    root.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', () => speak(b.dataset.say, b.dataset.lang)));
    root.querySelectorAll('[data-copy]').forEach((b) => {
      b.addEventListener('click', () => {
        if (native && native.copyText) native.copyText(b.dataset.copy);
        else navigator.clipboard?.writeText(b.dataset.copy).then(() => toast('تم النسخ'));
      });
    });
  }

  function renderF2F() {
    const feed = $('f2fFeed');
    feed.innerHTML = state.f2f.length
      ? state.f2f.map(renderBubble).join('')
      : `<div class="empty-state"><p class="empty-title">همزة وصل جاهز</p><p class="empty-desc">تحدث أو اكتب بالعربية (مثلاً: كيف حالك؟) لتُترجم وتُنطق فوراً باللغة المختارة.</p></div>`;
    bindBubble(feed);
    feed.scrollTop = feed.scrollHeight;
  }

  function renderChips() {
    const src = $('f2fSourceLang').value || 'ar';
    const list = state.cat === 'all' ? PHRASES.slice(0, 8) : PHRASES.filter((p) => p.cat === state.cat);
    const box = $('quickPhrases');
    box.innerHTML = list.map((p) => `<button class="chip" type="button" data-ph="${esc(p[src] || p.en)}">${esc(p[src] || p.en)}</button>`).join('');
    box.querySelectorAll('[data-ph]').forEach((b) => b.addEventListener('click', () => sendF2F('source', b.dataset.ph)));
  }

  async function sendF2F(sp, raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    const from = sp === 'source' ? $('f2fSourceLang').value : $('f2fTargetLang').value;
    const to = sp === 'source' ? $('f2fTargetLang').value : $('f2fSourceLang').value;

    const seg = { sp, oL: from, o: text, tL: to, t: 'جاري الترجمة...', ok: true, provider: 'loading' };
    state.f2f.push(seg);
    renderF2F();

    const result = await translate(text, from, to);
    seg.t = result.text;
    seg.ok = result.ok;
    seg.provider = result.provider;
    renderF2F();

    if (result.ok && state.autoSpeak) {
      speak(result.text, to);
    } else if (!result.ok) {
      toast('لا يوجد اتصال إنترنت لترجمة هذه الجملة');
    }
  }

  function renderConsent() {
    const s = getLang($('callSourceLang').value);
    const t = getLang($('callTargetLang').value);
    const arr = s.code === t.code ? [s] : [s, t];
    $('consentList').innerHTML = arr
      .map((l) => `<div class="consent-item"><div dir="${l.dir}"><strong>${l.flag} ${l.name}:</strong> ${esc(l.consent)}</div><button class="mini-btn" type="button" data-say="${esc(l.consent)}" data-lang="${l.code}">استماع</button></div>`)
      .join('');
    bindBubble($('consentList'));
    return arr;
  }

  function renderContacts() {
    $('contactsChips').innerHTML = state.contacts
      .map((c) => `<button class="contact-chip" type="button" data-c="${esc(c.id)}">${getLang(c.lang).flag} ${esc(c.name)}</button>`)
      .join('');
    $('contactsChips').querySelectorAll('[data-c]').forEach((b) => {
      b.addEventListener('click', () => {
        const c = state.contacts.find((x) => x.id === b.dataset.c);
        if (!c) return;
        $('callTitleInput').value = `مكالمة مع ${c.name}`;
        $('callPhoneInput').value = c.phone;
        $('callTargetLang').value = c.lang;
        renderConsent();
      });
    });
  }

  function renderCallFeed() {
    const feed = $('callFeed');
    feed.innerHTML = state.callSegs.length
      ? state.callSegs.map(renderBubble).join('')
      : `<div class="empty-state"><p class="empty-desc">ابدأ بإذاعة إشعار التسجيل للطرفين أو أضف أول جملة.</p></div>`;
    bindBubble(feed);
  }

  function renderLibrary() {
    const q = ($('libSearch').value || '').trim().toLowerCase();
    const totalSec = state.library.reduce((a, b) => a + (b.durationSec || 0), 0);
    $('statsStrip').innerHTML = [
      [state.library.length, 'المحفوظات'],
      [state.contacts.length, 'جهات الاتصال'],
      [`${Math.max(1, Math.round(totalSec / 60))} د`, 'المدة الإجمالية'],
    ].map(([v, l]) => `<div class="stat-card"><span class="stat-value">${esc(v)}</span><span class="stat-label">${l}</span></div>`).join('');

    const filtered = state.library.filter(
      (item) => !q || (item.title + ' ' + item.segments.map((s) => s.o + ' ' + (s.t || '')).join(' ')).toLowerCase().includes(q)
    );
    const list = $('libList');
    list.innerHTML = filtered.length
      ? filtered
          .map(
            (item) => `
        <div class="surface-card" style="padding:14px;margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
            <strong>${esc(item.title)}</strong>
            <span class="badge badge-consent">✓ إشعار: ${(item.consent || []).map((c) => getLang(c).name).join('، ')}</span>
          </div>
          <p class="section-desc" style="margin-bottom:8px">المدة: ${fmt(item.durationSec || 0)} · ${item.segments.length} رسائل</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
            ${item.audioPath ? `<button class="btn btn-primary btn-sm" type="button" data-play="${esc(item.audioPath)}">▶ تشغيل التسجيل</button>` : ''}
            <button class="btn btn-soft btn-sm" type="button" data-share="${esc(item.id)}">مشاركة النص</button>
            <button class="btn btn-danger btn-sm" type="button" data-del="${esc(item.id)}">حذف</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">${item.segments.map(renderBubble).join('')}</div>
        </div>`
          )
          .join('')
      : `<div class="empty-state"><p class="empty-desc">لا توجد نتائج.</p></div>`;

    bindBubble(list);
    list.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => native?.playAudioFile(b.dataset.play)));
    list.querySelectorAll('[data-share]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = state.library.find((x) => x.id === b.dataset.share);
        if (!item) return;
        const body = item.segments.map((s) => `${s.o}${s.t ? '\n↳ ' + s.t : ''}`).join('\n\n');
        if (native && native.shareText) native.shareText(item.title, `${item.title}\n\n${body}`);
      });
    });
    list.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', () => {
        state.library = state.library.filter((x) => x.id !== b.dataset.del);
        store.set('library', state.library);
        renderLibrary();
        toast('تم حذف الجلسة');
      });
    });
  }

  function renderLangs() {
    const grid = $('langsGrid');
    grid.innerHTML = LANGS.map(
      (l) => `
      <div class="lang-card">
        <div class="lang-card-top">
          <span>${l.flag} ${l.name}</span>
          <button class="mini-btn" type="button" data-say="${esc(l.consent)}" data-lang="${l.code}">استماع</button>
        </div>
        <p class="lang-card-consent" dir="${l.dir}">${esc(l.consent)}</p>
      </div>`
    ).join('');
    bindBubble(grid);
  }

  function updateTtsDiagText(info) {
    const el = $('ttsDiagInfo');
    if (!el || !info) return;
    if (!info.ready) {
      el.textContent = 'محرك النطق غير جاهز بعد — اضغط "إعدادات النطق في الهاتف" وتأكد من تفعيل Google Speech Services.';
      return;
    }
    const list = (info.installedLangs || []).slice(0, 12).join(', ');
    el.textContent = `محرك النطق: ${info.engine} · اللغات المتوفرة صوتياً: ${list || 'اضغط تثبيت أصوات اللغات'}`;
  }

  function switchTab(t) {
    state.tab = t;
    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + t));
    if (t === 'library') renderLibrary();
  }

  window.__bridgeHandleBack = function () {
    if (state.tab !== 'bridge') {
      switchTab('bridge');
      return true;
    }
    return false;
  };

  // Native Events from MainActivity
  window.addEventListener('bridge-translate-result', (ev) => {
    const detail = ev.detail || {};
    const cb = pendingTranslations.get(detail.requestId);
    if (cb) {
      pendingTranslations.delete(detail.requestId);
      cb(detail);
    }
  });

  window.addEventListener('bridge-tts-ready', (ev) => {
    updateTtsDiagText(ev.detail);
  });

  window.addEventListener('bridge-speech-result', (ev) => {
    const { side, text } = ev.detail || {};
    if (!text) return;
    if (side === 'target') {
      $('f2fTargetInput').value = '';
      sendF2F('target', text);
    } else {
      $('f2fSourceInput').value = '';
      sendF2F('source', text);
    }
  });

  window.addEventListener('bridge-recording-started', () => {
    state.recording = true;
    $('recBadge').classList.remove('hidden');
    $('startRecBtn').classList.add('hidden');
    $('stopRecBtn').classList.remove('hidden');
    state.recSec = 0;
    clearInterval(state.recTimer);
    state.recTimer = setInterval(() => {
      state.recSec += 1;
      $('recTimer').textContent = fmt(state.recSec);
    }, 1000);
    toast('بدأ التسجيل بعد إذاعة الإشعار للطرفين');
  });

  // Init UI — Arabic ⇄ English default for instant intuitive testing!
  fillSelect($('f2fSourceLang'), 'ar');
  fillSelect($('f2fTargetLang'), 'en');
  fillSelect($('callSourceLang'), 'ar');
  fillSelect($('callTargetLang'), 'en');

  $('toneSelect').value = state.tone;
  $('pitchSlider').value = String(state.pitch);
  $('pitchVal').textContent = state.pitch.toFixed(2);
  $('rateSlider').value = String(state.rate);
  $('rateVal').textContent = `${state.rate.toFixed(2)}x`;
  $('autoSpeakSelect').value = String(state.autoSpeak);
  $('serverUrlInput').value = state.serverUrl;
  $('geminiKeyInput').value = state.geminiKey;
  $('statusText').textContent = state.geminiKey ? 'Gemini AI' : state.serverUrl ? 'مرتبط بالسيرفر' : 'ترجمة فورية';

  if (native && native.getAppInfo) {
    try {
      const info = JSON.parse(native.getAppInfo());
      $('deviceInfo').textContent = `الجهاز: ${info.device} · Android API ${info.sdkInt} · الإصدار ${info.version}`;
    } catch {}
  }
  if (native && native.getTtsDiagnostics) {
    try {
      updateTtsDiagText(JSON.parse(native.getTtsDiagnostics()));
    } catch {}
  }

  renderF2F();
  renderChips();
  renderConsent();
  renderContacts();
  renderCallFeed();
  renderLibrary();
  renderLangs();

  document.querySelectorAll('.nav-tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.querySelectorAll('#phraseCats .cat-pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.cat = b.dataset.cat;
      document.querySelectorAll('#phraseCats .cat-pill').forEach((x) => x.classList.toggle('active', x === b));
      renderChips();
    });
  });

  $('themeToggleBtn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  });

  $('f2fSourceLang').addEventListener('change', renderChips);
  $('f2fSourceSend').addEventListener('click', () => {
    const v = $('f2fSourceInput').value;
    $('f2fSourceInput').value = '';
    sendF2F('source', v);
  });
  $('f2fTargetSend').addEventListener('click', () => {
    const v = $('f2fTargetInput').value;
    $('f2fTargetInput').value = '';
    sendF2F('target', v);
  });
  $('f2fSourceInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('f2fSourceSend').click(); });
  $('f2fTargetInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('f2fTargetSend').click(); });
  $('f2fSourceMic').addEventListener('click', () => {
    if (native) native.startVoiceRecognition(getLang($('f2fSourceLang').value).bcp47, 'source');
    else toast('الميكروفون الأصلي متاح على جهاز أندرويد');
  });
  $('f2fTargetMic').addEventListener('click', () => {
    if (native) native.startVoiceRecognition(getLang($('f2fTargetLang').value).bcp47, 'target');
    else toast('الميكروفون الأصلي متاح على جهاز أندرويد');
  });
  $('swapBtn').addEventListener('click', () => {
    const a = $('f2fSourceLang').value;
    $('f2fSourceLang').value = $('f2fTargetLang').value;
    $('f2fTargetLang').value = a;
    renderChips();
  });
  $('flipBtn').addEventListener('click', () => $('targetCard').classList.toggle('flipped'));
  $('clearF2FBtn').addEventListener('click', () => { state.f2f = []; renderF2F(); });
  $('saveF2FBtn').addEventListener('click', () => {
    if (!state.f2f.length) return toast('ابدأ محادثة أولاً');
    const s = $('f2fSourceLang').value, t = $('f2fTargetLang').value;
    state.library.unshift({
      id: 'f2f_' + Date.now(),
      title: `لقاء مباشر (${getLang(s).name} ⇄ ${getLang(t).name})`,
      mode: 'face_to_face',
      consent: [s, t],
      durationSec: Math.max(10, state.f2f.length * 6),
      audioPath: null,
      segments: [...state.f2f],
    });
    store.set('library', state.library);
    toast('تم حفظ الجلسة في المحفوظات');
    switchTab('library');
  });

  $('callPhoneInput').addEventListener('input', () => {
    const p = $('callPhoneInput').value.replace(/[\s-]/g, '');
    const m = LANGS.find((l) => l.prefixes.some((pr) => p.startsWith(pr)));
    if (m) $('callTargetLang').value = m.code;
    renderConsent();
  });
  $('callSourceLang').addEventListener('change', renderConsent);
  $('callTargetLang').addEventListener('change', renderConsent);
  $('previewConsentBtn').addEventListener('click', () => {
    const list = renderConsent().map((l) => ({ code: l.code, bcp47: l.bcp47, text: l.consent }));
    speakSeq(list);
  });

  $('startRecBtn').addEventListener('click', () => {
    const list = renderConsent();
    const s = list[0];
    const t = list[1] || list[0];
    state.callSegs = [{ sp: 'system', oL: s.code, o: s.consent, tL: t.code, t: t.consent }];
    renderCallFeed();
    const consentPayload = list.map((l) => ({ code: l.code, bcp47: l.bcp47, text: l.consent }));
    if (native && native.startRecording) {
      native.startRecording('call_' + Date.now(), JSON.stringify(consentPayload));
    } else {
      window.dispatchEvent(new CustomEvent('bridge-recording-started'));
    }
  });

  $('stopRecBtn').addEventListener('click', () => {
    clearInterval(state.recTimer);
    let audioPath = null;
    let durationSec = state.recSec || 10;
    if (native && native.stopRecording) {
      try {
        const res = JSON.parse(native.stopRecording());
        if (res.path) audioPath = res.path;
        if (res.durationSeconds) durationSec = res.durationSeconds;
      } catch {}
    }
    state.recording = false;
    $('recBadge').classList.add('hidden');
    $('startRecBtn').classList.remove('hidden');
    $('stopRecBtn').classList.add('hidden');

    const title = $('callTitleInput').value.trim() || `جلسة مسجّلة (${getLang($('callSourceLang').value).name} ⇄ ${getLang($('callTargetLang').value).name})`;
    state.library.unshift({
      id: 'rec_' + Date.now(),
      title,
      mode: 'call',
      consent: renderConsent().map((l) => l.code),
      durationSec,
      audioPath,
      segments: [...state.callSegs],
    });
    store.set('library', state.library);
    state.callSegs = [];
    renderCallFeed();
    toast('تم حفظ التسجيل والنص');
    switchTab('library');
  });

  $('uttSendBtn').addEventListener('click', async () => {
    const text = $('uttInput').value.trim();
    if (!text) return;
    $('uttInput').value = '';
    const sp = $('uttSpeaker').value;
    const from = sp === 'source' ? $('callSourceLang').value : $('callTargetLang').value;
    const to = sp === 'source' ? $('callTargetLang').value : $('callSourceLang').value;

    const seg = { sp, oL: from, o: text, tL: to, t: 'جاري الترجمة...', ok: true, provider: 'loading' };
    state.callSegs.push(seg);
    renderCallFeed();

    const result = await translate(text, from, to);
    seg.t = result.text;
    seg.ok = result.ok;
    seg.provider = result.provider;
    renderCallFeed();
    if (result.ok && state.autoSpeak) speak(result.text, to);
  });

  $('libSearch').addEventListener('input', renderLibrary);
  $('toneSelect').addEventListener('change', (e) => {
    state.tone = e.target.value;
    if (state.tone === 'deep') state.pitch = 0.85;
    else if (state.tone === 'bright') state.pitch = 1.15;
    else state.pitch = 1.0;
    $('pitchSlider').value = String(state.pitch);
    $('pitchVal').textContent = state.pitch.toFixed(2);
    store.set('tone', state.tone);
    store.set('pitch', state.pitch);
  });
  $('pitchSlider').addEventListener('input', (e) => {
    state.pitch = Number(e.target.value);
    $('pitchVal').textContent = state.pitch.toFixed(2);
  });
  $('rateSlider').addEventListener('input', (e) => {
    state.rate = Number(e.target.value);
    $('rateVal').textContent = `${state.rate.toFixed(2)}x`;
  });
  $('autoSpeakSelect').addEventListener('change', (e) => {
    state.autoSpeak = e.target.value === 'true';
    store.set('autoSpeak', state.autoSpeak);
  });
  $('testVoiceBtn').addEventListener('click', () => {
    const targetCode = $('f2fTargetLang').value || 'en';
    const sample = targetCode === 'ar' ? 'مرحباً، كيف حالك اليوم؟' : targetCode === 'ja' ? 'こんにちは、お元気ですか？' : 'Hello, how are you today?';
    speak(sample, targetCode);
  });
  $('installVoicesBtn').addEventListener('click', () => {
    if (native && native.installTtsVoices) native.installTtsVoices();
    else toast('متاح على جهاز أندرويد');
  });
  $('openTtsSettingsBtn').addEventListener('click', () => {
    if (native && native.openTtsSettings) native.openTtsSettings();
    else toast('متاح على جهاز أندرويد');
  });
  $('saveSettingsBtn').addEventListener('click', () => {
    state.serverUrl = $('serverUrlInput').value.trim();
    state.geminiKey = $('geminiKeyInput').value.trim();
    store.set('serverUrl', state.serverUrl);
    store.set('geminiKey', state.geminiKey);
    store.set('rate', state.rate);
    store.set('pitch', state.pitch);
    store.set('tone', state.tone);
    store.set('autoSpeak', state.autoSpeak);
    $('statusText').textContent = state.geminiKey ? 'Gemini AI' : state.serverUrl ? 'مرتبط بالسيرفر' : 'ترجمة فورية';
    toast('تم حفظ الإعدادات بنجاح');
  });
})();
