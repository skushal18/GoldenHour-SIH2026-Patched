/* ============================================================================
   Sign-in sessions: one row per sign-in, so a login can see where it is
   signed in and end one of them.

   * Every token issued at sign-in carries `sid`. verify() refuses a token
     whose session was ended, and records when each session was last used
     (at most once a minute).
   * Changing the password, enrolling a second factor or "sign out
     everywhere" bump the account's token_version; sessions from an older
     version no longer count and are not listed.
   * Tokens from before v9 have no `sid`: they stay valid until they expire
     (12 hours), exactly as before.
   * Stored: browser/device summary (from the User-Agent), the first part of
     the IP address, times. Kept in memory, written through to MySQL table
     `sessions`.
   ========================================================================== */
'use strict';
const crypto = require('crypto');

const sessions = new Map();   // session_id → row
let pool = null;
const TOUCH_MS = 60_000;

function shortIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.split('.').slice(0, 3).join('.') + '.x';
  if (s.includes(':')) return s.split(':').slice(0, 3).join(':') + ':…';
  return s ? s.slice(0, 20) : null;
}
/* "Chrome on Windows" — enough to recognise a device, nothing more. */
function describeAgent(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox'
    : /Safari\//.test(s) ? 'Safari' : /node|undici|curl/i.test(s) ? 'Script' : 'Browser';
  const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad|iOS/.test(s) ? 'iOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS'
    : /Linux/.test(s) ? 'Linux' : 'unknown device';
  return browser + ' on ' + os;
}

function create(account, meta) {
  const row = {
    session_id: crypto.randomBytes(16).toString('hex'), account_id: Number(account.account_id), token_version: account.token_version || 0,
    created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
    device: describeAgent(meta && meta.userAgent), ip: shortIp(meta && meta.ip), mfa: !!(meta && meta.mfa), revoked_at: null,
  };
  sessions.set(row.session_id, row);
  if (pool) {
    pool.query('INSERT INTO sessions (session_id, account_id, token_version, created_at, last_seen_at, device, ip, mfa) VALUES (?,?,?,?,?,?,?,?)',
      [row.session_id, row.account_id, row.token_version, new Date(row.created_at), new Date(row.last_seen_at), row.device, row.ip, row.mfa ? 1 : 0])
      .catch(err => console.warn('⚠️  session not saved:', err.message));
  }
  return row;
}

function hydrate(r) {
  const iso = v => (v ? (v instanceof Date ? v : new Date(v)).toISOString() : null);
  return { session_id: r.session_id, account_id: Number(r.account_id), token_version: Number(r.token_version) || 0,
    created_at: iso(r.created_at), last_seen_at: iso(r.last_seen_at), device: r.device, ip: r.ip, mfa: !!r.mfa, revoked_at: iso(r.revoked_at) };
}

async function get(sid) {
  if (!sid) return null;
  if (sessions.has(sid)) return sessions.get(sid);
  if (!pool) return null;
  const [rows] = await pool.query('SELECT * FROM sessions WHERE session_id=?', [String(sid)]);
  if (!rows.length) return null;
  const row = hydrate(rows[0]);
  sessions.set(sid, row);
  return row;
}

function touch(row) {
  const now = Date.now();
  if (now - Date.parse(row.last_seen_at) < TOUCH_MS) return;
  row.last_seen_at = new Date(now).toISOString();
  if (pool) pool.query('UPDATE sessions SET last_seen_at=? WHERE session_id=?', [new Date(now), row.session_id]).catch(() => {});
}

/* Sessions that still count: not ended, current password/token version, and
   younger than the token lifetime. */
async function listFor(account, ttlMs) {
  const tv = account.token_version || 0, since = Date.now() - ttlMs;
  let rows = Array.from(sessions.values()).filter(r => r.account_id === Number(account.account_id));
  if (pool) {
    const [db] = await pool.query('SELECT * FROM sessions WHERE account_id=? AND created_at >= ? ORDER BY created_at DESC LIMIT 50',
      [Number(account.account_id), new Date(since)]);
    const map = new Map(rows.map(r => [r.session_id, r]));
    for (const r of db) if (!map.has(r.session_id)) map.set(r.session_id, hydrate(r));
    rows = Array.from(map.values());
  }
  return rows.filter(r => !r.revoked_at && r.token_version === tv && Date.parse(r.created_at) >= since)
    .sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at));
}

async function revoke(account, sid) {
  const row = await get(sid);
  if (!row || row.account_id !== Number(account.account_id)) return false;
  row.revoked_at = new Date().toISOString();
  if (pool) await pool.query('UPDATE sessions SET revoked_at=? WHERE session_id=?', [new Date(row.revoked_at), row.session_id]);
  return true;
}

async function revokeOthers(account, keepSid, ttlMs) {
  const list = await listFor(account, ttlMs);
  let n = 0;
  for (const r of list) if (r.session_id !== keepSid && await revoke(account, r.session_id)) n++;
  return n;
}

async function attachPersistence(mysqlPool) { pool = mysqlPool; }
function reset() { sessions.clear(); pool = null; }

module.exports = { create, get, touch, listFor, revoke, revokeOthers, attachPersistence, reset, describeAgent, shortIp };
