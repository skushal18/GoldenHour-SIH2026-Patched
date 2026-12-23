'use strict';
/* ============================================================================
   Green corridor — ask traffic police to clear the road for an ambulance.

   The crew (or the receiving ER) asks for a corridor on an accepted case.
   GoldenHour makes a private live-tracking link for that ambulance: a map
   with where it is now, its road route and the hospital it is heading to,
   the ETA — and nothing about the patient. The app then opens a ready text
   message to the traffic-control contacts the administrator set up for the
   area (the crew presses Send: no SMS gateway, nothing sent behind their
   back). The link stops showing the ambulance once it has arrived, and
   expires after 6 hours.

   Contacts live in MySQL `corridor_contacts`; the case keeps only the
   SHA-256 of each link token (up to three, so links already sent keep
   working when the crew asks again).
   ========================================================================== */
const crypto = require('crypto');
const { getStore } = require('../store');
const { haversine } = require('./hospitalIndex');
const { currentPriority } = require('./triage');

const LINK_HOURS = 6;
const AFTER_ARRIVAL_MIN = 15;
const MAX_CONTACTS = 200;
const MAX_TOKENS = 3;

let pool = null;
let contacts = [];
let nextId = 1;

const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const text = (v, max) => { if (v == null) return null; const s = String(v).replace(/[\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  try {
    const [rows] = await pool.query('SELECT id, name, phone, area, lat, lng, radius_km, created_at FROM corridor_contacts ORDER BY id');
    contacts = rows.map(r => ({ id: Number(r.id), name: r.name, phone: r.phone, area: r.area, lat: r.lat == null ? null : Number(r.lat), lng: r.lng == null ? null : Number(r.lng),
      radius_km: r.radius_km == null ? null : Number(r.radius_km), created_at: new Date(r.created_at).toISOString() }));
    nextId = contacts.reduce((m, c) => Math.max(m, c.id + 1), 1);
    return contacts.length;
  } catch (err) { console.warn('⚠️  corridor contacts load failed (non-fatal):', err.message); return 0; }
}

function listContacts() { return contacts.slice(); }
async function addContact(body) {
  const b = body || {};
  const name = text(b.name, 80), phone = text(b.phone, 20), area = text(b.area, 80);
  if (!name || name.length < 2) return { ok: false, status: 400, reason: 'BAD_NAME', message: 'Name the contact, e.g. "Bengaluru Traffic Control Room".' };
  if (!phone || !/^[+0-9 ()-]{5,20}$/.test(phone)) return { ok: false, status: 400, reason: 'BAD_PHONE', message: 'Enter a phone number that can receive text messages.' };
  const lat = num(b.lat), lng = num(b.lng), radius = num(b.radius_km);
  if ((lat == null) !== (lng == null) || (lat != null && (lat < -90 || lat > 90 || lng < -180 || lng > 180))) return { ok: false, status: 400, reason: 'BAD_LOCATION', message: 'Give both latitude and longitude, or neither (covers everywhere).' };
  if (radius != null && (radius < 1 || radius > 500)) return { ok: false, status: 400, reason: 'BAD_RADIUS', message: 'The area is between 1 and 500 km.' };
  if (contacts.length >= MAX_CONTACTS) return { ok: false, status: 409, reason: 'TOO_MANY', message: 'At most ' + MAX_CONTACTS + ' contacts.' };
  const c = { id: null, name, phone, area, lat, lng, radius_km: lat == null ? null : (radius || 25), created_at: new Date().toISOString() };
  if (pool) {
    const [r] = await pool.query('INSERT INTO corridor_contacts (name, phone, area, lat, lng, radius_km, created_at) VALUES (?,?,?,?,?,?,?)',
      [c.name, c.phone, c.area, c.lat, c.lng, c.radius_km, new Date(c.created_at)]);
    c.id = Number(r.insertId);
  } else c.id = nextId++;
  contacts.push(c);
  return { ok: true, contact: c };
}
async function removeContact(id) {
  const i = contacts.findIndex(c => c.id === Number(id));
  if (i === -1) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such contact.' };
  if (pool) await pool.query('DELETE FROM corridor_contacts WHERE id = ?', [Number(id)]);
  contacts.splice(i, 1);
  return { ok: true };
}
/** Contacts covering a point: those with no area cover everywhere. */
function contactsNear(point) {
  return contacts.filter(c => c.lat == null || !point || point.lat == null || haversine(point.lat, point.lng, c.lat, c.lng) <= (c.radius_km || 25))
    .map(c => ({ id: c.id, name: c.name, phone: c.phone, area: c.area }));
}

/**
 * A corridor link for an accepted case. `deps` supplies where the ambulance
 * is and where it is going (from broadcastService / trackingService), so this
 * module stays free of them.
 */
async function request(caseCode, by, deps) {
  const token = crypto.randomBytes(18).toString('base64url');
  let refused = null, after = null;
  const res = await getStore().updateSnapshot(caseCode, rec => {
    if (rec.status !== 'ACCEPTED') { refused = 'NOT_ACCEPTED'; return { error: refused }; }
    if (by && by.hospital_id != null && Number(rec.accepted_hospital_id) !== Number(by.hospital_id)) { refused = 'NOT_YOURS'; return { error: refused }; }
    const c = rec.corridor || {};
    const tokens = (Array.isArray(c.tokens) ? c.tokens : []).concat([{ hash: hash(token), at: new Date().toISOString() }]).slice(-MAX_TOKENS);
    rec.corridor = { requested_at: c.requested_at || new Date().toISOString(), last_requested_at: new Date().toISOString(),
      by: (by && by.kind) || 'crew', requests: (c.requests || 0) + 1, tokens };
    after = rec;
  });
  if (!res.ok) {
    const reason = refused || res.reason;
    return { ok: false, status: reason === 'NOT_FOUND' ? 404 : 409, reason,
      message: reason === 'NOT_ACCEPTED' ? 'A green corridor is for an ambulance on its way to a hospital that has accepted.' : reason === 'NOT_YOURS' ? 'Only the hospital that accepted the case can do that.' : 'No such case.' };
  }
  const at = deps && deps.position ? deps.position(after) : null;
  const dest = deps && deps.destination ? deps.destination(after) : null;
  const unit = after.ambulance ? after.ambulance.registration + (after.ambulance.unit_name ? ' (' + after.ambulance.unit_name + ')' : '') : (after.ambulance_id || 'An ambulance');
  const eta = deps && deps.eta ? deps.eta(after) : null;
  const near = contactsNear(at || after.origin);
  return { ok: true, token, path: '/corridor/?t=' + token, contacts: near, record: after,
    message: 'GREEN CORRIDOR please: ambulance ' + unit + ' with a ' + currentPriority(after) + ' patient heading to ' + (dest ? dest.name : 'hospital') +
      (eta != null ? ', about ' + eta + ' min away' : '') + '. Live location: ' };
}

/** What the public link shows — never the patient. */
async function view(token, deps) {
  if (!token || String(token).length < 16 || String(token).length > 64) return null;
  const h = hash(token);
  const all = await getStore().listAll(1500);
  const rec = all.find(r => r.corridor && Array.isArray(r.corridor.tokens) && r.corridor.tokens.some(t => t.hash === h));
  if (!rec) return null;
  const issued = rec.corridor.tokens.find(t => t.hash === h);
  if (Date.now() - Date.parse(issued.at) > LINK_HOURS * 3600000) return null;
  const arrived = rec.status === 'ARRIVED';
  if (arrived && rec.arrived_at && Date.now() - Date.parse(rec.arrived_at) > AFTER_ARRIVAL_MIN * 60000) return null;
  const active = rec.status === 'ACCEPTED';
  const out = {
    status: active ? 'EN_ROUTE' : arrived ? 'ARRIVED' : 'ENDED',
    priority: currentPriority(rec),
    ambulance: rec.ambulance ? { registration: rec.ambulance.registration, unit_name: rec.ambulance.unit_name || null, vehicle_type: rec.ambulance.vehicle_type || null } : { registration: rec.ambulance_id || null },
    requested_at: rec.corridor.requested_at,
    destination: deps && deps.destination ? deps.destination(rec) : null,
  };
  if (active && deps) {
    out.position = deps.position ? deps.position(rec) : null;
    out.track = deps.track ? deps.track(rec) : [];
    out.eta_minutes = deps.eta ? deps.eta(rec) : null;
    out.distance_km = deps.distance ? deps.distance(rec) : null;
    out.route = deps.route ? await deps.route(rec, out.position, out.destination) : null;
  }
  return out;
}

function publicCorridor(rec) {
  const c = rec && rec.corridor;
  return c ? { requested_at: c.requested_at, last_requested_at: c.last_requested_at, by: c.by, requests: c.requests } : null;
}
/* Where the ambulance is and where it is going, from the live case
   (required lazily: broadcastService requires modules that require this). */
function defaultDeps() {
  const tracking = require('./trackingService');
  const routing = require('./routingService');
  const { hospitalEnd } = require('./broadcastService');
  return {
    position: r => {
      const lp = tracking.snapshot(r.case_code).last_position;
      if (lp) return { lat: lp.lat, lng: lp.lng, at: lp.at, accuracy_m: lp.accuracy_m == null ? null : lp.accuracy_m, source: 'gps' };
      return r.origin && r.origin.lat != null ? { lat: r.origin.lat, lng: r.origin.lng, at: r.created_at, source: 'sent-from' } : null;
    },
    destination: r => {
      const winner = (r.targets || []).find(t => Number(t.hospital_id) === Number(r.accepted_hospital_id)) || {};
      const end = hospitalEnd(r);
      return end ? { name: winner.name || 'Hospital', lat: end.lat, lng: end.lng } : null;
    },
    track: r => (tracking.snapshot(r.case_code).track || []).slice(-80).map(p => [p.lat, p.lng]),
    eta: r => { const s = tracking.snapshot(r.case_code); const e = s.live_eta_minutes != null ? s.live_eta_minutes : s.est_eta_minutes != null ? s.est_eta_minutes : r.eta_minutes; return e == null ? null : Math.round(e); },
    distance: r => { const s = tracking.snapshot(r.case_code); return s.distance_km == null ? null : Math.round(s.distance_km * 10) / 10; },
    route: async (r, from, to) => {
      if (!from || !to) return null;
      try { const rt = await routing.routeFor(r.case_code, from, to); return rt ? { geometry: rt.geometry, duration_s: rt.duration_s, distance_m: rt.distance_m } : null; }
      catch (_) { return null; }
    },
  };
}
function reset() { contacts = []; nextId = 1; pool = null; }

module.exports = { attachPersistence, listContacts, addContact, removeContact, contactsNear, request, view, publicCorridor, defaultDeps, reset, LINK_HOURS };
