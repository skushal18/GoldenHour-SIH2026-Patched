/* ============================================================================
   Second factor for sign-in: authenticator-app codes (TOTP, RFC 6238) and
   one-time recovery codes.

   * Codes are 6 digits, 30-second steps, HMAC-SHA1 — what Google
     Authenticator, Microsoft Authenticator, 1Password, Authy and others read
     from the otpauth:// QR code.
   * One step either side is accepted (phone clocks drift), and a step that
     was used once cannot be used again (mfa_last_step).
   * The shared secret is stored encrypted (AES-256-GCM) with a key derived
     from MFA_KEY, or from JWT_SECRET when MFA_KEY is not set. Changing that
     key means every enrolled login enrols again.
   * Ten recovery codes are shown once at enrolment; only their SHA-256 is
     stored, and each works once.

   Policy (ADMIN_MFA): "required" (default in production) — an administrator
   must enrol before the console opens; "optional" (default elsewhere) — the
   console offers it; "off" — not offered.
   ========================================================================== */
'use strict';
const crypto = require('crypto');

const STEP_S = 30;
const DIGITS = 6;
const WINDOW = 1;
const ISSUER = process.env.MFA_ISSUER || 'GoldenHour';
const RECOVERY_COUNT = 10;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RC_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

function policy() {
  const v = String(process.env.ADMIN_MFA || '').trim().toLowerCase();
  if (['required', 'optional', 'off'].includes(v)) return v;
  return process.env.NODE_ENV === 'production' ? 'required' : 'optional';
}

/* ── base32 (RFC 4648, no padding) ──────────────────────────────────────── */
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/* ── TOTP ───────────────────────────────────────────────────────────────── */
function hotp(secretBuf, counter, digits = DIGITS) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', secretBuf).update(msg).digest();
  const off = mac[mac.length - 1] & 15;
  const bin = ((mac[off] & 127) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
function stepAt(ms) { return Math.floor(ms / 1000 / STEP_S); }

/**
 * Checks a 6-digit code against a base32 secret.
 * @returns {number|null} the matching time step, or null.
 */
function checkCode(secretB32, code, { now = Date.now(), lastStep = null } = {}) {
  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length !== DIGITS) return null;
  const key = base32Decode(secretB32);
  const here = stepAt(now);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const s = here + d;
    if (lastStep != null && s <= lastStep) continue;
    const want = hotp(key, s);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(digits))) return s;
  }
  return null;
}

function newSecret() { return base32Encode(crypto.randomBytes(20)); }

function otpauthUri(secretB32, username) {
  const label = encodeURIComponent(ISSUER + ':' + username);
  return 'otpauth://totp/' + label + '?secret=' + secretB32 + '&issuer=' + encodeURIComponent(ISSUER) +
    '&algorithm=SHA1&digits=' + DIGITS + '&period=' + STEP_S;
}

/* ── secret at rest ─────────────────────────────────────────────────────── */
function key() {
  /* JWT_SECRET via authService, which falls back to a per-process secret in
     development (production refuses to start without one). */
  const base = process.env.MFA_KEY || require('./authService').secret();
  return crypto.createHash('sha256').update('goldenhour-mfa-v1:' + base).digest();
}
function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function open(sealed) {
  if (!sealed || !/^v1:/.test(sealed)) return null;
  try {
    const raw = Buffer.from(sealed.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch (_) { return null; }
}

/* ── recovery codes ─────────────────────────────────────────────────────── */
function normaliseRecovery(code) { return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); }
function hashRecovery(code) { return crypto.createHash('sha256').update('gh-rc:' + normaliseRecovery(code)).digest('hex'); }
function newRecoveryCodes() {
  const codes = [];
  while (codes.length < RECOVERY_COUNT) {
    const bytes = crypto.randomBytes(8);
    let s = '';
    for (const b of bytes) s += RC_ALPHABET[b % RC_ALPHABET.length];
    const code = s.slice(0, 4) + '-' + s.slice(4);
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}
function looksLikeRecovery(code) { return normaliseRecovery(code).length === 8 && !/^\d+$/.test(normaliseRecovery(code)); }

/** Removes a matching recovery code from the stored list. */
function useRecovery(storedJson, code) {
  let list = [];
  try { list = JSON.parse(storedJson || '[]'); } catch (_) { list = []; }
  const h = hashRecovery(code);
  const i = list.findIndex(x => crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  if (i === -1) return null;
  list.splice(i, 1);
  return { remaining: list, json: JSON.stringify(list) };
}
function recoveryLeft(storedJson) { try { return JSON.parse(storedJson || '[]').length; } catch (_) { return 0; } }

async function qrSvg(uri) {
  const QR = require('qrcode');
  return QR.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1d1210', light: '#ffffff' } });
}

module.exports = {
  policy, base32Encode, base32Decode, hotp, checkCode, newSecret, otpauthUri, seal, open,
  newRecoveryCodes, hashRecovery, useRecovery, recoveryLeft, looksLikeRecovery, qrSvg, STEP_S, DIGITS,
};
