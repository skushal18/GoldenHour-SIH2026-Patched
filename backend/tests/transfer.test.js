/* ============================================================================
   Transferring an accepted case (the hospital cannot take the patient after
   all), end to end on the memory store.

     - only the accepting hospital can transfer, and only before arrival
     - a reason is required ("other" needs a note)
     - to one named hospital: the case leaves the first desk, reaches the
       chosen one as a new alert that says who handed it on and why, and the
       crew is told; the new hospital accepts and the crew gets it as the
       destination
     - to every nearby hospital: offered again, first to accept wins

   Run:  node tests/transfer.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
process.env.PORT = process.env.TEST_PORT_TRANSFER || '5137';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'transfer-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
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
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const PW = 'transfer-test-password';
const signIn = async u => (await call('POST', '/auth/login', { username: u, password: PW, site: 'desk' })).body.token;
const newCase = () => call('POST', '/requests', { case_type_id: 1, age: 46, gender: 'M', vitals: { systolic_bp: 84, heart_rate: 128, spo2: 89 },
  origin: { lat: 12.9166, lng: 77.6050, accuracy_m: 15 }, broadcast_radius_km: 15 });

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const A = await signIn('er.john-s.12179');            // St John's (12179)
  const B = await signIn('er.bowring-lady.12815');      // Bowring (12815)
  assert.ok(A && B, 'two demo desks sign in');

  const c1 = (await newCase()).body;
  const code = c1.id, crew = { 'X-Crew-Token': c1.crew_token };
  await call('POST', '/desk/accept/' + code, {}, A);

  await check('only the accepting hospital can transfer', async () => {
    const r = await call('POST', '/desk/transfer/' + code, { mode: 'nearby', reason: 'no_bed' }, B);
    assert.ok(r.status === 409 || r.status === 404, 'status ' + r.status);
  });
  await check('a reason is required, and "other" needs a note', async () => {
    assert.strictEqual((await call('POST', '/desk/transfer/' + code, { mode: 'nearby' }, A)).body.reason, 'BAD_REASON');
    assert.strictEqual((await call('POST', '/desk/transfer/' + code, { mode: 'nearby', reason: 'other' }, A)).body.reason, 'NOTE_REQUIRED');
  });
  await check('transfer options list other GoldenHour hospitals, nearest first, with capacity', async () => {
    const r = await call('GET', '/desk/transfer-options/' + code, undefined, A);
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.hospitals.length >= 1 && !r.body.hospitals.some(h => h.hospital_id === 12179), 'own hospital excluded');
    assert.ok(r.body.reasons.no_bed);
  });

  await check('to a named hospital: the case leaves the first desk and reaches the chosen one, with who and why', async () => {
    const r = await call('POST', '/desk/transfer/' + code, { mode: 'hospital', hospital_id: 12815, reason: 'equipment', note: 'CT down' }, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const qa = (await call('GET', '/desk/queue', undefined, A)).body;
    assert.ok(![...(qa.pending || []), ...(qa.active || [])].some(c => c.case_code === code), 'gone from the first desk');
    const qb = (await call('GET', '/desk/queue', undefined, B)).body;
    const card = (qb.pending || []).find(c => c.case_code === code);
    assert.ok(card, 'offered to the chosen hospital');
    assert.strictEqual(card.transferred_from.from_hospital_id, 12179);
    assert.strictEqual(card.transferred_from.note, 'CT down');
  });
  await check('the crew is told: waiting again, who stepped back and why', async () => {
    const s = (await call('GET', '/requests/' + code, undefined, null, crew)).body;
    assert.strictEqual(s.status, 'PENDING');
    assert.ok(s.transfer && /St John/.test(s.transfer.from) && /Equipment/.test(s.transfer.reason), JSON.stringify(s.transfer));
  });
  await check('the new hospital accepts; the crew gets it as the destination', async () => {
    assert.strictEqual((await call('POST', '/desk/accept/' + code, {}, B)).status, 200);
    const s = (await call('GET', '/requests/' + code, undefined, null, crew)).body;
    assert.strictEqual(s.status, 'ACCEPTED');
    assert.strictEqual(s.accepted_hospital.hospital_id, 12815);
    assert.strictEqual(s.transfer, undefined);
  });
  await check('the first hospital cannot take it back by accepting again', async () => {
    const r = await call('POST', '/desk/accept/' + code, {}, A);
    assert.notStrictEqual(r.status, 200);
  });

  await check('to every nearby hospital: offered again, first to accept wins', async () => {
    const c2 = (await newCase()).body;
    await call('POST', '/desk/accept/' + c2.id, {}, B);
    const r = await call('POST', '/desk/transfer/' + c2.id, { mode: 'nearby', reason: 'overcrowded' }, B);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.offered_to.some(h => h.hospital_id === 12179));
    assert.strictEqual((await call('POST', '/desk/accept/' + c2.id, {}, A)).status, 200);
  });
  await check('an arrived case cannot be transferred', async () => {
    const c3 = (await newCase()).body;
    await call('POST', '/desk/accept/' + c3.id, {}, A);
    await call('POST', '/desk/arrived/' + c3.id, {}, A);
    const r = await call('POST', '/desk/transfer/' + c3.id, { mode: 'nearby', reason: 'no_bed' }, A);
    assert.strictEqual(r.status, 409);
  });

  await check('the crew can divert an accepted case: the desk is told, the case is offered again', async () => {
    const c = (await newCase()).body, crewH = { 'X-Crew-Token': c.crew_token };
    const early = await call('POST', '/requests/' + c.id + '/divert', { reason: 'road' }, null, crewH);
    assert.strictEqual(early.status, 409, 'not before a hospital accepts');
    await call('POST', '/desk/accept/' + c.id, {}, A);
    const bad = await call('POST', '/requests/' + c.id + '/divert', { reason: 'nope' }, null, crewH);
    assert.strictEqual(bad.status, 400);
    const other = await call('POST', '/requests/' + c.id + '/divert', { reason: 'road' }, null, { 'X-Crew-Token': 'x' });
    assert.strictEqual(other.status, 404, 'another phone cannot divert');
    const r = await call('POST', '/requests/' + c.id + '/divert', { reason: 'condition', note: 'GCS dropping' }, null, crewH);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status, 'PENDING');
    assert.strictEqual(r.body.transfer.by, 'crew');
    assert.ok(/worse/.test(r.body.transfer.reason));
    const board = await call('GET', '/desk/queue', undefined, B);
    const card = JSON.stringify(board.body);
    assert.ok(card.indexOf(c.id) !== -1, 'offered to the other desk');
  });
  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
