/* ============================================================================
   Puts one program together in build/<product>: the window code from src/ and
   the screens themselves — pages, scripts, styles, fonts, map library — copied
   from the web version, so the program needs no website, only the data server.

     node scripts/bundle.js desk|admin
   ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const PUBLIC = path.join(REPO, 'backend', 'public');
const VENDOR = [path.join(REPO, 'app', 'www', 'vendor'), path.join(PUBLIC, 'vendor')];

function bundle(which) {
  const p = require('../products')[which];
  if (!p) throw new Error('Which program? desk or admin');
  const out = path.join(ROOT, 'build', which), web = path.join(out, 'web');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(web, { recursive: true });

  for (const f of fs.readdirSync(path.join(ROOT, 'src'))) fs.copyFileSync(path.join(ROOT, 'src', f), path.join(out, f));
  fs.cpSync(path.join(ROOT, 'art', which + '.png'), path.join(out, 'icon.png'));
  for (const v of VENDOR) fs.cpSync(v, path.join(web, 'vendor'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'page'), path.join(web, 'desktop'), { recursive: true });

  const dir = path.join(web, which === 'desk' ? 'hospital' : 'admin');
  /* The admin pages borrow common files from the ER desk, as on the server. */
  fs.cpSync(path.join(PUBLIC, 'hospital'), dir, { recursive: true });
  if (which === 'admin') {
    for (const f of ['index.html', 'board.js', 'main.js', 'push.js', 'rtc-call.js', 'device.js']) fs.rmSync(path.join(dir, f));
    fs.cpSync(path.join(PUBLIC, 'admin'), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'address.js'), '/* The program itself knows its addresses (preload.js). */\n');
  } else {
    /* Windows notifications replace the browser's push service. */
    fs.renameSync(path.join(web, 'desktop', 'alerts.js'), path.join(dir, 'push.js'));
  }
  for (const f of ['sw.js', 'manifest.json']) fs.rmSync(path.join(dir, f), { force: true });
  fs.rmSync(path.join(web, 'desktop', 'alerts.js'), { force: true });

  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const file = path.join(dir, f);
    let html = fs.readFileSync(file, 'utf8').replace(/^<link rel="(manifest|apple-touch-icon)".*\n/gm, '');
    const at = html.indexOf('<script src=');
    if (at === -1) throw new Error('No script in ' + f);
    html = html.slice(0, at) + '<script src="/desktop/desktop.js"></script>\n' + html.slice(at);
    html = html.replace('</head>', '<link rel="stylesheet" href="/desktop/desktop.css">\n</head>');
    fs.writeFileSync(file, html);
  }

  const version = require('../package.json').version;
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({
    name: p.name, productName: p.productName, version, description: p.description, author: 'GoldenHour', main: 'main.js', goldenhour: p,
  }, null, 2));
  return out;
}
module.exports = bundle;
if (require.main === module) console.log('bundled ' + bundle(process.argv[2]));
