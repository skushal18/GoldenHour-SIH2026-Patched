/* Shown at /admin/ while the server sleeps: wake it, wait, then ask again. */
(function () {
  'use strict';
  var began = Date.now(), state = document.getElementById('state');
  function wake() { fetch('/wake', { cache: 'no-store' }).catch(function () {}); }
  function look() {
    fetch('/health', { cache: 'no-store' }).then(function (r) {
      if (r.ok) { state.textContent = 'Ready. Opening…'; location.reload(); return; }
      again();
    }, again);
  }
  function again() {
    var min = Math.floor((Date.now() - began) / 60000);
    state.textContent = min < 1 ? 'Starting… less than a minute so far.' : 'Starting… ' + min + ' minute' + (min === 1 ? '' : 's') + ' so far.';
    setTimeout(look, 10000);
  }
  wake(); setInterval(wake, 120000); look();
})();
