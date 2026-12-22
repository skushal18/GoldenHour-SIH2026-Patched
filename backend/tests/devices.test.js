/* ============================================================================
   Approved devices for ER desks, end to end, memory store.

     - with a hospital's switch off, desks work as before and their PCs are
       only listed; switching on warns about the ones it would stop
     - with it on: a new PC waits with the right password, is approved once,
       then opens; an unknown, refused or removed PC never does
     - a sign-in token copied to another PC is refused, over HTTP and on the
       live channel; removing a PC closes its open desk at once
     - other hospitals, ambulances and administrators are not affected
     - every decision is in the audit log

   Run:  node tests/devices.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { io: ioClient } = require('socket.io-client');
process.env.PORT = process.env.TEST_PORT_DEVICES || '5139';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'devices-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const PW = 'devices-test-password', USER = 'er.john-s.12179', OTHER = 'er.bowring-lady.12815', HID = 12179;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, token, proof) {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (proof) headers['x-goldenhour-device'] = proof;
  const r = await fetch(BASE + '/api/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
/* A PC as the pages behave: its own key, a signed challenge at sign-in and a
   proof with every request. */
class Pc {
  constructor(name, kind) { this.name = name; this.kind = kind || 'program'; Object.assign(this, crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })); this.jwk = this.publicKey.export({ format: 'jwk' }); }
  sign(text) { return crypto.sign('sha256', Buffer.from(text), { key: this.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'); }
  async identity(challenge) {
    const c = challenge || (await call('GET', '/auth/device/challenge')).body.challenge;
    return { key: this.jwk, kind: this.kind, name: this.name, challenge: c, sig: this.sign('goldenhour-device-v1\n' + c) };
  }
  proof(at) { const t = at || Date.now(); return t + '.' + this.sign('goldenhour-proof-v1\n' + this.id + '\n' + t); }
  async login(user, extra) {
    const r = await call('POST', '/auth/login', Object.assign({ username: user || USER, password: PW, site: 'desk', device: await this.identity() }, extra));
    this.id = r.body.device_id; this.token = r.body.token; this.ticket = r.body.device_ticket;
    return r;
  }
  get(path) { return call('GET', path || '/desk/queue', undefined, this.token, this.proof()); }
  wait() { return call('POST', '/auth/device/wait', { device_ticket: this.ticket }, null, this.proof()); }
}
const plain = (user) => call('POST', '/auth/login', { username: user || USER, password: PW, site: 'desk' });
function live(token, proof) {
  return new Promise(resolve => {
    const s = ioClient(BASE, { transports: ['websocket'], reconnection: false, query: { role: 'hospital' }, auth: { token, device: proof } });
    s.on('hospital:identity', () => resolve({ socket: s }));
    s.on('hospital:rejected', d => resolve({ socket: s, rejected: d }));
  });
}

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const admin = (await call('POST', '/auth/login', { username: 'admin', password: PW, site: 'admin' })).body.token;
  const asAdmin = (method, path, body) => call(method, '/admin' + path, body, admin);
  const list = async () => (await asAdmin('GET', '/devices')).body;
  const front = new Pc('ER-FRONT'), back = new Pc('ER-BACK'), old = (await plain()).body.token;

  await check('switch off: a desk opens as before, and its PC is listed', async () => {
    const r = await front.login();
    assert.strictEqual(r.status, 200); assert.ok(front.id);
    assert.strictEqual((await call('GET', '/desk/queue', undefined, front.token)).status, 200);
    const d = (await list()).devices;
    assert.strictEqual(d.length, 1);
    assert.deepStrictEqual([d[0].name, d[0].kind, d[0].status, d[0].blocked, d[0].hospital_id], ['ER-FRONT', 'program', 'PENDING', false, HID]);
  });
  await check('every hospital with a login has a switch, and it is off', async () => {
    const h = (await list()).hospitals;
    assert.ok(h.length >= 2 && h.every(x => x.required === false && x.hospital));
  });
  await check('switching on warns which working PCs would stop', async () => {
    const r = await asAdmin('PUT', '/devices/switch/' + HID, { required: true });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.reason, 'WOULD_LOCK_OUT');
    assert.deepStrictEqual(r.body.devices.map(d => d.name), ['ER-FRONT']);
    assert.strictEqual((await front.get()).status, 200);
  });
  await check('"approve these and switch on" keeps the open desk working', async () => {
    const r = await asAdmin('PUT', '/devices/switch/' + HID, { required: true, approve_waiting: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await front.get()).status, 200);
  });
  await check('a session with no device identity is asked to sign in again', async () => {
    const r = await call('GET', '/desk/queue', undefined, old);
    assert.strictEqual(r.status, 401); assert.strictEqual(r.body.reason, 'DEVICE_REQUIRED');
    const again = await plain();
    assert.strictEqual(again.status, 403); assert.strictEqual(again.body.reason, 'DEVICE_UNSUPPORTED'); assert.ok(!again.body.token);
  });
  await check('a new PC with the right password waits, and gets no session', async () => {
    const r = await back.login();
    assert.strictEqual(r.status, 403); assert.strictEqual(r.body.reason, 'DEVICE_PENDING');
    assert.ok(!r.body.token && r.body.device_ticket); assert.strictEqual(r.body.device.name, 'ER-BACK');
    assert.strictEqual((await call('GET', '/desk/queue', undefined, back.ticket, back.proof())).status, 401);
    const w = await back.wait();
    assert.strictEqual(w.status, 403); assert.strictEqual(w.body.reason, 'DEVICE_PENDING');
    assert.strictEqual((await list()).waiting, 1);
  });
  await check('a wrong password never puts a PC on the list', async () => {
    const x = new Pc('GUESSER');
    assert.strictEqual((await x.login(USER, { password: 'not-the-password' })).status, 401);
    assert.ok(!(await list()).devices.some(d => d.name === 'GUESSER'));
  });
  await check('approved once: the waiting PC opens by itself, and signs in again without asking', async () => {
    assert.strictEqual((await asAdmin('POST', '/devices/' + back.id + '/approve')).status, 200);
    const w = await back.wait();
    assert.strictEqual(w.status, 200); back.token = w.body.token;
    assert.strictEqual((await back.get()).status, 200);
    assert.strictEqual((await back.login()).status, 200);
  });
  await check('a ticket cannot be used from another PC', async () => {
    const thief = new Pc('THIEF'); thief.id = back.id;
    const c = new Pc('THIRD'); await c.login(); thief.ticket = c.ticket;
    assert.ok(thief.ticket);
    await asAdmin('POST', '/devices/' + c.id + '/approve'); thief.id = c.id;
    const w = await thief.wait();
    assert.strictEqual(w.status, 403); assert.strictEqual(w.body.reason, 'DEVICE_PROOF');
  });
  await check('a copied token is refused without the PC\'s own signature', async () => {
    const r = await call('GET', '/desk/queue', undefined, front.token);
    assert.strictEqual(r.status, 403); assert.strictEqual(r.body.reason, 'DEVICE_PROOF'); assert.ok(r.body.now);
    assert.strictEqual((await call('GET', '/desk/queue', undefined, front.token, back.proof())).status, 403);
    assert.strictEqual((await call('GET', '/desk/queue', undefined, front.token, front.proof(Date.now() - 11 * 60000))).status, 403);
    assert.strictEqual((await live(front.token)).rejected.reason, 'DEVICE_PROOF');
    assert.strictEqual((await live(front.token, back.proof())).rejected.reason, 'DEVICE_PROOF');
  });
  await check('a challenge works once, and a forged signature never', async () => {
    const info = await front.identity(), body = { username: USER, password: PW, site: 'desk', device: info };
    assert.strictEqual((await call('POST', '/auth/login', body)).status, 200);
    assert.strictEqual((await call('POST', '/auth/login', body)).body.reason, 'DEVICE_PROOF');
    const forged = Object.assign(await back.identity(), { key: front.jwk });
    assert.strictEqual((await call('POST', '/auth/login', Object.assign({}, body, { device: forged }))).body.reason, 'DEVICE_PROOF');
    const made = Date.now().toString(36) + '.abc.def';
    assert.strictEqual((await call('POST', '/auth/login', Object.assign({}, body, { device: await front.identity(made) }))).body.reason, 'DEVICE_PROOF');
  });
  await check('removing a PC closes its open desk at once and refuses it afterwards', async () => {
    const l = await live(front.token, front.proof());
    assert.ok(!l.rejected);
    const closed = new Promise((res, rej) => { l.socket.on('hospital:rejected', res); setTimeout(() => rej(new Error('still open')), 2000); });
    const stays = await live(back.token, back.proof());
    assert.strictEqual((await asAdmin('POST', '/devices/' + front.id + '/remove')).status, 200);
    assert.strictEqual((await closed).reason, 'DEVICE_REMOVED');
    assert.strictEqual(stays.socket.connected, true); stays.socket.close();
    const r = await front.get();
    assert.strictEqual(r.status, 401); assert.strictEqual(r.body.reason, 'DEVICE_REMOVED');
    const again = await front.login();
    assert.strictEqual(again.status, 403); assert.strictEqual(again.body.reason, 'DEVICE_REMOVED'); assert.ok(!again.body.device_ticket);
  });
  await check('a refused PC is refused, and can be approved later', async () => {
    const x = new Pc('SPARE'); await x.login();
    await asAdmin('POST', '/devices/' + x.id + '/refuse');
    assert.strictEqual((await x.wait()).body.reason, 'DEVICE_REFUSED');
    await asAdmin('POST', '/devices/' + x.id + '/approve');
    assert.strictEqual((await x.wait()).status, 200);
  });
  await check('the browser version follows the same rule', async () => {
    const b = new Pc(null, 'browser');
    const r = await b.login();
    assert.strictEqual(r.body.reason, 'DEVICE_PENDING');
    assert.strictEqual((await list()).devices.find(d => d.device_id === b.id).name, 'Chrome on Windows');
  });
  await check('a new password keeps the same PC', async () => {
    const next = 'devices-second-password';
    const r = await call('POST', '/auth/change-password', { current_password: PW, new_password: next }, back.token, back.proof());
    assert.strictEqual(r.status, 200); back.token = r.body.token;
    assert.strictEqual((await back.get()).status, 200);
    const e = await call('POST', '/auth/change-password', { current_password: next, new_password: PW }, back.token, back.proof());
    back.token = e.body.token;
  });
  await check('another hospital is not affected, and the same PC there is a separate decision', async () => {
    assert.strictEqual((await plain(OTHER)).status, 200);
    const first = back.id;
    const twin = Object.assign(new Pc('ER-BACK'), { privateKey: back.privateKey, jwk: back.jwk });
    assert.strictEqual((await twin.login(OTHER)).status, 200);
    assert.notStrictEqual(twin.id, first);
    assert.strictEqual((await call('GET', '/desk/queue', undefined, twin.token)).status, 200);
  });
  await check('ambulances and administrators need no approved device', async () => {
    assert.strictEqual((await asAdmin('GET', '/accounts')).status, 200);
    assert.notStrictEqual((await call('GET', '/hospitals/nearby?lat=12.93&lng=77.62')).status, 401);
  });
  await check('rename; only an administrator may manage devices', async () => {
    const r = await asAdmin('PUT', '/devices/' + back.id, { name: '  Triage \u0007 desk ' });
    assert.strictEqual(r.body.device.name, 'Triage desk');
    assert.strictEqual((await call('GET', '/admin/devices', undefined, back.token, back.proof())).status, 403);
    assert.strictEqual((await call('POST', '/admin/devices/' + front.id + '/approve', {}, back.token, back.proof())).status, 403);
  });
  await check('phone alerts stop for a removed PC, and for unknown ones while the switch is on', async () => {
    const push = require('../src/services/pushService');
    const sent = [];
    push.setSender(async s => { sent.push(s.endpoint); });
    const sub = n => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } });
    const c = new Pc('PHONE', 'browser'); await c.login(); await asAdmin('POST', '/devices/' + c.id + '/approve');
    c.token = (await c.wait()).body.token;
    assert.strictEqual((await call('POST', '/desk/push', { subscription: sub('known'), label: 'p' }, c.token, c.proof())).status, 200);
    await push.subscribe(HID, USER, sub('unknown'), {});
    await push.notifyHospital(HID, { kind: 'new', priority: 'RED', title: 't' });
    assert.deepStrictEqual(sent.map(e => e.split('/').pop()), ['known']);
    await asAdmin('POST', '/devices/' + c.id + '/remove'); sent.length = 0;
    await push.notifyHospital(HID, { kind: 'new', priority: 'RED', title: 't' });
    assert.strictEqual(sent.length, 0);
  });
  await check('switching off lets new PCs in again, but not a removed one', async () => {
    assert.strictEqual((await asAdmin('PUT', '/devices/switch/' + HID, { required: false })).status, 200);
    assert.strictEqual((await new Pc('NEW').login()).status, 200);
    assert.strictEqual((await plain()).status, 200);
    assert.strictEqual((await front.login()).body.reason, 'DEVICE_REMOVED');
  });
  await check('switching on closes open desks of PCs nobody approved', async () => {
    const x = new Pc('LATE'); await x.login();
    const l = await live(x.token, x.proof());
    const closed = new Promise((res, rej) => { l.socket.on('hospital:rejected', res); setTimeout(() => rej(new Error('still open')), 2000); });
    assert.strictEqual((await asAdmin('PUT', '/devices/switch/' + HID, { required: true, confirm: true })).status, 200);
    assert.strictEqual((await closed).reason, 'DEVICE_PENDING');
    assert.strictEqual((await x.get()).body.reason, 'DEVICE_PENDING');
  });
  await check('the audit log has every wait, approval, refusal, removal and switch', async () => {
    const ev = (await asAdmin('GET', '/audit?limit=500')).body.events;
    for (const t of ['DEVICE_SEEN', 'DEVICE_WAITING', 'DEVICE_APPROVED', 'DEVICE_REFUSED', 'DEVICE_REMOVED', 'DEVICE_BLOCKED', 'DEVICE_RENAMED', 'DEVICES_ONLY_ON', 'DEVICES_ONLY_OFF']) {
      assert.ok(ev.some(e => e.event_type === t), 'no ' + t);
    }
    const r = ev.find(e => e.event_type === 'DEVICE_REMOVED' && e.event_data.device === 'ER-FRONT').event_data;
    assert.strictEqual(r.by, 'admin'); assert.strictEqual(r.hospital_id, HID);
  });

  console.log(`\n${failed ? "FAIL" : "PASS"} — ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
