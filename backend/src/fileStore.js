'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { computeSha256 } = require('./auth');

const ALLOWED_EXTENSIONS = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.pdf', 'application/pdf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.csv', 'text/csv; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.ogg', 'audio/ogg'],
  ['.m4a', 'audio/mp4'],
  ['.aac', 'audio/aac'],
  ['.webm', 'audio/webm'],
  ['.mp4', 'video/mp4'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['.zip', 'application/zip'],
]);

const INLINE_SAFE_PREFIXES = ['image/', 'audio/', 'video/', 'text/plain', 'text/markdown', 'text/csv', 'application/json', 'application/pdf'];

function mimeToExt(mimeType) {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  for (const [ext, mime] of ALLOWED_EXTENSIONS.entries()) {
    if (mime.split(';')[0] === clean) return ext;
  }
  return '';
}

function sanitizeOriginalName(name, fallbackExt = '') {
  const base = path.basename(String(name || 'file')).replace(/[\r\n\t\0<>:"/\\|?*]+/g, '_').trim();
  const safe = base.slice(0, 140) || `file${fallbackExt}`;
  return safe;
}

function isPreviewSafe(mimeType) {
  const clean = String(mimeType || '').toLowerCase();
  return INLINE_SAFE_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function getFileCategory(mimeType) {
  const clean = String(mimeType || '').toLowerCase();
  if (clean.startsWith('image/')) return 'image';
  if (clean.startsWith('audio/')) return 'audio';
  if (clean.startsWith('video/')) return 'video';
  if (clean.startsWith('application/pdf')) return 'pdf';
  if (clean.startsWith('text/') || clean.startsWith('application/json')) return 'text';
  return 'document';
}

function createFileStore(filesDir) {
  if (!fs.existsSync(filesDir)) {
    fs.mkdirSync(filesDir, { recursive: true });
  }

  function saveBuffer({ buffer, originalName, mimeType }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('File buffer is empty');
    }
    const cleanName = sanitizeOriginalName(originalName);
    let ext = path.extname(cleanName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      ext = mimeToExt(mimeType);
    }
    if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(`Unsupported file type: ${ext || mimeType || 'unknown'}`);
    }
    const canonicalMime =
      mimeType && String(mimeType).toLowerCase().startsWith('video/webm') && ext === '.webm'
        ? 'video/webm'
        : ALLOWED_EXTENSIONS.get(ext);
    const id = `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const safeFilename = `${id}${ext}`;
    const fullPath = path.join(filesDir, safeFilename);
    fs.writeFileSync(fullPath, buffer);
    return {
      id,
      originalName: cleanName.includes('.') ? cleanName : `${cleanName}${ext}`,
      safeFilename,
      mimeType: canonicalMime,
      sizeBytes: buffer.length,
      sha256: computeSha256(buffer),
      previewSafe: isPreviewSafe(canonicalMime),
      category: getFileCategory(canonicalMime),
    };
  }

  function resolvePath(safeFilename) {
    const clean = path.basename(String(safeFilename || ''));
    const full = path.join(filesDir, clean);
    const resolved = path.resolve(full);
    if (!resolved.startsWith(path.resolve(filesDir) + path.sep)) {
      return null;
    }
    return resolved;
  }

  function remove(safeFilename) {
    const full = resolvePath(safeFilename);
    if (full && fs.existsSync(full)) {
      try { fs.unlinkSync(full); } catch {}
    }
  }

  return { saveBuffer, resolvePath, remove, isPreviewSafe, getFileCategory };
}

module.exports = { createFileStore, isPreviewSafe, getFileCategory, sanitizeOriginalName };
