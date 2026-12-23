/* ============================================================================
   The whole national directory on GoldenHour (HOSPITAL_SCOPE=national), and
   the tools an administrator manages it with — against the real server
   (memory store).

     - every record of the national list is there, in one spelling per district
     - state → district counts add up; filters and pages agree with them
     - a location shared by many hospitals, or taken from a PIN code or a
       district, is "to verify" until an administrator confirms it
     - bulk changes need a state, stop at the shown number, and logins stop at 500
     - a hospital can be edited, added once, switched off (and then is not offered)
     - only administrators, and an export that no spreadsheet runs as a formula

   Run:  node tests/national.test.js
   ========================================================================== */
'use strict';

const assert = require('assert');

process.env.HOSPITAL_SCOPE = 'national';
process.env.PORT = process.env.TEST_PORT_NATIONAL || '5177';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'false';
process.env.SUPER_ADMIN_USERNAME = 'root.admin';
process.env.SUPER_ADMIN_PASSWORD = 'correct horse battery staple';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const directory = require('../src/services/directoryService');
const { PLACE_FIXES } = require('../src/services/catalogueService');

const BASE = `http://127.0.0.1:${process.env.PORT}/api/v1`;
let passed = 0, failed = 0, token = null;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, as) {
  const headers = { 'Content-Type': 'application/json' };
  const t = as === undefined ? token : as;
  if (t) headers.Authorization = 'Bearer ' + t;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = {}; try { json = JSON.parse(text); } catch (_) {}
  return { status: r.status, body: json, text, headers: r.headers };
}
const list = q => call('GET', '/admin/directory?' + new URLSearchParams(q));
const VICTORIA = 11880;

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  token = (await call('POST', '/auth/login', { username: 'root.admin', password: 'correct horse battery staple' })).body.token;
  assert.ok(token, 'admin signed in');
  const changed = await call('POST', '/auth/change-password', { current_password: 'correct horse battery staple', new_password: 'another good passphrase 7' });
  token = changed.body.token || token;
  assert.strictEqual(changed.status, 200, changed.text);

  console.log('\nThe list');
  await check('every national record is on GoldenHour', async () => {
    const s = (await call('GET', '/admin/directory/summary')).body.summary;
    assert.strictEqual(s.national, true); assert.strictEqual(s.records, 29844); assert.strictEqual(s.active, 29844);
  });
  let tree;
  await check('state → district counts add up to the whole list', async () => {
    tree = (await call('GET', '/admin/directory/tree')).body.states;
    assert.strictEqual(tree.length, 35);
    for (const s of tree) assert.strictEqual(s.districts.reduce((t, d) => t + d.total, 0), s.total, s.name);
    assert.strictEqual(tree.reduce((t, s) => t + s.total, 0), 29844);
  });
  await check('misfiled districts are in one place, under the right state', async () => {
    const telangana = tree.find(s => s.name === 'Telangana'), ap = tree.find(s => s.name === 'Andhra Pradesh');
    assert.ok(telangana.districts.some(d => d.name === 'Hyderabad'));
    assert.ok(!ap.districts.some(d => d.name === 'Hyderabad'));
    for (const [state, district, toState, toDistrict] of PLACE_FIXES) {
      const from = tree.find(s => s.name === state), to = tree.find(s => s.name === toState);
      assert.ok(!from || !from.districts.some(d => d.name === district), state + ' / ' + district);
      assert.ok(to.districts.some(d => d.name === toDistrict), toState + ' / ' + toDistrict);
    }
  });
  await check('filters agree with the tree, and pages cover the list once', async () => {
    const kar = tree.find(s => s.name === 'Karnataka'), blr = kar.districts.find(d => d.name === 'Bengaluru Urban');
    const where = { state: 'Karnataka', district: 'Bengaluru Urban' };
    assert.strictEqual((await list(where)).body.total, blr.total);
    assert.strictEqual((await list({ ...where, emergency: '1' })).body.total, blr.emergency);
    assert.strictEqual((await list({ ...where, location: 'verify' })).body.total, blr.to_verify);
    const seen = new Set(); let page = 1, pages = 1;
    do { const b = (await list({ ...where, limit: 200, page })).body; pages = b.pages; b.hospitals.forEach(h => seen.add(h.hospital_id)); page++; } while (page <= pages);
    assert.strictEqual(seen.size, blr.total);
    assert.strictEqual((await list({ ...where, page: 9999 })).body.page, (await list(where)).body.pages);
  });

  console.log('\nLocations');
  await check('an estimated or shared location is "to verify" and is not put before a known one', async () => {
    assert.strictEqual((await call('GET', '/admin/directory/' + VICTORIA)).body.hospital.location_ok, false);
    const near = directory.nearbyReliable(12.963, 77.574, 15, { limit: 6 });
    assert.ok(near.length && near.every(h => directory.locationOk(h)));
  });
  await check('an administrator can confirm it; a place outside India is refused', async () => {
    assert.strictEqual((await call('PUT', '/admin/directory/' + VICTORIA, { lat: 51.5, lng: -0.12 })).status, 400);
    const r = await call('PUT', '/admin/directory/' + VICTORIA, { lat: 12.9629, lng: 77.5738 });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.hospital.coord_source, 'confirmed');
    assert.strictEqual((await call('GET', '/admin/directory/' + VICTORIA)).body.hospital.location_ok, true);
    assert.strictEqual(directory.nearbyReliable(12.963, 77.574, 15, { limit: 1 })[0].hospital_id, VICTORIA);
  });

  console.log('\nAdding and editing');
  await check('a missing hospital can be added once, and is found in its district', async () => {
    const body = { name: 'Test Trauma Centre', state: 'Delhi', district: 'New Delhi', contact: '011-1234567', lat: 28.6139, lng: 77.209, emergency_likely: true };
    const r = await call('POST', '/admin/directory', body);
    assert.strictEqual(r.status, 201, r.text);
    assert.ok(r.body.hospital.hospital_id > 200000);
    const again = await call('POST', '/admin/directory', body);
    assert.strictEqual(again.status, 409); assert.strictEqual(again.body.reason, 'ALREADY_LISTED');
    assert.strictEqual((await list({ state: 'Delhi', district: 'New Delhi' })).body.total, 1);
  });
  await check('a bad name, phone or missing pin is refused with a reason', async () => {
    assert.strictEqual((await call('POST', '/admin/directory', { name: 'x', state: 'Delhi', district: 'New Delhi', lat: 28.6, lng: 77.2 })).status, 400);
    assert.strictEqual((await call('POST', '/admin/directory', { name: 'No Pin Hospital', state: 'Delhi', district: 'New Delhi' })).body.reason, 'BAD_LOCATION');
    assert.strictEqual((await call('PUT', '/admin/directory/999999', { name: 'Nobody Here' })).status, 404);
  });

  console.log('\nMany at once');
  const GOA = { state: 'Goa' };
  await check('a bulk change needs a state, and stops when the list is not what was shown', async () => {
    assert.strictEqual((await call('POST', '/admin/directory/bulk', { action: 'disable', filter: {} })).body.reason, 'STATE_REQUIRED');
    assert.strictEqual((await call('POST', '/admin/directory/bulk', { action: 'disable', filter: GOA, expect: 3 })).status, 409);
    assert.strictEqual((await call('POST', '/admin/directory/bulk', { action: 'delete', filter: GOA })).status, 400);
    assert.strictEqual((await list({ ...GOA, status: 'off' })).body.total, 0);
  });
  await check('a state can be switched off and on; switched off it is never offered', async () => {
    const total = (await list(GOA)).body.total;
    const off = await call('POST', '/admin/directory/bulk', { action: 'disable', filter: GOA, expect: total });
    assert.strictEqual(off.body.changed, total);
    assert.strictEqual((await list({ ...GOA, status: 'off' })).body.total, total);
    const one = (await list(GOA)).body.hospitals[0];
    assert.strictEqual(directory.getActive(one.hospital_id), null);
    assert.ok(!directory.nearbyReliable(15.49, 73.82, 20, {}).some(h => h.state === 'Goa'));
    assert.strictEqual((await call('POST', '/admin/directory/bulk', { action: 'enable', filter: GOA, expect: total })).body.changed, total);
  });
  await check('logins are made for a chosen district, never for more than 500 at once', async () => {
    const many = await call('POST', '/admin/accounts/activation-codes', { filter: { state: 'Karnataka' } });
    assert.strictEqual(many.status, 400, many.text); assert.strictEqual(many.body.reason, 'TOO_MANY');
    assert.strictEqual((await call('POST', '/admin/accounts/activation-codes', {})).status, 400);
    const small = tree.find(s => s.name === 'Karnataka').districts.slice().sort((a, b) => a.total - b.total)[0];
    const r = await call('POST', '/admin/accounts/activation-codes', { filter: { state: 'Karnataka', district: small.name }, expect: small.total });
    /* Those whose place is only an estimate are left out, and counted. */
    assert.strictEqual(r.body.created.length + r.body.unplaced, small.total, r.text);
    assert.strictEqual((await list({ state: 'Karnataka', district: small.name, login: 'any' })).body.total, r.body.created.length);
  });

  console.log('\nSafety');
  await check('only administrators', async () => {
    for (const [m, p] of [['GET', '/admin/directory'], ['GET', '/admin/directory/tree'], ['GET', '/admin/directory.csv'], ['POST', '/admin/directory/bulk'], ['POST', '/admin/directory'], ['PUT', '/admin/directory/' + VICTORIA]]) {
      assert.strictEqual((await call(m, p, m === 'GET' ? undefined : {}, null)).status, 401, m + ' ' + p);
    }
  });
  await check('the export has every row and no formulas', async () => {
    await call('PUT', '/admin/directory/' + VICTORIA, { address: '=HYPERLINK("http://x","y")' });
    const r = await call('GET', '/admin/directory.csv?state=Karnataka&district=Bengaluru+Urban');
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.strictEqual(r.text.trim().split('\r\n').length - 1, (await list({ state: 'Karnataka', district: 'Bengaluru Urban' })).body.total);
    assert.ok(r.text.indexOf("'=HYPERLINK") !== -1); assert.ok(!/(^|,)"?=/m.test(r.text));
  });
  await check('edits, additions and bulk changes are in the audit log', async () => {
    const types = new Set((await call('GET', '/admin/audit?limit=200')).body.events.map(e => e.event_type));
    for (const t of ['HOSPITAL_EDITED', 'HOSPITAL_ADDED', 'HOSPITALS_DISABLED', 'HOSPITALS_ENABLED', 'DIRECTORY_EXPORTED']) assert.ok(types.has(t), t);
  });

  console.log(`\n${passed} ok / ${failed} fail`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
