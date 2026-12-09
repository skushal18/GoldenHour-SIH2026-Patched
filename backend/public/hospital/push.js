/* ============================================================================
   GoldenHour ER desk — "Phone alerts" (Web Push).

   Turn alerts on for this phone or computer: new cases, "patient got worse",
   "arriving in 2 minutes" and crew messages then arrive as notifications even
   with the GoldenHour tab closed. Each device keeps this screen's alert filter
   (case types and quiet hours); RED always alerts.

   window.GHPush = { supported, sheet(filter), syncFilter(filter), forget() }
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH;
  var $ = GH.$, esc = GH.esc;
  var LABEL_KEY = 'goldenhour.desk.pushLabel';
  var TEAMS_KEY = 'goldenhour.desk.pushTeams';
  function myTeams() { try { var t = JSON.parse(localStorage.getItem(TEAMS_KEY) || '[]'); return Array.isArray(t) ? t : []; } catch (_) { return []; } }

  function supported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext !== false;
  }
  function isIos() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function standalone() { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }

  function b64ToBytes(b64) {
    var pad = (4 - (b64.length % 4)) % 4;
    var s = (b64 + '='.repeat(pad)).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function withTz(filter) {
    var f = filter || {};
    return { cats: f.cats || null, quiet: !!f.quiet, from: f.from || '22:00', to: f.to || '07:00', tz_offset: new Date().getTimezoneOffset(), teams: myTeams() };
  }
  function registration() {
    return navigator.serviceWorker.register('sw.js', { scope: './' }).then(function () { return navigator.serviceWorker.ready; });
  }
  function currentSubscription() {
    if (!supported()) return Promise.resolve(null);
    return navigator.serviceWorker.getRegistration('./').then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; }).catch(function () { return null; });
  }
  function defaultLabel() {
    var ua = navigator.userAgent;
    var dev = /Android/.test(ua) ? 'Android phone' : isIos() ? 'iPhone' : /Windows/.test(ua) ? 'Windows computer' : /Mac/.test(ua) ? 'Mac' : 'This device';
    return dev;
  }

  function enable(filter, label) {
    if (!supported()) return Promise.reject(new Error('This browser cannot show alerts.'));
    return Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in the browser settings, then try again.' : 'Notifications were not allowed.');
      return Promise.all([GH.api('/desk/push'), registration()]);
    }).then(function (r) {
      var key = r[0].public_key, reg = r[1];
      return reg.pushManager.getSubscription().then(function (old) {
        /* A subscription made with another key (a rebuilt server) must be replaced. */
        if (old) return old.unsubscribe().then(function () { return null; });
        return null;
      }).then(function () {
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      });
    }).then(function (sub) {
      try { localStorage.setItem(LABEL_KEY, label); } catch (_) {}
      return GH.api('/desk/push', { method: 'POST', body: { subscription: sub.toJSON(), label: label, filter: withTz(filter) } });
    });
  }

  function disable() {
    return currentSubscription().then(function (sub) {
      if (!sub) return null;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().catch(function () {}).then(function () {
        return GH.api('/desk/push/remove', { method: 'POST', body: { endpoint: endpoint } }).catch(function () {});
      });
    });
  }

  /** The desk saved a new filter: the phone alerts follow it. */
  function syncFilter(filter) {
    return currentSubscription().then(function (sub) {
      if (!sub) return null;
      return GH.api('/desk/push/filter', { method: 'PUT', body: { endpoint: sub.endpoint, filter: withTz(filter) } }).catch(function () {});
    });
  }

  /** Signing out of this screen also stops its alerts. Resolves either way. */
  function forget() {
    return GH.session() ? disable().catch(function () {}) : Promise.resolve();
  }

  /* The server names each device by the first 16 hex digits of SHA-256(endpoint). */
  function idOf(endpoint) {
    if (!endpoint || !window.crypto || !crypto.subtle) return Promise.resolve(null);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').slice(0, 16);
    }).catch(function () { return null; });
  }

  /* ── The sheet ──────────────────────────────────────────────────────── */
  var teamLabels = {};
  function render(filter) {
    var body = $('#sheetBody');
    if (!supported()) {
      body.innerHTML = '<p class="sheet-sub">This browser cannot show alerts when GoldenHour is closed.</p>' +
        (isIos() && !standalone()
          ? '<div class="push-note"><b>On an iPhone or iPad:</b> open this page in Safari, tap <b>Share → Add to Home Screen</b>, open GoldenHour from the Home Screen, sign in, and come back here. iOS 16.4 or later.</div>'
          : '<div class="push-note">Use Chrome, Edge, Firefox or Safari (on a Mac, or an iPhone with GoldenHour added to the Home Screen).</div>');
      return;
    }
    body.innerHTML = '<p class="sheet-muted">Loading…</p>';
    Promise.all([GH.api('/desk/push'), currentSubscription()]).then(function (r) {
      return idOf(r[1] && r[1].endpoint).then(function (myId) { return [r[0], r[1], myId]; });
    }).then(function (r) {
      var devices = r[0].devices || [], sub = r[1], myId = r[2];
      var on = !!sub && devices.some(function (d) { return d.id === myId; });
      var label = (function () { try { return localStorage.getItem(LABEL_KEY) || defaultLabel(); } catch (_) { return defaultLabel(); } })();
      var perm = window.Notification ? Notification.permission : 'default';
      body.innerHTML =
        '<p class="sheet-sub">Get new cases, "patient got worse", "arriving in 2 minutes" and crew messages as notifications on this phone or computer, even with GoldenHour closed. They follow this screen\'s alert filter; RED always alerts.</p>' +
        '<div class="push-this">' +
          '<div class="push-state ' + (on ? 'is-on' : 'is-off') + '"><b>' + (on ? 'Alerts are on for this device' : 'Alerts are off for this device') + '</b>' +
            (perm === 'denied' ? '<span>Notifications are blocked for this site in the browser settings.</span>' : '') + '</div>' +
          (on ? '<div class="sheet-actions"><button type="button" class="c-btn" id="pushTest">Send a test alert</button><button type="button" class="c-btn c-btn-danger" id="pushOff">Turn off here</button></div>'
              : '<label class="push-label">Name this device <input class="c-input" id="pushLabel" maxlength="60" value="' + esc(label) + '" placeholder="e.g. Resus nurse phone"></label>' +
                '<div class="sheet-actions"><button type="button" class="c-btn c-btn-primary" id="pushOn">Turn on alerts here</button></div>') +
        '</div>' +
        (Object.keys(teamLabels).length ? '<h4 class="push-h">Team calls on this device</h4><p class="sheet-muted push-teams-sub">When the desk activates one of these teams for a case, this device is alerted too.</p><div class="chips push-teams">' +
          Object.keys(teamLabels).map(function (k) { var on = myTeams().indexOf(k) !== -1; return '<button type="button" class="chip' + (on ? ' is-on' : '') + '" data-push-team="' + esc(k) + '" aria-pressed="' + on + '">' + esc(teamLabels[k]) + '</button>'; }).join('') + '</div>' : '') +
        '<h4 class="push-h">Devices with alerts on (' + devices.length + ')</h4>' +
        (devices.length ? '<ul class="push-list">' + devices.map(function (d) {
          return '<li' + (d.id === myId ? ' class="is-me"' : '') + '><div><b>' + esc(d.label || 'Device') + (d.id === myId ? ' <em>this device</em>' : '') + '</b><span>' + esc(d.service || '') + ' · ' + (d.last_ok_at ? 'last alert ' + esc(GH.ago(d.last_ok_at)) : 'no alert yet') + '</span></div>' +
            '<button type="button" class="c-btn c-btn-sm" data-push-remove="' + esc(d.id) + '"' + (d.id === myId ? ' data-me="1"' : '') + '>Remove</button></li>';
        }).join('') + '</ul>' : '<p class="sheet-muted">No device yet.</p>') +
        (isIos() && !standalone() ? '<div class="push-note">On an iPhone, add GoldenHour to the Home Screen first (Share → Add to Home Screen).</div>' : '');
    }).catch(function (e) { body.innerHTML = '<p class="sheet-muted">' + esc(e.message) + '</p>'; });
  }

  function sheet(filter, labels) {
    teamLabels = labels || {};
    GH.openSheet('Phone alerts', '');
    render(filter);
    $('#sheetBody').onclick = function (e) {
      var t = e.target;
      var tb = t.closest('[data-push-team]');
      if (tb) {
        var k = tb.getAttribute('data-push-team'), list = myTeams(), i = list.indexOf(k);
        if (i === -1) list.push(k); else list.splice(i, 1);
        try { localStorage.setItem(TEAMS_KEY, JSON.stringify(list)); } catch (_) {}
        tb.classList.toggle('is-on', i === -1); tb.setAttribute('aria-pressed', i === -1);
        syncFilter(filter);
        return;
      }
      if (t.closest('#pushOn')) {
        var btn = t.closest('#pushOn'); btn.disabled = true; btn.textContent = 'Turning on…';
        var label = (($('#pushLabel') || {}).value || '').trim() || defaultLabel();
        enable(filter, label).then(function () { GH.toast('Alerts are on for this device'); render(filter); })
          .catch(function (err) { btn.disabled = false; btn.textContent = 'Turn on alerts here'; GH.toast(err.message); });
      } else if (t.closest('#pushOff')) {
        disable().then(function () { GH.toast('Alerts are off for this device'); render(filter); });
      } else if (t.closest('#pushTest')) {
        currentSubscription().then(function (sub) {
          if (!sub) return;
          return GH.api('/desk/push/test', { method: 'POST', body: { endpoint: sub.endpoint } }).then(function () { GH.toast('Test alert sent'); });
        }).catch(function (err) { GH.toast(err.message); });
      } else if (t.closest('[data-push-remove]')) {
        var rm = t.closest('[data-push-remove]'), id = rm.getAttribute('data-push-remove'), me = rm.hasAttribute('data-me');
        GH.api('/desk/push/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
          /* Removing this very device: drop the browser's subscription too. */
          if (me) return currentSubscription().then(function (sub) { return sub && sub.unsubscribe(); });
        }).then(function () { render(filter); }).catch(function (err) { GH.toast(err.message); });
      }
    };
  }

  window.GHPush = { supported: supported, sheet: sheet, syncFilter: syncFilter, forget: forget };
})();
