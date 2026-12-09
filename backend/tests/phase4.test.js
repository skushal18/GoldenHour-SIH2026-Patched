/* ============================================================================
   v10 Phase 4, end to end on the memory store:
     - green corridor: traffic-control contacts, the crew's and the desk's
       link, the public live view (no patient), arrival ends it
     - languages: the Hindi / Tamil / Telugu / Marathi dictionaries are
       served to the app, the desk and the admin console, complete

   Run:  node tests/phase4.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
process.env.PORT = process.env.TEST_PORT_PHASE4 || '5148';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'phase4-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';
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
const PW = 'phase4-test-password';
const signIn = async (u, site) => (await call('POST', '/auth/login', { username: u, password: PW, site: site || 'desk' })).body.token;
async function raw(path) { const r = await fetch(BASE + path); return { status: r.status, text: await r.text() }; }

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815'), ADMIN = await signIn('admin', 'admin');
  assert.ok(A && B && ADMIN, 'sign-ins');
  const c = (await call('POST', '/requests', { case_type_id: 1, age: 30, gender: 'M', vitals: { heart_rate: 130, spo2: 90, systolic_bp: 85 },
    origin: { lat: 12.9166, lng: 77.6050, accuracy_m: 15 }, broadcast_radius_km: 15, notes: 'SECRET-NOTE' })).body;
  const crew = { 'X-Crew-Token': c.crew_token };
  let link;

  await check('contacts: the administrator adds them by area; bad ones are refused; desks cannot', async () => {
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'X', phone: '9800000000' }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'Traffic', phone: 'call me' }, ADMIN)).status, 400);
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'Traffic', phone: '9800000000', lat: 12.9 }, ADMIN)).status, 400, 'lat without lng');
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'Traffic', phone: '9800000000' }, A)).status, 403);
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'Bengaluru Traffic Control', phone: '+91 80 2294 3030', area: 'Bengaluru', lat: 12.97, lng: 77.59, radius_km: 40 }, ADMIN)).status, 200);
    assert.strictEqual((await call('POST', '/admin/corridor-contacts', { name: 'Mysuru Traffic Control', phone: '+91 821 241 8100', lat: 12.30, lng: 76.64, radius_km: 20 }, ADMIN)).status, 200);
    assert.strictEqual((await call('GET', '/admin/corridor-contacts', undefined, ADMIN)).body.contacts.length, 2);
  });

  await check('a corridor waits for a hospital to accept', async () => {
    const r = await call('POST', '/requests/' + c.id + '/corridor', {}, null, crew);
    assert.strictEqual(r.status, 409); assert.match(r.body.message, /accepted/);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/corridor', {})).status, 404, 'no crew token');
  });

  await check('the crew gets a link and only the contacts covering where the ambulance is', async () => {
    assert.strictEqual((await call('POST', '/desk/accept/' + c.id, {}, A)).status, 200);
    const r = await call('POST', '/requests/' + c.id + '/corridor', {}, null, crew);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(/^\/corridor\/\?t=[A-Za-z0-9_-]{20,}$/.test(r.body.path), r.body.path);
    assert.deepStrictEqual(r.body.contacts.map(x => x.name), ['Bengaluru Traffic Control'], 'Mysuru is out of range');
    assert.match(r.body.message, /GREEN CORRIDOR/); assert.match(r.body.message, /St John/);
    assert.ok(!/SECRET-NOTE/.test(r.body.message));
    link = r.body.path.split('t=')[1];
  });

  await check('the public view shows the ambulance and the hospital, never the patient', async () => {
    const v = await call('GET', '/corridor/' + link);
    assert.strictEqual(v.status, 200); assert.strictEqual(v.body.status, 'EN_ROUTE');
    assert.ok(v.body.destination && /St John/.test(v.body.destination.name));
    assert.ok(v.body.position && v.body.position.lat, 'position (sent-from until GPS)');
    const s = JSON.stringify(v.body);
    assert.ok(!/SECRET-NOTE|patient|vitals|heart_rate|crew_token/.test(s), 'no patient data: ' + s);
    assert.strictEqual((await call('GET', '/corridor/not-a-real-token-123456')).status, 404);
    const card = ((await call('GET', '/desk/queue', undefined, A)).body.active || []).find(x => x.case_code === c.id);
    assert.ok(card && card.corridor && card.corridor.by === 'crew', 'desk card shows the request');
  });

  await check('the accepting desk can get a link; another hospital cannot', async () => {
    const r = await call('POST', '/desk/corridor/' + c.id, {}, A);
    assert.strictEqual(r.status, 200); assert.ok(r.body.path);
    assert.strictEqual((await call('POST', '/desk/corridor/' + c.id, {}, B)).status, 409);
    assert.strictEqual((await call('GET', '/corridor/' + link)).status, 200, 'the earlier link still works');
  });

  await check('arrival ends the corridor: the link says so and shows no position', async () => {
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/arrived', {}, null, crew)).status, 200);
    const v = await call('GET', '/corridor/' + link);
    assert.strictEqual(v.status, 200); assert.strictEqual(v.body.status, 'ARRIVED'); assert.strictEqual(v.body.position, undefined);
    const t = (await call('GET', '/admin/cases/' + c.id + '/timeline', undefined, ADMIN)).body;
    assert.ok(t.steps.some(s => /Green corridor requested by the crew/.test(s.text)));
  });

  await check('the corridor page is served', async () => {
    const p = await raw('/corridor/');
    assert.strictEqual(p.status, 200); assert.match(p.text, /corridor\.js/);
  });

  await check('Hindi, Tamil, Telugu and Marathi are complete and served to app, desk and admin', async () => {
    global.window = { GH_KN: {}, GH_KN_PATTERNS: [] };
    require('../public/hospital/i18n-kn.js');
    const kn = Object.keys(window.GH_KN);
    for (const code of ['hi', 'ta', 'te', 'mr']) {
      for (const path of ['/hospital/i18n-' + code + '.js', '/admin/i18n-' + code + '.js', '/ambulance/i18n-' + code + '.js']) {
        const r = await raw(path);
        assert.strictEqual(r.status, 200, path);
        const w = {}; new Function('window', r.text)(w);
        const d = w.GH_LANGS[code].dict;
        const missing = kn.filter(k => !d[k]);
        assert.strictEqual(missing.length, 0, code + ' ' + path + ' lacks: ' + missing.slice(0, 5).join(' | '));
        assert.ok(w.GH_LANGS[code].patterns.length >= 50);
        assert.ok(w.GH_LANGS[code].patterns.every(p => p[0] instanceof RegExp));
      }
    }
    const shared = await raw('/admin/i18n.js');
    assert.match(shared.text, /हिन्दी/);
  });

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  server.close(); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
