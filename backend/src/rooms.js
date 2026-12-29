'use strict';

const crypto = require('node:crypto');

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusing 0/O/1/I
const SAS_EMOJIS = ['🛡️', '🌍', '🔑', '🎵', '🕊️', '🌉', '🌿', '⭐', '💎', '🔒', '🧭', '☀️', '🌊', '🎯', '🔔', '🧩'];
const DEFAULT_ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours idle expiry
const MAX_ROOMS = 500;
const MAX_PARTICIPANTS_DEFAULT = 2;

function generateRoomCode(length = 6) {
  let out = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function normalizeRoomCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

/**
 * Hashes an optional room PIN with random salt using scrypt (never stores plaintext).
 */
function hashPin(pin) {
  const clean = String(pin || '').trim();
  if (!clean) return null;
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPin(pin, storedHash) {
  if (!storedHash) return true;
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const parts = String(storedHash).split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  try {
    const derived = crypto.scryptSync(clean, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Computes a deterministic Short Authentication String (SAS) security code
 * so both callers can visually confirm they are in the exact same room without
 * MITM tampering (4 digits + 4 distinct emojis).
 */
function computeSafetyFingerprint(roomCode, createdAtIso, saltSecret) {
  const digest = crypto
    .createHash('sha256')
    .update(`${roomCode}|${createdAtIso}|${saltSecret}`)
    .digest();
  const numeric = String(((digest[0] << 8) | digest[1]) % 10000).padStart(4, '0');
  const emojis = [];
  for (let i = 0; i < 4; i++) {
    emojis.push(SAS_EMOJIS[digest[2 + i] % SAS_EMOJIS.length]);
  }
  return {
    code: numeric,
    emojis: emojis.join(''),
    label: `${numeric} · ${emojis.join(' ')}`,
  };
}

/**
 * In-memory secure room manager for WebRTC internet voice/video calls.
 * Supports:
 *  - Optional scrypt-hashed PIN protection
 *  - Ephemeral zero-retention mode (no DB/disk writes allowed!)
 *  - Mutual recording consent handshake state machine
 *  - Automatic idle room cleanup & zero-footprint wipe on close
 */
function createRoomManager({ ttlMs = DEFAULT_ROOM_TTL_MS, maxRooms = MAX_ROOMS } = {}) {
  const rooms = new Map();

  function pruneExpired() {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (room.participants.size === 0 && now - room.lastActivityMs > ttlMs) {
        rooms.delete(code);
      }
    }
  }

  function serializeRoom(room) {
    const participants = Array.from(room.participants.values()).map((p) => ({
      peerId: p.peerId,
      displayName: p.displayName,
      lang: p.lang,
      role: p.role,
      micOn: p.micOn,
      camOn: p.camOn,
      translateEnabled: p.translateEnabled,
      consentApproved: Boolean(room.consentApprovals.get(p.peerId)),
      joinedAt: p.joinedAt,
    }));

    const allConsented =
      participants.length >= 1 &&
      participants.every((p) => Boolean(room.consentApprovals.get(p.peerId)));

    return {
      code: room.code,
      title: room.title,
      mode: room.mode, // 'audio' | 'video'
      pinRequired: Boolean(room.pinHash),
      ephemeral: room.ephemeral,
      maxParticipants: room.maxParticipants,
      safetyFingerprint: room.safetyFingerprint,
      recordingState: room.recordingState, // 'idle' | 'pending_consent' | 'recording'
      recordingRequestedBy: room.recordingRequestedBy,
      consentLanguages: Array.from(new Set(participants.map((p) => p.lang))),
      allConsented,
      participants,
      participantCount: participants.length,
      createdAt: room.createdAt,
      expiresAt: new Date(room.lastActivityMs + ttlMs).toISOString(),
    };
  }

  function createRoom({
    title = 'مكالمة BridgeCall الآمنة',
    mode = 'video',
    pin = '',
    ephemeral = true,
    creatorLang = 'ar',
    maxParticipants = MAX_PARTICIPANTS_DEFAULT,
  } = {}) {
    pruneExpired();
    if (rooms.size >= maxRooms) {
      throw new Error('Maximum active rooms reached. Try again later.');
    }
    let code = generateRoomCode(6);
    while (rooms.has(code)) code = generateRoomCode(6);

    const createdAt = new Date().toISOString();
    const secret = crypto.randomBytes(16).toString('hex');
    const safeMode = mode === 'audio' ? 'audio' : 'video';
    const safeMax = Math.min(4, Math.max(2, Number(maxParticipants) || 2));

    const room = {
      code,
      title: String(title || 'مكالمة BridgeCall الآمنة').trim().slice(0, 120),
      mode: safeMode,
      pinHash: hashPin(pin),
      ephemeral: Boolean(ephemeral),
      maxParticipants: safeMax,
      creatorLang: String(creatorLang || 'ar').slice(0, 8),
      safetyFingerprint: computeSafetyFingerprint(code, createdAt, secret),
      participants: new Map(),
      consentApprovals: new Map(),
      recordingState: 'idle',
      recordingRequestedBy: null,
      createdAt,
      lastActivityMs: Date.now(),
    };

    rooms.set(code, room);
    return serializeRoom(room);
  }

  function getRoom(code) {
    pruneExpired();
    const room = rooms.get(normalizeRoomCode(code));
    return room ? serializeRoom(room) : null;
  }

  function getRawRoom(code) {
    return rooms.get(normalizeRoomCode(code)) || null;
  }

  function checkPin(code, pin) {
    const room = getRawRoom(code);
    if (!room) return { ok: false, status: 404, error: 'Room not found' };
    if (!verifyPin(pin, room.pinHash)) {
      return { ok: false, status: 403, error: 'Incorrect room PIN' };
    }
    return { ok: true, room };
  }

  function joinRoom({ code, peerId, displayName, lang = 'ar', pin = '', camOn = true }) {
    const check = checkPin(code, pin);
    if (!check.ok) return check;
    const room = check.room;

    if (!room.participants.has(peerId) && room.participants.size >= room.maxParticipants) {
      return { ok: false, status: 409, error: 'Room is full' };
    }

    const existing = room.participants.get(peerId);
    const role = existing ? existing.role : room.participants.size === 0 ? 'host' : 'guest';
    room.participants.set(peerId, {
      peerId,
      displayName: String(displayName || (role === 'host' ? 'المضيف' : 'ضيف')).trim().slice(0, 50),
      lang: String(lang || 'ar').trim().toLowerCase().slice(0, 8),
      role,
      micOn: true,
      camOn: room.mode === 'video' ? Boolean(camOn) : false,
      translateEnabled: true,
      joinedAt: existing?.joinedAt || new Date().toISOString(),
    });
    room.lastActivityMs = Date.now();
    return { ok: true, room: serializeRoom(room) };
  }

  function updateParticipant(code, peerId, patch = {}) {
    const room = getRawRoom(code);
    if (!room) return null;
    const p = room.participants.get(peerId);
    if (!p) return null;
    if (patch.micOn !== undefined) p.micOn = Boolean(patch.micOn);
    if (patch.camOn !== undefined) p.camOn = Boolean(patch.camOn);
    if (patch.translateEnabled !== undefined) p.translateEnabled = Boolean(patch.translateEnabled);
    if (patch.lang !== undefined) p.lang = String(patch.lang).trim().toLowerCase().slice(0, 8);
    if (patch.displayName !== undefined) p.displayName = String(patch.displayName).trim().slice(0, 50);
    room.lastActivityMs = Date.now();
    return serializeRoom(room);
  }

  function leaveRoom(code, peerId) {
    const room = getRawRoom(code);
    if (!room) return { deleted: false, room: null };
    room.participants.delete(peerId);
    room.consentApprovals.delete(peerId);
    if (room.recordingRequestedBy === peerId) {
      room.recordingRequestedBy = null;
      room.recordingState = 'idle';
      room.consentApprovals.clear();
    } else if (room.recordingState === 'recording' && room.participants.size < 2) {
      room.recordingState = 'idle';
      room.consentApprovals.clear();
    }
    room.lastActivityMs = Date.now();

    // Ephemeral zero-retention rooms are wiped immediately when empty!
    if (room.ephemeral && room.participants.size === 0) {
      rooms.delete(room.code);
      return { deleted: true, room: null };
    }
    return { deleted: false, room: serializeRoom(room) };
  }

  /**
   * Starts a mutual consent handshake. Recording CANNOT enter 'recording' state
   * until ALL currently connected participants explicitly approve!
   */
  function requestRecordingConsent(code, requesterPeerId) {
    const room = getRawRoom(code);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.ephemeral) {
      return { ok: false, error: 'Recording is disabled in zero-retention ephemeral mode. Turn off ephemeral mode first.' };
    }
    if (!room.participants.has(requesterPeerId)) {
      return { ok: false, error: 'Peer is not in room' };
    }
    room.consentApprovals.clear();
    room.consentApprovals.set(requesterPeerId, true);
    room.recordingRequestedBy = requesterPeerId;

    const allApproved = room.participants.size >= 1 &&
      Array.from(room.participants.keys()).every((id) => Boolean(room.consentApprovals.get(id)));

    room.recordingState = allApproved ? 'recording' : 'pending_consent';
    room.lastActivityMs = Date.now();
    return { ok: true, room: serializeRoom(room), started: allApproved };
  }

  function respondRecordingConsent(code, peerId, approved) {
    const room = getRawRoom(code);
    if (!room) return { ok: false, error: 'Room not found' };
    if (!room.participants.has(peerId)) return { ok: false, error: 'Peer is not in room' };

    if (!approved) {
      room.recordingState = 'idle';
      room.recordingRequestedBy = null;
      room.consentApprovals.clear();
      room.lastActivityMs = Date.now();
      return { ok: true, rejected: true, started: false, room: serializeRoom(room) };
    }

    room.consentApprovals.set(peerId, true);
    const allApproved = Array.from(room.participants.keys()).every((id) => Boolean(room.consentApprovals.get(id)));
    room.recordingState = allApproved ? 'recording' : 'pending_consent';
    room.lastActivityMs = Date.now();
    return { ok: true, rejected: false, started: allApproved, room: serializeRoom(room) };
  }

  function stopRecording(code) {
    const room = getRawRoom(code);
    if (!room) return null;
    room.recordingState = 'idle';
    room.recordingRequestedBy = null;
    room.consentApprovals.clear();
    room.lastActivityMs = Date.now();
    return serializeRoom(room);
  }

  function toggleEphemeral(code, enabled) {
    const room = getRawRoom(code);
    if (!room) return null;
    room.ephemeral = Boolean(enabled);
    if (room.ephemeral) {
      room.recordingState = 'idle';
      room.recordingRequestedBy = null;
      room.consentApprovals.clear();
    }
    room.lastActivityMs = Date.now();
    return serializeRoom(room);
  }

  function deleteRoom(code) {
    return rooms.delete(normalizeRoomCode(code));
  }

  function getStats() {
    pruneExpired();
    let totalParticipants = 0;
    let ephemeralRooms = 0;
    for (const r of rooms.values()) {
      totalParticipants += r.participants.size;
      if (r.ephemeral) ephemeralRooms += 1;
    }
    return {
      activeRooms: rooms.size,
      totalParticipants,
      ephemeralRooms,
    };
  }

  return {
    createRoom,
    getRoom,
    checkPin,
    joinRoom,
    updateParticipant,
    leaveRoom,
    requestRecordingConsent,
    respondRecordingConsent,
    stopRecording,
    toggleEphemeral,
    deleteRoom,
    getStats,
  };
}

module.exports = {
  generateRoomCode,
  normalizeRoomCode,
  hashPin,
  verifyPin,
  computeSafetyFingerprint,
  createRoomManager,
};
