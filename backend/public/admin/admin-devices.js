/* ============================================================================
   Admin console — Devices (window.GHDevices): which PCs may open each
   hospital's ER desk. New PCs wait at the top; each hospital has its own
   "Approved PCs only" switch; every PC can be approved, renamed or removed.
   Loaded after admin-directory.js, whose options box it uses.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var data = { devices: [], hospitals: [], waiting: 0 }, picked = '', timer = null, busy = false;
  var STATE = { APPROVED: ['t-live', 'Approved'], PENDING: ['t-wait', 'Not approved yet'], REFUSED: ['t-off', 'Refused'], REMOVED: ['t-off', 'Removed'] };
  function one(id) { return data.devices.filter(function (d) { return d.device_id === id; })[0]; }
  function hosp(id) { return data.hospitals.filter(function (h) { return h.hospital_id === Number(id); })[0]; }
  function pcs(k) { return k + ' PC' + (k === 1 ? '' : 's'); }
  function pcIcon(d) {
    return d.kind === 'program' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>';
  }
  function kindOf(d) { return d.kind === 'program' ? 'GoldenHour ER Desk program' : (d.agent || 'Browser') + ', in the browser'; }

  function load(quiet) {
    return GH.api('/admin/devices').then(function (b) { data = b; paint(); }).catch(function (e) { if (!quiet) GH.toast(e.message); });
  }
  function badge() { var b = $('#devBadge'); b.hidden = !data.waiting; b.textContent = data.waiting; b.setAttribute('aria-label', data.waiting + ' waiting for approval'); }
  function paint() {
    badge();
    if ($('[data-pane="devices"]').hidden) return;
    var wait = data.devices.filter(function (d) { return d.status === 'PENDING' && d.blocked; });
    $('#devWait').innerHTML = wait.length ? '<h2>Waiting for approval</h2>' + wait.map(function (d) {
      return '<div class="dv-ask"><i class="dv-pulse">' + pcIcon(d) + '</i><div><b>' + esc(d.name) + '</b><span>' + esc(d.hospital) + '</span><small>' + esc(kindOf(d)) + ' · signed in as ' + esc(d.username || '—') + ' · asked ' + esc(GH.dateTime(d.requested_at)) + '</small></div>' +
        '<div class="dv-acts"><button type="button" class="c-btn c-btn-primary" data-dev="approve" data-id="' + d.device_id + '">Approve</button><button type="button" class="c-btn c-btn-quiet" data-dev="refuse" data-id="' + d.device_id + '">Refuse</button></div></div>';
    }).join('') : '<p class="dv-calm">No PC is waiting for approval.</p>';

    var q = $('#devSearch').value.trim().toLowerCase();
    var list = data.hospitals.filter(function (h) { return !q || (h.hospital + ' ' + (h.district || '') + ' ' + (h.state || '')).toLowerCase().indexOf(q) !== -1; });
    $('#devHospitals').innerHTML = list.map(function (h) {
      return '<li class="dv-hosp' + (String(h.hospital_id) === picked ? ' is-picked' : '') + '"><button type="button" class="dv-name" data-pick="' + h.hospital_id + '" aria-pressed="' + (String(h.hospital_id) === picked) + '"><b>' + esc(h.hospital) + '</b><small>' + esc([h.district, h.state].filter(Boolean).join(', ')) + '</small>' +
        '<small>' + (h.approved + h.pending ? pcs(h.approved) + ' approved' + (h.pending ? ', ' + h.pending + ' not yet' : '') : 'No PC seen yet') + '</small></button>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + h.required + '" data-switch="' + h.hospital_id + '" aria-label="Approved PCs only at ' + esc(h.hospital) + '"><i></i></button></li>';
    }).join('') || '<li class="hcards-empty">No hospital with a login matches.</li>';

    var rows = data.devices.filter(function (d) { return !picked || String(d.hospital_id) === picked; }), h = picked && hosp(picked);
    $('#devListTitle').innerHTML = (h ? esc(h.hospital) : 'All PCs') + ' <span>' + rows.length + '</span>' + (h ? '<button type="button" class="c-btn-link" data-pick="">Show all</button>' : '');
    $('#devRows').innerHTML = rows.map(function (d, i) {
      var s = STATE[d.status] || STATE.PENDING;
      return '<li class="dv-pc ' + s[0] + '" style="--i:' + Math.min(i, 12) + '"><i>' + pcIcon(d) + '</i><div><b>' + esc(d.name) + '</b>' + (d.label && d.pc_name && d.label !== d.pc_name ? ' <small>' + esc(d.pc_name) + '</small>' : '') +
        (picked ? '' : '<span>' + esc(d.hospital) + '</span>') + '<small>' + esc(kindOf(d)) + ' · last seen ' + esc(GH.dateTime(d.last_seen_at)) + '</small>' +
        (d.decided_by ? '<small>' + s[1] + ' by ' + esc(d.decided_by) + ', ' + esc(GH.dateTime(d.decided_at)) + '</small>' : '') + '</div>' +
        '<span class="hc-state"><i></i>' + s[1] + '</span><button type="button" class="hc-more" data-menu="' + d.device_id + '" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ' + esc(d.name) + '"><i></i><i></i><i></i></button></li>';
    }).join('') || '<li class="hcards-empty"><b>No PC here yet</b><span>A PC appears when someone signs in to the ER desk on it.</span></li>';
  }

  function act(what, id) {
    var d = one(id); if (!d || busy) return;
    if (what === 'remove' && !window.confirm('Remove ' + d.name + ' from ' + d.hospital + '?\n\nIts ER desk is signed out at once and it cannot sign in again until you approve it.')) return;
    busy = true;
    GH.api('/admin/devices/' + id + '/' + what, { method: 'POST', body: {} }).then(function () {
      GH.toast(d.name + { approve: ' approved. Its ER desk opens by itself.', refuse: ' refused', remove: ' removed and signed out' }[what]); return load();
    }).catch(function (e) { GH.toast(e.message); }).then(function () { busy = false; });
  }
  function rename(id) {
    var d = one(id);
    GH.openSheet('Rename this PC', '<form id="devRename"><label class="c-field">Name<input id="devName" type="text" maxlength="60" value="' + esc(d.label || d.pc_name || '') + '" placeholder="Triage desk"></label><p class="sub">Windows calls it ' + esc(d.pc_name || 'nothing GoldenHour can see') + '. Leave the name empty to go back to that.</p><button type="submit" class="c-btn c-btn-primary">Save</button></form>');
    $('#devRename').addEventListener('submit', function (e) {
      e.preventDefault();
      GH.api('/admin/devices/' + id, { method: 'PUT', body: { name: $('#devName').value } }).then(function () { GH.closeSheet(); load(); }).catch(function (e2) { GH.toast(e2.message); });
    });
    setTimeout(function () { $('#devName').select(); }, 40);
  }
  function menu(d) {
    var item = window.GHDirectory.item, id = d.device_id;
    return '<p class="pop-title">' + esc(d.name) + '</p>' +
      (d.status !== 'APPROVED' ? item('tick', 'Approve', 'It may open ' + d.hospital + '’s ER desk', function () { act('approve', id); }) : '') +
      item('edit', 'Rename', 'So you know which desk it is', function () { rename(id); }) +
      (d.status === 'PENDING' ? item('power', 'Refuse', 'It cannot sign in', function () { act('refuse', id); }, 'danger') : '') +
      (d.status === 'APPROVED' ? item('power', 'Remove', 'Lost, sold or moved. Signs it out at once', function () { act('remove', id); }, 'danger') : '');
  }

  /* On: never by surprise. The server says which working PCs would stop. */
  function flip(id, body) {
    var h = hosp(id), on = body ? body.required : !h.required;
    if (!on && !window.confirm('Let any PC with the right password open the ER desk of ' + h.hospital + '?\n\nPCs you removed or refused stay blocked.')) return;
    GH.api('/admin/devices/switch/' + id, { method: 'PUT', body: Object.assign({ required: on }, body) }).then(function () {
      GH.closeSheet(); GH.toast(h.hospital + (on ? ' now opens on approved PCs only' : ' opens on any PC again')); load();
    }).catch(function (e) {
      if (e.reason !== 'WOULD_LOCK_OUT') return GH.toast(e.message);
      var left = e.body.devices || [];
      GH.openSheet('Approved PCs only', '<p><b>' + esc(h.hospital) + '</b></p><p>' + esc(e.message) + '</p>' +
        (left.length ? '<ul class="dv-left">' + left.map(function (d) { return '<li><b>' + esc(d.name) + '</b><small>' + esc(kindOf(d)) + ' · last seen ' + esc(GH.dateTime(d.last_seen_at)) + '</small></li>'; }).join('') + '</ul>' : '') +
        '<div class="dir-form-acts">' + (left.length ? '<button type="button" class="c-btn c-btn-primary" id="devOnAll">Approve ' + (left.length === 1 ? 'it' : 'these ' + left.length) + ' and switch on</button>' : '') +
        '<button type="button" class="c-btn c-btn-quiet" id="devOnly">Switch on without approving</button></div>');
      if (left.length) $('#devOnAll').onclick = function () { flip(id, { required: true, approve_waiting: true }); };
      $('#devOnly').onclick = function () { flip(id, { required: true, confirm: true }); };
    });
  }

  $('[data-pane="devices"]').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.dev) act(b.dataset.dev, b.dataset.id);
    else if (b.dataset.switch) flip(b.dataset.switch);
    else if (b.dataset.pick !== undefined) { picked = b.dataset.pick === picked ? '' : b.dataset.pick; paint(); }
    else if (b.dataset.menu) window.GHDirectory.openPop(b, function () { return menu(one(b.dataset.menu)); });
  });
  $('#devSearch').addEventListener('input', paint);
  $('#devRefresh').addEventListener('click', function () { load(); });

  /* The badge keeps counting on every tab; faster while this one is open. */
  function tick() { clearTimeout(timer); timer = setTimeout(function () { if (document.hidden || $('#viewAdmin').hidden) return tick(); load(true).then(tick, tick); }, $('[data-pane="devices"]').hidden ? 30000 : 5000); }
  window.GHDevices = { show: function (tab) { if (tab === 'devices') { picked = ''; load(); } tick(); }, start: function () { load(true).then(tick, tick); }, stop: function () { clearTimeout(timer); } };
})();
