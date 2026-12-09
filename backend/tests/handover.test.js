/* ============================================================================
   v10 Phase 2, end to end on the memory store:
     - patient outcome recorded by the ER, seen by the crew, counted in metrics
     - signed digital handover: crew + ER signatures → one stored PDF
     - on-duty roster: team calls list who is on shift first, and reach the
       phones that asked for that team

   Run:  node tests/handover.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
process.env.PORT = process.env.TEST_PORT_HANDOVER || '5144';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'handover-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const push = require('../src/services/pushService');
const profile = require('../src/services/profileService');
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
const PW = 'handover-test-password';
const signIn = async (u, site) => (await call('POST', '/auth/login', { username: u, password: PW, site: site || 'desk' })).body.token;

/* A real (small) PNG: a dark scribble on white. */
function png(w, h) {
  const crc = buf => { const c = zlib.crc32(buf); const b = Buffer.alloc(4); b.writeUInt32BE(c >>> 0); return b; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; const x = Math.round(w / 2 + Math.sin(y / 3) * w / 3); raw[y * (w + 1) + 1 + Math.max(0, Math.min(w - 1, x))] = 0; }
  const out = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + out.toString('base64');
}
const SIG = png(120, 40);

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const sent = [];
  push.setSender(async (sub, payload) => { sent.push({ endpoint: sub.endpoint, msg: JSON.parse(payload) }); });
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815'), ADMIN = await signIn('admin', 'admin');
  assert.ok(A && B && ADMIN, 'sign-ins');
  const c = (await call('POST', '/requests', { case_type_id: 12, age: 70, gender: 'M', vitals: { systolic_bp: 180, diastolic_bp: 100, heart_rate: 96, spo2: 95 },
    origin: { lat: 12.9166, lng: 77.6050, accuracy_m: 15 }, broadcast_radius_km: 15,
    screen: { kind: 'stroke', facial_palsy: 1, arm_weakness: 2, speech: 1, eye_deviation: 1, onset_hours: 1 },
    handover: { minutes_ago: 30, mechanism: 'Collapsed at dinner', injuries: 'Right-sided weakness', treatment: ['oxygen'] } })).body;
  assert.ok(c.id, JSON.stringify(c));
  const crew = { 'X-Crew-Token': c.crew_token };
  assert.strictEqual((await call('POST', '/desk/accept/' + c.id, {}, A)).status, 200);

  await check('roster: the team call lists who is on duty first and reaches phones that asked for that team', async () => {
    const always = { name: 'Dr Rao', role: 'Neurologist', phone: '9800000001' };
    const never = { name: 'Dr Iyer', role: 'Neurologist', phone: '9800000002', shift: { days: [], from: '08:00', to: '20:00' } };
    /* A shift that is certainly not now: one minute long, an hour from now (IST). */
    const later = new Date(Date.now() + 330 * 60000 + 3600000), hh = n => String(n).padStart(2, '0');
    const t1 = hh(later.getUTCHours()) + ':' + hh(later.getUTCMinutes()), t2b = new Date(later.getTime() + 60000), t2 = hh(t2b.getUTCHours()) + ':' + hh(t2b.getUTCMinutes());
    const offShift = { name: 'Dr Menon', role: 'Neurologist', phone: '9800000003', shift: { days: [later.getUTCDay()], from: t1, to: t2 } };
    assert.strictEqual((await call('PUT', '/desk/teams', { teams: { stroke: [offShift, always, never] } }, A)).status, 200);
    const saved = profile.get(12179).teams.stroke;
    assert.strictEqual(saved.length, 3); assert.ok(saved[0].shift, 'shift kept'); assert.ok(!saved[2].shift, 'an empty shift means always on call');
    const ecdh = require('crypto').createECDH('prime256v1'); ecdh.generateKeys();
    const b64 = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/team-' + Date.now(), keys: { p256dh: b64(ecdh.getPublicKey()), auth: b64(require('crypto').randomBytes(16)) } };
    assert.strictEqual((await call('POST', '/desk/push', { subscription: sub, label: 'Neuro on-call', filter: { teams: ['stroke'], cats: ['TRAUMA'] } }, A)).status, 200);
    sent.length = 0;
    const r = await call('POST', '/desk/team/' + c.id, { team: 'stroke' }, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.contacts.map(x => x.name + ':' + x.on_duty), ['Dr Rao:true', 'Dr Iyer:true', 'Dr Menon:false']);
    await new Promise(res => setTimeout(res, 100));
    assert.ok(sent.some(x => x.endpoint === sub.endpoint && x.msg.kind === 'team' && /Stroke team called/.test(x.msg.title)), JSON.stringify(sent.map(x => x.msg.kind)));
  });

  await check('outcome and signing wait for arrival', async () => {
    assert.strictEqual((await call('POST', '/desk/outcome/' + c.id, { outcome: 'icu' }, A)).status, 409);
    assert.strictEqual((await call('POST', '/desk/sign/' + c.id, { name: 'Sr Mary', signature: SIG }, A)).status, 409);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/arrived', {}, null, crew)).status, 200);
  });

  await check('only the accepting hospital records the outcome; bad values are refused; the crew sees it', async () => {
    assert.strictEqual((await call('POST', '/desk/outcome/' + c.id, { outcome: 'icu' }, B)).status, 403);
    assert.strictEqual((await call('POST', '/desk/outcome/' + c.id, { outcome: 'spa' }, A)).status, 400);
    assert.strictEqual((await call('POST', '/desk/outcome/' + c.id, { outcome: 'icu', screen_confirmed: 'maybe' }, A)).status, 400);
    const r = await call('POST', '/desk/outcome/' + c.id, { outcome: 'cath_lab', screen_confirmed: 'yes', final_category: 'STROKE' }, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.case.extras.outcome.label, 'Cath lab / thrombectomy');
    const seen = await call('GET', '/requests/' + c.id, undefined, null, crew);
    assert.strictEqual(seen.body.extras.outcome.code, 'cath_lab');
    const prof = (await call('GET', '/desk/profile', undefined, A)).body;
    assert.ok(prof.outcome_labels.icu && prof.final_categories.indexOf('STROKE') !== -1);
  });

  await check('signatures: a name and a real PNG are required; each side signs once', async () => {
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/sign', { name: 'R', signature: SIG }, null, crew)).status, 400);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/sign', { name: 'Ravi Kumar', signature: 'data:image/png;base64,AAAA' }, null, crew)).status, 400);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/sign', { name: 'Ravi Kumar', signature: 'data:image/svg+xml;base64,PHN2Zz4=' }, null, crew)).status, 400);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/sign', { name: 'Ravi Kumar', role: 'EMT', signature: SIG }, null)).status, 404, 'needs the crew token (a wrong token looks like no case)');
    const r = await call('POST', '/requests/' + c.id + '/sign', { name: 'Ravi Kumar', role: 'EMT', signature: SIG }, null, crew);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.extras.signatures.crew.name, 'Ravi Kumar');
    assert.ok(!r.body.extras.signatures.crew.signature, 'the image is not echoed around');
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/sign', { name: 'Ravi Kumar', signature: SIG }, null, crew)).status, 409);
    assert.strictEqual((await call('GET', '/desk/handover-pdf/' + c.id, undefined, A)).status, 404, 'no PDF with one signature');
  });

  let sha;
  await check('the ER signature completes the handover: one PDF, kept with the case', async () => {
    assert.strictEqual((await call('POST', '/desk/sign/' + c.id, { name: 'Sr Mary', role: 'Charge nurse', signature: SIG }, B)).status, 403);
    const r = await call('POST', '/desk/sign/' + c.id, { name: 'Sr Mary', role: 'Charge nurse', signature: SIG }, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const h = r.body.case.extras.handover_pdf;
    assert.ok(h && /^[0-9a-f]{64}$/.test(h.sha256) && h.bytes > 1000, JSON.stringify(h));
    sha = h.sha256;
    const d = await call('GET', '/desk/handover-pdf/' + c.id, undefined, A);
    assert.strictEqual(d.status, 200); assert.strictEqual(d.pdf.slice(0, 5).toString(), '%PDF-');
    assert.strictEqual(d.sha, sha);
    assert.strictEqual(require('crypto').createHash('sha256').update(d.pdf).digest('hex'), sha, 'the stored file is what was signed');
  });

  await check('the crew and the administrator can open it; another hospital cannot', async () => {
    assert.strictEqual((await call('GET', '/desk/handover-pdf/' + c.id, undefined, B)).status, 403);
    const cr = await call('GET', '/requests/' + c.id + '/handover-pdf', undefined, null, crew);
    assert.strictEqual(cr.status, 200); assert.strictEqual(cr.sha, sha);
    assert.strictEqual((await call('GET', '/requests/' + c.id + '/handover-pdf')).status, 404);
    const ad = await call('GET', '/admin/cases/' + c.id + '/handover-pdf', undefined, ADMIN);
    assert.strictEqual(ad.status, 200); assert.strictEqual(ad.sha, sha);
    assert.strictEqual((await call('GET', '/admin/cases/' + c.id + '/handover-pdf', undefined, A)).status, 403, 'a desk token is not an admin');
  });

  await check('the crew gets a five-minute link the phone viewer can open without the token', async () => {
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/handover-pdf/link', {})).status, 404, 'no crew token, no link');
    const l = await call('POST', '/requests/' + c.id + '/handover-pdf/link', {}, null, crew);
    assert.strictEqual(l.status, 200); assert.ok(/\?ticket=/.test(l.body.path)); assert.strictEqual(l.body.expires_in, 300);
    const got = await call('GET', l.body.path);
    assert.strictEqual(got.status, 200); assert.strictEqual(got.sha, sha);
    assert.strictEqual((await call('GET', '/requests/' + c.id + '/handover-pdf?ticket=wrong')).status, 404, 'a made-up ticket opens nothing');
    assert.strictEqual((await call('GET', '/requests/OTHER-CASE/handover-pdf?ticket=' + l.body.ticket)).status, 404, 'a ticket opens only its own case');
  });

  await check('metrics carry the outcome, the screen check and the signed handover', async () => {
    const m = (await call('GET', '/admin/metrics?from=2020-01-01', undefined, ADMIN)).body;
    const row = (m.cases || []).find(x => x.case_code === c.id);
    assert.ok(row, 'case in metrics');
    assert.strictEqual(row.outcome, 'cath_lab'); assert.strictEqual(row.screen_confirmed, 'yes'); assert.strictEqual(row.handover_signed, true);
    assert.strictEqual(m.summary.outcomes.recorded, 1); assert.strictEqual(m.summary.outcomes.screen_confirmed_pct, 100);
    const b = (await call('GET', '/admin/benchmarks?from=2020-01-01', undefined, ADMIN)).body;
    const mine = b.hospitals.find(h => h.hospital_id === 12179);
    assert.strictEqual(mine.outcome_recorded_pct, 100); assert.strictEqual(mine.handover_signed_pct, 100);
  });

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  server.close(); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
