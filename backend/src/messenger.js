'use strict';

const crypto = require('node:crypto');
const {
  normalizePhone,
  sanitizeHandle,
  generateOtpCode,
  hashSecret,
  verifySecret,
  createSessionToken,
  hashToken,
  pickAvatarColor,
  maskPhone,
} = require('./auth');
const { detectLanguageFromPhone, getLanguage } = require('./languages');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_MAX_ATTEMPTS = 5;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ALLOWED_PRIORITIES = new Set(['normal', 'important', 'urgent']);
const ALLOWED_TTL_HOURS = new Set([0, 24, 168]); // forever, 24h, 7d

function canonicalPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function safeJsonParse(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Full WhatsApp/Messenger-style phone-linked account & chat repository backed
 * by the existing SQLite database. Shares the same DatabaseSync handle.
 */
function createMessengerStore(sqliteDb, { fileStore = null } = {}) {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      handle TEXT UNIQUE,
      avatar_color TEXT NOT NULL DEFAULT '#0b7a7f',
      bio TEXT NOT NULL DEFAULT '',
      preferred_lang TEXT NOT NULL DEFAULT 'ar',
      phone_visible INTEGER NOT NULL DEFAULT 1,
      last_seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT 'Web',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_a TEXT NOT NULL,
      user_b TEXT NOT NULL,
      ttl_hours INTEGER NOT NULL DEFAULT 0,
      pin_hash TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_a, user_b),
      FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      uploader_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      safe_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text', -- text | voice | file | call | sos | decision
      body_text TEXT NOT NULL DEFAULT '',
      orig_lang TEXT NOT NULL DEFAULT 'ar',
      translations_json TEXT NOT NULL DEFAULT '{}',
      priority TEXT NOT NULL DEFAULT 'normal',
      no_forward INTEGER NOT NULL DEFAULT 0,
      reply_to_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      edited_at TEXT,
      deleted_for_all INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      delivered_at TEXT,
      read_at TEXT,
      attachment_id TEXT,
      voice_duration_sec REAL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_attachments_conv ON attachments(conversation_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
    CREATE INDEX IF NOT EXISTS idx_users_handle ON users(handle);
    CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, created_at DESC);
  `);

  function mapUser(row, { includePrivate = false } = {}) {
    if (!row) return null;
    const phoneVisible = Boolean(row.phone_visible);
    return {
      id: row.id,
      displayName: row.display_name,
      handle: row.handle || null,
      phone: includePrivate || phoneVisible ? row.phone : maskPhone(row.phone),
      phoneHidden: !includePrivate && !phoneVisible,
      phoneVisible,
      avatarColor: row.avatar_color,
      bio: row.bio || '',
      preferredLang: row.preferred_lang,
      lastSeenAt: row.last_seen_at || row.updated_at,
      createdAt: row.created_at,
    };
  }

  function mapAttachment(row) {
    if (!row) return null;
    const previewSafe = fileStore ? fileStore.isPreviewSafe(row.mime_type) : false;
    const category = fileStore ? fileStore.getFileCategory(row.mime_type) : 'document';
    return {
      id: row.id,
      conversationId: row.conversation_id,
      uploaderId: row.uploader_id,
      originalName: row.original_name,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      sha256Short: row.sha256 ? `${row.sha256.slice(0, 8)}…${row.sha256.slice(-4)}` : '',
      previewSafe,
      category,
      downloadUrl: `/api/files/${row.id}`,
      previewUrl: `/api/files/${row.id}?inline=1`,
      createdAt: row.created_at,
    };
  }

  function getReactionsForMessages(messageIds) {
    const map = new Map();
    if (!messageIds.length) return map;
    const placeholders = messageIds.map(() => '?').join(',');
    const rows = sqliteDb
      .prepare(`SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id IN (${placeholders})`)
      .all(...messageIds);
    for (const r of rows) {
      if (!map.has(r.message_id)) map.set(r.message_id, []);
      map.get(r.message_id).push({ userId: r.user_id, emoji: r.emoji });
    }
    return map;
  }

  function hydrateMessages(rows) {
    if (!rows.length) return [];
    const attIds = Array.from(new Set(rows.map((r) => r.attachment_id).filter(Boolean)));
    const attMap = new Map();
    if (attIds.length) {
      const ph = attIds.map(() => '?').join(',');
      const atts = sqliteDb.prepare(`SELECT * FROM attachments WHERE id IN (${ph})`).all(...attIds);
      for (const a of atts) attMap.set(a.id, mapAttachment(a));
    }
    const reactMap = getReactionsForMessages(rows.map((r) => r.id));

    const replyIds = Array.from(new Set(rows.map((r) => r.reply_to_id).filter(Boolean)));
    const replyMap = new Map();
    if (replyIds.length) {
      const ph = replyIds.map(() => '?').join(',');
      const reps = sqliteDb
        .prepare(`SELECT id, sender_id, kind, body_text, deleted_for_all FROM messages WHERE id IN (${ph})`)
        .all(...replyIds);
      for (const rep of reps) {
        replyMap.set(rep.id, {
          id: rep.id,
          senderId: rep.sender_id,
          kind: rep.kind,
          bodyText: rep.deleted_for_all ? '' : rep.body_text.slice(0, 120),
          deletedForAll: Boolean(rep.deleted_for_all),
        });
      }
    }

    return rows.map((row) => {
      const deleted = Boolean(row.deleted_for_all);
      const reactionsRaw = reactMap.get(row.id) || [];
      const reactionCounts = {};
      for (const item of reactionsRaw) {
        if (!reactionCounts[item.emoji]) reactionCounts[item.emoji] = { emoji: item.emoji, count: 0, userIds: [] };
        reactionCounts[item.emoji].count += 1;
        reactionCounts[item.emoji].userIds.push(item.userId);
      }
      return {
        id: row.id,
        conversationId: row.conversation_id,
        senderId: row.sender_id,
        kind: row.kind,
        bodyText: deleted ? '' : row.body_text,
        origLang: row.orig_lang,
        translations: deleted ? {} : safeJsonParse(row.translations_json, {}),
        priority: row.priority || 'normal',
        noForward: Boolean(row.no_forward),
        replyToId: row.reply_to_id || null,
        replyTo: row.reply_to_id ? replyMap.get(row.reply_to_id) || null : null,
        isPinned: Boolean(row.is_pinned),
        editedAt: row.edited_at || null,
        deletedForAll: deleted,
        expiresAt: row.expires_at || null,
        deliveredAt: row.delivered_at || null,
        readAt: row.read_at || null,
        attachment: !deleted && row.attachment_id ? attMap.get(row.attachment_id) || null : null,
        voiceDurationSec: row.voice_duration_sec ?? null,
        reactions: Object.values(reactionCounts),
        createdAt: row.created_at,
      };
    });
  }

  function pruneExpiredMessages() {
    const nowIso = new Date().toISOString();
    const expired = sqliteDb
      .prepare('SELECT id, attachment_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .all(nowIso);
    if (!expired.length) return 0;
    sqliteDb.prepare('DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?').run(nowIso);
    return expired.length;
  }

  function requestOtp(rawPhone) {
    const phone = normalizePhone(rawPhone);
    if (!phone) return { ok: false, status: 400, error: 'رقم الهاتف غير صالح. أدخل رقمك مع كود الدولة (مثل +201001234567 أو 01001234567).' };
    const code = generateOtpCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();
    const id = `otp_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    sqliteDb
      .prepare('INSERT INTO otp_codes (id, phone, code_hash, attempts, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?)')
      .run(id, phone, hashSecret(code), expiresAt, now.toISOString());
    const existing = sqliteDb.prepare('SELECT id, display_name, preferred_lang, handle FROM users WHERE phone = ?').get(phone);
    return {
      ok: true,
      phone,
      expiresAt,
      existingUser: Boolean(existing),
      detectedLang: existing?.preferred_lang || detectLanguageFromPhone(phone, 'ar'),
      code, // Returned ONLY in demo-local mode by server.js when Twilio SMS is not configured
    };
  }

  function verifyOtpAndSignIn({ rawPhone, code, displayName, handle, preferredLang, deviceLabel = 'Web' }) {
    const phone = normalizePhone(rawPhone);
    if (!phone) return { ok: false, status: 400, error: 'Invalid phone number' };
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) return { ok: false, status: 400, error: 'رمز التحقق يجب أن يكون 6 أرقام.' };

    const row = sqliteDb
      .prepare('SELECT * FROM otp_codes WHERE phone = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1')
      .get(phone);
    if (!row) return { ok: false, status: 400, error: 'اطلب كود تحقق جديد أولاً.' };
    if (new Date(row.expires_at).getTime() < Date.now()) {
      return { ok: false, status: 400, error: 'انتهت صلاحية كود التحقق. اطلب كوداً جديداً.' };
    }
    if (row.attempts >= OTP_MAX_ATTEMPTS) {
      return { ok: false, status: 429, error: 'تم تجاوز عدد المحاولات المسموح بها لهذا الكود. اطلب كوداً جديداً.' };
    }
    if (!verifySecret(cleanCode, row.code_hash)) {
      sqliteDb.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      return { ok: false, status: 401, error: 'رمز التحقق غير صحيح.' };
    }

    const nowIso = new Date().toISOString();
    sqliteDb.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').run(nowIso, row.id);

    let user = sqliteDb.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    const safeLang = getLanguage(preferredLang)?.code || detectLanguageFromPhone(phone, 'ar');
    if (!user) {
      const id = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const cleanName = String(displayName || '').trim().slice(0, 50) || `مستخدم ${phone.slice(-4)}`;
      let cleanHandle = sanitizeHandle(handle);
      if (cleanHandle) {
        const taken = sqliteDb.prepare('SELECT id FROM users WHERE handle = ?').get(cleanHandle);
        if (taken) cleanHandle = null;
      }
      sqliteDb
        .prepare(`
          INSERT INTO users (id, phone, display_name, handle, avatar_color, bio, preferred_lang, phone_visible, last_seen_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, '', ?, 1, ?, ?, ?)
        `)
        .run(id, phone, cleanName, cleanHandle, pickAvatarColor(phone), safeLang, nowIso, nowIso, nowIso);
      user = sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(id);
    } else {
      const newName = String(displayName || '').trim().slice(0, 50) || user.display_name;
      sqliteDb
        .prepare('UPDATE users SET display_name = ?, last_seen_at = ?, updated_at = ? WHERE id = ?')
        .run(newName, nowIso, nowIso, user.id);
      user = sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }

    const rawToken = createSessionToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    sqliteDb
      .prepare('INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, user.id, String(deviceLabel || 'Web').slice(0, 40), nowIso, expiresAt);

    return {
      ok: true,
      token: rawToken,
      expiresAt,
      user: mapUser(user, { includePrivate: true }),
    };
  }

  function getUserByToken(rawToken) {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const row = sqliteDb
      .prepare(`
        SELECT u.*, s.expires_at AS session_expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
      `)
      .get(tokenHash);
    if (!row) return null;
    if (new Date(row.session_expires_at).getTime() < Date.now()) {
      sqliteDb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return mapUser(row, { includePrivate: true });
  }

  function revokeToken(rawToken) {
    if (!rawToken) return;
    sqliteDb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
  }

  function getUserById(userId, { includePrivate = false } = {}) {
    const row = sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return mapUser(row, { includePrivate });
  }

  function updateUserProfile(userId, patch = {}) {
    const current = sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!current) return null;
    const displayName = patch.displayName !== undefined ? String(patch.displayName).trim().slice(0, 50) || current.display_name : current.display_name;
    const bio = patch.bio !== undefined ? String(patch.bio).trim().slice(0, 160) : current.bio;
    const preferredLang = patch.preferredLang !== undefined ? getLanguage(patch.preferredLang)?.code || current.preferred_lang : current.preferred_lang;
    const phoneVisible = patch.phoneVisible !== undefined ? (patch.phoneVisible ? 1 : 0) : current.phone_visible;
    let handle = current.handle;
    if (patch.handle !== undefined) {
      if (!String(patch.handle).trim()) {
        handle = null;
      } else {
        const sanitized = sanitizeHandle(patch.handle);
        if (!sanitized) return { error: 'المعرّف يجب أن يكون 3 أحرف إنجليزية أو أرقام على الأقل.' };
        const conflict = sqliteDb.prepare('SELECT id FROM users WHERE handle = ? AND id != ?').get(sanitized, userId);
        if (conflict) return { error: 'هذا المعرّف مستخدم بالفعل.' };
        handle = sanitized;
      }
    }
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare('UPDATE users SET display_name = ?, handle = ?, bio = ?, preferred_lang = ?, phone_visible = ?, updated_at = ? WHERE id = ?')
      .run(displayName, handle, bio, preferredLang, phoneVisible, nowIso, userId);
    return { user: getUserById(userId, { includePrivate: true }) };
  }

  function touchLastSeen(userId) {
    if (!userId) return;
    sqliteDb.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
  }

  /**
   * Search users by exact/normalized phone number, @handle, or display name.
   * Respects phoneVisible privacy for partial name listings while still allowing
   * exact phone lookup when the caller knows the full phone number!
   */
  function searchUsers(query, excludeUserId) {
    const raw = String(query || '').trim();
    if (!raw) {
      const rows = sqliteDb
        .prepare('SELECT * FROM users WHERE id != ? ORDER BY updated_at DESC LIMIT 20')
        .all(excludeUserId);
      return rows.map((r) => mapUser(r));
    }
    const normPhone = normalizePhone(raw);
    const digitsOnly = raw.replace(/\D/g, '');
    const handleQ = raw.replace(/^@+/, '').toLowerCase();
    const results = new Map();

    if (normPhone) {
      const exact = sqliteDb.prepare('SELECT * FROM users WHERE phone = ? AND id != ?').get(normPhone, excludeUserId);
      if (exact) results.set(exact.id, mapUser(exact));
    }
    if (digitsOnly.length >= 4) {
      const rows = sqliteDb
        .prepare('SELECT * FROM users WHERE phone LIKE ? AND id != ? LIMIT 15')
        .all(`%${digitsOnly}%`, excludeUserId);
      for (const r of rows) {
        if (r.phone_visible || r.phone === normPhone) results.set(r.id, mapUser(r));
      }
    }
    if (handleQ.length >= 2) {
      const rows = sqliteDb
        .prepare('SELECT * FROM users WHERE (LOWER(handle) LIKE ? OR LOWER(display_name) LIKE ?) AND id != ? LIMIT 15')
        .all(`%${handleQ}%`, `%${raw.toLowerCase()}%`, excludeUserId);
      for (const r of rows) results.set(r.id, mapUser(r));
    }
    return Array.from(results.values());
  }

  function getOrCreateConversation(userId1, userId2) {
    if (!userId1 || !userId2 || userId1 === userId2) {
      throw new Error('Cannot start a conversation with yourself');
    }
    const [a, b] = canonicalPair(userId1, userId2);
    let conv = sqliteDb.prepare('SELECT * FROM conversations WHERE user_a = ? AND user_b = ?').get(a, b);
    if (!conv) {
      const id = `conv_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const nowIso = new Date().toISOString();
      sqliteDb
        .prepare('INSERT INTO conversations (id, user_a, user_b, ttl_hours, pin_hash, created_at, updated_at) VALUES (?, ?, ?, 0, NULL, ?, ?)')
        .run(id, a, b, nowIso, nowIso);
      conv = sqliteDb.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
    }
    return hydrateConversation(conv, userId1);
  }

  function getConversationForUser(convId, userId) {
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    return conv ? hydrateConversation(conv, userId) : null;
  }

  function hydrateConversation(conv, viewerId) {
    const peerId = conv.user_a === viewerId ? conv.user_b : conv.user_a;
    const peer = getUserById(peerId);
    const lastRow = sqliteDb
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(conv.id);
    const unreadRow = sqliteDb
      .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL AND deleted_for_all = 0')
      .get(conv.id, viewerId);
    const lastMessage = lastRow ? hydrateMessages([lastRow])[0] : null;
    return {
      id: conv.id,
      peerId,
      peer,
      ttlHours: conv.ttl_hours || 0,
      locked: Boolean(conv.pin_hash),
      unreadCount: unreadRow?.cnt || 0,
      lastMessage,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    };
  }

  function listConversations(userId) {
    pruneExpiredMessages();
    const rows = sqliteDb
      .prepare('SELECT * FROM conversations WHERE user_a = ? OR user_b = ? ORDER BY updated_at DESC')
      .all(userId, userId);
    return rows.map((r) => hydrateConversation(r, userId));
  }

  function updateConversationSettings(convId, userId, { ttlHours, pin, removePin } = {}) {
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    if (!conv) return null;
    const nextTtl = ttlHours !== undefined && ALLOWED_TTL_HOURS.has(Number(ttlHours)) ? Number(ttlHours) : conv.ttl_hours;
    let nextPinHash = conv.pin_hash;
    if (removePin) nextPinHash = null;
    else if (pin !== undefined && String(pin).trim()) nextPinHash = hashSecret(String(pin).trim());
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare('UPDATE conversations SET ttl_hours = ?, pin_hash = ?, updated_at = ? WHERE id = ?')
      .run(nextTtl, nextPinHash, nowIso, convId);
    return getConversationForUser(convId, userId);
  }

  function verifyConversationPin(convId, userId, pin) {
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    if (!conv) return { ok: false, status: 404 };
    if (!conv.pin_hash) return { ok: true };
    return { ok: verifySecret(String(pin || '').trim(), conv.pin_hash), status: 403 };
  }

  function listMessages(convId, userId, { q = '', limit = 150 } = {}) {
    pruneExpiredMessages();
    const conv = sqliteDb
      .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    if (!conv) return null;
    const safeLimit = Math.min(300, Math.max(1, Number(limit) || 150));
    let rows;
    const query = String(q || '').trim();
    if (query) {
      const like = `%${query}%`;
      rows = sqliteDb
        .prepare(`
          SELECT * FROM messages
          WHERE conversation_id = ? AND deleted_for_all = 0
            AND (body_text LIKE ? OR translations_json LIKE ?)
          ORDER BY created_at ASC LIMIT ?
        `)
        .all(convId, like, like, safeLimit);
    } else {
      rows = sqliteDb
        .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT ?')
        .all(convId, safeLimit);
    }
    return hydrateMessages(rows);
  }

  function saveAttachment({ convId, uploaderId, buffer, originalName, mimeType }) {
    if (!fileStore) throw new Error('File store unavailable');
    const saved = fileStore.saveBuffer({ buffer, originalName, mimeType });
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare(`
        INSERT INTO attachments (id, conversation_id, uploader_id, original_name, safe_filename, mime_type, size_bytes, sha256, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(saved.id, convId, uploaderId, saved.originalName, saved.safeFilename, saved.mimeType, saved.sizeBytes, saved.sha256, nowIso);
    return mapAttachment(sqliteDb.prepare('SELECT * FROM attachments WHERE id = ?').get(saved.id));
  }

  function getAttachmentForUser(attId, userId) {
    const row = sqliteDb
      .prepare(`
        SELECT a.*
        FROM attachments a
        JOIN conversations c ON c.id = a.conversation_id
        WHERE a.id = ? AND (c.user_a = ? OR c.user_b = ?)
      `)
      .get(attId, userId, userId);
    if (!row) return null;
    return {
      ...mapAttachment(row),
      safeFilename: row.safe_filename,
    };
  }

  function listConversationFiles(convId, userId) {
    const conv = sqliteDb
      .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    if (!conv) return null;
    const rows = sqliteDb
      .prepare('SELECT * FROM attachments WHERE conversation_id = ? ORDER BY created_at DESC')
      .all(convId);
    return rows.map(mapAttachment);
  }

  function createMessage({
    convId,
    senderId,
    kind = 'text',
    bodyText = '',
    origLang = 'ar',
    translations = {},
    priority = 'normal',
    noForward = false,
    replyToId = null,
    isPinned = false,
    attachmentId = null,
    voiceDurationSec = null,
    delivered = false,
  }) {
    const conv = sqliteDb.prepare('SELECT * FROM conversations WHERE id = ?').get(convId);
    if (!conv || (conv.user_a !== senderId && conv.user_b !== senderId)) return null;

    const id = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = conv.ttl_hours > 0 ? new Date(now.getTime() + conv.ttl_hours * 3600_000).toISOString() : null;
    const safePriority = ALLOWED_PRIORITIES.has(priority) ? priority : 'normal';
    const safeKind = ['text', 'voice', 'file', 'gif', 'call', 'sos', 'decision'].includes(kind) ? kind : 'text';

    sqliteDb
      .prepare(`
        INSERT INTO messages (
          id, conversation_id, sender_id, kind, body_text, orig_lang, translations_json,
          priority, no_forward, reply_to_id, is_pinned, deleted_for_all, expires_at,
          delivered_at, attachment_id, voice_duration_sec, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        convId,
        senderId,
        safeKind,
        String(bodyText || '').slice(0, 4000),
        getLanguage(origLang)?.code || 'ar',
        JSON.stringify(translations || {}),
        safePriority,
        noForward ? 1 : 0,
        replyToId || null,
        isPinned || safeKind === 'decision' ? 1 : 0,
        expiresAt,
        delivered ? nowIso : null,
        attachmentId || null,
        voiceDurationSec !== null ? Number(voiceDurationSec) : null,
        nowIso
      );

    sqliteDb.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, convId);
    const peerId = conv.user_a === senderId ? conv.user_b : conv.user_a;
    const row = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(id);
    return { message: hydrateMessages([row])[0], peerId };
  }

  function markConversationRead(convId, readerId) {
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, readerId, readerId);
    if (!conv) return null;
    const nowIso = new Date().toISOString();
    const res = sqliteDb
      .prepare('UPDATE messages SET read_at = COALESCE(read_at, ?), delivered_at = COALESCE(delivered_at, ?) WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL')
      .run(nowIso, nowIso, convId, readerId);
    const peerId = conv.user_a === readerId ? conv.user_b : conv.user_a;
    return { updated: res.changes || 0, peerId, readAt: nowIso };
  }

  function editMessage(msgId, userId, { bodyText, translations }) {
    const row = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    if (!row || row.sender_id !== userId || row.deleted_for_all) return null;
    const conv = sqliteDb.prepare('SELECT * FROM conversations WHERE id = ?').get(row.conversation_id);
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare('UPDATE messages SET body_text = ?, translations_json = ?, edited_at = ? WHERE id = ?')
      .run(String(bodyText || '').slice(0, 4000), JSON.stringify(translations || {}), nowIso, msgId);
    const updated = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    const peerId = conv.user_a === userId ? conv.user_b : conv.user_a;
    return { message: hydrateMessages([updated])[0], peerId };
  }

  function deleteMessageForAll(msgId, userId) {
    const row = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    if (!row || row.sender_id !== userId) return null;
    const conv = sqliteDb.prepare('SELECT * FROM conversations WHERE id = ?').get(row.conversation_id);
    sqliteDb
      .prepare("UPDATE messages SET deleted_for_all = 1, body_text = '', translations_json = '{}', is_pinned = 0 WHERE id = ?")
      .run(msgId);
    const updated = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    const peerId = conv.user_a === userId ? conv.user_b : conv.user_a;
    return { message: hydrateMessages([updated])[0], peerId };
  }

  function togglePinMessage(msgId, userId) {
    const row = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    if (!row || row.deleted_for_all) return null;
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(row.conversation_id, userId, userId);
    if (!conv) return null;
    const nextPin = row.is_pinned ? 0 : 1;
    sqliteDb.prepare('UPDATE messages SET is_pinned = ? WHERE id = ?').run(nextPin, msgId);
    const updated = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    const peerId = conv.user_a === userId ? conv.user_b : conv.user_a;
    return { message: hydrateMessages([updated])[0], peerId };
  }

  function toggleReaction(msgId, userId, emoji) {
    const cleanEmoji = String(emoji || '').trim().slice(0, 8);
    if (!cleanEmoji) return null;
    const row = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    if (!row || row.deleted_for_all) return null;
    const conv = sqliteDb
      .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(row.conversation_id, userId, userId);
    if (!conv) return null;
    const existing = sqliteDb
      .prepare('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(msgId, userId, cleanEmoji);
    if (existing) {
      sqliteDb
        .prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .run(msgId, userId, cleanEmoji);
    } else {
      sqliteDb
        .prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)')
        .run(msgId, userId, cleanEmoji, new Date().toISOString());
    }
    const updated = sqliteDb.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
    const peerId = conv.user_a === userId ? conv.user_b : conv.user_a;
    return { message: hydrateMessages([updated])[0], peerId };
  }

  function getPinnedDecisions(convId, userId) {
    const conv = sqliteDb
      .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
      .get(convId, userId, userId);
    if (!conv) return null;
    const rows = sqliteDb
      .prepare("SELECT * FROM messages WHERE conversation_id = ? AND deleted_for_all = 0 AND (is_pinned = 1 OR kind = 'decision') ORDER BY created_at DESC")
      .all(convId);
    return hydrateMessages(rows);
  }

  function seedDemoUsers() {
    const cnt = sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
    if (cnt > 0) return;
    const nowIso = new Date().toISOString();
    const demoUsers = [
      ['usr_demo_ahmed', '+201001112222', 'أحمد حسن', 'ahmed', '#0b7a7f', 'مهندس برمجيات — القاهرة', 'ar'],
      ['usr_demo_kenji', '+81355501928', 'Kenji Tanaka', 'kenji', '#1d6fa5', 'Product Lead — Tokyo', 'ja'],
      ['usr_demo_sarah', '+14155550199', 'Sarah Miller', 'sarah', '#6d28d9', 'Design Director — SF', 'en'],
      ['usr_demo_marie', '+33142685300', 'Marie Laurent', 'marie', '#be185d', 'Export Manager — Paris', 'fr'],
    ];
    const insertUser = sqliteDb.prepare(`
      INSERT INTO users (id, phone, display_name, handle, avatar_color, bio, preferred_lang, phone_visible, last_seen_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);
    for (const u of demoUsers) {
      insertUser.run(u[0], u[1], u[2], u[3], u[4], u[5], u[6], nowIso, nowIso, nowIso);
    }

    // Seed sample multilingual conversation between Ahmed & Kenji
    const conv = getOrCreateConversation('usr_demo_ahmed', 'usr_demo_kenji');
    let sampleAtt = null;
    if (fileStore) {
      sampleAtt = saveAttachment({
        convId: conv.id,
        uploaderId: 'usr_demo_ahmed',
        originalName: 'tokyo-project-notes.txt',
        mimeType: 'text/plain; charset=utf-8',
        buffer: Buffer.from(
          'BridgeCall · ملخص اجتماع طوكيو\n\n1. موعد التسليم النهائي: 15 يناير.\n2. إرسال قائمة الأسعار بعد المراجعة.\n3. اختبار مكالمة الفيديو الآمنة ببصمة SAS.',
          'utf8'
        ),
      });
    }
    createMessage({
      convId: conv.id,
      senderId: 'usr_demo_ahmed',
      kind: 'text',
      bodyText: 'مرحباً كينجي، كيف حالك؟ هل نراجع موعد الاجتماع اليوم؟',
      origLang: 'ar',
      translations: {
        ja: 'こんにちはケンジさん、お元気ですか？今日の会議の時間を確認しませんか？',
        en: 'Hello Kenji, how are you? Shall we review the meeting time today?',
      },
      delivered: true,
    });
    createMessage({
      convId: conv.id,
      senderId: 'usr_demo_kenji',
      kind: 'decision',
      bodyText: 'はい、15日に最終確認をしましょう。見積書も送ってください。',
      origLang: 'ja',
      translations: {
        ar: 'نعم، لنجرِ المراجعة النهائية يوم 15. ومن فضلك أرسل عرض السعر أيضاً.',
        en: 'Yes, let us do the final review on the 15th. Please send the quote as well.',
      },
      priority: 'important',
      isPinned: true,
      delivered: true,
    });
    if (sampleAtt) {
      createMessage({
        convId: conv.id,
        senderId: 'usr_demo_ahmed',
        kind: 'file',
        bodyText: 'مرفق ملف ملخص المشروع الأصلي بدون أي ضغط — اضغط معاينة لفتحه مباشرة.',
        origLang: 'ar',
        translations: {
          ja: '無圧縮のプロジェクト概要ファイルを添付しました。プレビューを押して直接開けます。',
          en: 'Attached the original uncompressed project summary — tap Preview to open directly.',
        },
        attachmentId: sampleAtt.id,
        delivered: true,
      });
    }
  }

  return {
    requestOtp,
    verifyOtpAndSignIn,
    getUserByToken,
    revokeToken,
    getUserById,
    updateUserProfile,
    touchLastSeen,
    searchUsers,
    getOrCreateConversation,
    getConversationForUser,
    listConversations,
    updateConversationSettings,
    verifyConversationPin,
    listMessages,
    saveAttachment,
    getAttachmentForUser,
    listConversationFiles,
    createMessage,
    markConversationRead,
    editMessage,
    deleteMessageForAll,
    togglePinMessage,
    toggleReaction,
    getPinnedDecisions,
    pruneExpiredMessages,
    seedDemoUsers,
  };
}

module.exports = { createMessengerStore };
