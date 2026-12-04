/* The ambulance phone's device report (src/modules/ambulance.js describeDevice):
   the screen-lock answer comes from the Android app's native check, and a
   browser reports "unknown" rather than guessing. Run: node tests/device.test.mjs */
import assert from 'assert';
import { describeDevice } from '../src/modules/ambulance.js';
const mem = () => { const m = {}; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; };
const ua = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const win = secure => ({ navigator: { userAgent: ua }, screen: { width: 390, height: 844 }, devicePixelRatio: 2,
  Capacitor: secure === undefined ? undefined : { Plugins: { DeviceSecurity: { isSecure: async () => ({ secure }) } } } });
let n = 0; const ok = s => { n++; console.log('  ok   ' + s); };
assert.strictEqual((await describeDevice(win(true), mem(), true)).screen_lock, true); ok('Android app with a screen lock reports it on');
assert.strictEqual((await describeDevice(win(false), mem(), true)).screen_lock, false); ok('no screen lock is reported as off');
assert.strictEqual((await describeDevice(win(undefined), mem(), false)).screen_lock, null); ok('a browser cannot tell, and says so (null)');
console.log(`\nPASS — ${n} passed, 0 failed`);
