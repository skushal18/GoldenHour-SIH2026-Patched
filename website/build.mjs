/* Builds the GoldenHour product site into ./public.
   Plain HTML pages with one shared header, footer and icon set.
   Run: node build.mjs   (no dependencies) */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'public');
const REPO = 'https://github.com/skushal18/GoldenHour';
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
/* Content hash per file, so a changed stylesheet or script gets a new URL and no browser keeps an old copy. */
const ver = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', f))).digest('hex').slice(0, 10);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- Icons (24px, stroke) ---------- */
const P = {
  siren: '<path d="M7 18v-6a5 5 0 0 1 10 0v6"/><path d="M5 21h14v-3H5z"/><path d="M12 3v1M4.2 6.2l.7.7M19.8 6.2l-.7.7M2 13h1M21 13h1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 5-5.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  map: '<path d="m9 4-6 2.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  bed: '<path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="2"/>',
  heart: '<path d="M20.8 8.6a5 5 0 0 0-8.8-3.2 5 5 0 0 0-8.8 3.2c0 6 8.8 11 8.8 11s8.8-5 8.8-11z"/><path d="M3.5 12h4l2-3 3 6 2-3h6"/>',
  brain: '<path d="M9 4.5a3 3 0 0 0-5 2.2 3 3 0 0 0-1 5.3 3 3 0 0 0 2 4.7A3 3 0 0 0 9 19.5V4.5z"/><path d="M15 4.5a3 3 0 0 1 5 2.2 3 3 0 0 1 1 5.3 3 3 0 0 1-2 4.7 3 3 0 0 1-4 2.8V4.5z"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  wifiOff: '<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.5M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5"/><circle cx="12" cy="20" r=".8"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20"/><path d="M10 7v4M8 9h4M8 15h4M8 18h4"/>',
  route: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/>',
  message: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.8A8 8 0 1 1 21 12z"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11l2 2 4-4M9 17h6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  monitor: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-9-1 2-2 3-3 3 0-2-1-4-3-6 0 4-4 7-4 12a7 7 0 0 0 7 7z"/>',
  baby: '<circle cx="12" cy="8" r="5"/><path d="M10 7.5h.01M14 7.5h.01M10.5 10a2 2 0 0 0 3 0M6 21a6 6 0 0 1 12 0"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
};
const icon = (n, cls = '') => '<svg class="' + cls + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + P[n] + '</svg>';

/* ---------- Shared parts ---------- */
const NAV = [
  ['index.html', 'Product'], ['showcase.html', 'Showcase'], ['about.html', 'About'], ['developers.html', 'Developers'], ['contact.html', 'Contact'],
];
function head(page, title, desc) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#f6f7fb">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:image" content="assets/shots/desk-board.webp">
<link rel="icon" href="assets/img/favicon.png">
<link rel="preload" href="assets/fonts/google-sans-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="assets/site.css?v=${ver('site.css')}">
<script>document.documentElement.classList.add('js')</script>
</head>
<body data-page="${page}">
<a class="skip" href="#main">Skip to content</a>
<div class="glow" aria-hidden="true"></div>
<header class="site-head" id="top">
  <nav class="wrap nav" aria-label="Main">
    <a class="brand" href="index.html" aria-label="GoldenHour home"><img src="assets/img/logo.png" alt="" width="36" height="36"><span>Golden<b>Hour</b></span></a>
    <ul class="nav-links" id="navLinks">
      ${NAV.map(([href, label]) => `<li><a href="${href}"${href === page ? ' aria-current="page"' : ''}>${label}</a></li>`).join('\n      ')}
    </ul>
    <a class="btn btn-sun btn-sm nav-cta" href="index.html#demo">${icon('play')} Watch the demo</a>
    <button class="menu-btn" id="menuBtn" aria-expanded="false" aria-controls="navLinks" aria-label="Menu">${icon('menu')}</button>
  </nav>
</header>
<main id="main">
`;
}
const FOOT = `</main>
<footer class="site-foot">
  <div class="wrap">
    <div class="foot-grid">
      <div>
        <a class="brand" href="index.html"><img src="assets/img/logo.png" alt="" width="36" height="36"><span>Golden<b>Hour</b></span></a>
        <p style="max-width:340px;margin:16px 0 0">Pre-arrival coordination between ambulance crews and hospital emergency departments.</p>
      </div>
      <div><h4>Product</h4><ul>
        <li><a href="index.html#how">How it works</a></li><li><a href="index.html#demo">Demo</a></li><li><a href="showcase.html">Showcase</a></li><li><a href="index.html#products">The three parts</a></li></ul></div>
      <div><h4>See it</h4><ul>
        <li><a href="index.html#demo">Recorded demo</a></li><li><a href="showcase.html#desk">ER desk screens</a></li><li><a href="showcase.html#app">Ambulance app screens</a></li><li><a href="showcase.html#admin">Admin console screens</a></li></ul></div>
      <div><h4>Team</h4><ul>
        <li><a href="about.html">About</a></li><li><a href="developers.html">Developers</a></li><li><a href="${REPO}" target="_blank" rel="noopener">Source code</a></li><li><a href="contact.html">Contact</a></li></ul></div>
    </div>
    <div class="foot-note"><span>© 2026 GoldenHour · Mihir Mishra (lead), Kushal S, Kousthub R Aithal, Lakshitha M</span><span>Decision support, not a certified medical device. Priority is computed from vitals, never a diagnosis.</span></div>
  </div>
</footer>
<script src="assets/vendor/gsap.min.js?v=${ver('vendor/gsap.min.js')}" defer></script>
<script src="assets/vendor/ScrollTrigger.min.js?v=${ver('vendor/ScrollTrigger.min.js')}" defer></script>
<script src="assets/site.js?v=${ver('site.js')}" defer></script>
</body>
</html>
`;

const browser = (src, alt, url = 'GoldenHour · ER desk', w = 2160, h = 1350) =>
  `<div class="browser"><div class="browser-bar" aria-hidden="true"><i></i><i></i><i></i><span>${url}</span></div><img src="${src}" alt="${esc(alt)}" width="${w}" height="${h}" loading="lazy" decoding="async"></div>`;
const phone = (src, alt) => `<div class="phone"><img src="${src}" alt="${esc(alt)}" width="780" height="1688" loading="lazy" decoding="async"></div>`;
const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

/* ======================================================================
   Home
   ====================================================================== */
function home() {
  const demo = read('assets/video/demo-chapters.json');
  const tickerHosp = [
    ["St John's Medical College Hospital", '3 resus beds · 2 ventilators', ''], ['Victoria Hospital', '1 resus bed', 'low'],
    ['Bowring & Lady Curzon Hospital', 'On diversion', 'full'], ['Sri Jayadeva Institute of Cardiovascular Sciences', '2 resus beds · cath lab', ''],
    ['NIMHANS', '2 resus beds · neurosurgery', ''], ['Bangalore Medical College', '4 resus beds', ''], ['ESI Hospital, Indiranagar', '1 ventilator', 'low'],
  ];
  const tick = tickerHosp.map(([n, b, c]) => `<span class="ticker-item"><i class="${c}"></i><b>${esc(n)}</b>${esc(b)}</span>`).join('');
  const steps = [
    ['The crew sends one alert', 'Case type, vitals, a FAST-ED stroke or trauma screen and the ATMIST handover, by tap or by voice. No hospital to choose — that is the point.', phone('assets/shots/app-stroke.webp', 'Ambulance app: FAST-ED stroke screen scoring 5 of 9'), 'Ambulance app · stroke screen'],
    ['Every capable ER sees it at once', 'Hospitals in range that can treat it get the alert with a chime: priority, vitals, what the patient needs and whether they have it.', browser('assets/shots/desk-board.webp', 'ER desk with an incoming red road-accident alert, live map and capacity'), 'ER desk · incoming alert'],
    ['First to accept takes the patient', 'One tap. Every other desk is cleared. The ER assigns a bay, calls the stroke or trauma team and ticks off what is ready.', browser('assets/shots/desk-team.webp', 'ER desk: alerting the stroke team for an accepted case'), 'ER desk · team alert'],
    ['The crew drives, the ER follows live', 'The app becomes the trip: route, ETA and turn-by-turn. The desk watches the ambulance on a live map, with messages both ways.', phone('assets/shots/app-trip.webp', 'Ambulance app trip screen with live map and Navigate button'), 'Ambulance app · trip'],
    ['Ready at the door', 'Two minutes out the desk counts down with one chime. The crew sees the bay and reads the handover. The offload clock runs until handover.', phone('assets/shots/app-arriving.webp', 'Ambulance app arriving screen: go to Resus 2'), 'Ambulance app · arriving'],
  ];
  const chapters = demo.chapters.map((c, i) => `<li><button type="button" data-t="${c.t}" data-i="${i}"><time>${fmt(c.t)}</time><span>${esc(c.label)}<br><span class="side ${c.side}">${c.side === 'app' ? 'Ambulance app' : 'ER desk'}</span></span></button></li>`).join('');
  const feat = [
    ['wifiOff', 'Works on a bad signal', 'An offline outbox keeps the case until the network is back. A repeat send never makes a second case.'],
    ['map', 'Offline map', 'The Android app keeps the map tiles it has shown, so the route still draws with no signal.'],
    ['mic', 'Voice input', 'Speak the vitals — “BP 120 over 80, pulse 96” — and the fields fill themselves.'],
    ['sun', 'Sunlight, Night, Large', 'High contrast for midday glare, dark for night shifts, big buttons for gloved hands.'],
    ['globe', 'Six languages', 'English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు and मराठी — in the app, the ER desk and admin, with one tap.'],
    ['lock', 'Secure by default', 'Authenticator codes, per-ambulance logins, and ER desks that open only on approved PCs. A stolen password is not enough.'],
    ['chart', 'Measured, not guessed', 'Time to accept, warning before arrival and offload time against the 30-minute target, per hospital.'],
    ['shield', 'Privacy first', 'Metrics are de-identified: no names, notes, photos or locations leave the case.'],
  ].map(([i, t, d]) => `<article class="fcard" data-reveal><div class="ico">${icon(i)}</div><h3>${t}</h3><p>${d}</p></article>`).join('');

  return head('index.html', 'GoldenHour — every second matters', 'One alert from the ambulance reaches every capable emergency department at once. The first to accept takes the patient, and both follow the ambulance live to the door.') + `
<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <span class="badge"><b>Pilot-ready</b> Emergency response &amp; hospital coordination</span>
      <h1><span class="line"><span>Every second</span></span><span class="line"><span class="sun-text">matters.</span></span></h1>
      <p class="lead">One alert from the ambulance reaches every capable emergency department at once. The first to accept takes the patient — and both follow the ambulance, live, to the door.</p>
      <div class="hero-actions">
        <a class="btn btn-sun" href="#demo">${icon('play')} Watch the demo</a>
        <a class="btn btn-ghost" href="showcase.html">See every screen ${icon('arrowRight')}</a>
      </div>
      <div class="hero-meta">
        <span>${icon('checkCircle')} Live on AWS</span><span>${icon('checkCircle')} Android app + web</span><span>${icon('checkCircle')} Six languages</span>
      </div>
    </div>
    <div class="stage" id="stage" role="img" aria-label="Animation: an ambulance sends one alert, nearby hospitals light up, one accepts and the route to it is drawn">
      ${heroSvg()}
      <div class="float-card fc-alert"><span class="dot">${icon('siren')}</span><span><span class="pill pill-red">Red · critical</span><b>Road accident — 2 patients</b><small>Sent to 6 hospitals within 15 km</small></span></div>
      <div class="float-card fc-accept"><span class="dot">${icon('check')}</span><span><b>Accepted in 7 s</b><small>St John's · Resus 2 · trauma team</small></span></div>
      <div class="float-card fc-arrive"><span class="dot">${icon('clock')}</span><span><b>Arriving in 2 min</b><small>Bay ready · CT warned</small></span></div>
    </div>
  </div>
</section>

<div class="ticker" aria-label="Example of the live beds ticker in the ambulance app (demo data)">
  <div class="ticker-track">${tick}${tick}</div>
</div>

<section class="section" id="problem">
  <div class="wrap">
    <div class="section-head" data-reveal>
      <span class="eyebrow">The problem</span>
      <h2>The golden hour is lost <span class="sun-text">on the phone.</span></h2>
      <p class="lead">The first hour after a serious injury, a stroke or a heart attack decides the outcome. Today a crew phones hospitals one at a time to find a bed — and the hospital that says yes learns almost nothing until the doors open.</p>
    </div>
    <div class="stats">
      <div class="stat" data-reveal><div class="num"><span data-count="168491" data-locale="en-IN">1,68,491</span></div><p>people died in road crashes in India in a single year.</p><cite>Ministry of Road Transport &amp; Highways, Road Accidents in India 2022</cite></div>
      <div class="stat" data-reveal><div class="num"><span data-count="1.9" data-dec="1">1.9</span>M</div><p>brain cells are lost every minute a large stroke goes untreated.</p><cite>Saver JL, “Time is brain — quantified”, Stroke 2006</cite></div>
      <div class="stat" data-reveal><div class="num"><span data-count="60">60</span> min</div><p>the golden hour — when getting to the right hospital, ready and waiting, changes outcomes most.</p><cite>Trauma care principle</cite></div>
    </div>
  </div>
</section>

<section class="section" id="how" style="padding-top:0">
  <div class="wrap">
    <div class="section-head" data-reveal>
      <span class="eyebrow">How it works</span>
      <h2>Five steps. <span class="sun-text">One message.</span></h2>
    </div>
    <div class="story">
      <ol class="steps">
        ${steps.map((s, i) => `<li class="step${i === 0 ? ' on' : ''}" data-step="${i}"><h3>${s[0]}</h3><p>${s[1]}</p><div class="step-shot">${s[2]}</div></li>`).join('\n        ')}
      </ol>
      <div class="story-visual" aria-hidden="true">
        <div class="device-stage">
          ${steps.map((s, i) => `<div class="shot-layer${i === 0 ? ' on' : ''}" data-layer="${i}">${s[2].replace(/ loading="lazy"/, '')}<span class="shot-caption">${s[3]}</span></div>`).join('\n          ')}
        </div>
      </div>
    </div>
  </div>
</section>

<section class="section" id="demo" style="padding-top:0">
  <div class="wrap">
    <div class="section-head" data-reveal>
      <span class="eyebrow">Demo · real recording</span>
      <h2>Watch a stroke case, <span class="sun-text">end to end.</span></h2>
      <p class="lead">Recorded from the real system: the ER desk on the left, the ambulance app on the right, at the same moment. Click a chapter to jump.</p>
    </div>
    <div class="player" data-player>
      <div class="player-main" data-reveal>
        <div class="browser"><div class="browser-bar" aria-hidden="true"><i></i><i></i><i></i><span>GoldenHour · ER desk + ambulance app, side by side</span></div>
          <video id="demoVideo" src="assets/video/demo.mp4" poster="assets/video/demo-poster.webp" muted playsinline preload="metadata" controls width="1920" height="1080" data-autoplay></video>
        </div>
        <div class="player-bar" aria-hidden="true"><i></i></div>
        <div class="legend"><span class="l-desk">ER desk</span><span class="l-app">Ambulance app</span><span class="muted">${fmt(demo.duration)} · no sound</span></div>
      </div>
      <ol class="chapters" aria-label="Chapters">${chapters}</ol>
    </div>
  </div>
</section>

<section class="section" id="products" style="padding-top:0">
  <div class="wrap">
    <div class="section-head" data-reveal>
      <span class="eyebrow">The three parts</span>
      <h2>Built for the crew, the ER <span class="sun-text">and the network.</span></h2>
    </div>
    <div class="ptabs" role="tablist" aria-label="Product parts">
      <button role="tab" id="t-app" aria-controls="p-app" aria-selected="true">Ambulance app</button>
      <button role="tab" id="t-desk" aria-controls="p-desk" aria-selected="false" tabindex="-1">ER desk</button>
      <button role="tab" id="t-admin" aria-controls="p-admin" aria-selected="false" tabindex="-1">Admin console</button>
    </div>
    <div class="ppanel phone-panel" role="tabpanel" id="p-app" aria-labelledby="t-app">
      <div class="pp-visual phones-duo">${phone('assets/shots/app-home.webp', 'Ambulance app home with the live beds ticker')}${phone('assets/shots/app-chat.webp', 'Ambulance app: messages with the ER')}</div>
      <div>
        <h3 style="font-size:clamp(26px,3vw,36px)">One screen to alert. One screen to drive.</h3>
        <ul class="flist">
          <li>${icon('siren')}<span><b>One-screen alert</b> — vitals flagged as you type, photos tagged ECG first.</span></li>
          <li>${icon('brain')}<span><b>FAST-ED, heart and trauma screens</b> that send the case only to hospitals that can treat it.</span></li>
          <li>${icon('clipboard')}<span><b>ATMIST handover</b> — age, time, mechanism, injuries, signs, treatment — ready to read out.</span></li>
          <li>${icon('route')}<span><b>Trip mode</b> with live map, ETA, turn-by-turn, divert and a crew checklist.</span></li>
          <li>${icon('bed')}<span><b>Live beds ticker</b> of hospitals within 20 km, updated by the ER desks.</span></li>
        </ul>
      </div>
    </div>
    <div class="ppanel" role="tabpanel" id="p-desk" aria-labelledby="t-desk" hidden>
      <div>
        <h3 style="font-size:clamp(26px,3vw,36px)">Know before the doors open.</h3>
        <ul class="flist">
          <li>${icon('siren')}<span><b>Incoming alerts with a chime</b> — first to accept takes the patient.</span></li>
          <li>${icon('map')}<span><b>Live map and ETA</b>, with a two-minute countdown and one chime.</span></li>
          <li>${icon('users')}<span><b>Bay, teams and get-ready</b> checklist — the crew sees every tick.</span></li>
          <li>${icon('message')}<span><b>Messages per case</b> with quick replies, and a deterioration alert.</span></li>
          <li>${icon('clock')}<span><b>Offload clock</b> to handover, capacity, diversion and transfer.</span></li>
          <li>${icon('building')}<span><b>A Windows program</b> with its own setup file, starting with the PC, or the same desk in a browser.</span></li>
        </ul>
      </div>
      <div class="pp-visual">${browser('assets/shots/desk-chat.webp', 'ER desk: messages with the crew for an accepted stroke case')}</div>
    </div>
    <div class="ppanel" role="tabpanel" id="p-admin" aria-labelledby="t-admin" hidden>
      <div>
        <h3 style="font-size:clamp(26px,3vw,36px)">See the whole network.</h3>
        <ul class="flist">
          <li>${icon('globe')}<span><b>All 29,844 hospitals</b> of the national directory, from India to state to district on one mind map.</span></li>
          <li>${icon('lock')}<span><b>Approved PCs</b> for every ER desk: approve, rename, remove at once.</span></li>
          <li>${icon('building')}<span><b>Hospital logins and capability tags</b> — thrombectomy, cath lab, trauma, burns…</span></li>
          <li>${icon('phone')}<span><b>Ambulance sign-in codes</b>, phones and crews on shift.</span></li>
          <li>${icon('map')}<span><b>Network capacity map</b> and a list of data to fix.</span></li>
          <li>${icon('chart')}<span><b>Benchmarks</b> against the 30-minute offload target, and a printable weekly report.</span></li>
          <li>${icon('shield')}<span><b>Audit log, authenticator codes</b> and de-identified metrics export.</span></li>
        </ul>
      </div>
      <div class="pp-visual">${browser('assets/shots/admin-mindmap.webp', 'Admin console: every hospital in India as a mind map of states', 'GoldenHour · Admin console')}</div>
    </div>
  </div>
</section>

<section class="section" id="routing" style="padding-top:0">
  <div class="wrap two-col">
    <div class="section-head" data-reveal style="margin-bottom:0">
      <span class="eyebrow">Smart routing</span>
      <h2>The right hospital, <span class="sun-text">not just the nearest.</span></h2>
      <p class="lead">Field screens in the app score the patient. GoldenHour then alerts only hospitals with the capability the patient needs. If none is in range, it alerts every nearby hospital and says so.</p>
    </div>
    <div class="routing">
      <div class="rrow" data-reveal><div class="from"><b>FAST-ED 4 or more</b><small>large-vessel stroke likely</small></div><div class="arrow"></div><div class="to">${icon('brain')} Thrombectomy</div></div>
      <div class="rrow" data-reveal><div class="from"><b>Stroke onset ≤ 4.5 h</b><small>clot-busting window</small></div><div class="arrow"></div><div class="to">${icon('clock')} Thrombolysis</div></div>
      <div class="rrow" data-reveal><div class="from"><b>STEMI or ROSC</b><small>on the 12-lead ECG</small></div><div class="arrow"></div><div class="to">${icon('heart')} Cath lab</div></div>
      <div class="rrow" data-reveal><div class="from"><b>Major trauma criteria</b><small>GCS, BP, mechanism</small></div><div class="arrow"></div><div class="to">${icon('siren')} Trauma centre</div></div>
      <div class="rrow" data-reveal><div class="from"><b>Burns over 20 %</b><small>body surface</small></div><div class="arrow"></div><div class="to">${icon('flame')} Burns unit</div></div>
    </div>
  </div>
</section>

<section class="section" id="field" style="padding-top:0">
  <div class="wrap">
    <div class="section-head center" data-reveal>
      <span class="eyebrow">Built for the field</span>
      <h2>Made for bad roads, <span class="sun-text">bad signal and long shifts.</span></h2>
    </div>
    <div class="fgrid">${feat}</div>
  </div>
</section>

<section class="section" style="padding-top:0">
  <div class="wrap">
    <div class="cta" data-reveal>
      <div class="cta-sun" aria-hidden="true"></div>
      <h2 style="position:relative">See every screen in action.</h2>
      <p style="position:relative">Browse the ER desk, the ambulance app and the admin console, screen by screen, with recorded demos.</p>
      <div class="hero-actions" style="position:relative">
        <a class="btn btn-sun" href="showcase.html">Open the showcase ${icon('arrowRight')}</a>
        <a class="btn btn-ghost" href="contact.html">Talk to the team</a>
      </div>
    </div>
  </div>
</section>
` + FOOT;
}

function heroSvg() {
  const streets = [
    'M-20 120 H620', 'M-20 250 H620', 'M-20 400 H620', 'M-20 500 H620',
    'M90 -20 V580', 'M210 -20 V580', 'M330 -20 V580', 'M470 -20 V580',
    'M-20 40 L640 360', 'M150 580 L560 -20',
  ];
  const hosp = [[470, 120, 'h0', 'win'], [210, 250, 'h1', ''], [90, 250, 'h2', ''], [470, 400, 'h3', 'decl'], [330, 500, 'h4', ''], [560, 250, 'h5', '']];
  return `<svg class="city" viewBox="0 0 600 552" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="routeGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#ff5f3a"/><stop offset="1" stop-color="#ffd25a"/></linearGradient>
    <radialGradient id="ambGlow"><stop offset="0" stop-color="#ff5f3a" stop-opacity=".9"/><stop offset="1" stop-color="#ff5f3a" stop-opacity="0"/></radialGradient>
  </defs>
  ${streets.map((d, i) => `<path class="street${i % 4 === 1 ? ' major' : ''}" d="${d}"/>`).join('')}
  <g id="rings">${[0, 1, 2].map(i => `<circle class="ring" cx="150" cy="400" r="20" data-ring="${i}" opacity="0"/>`).join('')}</g>
  <path id="routePath" class="route" d="M150 400 H330 V250 H470 V138" stroke-dasharray="1" stroke-dashoffset="1" pathLength="1"/>
  ${hosp.map(([x, y, id, k]) => `<g class="h-pin" id="${id}" data-kind="${k}" transform="translate(${x - 16} ${y - 16})"><rect width="32" height="32" rx="9"/><path d="M16 9v14M9 16h14"/></g>`).join('')}
  <g id="amb" class="amb" transform="translate(150 400)">
    <circle r="26" fill="url(#ambGlow)"/>
    <circle r="11" fill="#ff5f3a" stroke="#fff" stroke-width="3"/>
  </g>
</svg>`;
}

/* ======================================================================
   Showcase dashboard
   ====================================================================== */
const SHOTS = [
  ['start', 'web', 'Start page', 'Choose your role: ER desk, ambulance crew, administrator'],
  ['desk-login', 'desk', 'ER desk sign-in', 'Each hospital has its own login, with optional authenticator codes'],
  ['desk-waiting', 'desk', 'Approved PCs only', 'A new PC waits for the administrator, even with the right password'],
  ['desk-board', 'desk', 'ER desk board', 'Incoming alert, live map, capacity and today, on one screen'],
  ['desk-incoming', 'desk', 'Incoming alert card', 'Trauma screen, vitals flagged, ATMIST handover, what the patient needs'],
  ['desk-active', 'desk', 'Accepted case', 'Progress, bay, team, get-ready, live ETA and distance'],
  ['desk-team', 'desk', 'Team alert', 'Call the stroke, STEMI, trauma, paediatric, obstetric or resus team'],
  ['desk-chat', 'desk', 'Messages with the crew', 'One thread per case, with quick replies'],
  ['app-home', 'app', 'App home', 'Live beds ticker within 20 km, clock and today’s cases'],
  ['app-stroke', 'app', 'FAST-ED stroke screen', 'Scores 5 / 9 — only hospitals that can remove a clot are alerted'],
  ['app-atmist', 'app', 'ATMIST handover', 'Time, mechanism, injuries and treatment, sent with the case'],
  ['app-trip', 'app', 'Trip mode', 'Live map, route, ETA and a big Navigate button'],
  ['app-chat', 'app', 'Messages with the ER', 'Quick replies like “5 minutes out”'],
  ['app-handover', 'app', 'Handover card', 'Read it out at the door; the ER has the same card'],
  ['app-arriving', 'app', 'Arriving screen', 'Within 300 m: the bay, the teams waiting and what is ready'],
  ['admin-live', 'admin', 'Admin · live', 'Every case in the network and today’s arrivals'],
  ['admin-mindmap', 'admin', 'Every hospital in India', '29,844 hospitals: choose a state, then a district'],
  ['admin-directory', 'admin', 'Hospital directory', 'Where each hospital is, how it is, and what to do next'],
  ['admin-hospital', 'admin', 'One hospital', 'Its map, address and the steps to receiving cases'],
  ['admin-devices', 'admin', 'Devices', 'Approve, rename or remove the PCs of each ER desk'],
  ['admin-network', 'admin', 'Network capacity', 'Open, full, on diversion or stale — and data to fix'],
  ['admin-bench', 'admin', 'Benchmarks', 'Time to accept, warning before arrival, offload vs 30 minutes'],
  ['admin-ambulances', 'admin', 'Ambulances', 'Sign-in codes, the phone in each ambulance and the crew'],
  ['admin-report', 'admin', 'Weekly report', 'Printable report for the district health officer'],
];
const VIDS = [
  ['demo', 'End to end: stroke case', 'ER desk and ambulance app side by side', 'wide'],
  ['desk', 'ER desk', 'Accept, bay, team, messages, countdown, handover', ''],
  ['app', 'Ambulance app', 'Stroke screen, alert, trip, chat, arriving', ''],
  ['admin', 'Admin console tour', 'Live, network capacity, benchmarks, accounts, ambulances, metrics', 'wide'],
];
function showcase() {
  const n = c => SHOTS.filter(s => s[1] === c).length;
  const tile = (s, i) => `<figure class="tile${s[1] === 'app' ? ' tall' : ''}" data-cat="${s[1]}"><span class="tag ${s[1]}">${{ app: 'App', desk: 'ER desk', admin: 'Admin', web: 'Web' }[s[1]]}</span><button type="button" data-lb="${i}" aria-label="Open ${esc(s[2])}"><div class="thumb"><img src="assets/shots/${s[0]}.webp" alt="${esc(s[2] + ' — ' + s[3])}" loading="lazy" decoding="async"></div><figcaption><b>${esc(s[2])}</b><span>${esc(s[3])}</span></figcaption></button></figure>`;
  const vid = v => `<div class="vid ${v[3]}" data-cat="${v[0] === 'demo' ? 'all' : v[0]}"><video src="assets/video/${v[0]}.mp4" poster="assets/video/${v[0]}-poster.webp" controls muted playsinline preload="none"></video><div class="vid-meta"><b>${esc(v[1])}</b><span>${esc(v[2])}</span></div></div>`;
  const navBtn = (k, ic, label, count, on) => `<li><button type="button" data-filter="${k}" aria-pressed="${on ? 'true' : 'false'}">${icon(ic)} ${label}<span class="count">${count}</span></button></li>`;
  return head('showcase.html', 'Showcase — GoldenHour', 'Every screen of GoldenHour — ER desk, ambulance app and admin console — with recorded video demos.') + `
<section class="page-hero" style="padding-bottom:28px">
  <div class="wrap">
    <span class="eyebrow">Showcase</span>
    <h1>Every screen, <span class="sun-text">recorded live.</span></h1>
    <p class="lead">Screenshots and screen recordings from the running system. Pick a part on the left; click any screen to enlarge it.</p>
  </div>
</section>
<div class="wrap dash">
  <aside class="dash-side" aria-label="Filter">
    <h4>Browse</h4>
    <ul class="dash-nav">
      ${navBtn('all', 'grid', 'Overview', SHOTS.length + VIDS.length, true)}
      ${navBtn('videos', 'video', 'Videos', VIDS.length, false)}
      ${navBtn('desk', 'monitor', 'ER desk', n('desk'), false)}
      ${navBtn('app', 'phone', 'Ambulance app', n('app'), false)}
      ${navBtn('admin', 'settings', 'Admin console', n('admin'), false)}
    </ul>
    <div class="side-extra" style="padding:14px 10px 6px;border-top:1px solid var(--line);margin-top:8px">
      <a class="btn btn-sun btn-sm" style="width:100%" href="contact.html">Talk to the team ${icon('arrowRight')}</a>
    </div>
  </aside>
  <div class="dash-main">
    <div class="kpis" data-reveal>
      <div class="kpi"><b>3</b><span>parts: app, desk, admin</span></div>
      <div class="kpi"><b>${SHOTS.length}</b><span>screens</span></div>
      <div class="kpi"><b>${VIDS.length}</b><span>recorded demos</span></div>
      <div class="kpi"><b>2</b><span>languages</span></div>
    </div>
    <section class="dash-section" data-sec="videos">
      <h3>${icon('video')} Video demos</h3>
      <div class="vids">${VIDS.map(vid).join('')}</div>
    </section>
    <section class="dash-section" data-sec="shots">
      <h3>${icon('image')} <span id="shotsTitle">All screens</span></h3>
      <div class="gal" id="gal">${SHOTS.map(tile).join('')}</div>
    </section>
  </div>
</div>
<div class="lb" id="lb" role="dialog" aria-modal="true" aria-label="Screenshot viewer" hidden>
  <div class="lb-top"><div><b id="lbTitle"></b><span id="lbCap"></span></div><button class="icon-btn" type="button" data-lb-close aria-label="Close">${icon('x')}</button></div>
  <div class="lb-fig"><img id="lbImg" alt=""></div>
  <div class="lb-nav"><button class="icon-btn" type="button" data-lb-prev aria-label="Previous">${icon('left')}</button><button class="icon-btn" type="button" data-lb-next aria-label="Next">${icon('right')}</button></div>
</div>
<script>window.GH_SHOTS=${JSON.stringify(SHOTS.map(s => ({ src: 'assets/shots/' + s[0] + '.webp', title: s[2], cap: s[3], cat: s[1] })))};</script>
` + FOOT;
}

/* ======================================================================
   About
   ====================================================================== */
function about() {
  const pr = [
    ['bolt', 'Speed over ceremony', 'One alert, no hospital to pick, nothing to type twice. Every extra tap costs the patient time.'],
    ['heart', 'Decision support, not diagnosis', 'Priority is computed from the vitals and the screens; the clinicians decide. GoldenHour is not a certified medical device.'],
    ['shield', 'Privacy by design', 'Cases are visible only to the hospitals involved. Metrics and exports are de-identified.'],
    ['wifiOff', 'Works where India works', 'Bad signal, bright sun, night shifts, two languages, cheap Android phones.'],
  ].map(([i, t, d]) => `<div class="principle" data-reveal><h3>${icon(i)} ${t}</h3><p>${d}</p></div>`).join('');
  const tl = [
    ['The problem', 'Crews phoning hospitals one by one', 'Talking to crews and ER staff showed the same gap: no shared picture between the ambulance and the emergency department.'],
    ['Prototype', 'One alert, first to accept', 'A broadcast from the ambulance to every ER in range, with a live map and ETA for the hospital that accepts.'],
    ['Pilot-ready', 'Secure, measured, on AWS', 'Per-ambulance logins, hospital activation, authenticator codes, audit log, pilot metrics, alarms and backups — running on AWS.'],
    ['Field tools', 'Screens, handover, teams', 'FAST-ED, heart and trauma screens with capability routing, ATMIST handover, bay and team alerts, messages, offload clock and Kannada.'],
    ['Whole network', 'Every hospital, approved PCs, Windows', 'All 29,844 hospitals of the national directory, mass-casualty incidents, green corridors, video calls, six languages, Windows programs and ER desks that open only on approved PCs.'],
  ].map(([s, b, p]) => `<li data-reveal><small>${s}</small><b>${b}</b><p>${p}</p></li>`).join('');
  return head('about.html', 'About — GoldenHour', 'Why GoldenHour exists, the principles behind it, and how it was built.') + `
<section class="page-hero">
  <div class="wrap">
    <span class="eyebrow">About</span>
    <h1>Turning sixty phone calls <span class="sun-text">into one message.</span></h1>
    <p class="lead">GoldenHour is a pre-arrival coordination system for ambulance crews and hospital emergency departments, built by a team of four college students. It is live on AWS and ready for pilots.</p>
  </div>
</section>
<section class="section" style="padding-top:20px">
  <div class="wrap two-col">
    <div class="prose" data-reveal>
      <p>The <strong>golden hour</strong> is the first hour after a serious injury or a sudden illness such as a stroke or a heart attack — the window in which treatment changes outcomes most.</p>
      <p>In India an ambulance crew usually <strong>phones hospitals one at a time</strong> to find one that can take a critical patient. Every refusal costs minutes. And the hospital that finally says yes learns almost nothing until the doors open: no vitals, no idea which team to call, no bay ready.</p>
      <p>GoldenHour replaces that with <strong>one alert</strong>. It reaches every capable emergency department in range at once. The first to accept takes the patient, gets ready while the ambulance drives, and both sides follow the trip live until handover.</p>
      <p>It runs today on AWS, with an Android app for crews, a web desk for each ER and a console for the network administrator.</p>
    </div>
    <div class="principles">${pr}</div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap two-col">
    <div class="section-head" data-reveal>
      <span class="eyebrow">The journey</span>
      <h2>From a phone call <span class="sun-text">to a network.</span></h2>
      <p class="lead">GoldenHour was built in stages, each one tested in the browser and on Android before the next began.</p>
      <div class="hero-actions"><a class="btn btn-ghost" href="developers.html">Meet the developers ${icon('arrowRight')}</a></div>
    </div>
    <ol class="timeline">${tl}</ol>
  </div>
</section>
` + FOOT;
}

/* ======================================================================
   Developers
   ====================================================================== */
function developers() {
  return head('developers.html', 'Developers — GoldenHour', 'The team behind GoldenHour, how it is built, and how to run it yourself.') + `
<section class="page-hero">
  <div class="wrap">
    <span class="eyebrow">Developers</span>
    <h1>The people <span class="sun-text">and the plumbing.</span></h1>
    <p class="lead">GoldenHour is built by a team of four college students. Here is who we are, how it fits together, and how to run it on your own laptop in a few minutes.</p>
  </div>
</section>
<section class="section" style="padding-top:10px">
  <div class="wrap">
    <div class="team">
      <article class="person lead-person" data-reveal>
        <div class="avatar">MM</div>
        <h3>Mihir Mishra</h3>
        <div class="role">Team lead</div>
        <div class="links">
          <a class="btn btn-ghost btn-sm" href="mailto:mihirmishra747@gmail.com">${icon('mail')} Email</a>
          <a class="btn btn-ghost btn-sm" href="https://github.com/Gokuxhope" target="_blank" rel="noopener">${icon('github')} GitHub</a>
        </div>
      </article>
      <article class="person" data-reveal>
        <div class="avatar">KS</div>
        <h3>Kushal S</h3>
        <div class="role">Developer</div>
        <div class="links">
          <a class="btn btn-ghost btn-sm" href="mailto:kushal.sentheel@gmail.com">${icon('mail')} Email</a>
          <a class="btn btn-ghost btn-sm" href="https://github.com/skushal18" target="_blank" rel="noopener">${icon('github')} GitHub</a>
        </div>
      </article>
      <article class="person" data-reveal>
        <div class="avatar">KA</div>
        <h3>Kousthub R Aithal</h3>
        <div class="role">Developer</div>
        <div class="links">
          <a class="btn btn-ghost btn-sm" href="https://github.com/kousthubraithal739-glitch" target="_blank" rel="noopener">${icon('github')} GitHub</a>
        </div>
      </article>
      <article class="person" data-reveal>
        <div class="avatar">LM</div>
        <h3>Lakshitha M</h3>
        <div class="role">Developer</div>
      </article>
    </div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap">
    <div class="section-head" data-reveal>
      <span class="eyebrow">Architecture</span>
      <h2>Three clients, <span class="sun-text">one real-time core.</span></h2>
      <p class="lead">Every case event — alert, accept, position, message — is pushed over WebSockets to exactly the people who need it.</p>
    </div>
    <div class="arch" data-reveal>${archSvg()}</div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap two-col">
    <div>
      <div class="section-head" data-reveal style="margin-bottom:28px">
        <span class="eyebrow">Stack</span>
        <h2>Boring tech, <span class="sun-text">on purpose.</span></h2>
        <p class="lead">Few moving parts, each one well understood — because an outage here is not an inconvenience.</p>
      </div>
      <div class="stack" data-reveal>
        <span><b>Node.js 24</b> · Express</span><span><b>Socket.IO</b> real time</span><span><b>MySQL 8.4</b> on RDS</span><span><b>Capacitor</b> Android app</span><span><b>Electron</b> Windows programs</span>
        <span><b>Leaflet</b> + OpenStreetMap</span><span><b>Vite</b> build</span><span><b>AWS</b> Elastic Beanstalk · CloudFront · S3</span><span><b>GitHub Actions</b> CI + signed APK</span>
        <span><b>Playwright</b> browser tests</span><span><b>TOTP</b> authenticator codes</span>
      </div>
    </div>
    <div data-reveal>
      <h3 style="margin-bottom:14px">Run it yourself</h3>
      <pre class="code"><span class="c"># Get the code</span>
<span class="k">git</span> clone ${REPO}
<span class="k">cd</span> GoldenHour

<span class="c"># Install, build the app, start the demo server</span>
<span class="k">npm</span> run setup
<span class="k">npm</span> run build
<span class="k">npm</span> run demo

<span class="c"># Then open</span>
<span class="s">http://localhost:5000/hospital/</span>   <span class="c"># ER desk</span>
<span class="s">http://localhost:5000/ambulance/</span>  <span class="c"># ambulance app</span>
<span class="s">http://localhost:5000/admin/</span>      <span class="c"># admin console</span></pre>
      <div class="hero-actions" style="margin-top:22px">
        <a class="btn btn-sun" href="${REPO}" target="_blank" rel="noopener">${icon('github')} Source on GitHub</a>
        <a class="btn btn-ghost" href="${REPO}/blob/Patch-2/docs/GOLDENHOUR-GUIDE.md" target="_blank" rel="noopener">User guide</a>
      </div>
    </div>
  </div>
</section>
<section class="section" style="padding-top:0">
  <div class="wrap">
    <div class="fgrid">
      <article class="fcard" data-reveal><div class="ico">${icon('checkCircle')}</div><h3>Tested on every change</h3><p>Server, app, ER desk and design-contrast suites run on every pull request, plus a check that the built app matches its source.</p></article>
      <article class="fcard" data-reveal><div class="ico">${icon('download')}</div><h3>Signed Android builds</h3><p>Each merge builds a release APK signed with the project key and verified with apksigner.</p></article>
      <article class="fcard" data-reveal><div class="ico">${icon('shield')}</div><h3>Production guard rails</h3><p>The server refuses to start in production with an unsafe configuration, and logs every sensitive action.</p></article>
      <article class="fcard" data-reveal><div class="ico">${icon('bolt')}</div><h3>Sleeps to save money</h3><p>After two idle hours the server and database sleep; the first request wakes them, and the app queues cases meanwhile.</p></article>
    </div>
  </div>
</section>
` + FOOT;
}
function archSvg() {
  const box = (x, y, w, h, t, s, c) => `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#ffffff" stroke="${c}" stroke-width="1.5"/><text x="${x + w / 2}" y="${y + h / 2 - 4}" text-anchor="middle" fill="#0f1934" font-size="17" font-weight="700">${t}</text><text x="${x + w / 2}" y="${y + h / 2 + 18}" text-anchor="middle" fill="#4b5675" font-size="13">${s}</text></g>`;
  const line = (d, c = '#e98a00') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-dasharray="6 6" class="flow"/>`;
  return `<svg viewBox="0 0 1000 420" role="img" aria-label="Architecture: ambulance app, ER desk and admin console connect through CloudFront to the Node.js server on Elastic Beanstalk, which uses MySQL on RDS">
  ${line('M200 80 H330 V180 H400')}${line('M200 210 H400')}${line('M200 340 H330 V240 H400')}
  ${line('M640 210 H760')}${line('M600 250 V330 H760', '#2563eb')}
  ${box(20, 40, 180, 80, 'Ambulance app', 'Android · web', '#e5531a')}
  ${box(20, 170, 180, 80, 'ER desk', 'one per hospital', '#2563eb')}
  ${box(20, 300, 180, 80, 'Admin console', 'network owner', '#0b8a66')}
  ${box(400, 150, 240, 120, 'GoldenHour server', 'Node.js · Express · Socket.IO', '#e98a00')}
  ${box(760, 170, 220, 80, 'MySQL 8.4', 'Amazon RDS', '#b9c3d8')}
  ${box(760, 290, 220, 80, 'Maps & routing', 'OpenStreetMap tiles', '#b9c3d8')}
  <text x="300" y="30" text-anchor="middle" fill="#667090" font-size="13" letter-spacing="2">HTTPS + WEBSOCKETS VIA CLOUDFRONT</text>
  <text x="520" y="300" text-anchor="middle" fill="#667090" font-size="13">AWS Elastic Beanstalk</text>
</svg>`;
}

/* ======================================================================
   Contact
   ====================================================================== */
function contact() {
  return head('contact.html', 'Contact — GoldenHour', 'Get in touch with the GoldenHour team: pilots, hospitals, ambulance operators and press.') + `
<section class="page-hero">
  <div class="wrap">
    <span class="eyebrow">Contact</span>
    <h1>Let’s get the right ER <span class="sun-text">ready in time.</span></h1>
    <p class="lead">Running a hospital, an ambulance service or a district health network and want to pilot GoldenHour? Judging, reporting or just curious? Write to us.</p>
  </div>
</section>
<section class="section" style="padding-top:10px">
  <div class="wrap contact-grid">
    <div>
      <a class="mail-card" href="mailto:mihirmishra747@gmail.com" data-reveal><div class="avatar">MM</div><div><b>Mihir Mishra</b><span>mihirmishra747@gmail.com</span></div></a>
      <a class="mail-card" href="mailto:kushal.sentheel@gmail.com" data-reveal><div class="avatar">KS</div><div><b>Kushal S</b><span>kushal.sentheel@gmail.com</span></div></a>
      <div class="principle" data-reveal style="margin-top:26px"><h3>${icon('building')} Want a walkthrough?</h3><p>Ask us for a guided demo or a pilot for your hospital or ambulance service. Meanwhile, the <a href="showcase.html">showcase</a> has every screen and the recorded demos.</p></div>
    </div>
    <form class="form" id="contactForm" data-reveal novalidate>
      <div class="row2">
        <label>Your name<input name="name" autocomplete="name" required></label>
        <label>Organisation<input name="org" autocomplete="organization"></label>
      </div>
      <label>I am writing about
        <select name="topic"><option>Piloting GoldenHour</option><option>A hospital or ER</option><option>An ambulance service</option><option>Partnership or funding</option><option>Press</option><option>Something else</option></select>
      </label>
      <label>Message<textarea name="message" required placeholder="Tell us a little about what you need"></textarea></label>
      <button class="btn btn-sun" type="submit">${icon('send')} Write the email</button>
      <p class="form-note">This opens your email app with the message addressed to both of us. Nothing is stored on this website.</p>
    </form>
  </div>
</section>
` + FOOT;
}

function notFound() {
  return head('404.html', 'Page not found — GoldenHour', 'This page does not exist.') + `
<section class="page-hero" style="min-height:60vh;display:grid;align-items:center">
  <div class="wrap"><span class="eyebrow">404</span><h1>Wrong turn.</h1><p class="lead">That page does not exist. Even the best route needs a reroute sometimes.</p>
  <div class="hero-actions"><a class="btn btn-sun" href="index.html">Back to GoldenHour ${icon('arrowRight')}</a></div></div>
</section>
` + FOOT;
}

/* ---------- Write ---------- */
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
const pages = { 'index.html': home(), 'showcase.html': showcase(), 'about.html': about(), 'developers.html': developers(), 'contact.html': contact(), '404.html': notFound() };
for (const [f, html] of Object.entries(pages)) fs.writeFileSync(path.join(OUT, f), html);
fs.copyFileSync(path.join(ROOT, 'netlify.toml'), path.join(OUT, 'netlify.toml'));
console.log('built', Object.keys(pages).length, 'pages into', path.relative(process.cwd(), OUT) || '.');
