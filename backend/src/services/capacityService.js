/* ============================================================================
   capacityService — each hospital's own capacity strip.

   Kept in memory for speed and, when MySQL is live, written through to
   hospital_capacity and reloaded at boot — capacity used to vanish on every
   restart, leaving every desk "unknown" until a nurse touched it again.

   An update is a PATCH: a field the desk did not send keeps its previous
   value. diversion_active used to reset to false whenever an update left it
   out, silently taking a diverting hospital off diversion.
   ========================================================================== */
'use strict';

const caps = new Map();
let listeners = [];
let pool = null;

const COUNTS = ['resus_bays_available', 'ventilators_available'];
const FLAGS = ['ct_available', 'ot_available', 'blood_available', 'cathlab_available', 'diversion_active'];
/* A field nobody has reported is null: not zero beds, and not "CT available". */
const UNREPORTED = { diversion_active: false };

function nowIso() { return new Date().toISOString(); }

function get(hospitalId) { return caps.get(Number(hospitalId)) || null; }
function all() { return Array.from(caps.entries()).map(([id, c]) => Object.assign({ hospital_id: id }, c)); }

/** Returns { ok:true, capacity } or { ok:false, message }. */
function validate(patch) {
  const p = patch || {};
  for (const k of COUNTS) {
    if (!(k in p)) continue;
    const n = Number(p[k]);
    if (!Number.isInteger(n) || n < 0 || n > 500) return { ok: false, field: k, message: k + ' must be a whole number from 0 to 500' };
  }
  for (const k of FLAGS) {
    if (!(k in p)) continue;
    if (typeof p[k] !== 'boolean' && p[k] !== 0 && p[k] !== 1) return { ok: false, field: k, message: k + ' must be true or false' };
  }
  return { ok: true };
}

function upsert(hospitalId, patch, meta) {
  const v = validate(patch);
  if (!v.ok) return Object.assign({ error: true }, v);
  const id = Number(hospitalId);
  const prev = caps.get(id) || {};
  const p = patch || {};
  const next = {};
  for (const k of COUNTS) next[k] = k in p ? Number(p[k]) : (prev[k] == null ? null : prev[k]);
  for (const k of FLAGS) next[k] = k in p ? !!p[k] : (prev[k] == null ? (k in UNREPORTED ? UNREPORTED[k] : null) : prev[k]);
  next.updated_at = nowIso();
  /* v10: where the numbers came from — the desk, or the hospital's own system (FHIR / HL7). */
  next.source = meta && meta.source ? meta.source : 'desk';
  if (meta && meta.label) next.source_label = meta.label;
  caps.set(id, next);
  persist(id, next);
  emit('capacity:changed', { hospital_id: id, capacity: next, at: next.updated_at });
  return next;
}

const bit = v => (v == null ? null : v ? 1 : 0);
const flag = v => (v == null ? null : !!Number(v));
const count = v => (v == null ? null : Number(v));

function persist(id, c) {
  if (!pool) return;
  pool.query(
    'INSERT INTO hospital_capacity (hospital_id, resus_bays_available, ventilators_available, ct_available, ot_available, blood_available, cathlab_available, diversion_active, updated_at) VALUES (?,?,?,?,?,?,?,?,?) ' +
    'ON DUPLICATE KEY UPDATE resus_bays_available=VALUES(resus_bays_available), ventilators_available=VALUES(ventilators_available), ct_available=VALUES(ct_available), ot_available=VALUES(ot_available), blood_available=VALUES(blood_available), cathlab_available=VALUES(cathlab_available), diversion_active=VALUES(diversion_active), updated_at=VALUES(updated_at)',
    [id, c.resus_bays_available, c.ventilators_available, bit(c.ct_available), bit(c.ot_available), bit(c.blood_available),
      bit(c.cathlab_available), c.diversion_active ? 1 : 0, new Date(c.updated_at)])
    .catch(err => console.warn('⚠️  capacity persist failed (non-fatal):', err.message));
}

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  try {
    const [rows] = await pool.query('SELECT * FROM hospital_capacity');
    for (const r of rows) {
      caps.set(Number(r.hospital_id), {
        resus_bays_available: count(r.resus_bays_available), ventilators_available: count(r.ventilators_available),
        ct_available: flag(r.ct_available), ot_available: flag(r.ot_available), blood_available: flag(r.blood_available),
        cathlab_available: flag(r.cathlab_available), diversion_active: !!r.diversion_active,
        updated_at: (r.updated_at instanceof Date ? r.updated_at : new Date(r.updated_at)).toISOString(),
      });
    }
    return rows.length;
  } catch (err) { console.warn('⚠️  could not load capacity:', err.message); return 0; }
}

function emit(evt, payload) { for (const l of listeners) { try { l(evt, payload); } catch (_) { } } }
function onListener(fn) { listeners.push(fn); }
function clearListeners() { listeners = []; }
function reset() { caps.clear(); pool = null; }

function minutesSince(updatedAt) {
  if (!updatedAt) return Infinity;
  const t = new Date(updatedAt).getTime();
  return isNaN(t) ? Infinity : (Date.now() - t) / 60000;
}

module.exports = { get, all, upsert, validate, onListener, clearListeners, minutesSince, attachPersistence, reset };
