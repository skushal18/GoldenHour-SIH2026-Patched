/* ============================================================================
   matchService — score per target hospital so the desk board can sort.

   Capacity ranks and warns. It never blocks a broadcast. Unknown capacity is
   penalised but NEVER excluded. Diversion does not remove a target.
   ========================================================================== */
'use strict';

const STALE_MIN = Number(process.env.CAPACITY_STALE_MINUTES || 60);

function needsFromCase(record) {
  const flags = record.critical_flags || {};
  const cat = record.case_category || 'OTHER';
  return {
    needs_ventilator: !!(flags.low_gcs || flags.hypoxia || flags.airway_compromise),
    needs_blood:      !!(flags.shock || cat === 'TRAUMA' || cat === 'OBSTETRIC'),
    needs_imaging:    ['STROKE', 'TRAUMA', 'NEURO', 'CARDIAC'].includes(cat),
    needs_ot:         ['TRAUMA', 'OBSTETRIC'].includes(cat),
    needs_cathlab:    cat === 'CARDIAC',
  };
}

function ageMinutes(updatedAt) {
  if (!updatedAt) return Infinity;
  const t = new Date(updatedAt).getTime();
  if (isNaN(t)) return Infinity;
  return (Date.now() - t) / 60000;
}

/* What the case needs against what the hospital reported: false = it said
   none, null = it has not said. */
const NEED = [
  ['needs_ventilator', c => (c.ventilators_available == null ? null : Number(c.ventilators_available) > 0), 25, 'ventilator'],
  ['needs_blood', c => c.blood_available, 15, 'blood'],
  ['needs_imaging', c => c.ct_available, 10, 'CT'],
  ['needs_ot', c => c.ot_available, 10, 'OT'],
  ['needs_cathlab', c => c.cathlab_available, 10, 'cath-lab'],
];
const missing = (needs, c) => NEED.filter(([k, has]) => needs[k] && has(c) != null && !has(c));
const unreported = (needs, c) => NEED.filter(([k, has]) => needs[k] && has(c) == null);

function scoreFor(record, hospital, capacity) {
  let s = 100;
  const dist = (hospital.distance_km == null) ? 0 : hospital.distance_km;
  s -= dist * 4;

  if (capacity) {
    if (capacity.diversion_active) s -= 40;
    const needs = needsFromCase(record);
    for (const [, , cost] of missing(needs, capacity)) s -= cost;
    if (unreported(needs, capacity).length) s -= 5;   // as for a hospital that reported nothing
    s += Math.min(capacity.resus_bays_available|0, 4) * 3;
    if (ageMinutes(capacity.updated_at) > STALE_MIN) s -= 10;
  } else {
    // Unknown ≠ available. Penalise but don't remove.
    s -= 5;
  }
  return Math.round(s * 10) / 10;
}

function reasonsFor(record, hospital, capacity) {
  const out = [`${(hospital.distance_km || 0).toFixed(1)} km away`];
  if (!capacity) return out.concat(['Capacity unknown']);

  const needs = needsFromCase(record);
  const reasons = [];
  if (capacity.diversion_active) reasons.push('on diversion');
  for (const [, , , word] of missing(needs, capacity)) reasons.push('no ' + word + ' available');
  for (const [, , , word] of unreported(needs, capacity)) reasons.push(word + ' not reported');
  if (ageMinutes(capacity.updated_at) > STALE_MIN) reasons.push('capacity stale');
  return out.concat(reasons);
}

module.exports = { scoreFor, reasonsFor, needsFromCase, missing };
