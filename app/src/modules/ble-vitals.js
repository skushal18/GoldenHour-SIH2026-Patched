/* ============================================================================
   Bluetooth vitals — read a patient monitor over Bluetooth Low Energy.

   Only the standard Bluetooth SIG health profiles, so any monitor that
   follows them works without a vendor app:
     Heart Rate            service 0x180D, measurement 0x2A37 (notify)
     Pulse Oximeter (PLX)  service 0x1822, continuous 0x2A5F (notify), spot-check 0x2A5E (indicate)
     Blood Pressure        service 0x1810, measurement 0x2A35 (indicate)
     Health Thermometer    service 0x1809, measurement 0x2A1C (indicate)
   Many cheap fingertip oximeters use their own private protocol instead;
   those cannot be read here (the app says so when none of these is found).

   The parsers below are pure functions over a DataView, so they are tested
   without a device. connectMonitor() drives @capacitor-community/bluetooth-le
   (the system device picker, then notifications).
   ========================================================================== */
const uuid = short => '0000' + short.toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb';
export const SERVICES = {
  heartRate: uuid(0x180d), plx: uuid(0x1822), bloodPressure: uuid(0x1810), thermometer: uuid(0x1809),
};
export const CHARS = {
  hrMeasurement: uuid(0x2a37), plxContinuous: uuid(0x2a5f), plxSpot: uuid(0x2a5e), bpMeasurement: uuid(0x2a35), temperature: uuid(0x2a1c),
};

/** IEEE-11073 16-bit SFLOAT (4-bit exponent, 12-bit mantissa). null for the special values (NaN, NRes, ±INF). */
export function sfloat(raw) {
  const v = raw & 0xffff;
  let mantissa = v & 0x0fff;
  let exponent = v >> 12;
  if (mantissa === 0x07ff || mantissa === 0x0800 || mantissa === 0x07fe || mantissa === 0x0802 || mantissa === 0x0801) return null;
  if (mantissa >= 0x0800) mantissa = -((0x0fff + 1) - mantissa);
  if (exponent >= 0x08) exponent = -((0x0f + 1) - exponent);
  return round(mantissa * Math.pow(10, exponent));
}
/** IEEE-11073 32-bit FLOAT (8-bit exponent, 24-bit mantissa). */
export function float32(raw) {
  let mantissa = raw & 0xffffff;
  let exponent = (raw >> 24) & 0xff;
  if (mantissa === 0x7fffff || mantissa === 0x800000 || mantissa === 0x7ffffe || mantissa === 0x800002 || mantissa === 0x800001) return null;
  if (mantissa >= 0x800000) mantissa = -((0xffffff + 1) - mantissa);
  if (exponent >= 0x80) exponent = -((0xff + 1) - exponent);
  return round(mantissa * Math.pow(10, exponent));
}
function round(x) { return Math.round(x * 100) / 100; }

/** Heart Rate Measurement (0x2A37): { heart_rate }. */
export function parseHeartRate(dv) {
  if (!dv || dv.byteLength < 2) return null;
  const flags = dv.getUint8(0);
  const hr = flags & 0x01 ? (dv.byteLength >= 3 ? dv.getUint16(1, true) : null) : dv.getUint8(1);
  return hr ? { heart_rate: hr } : null;
}
/** PLX Continuous (0x2A5F) or Spot-check (0x2A5E): { spo2, heart_rate }. Both start with flags, SpO2, PR as SFLOATs. */
export function parsePlx(dv) {
  if (!dv || dv.byteLength < 5) return null;
  const spo2 = sfloat(dv.getUint16(1, true));
  const pr = sfloat(dv.getUint16(3, true));
  const out = {};
  if (spo2 != null && spo2 > 0 && spo2 <= 100) out.spo2 = Math.round(spo2);
  if (pr != null && pr > 0 && pr < 300) out.heart_rate = Math.round(pr);
  return Object.keys(out).length ? out : null;
}
/** Blood Pressure Measurement (0x2A35): { systolic_bp, diastolic_bp, heart_rate? } in mmHg (kPa converted). */
export function parseBloodPressure(dv) {
  if (!dv || dv.byteLength < 7) return null;
  const flags = dv.getUint8(0);
  const kpa = !!(flags & 0x01);
  let sys = sfloat(dv.getUint16(1, true)), dia = sfloat(dv.getUint16(3, true));
  if (sys == null || dia == null) return null;
  if (kpa) { sys = sys * 7.50062; dia = dia * 7.50062; }
  let off = 7;
  if (flags & 0x02) off += 7;                 // time stamp
  const out = { systolic_bp: Math.round(sys), diastolic_bp: Math.round(dia) };
  if (flags & 0x04 && dv.byteLength >= off + 2) {
    const pr = sfloat(dv.getUint16(off, true));
    if (pr != null && pr > 0 && pr < 300) out.heart_rate = Math.round(pr);
  }
  return out;
}
/** Temperature Measurement (0x2A1C): { temperature_c }. */
export function parseTemperature(dv) {
  if (!dv || dv.byteLength < 5) return null;
  const flags = dv.getUint8(0);
  let t = float32(dv.getUint32(1, true));
  if (t == null) return null;
  if (flags & 0x01) t = (t - 32) * 5 / 9;    // Fahrenheit
  return { temperature_c: Math.round(t * 10) / 10 };
}

/** Readings that make clinical sense; anything else is dropped (a loose probe reads 0 or 255). */
export function plausible(r) {
  const out = {};
  if (r.heart_rate != null && r.heart_rate >= 20 && r.heart_rate <= 250) out.heart_rate = r.heart_rate;
  if (r.spo2 != null && r.spo2 >= 50 && r.spo2 <= 100) out.spo2 = r.spo2;
  if (r.systolic_bp != null && r.systolic_bp >= 40 && r.systolic_bp <= 300) out.systolic_bp = r.systolic_bp;
  if (r.diastolic_bp != null && r.diastolic_bp >= 20 && r.diastolic_bp <= 200 && (out.systolic_bp == null || r.diastolic_bp < out.systolic_bp)) out.diastolic_bp = r.diastolic_bp;
  if (r.temperature_c != null && r.temperature_c >= 25 && r.temperature_c <= 45) out.temperature_c = r.temperature_c;
  return out;
}

const SUBSCRIPTIONS = [
  { service: SERVICES.heartRate, characteristic: CHARS.hrMeasurement, parse: parseHeartRate, label: 'heart rate' },
  { service: SERVICES.plx, characteristic: CHARS.plxContinuous, parse: parsePlx, label: 'SpO₂' },
  { service: SERVICES.plx, characteristic: CHARS.plxSpot, parse: parsePlx, label: 'SpO₂' },
  { service: SERVICES.bloodPressure, characteristic: CHARS.bpMeasurement, parse: parseBloodPressure, label: 'blood pressure' },
  { service: SERVICES.thermometer, characteristic: CHARS.temperature, parse: parseTemperature, label: 'temperature' },
];

/**
 * Pick a monitor and stream its readings.
 *   ble        the BleClient from @capacitor-community/bluetooth-le
 *   onReading  (reading, source) for each plausible reading
 *   onState    ({ state: 'connecting'|'connected'|'disconnected', name, reads: [labels] })
 * Resolves with { name, deviceId, reads, disconnect() }, or rejects with a
 * message the crew can act on.
 */
export async function connectMonitor(ble, onReading, onState) {
  const say = s => { try { if (onState) onState(s); } catch (_) {} };
  try { await ble.initialize(); }
  catch (e) { throw new Error(/permission/i.test(String(e && e.message)) ? 'Allow Nearby devices (Bluetooth) for GoldenHour in Android settings.' : 'Bluetooth is not available on this phone.'); }
  try { if (ble.isEnabled && !(await ble.isEnabled())) throw new Error('off'); }
  catch (_) { throw new Error('Turn Bluetooth on, then try again.'); }
  let device;
  try {
    device = await ble.requestDevice({ optionalServices: Object.values(SERVICES) });
  } catch (e) {
    throw new Error(/cancel/i.test(String(e && e.message)) ? 'No monitor chosen.' : 'Could not search for monitors.');
  }
  const name = device.name || 'Monitor';
  say({ state: 'connecting', name });
  let dropped = false;
  await ble.connect(device.deviceId, () => { dropped = true; say({ state: 'disconnected', name }); });
  const services = await ble.getServices(device.deviceId).catch(() => []);
  const has = (s, c) => services.some(x => String(x.uuid).toLowerCase() === s && (x.characteristics || []).some(ch => String(ch.uuid).toLowerCase() === c));
  const reads = [];
  for (const sub of SUBSCRIPTIONS) {
    if (!has(sub.service, sub.characteristic)) continue;
    try {
      await ble.startNotifications(device.deviceId, sub.service, sub.characteristic, dv => {
        const r = sub.parse(dv);
        if (!r) return;
        const ok = plausible(r);
        if (Object.keys(ok).length) onReading(ok, name);
      });
      if (reads.indexOf(sub.label) === -1) reads.push(sub.label);
    } catch (_) { /* a characteristic that will not notify is skipped */ }
  }
  if (!reads.length) {
    await ble.disconnect(device.deviceId).catch(() => {});
    throw new Error(name + ' does not use a standard Bluetooth health profile, so GoldenHour cannot read it. Type the vitals in.');
  }
  say({ state: 'connected', name, reads });
  return {
    name, deviceId: device.deviceId, reads,
    get dropped() { return dropped; },
    async disconnect() {
      for (const sub of SUBSCRIPTIONS) { await ble.stopNotifications(device.deviceId, sub.service, sub.characteristic).catch(() => {}); }
      await ble.disconnect(device.deviceId).catch(() => {});
    },
  };
}
