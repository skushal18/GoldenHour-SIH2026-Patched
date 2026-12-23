/* ============================================================================
   Starts each bundled program for real (Electron, a virtual screen on Linux)
   against a small stand-in for the GoldenHour server, and checks what makes it
   a program and not a web page:

     - its screens come from its own files, with no server at all
     - only /api, /wake, /health and the live channel reach the server
     - the page gets no Node, and cannot be sent to another site
     - an alert, the settings and this PC's name cross the bridge; nothing else

   Run:  npm test        (needs a display, or xvfb-run)
   ========================================================================== */
'use strict';
const assert = require('assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const electron = require('electron');
const { parse } = require('../src/location');

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const seen = [];
const server = http.createServer((q, r) => {
  const hit = { url: q.url, headers: q.headers, body: '' }; seen.push(hit); q.on('data', d => { hit.body += d; });
  if (q.url === '/api/v1/auth/device/challenge') { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ success: true, challenge: 'test-challenge', now: Date.now() })); return; }
  if (q.url.startsWith('/api/v1/auth/login')) { r.writeHead(401, { 'Content-Type': 'application/json' }); r.end('{"success":false,"message":"Wrong username or password (test server)."}'); return; }
  r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"success":true}');
});

/* Talks to the program's page over Chromium's debugging port. */
async function connect(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = pages.find(p => p.type === 'page' && p.url.startsWith('app://'));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
        let n = 0; const wait = {};
        ws.onmessage = m => { const d = JSON.parse(m.data); if (wait[d.id]) { wait[d.id](d); delete wait[d.id]; } };
        return {
          close: () => ws.close(),
          shot: async () => { const id = ++n, d = await new Promise(ok => { wait[id] = ok; ws.send(JSON.stringify({ id, method: 'Page.captureScreenshot', params: { format: 'png' } })); }); return d.result.data; },
          run: async code => {
            const id = ++n, d = await new Promise(ok => { wait[id] = ok; ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true } })); });
            if (d.result.exceptionDetails) throw new Error(d.result.exceptionDetails.exception.description);
            return d.result.result.value;
          },
        };
      }
    } catch (_) { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('the program did not open');
}

async function program(which, port, base, publicBase) {
  console.log('\n' + which);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-desktop-'));
  const args = [path.join(__dirname, '..', 'build', which), '--remote-debugging-port=' + port, '--user-data-dir=' + home];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu');
  const p = spawn(electron, args, { env: Object.assign({}, process.env, { GOLDENHOUR_SERVER: base }, publicBase ? { GOLDENHOUR_PUBLIC_SERVER: publicBase } : {}), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; });
  try {
    const page = await connect(port);
    await sleep(1500);
    await check('opens its sign-in screen from its own files', async () => {
      const r = await page.run(`return { url: location.href, input: !!document.querySelector('input[type="password"]'), css: getComputedStyle(document.body).fontFamily, broken: performance.getEntriesByType('resource').filter(x => x.responseStatus >= 400).map(x => x.name), outside: performance.getEntriesByType('resource').map(x => x.name).filter(n => !n.startsWith('app://goldenhour/') && !n.startsWith('data:')) }`);
      assert.strictEqual(r.url.split('#')[0], 'app://goldenhour/' + (which === 'desk' ? 'hospital' : 'admin') + '/');
      assert.ok(r.input); assert.deepStrictEqual(r.broken, []); assert.deepStrictEqual(r.outside, []);
    });
    await check('nothing but data is asked of the server', async () => {
      assert.ok(seen.every(s => /^\/(api\/|wake|health)/.test(s.url)), JSON.stringify(seen.map(s => s.url)));
    });
    await check('a sign-in goes to the server and its answer is shown', async () => {
      const r = await page.run(`const f = document.querySelector('input[type="password"]').form; const i = f.querySelectorAll('input'); i[0].value = 'someone'; f.querySelector('input[type="password"]').value = 'something long'; f.requestSubmit(); await new Promise(r => setTimeout(r, 1500)); return document.body.innerText;`);
      assert.match(r, /test server/);
      const s = seen.find(x => x.url === '/api/v1/auth/login');
      assert.strictEqual(s.headers['x-goldenhour-app'], which + '/' + require('../package.json').version);
    });
    await check('the page has no Node and only the small bridge', async () => {
      const r = await page.run(`return { node: typeof require + typeof process, keys: Object.keys(GHDesktop).sort(), pc: GHDesktop.pcName, server: GH.server }`);
      assert.strictEqual(r.node, 'undefinedundefined');
      assert.deepStrictEqual(r.keys, (which === 'desk' ? ['alert', 'deviceKey', 'deviceSign'] : ['alert']).concat(['connection', 'locate', 'onSettings', 'pcName', 'privateOnly', 'product', 'publicServer', 'server', 'setSetting', 'settings', 'version', 'waiting']).sort());
      assert.strictEqual(r.pc, os.hostname()); assert.strictEqual(r.server, base);
    });
    await check('it cannot be sent to another site, or read files outside its own', async () => {
      const r = await page.run(`const before = location.href; location.href = 'http://example.invalid/'; await new Promise(r => setTimeout(r, 400));
        const st = async u => (await fetch(u)).status; let ext = 'blocked'; try { await fetch('https://example.com/'); ext = 'reached'; } catch (_) {}
        return { same: location.href === before, up: await st('/..%2f..%2fpackage.json'), up2: await st('/hospital/..%5c..%5cmain.js'), ext }`);
      assert.deepStrictEqual(r, { same: true, up: 404, up2: 404, ext: 'blocked' });
    });
    await check('settings are kept', async () => {
      const r = await page.run(`const a = await GHDesktop.settings(); await GHDesktop.setSetting('front', !a.front); await GHDesktop.setSetting('nonsense', true); return [a.front, (await GHDesktop.settings()).front]`);
      assert.notStrictEqual(r[0], r[1]);
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, 'settings.json'))).front, r[1]);
    });
    if (which === 'desk') await check('this PC signs in with its own key, sealed in a file, and signs nothing else', async () => {
      const crypto = require('crypto'), d = JSON.parse(seen.find(x => x.url === '/api/v1/auth/login').body).device;
      assert.strictEqual(d.kind, 'program'); assert.strictEqual(d.name, os.hostname());
      const pub = crypto.createPublicKey({ key: d.key, format: 'jwk' });
      assert.ok(crypto.verify('sha256', Buffer.from('goldenhour-device-v1\ntest-challenge'), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(d.sig, 'base64url')));
      const r = await page.run(`return { again: (await GHDesktop.deviceKey()).x, other: await GHDesktop.deviceSign('pay someone') }`);
      assert.strictEqual(r.again, d.key.x); assert.strictEqual(r.other, null);
      const file = fs.readFileSync(path.join(home, 'device.key'));
      assert.throws(() => crypto.createPrivateKey({ key: Buffer.from(file.toString(), 'base64'), format: 'der', type: 'pkcs8' }));
    });
    if (which === 'desk') await check('the desk offers alerts on this PC instead of browser push', async () => {
      assert.ok(await page.run(`return GHPush.supported() && document.querySelector('#pushBtn').textContent.includes('Alerts on this PC')`));
      await page.run(`GHDesktop.alert({ kind: 'new', title: 'New RED case', body: 'test', urgent: true }); GHDesktop.waiting(2)`);
    });
    page.close();
  } finally { p.kill(); await sleep(300); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); if (failed) console.log(log.slice(-1500)); }
}

/* GoldenHour Admin with a private address: Tailscale off, then on; asleep; and
   what it asks at the public address (only /health and /wake). */
async function privateDoor(port) {
  console.log('\nadmin through Tailscale');
  let awake = true; const asked = [];
  const pub = http.createServer((q, r) => { asked.push(q.url); r.writeHead(q.url === '/health' && !awake ? 504 : 200, { 'Content-Type': 'application/json' }); r.end('{"success":true}'); });
  await new Promise(r => pub.listen(0, '127.0.0.1', r));
  const priv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"success":true}'); });
  await new Promise(r => priv.listen(0, '127.0.0.1', r)); const privPort = priv.address().port;
  const down = () => new Promise(r => { priv.close(r); priv.closeAllConnections(); });
  await down();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-desktop-'));
  const args = [path.join(__dirname, '..', 'build', 'admin'), '--remote-debugging-port=' + port, '--user-data-dir=' + home];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu');
  const p = spawn(electron, args, { env: Object.assign({}, process.env, { GOLDENHOUR_SERVER: 'http://127.0.0.1:' + privPort, GOLDENHOUR_PUBLIC_SERVER: 'http://127.0.0.1:' + pub.address().port }), stdio: 'ignore' });
  const until = async (page, title) => { let t; for (let i = 0; i < 40; i++) { t = await page.run(`const g = document.querySelector('.gh-gate'); return g && !g.hidden ? g.querySelector('h1').textContent : null`); if (t === title) return; await sleep(250); } assert.strictEqual(t, title); };
  const again = page => page.run(`document.querySelector('.gh-gate button').click()`);
  try {
    const page = await connect(port);
    await check('Tailscale off: it says "Connect to Tailscale"', () => until(page, 'Connect to Tailscale'));
    if (process.env.SHOT_DIR) { const shot = await page.shot(); fs.writeFileSync(path.join(process.env.SHOT_DIR, 'admin-connect.png'), Buffer.from(shot, 'base64')); }
    await check('asleep: it wakes the server at the public address and says so', async () => { awake = false; await again(page); await until(page, 'GoldenHour is starting'); assert.ok(asked.includes('/wake')); });
    await check('connected: the sign-in opens by itself', async () => { await new Promise(r => priv.listen(privPort, '127.0.0.1', r)); await again(page); await until(page, null); assert.ok(await page.run(`return !!document.querySelector('#loginUser')`)); });
    await check('nothing of administration is asked at the public address', () => assert.deepStrictEqual([...new Set(asked)].sort(), ['/health', '/wake']));
    await check('links for hospitals use the public address', async () => assert.strictEqual(await page.run('return GH.publicUrl'), 'http://127.0.0.1:' + pub.address().port));
    page.close();
  } finally { p.kill(); pub.close(); pub.closeAllConnections(); await down(); await sleep(300); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  console.log('Windows location answers');
  await check('a reading, a refusal and nonsense', () => {
    assert.deepStrictEqual(parse('fix 12.9629 77.5738 35\r\n'), { ok: true, lat: 12.9629, lng: 77.5738, accuracy_m: 35 });
    assert.deepStrictEqual(parse('denied\r\n'), { ok: false, denied: true });
    for (const s of ['none', '', undefined, 'fix 912 77 5', 'fix a b c']) assert.strictEqual(parse(s).ok, false);
  });
  await program('desk', 9331, base);
  seen.length = 0;
  await program('admin', 9332, base);
  await privateDoor(9333);
  server.close();
  console.log(`\n${passed} ok / ${failed} fail`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
