'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function createDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'call', -- 'call' | 'face_to_face' | 'conference' | 'imported'
      status TEXT NOT NULL DEFAULT 'ready', -- 'ready' | 'active' | 'ended'
      remote_phone TEXT,
      source_lang TEXT NOT NULL DEFAULT 'ar',
      target_lang TEXT NOT NULL DEFAULT 'en',
      translation_enabled INTEGER NOT NULL DEFAULT 1,
      source_translate_enabled INTEGER NOT NULL DEFAULT 1,
      target_translate_enabled INTEGER NOT NULL DEFAULT 1,
      is_recording INTEGER NOT NULL DEFAULT 0,
      consent_announced INTEGER NOT NULL DEFAULT 0,
      consent_languages TEXT NOT NULL DEFAULT '[]',
      consent_announced_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      audio_filename TEXT,
      audio_mime TEXT,
      summary TEXT,
      action_items TEXT NOT NULL DEFAULT '[]',
      twilio_call_sid TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ended_at TEXT
    );

    CREATE TABLE IF NOT EXISTS transcript_segments (
      id TEXT PRIMARY KEY,
      call_id TEXT NOT NULL,
      speaker TEXT NOT NULL, -- 'source' | 'target' | 'system'
      original_lang TEXT NOT NULL,
      original_text TEXT NOT NULL,
      translated_lang TEXT,
      translated_text TEXT,
      provider TEXT,
      timestamp_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      preferred_lang TEXT NOT NULL DEFAULT 'en',
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_segments_call_id ON transcript_segments(call_id, timestamp_ms);
    CREATE INDEX IF NOT EXISTS idx_calls_created_at ON calls(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts(name ASC);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe migration for pre-existing databases created before action_items was added
  const callCols = db.prepare('PRAGMA table_info(calls)').all().map((r) => r.name);
  if (!callCols.includes('action_items')) {
    db.exec("ALTER TABLE calls ADD COLUMN action_items TEXT NOT NULL DEFAULT '[]';");
  }

  function safeParseArray(raw) {
    try {
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function mapCall(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      mode: row.mode,
      status: row.status,
      remotePhone: row.remote_phone || null,
      sourceLang: row.source_lang,
      targetLang: row.target_lang,
      translationEnabled: Boolean(row.translation_enabled),
      sourceTranslateEnabled: Boolean(row.source_translate_enabled),
      targetTranslateEnabled: Boolean(row.target_translate_enabled),
      isRecording: Boolean(row.is_recording),
      consentAnnounced: Boolean(row.consent_announced),
      consentLanguages: safeParseArray(row.consent_languages),
      consentAnnouncedAt: row.consent_announced_at || null,
      durationSeconds: row.duration_seconds || 0,
      audioFilename: row.audio_filename || null,
      audioUrl: row.audio_filename ? `/api/calls/${row.id}/audio` : null,
      audioMime: row.audio_mime || null,
      summary: row.summary || null,
      actionItems: safeParseArray(row.action_items),
      twilioCallSid: row.twilio_call_sid || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      endedAt: row.ended_at || null,
    };
  }

  function mapSegment(row) {
    return {
      id: row.id,
      callId: row.call_id,
      speaker: row.speaker,
      originalLang: row.original_lang,
      originalText: row.original_text,
      translatedLang: row.translated_lang || null,
      translatedText: row.translated_text || null,
      provider: row.provider || null,
      timestampMs: row.timestamp_ms || 0,
      createdAt: row.created_at,
    };
  }

  function mapContact(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      preferredLang: row.preferred_lang,
      notes: row.notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const stmtInsertCall = db.prepare(`
    INSERT INTO calls (
      id, title, mode, status, remote_phone, source_lang, target_lang,
      translation_enabled, source_translate_enabled, target_translate_enabled,
      is_recording, consent_announced, consent_languages, consent_announced_at,
      duration_seconds, audio_filename, audio_mime, summary, action_items, twilio_call_sid,
      created_at, updated_at, ended_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?
    )
  `);

  const stmtGetCall = db.prepare('SELECT * FROM calls WHERE id = ?');
  const stmtDeleteCall = db.prepare('DELETE FROM calls WHERE id = ?');
  const stmtInsertSegment = db.prepare(`
    INSERT INTO transcript_segments (
      id, call_id, speaker, original_lang, original_text,
      translated_lang, translated_text, provider, timestamp_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtGetSegments = db.prepare(
    'SELECT * FROM transcript_segments WHERE call_id = ? ORDER BY timestamp_ms ASC, created_at ASC'
  );
  const stmtCountCalls = db.prepare('SELECT COUNT(*) AS cnt FROM calls');
  const stmtCountSegments = db.prepare('SELECT COUNT(*) AS cnt FROM transcript_segments WHERE call_id = ?');

  const stmtInsertContact = db.prepare(`
    INSERT INTO contacts (id, name, phone, preferred_lang, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtGetContact = db.prepare('SELECT * FROM contacts WHERE id = ?');
  const stmtDeleteContact = db.prepare('DELETE FROM contacts WHERE id = ?');
  const stmtCountContacts = db.prepare('SELECT COUNT(*) AS cnt FROM contacts');

  return {
    raw: db,

    countCalls() {
      return Number(stmtCountCalls.get().cnt || 0);
    },

    createCall(input) {
      const now = new Date().toISOString();
      const id = input.id || `call_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      stmtInsertCall.run(
        id,
        input.title || 'New BridgeCall Session',
        input.mode || 'call',
        input.status || 'ready',
        input.remotePhone || null,
        input.sourceLang || 'ar',
        input.targetLang || 'en',
        input.translationEnabled === false ? 0 : 1,
        input.sourceTranslateEnabled === false ? 0 : 1,
        input.targetTranslateEnabled === false ? 0 : 1,
        input.isRecording ? 1 : 0,
        input.consentAnnounced ? 1 : 0,
        JSON.stringify(input.consentLanguages || []),
        input.consentAnnouncedAt || null,
        Number(input.durationSeconds || 0),
        input.audioFilename || null,
        input.audioMime || null,
        input.summary || null,
        JSON.stringify(input.actionItems || []),
        input.twilioCallSid || null,
        input.createdAt || now,
        now,
        input.endedAt || null
      );
      return this.getCall(id, true);
    },

    getCall(id, includeSegments = false) {
      const row = stmtGetCall.get(id);
      if (!row) return null;
      const call = mapCall(row);
      call.segmentCount = Number(stmtCountSegments.get(id).cnt || 0);
      if (includeSegments) {
        call.segments = stmtGetSegments.all(id).map(mapSegment);
      }
      return call;
    },

    listCalls({ q = '', mode = '', lang = '', limit = 50, offset = 0 } = {}) {
      const clauses = [];
      const params = [];

      if (mode) {
        clauses.push('c.mode = ?');
        params.push(mode);
      }
      if (lang) {
        clauses.push('(c.source_lang = ? OR c.target_lang = ?)');
        params.push(lang, lang);
      }
      if (q) {
        const like = `%${q.trim()}%`;
        clauses.push(`(
          c.title LIKE ? OR
          COALESCE(c.remote_phone, '') LIKE ? OR
          COALESCE(c.summary, '') LIKE ? OR
          EXISTS (
            SELECT 1 FROM transcript_segments s
            WHERE s.call_id = c.id AND (s.original_text LIKE ? OR COALESCE(s.translated_text, '') LIKE ?)
          )
        )`);
        params.push(like, like, like, like, like);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const sql = `
        SELECT c.*, (SELECT COUNT(*) FROM transcript_segments s WHERE s.call_id = c.id) AS segment_count
        FROM calls c
        ${where}
        ORDER BY c.created_at DESC
        LIMIT ? OFFSET ?
      `;
      const rows = db.prepare(sql).all(...params, Number(limit), Number(offset));
      return rows.map((row) => {
        const mapped = mapCall(row);
        mapped.segmentCount = Number(row.segment_count || 0);
        return mapped;
      });
    },

    updateCall(id, patch) {
      const existing = stmtGetCall.get(id);
      if (!existing) return null;

      const fieldMap = {
        title: 'title',
        mode: 'mode',
        status: 'status',
        remotePhone: 'remote_phone',
        sourceLang: 'source_lang',
        targetLang: 'target_lang',
        translationEnabled: 'translation_enabled',
        sourceTranslateEnabled: 'source_translate_enabled',
        targetTranslateEnabled: 'target_translate_enabled',
        isRecording: 'is_recording',
        consentAnnounced: 'consent_announced',
        consentLanguages: 'consent_languages',
        consentAnnouncedAt: 'consent_announced_at',
        durationSeconds: 'duration_seconds',
        audioFilename: 'audio_filename',
        audioMime: 'audio_mime',
        summary: 'summary',
        actionItems: 'action_items',
        twilioCallSid: 'twilio_call_sid',
        endedAt: 'ended_at',
      };

      const sets = [];
      const vals = [];
      for (const [jsKey, col] of Object.entries(fieldMap)) {
        if (patch[jsKey] === undefined) continue;
        sets.push(`${col} = ?`);
        let value = patch[jsKey];
        if (typeof value === 'boolean') value = value ? 1 : 0;
        else if (jsKey === 'consentLanguages' || jsKey === 'actionItems') value = JSON.stringify(value || []);
        vals.push(value);
      }
      if (sets.length === 0) return this.getCall(id, true);

      sets.push('updated_at = ?');
      vals.push(new Date().toISOString());
      vals.push(id);

      db.prepare(`UPDATE calls SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      return this.getCall(id, true);
    },

    deleteCall(id) {
      const res = stmtDeleteCall.run(id);
      return res.changes > 0;
    },

    addSegment(input) {
      const now = new Date().toISOString();
      const id = input.id || `seg_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      stmtInsertSegment.run(
        id,
        input.callId,
        input.speaker || 'source',
        input.originalLang || 'ar',
        input.originalText || '',
        input.translatedLang || null,
        input.translatedText || null,
        input.provider || null,
        Number(input.timestampMs || 0),
        input.createdAt || now
      );
      return {
        id,
        callId: input.callId,
        speaker: input.speaker || 'source',
        originalLang: input.originalLang || 'ar',
        originalText: input.originalText || '',
        translatedLang: input.translatedLang || null,
        translatedText: input.translatedText || null,
        provider: input.provider || null,
        timestampMs: Number(input.timestampMs || 0),
        createdAt: input.createdAt || now,
      };
    },

    getSegments(callId) {
      return stmtGetSegments.all(callId).map(mapSegment);
    },

    // ---- Contacts CRUD ----
    countContacts() {
      return Number(stmtCountContacts.get().cnt || 0);
    },

    createContact(input) {
      const now = new Date().toISOString();
      const id = input.id || `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      stmtInsertContact.run(
        id,
        input.name,
        input.phone,
        input.preferredLang || 'en',
        input.notes || '',
        now,
        now
      );
      return this.getContact(id);
    },

    getContact(id) {
      return mapContact(stmtGetContact.get(id));
    },

    listContacts(q = '') {
      if (q && q.trim()) {
        const like = `%${q.trim()}%`;
        return db
          .prepare("SELECT * FROM contacts WHERE name LIKE ? OR phone LIKE ? OR COALESCE(notes, '') LIKE ? ORDER BY name ASC")
          .all(like, like, like)
          .map(mapContact);
      }
      return db.prepare('SELECT * FROM contacts ORDER BY name ASC').all().map(mapContact);
    },

    updateContact(id, patch) {
      const existing = stmtGetContact.get(id);
      if (!existing) return null;
      const sets = [];
      const vals = [];
      if (patch.name !== undefined) { sets.push('name = ?'); vals.push(patch.name); }
      if (patch.phone !== undefined) { sets.push('phone = ?'); vals.push(patch.phone); }
      if (patch.preferredLang !== undefined) { sets.push('preferred_lang = ?'); vals.push(patch.preferredLang); }
      if (patch.notes !== undefined) { sets.push('notes = ?'); vals.push(patch.notes); }
      if (sets.length === 0) return mapContact(existing);
      sets.push('updated_at = ?');
      vals.push(new Date().toISOString());
      vals.push(id);
      db.prepare(`UPDATE contacts SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      return this.getContact(id);
    },

    getAggregateStats() {
      const totals = db.prepare(`
        SELECT
          COUNT(*) AS total_calls,
          SUM(CASE WHEN mode = 'call' THEN 1 ELSE 0 END) AS phone_calls,
          SUM(CASE WHEN mode = 'face_to_face' THEN 1 ELSE 0 END) AS face_to_face,
          SUM(CASE WHEN mode = 'imported' THEN 1 ELSE 0 END) AS imported,
          SUM(CASE WHEN consent_announced = 1 THEN 1 ELSE 0 END) AS consent_verified,
          COALESCE(SUM(duration_seconds), 0) AS total_duration_seconds
        FROM calls
      `).get();
      const segs = db.prepare('SELECT COUNT(*) AS cnt FROM transcript_segments').get();
      const topPairs = db.prepare(`
        SELECT source_lang, target_lang, COUNT(*) AS cnt
        FROM calls
        GROUP BY source_lang, target_lang
        ORDER BY cnt DESC
        LIMIT 5
      `).all();

      return {
        totalCalls: Number(totals.total_calls || 0),
        phoneCalls: Number(totals.phone_calls || 0),
        faceToFace: Number(totals.face_to_face || 0),
        imported: Number(totals.imported || 0),
        consentVerified: Number(totals.consent_verified || 0),
        totalDurationSeconds: Number(totals.total_duration_seconds || 0),
        totalSegments: Number(segs.cnt || 0),
        totalContacts: this.countContacts(),
        topLanguagePairs: topPairs.map((r) => ({
          sourceLang: r.source_lang,
          targetLang: r.target_lang,
          count: Number(r.cnt || 0),
        })),
      };
    },

    deleteContact(id) {
      return stmtDeleteContact.run(id).changes > 0;
    },

    // ---- Settings ----
    getSettings() {
      const rows = db.prepare('SELECT key, value FROM settings').all();
      const out = {
        defaultSourceLang: 'ar',
        defaultTargetLang: 'ja',
        autoDetectLanguageByPhone: true,
        autoPlayConsentBeep: true,
        preferredVoiceSpeed: 1.0,
        saveBilingualTranscript: true,
      };
      for (const row of rows) {
        try {
          out[row.key] = JSON.parse(row.value);
        } catch {
          out[row.key] = row.value;
        }
      }
      return out;
    },

    updateSettings(patch) {
      const now = new Date().toISOString();
      const upsert = db.prepare(`
        INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      for (const [k, v] of Object.entries(patch || {})) {
        upsert.run(k, JSON.stringify(v), now);
      }
      return this.getSettings();
    },

    rawDb: db,

    close() {
      db.close();
    },
  };
}

module.exports = { createDatabase };
