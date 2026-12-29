'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { config, getProviderStatus } = require('./config');
const { listLanguages, getLanguage, detectLanguageFromPhone } = require('./languages');
const { buildConsentPlan, validateConsentForRecording } = require('./consent');
const { createDatabase } = require('./db');
const { translateText, PHRASE_GROUPS } = require('./translator');
const { generateCallSummary } = require('./summarizer');
const { createRealtimePipeline, transcribeUtteranceWav } = require('./realtimePipeline');
const { synthesizeSpeech, buildSpeakTwiml } = require('./tts');
const {
  ensureAudioDir,
  safeAudioPath,
  createSampleWavBuffer,
  saveAudioFile,
  deleteAudioFile,
} = require('./audioStore');
const {
  buildConsentAndConferenceTwiml,
  buildCalleeJoinTwiml,
  verifyTwilioSignature,
  placeTwilioCall,
} = require('./twilio');
const { BridgeWebSocketHub } = require('./wsServer');
const { seedDemoData } = require('./seed');
const { createRoomManager } = require('./rooms');
const { createRateLimiter } = require('./rateLimit');
const { createFileStore } = require('./fileStore');
const { createMessengerStore } = require('./messenger');
const { extractHeuristicSummary } = require('./summarizer');
const { searchGifs } = require('./gifs');

const ALLOWED_MODES = new Set(['call', 'face_to_face', 'conference', 'imported']);
const ALLOWED_STATUSES = new Set(['ready', 'active', 'ended']);
const ALLOWED_AUDIO_MIMES = new Set(['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/webm', 'audio/ogg']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.apk': 'application/vnd.android.package-archive',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'microphone=(self), camera=(self), geolocation=()',
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
  });
  res.end(body);
}

function sendXml(res, status, xml) {
  res.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'text/xml; charset=utf-8',
  });
  res.end(xml);
}

function readRawBody(req, maxBytes = config.features.maxUploadBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new HttpError(413, 'Request payload too large'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, 5 * 1024 * 1024);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON body must be an object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON body');
  }
}

async function readFormBody(req) {
  const buf = await readRawBody(req, 2 * 1024 * 1024);
  const params = {};
  const sp = new URLSearchParams(buf.toString('utf8'));
  for (const [k, v] of sp.entries()) params[k] = v;
  return params;
}

function sanitizeSettingsPatch(body) {
  const out = {};
  if (body.defaultSourceLang !== undefined) {
    const code = getLanguage(body.defaultSourceLang)?.code;
    if (!code) throw new HttpError(400, 'Invalid defaultSourceLang');
    out.defaultSourceLang = code;
  }
  if (body.defaultTargetLang !== undefined) {
    const code = getLanguage(body.defaultTargetLang)?.code;
    if (!code) throw new HttpError(400, 'Invalid defaultTargetLang');
    out.defaultTargetLang = code;
  }
  if (body.autoDetectLanguageByPhone !== undefined) {
    out.autoDetectLanguageByPhone = Boolean(body.autoDetectLanguageByPhone);
  }
  if (body.autoPlayConsentBeep !== undefined) {
    out.autoPlayConsentBeep = Boolean(body.autoPlayConsentBeep);
  }
  if (body.saveBilingualTranscript !== undefined) {
    out.saveBilingualTranscript = Boolean(body.saveBilingualTranscript);
  }
  if (body.preferredVoiceSpeed !== undefined) {
    const speed = Number(body.preferredVoiceSpeed);
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
      throw new HttpError(400, 'preferredVoiceSpeed must be between 0.5 and 2.0');
    }
    out.preferredVoiceSpeed = speed;
  }
  return out;
}

function formatSrtTime(ms) {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  const rem = String(Math.floor(Math.max(0, ms) % 1000)).padStart(3, '0');
  return `${h}:${m}:${s},${rem}`;
}

function exportTranscript(call, format = 'txt') {
  const segments = call.segments || [];
  if (format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      ext: 'json',
      body: JSON.stringify(call, null, 2),
    };
  }
  if (format === 'srt') {
    const blocks = segments.map((seg, i) => {
      const startMs = Number.isFinite(seg.timestampMs) ? seg.timestampMs : i * 5000;
      const start = formatSrtTime(startMs);
      const end = formatSrtTime(startMs + 4500);
      const text = seg.translatedText && seg.translatedText !== seg.originalText
        ? `${seg.originalText}\n${seg.translatedText}`
        : seg.originalText;
      return `${i + 1}\n${start} --> ${end}\n[${seg.speaker}] ${text}`;
    });
    return {
      contentType: 'text/plain; charset=utf-8',
      ext: 'srt',
      body: blocks.join('\n\n') + '\n',
    };
  }
  const header = [
    `BridgeCall — Transcript`,
    `Title: ${call.title}`,
    `Mode: ${call.mode}`,
    `Languages: ${call.sourceLang} ⇄ ${call.targetLang}`,
    `Consent Announced: ${call.consentAnnounced ? 'YES' : 'NO'} (${(call.consentLanguages || []).join(', ')})`,
    `Created: ${call.createdAt}`,
    call.summary ? `Summary: ${call.summary}` : null,
    '------------------------------------------------------------',
  ]
    .filter(Boolean)
    .join('\n');

  const lines = segments.map((seg) => {
    const label = seg.speaker === 'system' ? 'CONSENT' : seg.speaker.toUpperCase();
    const t = formatSrtTime(seg.timestampMs || 0).split(',')[0];
    let line = `[${t}] ${label} (${seg.originalLang}): ${seg.originalText}`;
    if (seg.translatedText && seg.translatedText !== seg.originalText) {
      line += `\n           ↳ (${seg.translatedLang}): ${seg.translatedText}`;
    }
    return line;
  });

  return {
    contentType: 'text/plain; charset=utf-8',
    ext: 'txt',
    body: `${header}\n\n${lines.join('\n\n')}\n`,
  };
}

function createBridgeServer({
  dbPath = config.dbPath,
  audioDir = config.audioDir,
  filesDir = path.join(path.dirname(audioDir), 'files'),
  seed = config.features.enableDemoSeed,
  apiKey = config.apiKey,
} = {}) {
  ensureAudioDir(audioDir);
  const db = createDatabase(dbPath);
  if (seed) seedDemoData(db, audioDir);

  const fileStore = createFileStore(filesDir);
  const messenger = createMessengerStore(db.rawDb, { fileStore });
  if (seed) messenger.seedDemoUsers();

  const wsHub = new BridgeWebSocketHub();
  const pipeline = createRealtimePipeline({ db, wsHub });
  const roomManager = createRoomManager();
  const apiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 180 });
  const pinLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 10 });
  const otpLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 8 });
  const webRoot = path.resolve(config.webDir);

  function extractBearerToken(req, reqUrl) {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const candidate = authHeader.slice(7).trim();
      if (candidate.startsWith('bc_')) return candidate;
    }
    if (reqUrl) {
      const qTok = reqUrl.searchParams.get('token') || '';
      if (qTok.startsWith('bc_')) return qTok;
    }
    return '';
  }

  function requireMessengerUser(req, reqUrl) {
    const token = extractBearerToken(req, reqUrl);
    const user = messenger.getUserByToken(token);
    if (!user) throw new HttpError(401, 'يرجى تسجيل الدخول برقم الهاتف أولاً.');
    return { user, token };
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...securityHeaders(),
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-File-Name, X-Message-Kind, X-Caption, X-Duration-Sec, X-Orig-Lang, X-Target-Lang, X-Priority, X-No-Forward',
        });
        res.end();
        return;
      }

      const clientIp = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();

      const rawPathOnly = String(req.url || '/').split('?')[0];
      if (/(^|\/)\.\.(\/|$)|%2e%2e/i.test(rawPathOnly)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }

      let reqUrl;
      try {
        reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      } catch {
        sendJson(res, 400, { error: 'Malformed request URL' });
        return;
      }
      const pathname = reqUrl.pathname;

      // Optional API key check on /api/* (except health & Twilio webhooks)
      if (
        apiKey &&
        pathname.startsWith('/api/') &&
        pathname !== '/api/health' &&
        !pathname.startsWith('/api/twilio/')
      ) {
        const provided = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        if (provided !== apiKey) {
          sendJson(res, 401, { error: 'Unauthorized: invalid API key' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/favicon.ico') {
        res.writeHead(204, securityHeaders());
        res.end();
        return;
      }

      // ---- Health & metadata ----
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'BridgeCall',
          version: '2.0.0',
          owner: 'Ramy (Ramy1000)',
          copyright: '© 2026 Ramy (Ramy1000). All Rights Reserved.',
          providers: getProviderStatus(),
          pipeline: pipeline.getStats(),
          rooms: roomManager.getStats(),
          callsCount: db.countCalls(),
          contactsCount: db.countContacts(),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/about') {
        sendJson(res, 200, {
          appName: 'BridgeCall',
          version: '2.0.0',
          owner: 'Ramy (Ramy1000)',
          contact: 'alpatolprint@gmail.com',
          repository: 'https://github.com/Ramy1000/bridgecall-hamzat-wasl',
          license: 'All Rights Reserved — Proprietary',
          copyrightYear: 2026,
          noticeUrl: '/about.html',
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/gifs') {
        const q = reqUrl.searchParams.get('q') || '';
        const limit = Number(reqUrl.searchParams.get('limit') || 24);
        const pos = reqUrl.searchParams.get('pos') || '';
        const result = await searchGifs({ query: q, limit, pos });
        sendJson(res, 200, result);
        return;
      }

      if (pathname.startsWith('/api/') && pathname !== '/api/health') {
        const rl = apiLimiter.check(clientIp);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/pipeline/stats') {
        sendJson(res, 200, { pipeline: pipeline.getStats(), rooms: roomManager.getStats() });
        return;
      }

      // ---- Secure WebRTC Internet Calling Rooms ----
      if (req.method === 'GET' && pathname === '/api/rooms/stats') {
        sendJson(res, 200, { rooms: roomManager.getStats() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/rooms') {
        const body = await readJsonBody(req);
        const room = roomManager.createRoom({
          title: body.title,
          mode: body.mode === 'audio' ? 'audio' : 'video',
          pin: body.pin || '',
          ephemeral: body.ephemeral !== false,
          creatorLang: getLanguage(body.creatorLang)?.code || 'ar',
          maxParticipants: body.maxParticipants || 2,
        });
        const invitePath = `/?room=${encodeURIComponent(room.code)}`;
        sendJson(res, 201, {
          room,
          invitePath,
          inviteUrl: `${config.publicBaseUrl}${invitePath}`,
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        });
        return;
      }

      const roomRouteMatch = pathname.match(/^\/api\/rooms\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/);
      if (roomRouteMatch && roomRouteMatch[1] !== 'stats') {
        const code = roomRouteMatch[1].toUpperCase();
        const sub = roomRouteMatch[2] || '';

        if (!sub && req.method === 'GET') {
          const room = roomManager.getRoom(code);
          if (!room) {
            sendJson(res, 404, { error: 'Room not found or expired' });
            return;
          }
          sendJson(res, 200, {
            room,
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' },
            ],
          });
          return;
        }

        if (sub === 'verify-pin' && req.method === 'POST') {
          const pinRl = pinLimiter.check(`${clientIp}:pin:${code}`);
          if (!pinRl.allowed) {
            res.setHeader('Retry-After', String(pinRl.retryAfterSec));
            sendJson(res, 429, { error: 'Too many PIN attempts. Try again in a minute.' });
            return;
          }
          const body = await readJsonBody(req);
          const check = roomManager.checkPin(code, body.pin || '');
          if (!check.ok) {
            sendJson(res, check.status, { error: check.error });
            return;
          }
          sendJson(res, 200, { ok: true, room: roomManager.getRoom(code) });
          return;
        }

        if (!sub && req.method === 'DELETE') {
          const deleted = roomManager.deleteRoom(code);
          if (deleted) {
            wsHub.broadcast(`rtc:${code}`, { type: 'room_closed', code });
          }
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true, code } : { error: 'Room not found' });
          return;
        }
      }

      // ---- Phone-Linked Messenger (v2.0) ----
      if (req.method === 'POST' && pathname === '/api/auth/request-otp') {
        const body = await readJsonBody(req);
        const rlKey = `${clientIp}:otp:${String(body.phone || '').slice(0, 20)}`;
        const rl = otpLimiter.check(rlKey);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          sendJson(res, 429, { error: 'طلبات متكررة لكود التحقق. حاول بعد دقيقة.' });
          return;
        }
        const out = messenger.requestOtp(body.phone);
        if (!out.ok) {
          sendJson(res, out.status, { error: out.error });
          return;
        }
        const smsConfigured = Boolean(config.twilio.accountSid && config.twilio.authToken && config.twilio.phoneNumber);
        const payload = {
          ok: true,
          phone: out.phone,
          expiresAt: out.expiresAt,
          existingUser: out.existingUser,
          detectedLang: out.detectedLang,
          deliveryMode: smsConfigured ? 'sms' : 'demo-local',
        };
        if (!smsConfigured) {
          payload.devOtpCode = out.code;
        }
        sendJson(res, 200, payload);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/verify-otp') {
        const body = await readJsonBody(req);
        const out = messenger.verifyOtpAndSignIn({
          rawPhone: body.phone,
          code: body.code,
          displayName: body.displayName,
          handle: body.handle,
          preferredLang: body.preferredLang,
          deviceLabel: body.deviceLabel || 'Web',
        });
        if (!out.ok) {
          sendJson(res, out.status, { error: out.error });
          return;
        }
        sendJson(res, 200, { ok: true, token: out.token, expiresAt: out.expiresAt, user: out.user });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/auth/me') {
        const { user } = requireMessengerUser(req, reqUrl);
        sendJson(res, 200, { user, online: wsHub.isUserOnline(user.id) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const token = extractBearerToken(req, reqUrl);
        messenger.revokeToken(token);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'PATCH' && pathname === '/api/users/me') {
        const { user } = requireMessengerUser(req, reqUrl);
        const body = await readJsonBody(req);
        const updated = messenger.updateUserProfile(user.id, body);
        if (!updated || updated.error) {
          sendJson(res, 400, { error: updated?.error || 'تعذر تحديث الملف الشخصي.' });
          return;
        }
        sendJson(res, 200, { user: updated.user });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/users/search') {
        const { user } = requireMessengerUser(req, reqUrl);
        const q = reqUrl.searchParams.get('q') || '';
        const users = messenger.searchUsers(q, user.id).map((u) => ({
          ...u,
          online: wsHub.isUserOnline(u.id),
        }));
        sendJson(res, 200, { users });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/conversations') {
        const { user } = requireMessengerUser(req, reqUrl);
        const list = messenger.listConversations(user.id).map((c) => ({
          ...c,
          peer: c.peer ? { ...c.peer, online: wsHub.isUserOnline(c.peer.id) } : null,
        }));
        sendJson(res, 200, { conversations: list });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/conversations') {
        const { user } = requireMessengerUser(req, reqUrl);
        const body = await readJsonBody(req);
        let peerId = String(body.peerId || '').trim();
        if (!peerId && body.phone) {
          const found = messenger.searchUsers(body.phone, user.id);
          if (found.length > 0) peerId = found[0].id;
        }
        if (!peerId) throw new HttpError(404, 'لم يتم العثور على مستخدم بهذا الرقم.');
        if (peerId === user.id) throw new HttpError(400, 'لا يمكنك بدء محادثة مع نفسك.');
        const peer = messenger.getUserById(peerId);
        if (!peer) throw new HttpError(404, 'المستخدم غير موجود.');
        const conv = messenger.getOrCreateConversation(user.id, peerId);
        sendJson(res, 201, { conversation: { ...conv, peer: { ...conv.peer, online: wsHub.isUserOnline(conv.peer.id) } } });
        return;
      }

      const convMatch = pathname.match(/^\/api\/conversations\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/);
      if (convMatch) {
        const { user } = requireMessengerUser(req, reqUrl);
        const convId = convMatch[1];
        const sub = convMatch[2] || '';

        if (!sub && req.method === 'GET') {
          const conv = messenger.getConversationForUser(convId, user.id);
          if (!conv) throw new HttpError(404, 'Conversation not found');
          sendJson(res, 200, { conversation: { ...conv, peer: conv.peer ? { ...conv.peer, online: wsHub.isUserOnline(conv.peer.id) } : null } });
          return;
        }

        if (sub === 'settings' && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = messenger.updateConversationSettings(convId, user.id, {
            ttlHours: body.ttlHours,
            pin: body.pin,
            removePin: Boolean(body.removePin),
          });
          if (!updated) throw new HttpError(404, 'Conversation not found');
          sendJson(res, 200, { conversation: updated });
          return;
        }

        if (sub === 'verify-pin' && req.method === 'POST') {
          const pinRl = pinLimiter.check(`${clientIp}:convpin:${convId}`);
          if (!pinRl.allowed) {
            res.setHeader('Retry-After', String(pinRl.retryAfterSec));
            sendJson(res, 429, { error: 'محاولات كثيرة. انتظر دقيقة.' });
            return;
          }
          const body = await readJsonBody(req);
          const check = messenger.verifyConversationPin(convId, user.id, body.pin);
          if (!check.ok) {
            sendJson(res, check.status || 403, { error: 'الرمز السري للمحادثة غير صحيح.' });
            return;
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        if (sub === 'messages' && req.method === 'GET') {
          const q = reqUrl.searchParams.get('q') || '';
          const msgs = messenger.listMessages(convId, user.id, { q });
          if (!msgs) throw new HttpError(404, 'Conversation not found');
          sendJson(res, 200, { messages: msgs });
          return;
        }

        if (sub === 'messages' && req.method === 'POST') {
          const conv = messenger.getConversationForUser(convId, user.id);
          if (!conv) throw new HttpError(404, 'Conversation not found');
          const body = await readJsonBody(req);
          const isGif = body.kind === 'gif';
          const gifUrlRaw = isGif ? String(body.gifUrl || '').trim() : '';
          const validGifUrl = gifUrlRaw && (gifUrlRaw.startsWith('https://') || gifUrlRaw.startsWith('data:image/svg+xml') || gifUrlRaw.startsWith('data:image/gif') || gifUrlRaw.startsWith('data:image/webp')) ? gifUrlRaw : '';
          if (isGif && !validGifUrl) throw new HttpError(400, 'رابط GIF غير صالح.');
          const text = String(body.text || body.bodyText || (isGif ? 'GIF' : '')).trim();
          if (!text) throw new HttpError(400, 'نص الرسالة مطلوب.');
          const origLang = getLanguage(body.origLang)?.code || user.preferredLang || 'ar';
          const peerLang = getLanguage(body.targetLang)?.code || conv.peer?.preferredLang || 'en';
          const translations = {};
          if (isGif && validGifUrl) {
            translations._gifUrl = validGifUrl;
            translations._gifTitle = String(body.gifTitle || text).slice(0, 80);
          } else if (peerLang && peerLang !== origLang) {
            try {
              const tr = await translateText({ text, sourceLang: origLang, targetLang: peerLang });
              translations[peerLang] = tr.translatedText;
            } catch {
              // preserve original message if translation fails
            }
          }
          const delivered = wsHub.isUserOnline(conv.peerId);
          const created = messenger.createMessage({
            convId,
            senderId: user.id,
            kind: body.kind || 'text',
            bodyText: text,
            origLang,
            translations,
            priority: body.priority || 'normal',
            noForward: Boolean(body.noForward),
            replyToId: body.replyToId || null,
            isPinned: Boolean(body.isPinned),
            voiceDurationSec: body.voiceDurationSec ?? null,
            delivered,
          });
          wsHub.sendToUser(user.id, { type: 'chat_message', conversationId: convId, message: created.message });
          wsHub.sendToUser(created.peerId, { type: 'chat_message', conversationId: convId, message: created.message });
          sendJson(res, 201, { message: created.message });
          return;
        }

        if (sub === 'files' && req.method === 'GET') {
          const files = messenger.listConversationFiles(convId, user.id);
          if (!files) throw new HttpError(404, 'Conversation not found');
          sendJson(res, 200, { files });
          return;
        }

        if (sub === 'files' && req.method === 'POST') {
          const conv = messenger.getConversationForUser(convId, user.id);
          if (!conv) throw new HttpError(404, 'Conversation not found');
          const ct = String(req.headers['content-type'] || '').toLowerCase();
          let buffer;
          let originalName;
          let mimeType;
          let kind = 'file';
          let caption = '';
          let origLang = user.preferredLang || 'ar';
          let durationSec = null;
          let priority = 'normal';
          let noForward = false;

          if (ct.includes('application/json')) {
            const body = await readJsonBody(req);
            if (!body.dataBase64) throw new HttpError(400, 'dataBase64 is required');
            buffer = Buffer.from(String(body.dataBase64), 'base64');
            originalName = body.fileName || 'file';
            mimeType = body.mimeType || '';
            kind = body.kind === 'voice' ? 'voice' : 'file';
            caption = String(body.caption || body.text || '').trim();
            origLang = getLanguage(body.origLang)?.code || origLang;
            durationSec = body.durationSec !== undefined ? Number(body.durationSec) : null;
            priority = body.priority || 'normal';
            noForward = Boolean(body.noForward);
          } else {
            buffer = await readRawBody(req, config.features.maxUploadBytes);
            originalName = decodeURIComponent(String(req.headers['x-file-name'] || 'upload.bin'));
            mimeType = ct.split(';')[0].trim();
            kind = req.headers['x-message-kind'] === 'voice' ? 'voice' : 'file';
            caption = decodeURIComponent(String(req.headers['x-caption'] || '')).trim();
            origLang = getLanguage(req.headers['x-orig-lang'])?.code || origLang;
            durationSec = req.headers['x-duration-sec'] ? Number(req.headers['x-duration-sec']) : null;
            priority = String(req.headers['x-priority'] || 'normal');
            noForward = req.headers['x-no-forward'] === 'true';
          }

          let savedAtt;
          try {
            savedAtt = messenger.saveAttachment({ convId, uploaderId: user.id, buffer, originalName, mimeType });
          } catch (err) {
            throw new HttpError(400, err.message);
          }

          if (kind === 'voice' && !caption && (savedAtt.mimeType.includes('wav'))) {
            try {
              const stt = await transcribeUtteranceWav(buffer, origLang);
              if (stt?.text) caption = stt.text;
            } catch {}
          }

          const peerLang = conv.peer?.preferredLang || 'en';
          const translations = {};
          if (caption && peerLang && peerLang !== origLang) {
            try {
              const tr = await translateText({ text: caption, sourceLang: origLang, targetLang: peerLang });
              translations[peerLang] = tr.translatedText;
            } catch {}
          }
          const created = messenger.createMessage({
            convId,
            senderId: user.id,
            kind,
            bodyText: caption || (kind === 'voice' ? 'رسالة صوتية' : savedAtt.originalName),
            origLang,
            translations,
            priority,
            noForward,
            attachmentId: savedAtt.id,
            voiceDurationSec: durationSec,
            delivered: wsHub.isUserOnline(conv.peerId),
          });
          wsHub.sendToUser(user.id, { type: 'chat_message', conversationId: convId, message: created.message });
          wsHub.sendToUser(created.peerId, { type: 'chat_message', conversationId: convId, message: created.message });
          sendJson(res, 201, { attachment: savedAtt, message: created.message });
          return;
        }

        if (sub === 'decisions' && req.method === 'GET') {
          const decisions = messenger.getPinnedDecisions(convId, user.id);
          if (!decisions) throw new HttpError(404, 'Conversation not found');
          sendJson(res, 200, { decisions });
          return;
        }

        if (sub === 'extract-decisions' && req.method === 'POST') {
          const msgs = messenger.listMessages(convId, user.id, { limit: 200 });
          if (!msgs) throw new HttpError(404, 'Conversation not found');
          const segments = msgs
            .filter((m) => !m.deletedForAll && m.bodyText)
            .map((m) => ({
              speaker: m.senderId === user.id ? 'source' : 'target',
              originalLang: m.origLang,
              originalText: m.bodyText,
              translatedText: Object.values(m.translations || {})[0] || '',
            }));
          const out = extractHeuristicSummary(segments, user.preferredLang || 'ar');
          sendJson(res, 200, { summary: out.summary, actionItems: out.actionItems, keyTopics: out.keyTopics });
          return;
        }

        if (sub === 'read' && req.method === 'POST') {
          const resRead = messenger.markConversationRead(convId, user.id);
          if (!resRead) throw new HttpError(404, 'Conversation not found');
          if (resRead.updated > 0) {
            wsHub.sendToUser(resRead.peerId, {
              type: 'messages_read',
              conversationId: convId,
              readerId: user.id,
              readAt: resRead.readAt,
            });
          }
          sendJson(res, 200, { ok: true, updated: resRead.updated, readAt: resRead.readAt });
          return;
        }

        if (sub === 'call' && req.method === 'POST') {
          const conv = messenger.getConversationForUser(convId, user.id);
          if (!conv) throw new HttpError(404, 'Conversation not found');
          const body = await readJsonBody(req);
          const mode = body.mode === 'audio' ? 'audio' : 'video';
          const room = roomManager.createRoom({
            title: `مكالمة ${user.displayName} ⇄ ${conv.peer?.displayName || ''}`.trim(),
            mode,
            ephemeral: body.ephemeral !== false,
            creatorLang: user.preferredLang || 'ar',
          });
          const callMsg = messenger.createMessage({
            convId,
            senderId: user.id,
            kind: 'call',
            bodyText: `${mode === 'audio' ? 'مكالمة صوتية' : 'مكالمة فيديو'} آمنة (كود: ${room.code} · بصمة: ${room.safetyFingerprint.code})`,
            origLang: user.preferredLang || 'ar',
            translations: {},
            delivered: wsHub.isUserOnline(conv.peerId),
          });
          wsHub.sendToUser(user.id, { type: 'chat_message', conversationId: convId, message: callMsg.message });
          wsHub.sendToUser(conv.peerId, { type: 'chat_message', conversationId: convId, message: callMsg.message });
          wsHub.sendToUser(conv.peerId, {
            type: 'incoming_call',
            conversationId: convId,
            roomCode: room.code,
            mode,
            safetyFingerprint: room.safetyFingerprint,
            caller: user,
          });
          sendJson(res, 201, { room, message: callMsg.message, invitePath: `/?room=${room.code}` });
          return;
        }
      }

      const msgMatch = pathname.match(/^\/api\/messages\/([a-zA-Z0-9_-]+)(?:\/(pin|react))?$/);
      if (msgMatch) {
        const { user } = requireMessengerUser(req, reqUrl);
        const msgId = msgMatch[1];
        const action = msgMatch[2] || '';

        if (!action && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const text = String(body.bodyText || body.text || '').trim();
          if (!text) throw new HttpError(400, 'نص الرسالة مطلوب.');
          const existingLang = getLanguage(body.origLang)?.code || user.preferredLang || 'ar';
          const peerLang = getLanguage(body.targetLang)?.code || '';
          const translations = {};
          if (peerLang && peerLang !== existingLang) {
            try {
              const tr = await translateText({ text, sourceLang: existingLang, targetLang: peerLang });
              translations[peerLang] = tr.translatedText;
            } catch {}
          }
          const updated = messenger.editMessage(msgId, user.id, { bodyText: text, translations });
          if (!updated) throw new HttpError(404, 'Message not found or not editable');
          wsHub.sendToUser(user.id, { type: 'message_updated', conversationId: updated.message.conversationId, message: updated.message });
          wsHub.sendToUser(updated.peerId, { type: 'message_updated', conversationId: updated.message.conversationId, message: updated.message });
          sendJson(res, 200, { message: updated.message });
          return;
        }

        if (!action && req.method === 'DELETE') {
          const deleted = messenger.deleteMessageForAll(msgId, user.id);
          if (!deleted) throw new HttpError(404, 'Message not found or not yours');
          wsHub.sendToUser(user.id, { type: 'message_updated', conversationId: deleted.message.conversationId, message: deleted.message });
          wsHub.sendToUser(deleted.peerId, { type: 'message_updated', conversationId: deleted.message.conversationId, message: deleted.message });
          sendJson(res, 200, { message: deleted.message });
          return;
        }

        if (action === 'pin' && req.method === 'POST') {
          const pinned = messenger.togglePinMessage(msgId, user.id);
          if (!pinned) throw new HttpError(404, 'Message not found');
          wsHub.sendToUser(user.id, { type: 'message_updated', conversationId: pinned.message.conversationId, message: pinned.message });
          wsHub.sendToUser(pinned.peerId, { type: 'message_updated', conversationId: pinned.message.conversationId, message: pinned.message });
          sendJson(res, 200, { message: pinned.message });
          return;
        }

        if (action === 'react' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const reacted = messenger.toggleReaction(msgId, user.id, body.emoji);
          if (!reacted) throw new HttpError(404, 'Message not found');
          wsHub.sendToUser(user.id, { type: 'message_updated', conversationId: reacted.message.conversationId, message: reacted.message });
          wsHub.sendToUser(reacted.peerId, { type: 'message_updated', conversationId: reacted.message.conversationId, message: reacted.message });
          sendJson(res, 200, { message: reacted.message });
          return;
        }
      }

      const fileMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_-]+)$/);
      if (fileMatch && req.method === 'GET') {
        const { user } = requireMessengerUser(req, reqUrl);
        const att = messenger.getAttachmentForUser(fileMatch[1], user.id);
        if (!att) throw new HttpError(404, 'File not found');
        const fullPath = fileStore.resolvePath(att.safeFilename);
        if (!fullPath || !fs.existsSync(fullPath)) throw new HttpError(404, 'File missing on disk');
        const stat = fs.statSync(fullPath);
        const inlineRequested = reqUrl.searchParams.get('inline') === '1' && att.previewSafe;
        const safeDispositionName = encodeURIComponent(att.originalName);
        const headers = {
          ...securityHeaders(),
          'Content-Type': att.mimeType,
          'Accept-Ranges': 'bytes',
          'X-BridgeCall-SHA256': att.sha256,
          'Content-Disposition': `${inlineRequested ? 'inline' : 'attachment'}; filename*=UTF-8''${safeDispositionName}`,
          ...(inlineRequested ? { 'Content-Security-Policy': "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'" } : {}),
        };
        const range = req.headers.range;
        if (range) {
          const m = range.match(/bytes=(\d*)-(\d*)/);
          if (!m) {
            res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
          }
          const start = m[1] ? Number.parseInt(m[1], 10) : 0;
          const end = m[2] ? Math.min(Number.parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
          if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
            res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': end - start + 1,
          });
          fs.createReadStream(fullPath, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, { ...headers, 'Content-Length': stat.size });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/stats') {
        sendJson(res, 200, { stats: db.getAggregateStats(), pipeline: pipeline.getStats() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tts') {
        const body = await readJsonBody(req);
        if (!body.text || !String(body.text).trim()) {
          throw new HttpError(400, 'text is required');
        }
        const out = await synthesizeSpeech({
          text: String(body.text),
          lang: body.lang || 'ar',
          voice: body.voice,
        });
        if (out.buffer) {
          res.writeHead(200, {
            ...securityHeaders(),
            'Content-Type': out.mimeType,
            'Content-Length': out.buffer.length,
            'X-BridgeCall-TTS-Provider': out.provider,
            'Access-Control-Allow-Origin': '*',
          });
          res.end(out.buffer);
          return;
        }
        sendJson(res, 200, out);
        return;
      }

      // ---- Contacts Export (iPhone vCard .vcf / Excel-safe .csv) ----
      if (req.method === 'GET' && pathname === '/api/contacts/export') {
        const format = (reqUrl.searchParams.get('format') || 'vcf').toLowerCase();
        const contacts = db.listContacts();
        if (format === 'csv') {
          const csvCell = (val) => {
            const raw = String(val || '');
            const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
            return `"${safe.replace(/"/g, '""')}"`;
          };
          const rows = ['name,phone,preferredLang,notes'];
          for (const c of contacts) {
            rows.push([csvCell(c.name), csvCell(c.phone), csvCell(c.preferredLang), csvCell(c.notes)].join(','));
          }
          res.writeHead(200, {
            ...securityHeaders(),
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="bridgecall-contacts.csv"',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(rows.join('\r\n') + '\r\n');
          return;
        }
        const vcards = contacts.map((c) => {
          const clean = (s) => String(s || '').replace(/[\r\n;]+/g, ' ').trim();
          return [
            'BEGIN:VCARD',
            'VERSION:3.0',
            `FN:${clean(c.name)}`,
            `TEL;TYPE=CELL:${clean(c.phone)}`,
            `NOTE:BridgeCall lang=${clean(c.preferredLang)}${c.notes ? ` | ${clean(c.notes)}` : ''}`,
            'END:VCARD',
          ].join('\r\n');
        });
        res.writeHead(200, {
          ...securityHeaders(),
          'Content-Type': 'text/vcard; charset=utf-8',
          'Content-Disposition': 'attachment; filename="bridgecall-contacts.vcf"',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(vcards.join('\r\n') + '\r\n');
        return;
      }

      // ---- Contacts CRUD ----
      if (req.method === 'GET' && pathname === '/api/contacts') {
        const q = reqUrl.searchParams.get('q') || '';
        sendJson(res, 200, { contacts: db.listContacts(q) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/contacts') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim().slice(0, 100);
        const phone = String(body.phone || '').trim().slice(0, 32);
        if (!name || !phone) {
          throw new HttpError(400, 'name and phone are required');
        }
        const preferredLang =
          getLanguage(body.preferredLang)?.code ||
          detectLanguageFromPhone(phone, 'en');
        const notes = String(body.notes || '').trim().slice(0, 240);
        const contact = db.createContact({ name, phone, preferredLang, notes });
        sendJson(res, 201, { contact });
        return;
      }

      const contactMatch = pathname.match(/^\/api\/contacts\/([a-zA-Z0-9_-]+)$/);
      if (contactMatch) {
        const contactId = contactMatch[1];
        const existing = db.getContact(contactId);
        if (!existing) {
          sendJson(res, 404, { error: 'Contact not found' });
          return;
        }
        if (req.method === 'GET') {
          sendJson(res, 200, { contact: existing });
          return;
        }
        if (req.method === 'PATCH' || req.method === 'PUT') {
          const body = await readJsonBody(req);
          const patch = {};
          if (body.name !== undefined) {
            const n = String(body.name).trim().slice(0, 100);
            if (!n) throw new HttpError(400, 'name cannot be empty');
            patch.name = n;
          }
          if (body.phone !== undefined) {
            const p = String(body.phone).trim().slice(0, 32);
            if (!p) throw new HttpError(400, 'phone cannot be empty');
            patch.phone = p;
          }
          if (body.preferredLang !== undefined) {
            const code = getLanguage(body.preferredLang)?.code;
            if (!code) throw new HttpError(400, 'Invalid preferredLang');
            patch.preferredLang = code;
          }
          if (body.notes !== undefined) patch.notes = String(body.notes).trim().slice(0, 240);
          sendJson(res, 200, { contact: db.updateContact(contactId, patch) });
          return;
        }
        if (req.method === 'DELETE') {
          db.deleteContact(contactId);
          sendJson(res, 200, { deleted: true, id: contactId });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/languages') {
        sendJson(res, 200, {
          languages: listLanguages(),
          phrases: PHRASE_GROUPS,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/languages/detect') {
        const phone = reqUrl.searchParams.get('phone') || '';
        const code = detectLanguageFromPhone(phone, 'en');
        sendJson(res, 200, { phone, detectedLang: code, language: getLanguage(code) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/consent/plan') {
        const body = await readJsonBody(req);
        const plan = buildConsentPlan({
          sourceLang: body.sourceLang || 'ar',
          targetLang: body.targetLang || 'en',
          remotePhone: body.remotePhone || '',
          extraLanguages: Array.isArray(body.extraLanguages) ? body.extraLanguages : [],
        });
        sendJson(res, 200, plan);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/translate') {
        const body = await readJsonBody(req);
        if (!body.text || !String(body.text).trim()) {
          sendJson(res, 400, { error: 'text is required' });
          return;
        }
        const result = await translateText({
          text: String(body.text),
          sourceLang: body.sourceLang || 'ar',
          targetLang: body.targetLang || 'en',
        });
        sendJson(res, 200, result);
        return;
      }

      // ---- Settings ----
      if (req.method === 'GET' && pathname === '/api/settings') {
        sendJson(res, 200, { settings: db.getSettings(), providers: getProviderStatus() });
        return;
      }

      if ((req.method === 'PUT' || req.method === 'PATCH') && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const sanitized = sanitizeSettingsPatch(body);
        const settings = db.updateSettings(sanitized);
        sendJson(res, 200, { settings });
        return;
      }

      // ---- Calls CRUD ----
      if (req.method === 'GET' && pathname === '/api/calls') {
        const q = reqUrl.searchParams.get('q') || '';
        const modeRaw = reqUrl.searchParams.get('mode') || '';
        const mode = ALLOWED_MODES.has(modeRaw) ? modeRaw : '';
        const langRaw = reqUrl.searchParams.get('lang') || '';
        const lang = getLanguage(langRaw)?.code || '';
        const limitRaw = Number.parseInt(reqUrl.searchParams.get('limit') || '50', 10);
        const offsetRaw = Number.parseInt(reqUrl.searchParams.get('offset') || '0', 10);
        const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, limitRaw)) : 50;
        const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
        const calls = db.listCalls({ q, mode, lang, limit, offset });
        sendJson(res, 200, { calls });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/calls') {
        const body = await readJsonBody(req);
        const settings = db.getSettings();
        const remotePhone = body.remotePhone ? String(body.remotePhone).trim().slice(0, 32) : null;
        const mode = ALLOWED_MODES.has(body.mode) ? body.mode : 'call';
        const sourceLang = getLanguage(body.sourceLang)?.code || settings.defaultSourceLang || 'ar';
        const inferredTarget =
          remotePhone && settings.autoDetectLanguageByPhone && !body.targetLang
            ? detectLanguageFromPhone(remotePhone, settings.defaultTargetLang || 'en')
            : body.targetLang || settings.defaultTargetLang || 'en';
        const targetLang = getLanguage(inferredTarget)?.code || 'en';

        const call = db.createCall({
          title:
            (body.title && String(body.title).trim().slice(0, 140)) ||
            (mode === 'face_to_face'
              ? 'جلسة ترجمة فورية مباشرة'
              : `مكالمة مترجمة (${sourceLang.toUpperCase()} ⇄ ${targetLang.toUpperCase()})`),
          mode,
          status: 'active',
          remotePhone,
          sourceLang,
          targetLang,
          translationEnabled: body.translationEnabled !== false,
          sourceTranslateEnabled: body.sourceTranslateEnabled !== false,
          targetTranslateEnabled: body.targetTranslateEnabled !== false,
          isRecording: false,
          consentAnnounced: false,
          consentLanguages: [],
        });

        const consentPlan = buildConsentPlan({ sourceLang, targetLang, remotePhone });
        sendJson(res, 201, { call, consentPlan });
        return;
      }

      // ---- Single Call Routes ----
      const callMatch = pathname.match(/^\/api\/calls\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/);
      if (callMatch) {
        const callId = callMatch[1];
        const subPath = callMatch[2] || '';
        const call = db.getCall(callId, true);

        if (!call) {
          sendJson(res, 404, { error: 'Call not found' });
          return;
        }

        if (!subPath && req.method === 'GET') {
          const consentPlan = buildConsentPlan({
            sourceLang: call.sourceLang,
            targetLang: call.targetLang,
            remotePhone: call.remotePhone,
          });
          sendJson(res, 200, { call, consentPlan });
          return;
        }

        if (!subPath && (req.method === 'PATCH' || req.method === 'PUT')) {
          const body = await readJsonBody(req);
          const patch = {};
          if (body.title !== undefined) {
            const t = String(body.title).trim().slice(0, 140);
            if (!t) throw new HttpError(400, 'title cannot be empty');
            patch.title = t;
          }
          if (body.sourceLang !== undefined) {
            const c = getLanguage(body.sourceLang)?.code;
            if (!c) throw new HttpError(400, 'Invalid sourceLang');
            patch.sourceLang = c;
          }
          if (body.targetLang !== undefined) {
            const c = getLanguage(body.targetLang)?.code;
            if (!c) throw new HttpError(400, 'Invalid targetLang');
            patch.targetLang = c;
          }
          if (body.translationEnabled !== undefined) patch.translationEnabled = Boolean(body.translationEnabled);
          if (body.sourceTranslateEnabled !== undefined) patch.sourceTranslateEnabled = Boolean(body.sourceTranslateEnabled);
          if (body.targetTranslateEnabled !== undefined) patch.targetTranslateEnabled = Boolean(body.targetTranslateEnabled);
          if (body.status !== undefined) {
            if (!ALLOWED_STATUSES.has(String(body.status))) {
              throw new HttpError(400, 'Invalid status value');
            }
            patch.status = String(body.status);
          }
          const updated = db.updateCall(callId, patch);
          wsHub.broadcast(callId, { type: 'call_updated', call: updated });
          sendJson(res, 200, { call: updated });
          return;
        }

        if (!subPath && req.method === 'DELETE') {
          if (call.audioFilename) deleteAudioFile(audioDir, call.audioFilename);
          db.deleteCall(callId);
          wsHub.broadcast(callId, { type: 'call_deleted', callId });
          sendJson(res, 200, { deleted: true, id: callId });
          return;
        }

        // Acknowledge upfront dual-language consent announcement
        if (subPath === 'consent/acknowledge' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const plan = buildConsentPlan({
            sourceLang: call.sourceLang,
            targetLang: call.targetLang,
            remotePhone: call.remotePhone,
          });
          const incomingLangs = Array.isArray(body.languages)
            ? body.languages.map((c) => getLanguage(c)?.code).filter(Boolean)
            : [];
          const check = validateConsentForRecording(call, {
            announced: true,
            languages: incomingLangs.length ? incomingLangs : plan.languages,
          });
          if (!check.ok) {
            sendJson(res, 400, {
              error: check.error,
              requiredLanguages: check.requiredLanguages,
              missingLanguages: check.missingLanguages || [],
            });
            return;
          }

          const updated = db.updateCall(callId, {
            consentAnnounced: true,
            consentLanguages: check.languages,
            consentAnnouncedAt: check.announcedAt,
          });

          const srcLangObj = getLanguage(call.sourceLang);
          const tgtLangObj = getLanguage(call.targetLang);
          const systemSeg = db.addSegment({
            callId,
            speaker: 'system',
            originalLang: srcLangObj.code,
            originalText: srcLangObj.consentText,
            translatedLang: tgtLangObj.code,
            translatedText: tgtLangObj.consentText,
            provider: 'consent-notice',
            timestampMs: 0,
          });

          wsHub.broadcast(callId, { type: 'consent_announced', call: updated, segment: systemSeg });
          sendJson(res, 200, { call: updated, consentPlan: plan, segment: systemSeg });
          return;
        }

        // Start recording — strictly blocked unless upfront consent was announced in ALL participant languages
        if (subPath === 'recording/start' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const check = validateConsentForRecording(call, body.consent);
          if (!check.ok) {
            sendJson(res, 400, {
              error: check.error,
              requiredLanguages: check.requiredLanguages,
              missingLanguages: check.missingLanguages || [],
            });
            return;
          }
          const updated = db.updateCall(callId, {
            isRecording: true,
            status: 'active',
            consentAnnounced: true,
            consentLanguages: check.languages,
            consentAnnouncedAt: check.announcedAt,
          });
          wsHub.broadcast(callId, { type: 'recording_started', call: updated });
          sendJson(res, 200, { call: updated });
          return;
        }

        // Stop recording and persist summary + audio
        if (subPath === 'recording/stop' && req.method === 'POST') {
          const body = await readJsonBody(req);
          let audioFilename = call.audioFilename;
          let audioMime = call.audioMime;

          if (!audioFilename) {
            const filename = `${callId}.wav`;
            const wav = createSampleWavBuffer({ durationSeconds: 4.0, toneHz: 480 });
            saveAudioFile(audioDir, filename, wav);
            audioFilename = filename;
            audioMime = 'audio/wav';
          }

          const segments = db.getSegments(callId);
          const rawDuration = Number(body.durationSeconds);
          const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0
            ? Math.round(rawDuration)
            : Math.max(1, Math.round((Date.now() - Date.parse(call.createdAt)) / 1000));
          const analysis = await generateCallSummary(segments, call.sourceLang);

          const updated = db.updateCall(callId, {
            isRecording: false,
            status: 'ended',
            durationSeconds,
            audioFilename,
            audioMime,
            summary: analysis.summary,
            actionItems: analysis.actionItems,
            endedAt: new Date().toISOString(),
          });
          wsHub.broadcast(callId, { type: 'recording_stopped', call: updated });
          sendJson(res, 200, { call: updated, summaryMeta: { provider: analysis.provider, keyTopics: analysis.keyTopics } });
          return;
        }

        // Regenerate structured summary & action items in any language
        if (subPath === 'summarize' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const outputLang = getLanguage(body.outputLang)?.code || call.sourceLang;
          const segments = db.getSegments(callId);
          const analysis = await generateCallSummary(segments, outputLang);
          const updated = db.updateCall(callId, {
            summary: analysis.summary,
            actionItems: analysis.actionItems,
          });
          wsHub.broadcast(callId, { type: 'summary_updated', call: updated });
          sendJson(res, 200, {
            call: updated,
            summary: analysis.summary,
            actionItems: analysis.actionItems,
            keyTopics: analysis.keyTopics,
            provider: analysis.provider,
          });
          return;
        }

        // Transcribe an attached audio file via configured STT provider (Deepgram / Whisper)
        if (subPath === 'transcribe' && req.method === 'POST') {
          if (!call.audioFilename) {
            sendJson(res, 400, { error: 'No audio file attached to transcribe' });
            return;
          }
          const fullPath = safeAudioPath(audioDir, call.audioFilename);
          if (!fs.existsSync(fullPath)) {
            sendJson(res, 404, { error: 'Audio file missing on disk' });
            return;
          }
          const body = await readJsonBody(req);
          const langHint = getLanguage(body.lang)?.code || call.sourceLang;
          const targetLang = getLanguage(body.targetLang)?.code || call.targetLang;
          const audioBuf = fs.readFileSync(fullPath);
          const sttResult = await transcribeUtteranceWav(audioBuf, langHint);

          if (!sttResult || !sttResult.text) {
            sendJson(res, 200, {
              transcribed: false,
              reason: 'No cloud STT key configured (set DEEPGRAM_API_KEY or OPENAI_API_KEY) or no speech detected.',
              call,
            });
            return;
          }

          let translatedText = null;
          let provider = sttResult.provider;
          if (langHint !== targetLang) {
            const tr = await translateText({ text: sttResult.text, sourceLang: langHint, targetLang });
            translatedText = tr.translatedText;
            provider = `${sttResult.provider}+${tr.provider}`;
          }

          const segment = db.addSegment({
            callId,
            speaker: 'source',
            originalLang: langHint,
            originalText: sttResult.text,
            translatedLang: langHint !== targetLang ? targetLang : null,
            translatedText,
            provider,
            timestampMs: 0,
          });

          const allSegments = db.getSegments(callId);
          const analysis = await generateCallSummary(allSegments, call.sourceLang);
          const updated = db.updateCall(callId, {
            summary: analysis.summary,
            actionItems: analysis.actionItems,
          });
          wsHub.broadcast(callId, { type: 'transcript_segment', segment });
          sendJson(res, 200, { transcribed: true, segment, call: updated });
          return;
        }

        // Send spoken utterance -> translate in real time -> persist -> broadcast via WS
        if (subPath === 'utterance' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const text = String(body.text || '').trim();
          if (!text) {
            sendJson(res, 400, { error: 'text is required' });
            return;
          }
          const speaker = body.speaker === 'target' ? 'target' : 'source';
          const origLang = getLanguage(body.originalLang)?.code || (speaker === 'source' ? call.sourceLang : call.targetLang);
          const tgtLang = getLanguage(body.targetLang)?.code || (speaker === 'source' ? call.targetLang : call.sourceLang);

          const shouldTranslate =
            body.forceTranslate !== undefined
              ? Boolean(body.forceTranslate)
              : speaker === 'source'
                ? call.targetTranslateEnabled && call.translationEnabled
                : call.sourceTranslateEnabled && call.translationEnabled;

          let translatedText = null;
          let provider = 'none';
          let latencyMs = 0;

          if (shouldTranslate && origLang !== tgtLang) {
            const tr = await translateText({ text, sourceLang: origLang, targetLang: tgtLang });
            translatedText = tr.translatedText;
            provider = tr.provider;
            latencyMs = tr.latencyMs;
          }

          const rawTs = Number(body.timestampMs);
          const timestampMs =
            body.timestampMs !== undefined && Number.isFinite(rawTs) && rawTs >= 0
              ? Math.round(rawTs)
              : Math.max(0, Date.now() - Date.parse(call.createdAt));

          const segment = db.addSegment({
            callId,
            speaker,
            originalLang: origLang,
            originalText: text,
            translatedLang: shouldTranslate ? tgtLang : null,
            translatedText,
            provider,
            timestampMs,
          });

          wsHub.broadcast(callId, { type: 'transcript_segment', segment, latencyMs });
          sendJson(res, 201, { segment, latencyMs });
          return;
        }

        // Upload real audio bytes (base64 JSON or raw binary)
        if (subPath === 'audio' && req.method === 'POST') {
          const contentType = (req.headers['content-type'] || '').toLowerCase();
          let buffer;
          let mime = 'audio/wav';

          if (contentType.includes('application/json')) {
            const body = await readJsonBody(req);
            if (!body.audioBase64 || typeof body.audioBase64 !== 'string') {
              sendJson(res, 400, { error: 'audioBase64 is required' });
              return;
            }
            buffer = Buffer.from(body.audioBase64, 'base64');
            mime = String(body.mimeType || 'audio/wav').split(';')[0].trim().toLowerCase();
          } else {
            buffer = await readRawBody(req);
            mime = (contentType.split(';')[0] || 'audio/wav').trim().toLowerCase();
          }

          if (!buffer || buffer.length === 0) {
            sendJson(res, 400, { error: 'Audio payload cannot be empty' });
            return;
          }
          if (!ALLOWED_AUDIO_MIMES.has(mime)) {
            sendJson(res, 400, { error: `Unsupported audio mime type: ${mime}` });
            return;
          }

          const ext = mime.includes('mp4') || mime.includes('m4a')
            ? 'm4a'
            : mime.includes('webm')
              ? 'webm'
              : mime.includes('ogg')
                ? 'ogg'
                : mime.includes('mpeg') || mime.includes('mp3')
                  ? 'mp3'
                  : 'wav';

          const filename = `${callId}.${ext}`;
          saveAudioFile(audioDir, filename, buffer);
          const updated = db.updateCall(callId, { audioFilename: filename, audioMime: mime });
          sendJson(res, 200, { call: updated, bytes: buffer.length });
          return;
        }

        // Stream audio with strict Range header validation
        if (subPath === 'audio' && req.method === 'GET') {
          if (!call.audioFilename) {
            sendJson(res, 404, { error: 'No audio recording attached to this session yet' });
            return;
          }
          const fullPath = safeAudioPath(audioDir, call.audioFilename);
          if (!fs.existsSync(fullPath)) {
            sendJson(res, 404, { error: 'Audio file missing on disk' });
            return;
          }
          const stat = fs.statSync(fullPath);
          const mime = call.audioMime || MIME_TYPES[path.extname(fullPath)] || 'application/octet-stream';
          const range = req.headers.range;
          if (range) {
            const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
            if (!match || (match[1] === '' && match[2] === '')) {
              res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${stat.size}` });
              res.end();
              return;
            }
            let start;
            let end;
            if (match[1] === '') {
              const suffix = Number.parseInt(match[2], 10);
              start = Math.max(0, stat.size - suffix);
              end = stat.size - 1;
            } else {
              start = Number.parseInt(match[1], 10);
              end = match[2] ? Math.min(stat.size - 1, Number.parseInt(match[2], 10)) : stat.size - 1;
            }
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || end < start) {
              res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${stat.size}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              ...securityHeaders(),
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': end - start + 1,
              'Content-Type': mime,
            });
            fs.createReadStream(fullPath, { start, end }).pipe(res);
            return;
          }
          res.writeHead(200, {
            ...securityHeaders(),
            'Content-Length': stat.size,
            'Content-Type': mime,
            'Accept-Ranges': 'bytes',
          });
          fs.createReadStream(fullPath).pipe(res);
          return;
        }

        // Export bilingual transcript
        if (subPath === 'export' && req.method === 'GET') {
          const format = reqUrl.searchParams.get('format') || 'txt';
          const exported = exportTranscript(call, format);
          res.writeHead(200, {
            ...securityHeaders(),
            'Content-Type': exported.contentType,
            'Content-Disposition': `attachment; filename="${callId}.${exported.ext}"`,
            'Access-Control-Allow-Origin': '*',
          });
          res.end(exported.body);
          return;
        }

        // Initiate real Twilio outbound call (if configured)
        if (subPath === 'twilio/dial' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const to = String(body.to || call.remotePhone || '').trim();
          if (!to) {
            sendJson(res, 400, { error: 'Destination phone number is required' });
            return;
          }
          try {
            const twilioRes = await placeTwilioCall({
              to,
              callId,
              sourceLang: call.sourceLang,
              targetLang: call.targetLang,
            });
            const updated = db.updateCall(callId, {
              remotePhone: to,
              twilioCallSid: twilioRes.sid,
              status: 'active',
            });
            sendJson(res, 200, { call: updated, twilioCallSid: twilioRes.sid });
          } catch (err) {
            sendJson(res, 400, { error: err.message });
          }
          return;
        }

        sendJson(res, 404, { error: 'Unknown call endpoint' });
        return;
      }

      // ---- Twilio Webhooks ----
      if (pathname === '/api/twilio/voice' && (req.method === 'POST' || req.method === 'GET')) {
        const params = req.method === 'POST' ? await readFormBody(req) : Object.fromEntries(reqUrl.searchParams);
        if (config.twilio.validateSignature) {
          const fullUrl = `${config.publicBaseUrl}${req.url}`;
          const valid = verifyTwilioSignature({
            url: fullUrl,
            params,
            signature: req.headers['x-twilio-signature'],
            authToken: config.twilio.authToken,
          });
          if (!valid) {
            sendJson(res, 403, { error: 'Invalid Twilio signature' });
            return;
          }
        }
        const callId = reqUrl.searchParams.get('callId') || params.CallSid || `call_${Date.now()}`;
        const sourceLang = reqUrl.searchParams.get('sourceLang') || params.sourceLang || 'ar';
        const targetLang = reqUrl.searchParams.get('targetLang') || params.targetLang || 'en';
        const remotePhone = reqUrl.searchParams.get('remotePhone') || params.To || params.From || '';
        const twiml = buildConsentAndConferenceTwiml({
          callId,
          conferenceName: `bridgecall-${callId}`,
          sourceLang,
          targetLang,
          remotePhone,
          enableStream: true,
        });
        sendXml(res, 200, twiml);
        return;
      }

      if (pathname === '/api/twilio/callee-join' && (req.method === 'POST' || req.method === 'GET')) {
        const params = req.method === 'POST' ? await readFormBody(req) : Object.fromEntries(reqUrl.searchParams);
        const callId = reqUrl.searchParams.get('callId') || params.CallSid || 'default';
        const sourceLang = reqUrl.searchParams.get('sourceLang') || 'ar';
        const targetLang = reqUrl.searchParams.get('targetLang') || 'en';
        const remotePhone = reqUrl.searchParams.get('remotePhone') || params.To || '';
        sendXml(
          res,
          200,
          buildCalleeJoinTwiml({ callId, conferenceName: `bridgecall-${callId}`, sourceLang, targetLang, remotePhone })
        );
        return;
      }

      if (pathname === '/api/twilio/speak' && (req.method === 'POST' || req.method === 'GET')) {
        const params = req.method === 'POST' ? await readFormBody(req) : Object.fromEntries(reqUrl.searchParams);
        const text = String(params.text || reqUrl.searchParams.get('text') || '').trim();
        const lang = String(params.lang || reqUrl.searchParams.get('lang') || 'ar').trim();
        if (!text) {
          sendJson(res, 400, { error: 'text is required' });
          return;
        }
        sendXml(res, 200, buildSpeakTwiml({ text, lang }));
        return;
      }

      if (pathname === '/api/twilio/recording-status' && req.method === 'POST') {
        const params = await readFormBody(req);
        const callId = reqUrl.searchParams.get('callId');
        if (callId && db.getCall(callId)) {
          db.updateCall(callId, {
            isRecording: false,
            durationSeconds: Math.max(0, Number(params.RecordingDuration || 0) || 0),
          });
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ---- Static Web Bridge Companion (strict path containment) ----
      if (req.method === 'GET' || req.method === 'HEAD') {
        let decodedPath;
        try {
          decodedPath = decodeURIComponent(pathname);
        } catch {
          sendJson(res, 400, { error: 'Bad URL encoding' });
          return;
        }
        const requested = decodedPath === '/' ? '/index.html' : decodedPath;
        const safePath = path.resolve(webRoot, '.' + requested);
        if (safePath !== webRoot && !safePath.startsWith(webRoot + path.sep)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }
        if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
          const ext = path.extname(safePath).toLowerCase();
          res.writeHead(200, {
            ...securityHeaders(),
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          });
          if (req.method === 'HEAD') res.end();
          else fs.createReadStream(safePath).pipe(res);
          return;
        }
        // Only serve SPA fallback for extensionless client routes, not missing assets/API paths
        if (!pathname.startsWith('/api/') && !path.extname(decodedPath)) {
          const indexHtml = path.join(webRoot, 'index.html');
          if (fs.existsSync(indexHtml)) {
            res.writeHead(200, { ...securityHeaders(), 'Content-Type': 'text/html; charset=utf-8' });
            if (req.method === 'HEAD') res.end();
            else fs.createReadStream(indexHtml).pipe(res);
            return;
          }
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      console.error('Server error:', err);
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });

  wsHub.attach(server, {
    onTwilioMessage: (msg) => {
      pipeline.handleMessage(msg);
    },
    onRoomMessage: async (code, msg, client) => {
      const wsRoomId = `rtc:${code}`;
      const type = String(msg?.type || '');

      if (type === 'join') {
        const pinRl = pinLimiter.check(`${client.ip || 'local'}:pin:${code}`);
        if (!pinRl.allowed) {
          client.send({
            type: 'room_error',
            status: 429,
            error: 'Too many PIN attempts. Try again in a minute.',
            retryAfterSec: pinRl.retryAfterSec,
          });
          return;
        }
        const peerId = String(msg.peerId || `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48);
        const joined = roomManager.joinRoom({
          code,
          peerId,
          displayName: msg.displayName,
          lang: getLanguage(msg.lang)?.code || 'ar',
          pin: msg.pin || '',
          camOn: msg.camOn !== false,
        });
        if (!joined.ok) {
          client.send({ type: 'room_error', status: joined.status, error: joined.error });
          return;
        }
        client.peerId = peerId;
        client.send({ type: 'joined', peerId, room: joined.room });
        wsHub.broadcast(wsRoomId, { type: 'room_state', room: joined.room });
        wsHub.broadcast(wsRoomId, { type: 'peer_joined', peerId, room: joined.room }, client);
        return;
      }

      // All other room signaling requires a joined peer!
      if (!client.peerId) {
        client.send({ type: 'room_error', status: 401, error: 'Join room first' });
        return;
      }

      if (type === 'offer' || type === 'answer' || type === 'ice') {
        const relay = { type, from: client.peerId, payload: msg.payload || msg.sdp || msg.candidate || null };
        if (msg.to) {
          wsHub.sendToPeer(wsRoomId, String(msg.to), relay);
        } else {
          wsHub.broadcast(wsRoomId, relay, client);
        }
        return;
      }

      if (type === 'peer_state') {
        const room = roomManager.updateParticipant(code, client.peerId, msg.patch || msg);
        if (room) wsHub.broadcast(wsRoomId, { type: 'room_state', room });
        return;
      }

      if (type === 'ephemeral_toggle') {
        const room = roomManager.toggleEphemeral(code, Boolean(msg.ephemeral));
        if (room) wsHub.broadcast(wsRoomId, { type: 'ephemeral_updated', room, ephemeral: room.ephemeral });
        return;
      }

      if (type === 'consent_request') {
        const reqRes = roomManager.requestRecordingConsent(code, client.peerId);
        if (!reqRes.ok) {
          client.send({ type: 'room_error', status: 400, error: reqRes.error });
          return;
        }
        const consentTexts = {};
        for (const lCode of reqRes.room.consentLanguages) {
          const langObj = getLanguage(lCode);
          if (langObj) consentTexts[lCode] = langObj.consentText;
        }
        wsHub.broadcast(wsRoomId, {
          type: 'consent_requested',
          from: client.peerId,
          room: reqRes.room,
          started: reqRes.started,
          consentTexts,
        });
        return;
      }

      if (type === 'consent_response') {
        const resp = roomManager.respondRecordingConsent(code, client.peerId, Boolean(msg.approved));
        if (!resp.ok) {
          client.send({ type: 'room_error', status: 400, error: resp.error });
          return;
        }
        wsHub.broadcast(wsRoomId, {
          type: 'consent_updated',
          from: client.peerId,
          approved: Boolean(msg.approved),
          rejected: resp.rejected,
          started: resp.started,
          room: resp.room,
        });
        return;
      }

      if (type === 'recording_stop') {
        const room = roomManager.stopRecording(code);
        if (room) wsHub.broadcast(wsRoomId, { type: 'recording_stopped', from: client.peerId, room });
        return;
      }

      if (type === 'live_caption' || type === 'sos_alert') {
        const text = String(msg.text || '').trim().slice(0, 600);
        if (!text) return;
        const room = roomManager.getRoom(code);
        if (!room) return;
        const sender = room.participants.find((p) => p.peerId === client.peerId);
        const origLang = getLanguage(msg.lang)?.code || sender?.lang || 'ar';
        const translations = {};
        const targetLangs = Array.from(new Set(room.participants.map((p) => p.lang).filter((l) => l && l !== origLang)));
        for (const tLang of targetLangs) {
          try {
            const tr = await translateText({ text, sourceLang: origLang, targetLang: tLang });
            translations[tLang] = tr.translatedText;
          } catch {
            // Skip failed target translation cleanly
          }
        }
        wsHub.broadcast(wsRoomId, {
          type: type === 'sos_alert' ? 'sos_alert' : 'live_caption',
          from: client.peerId,
          displayName: sender?.displayName || 'مشارك',
          origLang,
          text,
          translations,
          ephemeral: room.ephemeral,
          ts: Date.now(),
        });
        return;
      }

      if (type === 'leave') {
        const left = roomManager.leaveRoom(code, client.peerId);
        const leavingId = client.peerId;
        client.peerId = null;
        wsHub.broadcast(wsRoomId, { type: 'peer_left', peerId: leavingId, room: left.room, wiped: left.deleted }, client);
      }
    },
    onRoomDisconnect: (code, peerId) => {
      const left = roomManager.leaveRoom(code, peerId);
      wsHub.broadcast(`rtc:${code}`, { type: 'peer_left', peerId, room: left.room, wiped: left.deleted });
    },
    onChatAuth: (token) => {
      if (!token) return null;
      return messenger.getUserByToken(token);
    },
    onChatMessage: (chatUser, msg) => {
      const type = String(msg?.type || '');
      if (type === 'typing' && msg.conversationId) {
        const conv = messenger.getConversationForUser(String(msg.conversationId), chatUser.id);
        if (conv) {
          wsHub.sendToUser(conv.peerId, {
            type: 'typing',
            conversationId: conv.id,
            userId: chatUser.id,
            typing: Boolean(msg.typing),
          });
        }
        return;
      }
      if (type === 'call_decline' && msg.toUserId) {
        wsHub.sendToUser(String(msg.toUserId), {
          type: 'call_declined',
          roomCode: String(msg.roomCode || ''),
          byUserId: chatUser.id,
        });
      }
    },
    onChatDisconnect: (userId) => {
      messenger.touchLastSeen(userId);
    },
  });

  return { server, db, wsHub, pipeline, roomManager, messenger, fileStore };
}

if (require.main === module) {
  const { server } = createBridgeServer();
  server.listen(config.port, config.host, () => {
    console.log(`BridgeCall server running at http://${config.host}:${config.port}`);
    console.log(`Provider status:`, getProviderStatus());
  });
}

module.exports = { createBridgeServer, exportTranscript, HttpError };
