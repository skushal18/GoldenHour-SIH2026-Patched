/* ============================================================================
   Hospital logos (services/brandingService.js), end to end, memory store.

     - only real PNG / JPEG / WebP under 200 KB are accepted (no SVG)
     - only an administrator can set or remove one
     - the logo is served at /api/v1/branding/:id/logo, and the hospital's
       own desk session carries its logo_url — identity from the server

   Run:  node tests/branding.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
process.env.PORT = process.env.TEST_PORT_BRANDING || '5133';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'branding-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const branding = require('../src/services/brandingService');
const { server } = require('../src/server');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = {}; try { json = await r.clone().json(); } catch (_) {}
  return { status: r.status, body: json, res: r };
}
/* A real 1×1 PNG. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const admin = (await call('POST', '/api/v1/auth/login', { username: 'admin', password: 'branding-test-password' })).body.token;
  const desk = (await call('POST', '/api/v1/auth/login', { username: 'er.john-s.12179', password: 'branding-test-password' })).body;
  const H = desk.hospital && desk.hospital.hospital_id;

  await check('validation: SVG, fake PNG and oversize images are refused', () => {
    assert.ok(branding.parseDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').error);
    assert.ok(branding.parseDataUrl('data:image/png;base64,' + Buffer.from('not a png').toString('base64')).error);
    assert.ok(branding.parseDataUrl('data:image/png;base64,' + Buffer.alloc(210 * 1024, 1).toString('base64')).error);
    assert.ok(!branding.parseDataUrl(PNG).error);
  });
  await check('a hospital login cannot set a logo', async () => {
    const r = await call('PUT', '/api/v1/admin/hospitals/' + H + '/logo', { data_url: PNG }, desk.token);
    assert.strictEqual(r.status, 403);
  });
  await check('an administrator sets it; it is served as an image', async () => {
    const r = await call('PUT', '/api/v1/admin/hospitals/' + H + '/logo', { data_url: PNG }, admin);
    assert.strictEqual(r.status, 200); assert.ok(/^\/api\/v1\/branding\/\d+\/logo\?v=\d+$/.test(r.body.logo_url));
    const img = await fetch(BASE + '/api/v1/branding/' + H + '/logo');
    assert.strictEqual(img.headers.get('content-type'), 'image/png');
    assert.strictEqual(img.headers.get('x-content-type-options'), 'nosniff');
  });
  await check('the hospital’s own session carries its logo', async () => {
    const me = await call('GET', '/api/v1/auth/me', undefined, desk.token);
    assert.ok(me.body.hospital.logo_url && me.body.hospital.logo_url.indexOf('/branding/' + H + '/') !== -1);
  });
  await check('removing it falls back to no logo', async () => {
    await call('DELETE', '/api/v1/admin/hospitals/' + H + '/logo', undefined, admin);
    const me = await call('GET', '/api/v1/auth/me', undefined, desk.token);
    assert.strictEqual(me.body.hospital.logo_url, null);
    assert.strictEqual((await fetch(BASE + '/api/v1/branding/' + H + '/logo')).status, 404);
  });

  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
