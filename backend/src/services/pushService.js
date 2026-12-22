'use strict';
/* ============================================================================
   Phone and browser alerts for ER desks (Web Push).

   A desk turns on "Phone alerts" on any phone or computer; the browser hands
   us a push subscription, and from then on new alerts, "patient got worse",
   "arriving in 2 minutes" and crew messages reach that device even with the
   GoldenHour tab closed.

   - The key pair (VAPID) is generated once and kept in the database, so
     subscriptions survive restarts. In memory mode it lives for the run.
   - Subscriptions only point at the browsers' own push services (hosts in
     PUSH_HOSTS). Anything else is refused, so a desk can never make this
     server call an arbitrary address.
   - Each device keeps the desk's alert filter: the case types it wants and
     its quiet hours. A RED case always goes through, like on the desk.
   - A subscription the push service reports gone (404/410) is removed.
   ========================================================================== */
const crypto = require('crypto');
const webpush = require('web-push');
const devices = require('./deviceService');

/* Push services of Chrome/Android, Firefox, Safari/iOS and Edge. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /^android\.googleapis\.com$/];
const MAX_PER_HOSPITAL = 25;
const FAILS_BEFORE_DROP = 5;

let pool = null;
let keys = null;              // { publicKey, privateKey }
let subject = null;
const subs = new Map();       // endpoint → sub
let sender = (sub, payload, options) => webpush.sendNotification(sub, payload, options);

function idOf(endpoint) { return crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 16); }

function vapidSubject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const origin = String(process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).find(s => /^https:\/\//.test(s));
  return origin || 'mailto:alerts@goldenhour.invalid';
}

function ensureKeys() {
  if (!keys) keys = webpush.generateVAPIDKeys();
  if (!subject) subject = vapidSubject();
  return keys;
}

/** Load the key pair and the subscriptions from MySQL (or create the key pair). */
async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  const [cfg] = await pool.query("SELECT k, v FROM push_config WHERE k IN ('vapid_public', 'vapid_private')");
  const got = Object.fromEntries(cfg.map(r => [r.k, r.v]));
  if (got.vapid_public && got.vapid_private) keys = { publicKey: got.vapid_public, privateKey: got.vapid_private };
  else {
    keys = webpush.generateVAPIDKeys();
    await pool.query('INSERT INTO push_config (k, v) VALUES (?, ?), (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)',
      ['vapid_public', keys.publicKey, 'vapid_private', keys.privateKey]);
  }
  subject = vapidSubject();
  const [rows] = await pool.query('SELECT endpoint, hospital_id, username, p256dh, auth, label, filter, created_at, last_ok_at, fails, device_id FROM push_subscriptions');
  for (const r of rows) {
    let filter = r.filter;
    if (typeof filter === 'string') { try { filter = JSON.parse(filter); } catch (_) { filter = null; } }
    subs.set(r.endpoint, { endpoint: r.endpoint, hospital_id: Number(r.hospital_id), username: r.username || null,
      keys: { p256dh: r.p256dh, auth: r.auth }, label: r.label || null, filter: cleanFilter(filter),
      created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
      last_ok_at: r.last_ok_at ? new Date(r.last_ok_at).toISOString() : null, fails: Number(r.fails) || 0, device_id: r.device_id || null });
  }
  return rows.length;
}

function publicKey() { return ensureKeys().publicKey; }

/* ── Filter: the same rules as the desk's own (board.js shownHere/inQuiet) ── */
function hhmm(v, dflt) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : dflt; }
function cleanFilter(f) {
  if (!f || typeof f !== 'object') return { cats: null, quiet: false, from: '22:00', to: '07:00', tz_offset: -330, teams: [] };
  const cats = Array.isArray(f.cats) ? f.cats.filter(c => typeof c === 'string' && /^[A-Z_]{2,20}$/.test(c)).slice(0, 20) : null;
  const tz = Number(f.tz_offset);
  const teams = Array.isArray(f.teams) ? f.teams.filter(t => typeof t === 'string' && /^[a-z]{2,12}$/.test(t)).slice(0, 10) : [];
  return { cats: cats && cats.length ? cats : null, quiet: f.quiet === true, from: hhmm(f.from, '22:00'), to: hhmm(f.to, '07:00'),
    tz_offset: Number.isFinite(tz) && Math.abs(tz) <= 840 ? Math.round(tz) : -330, teams };
}
function inQuiet(filter, now) {
  if (!filter || !filter.quiet) return false;
  /* tz_offset is the browser's getTimezoneOffset(): minutes to ADD to local time to get UTC (IST = -330). */
  const local = new Date((now || new Date()).getTime() - filter.tz_offset * 60000);
  const m = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [a1, a2] = filter.from.split(':').map(Number), [b1, b2] = filter.to.split(':').map(Number);
  const s = a1 * 60 + a2, e = b1 * 60 + b2;
  return s <= e ? (m >= s && m < e) : (m >= s || m < e);
}
/** Would this device want this alert? RED always goes through; team calls only to devices that asked for that team. */
function wants(sub, { kind, team, category, priority }, now) {
  if (kind === 'team') return !!(sub.filter && sub.filter.teams && sub.filter.teams.indexOf(team) !== -1);
  if (priority === 'RED') return true;
  const f = sub.filter;
  if (f && f.cats && category && f.cats.indexOf(category) === -1) return false;
  if (inQuiet(f, now)) return false;
  return true;
}

function validSubscription(s) {
  if (!s || typeof s !== 'object') return 'subscription is required';
  let u;
  try { u = new URL(String(s.endpoint || '')); } catch (_) { return 'subscription.endpoint must be a URL'; }
  if (u.protocol !== 'https:') return 'subscription.endpoint must be https';
  if (!PUSH_HOSTS.some(re => re.test(u.hostname))) return 'subscription.endpoint is not a known browser push service';
  if (String(s.endpoint).length > 1000) return 'subscription.endpoint is too long';
  const k = s.keys || {};
  if (typeof k.p256dh !== 'string' || !/^[A-Za-z0-9_-]{40,200}={0,2}$/.test(k.p256dh)) return 'subscription.keys.p256dh is missing';
  if (typeof k.auth !== 'string' || !/^[A-Za-z0-9_-]{10,60}={0,2}$/.test(k.auth)) return 'subscription.keys.auth is missing';
  return null;
}

function view(sub) {
  return { id: idOf(sub.endpoint), label: sub.label, created_at: sub.created_at, last_ok_at: sub.last_ok_at,
    service: (() => { try { return new URL(sub.endpoint).hostname; } catch (_) { return null; } })(), filter: sub.filter };
}
function list(hospitalId) {
  return Array.from(subs.values()).filter(s => s.hospital_id === Number(hospitalId)).map(view);
}

async function persist(sub) {
  if (!pool) return;
  await pool.query(`INSERT INTO push_subscriptions (endpoint, hospital_id, username, p256dh, auth, label, filter, created_at, last_ok_at, fails, device_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE hospital_id = VALUES(hospital_id), username = VALUES(username), p256dh = VALUES(p256dh), auth = VALUES(auth),
      label = VALUES(label), filter = VALUES(filter), last_ok_at = VALUES(last_ok_at), fails = VALUES(fails), device_id = VALUES(device_id)`,
    [sub.endpoint, sub.hospital_id, sub.username, sub.keys.p256dh, sub.keys.auth, sub.label, JSON.stringify(sub.filter),
      new Date(sub.created_at), sub.last_ok_at ? new Date(sub.last_ok_at) : null, sub.fails, sub.device_id || null]);
}
async function drop(endpoint) {
  subs.delete(endpoint);
  if (pool) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
}

/** A PC the administrator removed gets no more alerts (deviceService). */
async function dropDevice(deviceId) {
  for (const s of Array.from(subs.values())) if (s.device_id && s.device_id === deviceId) await drop(s.endpoint);
}

/** Save (or move) a device's subscription for this hospital. */
async function subscribe(hospitalId, username, subscription, opts) {
  const problem = validSubscription(subscription);
  if (problem) return { ok: false, status: 400, reason: 'BAD_SUBSCRIPTION', message: problem };
  const hid = Number(hospitalId);
  const existing = subs.get(subscription.endpoint);
  if (!existing && list(hid).length >= MAX_PER_HOSPITAL) {
    return { ok: false, status: 409, reason: 'TOO_MANY_DEVICES', message: 'This hospital already has ' + MAX_PER_HOSPITAL + ' devices with alerts on. Remove one first.' };
  }
  const label = String((opts && opts.label) || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || null;
  const sub = { endpoint: subscription.endpoint, hospital_id: hid, username: username || null,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }, label,
    filter: cleanFilter(opts && opts.filter), created_at: existing ? existing.created_at : new Date().toISOString(),
    last_ok_at: existing ? existing.last_ok_at : null, fails: 0, device_id: (opts && opts.device_id) || null };
  subs.set(sub.endpoint, sub);
  await persist(sub);
  return { ok: true, device: view(sub) };
}

function ownSub(hospitalId, endpointOrId) {
  const hid = Number(hospitalId);
  const s = subs.get(endpointOrId) || Array.from(subs.values()).find(x => idOf(x.endpoint) === endpointOrId);
  return s && s.hospital_id === hid ? s : null;
}

async function setFilter(hospitalId, endpoint, filter, deviceId) {
  const s = ownSub(hospitalId, endpoint);
  if (!s) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'That device has no alerts on for this hospital' };
  s.filter = cleanFilter(filter);
  if (deviceId) s.device_id = deviceId;
  await persist(s);
  return { ok: true, device: view(s) };
}

async function unsubscribe(hospitalId, endpointOrId) {
  const s = ownSub(hospitalId, endpointOrId);
  if (!s) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'That device has no alerts on for this hospital' };
  await drop(s.endpoint);
  return { ok: true };
}

/* ── Sending ─────────────────────────────────────────────────────────────── */
async function sendOne(sub, message) {
  ensureKeys();
  const payload = JSON.stringify(message);
  try {
    await sender({ endpoint: sub.endpoint, keys: sub.keys }, payload, {
      TTL: message.ttl || 120, urgency: message.priority === 'RED' || message.kind === 'arriving' ? 'high' : 'normal',
      vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
    });
    sub.last_ok_at = new Date().toISOString(); sub.fails = 0;
    persist(sub).catch(() => {});
    return 'sent';
  } catch (e) {
    const code = e && e.statusCode;
    if (code === 404 || code === 410) { await drop(sub.endpoint).catch(() => {}); return 'gone'; }
    sub.fails = (sub.fails || 0) + 1;
    if (sub.fails >= FAILS_BEFORE_DROP) { await drop(sub.endpoint).catch(() => {}); return 'dropped'; }
    persist(sub).catch(() => {});
    return 'failed';
  }
}

/**
 * Alert every device of a hospital that wants this message.
 * message: { kind, title, body, case_code, category, priority, url }
 * Never throws; resolves to counts. Fire-and-forget from the broadcast path.
 */
async function notifyHospital(hospitalId, message) {
  const targets = Array.from(subs.values()).filter(s => s.hospital_id === Number(hospitalId) && wants(s, message) && devices.standing(hospitalId, s.device_id).ok);
  const out = { sent: 0, skipped: 0, gone: 0, failed: 0 };
  if (!targets.length) return out;
  const results = await Promise.all(targets.map(s => sendOne(s, Object.assign({ url: '/hospital/' }, message))));
  for (const r of results) { if (r === 'sent') out.sent++; else if (r === 'gone' || r === 'dropped') out.gone++; else out.failed++; }
  return out;
}

async function sendTest(hospitalId, endpointOrId) {
  const s = ownSub(hospitalId, endpointOrId);
  if (!s) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'That device has no alerts on for this hospital' };
  const r = await sendOne(s, { kind: 'test', title: 'GoldenHour test alert', body: 'Alerts are on for this device.', priority: 'GREEN', ttl: 60 });
  return r === 'sent' ? { ok: true } : { ok: false, status: 409, reason: 'PUSH_FAILED', message: r === 'gone' ? 'The browser has withdrawn this subscription; turn alerts on again.' : 'The push service did not accept the alert.' };
}

/* "Arriving in 2 minutes" is sent once per case. */
const arrivingSent = new Set();
function arrivingOnce(caseCode) { if (arrivingSent.has(caseCode)) return false; arrivingSent.add(caseCode); return true; }

function setSender(fn) { sender = fn; }
function reset() { subs.clear(); arrivingSent.clear(); pool = null; keys = null; subject = null; sender = (sub, p, o) => webpush.sendNotification(sub, p, o); }

module.exports = { publicKey, subscribe, unsubscribe, setFilter, list, notifyHospital, sendTest, arrivingOnce,
  dropDevice, attachPersistence, setSender, reset, wants, inQuiet, cleanFilter, validSubscription, PUSH_HOSTS };
