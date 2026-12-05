/* ============================================================================
   v9.8 coordination features, end to end on the memory store:
     - field screens (FAST-ED, STEMI, major trauma) scored by the server and
       matched to hospital capability tags (with a fallback when none in range)
     - ATMIST handover and photo tags on the case
     - desk ↔ crew messages, bay, crew checklist, ER prep, team activation
     - handover after arrival → offload time; deterioration alert
     - admin: capabilities, benchmarks, report, capacity map, data quality

   Run:  node tests/coordination.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
process.env.PORT = process.env.TEST_PORT_COORD || '5141';
process.env.DB_DRIVER = 'memory';
process.env.DESK_AUTH = 'jwt';
process.env.DEMO_SEED = 'true';
process.env.DEMO_PASSWORD = 'coord-test-password';
process.env.BCRYPT_ROUNDS = '4';
process.env.HACKATHON_MODE = 'false';
process.env.ADMIN_MFA = 'optional';
process.env.ROUTING = 'off';
if (process.argv.indexOf('--memory') === -1) process.argv.push('--memory');

const { server } = require('../src/server');
const screens = require('../src/services/screenService');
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
const PW = 'coord-test-password';
const signIn = async (u, site) => (await call('POST', '/auth/login', { username: u, password: PW, site: site || 'desk' })).body.token;
const ORIGIN = { lat: 12.9166, lng: 77.6050, accuracy_m: 15 };
const send = extra => call('POST', '/requests', Object.assign({ case_type_id: 12, age: 70, gender: 'M', vitals: { systolic_bp: 150, heart_rate: 90, spo2: 97 },
  origin: ORIGIN, broadcast_radius_km: 15 }, extra || {}));

async function main() {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const A = await signIn('er.john-s.12179'), B = await signIn('er.bowring-lady.12815'), ADMIN = await signIn('admin', 'admin');
  assert.ok(A && B && ADMIN, 'sign-ins');

  await check('FAST-ED is scored by the server; ≥ 4 means thrombectomy', async () => {
    const e = screens.evaluate({ kind: 'stroke', facial_palsy: 1, arm_weakness: 2, speech: 1, eye_deviation: 0, denial_neglect: 0, onset_hours: 1 }, { age: 70 });
    assert.strictEqual(e.score, 4); assert.strictEqual(e.result, 'lvo'); assert.deepStrictEqual(e.required, ['thrombectomy']);
    const small = screens.evaluate({ kind: 'stroke', facial_palsy: 1, onset_hours: 2 }, {});
    assert.deepStrictEqual(small.required, ['stroke_thrombolysis']);
    assert.ok(screens.validate({ kind: 'stroke', arm_weakness: 3 }), 'out-of-range item refused');
    assert.ok(screens.validate({ kind: 'trauma', criteria: ['nope'] }), 'unknown criterion refused');
  });
  await check('STEMI needs a cath lab; major trauma a trauma centre; big burns a burns unit', async () => {
    assert.deepStrictEqual(screens.evaluate({ kind: 'cardiac', stemi_on_ecg: true }, {}).required, ['cath_lab']);
    const t = screens.evaluate({ kind: 'trauma', criteria: ['sbp_under_90'], burns_percent: 30 }, {});
    assert.deepStrictEqual(t.required, ['trauma_centre', 'burns']);
  });

  await check('administrator sets capability tags', async () => {
    const r = await call('PUT', '/admin/hospitals/12815/capabilities', { capabilities: ['thrombectomy', 'stroke_thrombolysis'] }, ADMIN);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const bad = await call('PUT', '/admin/hospitals/12815/capabilities', { capabilities: ['magic'] }, ADMIN);
    assert.strictEqual(bad.status, 400);
    const desk = await call('PUT', '/admin/hospitals/12179/capabilities', { capabilities: [] }, A);
    assert.ok(desk.status === 401 || desk.status === 403, 'a desk cannot');
  });

  let lvo;
  await check('a likely large-vessel stroke goes only to the thrombectomy centre', async () => {
    lvo = (await send({ screen: { kind: 'stroke', facial_palsy: 1, arm_weakness: 2, speech: 2, eye_deviation: 1, denial_neglect: 0, onset_hours: 1 } })).body;
    assert.ok(lvo.id, JSON.stringify(lvo));
    assert.strictEqual(lvo.hospitals_notified, 1);
    const qa = await call('GET', '/desk/queue', undefined, A), qb = await call('GET', '/desk/queue', undefined, B);
    assert.ok(!JSON.stringify(qa.body).includes(lvo.id), 'not offered to St John\'s');
    const card = (qb.body.pending || []).find(c => c.case_code === lvo.id);
    assert.ok(card && /thrombectomy/i.test(card.screen.label) && card.capability_match.matched);
  });
  await check('no capable hospital in range: offered to all, marked', async () => {
    const c = (await send({ case_type_id: 7, screen: { kind: 'cardiac', stemi_on_ecg: true } })).body;
    assert.strictEqual(c.hospitals_notified, 2);
    const card = ((await call('GET', '/desk/queue', undefined, A)).body.pending || []).find(x => x.case_code === c.id);
    assert.strictEqual(card.capability_match.matched, false);
  });

  let c, crew;
  await check('ATMIST handover and photo tags travel with the case', async () => {
    const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]).toString('base64');
    const r = await send({ case_type_id: 1, age: 30, images: [png], image_tags: ['ecg'], handover: { minutes_ago: 20, mechanism: 'Bike vs bus', injuries: 'Open femur fracture', treatment: ['oxygen', 'splint'] } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    c = r.body; crew = { 'X-Crew-Token': c.crew_token };
    const card = ((await call('GET', '/desk/queue', undefined, A)).body.pending || []).find(x => x.case_code === c.id);
    assert.deepStrictEqual(card.image_tags, ['ecg']);
    assert.strictEqual(card.handover.mechanism, 'Bike vs bus');
    assert.deepStrictEqual(card.handover.treatment, ['oxygen', 'splint']);
    const bad = await send({ handover: { treatment: ['magic'] } });
    assert.strictEqual(bad.status, 400);
  });

  await call('POST', '/desk/accept/' + c.id, {}, A);

  await check('desk and crew message each other; another hospital cannot', async () => {
    const d = await call('POST', '/desk/message/' + c.id, { text: 'Go to bay 3' }, A);
    assert.strictEqual(d.status, 200, JSON.stringify(d.body));
    const m = await call('POST', '/requests/' + c.id + '/message', { text: '5 minutes out' }, null, crew);
    assert.strictEqual(m.status, 200);
    assert.deepStrictEqual(m.body.extras.messages.map(x => x.from + ':' + x.text), ['desk:Go to bay 3', 'crew:5 minutes out']);
    assert.strictEqual((await call('POST', '/desk/message/' + c.id, { text: 'hi' }, B)).status, 403);
    assert.strictEqual((await call('POST', '/desk/message/' + c.id, { text: '  ' }, A)).status, 400);
  });
  await check('bay, ER prep and crew checklist reach the other side', async () => {
    assert.strictEqual((await call('PUT', '/desk/bay/' + c.id, { bay: 'Resus 2' }, A)).status, 200);
    assert.strictEqual((await call('POST', '/desk/prep/' + c.id, { item: 'resus' }, A)).status, 200);
    assert.strictEqual((await call('POST', '/requests/' + c.id + '/checklist', { item: 'oxygen' }, null, crew)).status, 200);
    const st = (await call('GET', '/requests/' + c.id, undefined, null, crew)).body;
    assert.strictEqual(st.extras.bay, 'Resus 2');
    assert.ok(st.extras.prep.resus && st.extras.crew_checklist.oxygen);
    assert.strictEqual((await call('POST', '/desk/prep/' + c.id, { item: 'magic' }, A)).status, 400);
  });
  await check('team activation is recorded once, with the hospital\'s contacts', async () => {
    await call('PUT', '/desk/teams', { teams: { trauma: [{ name: 'Dr Rao', role: 'Trauma lead', phone: '+91 98450 00000' }] } }, A);
    const r = await call('POST', '/desk/team/' + c.id, { team: 'trauma' }, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.contacts[0].name, 'Dr Rao');
    assert.strictEqual((await call('POST', '/desk/team/' + c.id, { team: 'trauma' }, A)).status, 409);
    const prof = (await call('GET', '/desk/profile', undefined, A)).body;
    assert.ok(prof.team_labels.stroke && prof.prep_labels.ct);
  });
  await check('worse vitals alert the desk (deterioration)', async () => {
    const r = await call('GET', '/requests/' + c.id, undefined, null, crew);
    assert.ok(r.body.status === 'ACCEPTED');
    const io = require('socket.io-client');
    const before = (await call('GET', '/desk/queue', undefined, A)).body.active.find(x => x.case_code === c.id);
    assert.ok(!before.extras.deterioration);
    await new Promise((resolve, reject) => {
      const s = io(BASE, { transports: ['websocket'] });
      s.on('connect', () => s.emit('patient:update', { case_code: c.id, crew_token: c.crew_token, patient: { vitals: { systolic_bp: 80, spo2: 85 } } }, ack => { s.close(); ack && ack.success ? resolve() : reject(new Error(JSON.stringify(ack))); }));
      setTimeout(() => reject(new Error('socket timeout')), 4000);
    });
    const after = (await call('GET', '/desk/queue', undefined, A)).body.active.find(x => x.case_code === c.id);
    assert.ok(after.extras.deterioration, 'deterioration recorded');
    assert.strictEqual(after.extras.deterioration.to, 'RED');
    assert.ok(after.extras.deterioration.new_flags.indexOf('shock') !== -1);
  });
  await check('handover only after arrival; offload time recorded', async () => {
    assert.strictEqual((await call('POST', '/desk/handed-over/' + c.id, {}, A)).status, 409);
    await call('POST', '/desk/arrived/' + c.id, {}, A);
    const r = await call('POST', '/desk/handed-over/' + c.id, {}, A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.offload_minutes >= 0);
    assert.strictEqual((await call('POST', '/desk/handed-over/' + c.id, {}, A)).status, 409);
  });
  await check('admin: benchmarks, report, capacity map, data quality', async () => {
    const b = await call('GET', '/admin/benchmarks', undefined, ADMIN);
    const sj = b.body.hospitals.find(h => h.hospital_id === 12179);
    assert.ok(sj && sj.accepted >= 1 && sj.offload_samples >= 1, JSON.stringify(sj));
    const rep = await call('GET', '/admin/report', undefined, ADMIN);
    assert.ok(rep.body.summary && rep.body.summary.offload_minutes && Array.isArray(rep.body.data_quality));
    const map = await call('GET', '/admin/capacity-map', undefined, ADMIN);
    assert.ok(map.body.hospitals.length >= 2 && map.body.hospitals.every(h => ['open', 'full', 'diversion', 'unknown'].includes(h.state)));
    const dq = await call('GET', '/admin/data-quality', undefined, ADMIN);
    assert.ok(dq.body.issues.some(i => i.kind === 'capacity'));
  });

  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
