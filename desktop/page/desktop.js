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
  document.addEventListener('DOMContentLoaded', paint);
  window.addEventListener('online', paint); window.addEventListener('offline', paint);
})();
