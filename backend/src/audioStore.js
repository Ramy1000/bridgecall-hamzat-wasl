'use strict';

const fs = require('node:fs');
const path = require('node:path');

function ensureAudioDir(audioDir) {
  if (!fs.existsSync(audioDir)) {
    fs.mkdirSync(audioDir, { recursive: true });
  }
}

function safeAudioPath(audioDir, filename) {
  const base = path.basename(filename);
  const resolved = path.resolve(audioDir, base);
  if (!resolved.startsWith(path.resolve(audioDir) + path.sep)) {
    throw new Error('Invalid audio filename');
  }
  return resolved;
}

/**
 * Generates a clean, valid PCM WAV audio file containing a gentle dual-tone
 * consent chime followed by soft harmonic speech-cadence pulses for demo
 * call playback and automated tests.
 */
function createSampleWavBuffer({ durationSeconds = 4, sampleRate = 16000, toneHz = 440 } = {}) {
  const numSamples = Math.max(1, Math.floor(durationSeconds * sampleRate));
  const dataSize = numSamples * 2; // 16-bit mono
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  // fmt chunk
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20);  // PCM format
  buffer.writeUInt16LE(1, 22);  // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32);  // block align
  buffer.writeUInt16LE(16, 34); // bits per sample

  // data chunk
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    if (t < 0.28) {
      // Gentle consent beep chime
      const env = Math.sin(Math.PI * (t / 0.28));
      sample = Math.sin(2 * Math.PI * 880 * t) * env * 0.25;
    } else if (t > 0.5 && t < 0.72) {
      const env = Math.sin(Math.PI * ((t - 0.5) / 0.22));
      sample = Math.sin(2 * Math.PI * 1046.5 * t) * env * 0.18;
    } else if (t > 1.0) {
      // Soft harmonic ambient cadence representing a recorded segment
      const burst = Math.sin(2 * Math.PI * 1.4 * t) > 0.1 ? 1 : 0.15;
      const env = Math.min(1, (t - 1.0) * 3) * Math.min(1, (durationSeconds - t) * 3);
      sample =
        (Math.sin(2 * Math.PI * toneHz * t) * 0.04 +
          Math.sin(2 * Math.PI * (toneHz * 1.25) * t) * 0.025) *
        burst *
        env;
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return buffer;
}

function saveAudioFile(audioDir, filename, buffer) {
  ensureAudioDir(audioDir);
  const target = safeAudioPath(audioDir, filename);
  fs.writeFileSync(target, buffer);
  return { filename: path.basename(target), size: buffer.length };
}

function deleteAudioFile(audioDir, filename) {
  if (!filename) return;
  try {
    const target = safeAudioPath(audioDir, filename);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  } catch {
    // ignore invalid/missing audio cleanup errors
  }
}

module.exports = {
  ensureAudioDir,
  safeAudioPath,
  createSampleWavBuffer,
  saveAudioFile,
  deleteAudioFile,
};
