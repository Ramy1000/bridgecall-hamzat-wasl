'use strict';

const { config } = require('./config');
const { getLanguage } = require('./languages');
const { escapeXml } = require('./twilio');

/**
 * Generates spoken audio via OpenAI TTS (audio/mpeg) when OPENAI_API_KEY is set.
 */
async function synthesizeWithOpenAI(text, voice = 'alloy') {
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.openaiApiKey}`,
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL || 'tts-1',
      input: text,
      voice,
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI TTS failed: HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    mimeType: 'audio/mpeg',
    provider: 'openai-tts',
  };
}

/**
 * Generates spoken audio via ElevenLabs Multilingual v2 when ELEVENLABS_API_KEY is set.
 */
async function synthesizeWithElevenLabs(text, voiceId = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM') {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': config.ai.elevenLabsApiKey,
      Accept: 'audio/mpeg',
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
    }),
  });
  if (!res.ok) {
    throw new Error(`ElevenLabs TTS failed: HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    mimeType: 'audio/mpeg',
    provider: 'elevenlabs',
  };
}

/**
 * Synthesizes speech using the first configured neural TTS provider, or returns
 * a structured client/Twilio fallback directive when running in offline mode.
 */
async function synthesizeSpeech({ text, lang = 'ar', voice }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('text is required for speech synthesis');
  }
  const langInfo = getLanguage(lang) || getLanguage('en');

  try {
    if (config.ai.elevenLabsApiKey) {
      return await synthesizeWithElevenLabs(cleanText, voice || undefined);
    }
    if (config.ai.openaiApiKey) {
      return await synthesizeWithOpenAI(cleanText, voice || 'alloy');
    }
  } catch (err) {
    return {
      buffer: null,
      fallback: 'client-tts',
      provider: 'fallback',
      warning: err.message,
      text: cleanText,
      lang: langInfo.code,
      bcp47: langInfo.bcp47,
      twilioVoice: langInfo.twilioVoice,
      twilioLang: langInfo.twilioLang,
    };
  }

  return {
    buffer: null,
    fallback: 'client-tts',
    provider: 'offline',
    text: cleanText,
    lang: langInfo.code,
    bcp47: langInfo.bcp47,
    twilioVoice: langInfo.twilioVoice,
    twilioLang: langInfo.twilioLang,
  };
}

/**
 * Builds TwiML to speak a live translated utterance directly to a participant
 * using the voice matching their own language.
 */
function buildSpeakTwiml({ text, lang = 'ar' }) {
  const langInfo = getLanguage(lang) || getLanguage('en');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="${escapeXml(langInfo.twilioVoice)}" language="${escapeXml(langInfo.twilioLang)}">${escapeXml(text)}</Say>
</Response>`;
}

module.exports = {
  synthesizeSpeech,
  buildSpeakTwiml,
};
