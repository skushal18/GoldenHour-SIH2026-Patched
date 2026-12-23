/* ============================================================================
   Six faults that could harm a patient, each kept fixed (memory store).
     1 a hospital with only an estimated place gets no login (also activation.test)
     2 nobody accepts: never a speciality hospital that does not suit the patient
     3 what a desk has not reported stays unknown
     4 a patient who gets worse stays worse on every screen
     5 a suspected stroke or heart attack is never Green
     6 the crew can cancel an alert, but not one a hospital has accepted
   ========================================================================== */
'use strict';
const assert = require('assert');
const triage = require('../src/services/triage');
const capacity = require('../src/services/capacityService');
const match = require('../src/services/matchService');
let passed = 0, failed = 0;
function check(name, fn) { try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); } }

const well = { heart_rate: 78, systolic_bp: 124, spo2: 98, resp_rate: 16, gcs: 15 };
const prio = c => { const r = triage.casePriority(Object.assign({ patient: { vitals: well } }, c)); return r.priority || r; };
const atLeast = (p, floor) => assert.ok(triage.RANK[p] >= triage.RANK[floor], p + ' is below ' + floor);
check('5: chest pain, stroke and breathing cases start at Amber with normal vitals', () => { for (const id of [8, 12, 13]) atLeast(prio({ case_type_id: id }), 'AMBER'); });
check('5: a well patient with a minor complaint can still be Green', () => assert.strictEqual(prio({ case_type_id: 1 }), 'GREEN'));

check('4: the current priority is the worse one, not the one at the alert', () => {
  const r = { priority: 'GREEN', priority_now: 'RED' };
  assert.strictEqual(triage.currentPriority(r), 'RED'); assert.strictEqual(triage.currentPriority({ priority: 'AMBER' }), 'AMBER');
});

capacity.reset();
check('3: one number entered leaves the rest unknown', () => {
  const c = capacity.upsert(1, { resus_bays_available: 2 });
  assert.strictEqual(c.resus_bays_available, 2); assert.strictEqual(c.ventilators_available, null); assert.strictEqual(c.ct_available, null); assert.strictEqual(c.diversion_active, false);
});
check('3: an unknown is not counted as "none", and zero is', () => {
  const need = { needs_ventilator: true };
  assert.deepStrictEqual(match.missing(need, capacity.get(1)), []);
  capacity.upsert(1, { ventilators_available: 0 }); assert.strictEqual(match.missing(need, capacity.get(1)).length, 1);
});

console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
