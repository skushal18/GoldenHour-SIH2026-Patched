/* Runs first on every GoldenHour screen inside the Windows programs: the
   PC's location comes from Windows, and a strip says when there is no
   internet. */
(function () {
  'use strict';
  var D = window.GHDesktop;
  if (!D) return;
  document.documentElement.classList.add('gh-desktop');

  var watches = {}, next = 1, EVERY = 10 * 60 * 1000;
  function ask(ok, fail) {
    D.locate().then(function (r) {
      if (r && r.ok) ok({ coords: { latitude: r.lat, longitude: r.lng, accuracy: r.accuracy_m, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
      else if (fail) fail(r && r.denied ? { code: 1, message: 'Location is turned off in Windows' } : { code: 2, message: 'No location' });
    });
  }
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition: function (ok, fail) { ask(ok, fail); },
    watchPosition: function (ok, fail) {
      var id = next++;
      ask(function (p) { if (watches[id]) ok(p); }, function (e) { if (watches[id] && fail) fail(e); });
      watches[id] = setInterval(function () { ask(ok, fail); }, EVERY);
      return id;
    },
    clearWatch: function (id) { clearInterval(watches[id]); delete watches[id]; },
  } });

  var strip = null;
  function paint() {
    if (!strip) { strip = document.createElement('div'); strip.className = 'gh-offline'; strip.setAttribute('role', 'alert'); document.body.appendChild(strip); }
    strip.hidden = navigator.onLine !== false;
    strip.textContent = D.product === 'desk' ? 'No internet on this PC. New cases cannot arrive until it is back.' : 'No internet on this PC. Nothing can be loaded or saved until it is back.';
  }
  /* GoldenHour Admin answers only through Tailscale: say so, and open by
     itself the moment the PC is connected. */
  var gate = null, checking = false, timer = null;
  var SAY = {
    tailscale: ['Connect to Tailscale', 'GoldenHour administration opens only through Tailscale. Open Tailscale next to the clock on this PC and choose Connect.'],
    starting: ['GoldenHour is starting', 'It sleeps when nobody is using it. Starting takes about 8 to 10 minutes. This screen opens by itself when it is ready.'],
    offline: ['No internet on this PC', 'GoldenHour cannot be reached. Check the internet connection of this PC.'],
  };
  function showGate(state) {
    if (state === 'ok') { if (gate) { gate.hidden = true; document.body.classList.remove('gh-gated'); } return; }
    if (!gate) {
      gate = document.createElement('div'); gate.className = 'gh-gate'; gate.setAttribute('role', 'alertdialog'); gate.setAttribute('aria-modal', 'true'); gate.setAttribute('aria-labelledby', 'ghGateTitle');
      gate.innerHTML = '<div class="gh-gate-card"><span class="gh-gate-lock" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><path d="M12 14.5v2"/></svg></span>' +
        '<h1 id="ghGateTitle"></h1><p></p><button type="button">Try again</button><small role="status">Checking again every few seconds.</small></div>';
      gate.querySelector('button').addEventListener('click', function () { look(true); });
      document.body.appendChild(gate);
    }
    var fresh = gate.hidden || gate.dataset.state !== state;
    gate.dataset.state = state; gate.hidden = false; document.body.classList.add('gh-gated');
    gate.querySelector('h1').textContent = SAY[state][0]; gate.querySelector('p').textContent = SAY[state][1];
    if (fresh) gate.querySelector('button').focus();
  }
  function look(asked) {
    if (checking) return;
    checking = true; clearTimeout(timer);
    var btn = gate && gate.querySelector('button');
    if (asked && btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    D.connection().then(function (s) { return s || 'ok'; }, function () { return 'ok'; }).then(function (s) {
      checking = false; showGate(s);
      if (btn) { btn.disabled = false; btn.textContent = 'Try again'; }
      timer = setTimeout(look, s === 'ok' ? 60000 : 6000);
    });
  }
  if (D.privateOnly) {
    document.addEventListener('DOMContentLoaded', function () { look(); });
    window.addEventListener('focus', function () { look(); });
    window.addEventListener('online', function () { look(); }); window.addEventListener('offline', function () { look(); });
  }

  document.addEventListener('DOMContentLoaded', paint);
  window.addEventListener('online', paint); window.addEventListener('offline', paint);
})();
