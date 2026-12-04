/* ============================================================================
   Sessions and hospital two-factor sign-in, end to end, memory store.

     - every sign-in is a session the login can see (device, place, times)
     - ending a session signs that browser out at once; "end the others" too
     - a token from before sessions existed still works until it expires
     - a hospital login can turn on the authenticator app (optional), and
       then needs a code to sign in; it can turn it off with a code
     - an administrator can require it for one hospital login: that login
       must set it up before the desk opens, and cannot turn it off

   Run:  node tests/sessions.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
process.env.PORT = process.env.TEST_PORT_SESSIONS || '5135';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'sessions-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const mfa = require('../src/services/mfaService');
const { server } = require('../src/server');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, token, ua) {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': ua || 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const PW = 'sessions-test-password', USER = 'er.john-s.12179';
const login = (ua) => call('POST', '/api/v1/auth/login', { username: USER, password: PW, site: 'desk' }, null, ua);
const codeFor = (s, o = 0) => mfa.hotp(mfa.base32Decode(s), Math.floor(Date.now() / 30000) + o);

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const auth = require('../src/services/authService');
  const { getAccounts } = require('../src/store');

  const a = (await login()).body.token;
  const b = (await login('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile')).body.token;
  let list;
  await check('each sign-in is a session, listed with its device; the current one is marked', async () => {
    list = (await call('GET', '/api/v1/auth/sessions', undefined, a)).body.sessions;
    assert.strictEqual(list.length, 2);
    assert.ok(list.some(s => s.current && s.device === 'Chrome on Windows'));
    assert.ok(list.some(s => !s.current && s.device === 'Chrome on Android'));
  });
  await check('ending a session signs that browser out at once', async () => {
    const other = list.find(s => !s.current);
    assert.strictEqual((await call('POST', '/api/v1/auth/sessions/' + other.session_id + '/revoke', {}, a)).status, 200);
    const r = await call('GET', '/api/v1/desk/queue', undefined, b);
    assert.strictEqual(r.status, 401); assert.strictEqual(r.body.reason, 'REVOKED');
    assert.strictEqual((await call('GET', '/api/v1/desk/queue', undefined, a)).status, 200);
  });
  await check('"end the others" keeps only this one', async () => {
    await login(); await login();
    const r = await call('POST', '/api/v1/auth/sessions/revoke-others', {}, a);
    assert.strictEqual(r.body.ended, 2);
    assert.strictEqual((await call('GET', '/api/v1/auth/sessions', undefined, a)).body.sessions.length, 1);
  });
  await check('a session of another login cannot be ended', async () => {
    const adminTok = (await call('POST', '/api/v1/auth/login', { username: 'admin', password: PW })).body.token;
    const mine = (await call('GET', '/api/v1/auth/sessions', undefined, a)).body.sessions[0];
    assert.strictEqual((await call('POST', '/api/v1/auth/sessions/' + mine.session_id + '/revoke', {}, adminTok)).status, 404);
  });
  await check('a token from before sessions (no sid) still works', async () => {
    const acct = await getAccounts().findByUsername(USER);
    const legacy = auth.issueToken(acct);
    assert.strictEqual((await call('GET', '/api/v1/desk/queue', undefined, legacy)).status, 200);
  });

  /* ── optional authenticator for a hospital login ── */
  let token = (await login()).body.token, secret, recovery;
  await check('a hospital login can turn on the authenticator app', async () => {
    const st = await call('GET', '/api/v1/auth/mfa', undefined, token);
    assert.strictEqual(st.body.mfa.policy, 'optional'); assert.strictEqual(st.body.mfa.enabled, false);
    const setup = await call('POST', '/api/v1/auth/mfa/setup', {}, token);
    secret = setup.body.secret.replace(/\s/g, '');
    const conf = await call('POST', '/api/v1/auth/mfa/confirm', { code: codeFor(secret) }, token);
    assert.strictEqual(conf.status, 200); assert.strictEqual(conf.body.recovery_codes.length, 10);
    token = conf.body.token; recovery = conf.body.recovery_codes;
  });
  await check('then the desk needs a code to sign in', async () => {
    const r = await login();
    assert.strictEqual(r.body.mfa_required, true); assert.ok(!r.body.token);
    const v = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: r.body.mfa_token, code: codeFor(secret, 1) });
    assert.strictEqual(v.status, 200); token = v.body.token;
  });
  await check('it can be turned off with a code (optional policy)', async () => {
    const r = await call('POST', '/api/v1/auth/mfa/disable', { code: '000000' }, token);
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    /* The next authenticator code was just used to sign in: use a recovery code. */
    const ok = await call('POST', '/api/v1/auth/mfa/disable', { code: recovery[0] }, token);
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body)); token = ok.body.token;
    assert.ok((await login()).body.token, 'password alone signs in again');
  });

  /* ── required by an administrator ── */
  await check('an administrator can require it for this hospital login', async () => {
    const acct = await getAccounts().findByUsername(USER);
    const adminTok = (await call('POST', '/api/v1/auth/login', { username: 'admin', password: PW })).body.token;
    const r = await call('PUT', '/api/v1/admin/accounts/' + acct.account_id + '/mfa-required', { required: true }, adminTok);
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.account.mfa_required, true);
  });
  await check('the desk must set it up before it opens', async () => {
    const r = await login();
    assert.strictEqual(r.body.security.mfa_setup_required, true);
    const q = await call('GET', '/api/v1/desk/queue', undefined, r.body.token);
    assert.strictEqual(q.status, 403); assert.strictEqual(q.body.reason, 'MFA_SETUP_REQUIRED');
    const setup = await call('POST', '/api/v1/auth/mfa/setup', {}, r.body.token);
    secret = setup.body.secret.replace(/\s/g, '');
    const conf = await call('POST', '/api/v1/auth/mfa/confirm', { code: codeFor(secret) }, r.body.token);
    assert.strictEqual((await call('GET', '/api/v1/desk/queue', undefined, conf.body.token)).status, 200);
    token = conf.body.token;
  });
  await check('and cannot turn it off while it is required', async () => {
    const r = await call('POST', '/api/v1/auth/mfa/disable', { code: codeFor(secret, 1) }, token);
    assert.strictEqual(r.status, 403); assert.strictEqual(r.body.reason, 'MFA_POLICY');
  });

  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
