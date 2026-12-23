/* ============================================================================
   GoldenHour for Windows — one program, two products (package.json →
   goldenhour): the ER desk and the administrator console.

   The screens are files inside this program, served on app://goldenhour.
   Nothing of them comes from the internet. Only data does: a request the
   screens make to /api is passed on to the GoldenHour server on AWS, and the
   live channel (Socket.IO) connects to the same server. The program opens
   with no connection at all and says so.
   ========================================================================== */
'use strict';
const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, net, powerSaveBlocker, protocol, safeStorage, screen, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { locate } = require('./location');
const device = require('./device');

const P = require('./package.json').goldenhour;
const VERSION = require('./package.json').version;
const ORIGIN = 'app://goldenhour';
const WEB = path.join(__dirname, 'web');
const SERVER = serverAddress('GOLDENHOUR_SERVER', P.server);
/* Administration answers on a private address (Tailscale); waking the server
   and the links given to hospitals use the public one. */
const PUBLIC_SERVER = serverAddress('GOLDENHOUR_PUBLIC_SERVER', process.env.GOLDENHOUR_SERVER ? SERVER : P.publicServer || SERVER);
const PRIVATE_ONLY = PUBLIC_SERVER !== SERVER;
const HIDDEN_FLAG = '--hidden';

/* The server is fixed when the program is built. GOLDENHOUR_SERVER points a
   test copy elsewhere: https anywhere, plain http only on this computer. */
function serverAddress(name, fixed) {
  const asked = process.env[name];
  if (asked) {
    try {
      const u = new URL(asked);
      if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return u.origin;
    } catch (_) { /* fall through */ }
  }
  return fixed;
}

app.setAppUserModelId(P.appId);
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
/* An ER screen must sound its alert without anyone having clicked first, and
   keep working while another window covers it. */
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

let win = null, tray = null, quitting = false, waiting = 0;

/* ── settings, one small file per Windows user ───────────────────────────── */
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = { alerts: true, front: true, background: P.background, bounds: null, maximized: true, toldAboutTray: false };
let settings = Object.assign({}, DEFAULTS);
function loadSettings() {
  try { settings = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'))); } catch (_) { /* first start */ }
}
function saveSettings() {
  try {
    const tmp = SETTINGS_FILE() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(settings)); fs.renameSync(tmp, SETTINGS_FILE());
  } catch (_) { /* a full disk must not stop the desk */ }
}

/* Start with Windows: the installer writes the entry for this user, or for
   everyone on the PC; the second kind cannot be changed from here. */
const LOGIN_ITEM = { path: process.execPath, args: [HIDDEN_FLAG], name: P.productName };
function startsAtLogin() {
  if (process.platform !== 'win32') return { on: false, everyone: false };
  const s = app.getLoginItemSettings(LOGIN_ITEM);
  const everyone = (s.launchItems || []).some(i => i.scope === 'machine' && i.name === P.productName && i.enabled);
  return { on: everyone || s.openAtLogin, everyone };
}
function setStartsAtLogin(on) { if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings(Object.assign({ openAtLogin: on }, LOGIN_ITEM)); }

function publicSettings() {
  const login = startsAtLogin();
  return { alerts: settings.alerts, front: settings.front, background: settings.background, startAtLogin: login.on, startAtLoginFixed: login.everyone };
}
function setSetting(key, on) {
  if (key === 'startAtLogin') setStartsAtLogin(on);
  else if (key === 'alerts' || key === 'front' || key === 'background') { settings[key] = on; saveSettings(); }
  buildMenu();
  if (win) win.webContents.send('gh:settings-changed', publicSettings());
  return publicSettings();
}

/* ── the screens and the data behind them ────────────────────────────────── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const TILES = 'https://tile.openstreetmap.org';
const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: " + TILES,
  "connect-src 'self' " + SERVER + ' ' + SERVER.replace(/^http/, 'ws'), "font-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

async function serveFile(pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (_) { return new Response('Bad address', { status: 400 }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(WEB, rel));
  if (file !== WEB && !file.startsWith(WEB + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const body = await fs.promises.readFile(file);
    return new Response(body, { headers: { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache',
      'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
  } catch (_) { return new Response('Not found', { status: 404 }); }
}
const PASS_ON = ['accept', 'authorization', 'content-type', 'x-client-request-id', 'x-fhir-key', 'x-goldenhour-device'];
async function passToServer(request, url) {
  const headers = {};
  for (const h of PASS_ON) { const v = request.headers.get(h); if (v) headers[h] = v; }
  headers['x-goldenhour-app'] = P.product + '/' + VERSION;
  const init = { method: request.method, headers, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: request.signal };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.arrayBuffer();
  try {
    const r = await net.fetch((url.pathname === '/wake' ? PUBLIC_SERVER : SERVER) + url.pathname + url.search, init);
    const out = new Headers(r.headers);
    /* Already unpacked by the time it gets here. */
    out.delete('content-encoding'); out.delete('content-length'); out.delete('set-cookie');
    return new Response(r.status === 204 || r.status === 304 ? null : r.body, { status: r.status, headers: out });
  } catch (_) { return Response.error(); }          // the page says it could not reach the server
}
function handle(request) {
  const url = new URL(request.url);
  if (url.host !== 'goldenhour') return new Response('Not found', { status: 404 });
  if (url.pathname.startsWith('/api/') || url.pathname === '/wake' || url.pathname === '/health') return passToServer(request, url);
  return serveFile(url.pathname);
}

function prepareSession(ses) {
  /* Location, microphone and camera only for GoldenHour's own screens. */
  const ALLOWED = new Set(['media', 'geolocation', 'notifications', 'clipboard-sanitized-write', 'fullscreen']);
  const own = u => String(u || '').startsWith(ORIGIN + '/') || u === ORIGIN;
  ses.setPermissionRequestHandler((wc, permission, done, details) => done(ALLOWED.has(permission) && own(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((_wc, permission, origin) => ALLOWED.has(permission) && own(origin));
  /* The live channel and the map tiles go straight to their servers. Both want
     to know which site is asking; app:// means nothing to them. */
  const wire = { urls: [SERVER + '/*', SERVER.replace(/^http/, 'ws') + '/*', TILES + '/*'] };
  ses.webRequest.onBeforeSendHeaders(wire, (d, done) => {
    const h = d.requestHeaders;
    if (d.url.startsWith(TILES)) h.Referer = P.server + '/';
    else if (h.Origin) h.Origin = SERVER;
    done({ requestHeaders: h });
  });
  ses.webRequest.onHeadersReceived({ urls: [SERVER + '/socket.io/*'] }, (d, done) => {
    const h = d.responseHeaders || {};
    for (const k of Object.keys(h)) if (/^access-control-allow-(origin|credentials)$/i.test(k)) delete h[k];
    h['Access-Control-Allow-Origin'] = [ORIGIN];
    done({ responseHeaders: h });
  });
}

/* ── windows ─────────────────────────────────────────────────────────────── */
const PAGE = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false, spellcheck: false };

function openOutside(url) {
  let u; try { u = new URL(url); } catch (_) { return; }
  if (u.protocol === 'app:') u = new URL(SERVER + u.pathname + u.search + u.hash);       // a page this program does not have
  if (u.protocol === 'https:' || u.protocol === 'tel:' || u.protocol === 'mailto:' || u.origin === SERVER) shell.openExternal(u.href);
}
function hasPage(url) {
  try { const u = new URL(url); return u.origin === ORIGIN || (u.protocol === 'app:' && u.host === 'goldenhour') ? fs.existsSync(path.join(WEB, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname)) : false; }
  catch (_) { return false; }
}
function guard(wc) {
  wc.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url === '' || url.startsWith('blob:' + ORIGIN) || hasPage(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 820, autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png'), title: P.productName, webPreferences: Object.assign({}, PAGE, { plugins: true }) } };
    }
    openOutside(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', e => {
    if (e.url.startsWith('blob:' + ORIGIN) || hasPage(e.url)) return;
    e.preventDefault(); openOutside(e.url);
  });
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}

function onScreen(b) {
  return b && screen.getAllDisplays().some(d => b.x < d.workArea.x + d.workArea.width - 80 && b.x + b.width > d.workArea.x + 80 && b.y >= d.workArea.y - 20 && b.y < d.workArea.y + d.workArea.height - 80);
}
function createWindow(hidden) {
  const size = onScreen(settings.bounds) ? settings.bounds : { width: 1360, height: 860 };
  win = new BrowserWindow(Object.assign({ minWidth: 380, minHeight: 480, show: false, backgroundColor: '#F4F6FA', title: P.productName, icon: path.join(__dirname, 'icon.png'), webPreferences: PAGE }, size));
  if (settings.maximized && !hidden) win.maximize();
  if (!hidden) win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  const remember = () => { if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return; settings.maximized = win.isMaximized(); if (!settings.maximized) settings.bounds = win.getBounds(); saveSettings(); };
  win.on('close', e => {
    remember();
    if (quitting || !P.background || !settings.background) return;
    e.preventDefault(); win.hide();
    if (!settings.toldAboutTray) {
      settings.toldAboutTray = true; saveSettings();
      notify({ title: P.productName + ' is still running', body: 'New cases still alert this PC. To stop it, right-click the GoldenHour icon next to the clock and choose Quit.' });
    }
  });
  win.on('closed', () => { win = null; if (!quitting) app.quit(); });
  win.webContents.on('render-process-gone', (_e, d) => { if (!quitting && d.reason !== 'clean-exit') setTimeout(() => { if (win) win.loadURL(ORIGIN + P.start); }, 1000); });
  win.loadURL(ORIGIN + P.start);
}
function showWindow() {
  if (!win) { createWindow(false); return; }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) { if (settings.maximized) win.maximize(); win.show(); }
  win.focus();
}

/* ── alerts ──────────────────────────────────────────────────────────────── */
const shown = new Set();
function notify(a) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: a.title, body: a.body, icon: path.join(__dirname, 'icon.png'), silent: true, urgency: a.urgent ? 'critical' : 'normal', timeoutType: a.urgent ? 'never' : 'default' });
  n.on('click', () => { shown.delete(n); showWindow(); });
  n.on('close', () => shown.delete(n));
  shown.add(n); n.show();                                  // kept, or its click is lost
}
function onAlert(a) {
  if (!win || win.isFocused()) return;                     // the screen itself is showing it, with its sound
  if (settings.alerts) notify(a);
  if (settings.front && (a.kind === 'new' || a.kind === 'incident')) {
    /* In view above other windows, without taking the keyboard. */
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.showInactive();
    win.moveTop();
  }
  win.flashFrame(true);
}

/* ── can this PC reach administration? ───────────────────────────────────── */
/* 'ok' | 'starting' (asleep: asked to wake) | 'tailscale' (the server is up,
   but this PC is not on the private network) | 'offline'. */
async function connection() {
  const ask = async (base, ms) => { try { return (await net.fetch(base + '/health', { cache: 'no-store', signal: AbortSignal.timeout(ms) })).status; } catch (_) { return 0; } };
  const here = await ask(SERVER, 6000);
  if (here === 200) return 'ok';
  const there = PRIVATE_ONLY ? await ask(PUBLIC_SERVER, 9000) : here;
  if (there === 200) return 'tailscale';
  if (!there) return 'offline';
  net.fetch(PUBLIC_SERVER + '/wake', { cache: 'no-store' }).catch(() => {});
  return 'starting';
}

/* ── menu and tray ───────────────────────────────────────────────────────── */
async function checkConnection() {
  const state = await connection(), ok = state === 'ok';
  const text = { ok: 'Connected to the GoldenHour server.', starting: 'The GoldenHour server is starting up. This takes a few minutes; the program reconnects by itself.',
    tailscale: 'This PC is online, but not connected to Tailscale. Open Tailscale next to the clock and choose Connect.', offline: 'This PC cannot reach the GoldenHour server. Check its internet connection.' }[state];
  const opts = { type: ok ? 'info' : 'warning', title: P.productName, message: text, buttons: ['OK'] };
  if (win) dialog.showMessageBox(win, opts); else dialog.showMessageBox(opts);
}
async function askQuit() {
  if (P.background && win) {
    const r = await dialog.showMessageBox({ type: 'question', title: P.productName, message: 'Quit ' + P.productName + '?', detail: 'This PC will not show or sound new cases until you open it again.', buttons: ['Quit', 'Keep running'], defaultId: 1, cancelId: 1, noLink: true });
    if (r.response !== 0) return;
  }
  quitting = true; app.quit();
}
function buildMenu() {
  const s = publicSettings();
  const tick = (label, key, on, extra) => Object.assign({ label, type: 'checkbox', checked: on, click: i => setSetting(key, i.checked) }, extra);
  const own = [tick('Start when Windows starts', 'startAtLogin', s.startAtLogin, { enabled: process.platform === 'win32' && app.isPackaged && !s.startAtLoginFixed })];
  if (P.background) own.push(
    tick('Keep running when the window is closed', 'background', s.background),
    tick('Show Windows notifications', 'alerts', s.alerts),
    tick('Bring the window up for a new case', 'front', s.front));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'GoldenHour', submenu: own.concat([{ type: 'separator' }, { label: 'Quit', accelerator: 'Ctrl+Q', click: askQuit }]) },
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'F5', click: () => win && win.loadURL(ORIGIN + P.start) }, { type: 'separator' },
      { role: 'resetZoom', label: 'Actual size' }, { role: 'zoomIn', label: 'Larger', accelerator: 'Ctrl+=' }, { role: 'zoomOut', label: 'Smaller' }, { type: 'separator' },
      { role: 'togglefullscreen', label: 'Full screen', accelerator: 'F11' }] },
    { label: 'Help', submenu: [
      { label: 'Check the connection', click: checkConnection },
      { label: 'About ' + P.productName, click: () => dialog.showMessageBox({ type: 'info', title: 'About', message: P.productName + ' ' + VERSION, detail: 'Server: ' + SERVER.replace(/^https?:\/\//, '') + '\nThis PC: ' + os.hostname(), buttons: ['OK'] }) }] },
  ]));
  if (tray) {
    tray.setToolTip(P.productName + (waiting ? ' — ' + waiting + ' incoming' : ''));
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open ' + P.productName, click: showWindow }, { type: 'separator' }, { label: 'Quit', click: askQuit }]));
  }
}

/* ── the page's few requests ─────────────────────────────────────────────── */
const fromPage = e => { const u = e.senderFrame && e.senderFrame.url; return !!u && u.startsWith(ORIGIN + '/') && e.senderFrame === e.sender.mainFrame; };
ipcMain.on('gh:info', e => { e.returnValue = fromPage(e) || (e.senderFrame && String(e.senderFrame.url).startsWith(ORIGIN)) ? { product: P.product, version: VERSION, server: SERVER, publicServer: PUBLIC_SERVER, privateOnly: PRIVATE_ONLY, pcName: os.hostname() } : null; });
ipcMain.on('gh:alert', (e, a) => { if (fromPage(e)) onAlert(a); });
ipcMain.on('gh:waiting', (e, n) => { if (fromPage(e) && n !== waiting) { waiting = n; buildMenu(); } });
ipcMain.handle('gh:settings', e => (fromPage(e) ? publicSettings() : null));
ipcMain.handle('gh:set', (e, key, on) => (fromPage(e) ? setSetting(key, on) : null));
ipcMain.handle('gh:device-key', e => (fromPage(e) ? device.publicKey(app.getPath('userData'), safeStorage) : null));
ipcMain.handle('gh:device-sign', (e, text) => (fromPage(e) ? device.sign(app.getPath('userData'), safeStorage, text) : null));
ipcMain.handle('gh:connection', e => (fromPage(e) ? connection() : null));
ipcMain.handle('gh:locate', e => (fromPage(e) ? locate() : null));

/* ── start ───────────────────────────────────────────────────────────────── */
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('web-contents-created', (_e, wc) => guard(wc));
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    loadSettings();
    protocol.handle('app', handle);
    prepareSession(session.defaultSession);
    const hidden = process.argv.includes(HIDDEN_FLAG) && P.background;
    if (P.background) {
      tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }));
      tray.on('click', showWindow);
      powerSaveBlocker.start('prevent-app-suspension');
    }
    buildMenu(); createWindow(hidden);
  });
}
