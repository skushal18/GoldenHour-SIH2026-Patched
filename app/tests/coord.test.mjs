/* v9.8 field tools — pure functions. Run: node tests/coord.test.mjs */
import assert from 'assert';
import { fastEdScore, strokeVerdict, buildScreen, parseSpokenVitals, atmistRows, tickerItem, tickerTone, familySms, smsHref, sameLocalDay, cardiacVerdict, traumaVerdict } from '../src/modules/coord.js';
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('  ok   ' + name); };
ok('FAST-ED: graded arm and speech, eyes, neglect', () => {
  assert.strictEqual(fastEdScore({ face: true, arm: true, armGrade: 2, speech: true, speechGrade: 1, eye: 1, neglect: 0 }), 5);
  assert.strictEqual(fastEdScore({ face: false, arm: false, armGrade: 2, speech: false, eye: 0, neglect: 0 }), 0, 'grades ignored when No');
  assert.strictEqual(strokeVerdict(4, 1).level, 'critical');
  assert.strictEqual(strokeVerdict(2, 2).level, 'caution');
});
ok('screens are built per category', () => {
  const s = buildScreen('STROKE', { face: true, arm: true, armGrade: 2, speech: false, eye: 1, neglect: 2, onsetHours: '1.5' });
  assert.deepStrictEqual(s, { kind: 'stroke', facial_palsy: 1, arm_weakness: 2, speech: 0, eye_deviation: 1, denial_neglect: 2, onset_hours: 1.5 });
  assert.strictEqual(buildScreen('CARDIAC', { stemi: 'yes' }).stemi_on_ecg, true);
  assert.strictEqual(buildScreen('CARDIAC', { stemi: 'unknown' }).stemi_on_ecg, null);
  assert.deepStrictEqual(buildScreen('TRAUMA', { criteria: ['pelvis'], burns: '' }), { kind: 'trauma', criteria: ['pelvis'], burns_percent: null });
  assert.strictEqual(buildScreen('RESP', {}), null);
  assert.strictEqual(cardiacVerdict('yes', false).level, 'critical');
  assert.strictEqual(traumaVerdict([], 30).level, 'critical');
});
ok('spoken vitals', () => {
  assert.deepStrictEqual(parseSpokenVitals('BP 120 over 80, pulse 96, sats 94, sugar 180, resp rate 22'),
    { systolic_bp: 120, diastolic_bp: 80, heart_rate: 96, resp_rate: 22, spo2: 94, glucose: 180 });
  assert.deepStrictEqual(parseSpokenVitals('blood pressure 90/60 heart rate 130'), { systolic_bp: 90, diastolic_bp: 60, heart_rate: 130 });
  assert.deepStrictEqual(parseSpokenVitals('oxygen 400'), {}, 'impossible values dropped');
});
ok('ATMIST read-out', () => {
  const r = atmistRows({ gender: 'M', vitals: { systolic_bp: 84, heart_rate: 128 }, consciousness: 'Unconscious', handover: { minutes_ago: 30, mechanism: 'Bike vs bus', treatment: ['oxygen', 'splint'] } }, 'Road accident', 'Adult');
  assert.deepStrictEqual(r.map(x => x[0]).join(''), 'ATMIST');
  assert.strictEqual(r[0][2], 'Adult, male'); assert.strictEqual(r[1][2], '30 min ago'); assert.strictEqual(r[2][2], 'Bike vs bus');
  assert.strictEqual(r[4][2], 'BP 84 · HR 128 · Unconscious'); assert.strictEqual(r[5][2], 'Oxygen, Splint');
});
ok('ticker line and tone', () => {
  assert.strictEqual(tickerItem({ name: 'A', distance_km: 2.1, resus_beds: 1, ventilators: 0 }), 'A · 2.1 km · 1 bed · 0 ventilators');
  assert.strictEqual(tickerTone({ diversion: true }), 'bad');
  assert.strictEqual(tickerTone({ resus_beds: 0 }), 'full');
  assert.ok(/not reported/.test(tickerItem({ name: 'B', distance_km: 3, stale: true })));
});
ok('family text', () => {
  const t = familySms({ name: 'St John\'s', phone: '080-1', lat: 12.9, lng: 77.6 }, 'GH-1');
  assert.ok(/St John's/.test(t) && /maps.google.com\/\?q=12.9,77.6/.test(t) && /GH-1/.test(t));
  assert.ok(smsHref('+91 98765 43210', 'hi').startsWith('sms:+919876543210?body=hi'));
  assert.strictEqual(smsHref('', 'x'), null);
  assert.ok(sameLocalDay(new Date(), new Date()));
});
console.log('\nPASS — ' + passed + ' passed, 0 failed');
