/* ============================================================================
   Pilot metrics (services/metricsService.js): per-case rows, summary, CSV.
   Unit level — a case record and its event log in, numbers out.

   Run:  node tests/metrics.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const m = require('../src/services/metricsService');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = s => new Date(T0 + s * 1000).toISOString();
const record = {
  case_code: 'GH-2026-0001', created_at: at(0), priority: 'RED', case_category: 'Trauma', status: 'ARRIVED',
  ambulance: { registration: 'KA01AB1234', unit_name: '108 · Unit 12' }, origin: { source: 'gps', lat: 12.9, lng: 77.6 },
  targets: [{ hospital_id: 1, name: 'City ER', status: 'ACCEPTED' }, { hospital_id: 2, name: 'Other ER', status: 'DECLINED' }],
  accepted_hospital_id: 1, accepted_at: at(45), arrived_at: at(45 + 14 * 60), eta_minutes: 10,
  patient: { age: 52, gender: 'M' }, notes: 'secret note', chief_complaint: 'Road accident',
};
const events = [
  { case_code: 'GH-2026-0001', event_type: 'ACCEPTED', event_data: { seconds_to_accept: 45 }, performed_at: at(45) },
  { case_code: 'GH-2026-0001', event_type: 'DECLINED', event_data: { hospital_id: 2 }, performed_at: at(30) },
  { case_code: 'GH-2026-0001', event_type: 'ROUTE_PLANNED', event_data: { duration_s: 600, distance_m: 4200 }, performed_at: at(105) },
  { case_code: 'GH-2026-0001', event_type: 'POSITION', event_data: { accuracy_m: 12 }, performed_at: at(120) },
  { case_code: 'GH-2026-0001', event_type: 'POSITION', event_data: { accuracy_m: 450 }, performed_at: at(180) },
];

const row = m.rowFor(record, events);
check('timings: time to accept and warning before arrival', () => {
  assert.strictEqual(row.seconds_to_accept, 45); assert.strictEqual(row.minutes_accept_to_arrival, 14);
});
check('ETA accuracy: route ETA vs time from when it was planned; crew ETA vs actual', () => {
  assert.strictEqual(row.route_eta_minutes, 10); assert.strictEqual(row.route_km, 4.2);
  assert.strictEqual(row.eta_error_minutes, 3);       // planned at +105 s, arrived at +885 s: 13 min vs 10
  assert.strictEqual(row.crew_eta_error_minutes, 4);  // 14 min vs the crew's 10
});
check('GPS coverage and declines', () => {
  assert.strictEqual(row.gps_fixes, 2); assert.strictEqual(row.gps_approx_pct, 50); assert.strictEqual(row.declines, 1);
});
check('de-identified: no notes, complaint text, coordinates or exact age', () => {
  const s = JSON.stringify(row);
  assert.ok(!/secret note|Road accident|12\.9|77\.6/.test(s)); assert.strictEqual(row.age_band, '40-64');
});
check('summary: rates, medians and the ETA miss', () => {
  const s = m.summarise([row, Object.assign({}, row, { status: 'EXPIRED', accepted_at: null, arrived_at: null, seconds_to_accept: null,
    minutes_accept_to_arrival: null, eta_error_minutes: null, crew_eta_error_minutes: null, gps_fixes: 0, declines: 0 })]);
  assert.strictEqual(s.cases, 2); assert.strictEqual(s.accept_rate_pct, 50); assert.strictEqual(s.expired, 1);
  assert.strictEqual(s.seconds_to_accept.median, 45); assert.strictEqual(s.eta_error_minutes.mean_abs, 3);
});
check('CSV: header, one row per case, no spreadsheet formulas', () => {
  const csv = m.toCsv({ cases: [Object.assign({}, row, { ambulance: '=HYPERLINK("x")' })] });
  const lines = csv.trim().split('\r\n');
  assert.strictEqual(lines[0], m.COLUMNS.join(',')); assert.strictEqual(lines.length, 2);
  assert.ok(lines[1].includes(`"'=HYPERLINK(""x"")"`), lines[1]);
});

console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
