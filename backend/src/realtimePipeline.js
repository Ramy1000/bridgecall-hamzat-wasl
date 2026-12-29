'use strict';

const { config } = require('./config');
const { translateText } = require('./translator');

const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

/**
 * Decodes a single 8-bit ITU-T G.711 μ-law sample into signed 16-bit PCM.
 */
function mulawDecodeSample(mulawByte) {
  let u = (~mulawByte) & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + MULAW_BIAS) << exponent;
  sample -= MULAW_BIAS;
  return sign ? -sample : sample;
}

/**
 * Encodes a signed 16-bit PCM sample into an 8-bit ITU-T G.711 μ-law byte.
 */
function mulawEncodeSample(pcmSample) {
  let sample = Math.max(-32768, Math.min(32767, pcmSample | 0));
  const sign = sample < 0 ? 0x80 : 0x00;
  if (sample < 0) sample = -sample;
  if (sample > MULAW_CLIP) sample = MULAW_CLIP;
  sample += MULAW_BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (sample & expMask) === 0 && exponent > 0; exponent -= 1, expMask >>= 1) {
    // find highest set bit
  }
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

function decodeMulawBuffer(mulawBuf) {
  const pcm = new Int16Array(mulawBuf.length);
  for (let i = 0; i < mulawBuf.length; i++) {
    pcm[i] = mulawDecodeSample(mulawBuf[i]);
  }
  return pcm;
}

function encodePcmToMulawBuffer(pcmInt16) {
  const out = Buffer.alloc(pcmInt16.length);
  for (let i = 0; i < pcmInt16.length; i++) {
    out[i] = mulawEncodeSample(pcmInt16[i]);
  }
  return out;
}

/**
 * Wraps signed 16-bit mono PCM samples into a playable RIFF/WAVE Buffer.
 */
function pcm16ToWavBuffer(pcmInt16, sampleRate = 8000) {
  const dataSize = pcmInt16.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < pcmInt16.length; i++) {
    buf.writeInt16LE(pcmInt16[i], 44 + i * 2);
  }
  return buf;
}

/**
 * Computes normalized RMS energy [0..1] for a PCM16 chunk.
 */
function computeRmsEnergy(pcmInt16) {
  if (!pcmInt16 || pcmInt16.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < pcmInt16.length; i++) {
    const n = pcmInt16[i] / 32768;
    sumSq += n * n;
  }
  return Math.sqrt(sumSq / pcmInt16.length);
}

/**
 * Optional speech-to-text transcription using OpenAI Whisper when configured.
 */
async function transcribeWavWithOpenAI(wavBuffer, langHint) {
  if (!config.ai.openaiApiKey) return null;
  const form = new FormData();
  form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'chunk.wav');
  form.append('model', 'whisper-1');
  if (langHint) form.append('language', langHint);

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.ai.openaiApiKey}` },
    body: form,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data?.text ? String(data.text).trim() : null;
}

/**
 * Optional speech-to-text transcription using Deepgram Nova-2 REST when configured.
 */
async function transcribeWavWithDeepgram(wavBuffer, langHint) {
  if (!config.ai.deepgramApiKey) return null;
  const params = new URLSearchParams({ model: 'nova-2', smart_format: 'true' });
  if (langHint) params.set('language', langHint);
  const res = await fetch(`https://api.deepgram.com/v1/listen?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${config.ai.deepgramApiKey}`,
      'Content-Type': 'audio/wav',
    },
    body: wavBuffer,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const transcript = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  return transcript ? String(transcript).trim() : null;
}

async function transcribeUtteranceWav(wavBuffer, langHint) {
  try {
    if (config.ai.deepgramApiKey) {
      const dg = await transcribeWavWithDeepgram(wavBuffer, langHint);
      if (dg) return { text: dg, provider: 'deepgram' };
    }
    if (config.ai.openaiApiKey) {
      const oai = await transcribeWavWithOpenAI(wavBuffer, langHint);
      if (oai) return { text: oai, provider: 'whisper' };
    }
  } catch {
    // Fall through gracefully when upstream STT times out or errors
  }
  return null;
}

/**
 * Creates a bidirectional Twilio Media Stream pipeline manager with:
 * - G.711 μ-law decoding & PCM16 buffering
 * - Energy-based Voice Activity Detection (VAD)
 * - Utterance segmentation & live STT -> Translate -> DB -> WS broadcast
 */
function createRealtimePipeline({ db, wsHub, energyThreshold = 0.02, silenceFramesToFlush = 8 }) {
  const streams = new Map(); // streamSid -> state
  const totals = {
    totalStreams: 0,
    packetsReceived: 0,
    bytesReceived: 0,
    speechFrames: 0,
    utterancesDetected: 0,
  };

  function getStats() {
    const active = [];
    for (const s of streams.values()) {
      active.push({
        streamSid: s.streamSid,
        callId: s.callId,
        sourceLang: s.sourceLang,
        targetLang: s.targetLang,
        packetsReceived: s.packetsReceived,
        bytesReceived: s.bytesReceived,
        speechFrames: s.speechFrames,
        utterancesDetected: s.utterancesDetected,
        isSpeaking: s.isSpeaking,
        startedAt: s.startedAt,
        lastActivityAt: s.lastActivityAt,
      });
    }
    return {
      activeCount: active.length,
      totalStreams: totals.totalStreams,
      packetsReceived: totals.packetsReceived,
      bytesReceived: totals.bytesReceived,
      speechFrames: totals.speechFrames,
      utterancesDetected: totals.utterancesDetected,
      sttEngine: config.ai.deepgramApiKey ? 'deepgram' : config.ai.openaiApiKey ? 'whisper' : 'vad-only',
      activeStreams: active,
    };
  }

  async function flushUtterance(state, track) {
    const buf = state.tracks[track];
    if (!buf || buf.chunks.length === 0) return;
    const chunks = buf.chunks.splice(0, buf.chunks.length);
    const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
    buf.silenceCount = 0;
    if (totalSamples < 800) return; // < 100ms ignore noise blip

    const merged = new Int16Array(totalSamples);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    state.utterancesDetected += 1;
    totals.utterancesDetected += 1;

    const wav = pcm16ToWavBuffer(merged, 8000);
    const speaker = track === 'outbound' ? 'target' : 'source';
    const origLang = speaker === 'source' ? state.sourceLang : state.targetLang;
    const tgtLang = speaker === 'source' ? state.targetLang : state.sourceLang;

    wsHub.broadcast(state.callId, {
      type: 'vad_utterance',
      streamSid: state.streamSid,
      speaker,
      durationMs: Math.round((totalSamples / 8000) * 1000),
      bytes: wav.length,
    });

    const sttResult = await transcribeUtteranceWav(wav, origLang);
    if (!sttResult || !sttResult.text) return;

    const call = db.getCall(state.callId);
    if (!call) return;

    const shouldTranslate =
      speaker === 'source'
        ? call.targetTranslateEnabled && call.translationEnabled
        : call.sourceTranslateEnabled && call.translationEnabled;

    let translatedText = null;
    let provider = sttResult.provider;
    if (shouldTranslate && origLang !== tgtLang) {
      const tr = await translateText({ text: sttResult.text, sourceLang: origLang, targetLang: tgtLang });
      translatedText = tr.translatedText;
      provider = `${sttResult.provider}+${tr.provider}`;
    }

    const segment = db.addSegment({
      callId: state.callId,
      speaker,
      originalLang: origLang,
      originalText: sttResult.text,
      translatedLang: shouldTranslate ? tgtLang : null,
      translatedText,
      provider,
      timestampMs: Math.max(0, Date.now() - Date.parse(call.createdAt)),
    });
    wsHub.broadcast(state.callId, { type: 'transcript_segment', segment, latencyMs: 0 });
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const event = msg.event;

    if (event === 'start') {
      const params = msg.start?.customParameters || {};
      const streamSid = msg.streamSid || msg.start?.streamSid || `stream_${Date.now()}`;
      const callId = params.callId || 'default';
      const now = new Date().toISOString();
      const state = {
        streamSid,
        callId,
        sourceLang: params.sourceLang || 'ar',
        targetLang: params.targetLang || 'en',
        packetsReceived: 0,
        bytesReceived: 0,
        speechFrames: 0,
        utterancesDetected: 0,
        isSpeaking: false,
        startedAt: now,
        lastActivityAt: now,
        tracks: {
          inbound: { chunks: [], silenceCount: 0 },
          outbound: { chunks: [], silenceCount: 0 },
        },
      };
      streams.set(streamSid, state);
      totals.totalStreams += 1;
      wsHub.broadcast(callId, {
        type: 'twilio_stream_started',
        streamSid,
        sourceLang: state.sourceLang,
        targetLang: state.targetLang,
      });
      return;
    }

    if (event === 'media') {
      const streamSid = msg.streamSid;
      const state = streams.get(streamSid);
      if (!state || !msg.media?.payload) return;

      const rawMulaw = Buffer.from(String(msg.media.payload), 'base64');
      const pcm = decodeMulawBuffer(rawMulaw);
      const energy = computeRmsEnergy(pcm);
      const track = msg.media.track === 'outbound' ? 'outbound' : 'inbound';
      const trackBuf = state.tracks[track];

      state.packetsReceived += 1;
      state.bytesReceived += rawMulaw.length;
      state.lastActivityAt = new Date().toISOString();
      totals.packetsReceived += 1;
      totals.bytesReceived += rawMulaw.length;

      if (energy >= energyThreshold) {
        if (!state.isSpeaking) {
          state.isSpeaking = true;
          wsHub.broadcast(state.callId, {
            type: 'vad_state',
            streamSid,
            speaking: true,
            track,
            energy: Number(energy.toFixed(4)),
          });
        }
        state.speechFrames += 1;
        totals.speechFrames += 1;
        trackBuf.chunks.push(pcm);
        trackBuf.silenceCount = 0;
      } else if (trackBuf.chunks.length > 0) {
        trackBuf.chunks.push(pcm);
        trackBuf.silenceCount += 1;
        if (trackBuf.silenceCount >= silenceFramesToFlush) {
          state.isSpeaking = false;
          wsHub.broadcast(state.callId, { type: 'vad_state', streamSid, speaking: false, track, energy: Number(energy.toFixed(4)) });
          flushUtterance(state, track).catch(() => {});
        }
      }
      return;
    }

    if (event === 'stop') {
      const streamSid = msg.streamSid || msg.stop?.streamSid;
      const state = streams.get(streamSid);
      if (!state) return;
      flushUtterance(state, 'inbound').catch(() => {});
      flushUtterance(state, 'outbound').catch(() => {});
      streams.delete(streamSid);
      wsHub.broadcast(state.callId, {
        type: 'twilio_stream_stopped',
        streamSid,
        packetsReceived: state.packetsReceived,
        utterancesDetected: state.utterancesDetected,
      });
    }
  }

  return { handleMessage, getStats };
}

module.exports = {
  mulawDecodeSample,
  mulawEncodeSample,
  decodeMulawBuffer,
  encodePcmToMulawBuffer,
  pcm16ToWavBuffer,
  computeRmsEnergy,
  transcribeUtteranceWav,
  createRealtimePipeline,
};
