/* ============================================================================
   Smaller faults from the feature test, each kept fixed (memory store, HTTP).
      8 breathing rate and glucose are in the handover PDF
      9 every event the server writes has plain words on the screens
     10 the app may fetch map tiles (offline maps in the browser)
     14 /health says a database is used, never which or where
     15 a login not activated for a week is reported
     18 a login nobody has used gets no cases and is not counted
     20 the incident board is told about a change at once
   ========================================================================== */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib');
Object.assign(process.env, { PORT: process.env.TEST_PORT_MEDIUM || '5163', DB_DRIVER: 'memory', DESK_AUTH: 'jwt', DEMO_SEED: 'false', BCRYPT_ROUNDS: '4', HACKATHON_MODE: 'false', ADMIN_MFA: 'off',
  SUPER_ADMIN_USERNAME: 'root.admin', SUPER_ADMIN_PASSWORD: 'correct horse battery staple' });
process.argv.push('--memory');
const { server } = require('../src/server');
const { getAccounts } = require('../src/store');
const auth = require('../src/services/authService');
const B = 'http://127.0.0.1:' + process.env.PORT;
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); } }
async function call(m, u, body, token) {
  const r = await fetch(B + u, { method: m, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => ({})) };
}
/* The words in a PDF made by pdfkit: inflate each page, read the hex strings. */
function pdfText(buf) {
  let out = '', at = 0; const raw = buf.toString('latin1');
  for (;;) {
    const s = raw.indexOf('stream\n', at); if (s < 0) break; const e = raw.indexOf('\nendstream', s); at = e + 10;
    let page; try { page = zlib.inflateSync(buf.subarray(s + 7, e)).toString('latin1'); } catch (_) { continue; }
    for (const m of page.matchAll(/\[(.*?)\] TJ/g)) out += Array.from(m[1].matchAll(/<([0-9a-f]*)>/g)).map(x => Buffer.from(x[1], 'hex').toString('latin1')).join('') + '\n';
  }
  return out;
}

(async () => {
  await new Promise(r => (server.listening ? r() : server.once('listening', r)));
  let admin;
  for (let i = 0; i < 50 && !admin; i++) { admin = await getAccounts().findByUsername('root.admin'); if (!admin) await new Promise(r => setTimeout(r, 100)); }
  const at = auth.issueToken(await getAccounts().update(admin.account_id, { must_change_password: false }));

  await check('8: breathing rate and glucose reach the handover PDF', async () => {
    const pdf = require('../src/services/handoverPdf');
    const vitals = { systolic_bp: 118, diastolic_bp: 76, heart_rate: 92, resp_rate: 22, spo2: 96, glucose: 143 };
    const doc = await pdf.build({ case_code: 'GH-1', priority: 'AMBER', patient: { age: 40, gender: 'M', vitals }, created_at: new Date().toISOString() }, {}, {}, {});
    const text = pdfText(Buffer.isBuffer(doc) ? doc : doc.buffer || doc.pdf);
    assert.ok(/22 \/min/.test(text), 'no breathing rate'); assert.ok(/143 mg\/dL/.test(text), 'no glucose');
  });

  await check('9: every event has plain words', () => {
    const words = fs.readFileSync(path.join(__dirname, '../public/hospital/common.js'), 'utf8').split('var EVENTS = {')[1].split('\n  };')[0];
    const seen = new Set();
    (function walk(dir) { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/record\([^,()]+, *'([A-Z_]{4,})'/g)) seen.add(m[1]); } })(path.join(__dirname, '../src'));
    assert.ok(seen.size > 40, 'found only ' + seen.size);
    assert.deepStrictEqual(Array.from(seen).filter(k => !new RegExp('\\b' + k + ':').test(words)), []);
  });

  const health = await call('GET', '/health');
  await check('10: the page may fetch map tiles, and nothing else new', () => {
    const rule = health.headers.get('content-security-policy').split(';').find(x => /connect-src/.test(x)).trim();
    assert.strictEqual(rule, "connect-src 'self' ws: wss: https://tile.openstreetmap.org https://*.tile.openstreetmap.org");
  });
  await check('14: /health does not say where the database is', () => assert.strictEqual(typeof health.body.database, 'boolean'));

  const H = 12179, week = 8 * 86400000;
  const waiting = await getAccounts().create({ username: null, role: 'HOSPITAL_STAFF', hospital_id: 12815, status: 'PENDING', activation_code_hash: 'x'.repeat(64), activation_expires_at: new Date().toISOString() });
  await check('15: a login waiting for more than a week is reported, a new one is not', async () => {
    const find = async () => (await call('GET', '/api/v1/admin/data-quality', null, at)).body.issues.filter(i => i.kind === 'activation' || /not activated/.test(i.text || i.message || ''));
    assert.strictEqual((await find()).length, 0);
    const list = getAccounts().list; getAccounts().list = async () => (await list.call(getAccounts())).map(a => (a.account_id === waiting.account_id ? Object.assign(a, { created_at: new Date(Date.now() - week).toISOString() }) : a));
    try { assert.strictEqual((await find()).length, 1); } finally { getAccounts().list = list; }
  });

  const ask = () => call('POST', '/api/v1/requests', { case_type_id: 1, age: 30, gender: 'M', origin: { lat: 12.93, lng: 77.62, accuracy_m: 10 }, broadcast_radius_km: 15 });
  const live = async () => (await call('GET', '/api/v1/admin/directory/summary', null, at)).body.summary.hospitals_with_login;
  await check('18: a login nobody has used gets no cases and does not count; after the first sign-in it does', async () => {
    await getAccounts().create({ username: 'er.new', password_hash: await auth.hashPassword('a fine long password'), role: 'HOSPITAL_STAFF', hospital_id: H, must_change_password: false });
    assert.strictEqual(await live(), 0); assert.strictEqual((await ask()).body.hospitals_notified, 0);
    assert.strictEqual((await call('POST', '/api/v1/auth/login', { username: 'er.new', password: 'a fine long password' })).status, 200);
    assert.strictEqual(await live(), 1); assert.strictEqual((await ask()).body.hospitals_notified, 1);
  });

  await check('20: waiting for changes answers as soon as a case comes in; only for administrators', async () => {
    assert.strictEqual((await call('GET', '/api/v1/admin/incidents/changes')).status, 401);
    const v = (await call('GET', '/api/v1/admin/incidents/changes', null, at)).body.version;
    const t0 = Date.now(), pending = call('GET', '/api/v1/admin/incidents/changes?since=' + v, null, at);
    setTimeout(ask, 300);
    const r = (await pending).body, ms = Date.now() - t0;
    assert.strictEqual(r.changed, true); assert.ok(r.version > v); assert.ok(ms >= 250 && ms < 3000, ms + ' ms');
  });

  console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
