'use strict';

const { createSampleWavBuffer, saveAudioFile } = require('./audioStore');
const { extractHeuristicSummary } = require('./summarizer');

function seedDemoData(db, audioDir) {
  if (db.countContacts() === 0) {
    const contacts = [
      { id: 'cnt_kenji', name: 'Kenji Tanaka', phone: '+81355501928', preferredLang: 'ja', notes: 'شريك أعمال — طوكيو' },
      { id: 'cnt_sarah', name: 'Sarah Jenkins', phone: '+14155550199', preferredLang: 'en', notes: 'تنسيق السفر والمؤتمر' },
      { id: 'cnt_claire', name: 'Claire Moreau', phone: '+33142685300', preferredLang: 'fr', notes: 'حجز فندق باريس' },
    ];
    for (const c of contacts) {
      db.createContact(c);
    }
  }

  if (db.countCalls() > 0) return;

  const now = Date.now();
  const samples = [
    {
      id: 'call_demo_ar_ja',
      title: 'اجتماع شراكة طوكيو — Kenji Tanaka',
      mode: 'call',
      status: 'ended',
      remotePhone: '+81355501928',
      sourceLang: 'ar',
      targetLang: 'ja',
      durationSeconds: 185,
      toneHz: 440,
      createdAt: new Date(now - 2 * 3600 * 1000).toISOString(),
      endedAt: new Date(now - 2 * 3600 * 1000 + 185000).toISOString(),
      segments: [
        {
          speaker: 'system',
          originalLang: 'ar',
          originalText: 'تنبيه: هذه المكالمة يتم تسجيلها الآن. بالاستمرار في المكالمة فأنت توافق على التسجيل.',
          translatedLang: 'ja',
          translatedText: 'お知らせ：この通話は録音されています。通話を続けることで、録音に同意したことになります。',
          timestampMs: 0,
        },
        {
          speaker: 'source',
          originalLang: 'ar',
          originalText: 'مرحباً، كيف حالك؟ يسعدني التعرف عليك والتحدث معك اليوم.',
          translatedLang: 'ja',
          translatedText: 'こんにちは、お元気ですか？今日お会いしてお話しできて嬉しいです。',
          timestampMs: 6500,
        },
        {
          speaker: 'target',
          originalLang: 'ja',
          originalText: 'こちらこそ、お話しできて嬉しいです。会議の時間を決めましょう。',
          translatedLang: 'ar',
          translatedText: 'وأنا كذلك سعيد بالتحدث معك. لنتفق على موعد الاجتماع.',
          timestampMs: 14000,
        },
        {
          speaker: 'source',
          originalLang: 'ar',
          originalText: 'هل يمكنني مراجعة التفاصيل وإرسالها لك بعد المكالمة؟',
          translatedLang: 'ja',
          translatedText: '詳細を確認して、通話の後に送ってもいいですか？',
          timestampMs: 24500,
        },
        {
          speaker: 'target',
          originalLang: 'ja',
          originalText: 'お時間とご協力をいただき、本当にありがとうございます。',
          translatedLang: 'ar',
          translatedText: 'شكراً جزيلاً على وقتك ومساعدتك.',
          timestampMs: 32000,
        },
      ],
    },
    {
      id: 'call_demo_ar_en',
      title: 'لقاء مباشر في المطار — Sarah Jenkins',
      mode: 'face_to_face',
      status: 'ended',
      remotePhone: null,
      sourceLang: 'ar',
      targetLang: 'en',
      durationSeconds: 92,
      toneHz: 523.25,
      createdAt: new Date(now - 24 * 3600 * 1000).toISOString(),
      endedAt: new Date(now - 24 * 3600 * 1000 + 92000).toISOString(),
      segments: [
        {
          speaker: 'system',
          originalLang: 'ar',
          originalText: 'تنبيه: هذه الجلسة يتم تسجيلها الآن بموافقة الطرفين.',
          translatedLang: 'en',
          translatedText: 'Notice: This session is now being recorded with both participants’ consent.',
          timestampMs: 0,
        },
        {
          speaker: 'source',
          originalLang: 'ar',
          originalText: 'أين أقرب محطة قطار؟',
          translatedLang: 'en',
          translatedText: 'Where is the nearest train station?',
          timestampMs: 5000,
        },
        {
          speaker: 'target',
          originalLang: 'en',
          originalText: 'Could you please speak a little more slowly?',
          translatedLang: 'ar',
          translatedText: 'هل يمكنك التحدث ببطء أكثر من فضلك؟',
          timestampMs: 11200,
        },
        {
          speaker: 'target',
          originalLang: 'en',
          originalText: 'Yes, I understand you clearly. Let us agree on the meeting time.',
          translatedLang: 'ar',
          translatedText: 'نعم، أفهمك جيداً. لنتفق على موعد الاجتماع.',
          timestampMs: 19000,
        },
      ],
    },
    {
      id: 'call_demo_ar_fr',
      title: 'تواصل فندق باريس — Claire Moreau',
      mode: 'call',
      status: 'ended',
      remotePhone: '+33142685300',
      sourceLang: 'ar',
      targetLang: 'fr',
      durationSeconds: 118,
      toneHz: 392,
      createdAt: new Date(now - 3 * 24 * 3600 * 1000).toISOString(),
      endedAt: new Date(now - 3 * 24 * 3600 * 1000 + 118000).toISOString(),
      segments: [
        {
          speaker: 'system',
          originalLang: 'ar',
          originalText: 'تنبيه: هذه المكالمة يتم تسجيلها الآن. بالاستمرار في المكالمة فأنت توافق على التسجيل.',
          translatedLang: 'fr',
          translatedText: 'Avis : cet appel est en cours d’enregistrement. En restant en ligne, vous acceptez l’enregistrement.',
          timestampMs: 0,
        },
        {
          speaker: 'source',
          originalLang: 'ar',
          originalText: 'مرحباً، كيف حالك؟',
          translatedLang: 'fr',
          translatedText: 'Bonjour, comment allez-vous ?',
          timestampMs: 4200,
        },
        {
          speaker: 'target',
          originalLang: 'fr',
          originalText: 'Merci beaucoup pour votre temps et votre aide.',
          translatedLang: 'ar',
          translatedText: 'شكراً جزيلاً على وقتك ومساعدتك.',
          timestampMs: 11500,
        },
      ],
    },
  ];

  for (const s of samples) {
    const filename = `${s.id}.wav`;
    const wav = createSampleWavBuffer({ durationSeconds: 4.5, toneHz: s.toneHz });
    saveAudioFile(audioDir, filename, wav);
    const analysis = extractHeuristicSummary(s.segments, s.sourceLang);

    db.createCall({
      id: s.id,
      title: s.title,
      mode: s.mode,
      status: s.status,
      remotePhone: s.remotePhone,
      sourceLang: s.sourceLang,
      targetLang: s.targetLang,
      translationEnabled: true,
      sourceTranslateEnabled: true,
      targetTranslateEnabled: true,
      isRecording: false,
      consentAnnounced: true,
      consentLanguages: [s.sourceLang, s.targetLang],
      consentAnnouncedAt: s.createdAt,
      durationSeconds: s.durationSeconds,
      audioFilename: filename,
      audioMime: 'audio/wav',
      summary: analysis.summary,
      actionItems: analysis.actionItems,
      createdAt: s.createdAt,
      endedAt: s.endedAt,
    });

    for (const seg of s.segments) {
      db.addSegment({
        callId: s.id,
        speaker: seg.speaker,
        originalLang: seg.originalLang,
        originalText: seg.originalText,
        translatedLang: seg.translatedLang,
        translatedText: seg.translatedText,
        provider: 'seed',
        timestampMs: seg.timestampMs,
        createdAt: s.createdAt,
      });
    }
  }
}

if (require.main === module) {
  const { config } = require('./config');
  const { createDatabase } = require('./db');
  const db = createDatabase(config.dbPath);
  seedDemoData(db, config.audioDir);
  console.log(`Seeded ${db.countCalls()} demo sessions in ${config.dbPath}`);
  db.close();
}

module.exports = { seedDemoData };
