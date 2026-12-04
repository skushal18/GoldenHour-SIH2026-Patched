/* ============================================================================
   Administrator second factor (authenticator app), end to end, memory store.

     - TOTP matches the RFC 6238 test vector; base32 round-trips
     - ADMIN_MFA=required: a new administrator must enrol before the console
     - enrolment: QR + secret, a wrong code is refused, the right one enables
       it, returns 10 recovery codes and signs out other sessions
     - after enrolment the password alone opens nothing; ticket + code does
     - a code cannot be replayed; a recovery code works once
     - wrong codes lock the login; a sign-in ticket is not a session
     - another administrator can reset a lost second factor, never their own

   Run:  node tests/mfa.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');

process.env.PORT = process.env.TEST_PORT_MFA || '5131';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'false';
process.env.SUPER_ADMIN_USERNAME = 'root.admin';
process.env.SUPER_ADMIN_PASSWORD = 'correct horse battery staple';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'required';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const mfa = require('../src/services/mfaService');
const { server } = require('../src/server');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
function group(t) { console.log('\n' + t); }
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = {}; try { json = await r.json(); } catch (_) {}
  return { status: r.status, body: json };
}
const login = (u, p) => call('POST', '/api/v1/auth/login', { username: u, password: p });
const codeFor = (secret, offsetSteps = 0) => mfa.hotp(mfa.base32Decode(secret), Math.floor(Date.now() / 30000) + offsetSteps);

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));

  group('Codes');
  await check('TOTP matches the RFC 6238 SHA-1 vector (T=59 → 94287082)', () => {
    const key = Buffer.from('12345678901234567890');
    assert.strictEqual(mfa.hotp(key, 1, 8), '94287082');
    assert.strictEqual(mfa.checkCode(mfa.base32Encode(key), '287082', { now: 59000 }), 1);
  });
  await check('base32 round-trips and secrets are sealed, not stored plain', () => {
    const s = mfa.newSecret();
    assert.strictEqual(mfa.base32Encode(mfa.base32Decode(s)), s);
    const sealed = mfa.seal(s);
    assert.ok(!sealed.includes(s)); assert.strictEqual(mfa.open(sealed), s);
  });

  group('Required: enrol before the console opens');
  let r = await login('root.admin', 'correct horse battery staple');
  let token = r.body.token;
  r = await call('POST', '/api/v1/auth/change-password', { current_password: 'correct horse battery staple', new_password: 'a much better passphrase' }, token);
  token = r.body.token;
  await check('session says the second factor must be set up', () => assert.strictEqual(r.body.security.mfa_setup_required, true));
  await check('admin API refuses with MFA_SETUP_REQUIRED', async () => {
    const x = await call('GET', '/api/v1/admin/accounts', undefined, token);
    assert.strictEqual(x.status, 403); assert.strictEqual(x.body.reason, 'MFA_SETUP_REQUIRED');
  });
  await check('/auth/me still answers, so the page can show the set-up', async () => {
    const x = await call('GET', '/api/v1/auth/me', undefined, token);
    assert.strictEqual(x.status, 200); assert.strictEqual(x.body.security.mfa_setup_required, true);
  });

  const setup = await call('POST', '/api/v1/auth/mfa/setup', {}, token);
  const secret = String(setup.body.secret || '').replace(/\s/g, '');
  await check('set-up returns a QR code and an otpauth URI', () => {
    assert.ok(/<svg/.test(setup.body.qr_svg)); assert.ok(/^otpauth:\/\/totp\/GoldenHour/.test(setup.body.otpauth_uri)); assert.strictEqual(secret.length, 32);
  });
  await check('a wrong code does not enable it', async () => {
    const x = await call('POST', '/api/v1/auth/mfa/confirm', { code: '000000' === codeFor(secret) ? '111111' : '000000' }, token);
    assert.strictEqual(x.status, 400);
  });
  const enrolCode = codeFor(secret);
  const conf = await call('POST', '/api/v1/auth/mfa/confirm', { code: enrolCode }, token);
  const recovery = conf.body.recovery_codes || [];
  await check('the right code enables it and returns 10 recovery codes', () => {
    assert.strictEqual(conf.status, 200); assert.strictEqual(recovery.length, 10); assert.strictEqual(conf.body.account.mfa_enabled, true);
  });
  await check('the session from before enrolment is signed out', async () => {
    const x = await call('GET', '/api/v1/auth/me', undefined, token);
    assert.strictEqual(x.status, 401);
  });
  await check('the new session opens the console', async () => {
    const x = await call('GET', '/api/v1/admin/accounts', undefined, conf.body.token);
    assert.strictEqual(x.status, 200);
  });

  group('Signing in with the second factor');
  r = await login('root.admin', 'a much better passphrase');
  await check('the password alone returns only a ticket', () => {
    assert.strictEqual(r.body.mfa_required, true); assert.ok(r.body.mfa_token); assert.ok(!r.body.token);
  });
  await check('the ticket is not a session', async () => {
    const x = await call('GET', '/api/v1/auth/me', undefined, r.body.mfa_token);
    assert.strictEqual(x.status, 401);
  });
  await check('a code used at enrolment cannot be replayed', async () => {
    const x = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: r.body.mfa_token, code: enrolCode });
    assert.strictEqual(x.status, 401); assert.strictEqual(x.body.reason, 'MFA_INVALID');
  });
  await check('the next code signs in', async () => {
    const x = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: r.body.mfa_token, code: codeFor(secret, 1) });
    assert.strictEqual(x.status, 200); assert.ok(x.body.token);
    const y = await call('GET', '/api/v1/admin/accounts', undefined, x.body.token);
    assert.strictEqual(y.status, 200);
  });
  await check('a recovery code works once', async () => {
    const t = (await login('root.admin', 'a much better passphrase')).body.mfa_token;
    const x = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: t, code: recovery[0].toLowerCase() });
    assert.strictEqual(x.status, 200); assert.strictEqual(x.body.used_recovery, true); assert.strictEqual(x.body.recovery_left, 9);
    const t2 = (await login('root.admin', 'a much better passphrase')).body.mfa_token;
    const y = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: t2, code: recovery[0] });
    assert.strictEqual(y.status, 401);
  });
  await check('five wrong codes lock the login', async () => {
    const t = (await login('root.admin', 'a much better passphrase')).body.mfa_token;
    let x;
    for (let i = 0; i < 5; i++) x = await call('POST', '/api/v1/auth/mfa/verify', { mfa_token: t, code: 'ZZZZ-ZZZZ' });
    assert.strictEqual(x.status, 423);
  });

  group('Lost phone');
  const { getAccounts } = require('../src/store');
  const auth = require('../src/services/authService');
  const second = await getAccounts().create({ username: 'second.admin', password_hash: await auth.hashPassword('another long passphrase'),
    role: 'SUPER_ADMIN', must_change_password: false });
  const first = await getAccounts().findByUsername('root.admin');
  await check('another administrator can reset it; the owner enrols again', async () => {
    const res = await auth.resetMfa(first.account_id, second);
    assert.strictEqual(res.ok, true); assert.strictEqual(res.account.mfa_enabled, false);
  });
  await check('nobody can reset their own', async () => {
    const res = await auth.resetMfa(second.account_id, second);
    assert.strictEqual(res.ok, false); assert.strictEqual(res.reason, 'SELF');
  });

  group('Sign-in timeout per hospital login');
  const desk = await getAccounts().create({ username: 'er.test', password_hash: await auth.hashPassword('desk password long'),
    role: 'HOSPITAL_STAFF', hospital_id: 12179, must_change_password: false });
  await check('a desk gets the server default (5 minutes)', () => assert.strictEqual(auth.securityView(desk).relogin_minutes, 5));
  await check('an administrator can make it a dedicated screen (0 = never)', async () => {
    const r2 = await auth.setReloginMinutes(desk.account_id, 0);
    assert.strictEqual(r2.ok, true); assert.strictEqual(r2.relogin_minutes, 0);
    assert.strictEqual(auth.securityView(await getAccounts().findById(desk.account_id)).relogin_minutes, 0);
  });
  await check('only the listed choices are accepted', async () => {
    assert.strictEqual((await auth.setReloginMinutes(desk.account_id, 7)).reason, 'BAD_VALUE');
    assert.strictEqual((await auth.setReloginMinutes(desk.account_id, null)).relogin_minutes, 5);
  });
  await check('administrators keep a timeout and an idle limit', () => {
    const v = auth.securityView(second);
    assert.ok(v.relogin_minutes >= 1); assert.strictEqual(v.idle_minutes, 30);
  });
  await check('DESK_RELOGIN_MINUTES changes the default', () => {
    process.env.DESK_RELOGIN_MINUTES = '15';
    try { assert.strictEqual(auth.securityView(desk).relogin_minutes, 15); } finally { delete process.env.DESK_RELOGIN_MINUTES; }
  });

  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
