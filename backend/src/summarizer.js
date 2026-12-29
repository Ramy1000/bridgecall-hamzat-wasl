'use strict';

const { config } = require('./config');
const { getLanguage } = require('./languages');

const ACTION_RULES = [
  {
    type: 'meeting',
    patterns: [/اجتماع/, /موعد/, /meeting/i, /会議/, /réunion/i, /reunión/i, /besprechung/i, /toplantı/i, /회의/],
    ar: 'تأكيد موعد الاجتماع ومشاركته مع الطرف الآخر.',
    en: 'Confirm and share the scheduled meeting time.',
    ja: '会議の日時を確定して共有する。',
  },
  {
    type: 'followup',
    patterns: [/تفاصيل/, /ارسال/, /إرسال/, /review/i, /send/i, /details/i, /送/, /詳細/, /envoyer/i, /enviar/i],
    ar: 'مراجعة التفاصيل المتفق عليها وإرسالها بعد المكالمة.',
    en: 'Review and send the agreed details after the call.',
    ja: '通話後に合意した詳細を確認して送信する。',
  },
  {
    type: 'pricing',
    patterns: [/سعر/, /ثمن/, /تكلفة/, /تسليم/, /price/i, /cost/i, /delivery/i, /いくら/, /価格/, /納期/, /prix/i, /entrega/i],
    ar: 'تأكيد السعر النهائي وموعد التسليم المتوقع.',
    en: 'Confirm the final pricing and expected delivery date.',
    ja: '最終価格と予定納期を確認する。',
  },
  {
    type: 'travel',
    patterns: [/حجز/, /فندق/, /قطار/, /محطة/, /hotel/i, /reservation/i, /station/i, /train/i, /予約/, /駅/, /hôtel/i, /gare/i],
    ar: 'متابعة تفاصيل الحجز أو مسار السفر والمحطة الأقرب.',
    en: 'Verify reservation details or the nearest transit route.',
    ja: '予約内容または最寄り駅・移動経路を確認する。',
  },
  {
    type: 'urgent',
    patterns: [/مساعدة طبية/, /مستشفى/, /طوارئ/, /medical/i, /hospital/i, /emergency/i, /病院/, /助け/, /médicale/i, /médica/i],
    ar: 'أولوية عاجلة: توفير المساعدة الطبية أو التوجه لأقرب مستشفى.',
    en: 'Urgent priority: arrange medical assistance or reach the nearest hospital.',
    ja: '緊急対応：医療支援または最寄り病院への連絡を行う。',
  },
];

function extractHeuristicSummary(segments, outputLang = 'ar') {
  const contentSegs = (segments || []).filter((s) => s.speaker !== 'system');
  if (contentSegs.length === 0) {
    return {
      summary:
        outputLang === 'ar'
          ? 'لا توجد رسائل مسجلة لهذه الجلسة بعد.'
          : outputLang === 'ja'
            ? 'このセッションにはまだ録音された発言がありません。'
            : 'No conversation utterances recorded for this session yet.',
      actionItems: [],
      keyTopics: [],
      provider: 'heuristic',
    };
  }

  const speakers = new Set(contentSegs.map((s) => s.speaker)).size || 1;
  const langs = Array.from(new Set(contentSegs.map((s) => s.originalLang)));
  const langNames = langs.map((c) => getLanguage(c)?.name || c).join(' ⇄ ');
  const combined = contentSegs
    .map((s) => `${s.originalText || ''} ${s.translatedText || ''}`)
    .join(' \n ');

  const actionItems = [];
  const keyTopics = [];
  for (const rule of ACTION_RULES) {
    if (rule.patterns.some((re) => re.test(combined))) {
      keyTopics.push(rule.type);
      actionItems.push(rule[outputLang] || rule.en);
    }
  }

  const first = (contentSegs[0].translatedText || contentSegs[0].originalText || '').slice(0, 80);
  const last = (contentSegs[contentSegs.length - 1].translatedText || contentSegs[contentSegs.length - 1].originalText || '').slice(0, 80);

  let summary;
  if (outputLang === 'ar') {
    summary = `ملخص الجلسة (${langNames}): ${contentSegs.length} رسالة بين ${speakers} أطراف. بدأت بـ «${first}» وانتهت بـ «${last}».`;
  } else if (outputLang === 'ja') {
    summary = `通話要約（${langNames}）: ${speakers}名による${contentSegs.length}件の発言。「${first}」で始まり「${last}」で終了しました。`;
  } else {
    summary = `Session summary (${langNames}): ${contentSegs.length} utterances across ${speakers} participants. Started with "${first}" and ended with "${last}".`;
  }

  return { summary, actionItems, keyTopics, provider: 'heuristic' };
}

async function generateWithGemini(transcriptText, langName) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.ai.geminiModel)}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `Summarize this bilingual call transcript in ${langName} and extract concrete action items. Respond ONLY as valid JSON: {"summary": "...", "actionItems": ["..."], "keyTopics": ["..."]}.\n\nTranscript:\n${transcriptText}`,
            },
          ],
        },
      ],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) throw new Error(`Gemini summary failed: HTTP ${res.status}`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return JSON.parse(raw);
}

async function generateWithOpenAI(transcriptText, langName) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.openaiApiKey}`,
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      model: config.ai.openaiModel,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `Summarize the bilingual call transcript in ${langName} and extract concise action items. Return JSON with keys: summary (string), actionItems (string[]), keyTopics (string[]).`,
        },
        { role: 'user', content: transcriptText },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI summary failed: HTTP ${res.status}`);
  const data = await res.json();
  return JSON.parse(data?.choices?.[0]?.message?.content || '{}');
}

async function generateCallSummary(segments, outputLang = 'ar') {
  const langCode = getLanguage(outputLang)?.code || 'ar';
  const langName = getLanguage(langCode)?.englishName || 'Arabic';
  const contentSegs = (segments || []).filter((s) => s.speaker !== 'system');
  if (contentSegs.length === 0) {
    return extractHeuristicSummary(segments, langCode);
  }

  const transcriptText = contentSegs
    .map((s) => `${s.speaker.toUpperCase()} (${s.originalLang}): ${s.originalText}${s.translatedText ? ` [-> ${s.translatedLang}: ${s.translatedText}]` : ''}`)
    .join('\n');

  try {
    if (config.ai.geminiApiKey) {
      const parsed = await generateWithGemini(transcriptText, langName);
      if (parsed?.summary) {
        return {
          summary: String(parsed.summary),
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.map(String) : [],
          keyTopics: Array.isArray(parsed.keyTopics) ? parsed.keyTopics.map(String) : [],
          provider: 'gemini',
        };
      }
    } else if (config.ai.openaiApiKey) {
      const parsed = await generateWithOpenAI(transcriptText, langName);
      if (parsed?.summary) {
        return {
          summary: String(parsed.summary),
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.map(String) : [],
          keyTopics: Array.isArray(parsed.keyTopics) ? parsed.keyTopics.map(String) : [],
          provider: 'openai',
        };
      }
    }
  } catch {
    // Graceful fallback to deterministic extractor
  }

  return extractHeuristicSummary(segments, langCode);
}

module.exports = {
  extractHeuristicSummary,
  generateCallSummary,
};
