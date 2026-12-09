/* ============================================================================
   Phone and browser alerts for ER desks (Web Push), end to end on the memory
   store. The push services themselves are replaced by a recorder, so nothing
   leaves this machine.

   Run:  node tests/push.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
process.env.PORT = process.env.TEST_PORT_PUSH || '5143';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'push-test-password';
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
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const PW = 'push-test-password';
const signIn = async (u) => (await call('POST', '/auth/login', { username: u, password: PW, site: 'desk' })).body.token;
const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fakeSubscription(host) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { endpoint: 'https://' + (host || 'fcm.googleapis.com') + '/fcm/send/' + crypto.randomBytes(16).toString('hex'),
    keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(crypto.randomBytes(16)) } };
}
const sent = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const ORIGIN = { lat: 12.9166, lng: 77.6050, accuracy_m: 15 };

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  let failNext = null;
  push.setSender(async (sub, payload, options) => {
    if (failNext && sub.endpoint === failNext.endpoint) { const e = new Error('gone'); e.statusCode = failNext.status; failNext = null; throw e; }
    sent.push({ endpoint: sub.endpoint, msg: JSON.parse(payload), options });
  });
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815');
  assert.ok(A && B, 'sign-ins');
  const all = fakeSubscription(), trauma = fakeSubscription('updates.push.services.mozilla.com');
  const ist = -330;

  await check('only real browser push services are accepted (no arbitrary URLs)', async () => {
    const bad = [
      Object.assign(fakeSubscription(), { endpoint: 'http://fcm.googleapis.com/fcm/send/x' }),
      Object.assign(fakeSubscription(), { endpoint: 'https://169.254.169.254/latest/meta-data' }),
      Object.assign(fakeSubscription(), { endpoint: 'https://evil.example/fcm.googleapis.com' }),
      { endpoint: fakeSubscription().endpoint, keys: {} },
    ];
    for (const s of bad) assert.strictEqual((await call('POST', '/desk/push', { subscription: s }, A)).status, 400, s.endpoint);
    assert.strictEqual((await call('POST', '/desk/push', { subscription: fakeSubscription() })).status, 401, 'needs a desk sign-in');
  });

  await check('a desk gets the public key and adds devices with their own filter', async () => {
    const k = await call('GET', '/desk/push', undefined, A);
    assert.strictEqual(k.status, 200); assert.ok(/^[A-Za-z0-9_-]{80,}$/.test(k.body.public_key));
    const r1 = await call('POST', '/desk/push', { subscription: all, label: 'Resus phone', filter: { tz_offset: ist } }, A);
    assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
    const r2 = await call('POST', '/desk/push', { subscription: trauma, label: 'Trauma lead', filter: { cats: ['TRAUMA'], tz_offset: ist } }, A);
    assert.strictEqual(r2.status, 200);
    const list = (await call('GET', '/desk/push', undefined, A)).body.devices;
    assert.deepStrictEqual(list.map(d => d.label).sort(), ['Resus phone', 'Trauma lead']);
    assert.strictEqual((await call('GET', '/desk/push', undefined, B)).body.devices.length, 0, 'devices are per hospital');
  });

  let c;
  await check('a new alert reaches the devices that want it (stroke: not the trauma-only phone)', async () => {
    sent.length = 0;
    c = (await call('POST', '/requests', { case_type_id: 12, age: 70, gender: 'M', vitals: { systolic_bp: 150, heart_rate: 90, spo2: 97 },
      origin: ORIGIN, broadcast_radius_km: 15, eta_minutes: 12 })).body;
    assert.ok(c.id, JSON.stringify(c));
    await wait(150);
    const mine = sent.filter(x => x.msg.case_code === c.id);
    assert.ok(mine.some(x => x.endpoint === all.endpoint && x.msg.kind === 'new'), 'resus phone alerted');
    assert.ok(!mine.some(x => x.endpoint === trauma.endpoint), 'trauma-only phone not alerted for a non-RED stroke');
    const m = mine.find(x => x.endpoint === all.endpoint).msg;
    assert.ok(/Stroke/i.test(m.title) && m.body.indexOf(c.id) !== -1, m.title + ' / ' + m.body);
  });

  await check('a RED case goes through every filter', async () => {
    sent.length = 0;
    const red = (await call('POST', '/requests', { case_type_id: 9, age: 55, gender: 'F', vitals: { systolic_bp: 70, heart_rate: 140, spo2: 82 },
      consciousness: 'Unresponsive', origin: ORIGIN, broadcast_radius_km: 15 })).body;
    await wait(150);
    const mine = sent.filter(x => x.msg.case_code === red.id);
    assert.ok(mine.some(x => x.endpoint === trauma.endpoint), 'trauma phone gets the RED cardiac arrest');
    assert.strictEqual(mine.find(x => x.endpoint === trauma.endpoint).options.urgency, 'high');
  });

  await check('quiet hours silence everything but RED', async () => {
    const now = new Date('2026-12-09T17:30:00Z'); /* 23:00 in India */
    const f = push.cleanFilter({ quiet: true, from: '22:00', to: '07:00', tz_offset: ist });
    assert.strictEqual(push.inQuiet(f, now), true);
    assert.strictEqual(push.inQuiet(f, new Date('2026-12-09T06:30:00Z')), false, '12:00 in India');
    const s = { filter: f };
    assert.strictEqual(push.wants(s, { category: 'STROKE', priority: 'AMBER' }, now), false);
    assert.strictEqual(push.wants(s, { category: 'STROKE', priority: 'RED' }, now), true);
  });

  const crew = () => ({ 'X-Crew-Token': c.crew_token });
  await check('crew messages and "patient got worse" reach the accepting hospital', async () => {
    assert.strictEqual((await call('POST', '/desk/accept/' + c.id, {}, A)).status, 200);
    sent.length = 0;
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/message', { text: '5 minutes out' }, null, crew())).status, 200);
    await wait(100);
    assert.ok(sent.some(x => x.msg.kind === 'message' && x.msg.body === '5 minutes out'), JSON.stringify(sent.map(x => x.msg.kind)));
    sent.length = 0;
    const io = require('socket.io-client');
    await new Promise((resolve, reject) => {
      const s = io(BASE, { transports: ['websocket'] });
      s.on('connect', () => s.emit('patient:update', { case_code: c.id, crew_token: c.crew_token, patient: { vitals: { systolic_bp: 80, spo2: 85 } } }, ack => { s.close(); ack && ack.success ? resolve() : reject(new Error(JSON.stringify(ack))); }));
      setTimeout(() => reject(new Error('socket timeout')), 4000);
    });
    await wait(150);
    const worse = sent.filter(x => x.msg.kind === 'worse');
    assert.ok(worse.length >= 1 && worse.some(x => x.endpoint === trauma.endpoint), '"worse" is RED, so every device gets it');
  });

  await check('"arriving in about 2 minutes" is sent once', async () => {
    sent.length = 0;
    const at = () => new Date().toISOString();
    /* St John's is at about 12.9302, 77.6215 in the demo directory. */
    await call('POST', '/requests/' + c.id + '/position', { lat: 12.9290, lng: 77.6205, accuracy_m: 10, at: at() }, null, crew());
    await wait(1200);
    await call('POST', '/requests/' + c.id + '/position', { lat: 12.9296, lng: 77.6210, accuracy_m: 10, at: at() }, null, crew());
    await wait(150);
    const arr = sent.filter(x => x.msg.kind === 'arriving' && x.endpoint === all.endpoint);
    assert.strictEqual(arr.length, 1, JSON.stringify(sent.map(x => x.msg.kind)));
    assert.ok(/Arriving in about/.test(arr[0].msg.title));
  });

  await check('a device the push service reports gone is removed', async () => {
    failNext = { endpoint: all.endpoint, status: 410 };
    const t = await call('POST', '/desk/push/test', { endpoint: all.endpoint }, A);
    assert.strictEqual(t.status, 409); /* not 502: the desk reads 5xx as a sleeping server */
    assert.ok(!(await call('GET', '/desk/push', undefined, A)).body.devices.some(d => d.label === 'Resus phone'));
  });

  await check('another hospital cannot remove or test our devices; we can', async () => {
    const id = (await call('GET', '/desk/push', undefined, A)).body.devices[0].id;
    assert.strictEqual((await call('DELETE', '/desk/push/' + id, undefined, B)).status, 404);
    assert.strictEqual((await call('POST', '/desk/push/test', { device: id }, B)).status, 404);
    sent.length = 0;
    assert.strictEqual((await call('POST', '/desk/push/test', { device: id }, A)).status, 200);
    assert.strictEqual(sent[0].msg.kind, 'test');
    assert.strictEqual((await call('PUT', '/desk/push/filter', { endpoint: trauma.endpoint, filter: { cats: ['STROKE'], tz_offset: ist } }, A)).status, 200);
    assert.strictEqual((await call('POST', '/desk/push/remove', { endpoint: trauma.endpoint }, A)).status, 200);
    assert.strictEqual((await call('GET', '/desk/push', undefined, A)).body.devices.length, 0);
  });

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  server.close(); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
