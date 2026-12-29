'use strict';

const path = require('node:path');
const fs = require('node:fs');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

const ROOT_DIR = path.resolve(__dirname, '..', '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const WEB_DIR = path.join(ROOT_DIR, 'web');

const config = {
  port: Number.parseInt(process.env.PORT || '8080', 10),
  host: process.env.HOST || '0.0.0.0',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || '8080'}`).replace(/\/+$/, ''),
  rootDir: ROOT_DIR,
  dataDir: DATA_DIR,
  audioDir: AUDIO_DIR,
  webDir: WEB_DIR,
  dbPath: process.env.DB_PATH || path.join(DATA_DIR, 'bridgecall.sqlite'),
  apiKey: process.env.BRIDGECALL_API_KEY || '',
  defaultSourceLang: process.env.DEFAULT_SOURCE_LANG || 'ar',
  defaultTargetLang: process.env.DEFAULT_TARGET_LANG || 'en',
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    phoneNumber: process.env.TWILIO_PHONE_NUMBER || '',
    webhookSecret: process.env.TWILIO_WEBHOOK_SECRET || '',
    validateSignature: process.env.TWILIO_VALIDATE_SIGNATURE === 'true',
  },
  ai: {
    provider: process.env.TRANSLATION_PROVIDER || 'auto', // auto | gemini | openai | deepl | offline
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    deeplApiKey: process.env.DEEPL_API_KEY || '',
    deepgramApiKey: process.env.DEEPGRAM_API_KEY || '',
    elevenLabsApiKey: process.env.ELEVENLABS_API_KEY || '',
  },
  features: {
    enableDemoSeed: process.env.ENABLE_DEMO_SEED !== 'false',
    maxUploadBytes: Number.parseInt(process.env.MAX_UPLOAD_BYTES || String(25 * 1024 * 1024), 10),
  },
};

function getProviderStatus() {
  return {
    twilioConfigured: Boolean(config.twilio.accountSid && config.twilio.authToken && config.twilio.phoneNumber),
    geminiConfigured: Boolean(config.ai.geminiApiKey),
    openaiConfigured: Boolean(config.ai.openaiApiKey),
    deeplConfigured: Boolean(config.ai.deeplApiKey),
    deepgramConfigured: Boolean(config.ai.deepgramApiKey),
    elevenLabsConfigured: Boolean(config.ai.elevenLabsApiKey),
    activeTranslationEngine: resolveTranslationEngine(),
    activeTtsEngine: config.ai.elevenLabsApiKey ? 'elevenlabs' : config.ai.openaiApiKey ? 'openai-tts' : 'client-tts',
  };
}

function resolveTranslationEngine() {
  const pref = config.ai.provider;
  if (pref === 'gemini' && config.ai.geminiApiKey) return 'gemini';
  if (pref === 'openai' && config.ai.openaiApiKey) return 'openai';
  if (pref === 'deepl' && config.ai.deeplApiKey) return 'deepl';
  if (pref === 'offline') return 'offline';
  if (config.ai.geminiApiKey) return 'gemini';
  if (config.ai.openaiApiKey) return 'openai';
  if (config.ai.deeplApiKey) return 'deepl';
  return 'offline';
}

module.exports = { config, getProviderStatus, resolveTranslationEngine };
