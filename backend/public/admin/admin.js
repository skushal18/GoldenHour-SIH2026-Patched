/* ============================================================================
   GoldenHour desk — super-admin console (window.GHAdmin).
   Create hospital logins (one at a time, or for every hospital at once with
   one-time activation codes), re-issue codes, reset passwords, disable and
   enable logins, manage the GoldenHour directory and import hospitals from
   the national list, watch live cases, read the audit log.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, $ = GH.$, $$ = GH.$$, esc = GH.esc;
  var me = null, picked = null, timers = [], bound = false, statesLoaded = false, lastActivity = Date.now();
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, function () { lastActivity = Date.now(); }, { passive: true, capture: true });
  });

  var STATE = {
    PENDING: ['Pending activation', 'status-pending'],
    EXPIRED: ['Activation code expired', 'status-change'],
    LOCKED: ['Locked', 'status-locked'],
    DISABLED: ['Disabled', 'status-disabled'],
    ACTIVE: ['Active', 'status-active'],
  };
  function statusOf(a) {
    if (a.state === 'ACTIVE' && a.must_change_password) return ['Must change password', 'status-change'];
    return STATE[a.state] || STATE.ACTIVE;
  }
  function locationLabel(h) {
    return h.coord_source === 'listed' ? 'Listed' : h.coord_source === 'pincode' ? '≈ Pincode ' + esc(h.pincode || '') : h.coord_source === 'district' ? '≈ District centre' : 'Unknown';
  }

  /* ── one-time secrets ────────────────────────────────────────────────── */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    /* A spreadsheet must not run a cell as a formula. */
    if (/^[=@]/.test(s) || /^[+\-](?!\d)/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function downloadCsv(rows) {
    var activateAt = location.origin + '/hospital/#activate';
    var lines = [['hospital_id', 'hospital', 'district', 'state', 'phone', 'activation_code', 'expires_at', 'activate_at'].join(',')];
    rows.forEach(function (r) {
      lines.push([r.hospital_id, r.hospital, r.district, r.state, r.phone, r.activation_code, r.expires_at, activateAt].map(csvCell).join(','));
    });
    var blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'goldenhour-activation-codes-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function showCode(title, b) {
    var h = b.hospital || {};
    GH.openSheet(title,
      '<p>Give this code to <b>' + esc(h.name || 'the hospital') + '</b> privately. It is shown only now, works once and expires ' + esc(GH.dateTime(b.expires_at)) + '.</p>' +
      '<div class="secret"><code>' + esc(b.activation_code) + '</code></div>' +
      '<p class="sub">They open <b>' + esc(location.origin) + '/hospital/#activate</b>, enter the code and choose their own username and password.</p>');
  }

  /* ── accounts ────────────────────────────────────────────────────────── */
  var accById = {};
  function accName(a) { return a.hospital ? a.hospital.name : (a.username || 'Hospital #' + a.hospital_id); }
  function accRow(a) {
    var s = statusOf(a), h = a.hospital;
    var mark = h ? (h.logo_url ? '<img class="acc-logo" alt="" src="' + esc(h.logo_url) + '">' : '<span class="acc-logo is-mono">' + esc(GH.initials(h.name || '')) + '</span>') : '';
    var notes = [];
    if (a.relogin_minutes != null) notes.push(a.relogin_minutes === 0 ? 'Dedicated screen' : 'Re-login after ' + reloginLabel(a.relogin_minutes));
    if (a.mfa_required) notes.push('Authenticator required'); else if (a.mfa_enabled) notes.push('Authenticator on');
    var who = '<div class="acc-name">' + mark + '<div><span class="acc-title">' + esc(accName(a)) + '</span><div class="sub">' +
      esc(h ? [h.district, h.state].filter(Boolean).join(' · ') : '') + '</div>' + (notes.length ? '<div class="acc-tags">' + notes.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') + '</div>' : '') + '</div></div>';
    var pending = a.state === 'PENDING' || a.state === 'EXPIRED';
    var user = a.username ? esc(a.username) : '<span class="sub">chosen at activation</span>';
    var when = pending ? (a.activation_expires_at ? 'Code expires ' + esc(GH.dateTime(a.activation_expires_at)) : '—') : esc(GH.dateTime(a.last_login_at));
    return '<tr><td>' + who + '</td><td class="mono">' + user + '</td><td><span class="status ' + s[1] + '">' + s[0] + '</span></td><td>' + when + '</td>' +
      '<td class="actions"><button type="button" class="c-btn acc-opts" data-opts="' + a.account_id + '" aria-haspopup="dialog">Options</button></td></tr>';
  }
  function accTable(rows, empty) {
    return '<div class="panel table-box"><table class="table"><thead><tr><th>Hospital</th><th>Username</th><th>Status</th><th>Code / last sign-in</th><th><span class="sr-only">Options</span></th></tr></thead><tbody>' +
      (rows.length ? rows.map(accRow).join('') : '<tr><td colspan="5" class="table-empty">' + empty + '</td></tr>') + '</tbody></table></div>';
  }
  function loadAccounts() {
    var q = $('#accSearch').value.trim(), st = $('#accState').value;
    GH.api('/admin/accounts?q=' + encodeURIComponent(q) + '&state=' + encodeURIComponent(st)).then(function (b) {
      /* Administrators are not hospitals: they are under Security (side bar). */
      var all = (b.accounts || []).filter(function (a) { return a.role === 'HOSPITAL_STAFF'; });
      accById = {};
      all.forEach(function (a) { accById[a.account_id] = a; });
      var active = all.filter(function (a) { return a.state === 'ACTIVE' || a.state === 'LOCKED'; });
      var waiting = all.filter(function (a) { return a.state === 'PENDING' || a.state === 'EXPIRED'; });
      var off = all.filter(function (a) { return a.state === 'DISABLED'; });
      $('#accRows').innerHTML = active.length ? active.map(accRow).join('')
        : '<tr><td colspan="5" class="table-empty">' + (q || st ? 'No active hospital matches.' : 'No active hospitals yet. Use “＋ Add hospital login” — a hospital shows here once its login is active.') + '</td></tr>';
      $('#accMore').innerHTML =
        (waiting.length ? '<details class="acc-group"' + (waiting.length <= 5 ? ' open' : '') + '><summary>Waiting for activation <span class="count">' + waiting.length + '</span></summary>' +
          '<p class="sub">Added, with a one-time activation code. Each moves to the list above once the hospital activates it.</p>' + accTable(waiting, '') + '</details>' : '') +
        (off.length ? '<details class="acc-group"><summary>Disabled <span class="count">' + off.length + '</span></summary>' + accTable(off, '') + '</details>' : '');
    }).catch(function (e) { $('#accRows').innerHTML = '<tr><td colspan="5" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }

  /* ── Options: every setting of one hospital login in one box ─────────── */
  function openOptions(id) {
    var a = accById[id]; if (!a) return;
    var pending = a.state === 'PENDING' || a.state === 'EXPIRED';
    var opt = function (what, label, hint, cls) {
      return '<button type="button" class="opt' + (cls ? ' ' + cls : '') + '" data-acc="' + a.account_id + '" data-do="' + what + '"><b>' + esc(label) + '</b><span>' + esc(hint) + '</span></button>';
    };
    var timeout = a.relogin_minutes == null ? 'Server default' : a.relogin_minutes === 0 ? 'Never (dedicated screen)' : reloginLabel(a.relogin_minutes);
    var html = '<div class="opt-head">' + (a.hospital && a.hospital.logo_url ? '<img class="acc-logo" alt="" src="' + esc(a.hospital.logo_url) + '">' : '<span class="acc-logo is-mono">' + esc(GH.initials(accName(a))) + '</span>') +
      '<div><b>' + esc(accName(a)) + '</b><div class="sub">' + esc(a.username || 'Waiting for activation') + ' · ' + esc(statusOf(a)[0]) + '</div></div></div>';
    if (pending) {
      html += '<div class="opt-group"><h3>Sign-in</h3>' + opt('code', a.state === 'EXPIRED' ? 'Issue a new activation code' : 'Re-issue the activation code', 'The old code stops working.') + '</div>' +
        '<div class="opt-group"><h3>Look</h3>' + opt('logo', 'Logo', a.hospital && a.hospital.logo_url ? 'Change or remove it.' : 'Shown on its ER desk after sign-in.') + '</div>' +
        '<div class="opt-group"><h3>Access</h3>' + opt('disable', 'Disable', 'The code stops working until enabled again.', 'danger') + '</div>';
    } else {
      html += '<div class="opt-group"><h3>Sign-in</h3>' +
          opt('relogin', 'Sign-in timeout', 'Now: ' + timeout + '.') +
          opt('reset', 'Reset password', 'Signs the desk out; gives a temporary password.') +
          opt('code', 'New activation code', 'The hospital chooses a new username and password.') + '</div>' +
        '<div class="opt-group"><h3>Security</h3>' +
          opt('mfareq', a.mfa_required ? 'Stop requiring the authenticator' : 'Require the authenticator', a.mfa_required ? 'It stays on if they set it up.' : 'Set up at their next sign-in, before the desk opens.') +
          (a.mfa_enabled ? opt('mfa', 'Reset authenticator', 'Only if they lost the phone and the recovery codes.') : '') + '</div>' +
        '<div class="opt-group"><h3>Look</h3>' + opt('logo', 'Logo', a.hospital && a.hospital.logo_url ? 'Change or remove it.' : 'Shown on its ER desk after sign-in.') + '</div>' +
        '<div class="opt-group"><h3>Matching</h3>' + opt('caps', 'What this hospital can do', capsSummary(a.hospital_id)) + '</div>' +
        '<div class="opt-group"><h3>Access</h3>' + (a.status === 'DISABLED' ? opt('enable', 'Enable', 'The login works again.') : opt('disable', 'Disable', 'The ER desk is signed out at once.', 'danger')) + '</div>';
    }
    if (a.status === 'DISABLED' && pending) html = html.replace('data-do="disable"', 'data-do="enable"');
    GH.openSheet('Options', html);
  }

  /* ── v9.8: capability tags (which screened cases it is offered) ─────────── */
  var caps = { labels: null, byHospital: {} };
  function loadCaps() {
    return GH.api('/admin/capabilities').then(function (b) {
      caps.labels = b.labels; caps.byHospital = {};
      (b.hospitals || []).forEach(function (h) { caps.byHospital[h.hospital_id] = h.capabilities || []; });
    }).catch(function () {});
  }
  function capsSummary(id) {
    var list = caps.byHospital[id] || [];
    return list.length ? list.length + ' set — matched to screened stroke, STEMI and trauma cases' : 'None set — screened cases cannot be matched to it';
  }
  function capsSheet(hospitalId, name) {
    var have = caps.byHospital[hospitalId] || [], labels = caps.labels || {};
    GH.openSheet('What ' + name + ' can do',
      '<p class="sub">A likely large-vessel stroke is offered only to thrombectomy centres in range, a STEMI to 24×7 cath labs, major trauma to trauma centres — when any are in range. Set only what is true around the clock.</p>' +
      '<div class="cap-tags">' + Object.keys(labels).map(function (k) {
        var on = have.indexOf(k) !== -1;
        return '<label class="cap-tag"><input type="checkbox" value="' + k + '"' + (on ? ' checked' : '') + '><span>' + esc(labels[k]) + '</span></label>';
      }).join('') + '</div><div class="sheet-actions"><button type="button" class="c-btn c-btn-primary" id="capsSave">Save</button></div>');
    $('#capsSave').addEventListener('click', function () {
      var sel = $$('.cap-tags input:checked').map(function (i) { return i.value; });
      GH.api('/admin/hospitals/' + hospitalId + '/capabilities', { method: 'PUT', body: { capabilities: sel } }).then(function (b) {
        caps.byHospital[hospitalId] = b.capabilities; GH.closeSheet(); GH.toast('Saved — ' + b.capabilities.length + ' capabilit' + (b.capabilities.length === 1 ? 'y' : 'ies'));
      }).catch(function (e) { GH.toast('Not saved — ' + e.message); });
    });
  }

  /* ── v9.8: network capacity map + data to fix ──────────────────────────── */
  var capMap = { map: null, layer: null, fitted: false };
  var STATE_WORDS = { open: 'Beds free', full: 'No resus bed', diversion: 'On diversion', unknown: 'Not reported' };
  function loadNetwork() {
    Promise.all([GH.api('/admin/capacity-map'), GH.api('/admin/data-quality'), caps.labels ? null : loadCaps()]).then(function (r) {
      var hs = r[0].hospitals || [], issues = r[1].issues || [];
      var count = { open: 0, full: 0, diversion: 0, unknown: 0 };
      hs.forEach(function (h) { count[h.state]++; });
      $('#netStrip').innerHTML = ['open', 'full', 'diversion', 'unknown'].map(function (k) {
        return '<div class="net-tile net-' + k + '"><b>' + count[k] + '</b><span>' + STATE_WORDS[k] + '</span></div>';
      }).join('');
      var labels = caps.labels || {};
      $('#capRows').innerHTML = hs.sort(function (a, b) { return ['diversion', 'full', 'unknown', 'open'].indexOf(a.state) - ['diversion', 'full', 'unknown', 'open'].indexOf(b.state); }).map(function (h) {
        var c = h.capacity || {};
        var upd = h.minutes_since_update != null ? 'updated ' + GH.ago(new Date(Date.now() - h.minutes_since_update * 60000).toISOString()) : 'never updated';
        return '<tr><td><b>' + esc(h.name) + '</b><div class="sub">' + esc(h.district || '') + '</div></td><td><span class="cap-state cap-' + h.state + '">' + STATE_WORDS[h.state] + '</span><div class="sub">' + esc(upd) + '</div></td>' +
          '<td>' + (h.capacity ? (c.resus_bays_available | 0) : '—') + '</td><td>' + (h.capacity ? (c.ventilators_available | 0) : '—') + '</td>' +
          '<td class="cap-cell">' + (h.capabilities.length ? h.capabilities.map(function (t) { return '<span class="mini-tag" title="' + esc(labels[t] || t) + '">' + esc((labels[t] || t).split(/[:(]/)[0]) + '</span>'; }).join('') : '<span class="sub">none set</span>') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="table-empty">No hospital has a live login yet.</td></tr>';
      $('#dqCount').textContent = issues.length ? issues.length + ' item' + (issues.length === 1 ? '' : 's') : 'all clear';
      $('#dqList').innerHTML = issues.map(function (i) { return '<li class="dq-' + i.severity + '"><span class="dq-kind">' + esc(i.kind) + '</span>' + esc(i.text) + '</li>'; }).join('') || '<li class="sub">Nothing to fix.</li>';
      paintCapMap(hs);
    }).catch(function (e) { GH.toast('Network view unavailable — ' + e.message); });
  }
  function paintCapMap(hs) {
    var box = $('#capMap'); if (!box || !GH.maps.available()) return;
    if (!capMap.map) { capMap.map = GH.maps.create(box, { zoom: 11, scrollWheelZoom: true }); capMap.layer = L.layerGroup().addTo(capMap.map); }
    else capMap.map.invalidateSize();
    capMap.layer.clearLayers();
    var pts = [];
    hs.forEach(function (h) {
      if (h.lat == null) return;
      var c = h.capacity || {};
      L.circleMarker([h.lat, h.lng], { radius: 11, weight: 3, color: '#fff', fillOpacity: 1, fillColor: { open: '#16A34A', full: '#F59E0B', diversion: '#DC2626', unknown: '#94A3B8' }[h.state] })
        .bindTooltip('<b>' + esc(h.name) + '</b><br>' + STATE_WORDS[h.state] + (h.capacity ? ' · ' + (c.resus_bays_available | 0) + ' beds · ' + (c.ventilators_available | 0) + ' ventilators' : ''))
        .addTo(capMap.layer);
      pts.push([h.lat, h.lng]);
    });
    if (!capMap.fitted && pts.length) { capMap.map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 13 }); capMap.fitted = true; }
  }

  /* v10: what the ER recorded, and the signed handover PDF. */
  var ER_OUTCOMES = { admitted_ward: 'Admitted to a ward', icu: 'Admitted to ICU', theatre: 'Taken to theatre', cath_lab: 'Cath lab / thrombectomy',
    transferred_out: 'Transferred out', discharged: 'Discharged from the ER', died: 'Died in the ER', left: 'Left against advice' };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-pdf]');
    if (b) GH.openFile('/admin/cases/' + encodeURIComponent(b.getAttribute('data-pdf')) + '/handover-pdf');
  });

  /* ── v9.8: benchmarks + the weekly report ──────────────────────────────── */
  function benQuery() {
    if (!$('#benTo').value) { var t = new Date(); $('#benTo').value = isoDay(t); $('#benFrom').value = isoDay(new Date(t.getTime() - 6 * 86400000)); }
    return 'from=' + encodeURIComponent($('#benFrom').value) + '&to=' + encodeURIComponent($('#benTo').value);
  }
  function loadBenchmarks() {
    GH.api('/admin/benchmarks?' + benQuery()).then(function (b) {
      $('#benRows').innerHTML = (b.hospitals || []).map(function (h) {
        var bad = h.offload_within_standard_pct != null && h.offload_within_standard_pct < 90;
        return '<tr><td><b>' + esc(h.name) + '</b></td><td>' + h.offered + '</td><td>' + h.accepted + '</td><td>' + h.declined + '</td>' +
          '<td>' + (h.accept_rate_pct == null ? '—' : h.accept_rate_pct + '%') + '</td><td>' + (h.median_seconds_to_accept == null ? '—' : GH.secs(h.median_seconds_to_accept)) + '</td>' +
          '<td>' + (h.median_offload_minutes == null ? '—' : h.median_offload_minutes + ' min') + '</td>' +
          '<td>' + (h.offload_within_standard_pct == null ? '<span class="sub">no handovers</span>' : '<span class="bench-pill ' + (bad ? 'is-bad' : 'is-good') + '">' + h.offload_within_standard_pct + '%</span>') + '</td>' +
          '<td>' + (h.median_warning_minutes == null ? '—' : h.median_warning_minutes + ' min') + '</td>' +
          '<td>' + (h.outcome_recorded_pct == null ? '—' : h.outcome_recorded_pct + '%') + '</td>' +
          '<td>' + (h.handover_signed_pct == null ? '—' : h.handover_signed_pct + '%') + '</td></tr>';
      }).join('') || '<tr><td colspan="11" class="table-empty">No cases in this period.</td></tr>';
    }).catch(function (e) { $('#benRows').innerHTML = '<tr><td colspan="11" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }

  /* ── v9.8: clock + today's arrivals ───────────────────────────────────── */
  function tickAdminClock() {
    var c = $('#adminClock'); if (!c) return;
    var now = new Date();
    c.innerHTML = '<b>' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '</b><small>' + now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) + '</small>';
  }
  function loadArrivals() {
    var midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    GH.api('/admin/arrivals?since=' + encodeURIComponent(midnight.toISOString())).then(function (b) {
      $('#arrCount').textContent = b.count;
      $('#arrDate').textContent = new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      $('#arrList').innerHTML = (b.arrivals || []).map(function (r) {
        return '<li><time>' + esc(new Date(r.arrived_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '</time><span><b>' + esc(r.chief_complaint || 'Emergency') + ' → ' + esc(r.hospital || '—') + '</b><small><span class="mono">' + esc(r.case_code) + '</span> · ' + esc(r.priority || '') +
          (r.ambulance ? ' · ' + esc(r.ambulance) : '') + (r.offload_minutes != null ? ' · offload ' + r.offload_minutes + ' min' : '') + '</small></span></li>';
      }).join('');
      $('#arrEmpty').hidden = b.count > 0;
    }).catch(function () {});
  }

  /* ── a hospital's logo on its ER desk ───────────────────────────────────── */
  function logoSheet(hospitalId, name, current) {
    GH.openSheet('Logo · ' + name,
      '<p>Shown on this hospital’s ER desk after it signs in, next to its name. GoldenHour stays the brand on every sign-in screen.</p>' +
      '<div class="logo-edit"><div class="logo-preview" id="logoPreview">' + (current ? '<img alt="" src="' + esc(current) + '">' : '<span>' + esc(GH.initials(name)) + '</span>') + '</div>' +
      '<div><label class="c-btn c-btn-quiet logo-pick">Choose image…<input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<p class="sub">PNG, JPEG or WebP. Square works best; it is shrunk to 256 px.</p></div></div>' +
      '<div class="sec-row"><button type="button" class="c-btn c-btn-primary" id="logoSave" data-hospital="' + esc(hospitalId) + '" disabled>Save logo</button>' +
      (current ? '<button type="button" class="c-btn-link danger" id="logoRemove" data-hospital="' + esc(hospitalId) + '">Remove logo</button>' : '') + '</div>');
  }
  var pendingLogo = null;
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = 256, sc = Math.min(1, max / Math.max(img.width, img.height));
        var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        var out = c.toDataURL('image/png');
        if (out.length > 260000) out = c.toDataURL('image/webp', 0.85);
        resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file is not an image GoldenHour can read.')); };
      img.src = url;
    });
  }
  function logoChosen(input) {
    var f = input.files && input.files[0]; if (!f) return;
    shrinkImage(f).then(function (dataUrl) {
      pendingLogo = dataUrl;
      $('#logoPreview').innerHTML = '<img alt="" src="' + dataUrl + '">';
      $('#logoSave').disabled = false;
    }).catch(function (e) { GH.toast(e.message); });
  }
  function logoSave(btn) {
    if (!pendingLogo) return;
    btn.disabled = true;
    GH.api('/admin/hospitals/' + btn.dataset.hospital + '/logo', { method: 'PUT', body: { data_url: pendingLogo } })
      .then(function () { pendingLogo = null; GH.closeSheet(); GH.toast('Logo saved. The ER desk shows it at its next sign-in or page load.'); loadAccounts(); })
      .catch(function (e) { GH.toast(e.message); btn.disabled = false; });
  }
  function logoRemove(btn) {
    if (!window.confirm('Remove this hospital’s logo? Its ER desk shows its initials instead.')) return;
    GH.api('/admin/hospitals/' + btn.dataset.hospital + '/logo', { method: 'DELETE' })
      .then(function () { GH.closeSheet(); GH.toast('Logo removed'); loadAccounts(); })
      .catch(function (e) { GH.toast(e.message); });
  }

  function reloginLabel(m) { return m >= 60 ? (m / 60) + ' hour' + (m === 60 ? '' : 's') : m + ' minutes'; }
  /* How long this hospital's desk may be left before it asks for the password. */
  function reloginSheet(id, name, current) {
    var opts = [['default', 'Server default (5 minutes unless changed on the server)'], ['5', '5 minutes — a shared computer'], ['15', '15 minutes'],
      ['30', '30 minutes'], ['60', '1 hour'], ['240', '4 hours'], ['720', '12 hours'], ['0', 'Never — a dedicated ER screen in a staffed area']];
    var cur = current == null ? 'default' : String(current);
    GH.openSheet('Sign-in timeout · ' + name,
      '<p>How long the ER desk page can be closed, or the computer left, before GoldenHour asks for the password again. While the page stays open on screen it stays signed in.</p>' +
      '<div class="relogin-opts">' + opts.map(function (o) {
        return '<label><input type="radio" name="relogin" value="' + o[0] + '"' + (o[0] === cur ? ' checked' : '') + '> ' + esc(o[1]) + '</label>';
      }).join('') + '</div>' +
      '<p class="sub">Choose “Never” only for a screen that is always in a staffed area. Anyone at that screen can accept cases for the hospital.</p>' +
      '<button type="button" class="c-btn c-btn-primary" id="reloginSave" data-acc="' + id + '">Save</button>');
  }
  function saveRelogin(btn) {
    var picked = document.querySelector('input[name="relogin"]:checked');
    if (!picked) return;
    btn.disabled = true;
    GH.api('/admin/accounts/' + btn.dataset.acc + '/relogin', { method: 'PUT', body: { minutes: picked.value === 'default' ? null : Number(picked.value) } })
      .then(function () { GH.closeSheet(); GH.toast('Sign-in timeout saved. It applies at this hospital\'s next sign-in or page load.'); loadAccounts(); })
      .catch(function (e) { GH.toast(e.message); btn.disabled = false; });
  }

  function accountAction(id, what, btn) {
    var acc = accById[id] || {};
    var name = acc.role === 'SUPER_ADMIN' ? (acc.username || 'this administrator') : accName(acc);
    if (what === 'mfareq') {
      var on = !acc.mfa_required;
      if (!window.confirm(on ? 'Require the authenticator app for ' + name + '? They set it up at their next sign-in, before the ER desk opens.' : 'Stop requiring the authenticator app for ' + name + '? It stays on if they set it up; they may turn it off.')) return;
      btn.disabled = true;
      return GH.api('/admin/accounts/' + id + '/mfa-required', { method: 'PUT', body: { required: on } })
        .then(function () { GH.closeSheet(); GH.toast(on ? 'Authenticator required for ' + name : 'No longer required for ' + name); loadAccounts(); })
        .catch(function (e) { GH.toast(e.message); btn.disabled = false; });
    }
    if (what === 'logo') return logoSheet(acc.hospital_id, name, acc.hospital && acc.hospital.logo_url);
    if (what === 'caps') return capsSheet(acc.hospital_id, name);
    if (what === 'relogin') return reloginSheet(id, name, acc.relogin_minutes == null ? null : Number(acc.relogin_minutes));
    var ask = { reset: 'Reset the password for ' + name + '? Their current sessions end and they get a new temporary password.',
      code: 'Issue a new activation code for ' + name + '? Any earlier code stops working; if the login is in use, its password stops working and the hospital chooses a new username and password with the code.',
      disable: 'Disable ' + name + '? Their ER desk is signed out at once.', enable: 'Enable ' + name + ' again?',
      mfa: 'Reset the authenticator app for ' + name + '? Do this only if they lost their phone and their recovery codes. They are signed out and set it up again at their next sign-in.' }[what];
    if (!window.confirm(ask)) return;
    btn.disabled = true;
    var path = { reset: 'reset-password', code: 'activation', disable: 'disable', enable: 'enable', mfa: 'reset-mfa' }[what];
    GH.api('/admin/accounts/' + id + '/' + path, { method: 'POST', body: {} }).then(function (b) {
      if (what === 'reset') {
        GH.openSheet('New temporary password',
          '<p>Give this to <b>' + esc(b.account.username) + '</b> privately. It is shown only now; they must change it at first sign-in.</p>' +
          '<div class="secret"><code>' + esc(b.temporary_password) + '</code></div>');
      } else if (what === 'code') showCode('New activation code', b);
      else { GH.closeSheet(); GH.toast({ disable: name + ' disabled', enable: name + ' enabled', mfa: 'Authenticator reset for ' + name }[what]); }
      loadAccounts(); loadCoverage();
    }).catch(function (e) { GH.toast(e.message); btn.disabled = false; });
  }

  function bulkCreate() {
    if (!window.confirm('Create a login, waiting for activation, for every hospital in the GoldenHour directory that does not have one?\n\nThe activation codes are downloaded once, as a CSV. Keep that file safe and delete it once the hospitals have activated.')) return;
    var btn = $('#bulkBtn');
    btn.disabled = true; btn.textContent = 'Creating…';
    $('#createBack').hidden = true;
    GH.api('/admin/accounts/activation-codes', { method: 'POST', body: {}, timeoutMs: 120000 }).then(function (b) {
      var rows = b.created || [];
      if (rows.length) downloadCsv(rows);
      GH.openSheet(rows.length ? 'Logins created' : 'Nothing to create',
        rows.length
          ? '<p><b>' + rows.length + '</b> hospital login' + (rows.length === 1 ? '' : 's') + ' created, waiting for activation. The codes were downloaded as a CSV' +
            (b.skipped ? '; ' + b.skipped + ' hospital' + (b.skipped === 1 ? ' already has' : 's already have') + ' a login and kept it' : '') + '.</p>' +
            '<p>The codes are not stored anywhere else and cannot be shown again. If the download did not start, download it now — after you close this, a lost code can only be replaced by re-issuing it.</p>' +
            '<button type="button" class="c-btn c-btn-primary" id="bulkAgain">Download the CSV</button>'
          : '<p>Every hospital in the GoldenHour directory already has a login (' + b.skipped + '). Re-issue a code from the list for any that need one.</p>');
      var again = $('#bulkAgain');
      if (again) again.addEventListener('click', function () { downloadCsv(rows); });
      loadAccounts(); loadCoverage();
    }).catch(function (e) { GH.toast(e.message); })
      .then(function () { btn.disabled = false; btn.textContent = 'Create logins for all hospitals'; });
  }

  /* ── create one ──────────────────────────────────────────────────────── */
  function mode() { var r = $('input[name="createMode"]:checked'); return r ? r.value : 'activation'; }
  function syncMode() { $('#createUserField').hidden = mode() !== 'password'; }

  var pickTimer = null;
  function searchPicker() {
    var q = $('#createHospital').value.trim(), list = $('#createPicker');
    picked = null;
    if (q.length < 2) { list.hidden = true; return; }
    clearTimeout(pickTimer);
    pickTimer = setTimeout(function () {
      GH.api('/admin/directory?limit=12&q=' + encodeURIComponent(q)).then(function (b) {
        var hs = (b.hospitals || []).filter(function (h) { return h.active !== false; });
        list.innerHTML = hs.length ? hs.map(function (h) {
          return '<button type="button" role="option" data-hid="' + h.hospital_id + '">' +
            (h.has_login ? '<span class="tag">has a login</span>' : '') + esc(h.name) +
            '<span class="sub">' + esc([h.district, h.state, h.pincode].filter(Boolean).join(' · ')) + ' · ' + (h.coord_source === 'listed' ? 'location listed' : h.coord_source === 'pincode' ? 'location approx. (pincode)' : h.coord_source === 'district' ? 'location approx. (district centre)' : 'no location') + '</span></button>';
        }).join('') : '<button type="button" disabled>No hospital in the GoldenHour directory matches “' + esc(q) + '”. Add it from the national list on the Directory tab.</button>';
        list.hidden = false;
        list._data = hs;
      }).catch(function () { list.hidden = true; });
    }, 200);
  }
  function pick(hid) {
    var list = $('#createPicker'), h = (list._data || []).filter(function (x) { return x.hospital_id === Number(hid); })[0];
    if (!h) return;
    picked = h; list.hidden = true;
    $('#createHospital').value = h.name;
    $('#createHospitalHint').textContent = [h.district, h.state].filter(Boolean).join(', ') + ' · directory ID ' + h.hospital_id +
      (h.coord_source === 'listed' ? ' · location listed' : ' · location approximate — distances to this hospital are estimates') + (h.has_login ? ' · already has a login' : '');
    var words = h.name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
      .filter(function (w) { return w && ['the', 'and', 'of', 'hospital', 'hospitals', 'pvt', 'ltd', 'private', 'limited', 'centre', 'center', 'st', 'dr', 'shri', 'sri'].indexOf(w) === -1; });
    $('#createUser').value = 'er.' + (words.slice(0, 2).join('-') || 'hospital') + '.' + h.hospital_id;
    (mode() === 'password' ? $('#createUser') : $('#createBtn')).focus();
  }
  function create(e) {
    e.preventDefault();
    var err = $('#createError'), btn = $('#createBtn'), m = mode();
    err.hidden = true; $('#createResult').hidden = true;
    if (!picked) { err.textContent = 'Pick a hospital from the list first.'; err.hidden = false; $('#createHospital').focus(); return; }
    btn.disabled = true; btn.textContent = 'Creating…';
    var body = m === 'activation' ? { hospital_id: picked.hospital_id, mode: 'activation' } : { hospital_id: picked.hospital_id, username: $('#createUser').value.trim() };
    GH.api('/admin/accounts', { method: 'POST', body: body }).then(function (b) {
      $('#createResultText').textContent = m === 'activation'
        ? 'Login created for ' + b.hospital.name + ', waiting for activation.'
        : 'Login created for ' + b.hospital.name + ': ' + b.account.username;
      $('#createSecretLabel').textContent = m === 'activation' ? 'Activation code' : 'Temporary password';
      $('#createSecretHint').textContent = m === 'activation'
        ? 'Shown once; works once; expires ' + GH.dateTime(b.expires_at) + '. The hospital opens ' + location.origin + '/hospital/#activate and chooses its own username and password.'
        : 'Shown once. Give it to the hospital privately; they must change it at first sign-in.';
      $('#createSecret').textContent = m === 'activation' ? b.activation_code : b.temporary_password;
      $('#createResult').hidden = false;
      $('#createHospital').value = ''; $('#createUser').value = ''; picked = null;
      $('#createHospitalHint').textContent = 'Pick a hospital from the list.';
      loadAccounts(); loadCoverage(); loadDirectory();
    }).catch(function (e2) { err.textContent = e2.message; err.hidden = false; })
      .then(function () { btn.disabled = false; btn.textContent = 'Create login'; });
  }

  /* ── GoldenHour directory (the hospitals table) ──────────────────────── */
  var dirTimer = null;
  function loadDirectory() {
    clearTimeout(dirTimer);
    dirTimer = setTimeout(function () {
      var q = $('#dirSearch').value.trim(), st = $('#dirState').value;
      GH.api('/admin/directory?limit=500&q=' + encodeURIComponent(q) + '&state=' + encodeURIComponent(st)).then(function (b) {
        var rows = (b.hospitals || []).map(function (h) {
          var login = h.login_state ? '<span class="status ' + (STATE[h.login_state] || STATE.ACTIVE)[1] + '">' + (STATE[h.login_state] || STATE.ACTIVE)[0] + '</span>' : '<span class="sub">none</span>';
          var acts = (h.has_login || h.active === false ? '' : '<button type="button" class="c-btn-link" data-mk="' + h.hospital_id + '">Create login</button>') +
            (h.active === false ? '<button type="button" class="c-btn-link" data-on="' + h.hospital_id + '">Switch on</button>' : '<button type="button" class="c-btn-link danger" data-off="' + h.hospital_id + '">Switch off</button>');
          return '<tr' + (h.active === false ? ' class="is-off"' : '') + '><td><div style="font-weight:500">' + esc(h.name) + (h.active === false ? ' <span class="status status-disabled">Off</span>' : '') + '</div><div class="sub">' + esc([h.district, h.state].filter(Boolean).join(' · ')) + ' · ID ' + h.hospital_id + '</div></td>' +
            '<td>' + esc([h.ownership, h.care_type].filter(Boolean).join(' · ') || '—') + '</td>' +
            '<td>' + locationLabel(h) + '</td><td>' + esc(h.contact || '—') + '</td><td>' + login + '</td>' +
            '<td class="actions">' + acts + '</td></tr>';
        }).join('');
        $('#dirRows').innerHTML = rows || '<tr><td colspan="6" class="table-empty">No hospitals match.</td></tr>';
        $('#dirRows')._data = b.hospitals || [];
      }).catch(function (e) { $('#dirRows').innerHTML = '<tr><td colspan="6" class="table-empty">' + esc(e.message) + '</td></tr>'; });
    }, 250);
  }
  function switchHospital(id, on, btn) {
    var h = ($('#dirRows')._data || []).filter(function (x) { return x.hospital_id === Number(id); })[0];
    var name = h ? h.name : 'this hospital';
    if (!on && !window.confirm('Switch off ' + name + '? No new case will be offered to it. Its login stays as it is.')) return;
    btn.disabled = true;
    GH.api('/admin/directory/' + id + '/' + (on ? 'enable' : 'disable'), { method: 'POST', body: {} })
      .then(function () { GH.toast(name + (on ? ' switched on' : ' switched off')); loadDirectory(); loadCoverage(); })
      .catch(function (e) { GH.toast(e.message); btn.disabled = false; });
  }

  /* ── national list (CSV catalogue) ───────────────────────────────────── */
  var catTimer = null;
  function loadCatalogue() {
    clearTimeout(catTimer);
    catTimer = setTimeout(function () {
      var q = $('#catSearch').value.trim(), st = $('#catState').value;
      if (!q && !st) { $('#catRows').innerHTML = '<tr><td colspan="5" class="table-empty">Search by name, district or pincode, or pick a state.</td></tr>'; return; }
      GH.api('/admin/catalogue?limit=100&q=' + encodeURIComponent(q) + '&state=' + encodeURIComponent(st)).then(function (b) {
        var rows = (b.hospitals || []).map(function (h) {
          return '<tr><td><div style="font-weight:500">' + esc(h.name) + '</div><div class="sub">' + esc([h.district, h.state].filter(Boolean).join(' · ')) + ' · ID ' + h.hospital_id + '</div></td>' +
            '<td>' + esc([h.ownership, h.care_type].filter(Boolean).join(' · ') || '—') + (h.emergency_likely ? '' : '<div class="sub">probably not an emergency unit</div>') + '</td>' +
            '<td>' + locationLabel(h) + '</td><td>' + esc(h.contact || '—') + '</td>' +
            '<td class="actions">' + (h.in_network ? '<span class="status status-active">On GoldenHour</span>' : '<button type="button" class="c-btn-link" data-add="' + h.hospital_id + '">Add to GoldenHour</button>') + '</td></tr>';
        }).join('');
        $('#catRows').innerHTML = rows || '<tr><td colspan="5" class="table-empty">No hospitals match.</td></tr>';
      }).catch(function (e) { $('#catRows').innerHTML = '<tr><td colspan="5" class="table-empty">' + esc(e.message) + '</td></tr>'; });
    }, 250);
  }
  function addHospital(id, btn) {
    btn.disabled = true;
    GH.api('/admin/directory/import', { method: 'POST', body: { ids: [Number(id)] } }).then(function (b) {
      GH.toast(b.added.length ? 'Added to the GoldenHour directory' : 'Already on GoldenHour');
      loadCatalogue(); loadDirectory(); loadCoverage(); statesLoaded = false; loadStates();
    }).catch(function (e) { GH.toast(e.message); btn.disabled = false; });
  }

  /* ── live + audit ────────────────────────────────────────────────────── */
  function liveEta(c) {
    if (c.live_eta_minutes != null) return 'about ' + c.live_eta_minutes + ' min';
    if (c.est_eta_minutes != null) return 'about ' + c.est_eta_minutes + ' min (estimate)';
    return '';
  }
  function loadLive() {
    GH.api('/admin/live').then(function (b) {
      $('#liveRows').innerHTML = (b.cases || []).map(function (c) {
        var now = c.status === 'ACCEPTED' ? (c.position ? GH.km(c.remaining_distance_km) + ' away' + (liveEta(c) ? ' · ' + liveEta(c) : '') + ' · GPS ' + GH.secondsAgo(c.position.at) : 'no GPS from the crew yet') : '';
        return '<tr><td><span class="mono">' + esc(c.case_code) + '</span><div class="sub">' + esc(c.chief_complaint || '') + '</div></td><td>' + esc(c.status) + '</td><td>' + esc(c.priority) + '</td><td>' + c.hospitals_notified + '</td><td>' + esc(c.accepted_by || '—') + (now ? '<div class="sub">' + esc(now) + '</div>' : '') + '</td><td>' + esc(GH.dateTime(c.created_at)) + '</td></tr>';
      }).join('') || '<tr><td colspan="6" class="table-empty">No cases yet.</td></tr>';
      paintLiveKpis(b.cases || []);
      paintLiveMap(b);
    }).catch(function (e) { $('#liveRows').innerHTML = '<tr><td colspan="6" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }

  /* ── network map ─────────────────────────────────────────────────────────
     Accepted ambulances where their GPS last put them (or where they sent the
     case from, until the first fix), a dashed line to the hospital end they
     are heading for, the points open cases were sent from, and every
     hospital that can receive a case. Refreshed with the table. */
  var live = { map: null, layer: null, fitted: false, userAt: 0 };
  function paintLiveMap(b) {
    var box = $('#liveMap'); if (!box) return;
    var cases = (b.cases || []).filter(function (c) { return c.status === 'ACCEPTED' || c.status === 'PENDING'; });
    var enRoute = cases.filter(function (c) { return c.status === 'ACCEPTED'; }).length;
    var waiting = cases.length - enRoute;
    $('#liveSummary').textContent = enRoute + ' en route · ' + waiting + ' waiting for a hospital · ' + (b.hospitals || []).length + ' hospitals receiving';
    if (!GH.maps.available()) { box.innerHTML = '<p class="map-readout" style="padding:16px">The map is unavailable here — the table below has every case.</p>'; return; }
    if (!live.map) {
      live.map = GH.maps.create(box, { zoom: 11, scrollWheelZoom: true });
      live.layer = L.layerGroup().addTo(live.map);
      live.map.on('dragstart', function () { live.userAt = Date.now(); });
    } else live.map.invalidateSize();
    live.layer.clearLayers();
    var focus = [], all = [];
    (b.hospitals || []).forEach(function (h) {
      L.marker([h.lat, h.lng], { icon: GH.maps.icons.network(), keyboard: false })
        .bindTooltip(h.name + (h.source === 'desk' ? ' · desk location' : ' · directory address')).addTo(live.layer);
      all.push([h.lat, h.lng]);
    });
    cases.forEach(function (c) {
      if (c.status === 'PENDING') {
        if (!c.origin) return;
        L.marker([c.origin.lat, c.origin.lng], { icon: GH.maps.icons.origin(), keyboard: false, zIndexOffset: 300 })
          .bindTooltip(c.case_code + ' · ' + (c.chief_complaint || 'Emergency') + ' · waiting for a hospital · sent ' + GH.timeOf(c.created_at)).addTo(live.layer);
        focus.push([c.origin.lat, c.origin.lng]);
        return;
      }
      var pos = c.position || c.origin, dest = c.destination;
      if (pos) {
        var label = c.case_code + ' → ' + (dest ? dest.name : (c.accepted_by || 'hospital')) + (c.position ? ' · ' + GH.km(c.remaining_distance_km) + (liveEta(c) ? ' · ' + liveEta(c) : '') + ' · GPS ' + GH.secondsAgo(c.position.at) : ' · no GPS yet (shown where the case was sent from)');
        L.marker([pos.lat, pos.lng], { icon: GH.maps.icons.ambulance(c.priority, !c.position || c.position.approximate), keyboard: false, zIndexOffset: 500 })
          .bindTooltip(label).addTo(live.layer);
        focus.push([pos.lat, pos.lng]);
      }
      if (dest) {
        L.marker([dest.lat, dest.lng], { icon: GH.maps.icons.hospital(dest.source === 'desk'), keyboard: false, zIndexOffset: 400 })
          .bindTooltip(dest.name + (dest.source === 'desk' ? ' · desk location' : ' · directory address')).addTo(live.layer);
        focus.push([dest.lat, dest.lng]);
        if (pos) L.polyline([[pos.lat, pos.lng], [dest.lat, dest.lng]], { color: '#AE570F', weight: 2, opacity: .75, dashArray: '6 6', interactive: false }).addTo(live.layer);
      }
    });
    /* Frame the open cases (or, with none, the network) the first time and
       whenever the view has been left alone for a minute. */
    var frame = focus.length ? focus : all;
    if (frame.length && (!live.fitted || Date.now() - live.userAt > 60000)) {
      if (frame.length === 1) live.map.setView(frame[0], 14);
      else live.map.fitBounds(L.latLngBounds(frame).pad(0.2), { maxZoom: 15 });
      live.fitted = true;
    }
  }
  function loadAudit() {
    var words = { SIGNED_IN: 'Signed in', SIGN_IN_FAILED: 'Sign-in failed', PASSWORD_CHANGED: 'Password changed', ACCOUNT_CREATED: 'Login created',
      PASSWORD_RESET: 'Password reset', ACCOUNT_DISABLED: 'Login disabled', ACCOUNT_ENABLED: 'Login enabled',
      ACTIVATION_CODES_ISSUED: 'Activation codes issued', ACTIVATION_REISSUED: 'Activation code re-issued', ACCOUNT_ACTIVATED: 'Login activated',
      ACTIVATION_FAILED: 'Activation failed', HOSPITALS_IMPORTED: 'Hospital added', HOSPITAL_ENABLED: 'Hospital switched on', HOSPITAL_DISABLED: 'Hospital switched off' };
    GH.api('/admin/audit?limit=200').then(function (b) {
      $('#auditRows').innerHTML = (b.events || []).map(function (e) {
        var d = e.event_data || {};
        var detail = [d.username, d.hospital_id ? '#' + d.hospital_id : '', d.ids ? '#' + d.ids.join(', #') : '', d.count != null ? d.count + ' created' : '',
          d.method ? '(' + d.method + ')' : '', d.reason ? '(' + d.reason.toLowerCase() + ')' : '', d.by ? 'by ' + d.by : ''].filter(Boolean).join(' ');
        return '<tr><td>' + esc(GH.dateTime(e.performed_at)) + '</td><td>' + esc(words[e.event_type] || e.event_type) + '</td><td>' + esc(detail) + '</td></tr>';
      }).join('') || '<tr><td colspan="3" class="table-empty">Nothing yet.</td></tr>';
    }).catch(function (e) { $('#auditRows').innerHTML = '<tr><td colspan="3" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }

  /* ── the network at a glance ────────────────────────────────────────── */
  function countTo(el, value) {
    if (!el) return;
    var to = Number(value) || 0, from = Number(el.dataset.v || 0);
    el.dataset.v = to;
    if (from === to && el.textContent !== '—') return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !window.requestAnimationFrame) { el.textContent = to.toLocaleString('en-IN'); return; }
    var t0 = null, dur = 700;
    (function step(t) {
      if (t0 === null) t0 = t;
      var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = Math.round(from + (to - from) * e).toLocaleString('en-IN');
      if (k < 1) window.requestAnimationFrame(step);
    })(performance.now());
  }
  function kpi(name, value) { countTo($('[data-kpi="' + name + '"]'), value); }
  function paintLiveKpis(cases) {
    var enRoute = cases.filter(function (c) { return c.status === 'ACCEPTED'; }).length;
    var waiting = cases.filter(function (c) { return c.status === 'PENDING'; }).length;
    kpi('enroute', enRoute); kpi('waiting', waiting);
    var hot = $('.kpi-hot'); if (hot) hot.classList.toggle('is-live', enRoute > 0);
  }
  function loadKpis() {
    GH.api('/admin/live').then(function (b) { paintLiveKpis(b.cases || []); }).catch(function () {});
    GH.api('/admin/ambulances').then(function (b) { kpi('ambulances', (b.ambulances || []).filter(function (a) { return a.state === 'ACTIVE'; }).length); }).catch(function () {});
  }

  /* ── ambulances ──────────────────────────────────────────────────────────
     One login per vehicle: register it, hand its one-time code to the crew,
     and see the phone the app is installed on and the crew on shift. */
  var ambEditing = null, ambData = [];
  var AMB_STATE = {
    WAITING: ['Waiting for sign-in', 'status-pending'], CODE_EXPIRED: ['Sign-in code expired', 'status-change'],
    SIGNED_OUT: ['Signed out — needs a new code', 'status-change'], DISABLED: ['Switched off', 'status-disabled'], ACTIVE: ['Signed in', 'status-active'],
  };
  function ambStatus(a) {
    var st = AMB_STATE[a.state] || AMB_STATE.ACTIVE;
    var sub = '';
    if (a.state === 'ACTIVE') sub = a.last_seen_at ? 'Last seen ' + esc(GH.ago(a.last_seen_at)) : '';
    else if (a.state === 'WAITING' && a.code_expires_at) sub = 'Code valid until ' + esc(GH.dateTime(a.code_expires_at));
    return '<span class="status ' + st[1] + '">' + esc(st[0]) + '</span>' + (sub ? '<div class="sub">' + sub + '</div>' : '');
  }
  function ambDevice(a) {
    var d = a.device;
    if (!d || a.state === 'WAITING' || a.state === 'SIGNED_OUT' || a.state === 'CODE_EXPIRED') return '<span class="sub">No phone signed in</span>';
    var name = [d.manufacturer, d.model].filter(Boolean).join(' ') || (d.platform === 'web' ? 'Web browser' : 'Phone');
    var bits = [];
    if (d.battery_pct != null) bits.push('<span class="amb-chip' + (d.battery_pct < 20 && !d.charging ? ' is-low' : '') + '">🔋 ' + Math.round(d.battery_pct) + '%' + (d.charging ? ' ⚡' : '') + '</span>');
    bits.push(a.online ? '<span class="amb-chip is-on"><i></i>Connected</span>' : '<span class="amb-chip"><i></i>Offline</span>');
    return '<b class="amb-phone">' + esc(name) + '</b><div class="amb-chips">' + bits.join('') + '</div>';
  }
  function ambCrew(a) {
    if (!a.crew || !a.crew.length) return '<span class="sub">Not entered yet — the crew adds it in the app</span>';
    return '<ul class="amb-crew">' + a.crew.map(function (m) {
      return '<li><b>' + esc(m.name) + '</b> <span class="amb-role">' + esc(m.role) + '</span>' + (m.phone ? '<div class="sub"><a href="tel:' + esc(m.phone.replace(/[^+0-9]/g, '')) + '">' + esc(m.phone) + '</a></div>' : '') + '</li>';
    }).join('') + '</ul>' + (a.crew_updated_at ? '<div class="sub">Updated ' + esc(GH.ago(a.crew_updated_at)) + '</div>' : '');
  }
  function ambNow(a) {
    var c = a.current_case;
    if (!c) return '<span class="sub">No open case</span>';
    return '<span class="mono">' + esc(c.case_code) + '</span> <span class="status ' + (c.status === 'ACCEPTED' ? 'status-active' : 'status-pending') + '">' + (c.status === 'ACCEPTED' ? 'En route' : 'Waiting') + '</span>' +
      '<div class="sub">' + esc(c.chief_complaint || '') + '</div>' +
      (c.hospital ? '<div class="sub">→ ' + esc(c.hospital) + (c.remaining_distance_km != null ? ' · ' + esc(GH.km(c.remaining_distance_km)) : '') + '</div>' : '');
  }
  function loadAmbulances() {
    GH.api('/admin/ambulances').then(function (b) {
      ambData = b.ambulances || [];
      kpi('ambulances', ambData.filter(function (a) { return a.state === 'ACTIVE'; }).length);
      $('#ambRows').innerHTML = ambData.map(function (a) {
        var off = a.state === 'DISABLED';
        return '<tr' + (off ? ' class="is-off"' : '') + '><td><b class="mono amb-reg">' + esc(a.registration) + '</b>' +
          '<div class="amb-unit">' + esc(a.unit_name || '') + (a.vehicle_type ? ' <span class="amb-type">' + esc(a.vehicle_type) + '</span>' : '') + '</div></td>' +
          '<td>' + ambStatus(a) + '</td><td>' + ambDevice(a) + '</td><td>' + ambCrew(a) + '</td><td>' + ambNow(a) + '</td>' +
          '<td class="actions"><button type="button" class="c-btn acc-opts" data-amb-opts="' + a.ambulance_id + '" aria-haspopup="dialog">Options</button></td></tr>';
      }).join('') || '<tr><td colspan="6" class="table-empty">No ambulances yet. Use “＋ Register ambulance”.</td></tr>';
    }).catch(function (e) { $('#ambRows').innerHTML = '<tr><td colspan="6" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  function ambShowCode(b, again) {
    $('#ambSecret').hidden = false;
    $('#ambSecretTitle').textContent = 'Sign-in code for ' + b.ambulance.registration;
    $('#ambSecretCode').textContent = b.sign_in_code;
    $('#ambSecretHint').textContent = 'Give this code to the crew of ' + b.ambulance.registration + '. On the phone that rides in the ambulance, open the GoldenHour app and enter it once. ' +
      'It works once and expires ' + GH.dateTime(b.expires_at) + '. It is shown only now.' + (again ? ' The phone signed in before has been signed out.' : '');
    $('#ambSecret').scrollIntoView && $('#ambSecret').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function ambFormReset() {
    ambEditing = null;
    ['ambReg', 'ambUnit', 'ambOperator', 'ambBase', 'ambPhone'].forEach(function (id) { $('#' + id).value = ''; });
    $('#ambType').value = '';
    $('#ambFormTitle').textContent = 'Register an ambulance';
    $('#ambSubmit').textContent = 'Register and get a sign-in code';
    $('#ambCancelEdit').hidden = true; $('#ambError').hidden = true;
  }
  function ambSubmit(e) {
    e.preventDefault();
    var body = { registration: $('#ambReg').value, unit_name: $('#ambUnit').value, operator: $('#ambOperator').value,
      vehicle_type: $('#ambType').value, base_location: $('#ambBase').value, phone: $('#ambPhone').value };
    var btn = $('#ambSubmit'); btn.disabled = true; $('#ambError').hidden = true;
    var req = ambEditing ? GH.api('/admin/ambulances/' + ambEditing, { method: 'PUT', body: body }) : GH.api('/admin/ambulances', { method: 'POST', body: body });
    req.then(function (b) {
      $('#ambBack').hidden = true;
      if (b.sign_in_code) ambShowCode(b, false); else GH.toast('Saved');
      ambFormReset(); loadAmbulances();
    }).catch(function (err) { $('#ambError').textContent = err.message; $('#ambError').hidden = false; })
      .then(function () { btn.disabled = false; });
  }
  function ambOptions(id) {
    var a = ambData.filter(function (x) { return String(x.ambulance_id) === String(id); })[0];
    if (!a) return;
    var off = a.state === 'DISABLED', d = a.device || {};
    var opt = function (act, label, hint, cls) {
      return '<button type="button" class="opt' + (cls ? ' ' + cls : '') + '" data-amb="' + act + '" data-id="' + a.ambulance_id + '"><b>' + esc(label) + '</b><span>' + esc(hint) + '</span></button>';
    };
    var facts = [['Operator', a.operator], ['Base', a.base_location], ['Vehicle phone', a.phone],
      ['App', d.app_version ? 'GoldenHour ' + d.app_version + (d.os ? ' · ' + d.os + (d.os_version ? ' ' + d.os_version : '') : '') : null],
      ['Signed in', a.paired_at ? GH.dateTime(a.paired_at) : null]].filter(function (f) { return f[1]; });
    GH.openSheet('Options',
      '<div class="opt-head"><span class="acc-logo is-mono">🚑</span><div><b class="mono">' + esc(a.registration) + '</b><div class="sub">' + esc([a.unit_name, a.vehicle_type].filter(Boolean).join(' · ')) + '</div></div></div>' +
      (facts.length ? '<dl class="amb-facts">' + facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('') + '</dl>' : '') +
      '<div class="opt-group"><h3>Phone</h3>' + opt('code', a.state === 'ACTIVE' ? 'Sign in a new phone' : 'New sign-in code', a.state === 'ACTIVE' ? 'The phone signed in now is signed out.' : 'The crew enters it once in the app.') + '</div>' +
      '<div class="opt-group"><h3>Details</h3>' + opt('edit', 'Edit details', 'Registration, unit, operator, type, base, phone.') + '</div>' +
      '<div class="opt-group"><h3>Access</h3>' + (off ? opt('enable', 'Switch on', 'It can sign in and send cases again.') : opt('disable', 'Switch off', 'Its phone is signed out; it cannot send cases.', 'danger')) + '</div>');
  }

  function ambAction(id, act, btn) {
    var a = ambData.filter(function (x) { return String(x.ambulance_id) === String(id); })[0];
    if (!a) return;
    if (act === 'edit') {
      ambEditing = a.ambulance_id;
      $('#ambReg').value = a.registration; $('#ambUnit').value = a.unit_name || ''; $('#ambOperator').value = a.operator || '';
      $('#ambType').value = a.vehicle_type || ''; $('#ambBase').value = a.base_location || ''; $('#ambPhone').value = a.phone || '';
      $('#ambFormTitle').textContent = 'Edit ' + a.registration; $('#ambSubmit').textContent = 'Save changes'; $('#ambCancelEdit').hidden = false;
      GH.closeSheet(); $('#ambBack').hidden = false;
      setTimeout(function () { $('#ambReg').focus(); }, 30); return;
    }
    if (act === 'code' && a.state === 'ACTIVE' && !window.confirm('Issue a new sign-in code for ' + a.registration + '?\n\nThe phone signed in now will be signed out.')) return;
    if (act === 'disable' && !window.confirm('Switch off ' + a.registration + '?\n\nIts phone is signed out and it cannot send cases until switched on again.')) return;
    btn.disabled = true;
    GH.api('/admin/ambulances/' + id + '/' + act, { method: 'POST', body: {} }).then(function (b) {
      GH.closeSheet();
      if (act === 'code') ambShowCode(b, a.state === 'ACTIVE'); else GH.toast(act === 'disable' ? a.registration + ' switched off' : a.registration + ' switched on');
      loadAmbulances();
    }).catch(function (err) { GH.toast(err.message); btn.disabled = false; });
  }

  function loadCoverage() {
    GH.api('/admin/directory/summary').then(function (b) {
      var s = b.summary || {}, n = function (x) { return Number(x || 0).toLocaleString('en-IN'); };
      kpi('hospitals', s.active); kpi('logins', s.hospitals_with_login);
      $('#coverage').innerHTML =
        '<div class="kv"><span>Hospitals on GoldenHour</span><b>' + n(s.records) + '</b></div>' +
        '<div class="kv"><span>…switched on</span><b>' + n(s.active) + '</b></div>' +
        '<div class="kv"><span>With an active login</span><b>' + n(s.hospitals_with_login) + '</b></div>' +
        '<div class="kv"><span>Waiting for activation</span><b>' + n(s.logins_pending) + '</b></div>' +
        '<div class="kv"><span>Location as listed</span><b>' + n(s.location_listed) + '</b></div>' +
        '<div class="kv"><span>Location approximate (pincode / district)</span><b>' + n((s.location_pincode || 0) + (s.location_district || 0)) + '</b></div>' +
        '<div class="kv"><span>States and UTs</span><b>' + n(s.states) + '</b></div>' +
        '<div class="kv"><span>National list to add from</span><b>' + n(s.catalogue_records) + '</b></div>';
    }).catch(function () {});
  }

  function options(list) {
    return '<option value="">All states</option>' + list.map(function (s) { return '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>'; }).join('');
  }
  function loadStates() {
    if (statesLoaded) return;
    statesLoaded = true;
    GH.api('/admin/directory/states').then(function (b) {
      var keepA = $('#accState').value, keepD = $('#dirState').value;
      $('#accState').innerHTML = options(b.states || []); $('#dirState').innerHTML = options(b.states || []);
      $('#accState').value = keepA; $('#dirState').value = keepD;
    }).catch(function () { statesLoaded = false; });
    GH.api('/admin/catalogue/states').then(function (b) { if ($('#catState').options.length < 2) $('#catState').innerHTML = options(b.states || []); }).catch(function () {});
  }

  function showTab(tab) {
    $$('.adminnav button').forEach(function (b) { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    $$('[data-pane]').forEach(function (p) { p.hidden = p.dataset.pane !== tab; });
    /* Coverage is about hospitals: only beside the hospital tabs, so the others get the full width. */
    var wrap = $('.admin-wrap'); if (wrap) wrap.dataset.tab = tab;
    if (tab === 'accounts') loadAccounts();
    if (tab === 'directory') { loadDirectory(); loadCatalogue(); }
    if (tab === 'live') loadLive();
    if (tab === 'ambulances') loadAmbulances();
    if (tab === 'audit') loadAudit();
    if (tab === 'metrics') loadMetrics();
    if (tab === 'network') loadNetwork();
    if (tab === 'benchmarks') loadBenchmarks();
    if (tab === 'live') loadArrivals();
    if (tab === 'accounts' && !caps.labels) loadCaps();
    if (window.GHOps) window.GHOps.show(tab);
  }

  /* ── pilot metrics ───────────────────────────────────────────────────── */
  function isoDay(d) { return d.toISOString().slice(0, 10); }
  function metQuery() {
    if (!$('#metTo').value) { var t = new Date(); $('#metTo').value = isoDay(t); $('#metFrom').value = isoDay(new Date(t.getTime() - 29 * 86400000)); }
    var q = 'from=' + encodeURIComponent($('#metFrom').value) + '&to=' + encodeURIComponent($('#metTo').value);
    if ($('#metHospital').value) q += '&hospital_id=' + encodeURIComponent($('#metHospital').value);
    return q;
  }
  function mins(v) { return v == null ? '—' : (Math.abs(v) < 1 ? Math.round(v * 60) + ' s' : v + ' min'); }
  function secs(v) { return v == null ? '—' : v < 90 ? v + ' s' : (Math.round(v / 6) / 10) + ' min'; }
  function tile(value, label, sub) { return '<div class="met-tile"><b>' + esc(String(value)) + '</b><span>' + esc(label) + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>'; }
  function loadMetrics() {
    var q = metQuery();
    $('#metRows').innerHTML = '<tr><td colspan="9" class="table-empty">Loading…</td></tr>';
    GH.api('/admin/metrics?' + q).then(function (b) {
      var s = b.summary || {};
      var hospitals = {};
      (b.cases || []).forEach(function (c) { if (c.accepted_hospital_id) hospitals[c.accepted_hospital_id] = c.accepted_hospital; });
      var sel = $('#metHospital'), cur = sel.value;
      Object.keys(hospitals).forEach(function (id) { if (!sel.querySelector('option[value="' + id + '"]')) sel.insertAdjacentHTML('beforeend', '<option value="' + esc(id) + '">' + esc(hospitals[id] || ('#' + id)) + '</option>'); });
      sel.value = cur;
      $('#metRange').textContent = GH.dateTime(b.from) + ' – ' + GH.dateTime(new Date(new Date(b.to).getTime() - 1).toISOString());
      $('#metSummary').innerHTML =
        tile(s.cases || 0, 'Cases sent', (s.by_priority && ['RED', 'AMBER', 'GREEN'].map(function (p) { return (s.by_priority[p] || 0) + ' ' + p.toLowerCase(); }).join(' · ')) || '') +
        tile(s.accept_rate_pct == null ? '—' : s.accept_rate_pct + '%', 'Accepted by a hospital', s.accepted + ' accepted · ' + (s.expired || 0) + ' expired · ' + (s.cancelled || 0) + ' cancelled') +
        tile(secs(s.seconds_to_accept && s.seconds_to_accept.median), 'Median time to accept', '9 in 10 within ' + secs(s.seconds_to_accept && s.seconds_to_accept.p90)) +
        tile(mins(s.minutes_accept_to_arrival && s.minutes_accept_to_arrival.median), 'Median warning before arrival', (s.arrived || 0) + ' arrivals recorded') +
        tile(s.eta_error_minutes && s.eta_error_minutes.mean_abs != null ? '± ' + s.eta_error_minutes.mean_abs + ' min' : '—', 'Road-route ETA accuracy',
          s.eta_error_minutes && s.eta_error_minutes.samples ? 'average miss, ' + s.eta_error_minutes.samples + ' cases' : 'needs arrivals with a route') +
        tile(s.gps ? s.gps.cases_with_fixes + ' / ' + s.gps.of_accepted : '—', 'Accepted cases with live GPS', s.gps && s.gps.median_approx_pct != null ? 'median ' + s.gps.median_approx_pct + '% approximate fixes' : '') +
        tile(s.outcomes && s.outcomes.recorded_pct != null ? s.outcomes.recorded_pct + '%' : '—', 'Arrivals with an ER outcome',
          s.outcomes ? s.outcomes.recorded + ' of ' + s.outcomes.arrived + ' · ' + s.outcomes.handover_signed + ' signed handovers' +
            (s.outcomes.screen_confirmed_pct != null ? ' · screen confirmed ' + s.outcomes.screen_confirmed_pct + '%' : '') : '');
      var rows = (b.cases || []).slice().reverse().map(function (c) {
        var outcome = { ARRIVED: ['Arrived', 'status-active'], ACCEPTED: ['En route', 'status-change'], PENDING: ['Waiting', 'status-pending'],
          EXPIRED: ['Expired', 'status-locked'], CANCELLED: ['Cancelled', 'status-disabled'] }[c.status] || [c.status, 'status-disabled'];
        return '<tr><td><div class="mono">' + esc(c.case_code) + '</div><div class="sub">' + esc(GH.dateTime(c.created_at)) + '</div></td>' +
          '<td><span class="prio prio-' + esc(String(c.priority || '').toLowerCase()) + '">' + esc(c.priority || '—') + '</span><div class="sub">' + esc(c.case_category || '') + '</div></td>' +
          '<td><span class="status ' + outcome[1] + '">' + esc(outcome[0]) + '</span>' + (c.declines ? '<div class="sub">' + c.declines + ' declined</div>' : '') +
            (c.outcome ? '<div class="sub">ER: ' + esc(ER_OUTCOMES[c.outcome] || c.outcome) + '</div>' : '') +
            (c.handover_signed ? '<button type="button" class="link-btn" data-pdf="' + esc(c.case_code) + '">Handover PDF</button>' : '') + '</td>' +
          '<td>' + esc(c.ambulance || '—') + '</td><td>' + esc(c.accepted_hospital || '—') + '</td>' +
          '<td>' + secs(c.seconds_to_accept) + '</td><td>' + mins(c.minutes_accept_to_arrival) + '</td>' +
          '<td>' + (c.eta_error_minutes == null ? '—' : (c.eta_error_minutes > 0 ? '+' : '') + c.eta_error_minutes + ' min') + '</td>' +
          '<td>' + (c.gps_fixes ? c.gps_fixes + (c.gps_fixes === 1 ? ' fix' : ' fixes') + (c.gps_approx_pct ? ' · ' + c.gps_approx_pct + '% approx.' : '') : '—') + '</td></tr>';
      }).join('');
      $('#metRows').innerHTML = rows || '<tr><td colspan="9" class="table-empty">No cases in this period.</td></tr>';
    }).catch(function (e) { $('#metRows').innerHTML = '<tr><td colspan="9" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  function downloadMetrics() {
    var btn = $('#metCsv'), s = GH.session();
    if (!s) return;
    btn.disabled = true;
    /* The export needs this session's token, so fetch it rather than link to it. */
    fetch(location.origin + '/api/v1/admin/metrics.csv?' + metQuery(), { headers: { Authorization: 'Bearer ' + s.token }, cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status === 401 ? 'Sign in again to download.' : 'Download failed (' + r.status + ')');
        var name = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'goldenhour-pilot-metrics.csv';
        return r.blob().then(function (blob) {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = name;
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        });
      })
      .catch(function (e) { GH.toast(e.message); })
      .then(function () { btn.disabled = false; });
  }

  function bindOnce() {
    if (bound) return; bound = true;
    $$('.adminnav button').forEach(function (b) { b.addEventListener('click', function () { showTab(b.dataset.tab); }); });
    var accTimer = null;
    $('#accSearch').addEventListener('input', function () { clearTimeout(accTimer); accTimer = setTimeout(loadAccounts, 250); });
    $('#accState').addEventListener('change', loadAccounts);
    $('[data-pane="accounts"]').addEventListener('click', function (e) { var b = e.target.closest('[data-opts]'); if (b) openOptions(b.dataset.opts); });
    /* Options box (and the Administrators list under Security) act from the sheet. */
    $('#sheetBody').addEventListener('click', function (e) { var b = e.target.closest('[data-do][data-acc]'); if (b) accountAction(b.dataset.acc, b.dataset.do, b); });
    /* Add a hospital login: a dialog, not a column. */
    var openCreate = function () {
      $('#createBack').hidden = false; $('#createResult').hidden = true; $('#createError').hidden = true;
      setTimeout(function () { $('#createHospital').focus(); }, 30);
    };
    var closeCreate = function () { $('#createBack').hidden = true; $('#addLoginBtn').focus(); };
    $('#addLoginBtn').addEventListener('click', openCreate);
    $('#createClose').addEventListener('click', closeCreate);
    $('#createBack').addEventListener('click', function (e) { if (e.target.id === 'createBack') closeCreate(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#createBack').hidden) closeCreate(); });
    $('#bulkBtn').addEventListener('click', bulkCreate);
    $$('input[name="createMode"]').forEach(function (r) { r.addEventListener('change', syncMode); });
    $('#createHospital').addEventListener('input', searchPicker);
    $('#createHospital').addEventListener('keydown', function (e) { if (e.key === 'ArrowDown') { var f = $('#createPicker button'); if (f) { e.preventDefault(); f.focus(); } } });
    $('#createPicker').addEventListener('click', function (e) { var b = e.target.closest('[data-hid]'); if (b) pick(b.dataset.hid); });
    $('#createPicker').addEventListener('keydown', function (e) {
      var items = $$('#createPicker button[data-hid]'), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' && i < items.length - 1) { e.preventDefault(); items[i + 1].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? items[i - 1] : $('#createHospital')).focus(); }
      if (e.key === 'Escape') { $('#createPicker').hidden = true; $('#createHospital').focus(); }
    });
    $('#createForm').addEventListener('submit', create);
    $('#copySecret').addEventListener('click', function () {
      var t = $('#createSecret').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { GH.toast('Copied'); }, function () { GH.toast('Copy failed — select it by hand'); });
    });
    $('#dirSearch').addEventListener('input', loadDirectory);
    $('#dirState').addEventListener('change', loadDirectory);
    $('#dirRows').addEventListener('click', function (e) {
      var on = e.target.closest('[data-on]'), off = e.target.closest('[data-off]');
      if (on) return switchHospital(on.dataset.on, true, on);
      if (off) return switchHospital(off.dataset.off, false, off);
      var b = e.target.closest('[data-mk]'); if (!b) return;
      var h = ($('#dirRows')._data || []).filter(function (x) { return x.hospital_id === Number(b.dataset.mk); })[0];
      if (!h) return;
      $('#createPicker')._data = [h]; pick(h.hospital_id);
    });
    $('#catSearch').addEventListener('input', loadCatalogue);
    $('#catState').addEventListener('change', loadCatalogue);
    $('#catRows').addEventListener('click', function (e) { var b = e.target.closest('[data-add]'); if (b) addHospital(b.dataset.add, b); });
    $('#liveRefresh').addEventListener('click', loadLive);
    $('#ambRefresh').addEventListener('click', loadAmbulances);
    $('#ambForm').addEventListener('submit', ambSubmit);
    $('#ambCancelEdit').addEventListener('click', function () { ambFormReset(); $('#ambBack').hidden = true; });
    $('#ambRows').addEventListener('click', function (e) { var b = e.target.closest('[data-amb-opts]'); if (b) ambOptions(b.dataset.ambOpts); });
    /* the Options box acts from the sheet */
    $('#sheetBody').addEventListener('click', function (e) { var b = e.target.closest('[data-amb][data-id]'); if (b) ambAction(b.dataset.id, b.dataset.amb, b); });
    /* Register / edit: a dialog */
    $('#ambAddBtn').addEventListener('click', function () { ambFormReset(); $('#ambBack').hidden = false; setTimeout(function () { $('#ambReg').focus(); }, 30); });
    var closeAmb = function () { $('#ambBack').hidden = true; ambFormReset(); };
    $('#ambClose').addEventListener('click', closeAmb);
    $('#ambBack').addEventListener('click', function (e) { if (e.target.id === 'ambBack') closeAmb(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#ambBack').hidden) closeAmb(); });
    $('#ambCopy').addEventListener('click', function () {
      var t = $('#ambSecretCode').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { GH.toast('Copied'); }, function () { GH.toast('Copy failed — select it by hand'); });
    });
    $('#auditRefresh').addEventListener('click', loadAudit);
    $('#metRefresh').addEventListener('click', loadMetrics);
    $('#netRefresh').addEventListener('click', loadNetwork);
    $('#benRefresh').addEventListener('click', loadBenchmarks);
    $('#reportBtn').addEventListener('click', function () { window.open('report.html?' + benQuery(), '_blank', 'noopener'); });
    tickAdminClock(); setInterval(tickAdminClock, 1000);
    setInterval(function () { if (!$('[data-pane="live"]').hidden) loadArrivals(); }, 60000);
    loadCaps();
    $('#metCsv').addEventListener('click', downloadMetrics);
    ['metFrom', 'metTo', 'metHospital'].forEach(function (id) { $('#' + id).addEventListener('change', loadMetrics); });
    $('#adminSignOut').addEventListener('click', function () { window.GHSignOut(); });
    $('#adminSecurity').addEventListener('click', function () { if (window.GHSecurity) window.GHSecurity.open(adminsBlock); else openSecurity(); });
    $('#sheetBody').addEventListener('click', function (e) {
      var t = e.target.closest('[data-sec]');
      if (!t) return;
      if (t.dataset.sec === 'setup') { GH.closeSheet(); stop(); window.GHShowMfaSetup(t._account || { username: $('#adminName').textContent }, false); }
      if (t.dataset.sec === 'recovery') newRecoveryCodes(t);
    });
    $('#sheetBody').addEventListener('click', function (e) {
      if (!e.target) return;
      if (e.target.id === 'reloginSave') saveRelogin(e.target);
      if (e.target.id === 'logoSave') logoSave(e.target);
      if (e.target.id === 'logoRemove') logoRemove(e.target);
    });
    $('#sheetBody').addEventListener('change', function (e) { if (e.target && e.target.id === 'logoFile') logoChosen(e.target); });
    document.addEventListener('click', function (e) { if (!e.target.closest('.picker')) $('#createPicker').hidden = true; });
  }

  /* ── this login's security: authenticator app, recovery codes ───────────── */
  function openSecurity() {
    GH.api('/auth/mfa').then(function (b) {
      var m = b.mfa || {};
      var html = m.enabled
        ? '<p><span class="status status-active">Authenticator app on</span> since ' + esc(GH.dateTime(m.enabled_at)) + '.</p>' +
          '<p>' + m.recovery_left + ' of 10 recovery codes left. Making new ones replaces all the old ones.</p>' +
          '<div class="sec-row"><label class="c-field" style="margin:0"><input id="secCode" class="mfa-code" inputmode="numeric" maxlength="7" placeholder="Code from app" aria-label="Current code from your authenticator app" style="max-width:190px"></label>' +
          '<button type="button" class="c-btn" data-sec="recovery">Make new recovery codes</button></div><div id="secOut"></div>'
        : '<p><span class="status status-change">Authenticator app off</span></p><p>Without it, your password alone opens the console that controls every hospital and ambulance login.' +
          (m.policy === 'required' ? ' It is required on this server.' : ' Turn it on now — it takes a minute.') + '</p>' +
          '<button type="button" class="c-btn c-btn-primary" data-sec="setup">Set up authenticator app</button>';
      GH.openSheet('Security', html + '<p class="sub" style="margin-top:14px">Another administrator can reset your authenticator if you lose both your phone and your recovery codes.</p>');
    }).catch(function (e) { GH.toast(e.message); });
  }
  function newRecoveryCodes(btn) {
    var code = ($('#secCode') || {}).value || '';
    btn.disabled = true;
    GH.api('/auth/mfa/recovery', { method: 'POST', body: { code: code.trim() } }).then(function (b) {
      var codes = b.recovery_codes || [];
      $('#secOut').innerHTML = '<p style="margin-top:12px">New recovery codes. They are shown only now; the old ones no longer work.</p><ol class="mfa-recovery">' +
        codes.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol>';
    }).catch(function (e) { GH.toast(e.message); }).then(function () { btn.disabled = false; });
  }

  /* GoldenHour administrators, for the Security panel. */
  function adminsBlock() {
    return GH.api('/admin/accounts').then(function (b) {
      var admins = (b.accounts || []).filter(function (a) { return a.role === 'SUPER_ADMIN'; });
      admins.forEach(function (a) { accById[a.account_id] = a; });
      return '<section class="sec-block"><h3>GoldenHour administrators</h3><ul class="sec-sessions">' + admins.map(function (a) {
        var self = me && a.account_id === me.account_id;
        return '<li class="sec-session' + (self ? ' is-current' : '') + '"><div><b>' + esc(a.username) + '</b>' + (self ? ' <span class="status status-active">You</span>' : '') +
          '<small>Console access only · authenticator ' + (a.mfa_enabled ? 'on' : 'off') + ' · last sign-in ' + esc(GH.dateTime(a.last_login_at)) + '</small></div>' +
          (!self && a.mfa_enabled ? '<button type="button" class="c-btn-link danger" data-acc="' + a.account_id + '" data-do="mfa">Reset authenticator</button>' : '') + '</li>';
      }).join('') + '</ul></section>';
    });
  }

  function start(account, security) {
    stop();
    me = account;
    bindOnce();
    syncMode();
    $('#adminName').textContent = account.username;
    if ($('#adminInitials')) $('#adminInitials').textContent = GH.initials(account.username || 'A');
    if ($('#adminMeta')) $('#adminMeta').textContent = 'Administrator\nAuthenticator ' + (account.mfa_enabled ? 'on' : 'off');
    loadStates(); loadCoverage(); loadKpis(); showTab('accounts');
    timers.push(setInterval(function () { loadKpis(); loadCoverage(); if (!$('[data-pane="ambulances"]').hidden) loadAmbulances(); }, 15000));
    timers.push(setInterval(function () { if (!$('[data-pane="live"]').hidden) loadLive(); }, 10000));
    /* Idle sign-out: the console controls every login, so it does not stay
       open on an unattended screen. */
    var idleMin = security && security.idle_minutes ? security.idle_minutes : Number((GH.cfg || {}).ADMIN_IDLE_MINUTES) || 30;
    var idleMs = Math.max(1, idleMin) * 60000;
    lastActivity = Date.now();
    timers.push(setInterval(function () {
      if (me && Date.now() - lastActivity > idleMs) {
        GH.expire('You were signed out after ' + Math.round(idleMs / 60000) + ' minutes without activity. Sign in again.');
      }
    }, 15000));
  }
  function stop() {
    timers.forEach(clearInterval); timers = []; me = null;
    if (live.map) { try { live.map.remove(); } catch (_) {} live.map = null; live.layer = null; live.fitted = false; }
  }

  window.GHAdmin = { start: start, stop: stop };
})();
