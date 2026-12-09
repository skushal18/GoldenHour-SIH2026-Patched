/* ============================================================================
   What a hospital can do, and who it calls.

   * Capability tags — set by an administrator. They decide which hospitals a
     screened case is offered to: a likely large-vessel stroke goes to the
     hospitals that can take a clot out, a STEMI to those with a cath lab,
     major trauma to trauma centres (screenService says which tag a case
     needs; broadcastService does the matching).
   * Teams — set by the ER desk: who is paged for "Activate stroke team" and
     the rest (name, role, phone). GoldenHour shows the list with one-tap
     call buttons and tells the hospital's other screens; it does not send
     SMS or pager messages itself.

   Kept in memory, written through to MySQL table hospital_profile.
   ========================================================================== */
'use strict';

const CAPABILITIES = {
  stroke_thrombolysis: 'Stroke-ready: clot-busting drugs (CT 24×7)',
  thrombectomy: 'Thrombectomy: comprehensive stroke centre',
  cath_lab: 'Cardiac cath lab 24×7 (primary PCI)',
  trauma_centre: 'Trauma centre (surgeons on site 24×7)',
  neurosurgery: 'Neurosurgery',
  burns: 'Burns unit',
  paediatric: 'Paediatric emergency / PICU',
  obstetric: 'Obstetric emergency / maternity theatre',
};
const TEAMS = {
  stroke: 'Stroke team', stemi: 'STEMI / cath lab team', trauma: 'Trauma team',
  paeds: 'Paediatric team', obstetric: 'Obstetric team', resus: 'Resuscitation team',
};
const MAX_CONTACTS = 8;

const profiles = new Map();   // hospital_id → { capabilities: [], teams: {}, updated_at, updated_by }
let pool = null;

function empty() { return { capabilities: [], teams: {}, updated_at: null, updated_by: null }; }
function get(hospitalId) { return profiles.get(Number(hospitalId)) || empty(); }
function capabilitiesOf(hospitalId) { return get(hospitalId).capabilities.slice(); }
function has(hospitalId, tag) { return get(hospitalId).capabilities.indexOf(tag) !== -1; }
function all() { return Array.from(profiles.entries()).map(([id, p]) => Object.assign({ hospital_id: id }, p)); }

async function save(id, p) {
  profiles.set(id, p);
  if (pool) {
    await pool.query('INSERT INTO hospital_profile (hospital_id, profile, updated_by, updated_at) VALUES (?,?,?,?) ' +
      'ON DUPLICATE KEY UPDATE profile=VALUES(profile), updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)',
      [id, JSON.stringify({ capabilities: p.capabilities, teams: p.teams }), p.updated_by, new Date(p.updated_at)]);
  }
  return p;
}

async function setCapabilities(hospitalId, tags, by) {
  if (!Array.isArray(tags)) return { ok: false, status: 400, reason: 'BAD_TAGS', message: 'Send a list of capabilities.' };
  const bad = tags.filter(t => !CAPABILITIES[t]);
  if (bad.length) return { ok: false, status: 400, reason: 'BAD_TAGS', message: 'Unknown capability: ' + bad.join(', ') };
  const id = Number(hospitalId);
  const p = Object.assign(empty(), get(id), { capabilities: Array.from(new Set(tags)), updated_at: new Date().toISOString(), updated_by: by || null });
  await save(id, p);
  return { ok: true, profile: p };
}

/* v10: a contact's shift. No shift = always on call. days: 0 = Sunday … 6;
   from/to are local times; a shift may run past midnight (20:00–08:00). */
function hhmm(v) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : null; }
function cleanShift(s) {
  if (!s || typeof s !== 'object') return null;
  const days = Array.isArray(s.days) ? Array.from(new Set(s.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))).sort() : [];
  const from = hhmm(s.from), to = hhmm(s.to);
  if (!days.length || !from || !to || from === to) return null;
  return { days, from, to };
}
function cleanContact(c) {
  if (!c || typeof c !== 'object') return null;
  const name = String(c.name || '').trim().slice(0, 60);
  const role = String(c.role || '').trim().slice(0, 40);
  const phone = String(c.phone || '').replace(/[^\d+\- ]/g, '').trim().slice(0, 20);
  if (!name && !phone) return null;
  const shift = cleanShift(c.shift);
  return shift ? { name, role, phone, shift } : { name, role, phone };
}

/**
 * Is this contact on duty at `now`? India time by default (tzOffset = the
 * browser's getTimezoneOffset(), IST = -330). A shift past midnight belongs
 * to the day it starts on.
 */
function onDuty(contact, now, tzOffset) {
  if (!contact || !contact.shift) return true;
  const off = Number.isFinite(tzOffset) ? tzOffset : -330;
  const local = new Date((now || new Date()).getTime() - off * 60000);
  const day = local.getUTCDay(), m = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [a1, a2] = contact.shift.from.split(':').map(Number), [b1, b2] = contact.shift.to.split(':').map(Number);
  const s = a1 * 60 + a2, e = b1 * 60 + b2;
  if (s < e) return contact.shift.days.indexOf(day) !== -1 && m >= s && m < e;
  /* overnight: today's shift after its start, or yesterday's before its end */
  return (contact.shift.days.indexOf(day) !== -1 && m >= s) || (contact.shift.days.indexOf((day + 6) % 7) !== -1 && m < e);
}
async function setTeams(hospitalId, teams, by) {
  if (!teams || typeof teams !== 'object' || Array.isArray(teams)) return { ok: false, status: 400, reason: 'BAD_TEAMS', message: 'Send the teams as an object.' };
  const out = {};
  for (const key of Object.keys(teams)) {
    if (!TEAMS[key]) return { ok: false, status: 400, reason: 'BAD_TEAMS', message: 'Unknown team: ' + key };
    const list = Array.isArray(teams[key]) ? teams[key] : [];
    out[key] = list.map(cleanContact).filter(Boolean).slice(0, MAX_CONTACTS);
  }
  const id = Number(hospitalId);
  const p = Object.assign(empty(), get(id), { teams: out, updated_at: new Date().toISOString(), updated_by: by || null });
  await save(id, p);
  return { ok: true, profile: p };
}

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  const [rows] = await pool.query('SELECT hospital_id, profile, updated_by, updated_at FROM hospital_profile');
  for (const r of rows) {
    let pr = r.profile;
    if (typeof pr === 'string') { try { pr = JSON.parse(pr); } catch (_) { pr = {}; } }
    profiles.set(Number(r.hospital_id), { capabilities: Array.isArray(pr && pr.capabilities) ? pr.capabilities : [], teams: (pr && pr.teams) || {},
      updated_by: r.updated_by || null, updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : null });
  }
  return rows.length;
}
function reset() { profiles.clear(); pool = null; }

module.exports = { CAPABILITIES, TEAMS, get, all, capabilitiesOf, has, setCapabilities, setTeams, attachPersistence, reset, onDuty, cleanContact };
