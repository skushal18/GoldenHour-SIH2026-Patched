/* Background trip tracking: the BackgroundGeolocation path of watchPosition. */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const mod = await import('data:text/javascript;base64,' + fs.readFileSync(path.join(here, '../src/modules/position-watch.js')).toString('base64'));
const { watchPosition, toPosition } = mod;
const tick = () => new Promise(r => setTimeout(r, 0));
let pass = 0, fail = 0;
async function check(name, fn) { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); } }
console.log('\nBackground trip tracking');

await check('the native app uses the background service, with the notification text', async () => {
  let opts, cb, removed = [], got = [], modes = [];
  const background = { addWatcher: async (o, f) => { opts = o; cb = f; return 'w1'; }, removeWatcher: async ({ id }) => removed.push(id) };
  const plugin = { requestPermissions: async () => { throw new Error('foreground must not be used'); } };
  const stop = watchPosition({ native: true, plugin, background, backgroundText: { title: 'T', message: 'M' },
    onPosition: p => got.push(p), onError: e => { throw e; }, onMode: m => modes.push(m) });
  await tick(); await tick();
  assert.strictEqual(opts.backgroundTitle, 'T'); assert.strictEqual(opts.backgroundMessage, 'M');
  assert.strictEqual(opts.requestPermissions, true); assert.strictEqual(opts.stale, false);
  assert.deepStrictEqual(modes, ['background']);
  cb({ latitude: 12.93, longitude: 77.62, accuracy: 8, speed: 10, bearing: 90, time: 1700000000000 });
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].coords.latitude, 12.93); assert.strictEqual(got[0].coords.speed, 10); assert.strictEqual(got[0].timestamp, 1700000000000);
  stop(); await tick();
  assert.deepStrictEqual(removed, ['w1']);
  cb({ latitude: 1, longitude: 1, time: 1 });
  assert.strictEqual(got.length, 1, 'no updates after stop');
});

await check('stopping while the service is still starting removes it once it exists', async () => {
  let resolve, removed = [];
  const background = { addWatcher: () => new Promise(r => { resolve = r; }), removeWatcher: async ({ id }) => removed.push(id) };
  const stop = watchPosition({ native: true, plugin: {}, background, onPosition: () => {}, onError: () => {} });
  await tick(); stop(); resolve('late'); await tick(); await tick();
  assert.deepStrictEqual(removed, ['late']);
});

await check('if the background service cannot start, the foreground GPS takes over', async () => {
  let modes = [], fgCalled = false, got = 0;
  const background = { addWatcher: async () => { throw new Error('NOT_AUTHORIZED'); }, removeWatcher: async () => {} };
  const plugin = { requestPermissions: async () => ({ location: 'granted' }),
    watchPosition: async (o, f) => { fgCalled = true; f({ coords: { latitude: 1, longitude: 2 }, timestamp: Date.now() }); return 'fg'; }, clearWatch: async () => {} };
  watchPosition({ native: true, plugin, background, onPosition: () => got++, onError: e => { throw e; }, onMode: m => modes.push(m) });
  for (let i = 0; i < 5; i++) await tick();
  assert.ok(fgCalled); assert.strictEqual(got, 1); assert.deepStrictEqual(modes, ['foreground']);
});

await check('a background error reaches onError; the web app never uses the background plugin', async () => {
  let cb, errs = [];
  const background = { addWatcher: async (o, f) => { cb = f; return 'w'; }, removeWatcher: async () => {} };
  watchPosition({ native: true, plugin: {}, background, onPosition: () => {}, onError: e => errs.push(e) });
  await tick(); await tick(); cb(null, { code: 'NOT_AUTHORIZED' });
  assert.strictEqual(errs[0].code, 'NOT_AUTHORIZED');
  let used = false;
  watchPosition({ native: false, background: { addWatcher: () => { used = true; } }, geolocation: { watchPosition: () => 7, clearWatch() {} }, onPosition() {}, onError() {} });
  assert.strictEqual(used, false);
  assert.strictEqual(toPosition(null), null);
  assert.strictEqual(toPosition({ latitude: 1, longitude: 2 }).coords.accuracy, null);
});

console.log((fail ? 'FAIL' : 'PASS') + ' — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
