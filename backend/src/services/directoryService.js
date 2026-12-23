/* ============================================================================
   The GoldenHour hospital network — the hospitals ambulances are matched to.

   The source of truth is the `hospitals` table in MySQL (RDS in production).
   It is read once at boot into an in-memory index (hospitalIndex) and every
   change made through this module goes to the table first and the index
   second, so a radius query per broadcast never needs a database round trip
   and the index can never hold a hospital the table does not.

   It holds the whole national list (loadNational: 29,844 hospitals, from the
   catalogue CSV), or, with HOSPITAL_SCOPE=starter, the 100 hospitals in
   data/hospitals/network_hospitals.csv (seedNetwork). Both only ever insert
   hospitals that are missing, so an administrator's edits survive a restart.
   Under the memory store (demos, tests) the same lists come straight from
   the catalogue.

   Being in the directory does not make a hospital receive cases: only one
   with an active ER desk login does. The others can be phoned ahead, and are
   there to be given a login.

   A hospital with active = 0 stays in the table (its logins and history
   still point at it) but is never offered a case.
   ========================================================================== */
'use strict';

const { createIndex, haversine } = require('./hospitalIndex');
const catalogue = require('./catalogueService');

const index = createIndex();
let pool = null;
let source = null;          // 'mysql' | 'memory' | 'fixture'

const COLUMNS = ['id', 'source_id', 'name', 'state', 'district', 'pincode', 'address', 'phone', 'ownership',
  'care_type', 'medicine_system', 'specialties', 'beds', 'emergency_likely', 'lat', 'lng', 'coord_source', 'active'];

function fromRow(r) {
  const num = v => (v == null || v === '' ? null : Number(v));
  return {
    hospital_id: Number(r.id), source_id: r.source_id || null, name: r.name, state: r.state || '', district: r.district || '',
    pincode: r.pincode || null, address: r.address || null, contact: r.phone || null, ownership: r.ownership || null,
    care_type: r.care_type || null, system: r.medicine_system || null, specialties: r.specialties || null, beds: num(r.beds),
    emergency_likely: !!Number(r.emergency_likely), lat: num(r.lat), lng: num(r.lng),
    coord_source: r.coord_source || null, active: r.active === undefined ? true : !!Number(r.active),
  };
}

function toRow(h) {
  const cut = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
  return [Number(h.hospital_id), cut(h.source_id, 40), cut(h.name, 255), cut(h.state, 80), cut(h.district, 120),
    cut(h.pincode, 10), cut(h.address, 500), cut(h.contact, 120), cut(h.ownership, 60), cut(h.care_type, 80),
    cut(h.system, 120), cut(h.specialties, 255), h.beds == null ? null : Number(h.beds), h.emergency_likely ? 1 : 0,
    h.lat == null ? null : Number(h.lat), h.lng == null ? null : Number(h.lng), cut(h.coord_source, 10),
    h.active === false ? 0 : 1];
}

const INSERT_IGNORE = 'INSERT IGNORE INTO hospitals (' + COLUMNS.join(', ') + ') VALUES ?';

/* ── Loading ─────────────────────────────────────────────────────────────── */

/** MySQL is live: read the network from the hospitals table. */
async function attach(mysqlPool) {
  pool = mysqlPool;
  source = 'mysql';
  return reload();
}

async function reload() {
  if (!pool) return index.count();
  const [rows] = await pool.query('SELECT * FROM hospitals ORDER BY id');
  index.replace(rows.map(fromRow));
  return index.count();
}

/** Memory store: the starting network, or the whole national list, straight from the catalogue. */
function useMemory(opts) {
  pool = null;
  source = 'memory';
  const from = opts && opts.national ? catalogue.all() : catalogue.networkSeed();
  index.replace(from.map(h => Object.assign({}, h, { active: true })));
  if (opts && opts.national) catalogue.release();
  return index.count();
}

/* HOSPITAL_SCOPE: 'national' (default) — every hospital in the country's list;
   'starter' — only the 100 the network began with. */
function wantNational() { return String(process.env.HOSPITAL_SCOPE || 'national').toLowerCase() !== 'starter'; }

/** Does the directory hold the national list (rather than a starting few)? */
function isNational() { return index.count() > 20000; }

/**
 * Puts every hospital of the national list into the hospitals table. Only the
 * missing ones are inserted — rows that exist are left as they are, except for
 * the known wrong state or district names (catalogue.PLACE_FIXES).
 * @returns {Promise<{inserted:number, already:number, renamed:number}>}
 */
async function loadNational(mysqlPool) {
  let renamed = 0;
  for (const [st, di, toState, toDistrict] of catalogue.PLACE_FIXES) {
    const [r] = await mysqlPool.query('UPDATE hospitals SET state=?, district=? WHERE state=? AND district=?', [toState, toDistrict, st, di]);
    renamed += Number(r.affectedRows) || 0;
  }
  const [rows] = await mysqlPool.query('SELECT id FROM hospitals');
  const have = new Set(rows.map(r => Number(r.id)));
  const fresh = catalogue.all().filter(h => !have.has(h.hospital_id));
  let inserted = 0;
  for (let i = 0; i < fresh.length; i += 1000) {
    const [r] = await mysqlPool.query(INSERT_IGNORE, [fresh.slice(i, i + 1000).map(toRow)]);
    inserted += Number(r.affectedRows) || 0;
  }
  catalogue.release();
  return { inserted, already: have.size, renamed };
}

/**
 * Inserts the starting network into the hospitals table. Idempotent: rows that
 * exist are left exactly as they are (INSERT IGNORE), so re-running it — or an
 * administrator having switched a hospital off — changes nothing.
 * @returns {Promise<{inserted:number, already:number, missing:number[]}>}
 */
async function seedNetwork(mysqlPool, file) {
  const ids = catalogue.networkIds(file);
  const records = ids.map(id => catalogue.get(id));
  const missing = ids.filter((id, i) => !records[i]);
  const present = records.filter(Boolean);
  if (!present.length) return { inserted: 0, already: 0, missing };
  const [res] = await mysqlPool.query(INSERT_IGNORE, [present.map(toRow)]);
  const inserted = Number(res.affectedRows) || 0;
  return { inserted, already: present.length - inserted, missing };
}

/* ── Changes (admin console) ─────────────────────────────────────────────── */

/** Adds catalogue hospitals to the network. Hospitals already in it are left alone. */
async function importFromCatalogue(ids) {
  const want = Array.from(new Set((ids || []).map(Number).filter(Number.isInteger)));
  const added = [], already = [], missing = [];
  const fresh = [];
  for (const id of want) {
    if (index.get(id)) { already.push(id); continue; }
    const h = catalogue.get(id);
    if (!h) { missing.push(id); continue; }
    fresh.push(Object.assign({}, h, { active: true }));
  }
  if (fresh.length) {
    if (pool) { await pool.query(INSERT_IGNORE, [fresh.map(toRow)]); await reload(); }
    else fresh.forEach(h => index.put(h));
    fresh.forEach(h => added.push(h.hospital_id));
  }
  return { added, already, missing };
}

async function setActive(id, active) {
  const h = index.get(id);
  if (!h) return null;
  await setActiveMany([h.hospital_id], active);
  return index.get(id);
}

/** Switch many hospitals on or off. Returns the ids that changed. */
async function setActiveMany(ids, active) {
  const changing = ids.map(id => index.get(id)).filter(h => h && isActive(h) !== !!active);
  for (let i = 0; pool && i < changing.length; i += 1000) {
    await pool.query('UPDATE hospitals SET active=? WHERE id IN (?)', [active ? 1 : 0, changing.slice(i, i + 1000).map(h => h.hospital_id)]);
  }
  changing.forEach(h => index.put(Object.assign({}, h, { active: !!active })));
  return changing.map(h => h.hospital_id);
}

/* What an administrator may set on a hospital. Returns { value } or { error }. */
const OWNERSHIP = ['Government', 'Private', 'Trust'];
const FIELDS = {
  name: v => text(v, 255, 2) || { error: 'Enter the hospital’s name.' },
  state: v => index.states().some(s => s.name === v) || STATES_WITHOUT_ROWS.includes(v) ? { value: v } : { error: 'Pick a state from the list.' },
  district: v => text(v, 120, 2) || { error: 'Enter the district.' },
  pincode: v => optional(v) || (/^[1-9]\d{5}$/.test(String(v).trim()) ? { value: String(v).trim() } : { error: 'A PIN code has 6 digits.' }),
  address: v => optional(v) || text(v, 500, 1),
  contact: v => optional(v) || (/^[\d+()\-\s,/]{5,120}$/.test(String(v).trim()) ? { value: String(v).trim() } : { error: 'Enter a phone number, or several separated by commas.' }),
  ownership: v => optional(v) || (OWNERSHIP.includes(v) ? { value: v } : { error: 'Ownership is Government, Private or Trust.' }),
  emergency_likely: v => (typeof v === 'boolean' ? { value: v } : { error: 'Say whether it takes emergencies.' }),
};
/* The national file has no hospital in these; one can still be added. */
const STATES_WITHOUT_ROWS = ['Delhi', 'Ladakh'];
function optional(v) { return v == null || String(v).trim() === '' ? { value: null } : null; }
function text(v, max, min) { const t = String(v == null ? '' : v).trim(); return t.length >= min && t.length <= max ? { value: t } : null; }
const DB_NAME = { contact: 'phone' };

function readFields(body, required) {
  const out = {};
  for (const key of Object.keys(FIELDS)) {
    if (body[key] === undefined && !required.includes(key)) continue;
    const r = FIELDS[key](body[key]) || { error: 'That ' + key + ' is too long.' };
    if (r.error) return { error: r.error, field: key };
    out[key] = r.value;
  }
  if (body.lat !== undefined || body.lng !== undefined) {
    const lat = body.lat === null || body.lat === '' ? NaN : Number(body.lat), lng = body.lng === null || body.lng === '' ? NaN : Number(body.lng);
    if (!(lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98)) return { error: 'Put the pin on the hospital, inside India.', field: 'location' };
    /* A person placed it: this is where the hospital is. */
    Object.assign(out, { lat, lng, coord_source: 'confirmed' });
  }
  return { fields: out };
}

/** Edit a hospital. Setting lat and lng marks its location as confirmed. */
async function updateHospital(id, body) {
  const h = index.get(id);
  if (!h) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'That hospital is not in the GoldenHour directory.' };
  const r = readFields(body || {}, []);
  if (r.error) return { ok: false, status: 400, reason: 'BAD_' + r.field.toUpperCase(), message: r.error };
  const changed = Object.keys(r.fields).filter(k => r.fields[k] !== h[k]);
  if (!changed.length) return { ok: true, hospital: h, changed };
  if (pool) {
    await pool.query('UPDATE hospitals SET ' + changed.map(k => '`' + (DB_NAME[k] || k) + '`=?').join(', ') + ' WHERE id=?',
      changed.map(k => (typeof r.fields[k] === 'boolean' ? Number(r.fields[k]) : r.fields[k])).concat([h.hospital_id]));
  }
  index.put(Object.assign({}, h, r.fields));
  return { ok: true, hospital: index.get(h.hospital_id), changed };
}

/** Add a hospital the national list does not have. Its ids start well above the list's. */
const FIRST_ADDED_ID = 200001;
async function createHospital(body) {
  const b = body || {};
  const r = readFields(Object.assign({ emergency_likely: true }, b), ['name', 'state', 'district']);
  if (r.error) return { ok: false, status: 400, reason: 'BAD_' + r.field.toUpperCase(), message: r.error };
  if (r.fields.lat == null) return { ok: false, status: 400, reason: 'BAD_LOCATION', message: 'Put the pin on the hospital, inside India.' };
  const same = index.all().find(h => h.state === r.fields.state && h.district === r.fields.district && h.name.toLowerCase() === r.fields.name.toLowerCase());
  if (same && !b.allow_duplicate) return { ok: false, status: 409, reason: 'ALREADY_LISTED', message: same.name + ' is already listed in ' + same.district + ' (ID ' + same.hospital_id + ').' };
  const blank = { pincode: null, address: null, contact: null, ownership: null, care_type: 'Hospital', system: null, specialties: null, beds: null };
  for (let tries = 0; ; tries++) {
    const last = index.all().length ? index.all()[index.all().length - 1].hospital_id : 0;
    const id = Math.max(last + 1, FIRST_ADDED_ID) + tries;
    const h = Object.assign({ hospital_id: id, source_id: 'ADMIN-' + id }, blank, r.fields, { active: true });
    if (pool) {
      /* Another server may have taken the id since this one last read the table. */
      const [res] = await pool.query(INSERT_IGNORE, [[toRow(h)]]);
      if (!Number(res.affectedRows)) { if (tries < 20) continue; throw new Error('could not find a free hospital id'); }
    }
    index.put(h);
    return { ok: true, hospital: h };
  }
}

/* ── Queries ─────────────────────────────────────────────────────────────── */

const isActive = h => h.active !== false;

/** Any network hospital, active or not (logins and old cases still point at it). */
function get(id) { return index.get(id); }
/** A hospital that may be offered cases: null when it is switched off. */
function getActive(id) { const h = index.get(id); return h && isActive(h) ? h : null; }

/** Active network hospitals within radiusKm, nearest first. */
function nearby(lat, lng, radiusKm, options) {
  const opts = Object.assign({}, options);
  const extra = opts.filter;
  opts.filter = h => isActive(h) && (!extra || extra(h));
  return index.nearby(lat, lng, radiusKm, opts);
}

function search(query, options) {
  const opts = Object.assign({ maxLimit: 500 }, options);
  if (!opts.includeInactive) {
    const extra = opts.filter;
    opts.filter = h => isActive(h) && (!extra || extra(h));
  }
  return index.search(query, opts);
}

function states() { return index.states(); }

/** Is this really where the hospital is (not a PIN-code, district or shared point)? */
function locationOk(h) { return index.locationOk(h); }

/**
 * Like nearby(), but a hospital whose location is only an estimate never comes
 * before one whose location is known: the centre of a PIN code or district can
 * be many kilometres from the hospital, and would look "nearest" by accident.
 */
function nearbyReliable(lat, lng, radiusKm, options) {
  const opts = Object.assign({}, options), limit = opts.limit;
  delete opts.limit;
  const hits = nearby(lat, lng, radiusKm, opts);
  const out = hits.filter(locationOk).concat(hits.filter(h => !locationOk(h)));
  return limit ? out.slice(0, limit) : out;
}

/* One hospital against the admin's filters. logins: hospital_id -> login state. */
const FILTERS = {
  state: (h, v) => h.state === v,
  district: (h, v) => h.district === v,
  q: (h, v) => index.matches(h, v),
  emergency: (h, v) => h.emergency_likely === (v === '1'),
  ownership: (h, v) => (v === 'unknown' ? !h.ownership : String(h.ownership || '').toLowerCase().startsWith(v.toLowerCase())),
  status: (h, v) => isActive(h) === (v === 'on'),
  location: (h, v) => (v === 'ok') === locationOk(h),
  phone: (h, v) => !!h.contact === (v === '1'),
  login: (h, v, logins) => (v === 'any' ? logins.has(h.hospital_id) : v === 'none' ? !logins.has(h.hospital_id) : logins.get(h.hospital_id) === v.toUpperCase()),
};

/** Every hospital matching the filters: with a login first, then by name. */
function filter(query, logins) {
  const use = Object.keys(FILTERS).filter(k => query[k] != null && String(query[k]).trim() !== '').map(k => [FILTERS[k], String(query[k])]);
  const has = logins || new Map();
  return index.all().filter(h => use.every(([test, v]) => test(h, v, has)))
    .sort((a, b) => (has.has(b.hospital_id) - has.has(a.hospital_id)) || a.name.localeCompare(b.name) || a.hospital_id - b.hospital_id);
}

/** State → district, with what an administrator needs to see at each level. */
function tree(logins) {
  const blank = name => ({ name, total: 0, emergency: 0, logins: 0, to_verify: 0, off: 0 });
  const states = new Map();
  for (const h of index.all()) {
    if (!states.has(h.state)) states.set(h.state, Object.assign(blank(h.state), { districts: new Map() }));
    const s = states.get(h.state);
    if (!s.districts.has(h.district)) s.districts.set(h.district, blank(h.district));
    for (const x of [s, s.districts.get(h.district)]) {
      x.total++;
      if (h.emergency_likely) x.emergency++;
      if (logins && logins.has(h.hospital_id)) x.logins++;
      if (!locationOk(h)) x.to_verify++;
      if (!isActive(h)) x.off++;
    }
  }
  const byName = (a, b) => String(a.name).localeCompare(String(b.name));
  return Array.from(states.values()).map(s => Object.assign(s, { districts: Array.from(s.districts.values()).sort(byName) })).sort(byName);
}

function summary() {
  return Object.assign(index.summary(), { active: index.all().filter(isActive).length, national: isNational(), source });
}
function sourceName() { return source; }

function count() { return index.count(); }
function list() { return index.all().slice(); }

/** Test hook: a small fixture instead of the network. */
function loadRecords(records) {
  pool = null;
  source = 'fixture';
  index.replace(records.map(raw => Object.assign({ coord_source: 'listed', emergency_likely: true, state: '', district: '', active: true }, raw)));
}

module.exports = {
  attach, reload, useMemory, seedNetwork, loadNational, wantNational, isNational, importFromCatalogue,
  setActive, setActiveMany, updateHospital, createHospital, STATES_WITHOUT_ROWS,
  get, getActive, nearby, nearbyReliable, locationOk, search, filter, tree, states, summary, sourceName, count, list, loadRecords,
  haversine, parseCsv: catalogue.parseCsv, fromRow, toRow, COLUMNS,
};
