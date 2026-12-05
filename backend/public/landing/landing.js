/* Server status on the start page: awake, or asleep (it wakes on the first sign-in). */
(function () {
  var el = document.getElementById('srv'), t = document.getElementById('srvText');
  fetch('/health', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (h) {
    el.className = 'status ok'; t.textContent = 'Server online' + (h && h.store ? '' : '');
  }).catch(function () { el.className = 'status sleep'; t.textContent = 'Server asleep — it wakes on the first sign-in (about 8–10 min)'; });
})();
