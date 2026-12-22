/* ============================================================================
   Approved devices for ER desks.

   Each PC (the GoldenHour ER Desk program) or browser makes its own key pair.
   The private half never leaves it: the program keeps it sealed by Windows
   for that Windows user on that PC, a browser keeps a key its pages can use
   but not read. The server stores the public half and what the administrator
   decided:

     PENDING   signed in with the right password, nobody has decided yet
     APPROVED  may open this hospital's desk
     REFUSED / REMOVED   refused, whatever password it has

   The switch is per hospital ("Only approved PCs"). While it is off, desks
   work as before and the PCs that sign in are only listed, so they can be
   approved first and nobody is locked out when it is switched on. While it
   is on:
     - sign-in needs an APPROVED device; a new one waits (deviceTicket);
     - every request needs a proof signed by that device in the last few
       minutes, so a sign-in token copied to another PC is worth nothing;
     - an open desk whose device is removed is disconnected at once.
   A REFUSED or REMOVED device is refused with the switch on or off.

   A device belongs to one hospital: the same PC signing in for a second
   hospital is asked about again. MySQL tables desk_devices and
   desk_device_policy; kept in memory and written through.
   ========================================================================== */
'use strict';
const crypto = require('crypto');

const PROOF_WINDOW_MS = 5 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const TOUCH_MS = 60_000;
const RECENT_DAYS = 14;              // "used lately", for the warning before switching on
const MAX_PENDING = 40;              // per hospital
const PENDING_DAYS = 30;

const devices = new Map();           // device_id → row
const policy = new Map();            // hospital_id → { required, changed_at, changed_by }
const usedChallenges = new Map();    // challenge → expiry
const listeners = [];
let pool = null;
const challengeKey = crypto.randomBytes(32);

const nowIso = () => new Date().toISOString();
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null;
const fail = (status, reason, message, extra) => Object.assign({ ok: false, status, reason, message }, extra);

/* ── keys and signatures ─────────────────────────────────────────────────── */
const COORD = /^[A-Za-z0-9_-]{43}$/;
function importKey(jwk) {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !COORD.test(String(jwk.x)) || !COORD.test(String(jwk.y))) return null;
  try { return crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }); } catch (_) { return null; }
}
function signed(jwk, text, sig) {
  const key = importKey(jwk);
  if (!key || typeof sig !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(sig)) return false;
  try { return crypto.verify('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')); } catch (_) { return false; }
}
/* The same key gives a different id at each hospital. */
function idFor(jwk, hospitalId) {
  return crypto.createHash('sha256').update('goldenhour-device|' + jwk.x + '|' + jwk.y + '|' + Number(hospitalId)).digest('hex').slice(0, 32);
}

/** A one-time text for a device to sign when it signs in. */
function challenge() {
  const body = Date.now().toString(36) + '.' + crypto.randomBytes(16).toString('base64url');
  return { challenge: body + '.' + mac(body), now: Date.now() };
}
function mac(body) { return crypto.createHmac('sha256', challengeKey).update(body).digest('base64url').slice(0, 32); }
function challengeGood(text) {
  const parts = String(text || '').split('.');
  if (parts.length !== 3) return false;
  const want = Buffer.from(mac(parts[0] + '.' + parts[1])), got = Buffer.from(parts[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return false;
  const now = Date.now(), at = parseInt(parts[0], 36);
  if (!(now - at < CHALLENGE_MS)) return false;
  for (const [c, until] of usedChallenges) { if (until > now) break; usedChallenges.delete(c); }
  if (usedChallenges.has(text)) return false;
  usedChallenges.set(text, now + CHALLENGE_MS);
  return true;
}

/* The proof sent with each request: "<ms>.<signature>" over the device id and
   the time. The page renews it every two minutes. */
function proofGood(device, proof) {
  const m = /^(\d{12,14})\.([A-Za-z0-9_-]{86})$/.exec(String(proof || ''));
  if (!m || Math.abs(Date.now() - Number(m[1])) > PROOF_WINDOW_MS) return false;
  return signed(device.public_key, 'goldenhour-proof-v1\n' + device.device_id + '\n' + m[1], m[2]);
}

/* ── the switch ──────────────────────────────────────────────────────────── */
function required(hospitalId) { const p = policy.get(Number(hospitalId)); return !!(p && p.required); }

const MSG = {
  DEVICE_REMOVED: 'This PC was removed from your hospital’s ER desk. Ask your GoldenHour administrator to approve it again.',
  DEVICE_REFUSED: 'Your GoldenHour administrator did not approve this PC for your hospital’s ER desk.',
  DEVICE_REQUIRED: 'Your hospital’s ER desk now opens on approved PCs only. Sign in again so this PC can be approved.',
  DEVICE_UNSUPPORTED: 'Your hospital’s ER desk opens on approved PCs only, and this browser cannot identify this PC. Use the GoldenHour ER Desk program, or a current Chrome, Edge or Firefox.',
  DEVICE_PENDING: 'This PC is waiting for approval by your GoldenHour administrator.',
};

/** May this device act for this hospital right now? (No signature check.) */
function standing(hospitalId, deviceId) {
  const d = deviceId ? devices.get(deviceId) : null;
  const known = d && d.hospital_id === Number(hospitalId) ? d : null;
  if (known && (known.status === 'REMOVED' || known.status === 'REFUSED')) {
    return fail(401, 'DEVICE_' + known.status, MSG['DEVICE_' + known.status]);
  }
  if (!required(hospitalId)) return { ok: true, device: known };
  if (!known) return fail(401, 'DEVICE_REQUIRED', MSG.DEVICE_REQUIRED);
  if (known.status !== 'APPROVED') return fail(401, 'DEVICE_PENDING', MSG.DEVICE_PENDING);
  return { ok: true, device: known };
}

/** Checked on every signed-in request and when the live channel opens. */
function check(hospitalId, deviceId, proof) {
  const s = standing(hospitalId, deviceId);
  if (!s.ok) return s;
  if (required(hospitalId) && !proofGood(s.device, proof)) {
    /* Not a sign-out: the page corrects its clock from `now` and tries again. */
    return fail(403, 'DEVICE_PROOF', 'This PC could not prove which one it is. Check that its date and time are right.', { now: Date.now() });
  }
  if (s.device) touch(s.device);
  return s;
}

/**
 * At sign-in, after the password (and authenticator code) were right.
 * @param info { key, kind, name, challenge, sig } from the page
 */
async function admit(account, info, meta) {
  const hid = Number(account.hospital_id), must = required(hid);
  const asked = info && typeof info === 'object' ? info : null;
  if (!asked || !importKey(asked.key)) return must ? fail(403, 'DEVICE_UNSUPPORTED', MSG.DEVICE_UNSUPPORTED) : { ok: true, device_id: null };
  if (!challengeGood(asked.challenge) || !signed(asked.key, 'goldenhour-device-v1\n' + asked.challenge, asked.sig)) {
    return must ? fail(403, 'DEVICE_PROOF', 'This PC could not prove which one it is. Try signing in again.', { now: Date.now() }) : { ok: true, device_id: null };
  }
  const id = idFor(asked.key, hid);
  let d = devices.get(id), fresh = false;
  if (!d) {
    const waiting = Array.from(devices.values()).filter(x => x.hospital_id === hid && x.status === 'PENDING').sort((a, b) => Date.parse(a.last_seen_at) - Date.parse(b.last_seen_at));
    if (waiting.length >= MAX_PENDING) {
      if (Date.now() - Date.parse(waiting[0].last_seen_at) > PENDING_DAYS * 86_400_000) await drop(waiting[0].device_id);
      else return must ? fail(429, 'TOO_MANY_WAITING', 'Too many PCs are already waiting for approval at your hospital. Ask your GoldenHour administrator to go through them.') : { ok: true, device_id: null };
    }
    fresh = true;
    d = { device_id: id, hospital_id: hid, public_key: { kty: 'EC', crv: 'P-256', x: asked.key.x, y: asked.key.y }, status: 'PENDING',
      kind: asked.kind === 'program' ? 'program' : 'browser', pc_name: null, label: null, agent: null, ip: null, username: null,
      requested_at: nowIso(), decided_at: null, decided_by: null, last_seen_at: nowIso() };
    devices.set(id, d);
  }
  d.pc_name = clean(asked.name, 80) || d.pc_name;
  d.agent = meta && meta.agent || d.agent;
  d.ip = meta && meta.ip || d.ip;
  d.username = account.username;
  d.last_seen_at = nowIso();
  await save(d);
  const s = standing(hid, id);
  return s.ok ? { ok: true, device_id: id, fresh, device: d } : Object.assign(s, { status: 403, device_id: id, fresh, device: d });
}

/* ── the administrator's side ────────────────────────────────────────────── */
const nameOf = d => d.label || d.pc_name || (d.kind === 'program' ? 'PC' : d.agent || 'Browser');
function view(d) {
  return { device_id: d.device_id, hospital_id: d.hospital_id, name: nameOf(d), pc_name: d.pc_name, label: d.label, kind: d.kind, agent: d.agent,
    ip: d.ip, username: d.username, status: d.status, blocked: !standing(d.hospital_id, d.device_id).ok,
    requested_at: d.requested_at, decided_at: d.decided_at, decided_by: d.decided_by, last_seen_at: d.last_seen_at };
}
function list(filter) {
  const f = filter || {};
  return Array.from(devices.values())
    .filter(d => (f.hospital_id == null || d.hospital_id === Number(f.hospital_id)) && (!f.status || d.status === f.status))
    .sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at)).map(view);
}
function get(id) { const d = devices.get(String(id)); return d ? view(d) : null; }
/* Hospitals the switch or a device says something about. */
function hospitals() {
  const out = new Map();
  const row = id => { if (!out.has(id)) { const p = policy.get(id); out.set(id, { hospital_id: id, required: required(id), changed_at: p ? p.changed_at : null, changed_by: p ? p.changed_by : null, approved: 0, pending: 0, refused: 0 }); } return out.get(id); };
  for (const id of policy.keys()) row(id);
  for (const d of devices.values()) { const r = row(d.hospital_id); if (d.status === 'APPROVED') r.approved++; else if (d.status === 'PENDING') r.pending++; else r.refused++; }
  return Array.from(out.values());
}

async function decide(id, status, actor) {
  const d = devices.get(String(id));
  if (!d) return fail(404, 'NOT_FOUND', 'No such PC.');
  if (status === 'REFUSED' && d.status === 'APPROVED') status = 'REMOVED';
  if (d.status !== status) {
    d.status = status; d.decided_at = nowIso(); d.decided_by = actor && actor.username || null;
    await save(d);
    if (status !== 'APPROVED') await require('./pushService').dropDevice(d.device_id);
    changed(d.hospital_id);
  }
  return { ok: true, device: view(d), decided: status };
}
async function rename(id, name) {
  const d = devices.get(String(id));
  if (!d) return fail(404, 'NOT_FOUND', 'No such PC.');
  d.label = clean(name, 60);
  await save(d);
  return { ok: true, device: view(d) };
}
/** PCs used lately that would stop working if the switch went on now. */
function wouldLockOut(hospitalId) {
  const since = Date.now() - RECENT_DAYS * 86_400_000;
  return Array.from(devices.values()).filter(d => d.hospital_id === Number(hospitalId) && d.status === 'PENDING' && Date.parse(d.last_seen_at) >= since).map(view);
}
async function setRequired(hospitalId, on, actor) {
  const hid = Number(hospitalId);
  const p = { required: !!on, changed_at: nowIso(), changed_by: actor && actor.username || null };
  if (pool) {
    await pool.query('INSERT INTO desk_device_policy (hospital_id, required, changed_at, changed_by) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE required=VALUES(required), changed_at=VALUES(changed_at), changed_by=VALUES(changed_by)',
      [hid, p.required ? 1 : 0, new Date(p.changed_at), p.changed_by]);
  }
  policy.set(hid, p);
  changed(hid);
  return { ok: true, hospital_id: hid, required: p.required };
}

/* The live channel listens: it drops desks that may no longer be open. */
function onChange(fn) { listeners.push(fn); }
function changed(hospitalId) { for (const fn of listeners) { try { fn(hospitalId); } catch (err) { console.warn('⚠️  device listener:', err.message); } } }

/* ── storage ─────────────────────────────────────────────────────────────── */
const COLS = ['device_id', 'hospital_id', 'public_key', 'status', 'kind', 'pc_name', 'label', 'agent', 'ip', 'username', 'requested_at', 'decided_at', 'decided_by', 'last_seen_at'];
const when = v => (v ? new Date(v) : null);
async function save(d) {
  if (!pool) return;
  const values = [d.device_id, d.hospital_id, JSON.stringify(d.public_key), d.status, d.kind, d.pc_name, d.label, d.agent, d.ip, d.username,
    when(d.requested_at), when(d.decided_at), d.decided_by, when(d.last_seen_at)];
  await pool.query('INSERT INTO desk_devices (' + COLS.join(',') + ') VALUES (' + COLS.map(() => '?').join(',') + ') ON DUPLICATE KEY UPDATE ' +
    COLS.slice(3).map(c => c + '=VALUES(' + c + ')').join(','), values);
}
async function drop(id) {
  devices.delete(id);
  if (pool) await pool.query('DELETE FROM desk_devices WHERE device_id=?', [id]);
}
function touch(d) {
  const now = Date.now();
  if (now - Date.parse(d.last_seen_at) < TOUCH_MS) return;
  d.last_seen_at = new Date(now).toISOString();
  if (pool) pool.query('UPDATE desk_devices SET last_seen_at=? WHERE device_id=?', [new Date(now), d.device_id]).catch(() => {});
}
/* Fails loudly: a server that does not know which hospitals require approved
   PCs must not start and let everyone in. */
async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  const iso = v => (v ? new Date(v).toISOString() : null);
  const [rows] = await pool.query('SELECT * FROM desk_devices');
  for (const r of rows) {
    devices.set(r.device_id, Object.assign({}, r, { hospital_id: Number(r.hospital_id), public_key: typeof r.public_key === 'string' ? JSON.parse(r.public_key) : r.public_key,
      requested_at: iso(r.requested_at), decided_at: iso(r.decided_at), last_seen_at: iso(r.last_seen_at) }));
  }
  const [p] = await pool.query('SELECT * FROM desk_device_policy');
  for (const r of p) policy.set(Number(r.hospital_id), { required: !!r.required, changed_at: iso(r.changed_at), changed_by: r.changed_by });
  return rows.length;
}
function reset() { devices.clear(); policy.clear(); usedChallenges.clear(); listeners.length = 0; pool = null; }

module.exports = { challenge, admit, check, standing, required, list, get, hospitals, decide, rename, wouldLockOut, setRequired, onChange, attachPersistence, reset, nameOf, idFor, MSG, PROOF_WINDOW_MS };
