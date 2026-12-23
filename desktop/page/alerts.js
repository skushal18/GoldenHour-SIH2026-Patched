/* ER desk for Windows — "Alerts on this PC". Takes the place of push.js: the
   program keeps running next to the clock, so Windows notifications come from
   the live channel and need no push service. Same window.GHPush as push.js. */
(function () {
  'use strict';
  var GH = window.GH, D = window.GHDesktop, $ = GH.$;
  var LABEL = 'Alerts on this PC';
  var OPTIONS = [
    ['alerts', 'Show Windows notifications for new cases, a patient getting worse, an ambulance arriving and crew messages'],
    ['front', 'Bring GoldenHour up when a new case comes in'],
    ['background', 'Keep running next to the clock when the window is closed'],
    ['startAtLogin', 'Start when Windows starts'],
  ];
  function paint(s) {
    var box = $('#pcAlerts'); if (!box || !s) return;
    OPTIONS.forEach(function (o) {
      var i = $('[data-pc="' + o[0] + '"]', box); i.checked = !!s[o[0]];
      if (o[0] === 'startAtLogin') { i.disabled = !!s.startAtLoginFixed; $('#pcFixed').hidden = !s.startAtLoginFixed; }
    });
  }
  function sheet() {
    GH.openSheet(LABEL, '<p class="sheet-sub">They follow this screen’s alert filter and quiet hours; RED always alerts.</p><div class="pc-alerts" id="pcAlerts">' +
      OPTIONS.map(function (o) { return '<label><input type="checkbox" data-pc="' + o[0] + '"><span>' + GH.esc(o[1]) + '</span></label>'; }).join('') +
      '</div><p class="sheet-muted" id="pcFixed" hidden>Starting with Windows was set for everyone on this PC when GoldenHour was installed. Change it in Windows Settings → Apps → Startup.</p>');
    $('#pcAlerts').addEventListener('change', function (e) { var k = e.target.dataset.pc; if (k) D.setSetting(k, e.target.checked).then(paint); });
    D.settings().then(paint);
  }
  D.onSettings(paint);
  var btn = $('#pushBtn'); if (btn) btn.lastChild.textContent = LABEL;
  window.GHPush = { supported: function () { return true; }, sheet: sheet, syncFilter: function () { return Promise.resolve(); }, forget: function () { return Promise.resolve(); } };
})();
