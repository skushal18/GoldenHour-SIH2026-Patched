/* Bluetooth vitals: the standard GATT health-profile parsers, on byte
   layouts taken from the Bluetooth SIG specifications. Run: node tests/ble.test.mjs */
import assert from 'assert';
import { sfloat, float32, parseHeartRate, parsePlx, parseBloodPressure, parseTemperature, plausible, connectMonitor, SERVICES, CHARS } from '../src/modules/ble-vitals.js';

let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); } }
const dv = bytes => new DataView(Uint8Array.from(bytes).buffer);
const sf = (mant, exp) => ((exp & 0x0f) << 12) | (mant & 0x0fff);
const le16 = v => [v & 0xff, (v >> 8) & 0xff];

await check('SFLOAT and FLOAT decode, including negative exponents and NaN', () => {
  assert.strictEqual(sfloat(sf(120, 0)), 120);
  assert.strictEqual(sfloat(sf(375, -1)), 37.5);
  assert.strictEqual(sfloat(0x07ff), null);
  assert.strictEqual(float32((0xff << 24) | 368), 36.8);
});
await check('heart rate: 8-bit and 16-bit values', () => {
  assert.deepStrictEqual(parseHeartRate(dv([0x00, 72])), { heart_rate: 72 });
  assert.deepStrictEqual(parseHeartRate(dv([0x01, ...le16(310)])), { heart_rate: 310 });
  assert.strictEqual(parseHeartRate(dv([0x00])), null);
});
await check('pulse oximeter (PLX continuous / spot-check): SpO2 and pulse', () => {
  assert.deepStrictEqual(parsePlx(dv([0x00, ...le16(sf(97, 0)), ...le16(sf(88, 0))])), { spo2: 97, heart_rate: 88 });
  assert.deepStrictEqual(parsePlx(dv([0x00, ...le16(0x07ff), ...le16(sf(64, 0))])), { heart_rate: 64 }, 'SpO2 not available');
});
await check('blood pressure: mmHg, kPa converted, with time stamp and pulse', () => {
  assert.deepStrictEqual(parseBloodPressure(dv([0x00, ...le16(sf(128, 0)), ...le16(sf(84, 0)), ...le16(sf(99, 0))])), { systolic_bp: 128, diastolic_bp: 84 });
  const kpa = parseBloodPressure(dv([0x01, ...le16(sf(160, -1)), ...le16(sf(107, -1)), ...le16(0)]));
  assert.deepStrictEqual(kpa, { systolic_bp: 120, diastolic_bp: 80 });
  const ts = [0xe8, 0x07, 12, 9, 10, 30, 0];
  assert.deepStrictEqual(parseBloodPressure(dv([0x06, ...le16(sf(140, 0)), ...le16(sf(90, 0)), ...le16(sf(100, 0)), ...ts, ...le16(sf(76, 0))])), { systolic_bp: 140, diastolic_bp: 90, heart_rate: 76 });
});
await check('thermometer: Celsius and Fahrenheit', () => {
  const c = (flags, m, e) => dv([flags, m & 0xff, (m >> 8) & 0xff, (m >> 16) & 0xff, e & 0xff]);
  assert.deepStrictEqual(parseTemperature(c(0x00, 372, -1)), { temperature_c: 37.2 });
  assert.deepStrictEqual(parseTemperature(c(0x01, 986, -1)), { temperature_c: 37 });
});
await check('implausible readings (loose probe) are dropped', () => {
  assert.deepStrictEqual(plausible({ heart_rate: 0, spo2: 127, systolic_bp: 120, diastolic_bp: 130 }), { systolic_bp: 120 });
  assert.deepStrictEqual(plausible({ heart_rate: 72, spo2: 98 }), { heart_rate: 72, spo2: 98 });
});
await check('connect: subscribes only to what the monitor offers and streams readings', async () => {
  const handlers = {}; const calls = [];
  const fake = {
    initialize: async () => {}, isEnabled: async () => true,
    requestDevice: async () => ({ deviceId: 'D1', name: 'Pulse-Ox 7' }),
    connect: async () => {}, disconnect: async () => { calls.push('disconnect'); },
    getServices: async () => [{ uuid: SERVICES.plx, characteristics: [{ uuid: CHARS.plxContinuous }] }],
    startNotifications: async (id, s, c, cb) => { handlers[c] = cb; calls.push('notify ' + c.slice(4, 8)); },
    stopNotifications: async () => {},
  };
  const got = [];
  const link = await connectMonitor(fake, r => got.push(r), () => {});
  assert.deepStrictEqual(link.reads, ['SpO₂']); assert.deepStrictEqual(calls, ['notify 2a5f']);
  handlers[CHARS.plxContinuous](dv([0x00, ...le16(sf(95, 0)), ...le16(sf(110, 0))]));
  assert.deepStrictEqual(got, [{ spo2: 95, heart_rate: 110 }]);
  await link.disconnect(); assert.ok(calls.includes('disconnect'));
});
await check('connect: a monitor with no standard profile is refused with a plain message', async () => {
  const fake = { initialize: async () => {}, isEnabled: async () => true, requestDevice: async () => ({ deviceId: 'D2', name: 'Cheap-Ox' }),
    connect: async () => {}, disconnect: async () => {}, getServices: async () => [{ uuid: '0000fff0-0000-1000-8000-00805f9b34fb', characteristics: [] }] };
  await assert.rejects(connectMonitor(fake, () => {}, () => {}), /standard Bluetooth health profile/);
  const off = { initialize: async () => {}, isEnabled: async () => false };
  await assert.rejects(connectMonitor(off, () => {}, () => {}), /Turn Bluetooth on/);
});

console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
