'use strict';
/* ============================================================================
   Mass-casualty incidents (MCI).

   The administrator (the district control room) declares an incident: what
   happened, where, how far it reaches and how many patients to expect.
   From then on:
     - every ER desk within reach sees a banner, and its phones get an alert;
     - ambulance crews near the scene can tag each patient to the incident,
       with a field-triage colour (immediate / delayed / minor);
     - the incident board counts patients by colour and by hospital, and
       suggests where the next immediate patient should go, so one hospital
       is not flooded while another nearby has free resus bays.
   Closing the incident stops the banners; the board stays for the report.

   MySQL table `incidents` (one JSON document per incident); memory mode
   keeps them for the run.
   ========================================================================== */
const { haversine } = require('./hospitalIndex');
const { currentPriority } = require('./triage');

const KINDS = {
  road: 'Road traffic collision', fire: 'Fire', collapse: 'Building collapse', crowd: 'Crowd crush / stampede',
  chemical: 'Chemical / gas leak', flood: 'Flood', explosion: 'Explosion', other: 'Other',
};
const TRIAGE = { IMMEDIATE: 'RED', DELAYED: 'AMBER', MINOR: 'GREEN' };
const MAX_OPEN = 5;
const NEAR_EXTRA_KM = 5;        // crews just outside the declared radius still see it
const DESK_REACH_KM = 30;       // desks this far from the scene see the banner

let pool = null;
const incidents = new Map();    // incident_id → incident
let seq = 0;

const nowIso = () => new Date().toISOString();
const text = (v, max) => { if (v == null) return null; const s = String(v).replace(/[\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const num = v => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  try {
    const [rows] = await pool.query('SELECT data FROM incidents WHERE declared_at >= ? ORDER BY declared_at ASC',
      [new Date(Date.now() - 180 * 86400000)]);
    for (const r of rows) {
      const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      if (d && d.incident_id) { incidents.set(d.incident_id, d); seq = Math.max(seq, Number(String(d.incident_id).split('-').pop()) || 0); }
    }
    return rows.length;
  } catch (err) { console.warn('⚠️  incidents load failed (non-fatal):', err.message); return 0; }
}
async function save(inc) {
  incidents.set(inc.incident_id, inc);
  if (pool) {
    await pool.query('INSERT INTO incidents (incident_id, status, declared_at, data) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE status = VALUES(status), data = VALUES(data)',
      [inc.incident_id, inc.status, new Date(inc.declared_at), JSON.stringify(inc)]);
  }
}

function fail(reason, message, status) { return { ok: false, status: status || 400, reason, message }; }

function clean(body) {
  const b = body || {};
  const name = text(b.name, 80);
  if (!name || name.length < 3) return fail('BAD_NAME', 'Give the incident a short name, e.g. "Hosur Road bus crash".');
  const kind = KINDS[b.kind] ? b.kind : 'other';
  const lat = num(b.lat), lng = num(b.lng);
  if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) return fail('BAD_LOCATION', 'Pick where it happened on the map.');
  const radius = num(b.radius_km) == null ? 5 : num(b.radius_km);
  if (radius < 0.2 || radius > 50) return fail('BAD_RADIUS', 'The area is between 0.2 and 50 km.');
  const expected = num(b.expected_patients);
  if (expected != null && (expected < 1 || expected > 1000)) return fail('BAD_EXPECTED', 'Expected patients is between 1 and 1000.');
  return { ok: true, value: { name, kind, kind_label: KINDS[kind], lat, lng, radius_km: Math.round(radius * 10) / 10,
    expected_patients: expected == null ? null : Math.round(expected), notes: text(b.notes, 300) } };
}

function publicView(inc) {
  if (!inc) return null;
  return { incident_id: inc.incident_id, name: inc.name, kind: inc.kind, kind_label: inc.kind_label, lat: inc.lat, lng: inc.lng,
    radius_km: inc.radius_km, expected_patients: inc.expected_patients, notes: inc.notes, status: inc.status,
    declared_at: inc.declared_at, declared_by: inc.declared_by, closed_at: inc.closed_at || null, updated_at: inc.updated_at };
}

function emit(io, inc, event) {
  if (io) io.emit('incident:update', { event, incident: publicView(inc) });
}

async function declare(body, actor, io, deps) {
  const c = clean(body);
  if (!c.ok) return c;
  const open = Array.from(incidents.values()).filter(i => i.status === 'OPEN');
  if (open.length >= MAX_OPEN) return fail('TOO_MANY', 'Close an incident first: at most ' + MAX_OPEN + ' can be open at once.', 409);
  seq += 1;
  const y = new Date().getFullYear();
  const inc = Object.assign({ incident_id: 'MCI-' + y + '-' + String(seq).padStart(3, '0'), status: 'OPEN',
    declared_at: nowIso(), updated_at: nowIso(), declared_by: (actor && (actor.username || actor.user_id)) || 'admin' }, c.value);
  await save(inc);
  emit(io, inc, 'declared');
  /* Phones at the hospitals within reach, whatever their filters say. */
  if (deps && deps.hospitalsNear && deps.notify) {
    for (const h of deps.hospitalsNear(inc.lat, inc.lng, DESK_REACH_KM)) {
      deps.notify(h.hospital_id, { kind: 'incident', priority: 'RED', title: 'Mass-casualty incident: ' + inc.name,
        body: inc.kind_label + ' · ' + h.distance_km + ' km from you' + (inc.expected_patients ? ' · about ' + inc.expected_patients + ' patients expected' : '') + '. Open GoldenHour.' });
    }
  }
  return { ok: true, incident: publicView(inc) };
}

async function update(id, body, io) {
  const inc = incidents.get(id);
  if (!inc) return fail('NOT_FOUND', 'No such incident.', 404);
  if (inc.status !== 'OPEN') return fail('CLOSED', 'This incident is closed.', 409);
  const c = clean(Object.assign(publicView(inc), body || {}));
  if (!c.ok) return c;
  Object.assign(inc, c.value, { updated_at: nowIso() });
  await save(inc);
  emit(io, inc, 'updated');
  return { ok: true, incident: publicView(inc) };
}

async function close(id, actor, io) {
  const inc = incidents.get(id);
  if (!inc) return fail('NOT_FOUND', 'No such incident.', 404);
  if (inc.status !== 'OPEN') return fail('CLOSED', 'Already closed.', 409);
  inc.status = 'CLOSED'; inc.closed_at = nowIso(); inc.updated_at = inc.closed_at;
  inc.closed_by = (actor && (actor.username || actor.user_id)) || 'admin';
  await save(inc);
  emit(io, inc, 'closed');
  return { ok: true, incident: publicView(inc) };
}

function get(id) { return incidents.get(id) || null; }
function list() { return Array.from(incidents.values()).sort((a, b) => String(b.declared_at).localeCompare(String(a.declared_at))).map(publicView); }
function open() { return list().filter(i => i.status === 'OPEN'); }

/** Open incidents a crew at (lat, lng) should see, nearest first. */
function near(lat, lng) {
  const la = num(lat), ln = num(lng);
  return open().map(i => Object.assign({}, i, { distance_km: la == null || ln == null ? null : Math.round(haversine(la, ln, i.lat, i.lng) * 10) / 10 }))
    .filter(i => i.distance_km == null || i.distance_km <= i.radius_km + NEAR_EXTRA_KM)
    .sort((a, b) => (a.distance_km == null ? 1e9 : a.distance_km) - (b.distance_km == null ? 1e9 : b.distance_km));
}

/** For a case being sent: the incident it belongs to, if the crew tagged one that is open. */
function tagFor(incidentId, triage) {
  if (!incidentId) return null;
  const inc = incidents.get(String(incidentId));
  if (!inc || inc.status !== 'OPEN') return null;
  const t = TRIAGE[String(triage || '').toUpperCase()] ? String(triage).toUpperCase() : null;
  return { incident_id: inc.incident_id, name: inc.name, triage: t, triage_priority: t ? TRIAGE[t] : null };
}

/**
 * The incident board: patients by colour, by status and by hospital, with
 * a suggestion for the next immediate patient.
 *   cases      the incident's case records
 *   hospitals  [{hospital_id, name, lat, lng, capacity}] within reach
 */
function board(inc, cases, hospitals) {
  const by = { RED: 0, AMBER: 0, GREEN: 0 };
  const status = { waiting: 0, en_route: 0, arrived: 0, no_hospital: 0 };
  const perHospital = new Map();
  for (const r of cases) {
    const p = currentPriority(r);   // never below the field triage colour
    if (by[p] != null) by[p]++;
    if (r.status === 'PENDING') status.waiting++;
    else if (r.status === 'ACCEPTED') status.en_route++;
    else if (r.status === 'ARRIVED') status.arrived++;
    else if (r.status === 'EXPIRED' || r.status === 'REJECTED') status.no_hospital++;
    if (r.accepted_hospital_id) {
      const id = Number(r.accepted_hospital_id);
      if (!perHospital.has(id)) perHospital.set(id, { received: 0, red: 0, en_route: 0, arrived: 0 });
      const h = perHospital.get(id);
      h.received++; if (p === 'RED') h.red++;
      if (r.status === 'ACCEPTED') h.en_route++; if (r.status === 'ARRIVED') h.arrived++;
    }
  }
  const rows = hospitals.map(h => {
    const got = perHospital.get(Number(h.hospital_id)) || { received: 0, red: 0, en_route: 0, arrived: 0 };
    const cap = h.capacity || null;
    const freeResus = cap && cap.resus_bays_available != null ? Number(cap.resus_bays_available) : null;
    return Object.assign({ hospital_id: h.hospital_id, name: h.name, distance_km: Math.round(haversine(inc.lat, inc.lng, h.lat, h.lng) * 10) / 10,
      free_resus: freeResus, ventilators: cap && cap.ventilators_available != null ? Number(cap.ventilators_available) : null,
      diversion: !!(cap && cap.diversion_active), capacity_updated_at: cap ? cap.updated_at : null }, got);
  }).sort((a, b) => b.received - a.received || a.distance_km - b.distance_km);
  /* Next immediate patient: not on diversion, room left (free resus bays
     minus immediate patients already heading there), then nearest. A
     hospital that never reported capacity counts as one bay. */
  const room = r => (r.free_resus == null ? 1 : r.free_resus) - r.en_route;
  const candidates = rows.filter(r => !r.diversion && room(r) > 0)
    .sort((a, b) => (room(b) - room(a)) || (a.distance_km - b.distance_km));
  const best = candidates.slice(0, 3).sort((a, b) => a.distance_km - b.distance_km)[0] || null;
  return {
    incident: publicView(inc),
    totals: { patients: cases.length, by_triage: by, status, expected: inc.expected_patients },
    hospitals: rows,
    suggestion: best ? { hospital_id: best.hospital_id, name: best.name, distance_km: best.distance_km, room: room(best),
      why: best.free_resus == null ? 'nearest with no reported shortage' : room(best) + ' resus bay' + (room(best) === 1 ? '' : 's') + ' left after patients on the way' } : null,
    cases: cases.map(r => ({ case_code: r.case_code, created_at: r.created_at, status: r.status,
      triage: (r.incident && r.incident.triage) || null, priority: currentPriority(r),
      chief_complaint: r.chief_complaint, ambulance: r.ambulance ? r.ambulance.registration : (r.ambulance_id || null),
      hospital: r.accepted_hospital_id ? ((r.targets || []).find(t => Number(t.hospital_id) === Number(r.accepted_hospital_id)) || {}).name || null : null }))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
  };
}

function reset() { incidents.clear(); seq = 0; pool = null; }

module.exports = { KINDS, TRIAGE, DESK_REACH_KM, attachPersistence, declare, update, close, get, list, open, near, tagFor, board, publicView, reset };
