/* ============================================================================
   No hospital took the case: the crew is pointed at the nearest government
   hospital with an emergency department — never one already asked.

   Run:  node tests/fallback.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
process.env.PORT = process.env.TEST_PORT_FALLBACK || '5139';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'fallback-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';                 // no network in tests: straight-line ranking
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const { getStore } = require('../src/store');
const catalogue = require('../src/services/catalogueService');
const fallback = require('../src/services/fallbackService');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, headers) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));

  await check('government test: ownership first, then the name', async () => {
    assert.strictEqual(fallback.isGovernment({ ownership: 'Government', name: 'Victoria Hospital' }), true);
    assert.strictEqual(fallback.isGovernment({ ownership: 'Private', name: 'City General Hospital' }), false);
    assert.strictEqual(fallback.isGovernment({ ownership: '', name: 'Govt. Taluk Hospital, Anekal' }), true);
    assert.strictEqual(fallback.isGovernment({ ownership: '', name: 'Sunrise Nursing Home' }), false);
  });
  await check('only hospitals that can take this patient', async () => {
    const adult = { case_category: 'STROKE', patient: { age: 70 } }, child = { case_category: 'PAEDIATRIC', patient: { age: 5 } };
    assert.strictEqual(fallback.suitsCase({ name: 'NIMHANS' }, adult), false);
    assert.strictEqual(fallback.suitsCase({ name: 'Kidwai Memorial Institute Of Oncology' }, adult), false);
    assert.strictEqual(fallback.suitsCase({ name: 'Indira Gandhi Institute of Child Health' }, adult), false);
    assert.strictEqual(fallback.suitsCase({ name: 'Indira Gandhi Institute of Child Health' }, child), true);
    assert.strictEqual(fallback.suitsCase({ name: 'Govt Ayurveda Hospital', system: 'Ayush/ Ayurveda' }, adult), false);
    assert.strictEqual(fallback.suitsCase({ name: 'Victoria Hospital' }, adult), true);
    /* One organ, one disease: never for a road accident. */
    const crash = { case_category: 'TRAUMA', patient: { age: 30 } }, heart = { case_category: 'CARDIAC', patient: { age: 60 } };
    for (const name of ['Karnataka Institute of Endocrinology and Research', 'Institute of Nephro Urology', 'Sri Jayadeva Institute of Cardiovascular Sciences']) assert.strictEqual(fallback.suitsCase({ name }, crash), false, name);
    assert.strictEqual(fallback.suitsCase({ name: 'Sri Jayadeva Institute of Cardiovascular Sciences' }, heart), true);
    assert.strictEqual(fallback.suitsCase({ name: 'Bowring and Lady Curzon Hospital' }, crash), true);
  });
  await check('radius widens step by step', async () => {
    assert.deepStrictEqual(fallback.radiusSteps(15), [15, 30, 60]);
    assert.deepStrictEqual(fallback.radiusSteps(50), [50, 60]);
  });

  const c = (await call('POST', '/requests', { case_type_id: 1, age: 46, gender: 'M', vitals: { systolic_bp: 84, heart_rate: 128, spo2: 89 },
    origin: { lat: 12.9166, lng: 77.6050, accuracy_m: 15 }, broadcast_radius_km: 15 })).body;
  const crew = { 'X-Crew-Token': c.crew_token };
  assert.ok(c.id && c.crew_token, 'case created');

  await check('no fallback while hospitals can still accept', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback', undefined, crew);
    assert.strictEqual(r.status, 409);
  });
  await check('another phone cannot ask', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback', undefined, { 'X-Crew-Token': 'nope' });
    assert.strictEqual(r.status, 404);
  });

  const rec = await getStore().getBroadcast(c.id);
  const asked = rec.targets.map(t => t.hospital_id);
  for (const id of asked) await getStore().decline(c.id, id);

  let first = null;
  await check('every hospital declined: a government hospital, not one already asked', async () => {
    const st = await call('GET', '/requests/' + c.id, undefined, crew);
    assert.strictEqual(st.body.status, 'REJECTED');
    const r = await call('GET', '/requests/' + c.id + '/fallback?lat=12.9180&lng=77.6080', undefined, crew);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const h = r.body.hospital;
    assert.ok(h && h.name, 'a hospital is suggested');
    assert.strictEqual(r.body.reason, 'ALL_DECLINED');
    assert.ok(asked.indexOf(h.hospital_id) === -1, 'not a hospital that declined');
    assert.ok(fallback.isGovernment(catalogue.get(h.hospital_id)), h.name + ' is a government hospital');
    assert.ok(catalogue.get(h.hospital_id).emergency_likely, 'has an emergency department');
    assert.ok(fallback.suitsCase(catalogue.get(h.hospital_id), rec), h.name + ' can take an adult trauma patient');
    assert.ok(h.distance_km <= 15, 'inside the broadcast radius: ' + h.distance_km);
    assert.ok(/google\.com\/maps\/dir/.test(r.body.navigate_url));
    assert.strictEqual(r.body.excluded, asked.length);
    (r.body.alternatives || []).forEach(a => assert.ok(asked.indexOf(a.hospital_id) === -1));
    first = h;
  });
  await check('nearest first (straight line when routing is off)', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback?lat=12.9180&lng=77.6080', undefined, crew);
    const all = [r.body.hospital].concat(r.body.alternatives || []);
    for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].distance_km <= all[i].distance_km);
  });
  await check('keeps the destination the crew is driving to', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback?lat=12.95&lng=77.62&hospital_id=' + first.hospital_id, undefined, crew);
    assert.strictEqual(r.body.hospital.hospital_id, first.hospital_id);
  });
  await check('a declined hospital cannot be forced as the destination', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback?lat=12.9180&lng=77.6080&hospital_id=' + asked[0], undefined, crew);
    assert.ok(asked.indexOf(r.body.hospital.hospital_id) === -1);
  });
  await check('falls back to where the case was sent from without GPS', async () => {
    const r = await call('GET', '/requests/' + c.id + '/fallback', undefined, crew);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.from.source, 'sent-from');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
