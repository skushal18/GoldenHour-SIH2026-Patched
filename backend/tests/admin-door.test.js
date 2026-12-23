/* ============================================================================
   Administration only through the private door (Tailscale), memory store.
     - ADMIN_PRIVATE=on: pages, API, sign-in and any administrator session are
       refused at the public door and work at the private one
     - no header can turn a public request into a private one
     - an administrator's name is not revealed or lockable from outside
     - ER desks, ambulances and the police page are not affected
     - the emergency opening lets administrators in, is audited, and ends
   Run:  node tests/admin-door.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PUB = process.env.TEST_PORT_DOOR || '5151', PRIV = String(Number(PUB) + 1);
const FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-door-')), 'open-until');
Object.assign(process.env, {
  PORT: PUB, ADMIN_PRIVATE_PORT: PRIV, ADMIN_PRIVATE: 'on', ADMIN_EMERGENCY_FILE: FILE, PUBLIC_URL: 'https://public.example/',
  DB_DRIVER: 'memory', DESK_AUTH: 'jwt', DEMO_SEED: 'false', SUPER_ADMIN_USERNAME: 'root.admin', SUPER_ADMIN_PASSWORD: 'correct horse battery staple',
  BCRYPT_ROUNDS: '4', HACKATHON_MODE: 'false', ADMIN_MFA: 'off', TRUST_PROXY: '2',
});
if (!process.argv.includes('--memory')) process.argv.push('--memory');
const { server } = require('../src/server');

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(port, method, url, body, token, extra) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, extra);
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers, redirect: 'manual', body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = {}; try { json = JSON.parse(text); } catch (_) {}
  return { status: r.status, body: json, text };
}
const OLD = 'correct horse battery staple', NEW = 'a much better passphrase';
const login = (port, u, p, site) => call(port, 'POST', '/api/v1/auth/login', Object.assign({ username: u, password: p }, site ? { site } : {}));
const open = seconds => fs.writeFileSync(FILE, String(Math.floor(Date.now() / 1000) + seconds));

async function main() {
  await new Promise(r => (server.listening ? r() : server.once('listening', r)));
  await new Promise(r => setTimeout(r, 200));

  console.log('\nPrivate door');
  let r = await login(PRIV, 'root.admin', OLD, 'admin'), token = r.body.token;
  await check('an administrator signs in', () => assert.strictEqual(r.status, 200));
  token = (await call(PRIV, 'POST', '/api/v1/auth/change-password', { current_password: OLD, new_password: NEW }, token)).body.token;
  await check('the console and its requests work', async () => {
    assert.match((await call(PRIV, 'GET', '/admin/')).text, /viewAdmin/);
    assert.strictEqual((await call(PRIV, 'GET', '/api/v1/admin/accounts', null, token)).status, 200);
  });
  await check('the console knows the public address for hospitals', async () => assert.match((await call(PRIV, 'GET', '/admin/address.js')).text, /"https:\/\/public\.example"/));

  console.log('\nPublic door');
  await check('/admin/ says "Connect to Tailscale" and shows no console', async () => {
    for (const u of ['/admin', '/admin/', '/admin/index.html']) { const p = await call(PUB, 'GET', u); assert.strictEqual(p.status, 403, u); assert.match(p.text, /Connect to Tailscale/); assert.ok(!/viewAdmin/.test(p.text)); }
  });
  await check('no console file is handed out, however it is spelled', async () => {
    for (const u of ['/admin/admin.js', '/admin/admin-ops.js', '/ADMIN/admin.js', '/admin/report.html', '/admin/%61dmin.js', '//admin/admin.js', '/hospital/..%2fadmin/admin.js', '/admin/address.js']) {
      const p = await call(PUB, 'GET', u); assert.ok(p.status >= 400, u + ' → ' + p.status);
    }
  });
  await check('every admin request is refused, even with a valid session', async () => {
    for (const u of ['/api/v1/admin/accounts', '/API/V1/ADMIN/accounts', '/api/v1/admin/', '/api/v1/auth/me']) {
      const p = await call(PUB, 'GET', u, null, token); assert.strictEqual(p.status, 403, u); assert.strictEqual(p.body.reason, 'ADMIN_PRIVATE', u);
    }
  });
  await check('headers cannot fake the private door', async () => {
    const p = await call(PUB, 'GET', '/api/v1/admin/accounts', null, token, { 'X-Forwarded-For': '100.64.0.1', 'X-Forwarded-Host': 'gh.example.ts.net', 'Tailscale-User-Login': 'a@b.c', 'X-Real-IP': '127.0.0.1' });
    assert.strictEqual(p.status, 403);
  });
  await check('administrator sign-in is refused', async () => {
    const p = await login(PUB, 'root.admin', NEW, 'admin'); assert.strictEqual(p.status, 403); assert.strictEqual(p.body.reason, 'ADMIN_PRIVATE'); assert.ok(!p.body.token);
  });
  await check('through the ER desk form, the right password looks like an unknown name', async () => {
    const right = await login(PUB, 'root.admin', NEW), none = await login(PUB, 'nobody.here', NEW);
    assert.deepStrictEqual([right.status, right.body], [none.status, none.body]); assert.strictEqual(right.status, 401);
  });
  await check('wrong passwords from outside cannot lock the administrator out', async () => {
    for (let i = 0; i < 7; i++) await login(PUB, 'root.admin', 'wrong ' + i);
    assert.strictEqual((await login(PRIV, 'root.admin', NEW, 'admin')).status, 200);
  });
  await check('ER desk, ambulance, police and start pages still open', async () => {
    for (const u of ['/', '/hospital/', '/ambulance/', '/corridor/', '/health', '/door/starting.html']) assert.strictEqual((await call(PUB, 'GET', u)).status, 200, u);
  });
  await check('an ER desk signs in at the public door', async () => {
    const id = (await call(PRIV, 'GET', '/api/v1/admin/directory?q=victoria%20hospital&state=Karnataka', null, token)).body.hospitals[0].hospital_id;
    assert.strictEqual((await call(PRIV, 'PUT', '/api/v1/admin/directory/' + id, { lat: 12.9634, lng: 77.5743 }, token)).status, 200);
    const made = await call(PRIV, 'POST', '/api/v1/admin/accounts', { hospital_id: id, username: 'desk.one' }, token);
    assert.ok(made.status < 300, JSON.stringify(made.body));
    const p = await login(PUB, 'desk.one', made.body.temporary_password || made.body.password);
    assert.strictEqual(p.status, 200, JSON.stringify(p.body)); assert.ok(p.body.token);
  });

  console.log('\nThe backup way in');
  await check('open: sign-in, console and requests work at the public door', async () => {
    open(3600);
    assert.strictEqual((await login(PUB, 'root.admin', NEW, 'admin')).status, 200);
    assert.match((await call(PUB, 'GET', '/admin/')).text, /viewAdmin/);
    assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 200);
  });
  await check('it is written to the audit log', async () => assert.match((await call(PRIV, 'GET', '/api/v1/admin/audit', null, token)).text, /ADMIN_EMERGENCY_OPENED/));
  await check('it closes by itself, and the open session stops with it', async () => {
    open(1); assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 200);
    await new Promise(ok => setTimeout(ok, 2100));
    assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 403);
  });
  await check('a time far ahead still ends 60 minutes after it was set', async () => {
    open(30 * 86400); const old = Date.now() / 1000 - 61 * 60; fs.utimesSync(FILE, old, old);
    assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 403);
  });
  await check('a damaged file keeps it closed', async () => { fs.writeFileSync(FILE, 'yes'); assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 403); });
  await check('switched off, the public door works as before', async () => {
    process.env.ADMIN_PRIVATE = 'off';
    assert.strictEqual((await call(PUB, 'GET', '/api/v1/admin/accounts', null, token)).status, 200);
    assert.strictEqual((await login(PUB, 'root.admin', NEW, 'admin')).status, 200);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
