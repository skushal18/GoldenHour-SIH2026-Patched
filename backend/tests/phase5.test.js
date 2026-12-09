/* ============================================================================
   v10 Phase 5, end to end on the memory store:
     - automatic bed counts: integration keys, FHIR R4 (Location beds,
       MeasureReport), HL7 v2 ADT^A20 with an ACK, the desk sees the source
     - video calls: short-lived TURN credentials, and call signalling between
       the accepting desk and the crew over Socket.IO (others refused)

   Run:  node tests/phase5.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
process.env.PORT = process.env.TEST_PORT_PHASE5 || '5150';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'phase5-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';
process.env.TURN_HOST = '203.0.113.7';
process.env.TURN_SECRET = 'phase5-turn-secret';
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
  const type = r.headers.get('content-type') || '';
  if (type.indexOf('application/pdf') !== -1) return { status: r.status, pdf: Buffer.from(await r.arrayBuffer()), sha: r.headers.get('x-content-sha256') };
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const PW = 'phase5-test-password';
const crypto = require('crypto');
const { io: ioc } = require('socket.io-client');
const signIn = async (u, site) => (await call('POST', '/auth/login', { username: u, password: PW, site: site || 'desk' })).body.token;
async function post(path, body, key, type) {
  const r = await fetch(BASE + '/api/v1' + path, { method: 'POST', headers: Object.assign({ 'Content-Type': type || 'application/fhir+json' }, key ? { Authorization: 'Bearer ' + key } : {}), body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: r.status, json, text };
}
const bed = (id, status, type) => ({ resource: { resourceType: 'Location', id, name: 'Bed ' + id, physicalType: { coding: [{ code: 'bd' }] },
  type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode', code: type || 'ER' }] }], operationalStatus: { code: status } } });
const waitFor = (sock, ev, pred) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for ' + ev)), 3000); sock.on(ev, m => { if (!pred || pred(m)) { clearTimeout(t); res(m); } }); });

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815'), ADMIN = await signIn('admin', 'admin');
  assert.ok(A && B && ADMIN, 'sign-ins');
  let key, keyId;

  await check('the administrator issues a hospital an integration key, shown once', async () => {
    assert.strictEqual((await call('POST', '/admin/integrations', { hospital_id: 999999 }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/integrations', { hospital_id: 12179 }, A)).status, 403);
    const r = await call('POST', '/admin/integrations', { hospital_id: 12179, label: 'eHospital HIS' }, ADMIN);
    assert.strictEqual(r.status, 200); assert.ok(/^ghk_[A-Za-z0-9_-]{30,}$/.test(r.body.key)); key = r.body.key; keyId = r.body.integration.id;
    const list = (await call('GET', '/admin/integrations', undefined, ADMIN)).body;
    assert.ok(!JSON.stringify(list).includes(key), 'the key is never listed again');
    assert.strictEqual(list.integrations[0].hospital_name, "St John's Medical College Hospital");
  });

  await check('FHIR: a bundle of emergency beds sets free resus bays; other wards are ignored', async () => {
    assert.strictEqual((await post('/integrations/fhir', { resourceType: 'Bundle' })).status, 401);
    assert.strictEqual((await post('/integrations/fhir', { resourceType: 'Bundle' }, 'ghk_' + 'x'.repeat(32))).status, 401);
    const r = await post('/integrations/fhir', { resourceType: 'Bundle', type: 'collection', entry: [bed('ER-1', 'U'), bed('ER-2', 'O'), bed('ER-3', 'U'), bed('ICU-1', 'U', 'ICU'), bed('ER-4', 'C')] }, key);
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.capacity.resus_bays_available, 2); assert.strictEqual(r.json.capacity.source, 'fhir');
  });

  await check('FHIR: a MeasureReport with GoldenHour codes, and SANER ventilator counts', async () => {
    const g = (code, v) => ({ code: { coding: [{ system: 'https://goldenhour.health/fhir/capacity', code }] }, measureScore: { value: v } });
    const r = await post('/integrations/fhir', { resourceType: 'MeasureReport', status: 'complete', group: [g('resus-beds-available', 5), g('ct-available', 0), g('diversion', 0)] }, key);
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.capacity.resus_bays_available, 5); assert.strictEqual(r.json.capacity.ct_available, false);
    const saner = { resourceType: 'MeasureReport', group: [{ code: { coding: [{ code: 'numVent' }] }, population: [{ count: 9 }] }, { code: { coding: [{ code: 'numVentUse' }] }, population: [{ count: 6 }] }] };
    const s = await post('/integrations/fhir', saner, key);
    assert.strictEqual(s.status, 200); assert.strictEqual(s.json.capacity.ventilators_available, 3); assert.strictEqual(s.json.capacity.resus_bays_available, 5, 'untouched fields kept');
    const bad = await post('/integrations/fhir', { resourceType: 'Patient' }, key);
    assert.strictEqual(bad.status, 422); assert.strictEqual(bad.json.resourceType, 'OperationOutcome');
  });

  await check('HL7 v2: ADT^A20 bed status updates are kept per bed and answered with an ACK', async () => {
    const msg = (id, bedLoc, status) => ['MSH|^~\\&|HIS|STJOHNS|GOLDENHOUR|GH|20261209153000||ADT^A20|' + id + '|P|2.5', 'EVN|A20|20261209153000', 'NPU|' + bedLoc + '|' + status].join('\r');
    let r = await post('/integrations/hl7', msg('M1', 'ED^R1^1', 'U'), key, 'text/plain');
    assert.ok(/^MSH\|\^~\\&\|GOLDENHOUR/.test(r.text) && /\rMSA\|AA\|M1\|/.test(r.text), r.text);
    await post('/integrations/hl7', msg('M2', 'ED^R1^2', 'U'), key, 'text/plain');
    await post('/integrations/hl7', msg('M3', 'ED^R1^3', 'O'), key, 'text/plain');
    await post('/integrations/hl7', msg('M4', 'WARD7^R2^1', 'U'), key, 'text/plain');
    r = await post('/integrations/hl7', msg('M5', 'ED^R1^1', 'O'), key, 'text/plain');
    assert.ok(/MSA\|AA\|M5\|Free resus beds: 1/.test(r.text), r.text);
    const wrong = await post('/integrations/hl7', msg('M6', 'ED^R1^1', 'U').replace('ADT^A20', 'ADT^A01'), key, 'text/plain');
    assert.ok(/MSA\|AE\|M6\|/.test(wrong.text), wrong.text);
    const desk = (await call('GET', '/desk/capacity', undefined, A)).body;
    const cap = desk.capacity || desk;
    assert.strictEqual(cap.resus_bays_available, 1); assert.strictEqual(cap.source, 'hl7');
    const last = (await call('GET', '/admin/integrations', undefined, ADMIN)).body.integrations[0].last_result;
    assert.strictEqual(last.ok, false, 'the last message (ADT^A01) was refused'); assert.match(last.error, /A20/);
  });

  await check('a revoked key stops working', async () => {
    assert.strictEqual((await call('DELETE', '/admin/integrations/' + keyId, undefined, ADMIN)).status, 200);
    assert.strictEqual((await post('/integrations/fhir', { resourceType: 'MeasureReport', group: [] }, key)).status, 401);
  });

  const c = (await call('POST', '/requests', { case_type_id: 1, age: 30, gender: 'M', vitals: { heart_rate: 120 }, origin: { lat: 12.9166, lng: 77.6050, accuracy_m: 10 }, broadcast_radius_km: 15 })).body;
  const crew = { 'X-Crew-Token': c.crew_token };
  assert.strictEqual((await call('POST', '/desk/accept/' + c.id, {}, A)).status, 200);

  await check('relay credentials: short-lived HMAC for the desk and the crew; nobody else', async () => {
    const d = (await call('GET', '/desk/ice', undefined, A)).body;
    assert.strictEqual(d.relay, true);
    const turn = d.iceServers.find(s => s.username);
    assert.ok(turn.urls.some(u => u === 'turn:203.0.113.7:3478?transport=udp'));
    const [exp, tag] = turn.username.split(':');
    assert.ok(Number(exp) > Date.now() / 1000 + 3000 && tag === 'desk-12179');
    assert.strictEqual(turn.credential, crypto.createHmac('sha1', 'phase5-turn-secret').update(turn.username).digest('base64'));
    const cr = await call('GET', '/requests/' + c.id + '/ice', undefined, null, crew);
    assert.strictEqual(cr.status, 200); assert.ok(cr.body.iceServers[1].username.endsWith(':crew-' + c.id.replace(/[^A-Za-z0-9_-]/g, '')));
    assert.strictEqual((await call('GET', '/requests/' + c.id + '/ice')).status, 404);
    assert.strictEqual((await call('GET', '/desk/ice')).status, 401);
  });

  await check('call signalling: the accepting desk and the crew reach each other; another hospital and a wrong token cannot', async () => {
    const desk = ioc(BASE, { transports: ['websocket'], query: { role: 'hospital' }, auth: { token: A }, forceNew: true });
    const other = ioc(BASE, { transports: ['websocket'], query: { role: 'hospital' }, auth: { token: B }, forceNew: true });
    const amb = ioc(BASE, { transports: ['websocket'], forceNew: true });
    try {
      await Promise.all([waitFor(desk, 'hospital:identity'), waitFor(other, 'hospital:identity'), new Promise(r => amb.on('connect', r))]);
      await new Promise(r => amb.emit('case:follow', { case_code: c.id, crew_token: c.crew_token }, r));
      const ringing = waitFor(amb, 'call:signal', m => m.type === 'invite');
      const ack = await new Promise(r => desk.emit('call:signal', { case_code: c.id, call_id: 'call-abc123', type: 'invite', data: { video: true } }, r));
      assert.strictEqual(ack.success, true, JSON.stringify(ack));
      const inv = await ringing;
      assert.strictEqual(inv.from, 'desk'); assert.strictEqual(inv.call_id, 'call-abc123'); assert.match(inv.hospital_name, /St John/);
      const accepted = waitFor(desk, 'call:signal', m => m.type === 'accept');
      await new Promise(r => amb.emit('call:signal', { case_code: c.id, crew_token: c.crew_token, call_id: 'call-abc123', type: 'accept', data: {} }, r));
      assert.strictEqual((await accepted).from, 'crew');
      const nope = await new Promise(r => other.emit('call:signal', { case_code: c.id, call_id: 'call-abc123', type: 'invite' }, r));
      assert.strictEqual(nope.success, false); assert.strictEqual(nope.reason, 'NOT_YOURS');
      const bad = await new Promise(r => amb.emit('call:signal', { case_code: c.id, crew_token: 'wrong', call_id: 'call-abc123', type: 'offer', data: { sdp: 'x' } }, r));
      assert.strictEqual(bad.success, false);
      const junk = await new Promise(r => desk.emit('call:signal', { case_code: c.id, call_id: 'call-abc123', type: 'exec', data: {} }, r));
      assert.strictEqual(junk.reason, 'BAD_TYPE');
      const t = (await call('GET', '/admin/cases/' + c.id + '/timeline', undefined, ADMIN)).body;
      assert.ok(t.steps.some(s => /Video call started/.test(s.text)), JSON.stringify(t.steps.map(s => s.text)));
    } finally { desk.close(); other.close(); amb.close(); }
  });

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  server.close(); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
