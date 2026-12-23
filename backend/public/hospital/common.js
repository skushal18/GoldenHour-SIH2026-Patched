/* ============================================================================
   GoldenHour desk — shared helpers (window.GH).
   Plain browser JavaScript, no build step.
   ========================================================================== */
(function () {
  'use strict';

  /* The ER desk and the admin console are separate sites with separate
     sessions: signing in to one never signs the other in or out. */
  var SITE = /^\/admin(\/|$)/.test(location.pathname) ? 'admin' : 'desk';
  var SESSION_KEY = SITE === 'admin' ? 'goldenhour.admin.session' : 'goldenhour.session';
  /* The address people outside this screen use: links to share, the live
     channel. The Windows programs run from files on the PC (GHDesktop), so
     there it is the server's address; requests to /api go through the program. */
  var SERVER = (window.GHDesktop && window.GHDesktop.server) || location.origin;
  /* What a hospital outside must open or call. The administrator console can
     run on a private address nobody else reaches (Tailscale). */
  var PUBLIC = (window.GHDesktop && window.GHDesktop.publicServer) || window.GH_PUBLIC_URL || SERVER;
  var API = location.origin.replace(/\/$/, '') + '/api/v1';
  var onSignedOut = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ── session ─────────────────────────────────────────────────────────── */
  /* A saved sign-in carries `seen`: refreshed every 20 s while any GoldenHour
     page is open and when it closes. A visit that finds it older than the
     login's re-login time — the site was left — starts at the sign-in form.
     The server decides that time per login (`relogin`, in minutes, saved with
     the session; 0 = a dedicated ER screen that stays signed in). Until the
     server has said, LEAVE_TIMEOUT_MINUTES from config.js applies. */
  var CFG = window.GH_DESK_CONFIG || {};
  var DEFAULT_LEAVE_MIN = Math.max(1, Number(CFG.LEAVE_TIMEOUT_MINUTES) || 5);
  var signedOutReason = null;
  function leaveMinutes(s) {
    var m = s && s.relogin != null ? Number(s.relogin) : DEFAULT_LEAVE_MIN;
    return isFinite(m) && m >= 0 ? m : DEFAULT_LEAVE_MIN;
  }
  function readSession() {
    var s = null;
    try { var raw = localStorage.getItem(SESSION_KEY); s = raw ? JSON.parse(raw) : null; } catch (_) { s = null; }
    var mins = leaveMinutes(s);
    if (s && mins > 0 && (!s.seen || Date.now() - Number(s.seen) > mins * 60000)) {
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
      signedOutReason = 'You were signed out because GoldenHour was closed for more than ' + mins + ' minute' + (mins === 1 ? '' : 's') + '. Sign in again.';
      return null;
    }
    return s;
  }
  /* The server's answer for this login: keep it with the session. */
  function applySecurity(sec) {
    if (!session || !sec || sec.relogin_minutes == null) return;
    if (session.relogin === sec.relogin_minutes) return;
    session.relogin = sec.relogin_minutes;
    saveSession(session);
  }
  var session = readSession();
  function saveSession(s) {
    session = s;
    if (s) s.seen = Date.now();
    try { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); } catch (_) {}
  }
  function getSession() { return session; }
  function touchSession() {
    if (!session) return;
    /* Another tab may have signed out in the meantime: do not bring it back. */
    try { if (!localStorage.getItem(SESSION_KEY)) { session = null; return; } } catch (_) {}
    saveSession(session);
  }
  setInterval(touchSession, 20000);
  window.addEventListener('pagehide', touchSession);
  document.addEventListener('visibilitychange', touchSession);
  /* End the session here and show the sign-in form with a reason. */
  function expire(message) {
    saveSession(null);
    if (onSignedOut) onSignedOut(message);
  }

  /* ── API ─────────────────────────────────────────────────────────────── */
  /* ER desks: this PC's own signature goes with every request (device.js). */
  function signature(opts) {
    if (opts.proof !== undefined) return Promise.resolve(opts.proof);
    return window.GHDevice && session && !opts.anonymous ? window.GHDevice.proof() : Promise.resolve(null);
  }
  function api(path, options) {
    var opts = options || {};
    return signature(opts).then(function (proof) { return send(path, opts, proof); }).catch(function (e) {
      /* This PC's clock was wrong: use the server's and try once more. */
      if (e && e.reason === 'DEVICE_PROOF' && e.body.now && window.GHDevice && !opts.again) { window.GHDevice.setClock(e.body.now); return api(path, Object.assign({}, opts, { again: true })); }
      throw e;
    });
  }
  function send(path, opts, proof) {
    var headers = { 'Accept': 'application/json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (session && session.token && !opts.anonymous) headers['Authorization'] = 'Bearer ' + session.token;
    if (proof) headers['X-Goldenhour-Device'] = proof;
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, opts.timeoutMs || 12000) : null;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller ? controller.signal : undefined,
      cache: 'no-store', keepalive: !!opts.keepalive,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (timer) clearTimeout(timer);
        /* 502–504: the server is down or asleep (on AWS it sleeps after two
           idle hours). Ask it to start and treat it like a lost connection,
           so a signed-in desk keeps its session and retries. */
        if (res.status >= 502 && res.status <= 504) {
          wake();
          var down = new Error(WAKING); down.network = true; down.status = res.status;
          throw down;
        }
        if (res.status === 401 && !opts.anonymous) {
          saveSession(null);
          if (onSignedOut) onSignedOut(body && body.message);
        }
        if (!res.ok) {
          var err = new Error((body && body.message) || ('Request failed (' + res.status + ')'));
          err.status = res.status; err.body = body || {}; err.reason = body && body.reason;
          throw err;
        }
        return body;
      });
    }, function (err) {
      if (timer) clearTimeout(timer);
      if (err && err.network) throw err;
      wake();
      var e = new Error(err && err.name === 'AbortError' ? 'The server did not answer in time.' : 'Could not reach the server.');
      e.network = true;
      throw e;
    });
  }

  var WAKING = 'GoldenHour is starting up after being idle. This takes a few minutes — it will reconnect by itself.';
  var lastWake = 0;
  function wake() {
    if (Date.now() - lastWake < 60000) return;
    lastWake = Date.now();
    fetch(location.origin + '/wake', { mode: 'no-cors', cache: 'no-store' }).catch(function () {});
  }

  /* ── formatting ──────────────────────────────────────────────────────── */
  function timeOf(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return isNaN(d) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function dateTime(iso) {
    if (!iso) return 'Never';
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    var today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Today ' + timeOf(iso);
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + timeOf(iso);
  }
  function ago(iso) {
    var ms = Date.now() - new Date(iso).getTime();
    if (!isFinite(ms)) return '';
    if (ms < 45000) return 'just now';
    if (ms < 3600000) return Math.round(ms / 60000) + ' min ago';
    if (ms < 86400000) return Math.round(ms / 3600000) + ' h ago';
    return Math.round(ms / 86400000) + ' d ago';
  }
  function secs(v) { return v == null ? '—' : (v < 90 ? Math.round(v) + ' s' : Math.round(v / 60) + ' min'); }

  /* Same bands as shared/age-bands.js (the ambulance app uses that file). */
  var AGE_BANDS = [
    { label: 'Baby', min: 0, max: 3 }, { label: 'Child', min: 3, max: 18 },
    { label: 'Adult', min: 18, max: 60 }, { label: 'Senior citizen', min: 60, max: 131 },
  ];
  function ageBand(age) {
    if (age === null || age === undefined || String(age).trim() === '') return 'Age unknown';
    var n = Number(age);
    if (!isFinite(n) || n < 0 || n > 130) return 'Age unknown';
    for (var i = 0; i < AGE_BANDS.length; i++) if (n >= AGE_BANDS[i].min && n < AGE_BANDS[i].max) return AGE_BANDS[i].label;
    return 'Age unknown';
  }
  var SEX = { M: 'Male', F: 'Female', O: 'Other', U: 'Sex unknown' };

  function initials(text) {
    var parts = String(text || '').replace(/^er\./, '').split(/[.\-_ ]+/).filter(Boolean);
    return ((parts[0] || 'E')[0] + ((parts[1] || parts[0] || 'R')[0])).toUpperCase();
  }

  /* ── overlays ────────────────────────────────────────────────────────── */
  /* What the server's event names mean, in plain words: the case timeline and
     the audit log both read from here. */
  var EVENTS = {
    BROADCAST_CREATED: 'Alert sent', ACCEPTED: 'Accepted', DECLINED: 'Declined', EXPIRED: 'No answer in time', CANCELLED: 'Cancelled by the crew',
    PATIENT_UPDATED: 'Crew updated the patient', DETERIORATED: 'Patient got worse', DELAY_REPORTED: 'Delay reported', POSITION: 'GPS position',
    ROUTE_PLANNED: 'Road route planned', TRANSFERRED: 'Sent to another hospital', FALLBACK_SUGGESTED: 'Government hospital suggested', MESSAGE: 'Message',
    BAY_ASSIGNED: 'Bay assigned', TEAM_ACTIVATED: 'Team called', PREP_CHANGED: 'Preparation updated', ARRIVED: 'Arrived', HANDED_OVER: 'Patient handed over',
    HANDOVER_SIGNED: 'Handover signed', HANDOVER_PDF: 'Handover PDF saved', OUTCOME_RECORDED: 'Outcome recorded', OUTCOME_CHANGED: 'Outcome changed',
    CORRIDOR_REQUESTED: 'Green corridor requested', CORRIDOR_SEEN: 'Police opened the green corridor', VIDEO_CALL_STARTED: 'Video call started', VIDEO_CALL_ENDED: 'Video call ended',
    SIGNED_IN: 'Signed in', SIGN_IN_FAILED: 'Sign-in failed', PASSWORD_OK_MFA_PENDING: 'Password correct, waiting for the code', SESSION_ENDED: 'Signed out of one device', OTHER_SESSIONS_ENDED: 'Signed out everywhere else',
    PASSWORD_CHANGED: 'Password changed', PASSWORD_RESET: 'Password reset', ACCOUNT_CREATED: 'Login created', ACCOUNT_DISABLED: 'Login disabled', ACCOUNT_ENABLED: 'Login enabled',
    ACTIVATION_CODES_ISSUED: 'Activation codes issued', ACTIVATION_REISSUED: 'Activation code re-issued', ACCOUNT_ACTIVATED: 'Login activated', ACTIVATION_FAILED: 'Activation failed',
    MFA_ENABLED: 'Two-step sign-in on', MFA_DISABLED: 'Two-step sign-in off', MFA_FAILED: 'Wrong two-step code', MFA_RESET: 'Two-step sign-in reset', MFA_RECOVERY_REGENERATED: 'New recovery codes made', MFA_RECOVERY_USED: 'Recovery code used',
    RELOGIN_TIME_SET: 'Sign-in time changed', HOSPITALS_IMPORTED: 'Hospital added', HOSPITAL_ADDED: 'Hospital added', HOSPITAL_EDITED: 'Hospital edited', HOSPITALS_ENABLED: 'Hospitals switched on', HOSPITALS_DISABLED: 'Hospitals switched off',
    HOSPITAL_ENABLED: 'Hospital switched on', HOSPITAL_DISABLED: 'Hospital switched off', DIRECTORY_EXPORTED: 'Directory downloaded', METRICS_EXPORTED: 'Pilot metrics downloaded', HOSPITAL_LOGO_SET: 'Hospital logo changed', HOSPITAL_LOGO_REMOVED: 'Hospital logo removed',
    CAPABILITIES_SET: 'Capabilities changed', CAPACITY_CHANGED: 'Capacity updated', TEAMS_UPDATED: 'Teams on duty changed', PUSH_DEVICE_ADDED: 'Phone alerts switched on', PUSH_DEVICE_REMOVED: 'Phone alerts switched off',
    AMBULANCE_CREATED: 'Ambulance added', AMBULANCE_EDITED: 'Ambulance edited', AMBULANCE_CODE_ISSUED: 'Ambulance sign-in code issued', AMBULANCE_SIGNED_IN: 'Ambulance signed in', AMBULANCE_SIGNED_OUT: 'Ambulance signed out', AMBULANCE_ENABLED: 'Ambulance switched on', AMBULANCE_DISABLED: 'Ambulance switched off',
    INCIDENT_DECLARED: 'Mass-casualty incident declared', INCIDENT_CLOSED: 'Incident closed', INTEGRATION_KEY_ISSUED: 'Hospital system key issued', INTEGRATION_KEY_REVOKED: 'Hospital system key revoked',
    DEVICE_SEEN: 'New PC signed in', DEVICE_WAITING: 'PC waiting for approval', DEVICE_APPROVED: 'PC approved', DEVICE_REFUSED: 'PC refused', DEVICE_REMOVED: 'PC removed', DEVICE_BLOCKED: 'Blocked PC tried to sign in', DEVICE_RENAMED: 'PC renamed',
    DEVICES_ONLY_ON: 'Approved PCs only: on', DEVICES_ONLY_OFF: 'Approved PCs only: off', ADMIN_EMERGENCY_OPENED: 'Emergency way in opened', ADMIN_EMERGENCY_CLOSED: 'Emergency way in closed',
    MFA_REQUIRED_SET: 'Two-step sign-in made compulsory', MFA_REQUIRED_CLEARED: 'Two-step sign-in no longer compulsory', SIGNED_IN_RECOVERY_CODE: 'Signed in with a recovery code',
    CORRIDOR_CONTACT_ADDED: 'Traffic contact added', CORRIDOR_CONTACT_REMOVED: 'Traffic contact removed',
  };
  /* An event added later still reads as words: SOME_NEW_EVENT → "Some new event". */
  function eventWord(type) {
    var t = String(type || '');
    return EVENTS[t] || (t.charAt(0) + t.slice(1).toLowerCase()).replace(/_/g, ' ');
  }
  var toastTimer = null;
  function toast(text, ms) {
    var el = $('#toast');
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 3200);
  }
  var sheetOpener = null;
  function openSheet(title, html) {
    sheetOpener = document.activeElement;
    $('#sheetTitle').textContent = title;
    $('#sheetBody').innerHTML = html;
    $('#sheetBack').hidden = false;
    $('#sheetClose').focus();
  }
  function closeSheet() {
    $('#sheetBack').hidden = true;
    if (sheetOpener && sheetOpener.focus) sheetOpener.focus();
  }
  document.addEventListener('click', function (e) {
    if (e.target && (e.target.id === 'sheetClose' || e.target.id === 'sheetBack')) closeSheet();
    if (e.target && (e.target.id === 'lightboxClose' || e.target.id === 'lightbox')) $('#lightbox').hidden = true;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('#sheetBack').hidden) closeSheet();
    $('#lightbox').hidden = true;
  });

  /* ── maps (Leaflet) ──────────────────────────────────────────────────────
     Every map on the desk and the admin console is made here, so the tile
     source, its referrer policy and the marker styles live in one place. */
  var cfg = window.GH_DESK_CONFIG || {};
  function mapsAvailable() { return !!(window.L && cfg.MAP_TILE_URL); }
  function newMap(el, options) {
    var o = options || {};
    var map = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: !!o.scrollWheelZoom });
    L.tileLayer(cfg.MAP_TILE_URL, {
      maxZoom: 19, attribution: cfg.MAP_ATTRIBUTION || '',
      referrerPolicy: cfg.MAP_TILE_REFERRER_POLICY || 'strict-origin-when-cross-origin',
    }).addTo(map);
    map.setView(o.center || [12.9716, 77.5946], o.zoom || 13);
    setTimeout(function () { try { map.invalidateSize(); } catch (_) {} }, 60);
    return map;
  }
  function divIcon(html, size) {
    return L.divIcon({ className: 'gh-pin', html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }
  var ICONS = {
    ambulance: function (priority, rough) {
      return divIcon('<div class="amb-marker amb-' + esc(priority || 'NONE') + (rough ? ' is-rough' : '') + '" aria-hidden="true"></div>', 22);
    },
    hospital: function (fromDesk) { return divIcon('<div class="hosp-marker' + (fromDesk ? ' is-desk' : '') + '" aria-hidden="true">+</div>', 26); },
    origin: function () { return divIcon('<div class="origin-marker" aria-hidden="true"></div>', 16); },
    network: function () { return divIcon('<div class="net-marker" aria-hidden="true"></div>', 10); },
  };
  /* Great-circle distance in km, or null when either end is unknown. */
  function distanceKm(a, b) {
    if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
    var R = 6371, r = Math.PI / 180;
    var dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  function km(n) {
    if (n == null || !isFinite(n)) return '—';
    return n < 1 ? Math.round(n * 1000 / 10) * 10 + ' m' : n.toFixed(1) + ' km';
  }
  function secondsAgo(iso) {
    var s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (!isFinite(s)) return '';
    if (s < 5) return 'just now';
    if (s < 90) return s + ' s ago';
    return Math.round(s / 60) + ' min ago';
  }

  /* A file (the signed handover PDF) opened in a new tab. The tab is opened
     first, in the click, so a popup blocker lets it through. */
  function openFile(path) {
    var w = window.open('', '_blank');
    var headers = {};
    if (session && session.token) headers['Authorization'] = 'Bearer ' + session.token;
    return signature({}).then(function (proof) {
      if (proof) headers['X-Goldenhour-Device'] = proof;
      return fetch(API + path, { headers: headers, cache: 'no-store' });
    }).then(function (res) {
      if (!res.ok) return res.json().catch(function () { return {}; }).then(function (b) { throw new Error((b && b.message) || ('Could not open the file (' + res.status + ')')); });
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      if (w) w.location.href = url; else location.assign(url);
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    }).catch(function (e) { if (w) w.close(); throw e; });
  }

  /* A signature pad on a <canvas>: mouse, pen or finger. */
  function signaturePad(canvas) {
    var ctx = canvas.getContext('2d'), drawing = false, last = null, inked = false;
    function reset() { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.strokeStyle = '#0f1934'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; inked = false; }
    function pt(e) { var r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; }
    canvas.addEventListener('pointerdown', function (e) { drawing = true; last = pt(e); canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
    canvas.addEventListener('pointermove', function (e) {
      if (!drawing) return; var p = pt(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; inked = true; e.preventDefault();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { canvas.addEventListener(ev, function () { drawing = false; }); });
    canvas.style.touchAction = 'none';
    reset();
    return { clear: reset, empty: function () { return !inked; }, toDataURL: function () { return canvas.toDataURL('image/png'); } };
  }

  window.GH = {
    $: $, $$: $$, esc: esc, api: api, openFile: openFile, signaturePad: signaturePad,
    session: getSession, saveSession: saveSession, expire: expire,
    signedOutReason: function () { return signedOutReason; },
    onSignedOut: function (fn) { onSignedOut = fn; },
    timeOf: timeOf, dateTime: dateTime, ago: ago, secs: secs, ageBand: ageBand, SEX: SEX, initials: initials,
    eventWord: eventWord,
    toast: toast, openSheet: openSheet, closeSheet: closeSheet, applySecurity: applySecurity,
    cfg: cfg, server: SERVER, publicUrl: PUBLIC,
    maps: { available: mapsAvailable, create: newMap, icons: ICONS },
    distanceKm: distanceKm, km: km, secondsAgo: secondsAgo,
  };
})();
