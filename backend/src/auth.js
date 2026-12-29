'use strict';

const crypto = require('node:crypto');

const ARABIC_DIGITS = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * Normalizes phone numbers (Arabic/Persian digits, spaces, local EG 01x format)
 * into clean E.164 format (+<digits>). Returns null if invalid.
 */
function normalizePhone(raw, defaultCountryCode = '20') {
  if (!raw) return null;
  let str = String(raw).trim();
  str = str.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS[ch] || ch);
  const hadPlus = str.startsWith('+') || str.startsWith('00');
  let digits = str.replace(/\D/g, '');
  if (!digits) return null;
  if (str.startsWith('00')) {
    digits = digits.slice(2);
  } else if (!hadPlus && digits.startsWith('0') && defaultCountryCode) {
    // e.g. Egyptian local mobile 01001234567 -> +201001234567
    digits = `${defaultCountryCode}${digits.slice(1)}`;
  }
  if (digits.length < 7 || digits.length > 15) return null;
  return `+${digits}`;
}

function sanitizeHandle(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9_]/g, '');
  if (cleaned.length < 3) return null;
  return cleaned.slice(0, 24);
}

function generateOtpCode() {
  const num = crypto.randomInt(0, 1_000_000);
  return String(num).padStart(6, '0');
}

function hashSecret(value) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(value), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(value, storedHash) {
  if (!storedHash || !value) return false;
  const parts = String(storedHash).split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  try {
    const derived = crypto.scryptSync(String(value), salt, 32);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function createSessionToken() {
  return `bc_${crypto.randomBytes(32).toString('base64url')}`;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function pickAvatarColor(seed) {
  const palette = ['#0b7a7f', '#1d6fa5', '#0f766e', '#b45309', '#6d28d9', '#be185d', '#2563eb', '#047857'];
  const hash = crypto.createHash('sha256').update(String(seed || 'bc')).digest();
  return palette[hash[0] % palette.length];
}

function maskPhone(phone) {
  if (!phone || phone.length < 6) return '***';
  return `${phone.slice(0, 4)}••••${phone.slice(-2)}`;
}

module.exports = {
  normalizePhone,
  sanitizeHandle,
  generateOtpCode,
  hashSecret,
  verifySecret,
  createSessionToken,
  hashToken,
  computeSha256,
  pickAvatarColor,
  maskPhone,
};
