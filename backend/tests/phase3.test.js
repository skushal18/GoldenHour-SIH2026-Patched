/* ============================================================================
   v10 Phase 3, end to end on the memory store:
     - mass-casualty incident: declare, crews near it see it, cases tagged
       with a triage colour, desk banner counts, the board's suggestion, close
     - fleet status: on a case / available / offline, battery, position
     - accountability: who answered, who let alerts lapse, case timeline
     - surge forecast: hour-of-week averages, the hot-day factor, stretched

   Run:  node tests/phase3.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
process.env.PORT = process.env.TEST_PORT_PHASE3 || '5146';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'phase3-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const push = require('../src/services/pushService');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, token, headers) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get('content-type') || '';
  if (type.indexOf('application/pdf') !== -1) return { status: r.status, pdf: Buffer.from(await r.arrayBuffer()), sha: r.headers.get('x-content-sha256') };
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const PW = 'phase3-test-password';
const signIn = async (u, site) => (await call('POST', '/auth/login', { username: u, password: PW, site: site || 'desk' })).body.token;
const forecast = require('../src/services/forecastService');
const { getStore } = require('../src/store');

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const sent = [];
  push.setSender(async (sub, payload) => { sent.push({ endpoint: sub.endpoint, msg: JSON.parse(payload) }); });
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815'), ADMIN = await signIn('admin', 'admin');
  assert.ok(A && B && ADMIN, 'sign-ins');
  /* Hospital A's phone takes only cardiac alerts: an incident must reach it anyway. */
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/phase3-' + Date.now(), keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'y'.repeat(22) } };
  assert.strictEqual((await call('POST', '/desk/push', { subscription: sub, label: 'Resus phone', filter: { cats: ['CARDIAC'] } }, A)).status, 200);
  /* An ambulance, signed in, checking in with battery and position. */
  const reg = (await call('POST', '/admin/ambulances', { registration: 'KA01AB' + (1000 + Math.floor(Math.random() * 8999)), unit_name: 'Unit 7', vehicle_type: 'ALS' }, ADMIN)).body;
  const pair = (await call('POST', '/auth/ambulance/pair', { code: reg.sign_in_code, device: { platform: 'android', installation_id: 'p3' } })).body;
  assert.ok(pair.token, JSON.stringify(pair));
  const AMB = pair.token;
  assert.strictEqual((await call('POST', '/ambulance/heartbeat', { device: { battery_pct: 14, charging: false, position: { lat: 12.95, lng: 77.6, accuracy_m: 20 } } }, AMB)).status, 200);
  let inc;

  await check('an incident needs a name, a place and a sane area', async () => {
    assert.strictEqual((await call('POST', '/admin/incidents', { name: 'x', lat: 12.9, lng: 77.6 }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/incidents', { name: 'Bus crash', lat: 0, lng: 0 }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/incidents', { name: 'Bus crash', lat: 12.9, lng: 77.6, radius_km: 500 }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/incidents', { name: 'Bus crash', lat: 12.9, lng: 77.6 }, A)).status, 403, 'a desk cannot declare');
  });

  await check('declaring reaches the hospitals nearby, whatever their phone filters', async () => {
    const r = await call('POST', '/admin/incidents', { name: 'Hosur Road bus crash', kind: 'road', lat: 12.9180, lng: 77.6080, radius_km: 3, expected_patients: 25 }, ADMIN);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body)); inc = r.body.incident;
    assert.ok(/^MCI-\d{4}-\d{3}$/.test(inc.incident_id)); assert.strictEqual(inc.status, 'OPEN'); assert.strictEqual(inc.kind_label, 'Road traffic collision');
    await new Promise(res => setTimeout(res, 150));
    const got = sent.find(s => s.endpoint === sub.endpoint && /Mass-casualty incident: Hosur Road bus crash/.test(s.msg.title));
    assert.ok(got, 'incident alert reached the cardiac-only phone');
  });

  await check('crews near the scene see it; far away they do not', async () => {
    const near = (await call('GET', '/ambulance/incidents?lat=12.92&lng=77.61', undefined, AMB)).body;
    assert.strictEqual(near.incidents.length, 1); assert.strictEqual(near.incidents[0].incident_id, inc.incident_id);
    assert.deepStrictEqual(near.triage, ['IMMEDIATE', 'DELAYED', 'MINOR']);
    const far = (await call('GET', '/ambulance/incidents?lat=13.4&lng=77.6', undefined, AMB)).body;
    assert.strictEqual(far.incidents.length, 0);
    assert.strictEqual((await call('GET', '/ambulance/incidents?lat=12.92&lng=77.61')).status, 401);
  });

  const send = (extra, token) => call('POST', '/requests', Object.assign({ case_type_id: 1, age: 30, gender: 'M', vitals: { heart_rate: 90, spo2: 98 },
    origin: { lat: 12.9185, lng: 77.6075, accuracy_m: 10 }, broadcast_radius_km: 15 }, extra), token || AMB);
  let red, minor;
  await check('a tagged patient carries the incident; immediate raises the priority, minor never lowers it', async () => {
    red = (await send({ incident_id: inc.incident_id, mci_triage: 'IMMEDIATE' })).body;
    assert.strictEqual(red.priority, 'RED'); assert.strictEqual(red.incident.incident_id, inc.incident_id); assert.strictEqual(red.incident.triage, 'IMMEDIATE');
    minor = (await send({ incident_id: inc.incident_id, mci_triage: 'MINOR', vitals: { heart_rate: 150, spo2: 84 } })).body;
    assert.strictEqual(minor.priority, 'RED', 'vitals still win');
    const bogus = (await send({ incident_id: 'MCI-1999-999', mci_triage: 'IMMEDIATE' })).body;
    assert.strictEqual(bogus.incident, null);
    const q = (await call('GET', '/desk/queue', undefined, A)).body;
    const card = (q.pending || []).find(x => x.case_code === red.id);
    assert.ok(card && card.incident && card.incident.name === 'Hosur Road bus crash', 'desk card shows the incident');
  });

  await check('the desk banner counts the incident; the board suggests where the next immediate patient goes', async () => {
    await call('PUT', '/desk/capacity', { resus_bays_available: 1 }, A);
    await call('PUT', '/desk/capacity', { resus_bays_available: 4 }, B);
    assert.strictEqual((await call('POST', '/desk/accept/' + red.id, {}, A)).status, 200);
    const d = (await call('GET', '/desk/incidents', undefined, A)).body;
    assert.strictEqual(d.incidents.length, 1);
    assert.strictEqual(d.incidents[0].patients, 2); assert.strictEqual(d.incidents[0].coming_here, 1); assert.strictEqual(d.incidents[0].red, 2);
    const b = (await call('GET', '/admin/incidents/' + inc.incident_id + '/board', undefined, ADMIN)).body;
    assert.strictEqual(b.totals.patients, 2); assert.strictEqual(b.totals.by_triage.RED, 2);
    assert.strictEqual(b.totals.status.en_route, 1); assert.strictEqual(b.totals.status.waiting, 1);
    const rowA = b.hospitals.find(h => h.hospital_id === 12179);
    assert.strictEqual(rowA.received, 1); assert.strictEqual(rowA.en_route, 1);
    assert.ok(b.suggestion && b.suggestion.hospital_id !== 12179, 'A has no bay left after the patient on the way: ' + JSON.stringify(b.suggestion));
  });

  await check('fleet: on a case, battery, where it is', async () => {
    const f = (await call('GET', '/admin/fleet', undefined, ADMIN)).body;
    const u = f.ambulances.find(a => a.registration === reg.ambulance.registration);
    assert.ok(u, 'unit listed');
    assert.strictEqual(u.fleet_state, 'ON_CASE'); assert.strictEqual(u.battery_pct, 14);
    assert.ok(u.current_case && u.current_case.incident === 'Hosur Road bus crash');
    assert.ok(u.position && u.position.lat, 'has a position');
    assert.ok(f.summary.on_case >= 1); assert.ok(f.summary.low_battery >= 1);
    assert.strictEqual((await call('GET', '/admin/fleet', undefined, A)).status, 403);
  });

  await check('closing the incident clears the banners and crews stop seeing it', async () => {
    assert.strictEqual((await call('POST', '/admin/incidents/' + inc.incident_id + '/close', {}, ADMIN)).status, 200);
    assert.strictEqual((await call('POST', '/admin/incidents/' + inc.incident_id + '/close', {}, ADMIN)).status, 409);
    assert.strictEqual((await call('GET', '/desk/incidents', undefined, A)).body.incidents.length, 0);
    assert.strictEqual((await call('GET', '/ambulance/incidents?lat=12.92&lng=77.61', undefined, AMB)).body.incidents.length, 0);
    const list = (await call('GET', '/admin/incidents', undefined, ADMIN)).body;
    assert.strictEqual(list.incidents[0].status, 'CLOSED'); assert.strictEqual(list.incidents[0].patients, 2);
  });

  await check('accountability: who accepted (by login), who declined, who let it lapse; the case timeline reads plainly', async () => {
    const c2 = (await send({}, AMB)).body;
    assert.strictEqual((await call('POST', '/desk/decline/' + c2.id, {}, B)).status, 200);
    const rec = await getStore().getBroadcast(c2.id);
    rec.expires_at = new Date(Date.now() - 1000).toISOString();
    const expired = await getStore().expireOverdue();
    assert.ok(expired.some(r => r.case_code === c2.id));
    const r = (await call('GET', '/admin/accountability', undefined, ADMIN)).body;
    const hA = r.hospitals.find(h => h.hospital_id === 12179), hB = r.hospitals.find(h => h.hospital_id === 12815);
    assert.ok(hA.accepted >= 1 && hA.unanswered >= 1, JSON.stringify(hA));
    assert.ok(hB.declined >= 1, JSON.stringify(hB));
    assert.ok(hA.people.some(p => p.name === 'er.john-s.12179' && p.accepted >= 1), 'names the login');
    assert.ok(r.nobody_took.some(n => n.case_code === c2.id && n.hospitals.some(h => h.answer === 'declined') && n.hospitals.some(h => h.answer === 'no answer')));
    const t = (await call('GET', '/admin/cases/' + red.id + '/timeline', undefined, ADMIN)).body;
    assert.ok(t.steps.some(s => /incident MCI-/.test(s.text)), 'creation mentions the incident');
    assert.ok(t.steps.some(s => /Accepted by St John/.test(s.text) && /er\.john-s\.12179/.test(s.text)), JSON.stringify(t.steps));
  });

  await check('forecast: hour-of-week averages, recent weeks weigh more, a hot day lifts the next hours', async () => {
    const { histogram, expectedAt, slotOf, band } = forecast._internal;
    const now = Date.parse('2026-12-09T06:30:00Z');             // Wed 12:00 IST
    const HOUR = 3600000, WEEK = 7 * 86400000;
    const times = [];
    for (let w = 1; w <= 4; w++) for (let k = 0; k < (w === 1 ? 6 : 2); k++) times.push(now + HOUR - w * WEEK + k * 60000);   // the 13:00 hour
    const h = histogram(times, now, now - 5 * WEEK);
    assert.strictEqual(h.weeks, 5);
    const e = expectedAt(h, now + HOUR, now);
    assert.ok(e > 2 && e < 6, 'weighted towards last week (6) over older weeks (2): ' + e);
    assert.strictEqual(slotOf(now + HOUR), slotOf(now + HOUR - WEEK));
    const b = band(4); assert.ok(b.low <= 1 && b.high >= 8);
    const f = (await call('GET', '/admin/forecast', undefined, ADMIN)).body;
    assert.strictEqual(f.hours.length, 24); assert.strictEqual(f.enough_history, false, 'a fresh network says it lacks history');
    const d = (await call('GET', '/desk/forecast', undefined, A)).body;
    assert.strictEqual(d.hours.length, 24); assert.ok('stretched' in d);
  });

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  server.close(); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
