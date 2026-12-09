'use strict';
/* ============================================================================
   Automatic bed counts from a hospital's own systems — FHIR R4 and HL7 v2.

   A hospital information system (HIS) can keep a hospital's capacity strip
   current without anyone touching the ER desk. The administrator issues the
   hospital an integration key (shown once; only its SHA-256 is kept). The
   HIS then POSTs, with `Authorization: Bearer ghk_…`:

   FHIR R4  (POST /api/v1/integrations/fhir, application/fhir+json)
     - Location resources, one per bed, alone or in a Bundle. Beds whose
       type or name marks them as emergency / resuscitation (v3 RoleCode
       ER or ETU, or "emergency", "resus", "casualty" in the type text or
       name) count towards free resus bays when operationalStatus is U
       (unoccupied, HL7 v2 table 0116).
     - A MeasureReport (or a Bundle of them) whose groups carry counts:
       GoldenHour codes (system https://goldenhour.health/fhir/capacity):
         resus-beds-available, ventilators-available, ct-available,
         ot-available, cathlab-available, blood-available, diversion
       and, for SANER-style feeds, numvent / numventuse
       (ventilators available = numvent − numventuse).

   HL7 v2  (POST /api/v1/integrations/hl7, text, segments split by CR)
     - ADT^A20 bed status update: NPU-1 bed location (point of care^room^
       bed), NPU-2 bed status (U unoccupied, O occupied, C closed,
       H housekeeping, K contaminated, I isolated). GoldenHour keeps each
       bed's last status and counts the unoccupied beds in emergency units
       (point of care ER, ED, EMER…, RESUS, CASUALTY, or ones the hospital
       names). The answer is an HL7 ACK (MSA|AA, or AE with the reason).

   The strip then says where the numbers came from ("from your hospital
   system (HL7), 2 min ago"); a desk change still overrides until the next
   message. Keys live in MySQL `integration_keys`.
   ========================================================================== */
const crypto = require('crypto');

let pool = null;
const keys = new Map();                 // key_hash → { id, hospital_id, label, created_at, last_used_at, last_result }
const beds = new Map();                 // hospital_id → Map(bedId → { status, unit, at })
let nextId = 1;

const SYSTEM = 'https://goldenhour.health/fhir/capacity';
const ER_UNIT = /\b(ER|ED|EMER\w*|EMERGENCY|RESUS\w*|CASUALTY|A&E|TRIAGE|ETU)\b/i;
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const nowIso = () => new Date().toISOString();

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  try {
    const [rows] = await pool.query('SELECT id, hospital_id, label, key_hash, created_at, last_used_at, last_result FROM integration_keys WHERE revoked_at IS NULL');
    for (const r of rows) {
      let last = r.last_result; if (typeof last === 'string') { try { last = JSON.parse(last); } catch (_) { last = null; } }
      keys.set(r.key_hash, { id: Number(r.id), hospital_id: Number(r.hospital_id), label: r.label, created_at: new Date(r.created_at).toISOString(),
        last_used_at: r.last_used_at ? new Date(r.last_used_at).toISOString() : null, last_result: last || null });
      nextId = Math.max(nextId, Number(r.id) + 1);
    }
    return rows.length;
  } catch (err) { console.warn('⚠️  integration keys load failed (non-fatal):', err.message); return 0; }
}

function view(k) { return { id: k.id, hospital_id: k.hospital_id, label: k.label, created_at: k.created_at, last_used_at: k.last_used_at, last_result: k.last_result }; }
function list(hospitalId) { return Array.from(keys.values()).filter(k => hospitalId == null || k.hospital_id === Number(hospitalId)).map(view).sort((a, b) => a.id - b.id); }

async function issue(hospitalId, label) {
  const id = Number(hospitalId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, status: 400, reason: 'BAD_HOSPITAL', message: 'Pick a hospital.' };
  const name = String(label || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Hospital information system';
  const secret = 'ghk_' + crypto.randomBytes(24).toString('base64url');
  const k = { id: null, hospital_id: id, label: name, created_at: nowIso(), last_used_at: null, last_result: null };
  if (pool) {
    const [r] = await pool.query('INSERT INTO integration_keys (hospital_id, label, key_hash, created_at) VALUES (?,?,?,?)', [id, name, hash(secret), new Date(k.created_at)]);
    k.id = Number(r.insertId);
  } else k.id = nextId++;
  keys.set(hash(secret), k);
  return { ok: true, key: secret, integration: view(k) };
}
async function revoke(id) {
  for (const [h, k] of keys) {
    if (k.id !== Number(id)) continue;
    keys.delete(h);
    if (pool) await pool.query('UPDATE integration_keys SET revoked_at = ? WHERE id = ?', [new Date(), Number(id)]);
    return { ok: true };
  }
  return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such key.' };
}
/** The key from `Authorization: Bearer ghk_…` (or X-GoldenHour-Key), or null. */
function verify(req) {
  const h = req.get('authorization') || '';
  const m = /^Bearer\s+(ghk_[A-Za-z0-9_-]{20,64})$/.exec(h.trim());
  const raw = m ? m[1] : (req.get('x-goldenhour-key') || '');
  if (!/^ghk_[A-Za-z0-9_-]{20,64}$/.test(raw)) return null;
  return keys.get(hash(raw)) || null;
}
function touch(k, result) {
  k.last_used_at = nowIso(); k.last_result = result;
  if (pool) pool.query('UPDATE integration_keys SET last_used_at = ?, last_result = ? WHERE id = ?', [new Date(k.last_used_at), JSON.stringify(result), k.id]).catch(() => {});
}

/* ── FHIR R4 ─────────────────────────────────────────────────────────── */
const codesOf = cc => (Array.isArray(cc) ? cc : [cc]).filter(Boolean).flatMap(c => (c.coding || []).map(x => String(x.code || '')).concat(c.text ? [String(c.text)] : []));
function isEmergencyBed(loc) {
  const words = codesOf(loc.type).concat([loc.name || '', loc.description || ''], codesOf(loc.physicalType));
  return words.some(w => /^(ER|ETU)$/i.test(w) || /emergenc|resus|casualty|triage/i.test(w));
}
function isBed(loc) {
  const pt = codesOf(loc.physicalType).map(s => s.toLowerCase());
  return pt.length ? pt.some(c => c === 'bd' || c === 'bed') : true;
}
function bedStatus(loc) {
  const os = loc.operationalStatus || {};
  const code = String(os.code || '').toUpperCase();
  if (code) return code;
  return loc.status === 'active' ? 'U' : 'C';
}
function groupValue(g) {
  if (g.measureScore && g.measureScore.value != null) return Number(g.measureScore.value);
  const p = (g.population || [])[0];
  return p && p.count != null ? Number(p.count) : null;
}
/** Parse a FHIR payload into a capacity patch. */
function fromFhir(body) {
  const b = body || {};
  if (!b.resourceType) return { error: 'Not FHIR: resourceType is missing.' };
  const resources = b.resourceType === 'Bundle' ? (b.entry || []).map(e => e && e.resource).filter(Boolean) : [b];
  const patch = {};
  const locations = resources.filter(r => r.resourceType === 'Location');
  const reports = resources.filter(r => r.resourceType === 'MeasureReport');
  if (!locations.length && !reports.length) return { error: 'No Location or MeasureReport resources found.' };
  let bedsSeen = 0;
  if (locations.length) {
    const erBeds = locations.filter(l => isBed(l) && isEmergencyBed(l));
    bedsSeen = erBeds.length;
    if (erBeds.length) patch.resus_bays_available = erBeds.filter(l => bedStatus(l) === 'U').length;
  }
  for (const rep of reports) {
    let vent = null, ventUse = null;
    for (const g of rep.group || []) {
      const codes = codesOf(g.code).map(s => s.toLowerCase());
      const v = groupValue(g);
      if (v == null || !Number.isFinite(v)) continue;
      const has = c => codes.indexOf(c) !== -1;
      if (has('resus-beds-available')) patch.resus_bays_available = Math.max(0, Math.round(v));
      if (has('ventilators-available')) patch.ventilators_available = Math.max(0, Math.round(v));
      if (has('numvent')) vent = v;
      if (has('numventuse')) ventUse = v;
      if (has('ct-available')) patch.ct_available = v > 0;
      if (has('ot-available')) patch.ot_available = v > 0;
      if (has('cathlab-available')) patch.cathlab_available = v > 0;
      if (has('blood-available')) patch.blood_available = v > 0;
      if (has('diversion')) patch.diversion_active = v > 0;
    }
    if (vent != null && ventUse != null && patch.ventilators_available == null) patch.ventilators_available = Math.max(0, Math.round(vent - ventUse));
  }
  if (!Object.keys(patch).length) return { error: locations.length ? 'No emergency / resuscitation beds among the Location resources (type ER or ETU, or "emergency" / "resus" in the name).' : 'No GoldenHour or SANER capacity codes in the MeasureReport groups.' };
  return { patch, summary: { locations: locations.length, emergency_beds: bedsSeen, measure_reports: reports.length } };
}

/* ── HL7 v2 ──────────────────────────────────────────────────────────── */
function segments(text) {
  return String(text || '').replace(/\r\n?/g, '\r').replace(/\n/g, '\r').split('\r').map(s => s.trim()).filter(Boolean);
}
function parseHl7(text) {
  const segs = segments(text);
  if (!segs.length || !/^MSH/.test(segs[0])) return { error: 'Not HL7 v2: the message must start with an MSH segment.' };
  const fieldSep = segs[0][3], comp = segs[0][4] || '^';
  const split = s => s.split(fieldSep);
  const msh = split(segs[0]);
  /* MSH-1 is the separator itself, so MSH-n sits at index n-1. */
  const type = (msh[8] || '').split(comp);
  return { msh, fieldSep, comp, controlId: msh[9] || '', type: type[0] || '', event: type[1] || '', version: msh[11] || '2.5',
    segs: segs.map(split), sender: (msh[2] || '') + (msh[3] ? '^' + msh[3] : '') };
}
function ack(m, code, text) {
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const sep = (m && m.fieldSep) || '|';
  const recvApp = m ? (m.msh[4] || '') : '', recvFac = m ? (m.msh[5] || '') : '';
  const sendApp = m ? (m.msh[2] || '') : '', sendFac = m ? (m.msh[3] || '') : '';
  return ['MSH', '^~\\&', 'GOLDENHOUR', 'GOLDENHOUR', sendApp, sendFac, ts, '', 'ACK' + (m && m.event ? '^' + m.event : ''), 'GH' + Date.now(), 'P', (m && m.version) || '2.5'].join(sep).replace(/^MSH\|\|/, 'MSH|') + '\r' +
    ['MSA', code, (m && m.controlId) || '', String(text || '').replace(/[|^~\\&\r\n]/g, ' ').slice(0, 80)].join(sep) + '\r';
}
/** Apply an ADT^A20 to the hospital's bed map; return the capacity patch. */
function fromHl7(hospitalId, text, unitPattern) {
  const m = parseHl7(text);
  if (m.error) return { error: m.error, message: null };
  if (m.type !== 'ADT' || m.event !== 'A20') return { error: 'Only ADT^A20 (bed status update) is read; got ' + m.type + '^' + m.event + '.', message: m };
  const npus = m.segs.filter(s => s[0] === 'NPU');
  if (!npus.length) return { error: 'ADT^A20 without an NPU segment.', message: m };
  const map = beds.get(Number(hospitalId)) || new Map();
  const re = unitPattern || ER_UNIT;
  let changed = 0;
  for (const s of npus) {
    const loc = (s[1] || '').split(m.comp);
    const status = String(s[2] || '').trim().toUpperCase().slice(0, 1);
    if (!loc[0] || !status) continue;
    const bedId = loc.slice(0, 3).join('/');
    map.set(bedId, { status, unit: loc[0], at: nowIso() });
    changed++;
  }
  beds.set(Number(hospitalId), map);
  const er = Array.from(map.values()).filter(b => re.test(b.unit));
  if (!er.length) return { error: 'No beds in an emergency unit yet (point of care ER, ED, EMERGENCY, RESUS, CASUALTY).', message: m, changed };
  return { patch: { resus_bays_available: er.filter(b => b.status === 'U').length }, message: m,
    summary: { beds_updated: changed, emergency_beds_known: er.length, free: er.filter(b => b.status === 'U').length } };
}

function reset() { keys.clear(); beds.clear(); nextId = 1; pool = null; }

module.exports = { SYSTEM, attachPersistence, list, issue, revoke, verify, touch, fromFhir, fromHl7, parseHl7, ack, reset, _beds: beds };
