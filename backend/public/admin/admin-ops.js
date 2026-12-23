/* ============================================================================
   Admin console — v10 operations: mass-casualty incidents, fleet status,
   surge forecast and the accountability report. Loaded after admin.js,
   which calls GHOps.show(tab) whenever a tab opens.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var timers = {};
  function every(name, fn, ms) { clearInterval(timers[name]); timers[name] = setInterval(function () { if (!document.hidden) fn(); }, ms); }
  function stopAll() { watch++; Object.keys(timers).forEach(function (k) { clearInterval(timers[k]); }); timers = {}; }
  function tile(value, label, sub, tone) { return '<div class="met-tile' + (tone ? ' tone-' + tone : '') + '"><b>' + esc(String(value)) + '</b><span>' + esc(label) + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>'; }
  function ago(iso) { return iso ? GH.secondsAgo(iso) : '—'; }
  function secs(v) { return v == null ? '—' : v < 90 ? v + ' s' : (Math.round(v / 6) / 10) + ' min'; }
  function isoDay(d) { return d.toISOString().slice(0, 10); }
  var PRIO = { RED: 'prio-red', AMBER: 'prio-amber', GREEN: 'prio-green' };
  function prio(p, label) { return '<span class="prio ' + (PRIO[p] || '') + '">' + esc(label || p || '—') + '</span>'; }
  var TRIAGE = { IMMEDIATE: 'Immediate', DELAYED: 'Delayed', MINOR: 'Minor' };

  /* ── incidents ─────────────────────────────────────────────────────── */
  var inc = { kinds: null, open: null, pick: null, pickMap: null, marker: null, circle: null };
  function loadIncidentRows() { return loadIncidents(true); }
  function loadIncidents(rowsOnly) {
    return GH.api('/admin/incidents').then(function (b) {
      inc.kinds = b.kinds;
      if (!$('#incKind').options.length) $('#incKind').innerHTML = Object.keys(b.kinds).map(function (k) { return '<option value="' + esc(k) + '">' + esc(b.kinds[k]) + '</option>'; }).join('');
      $('#incRows').innerHTML = (b.incidents || []).map(function (i) {
        return '<tr' + (i.incident_id === inc.open ? ' class="is-selected"' : '') + '><td><b>' + esc(i.name) + '</b><div class="sub mono">' + esc(i.incident_id) + ' · ' + esc(i.kind_label) + ' · ' + esc(i.radius_km) + ' km</div></td>' +
          '<td>' + (i.status === 'OPEN' ? '<span class="status status-locked">Open</span>' : '<span class="status status-disabled">Closed</span>') + '</td>' +
          '<td>' + esc(GH.dateTime(i.declared_at)) + '<div class="sub">by ' + esc(i.declared_by || 'admin') + '</div></td>' +
          '<td>' + i.patients + (i.expected_patients ? ' <span class="sub">of ~' + i.expected_patients + ' expected</span>' : '') + '</td>' +
          '<td><button type="button" class="c-btn c-btn-quiet" data-inc="' + esc(i.incident_id) + '">Board</button></td></tr>';
      }).join('') || '<tr><td colspan="5" class="table-empty">No incident declared. Declare one when many patients come from one place at once.</td></tr>';
      if (rowsOnly === true) return;
      if (!inc.open) { var first = (b.incidents || []).find(function (i) { return i.status === 'OPEN'; }); if (first) openBoard(first.incident_id); }
      else loadBoard();
    }).catch(function (e) { $('#incRows').innerHTML = '<tr><td colspan="5" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  function openBoard(id) { inc.open = id; $('#incBoard').hidden = false; loadBoard(); every('board', loadBoard, 15000); follow(); }
  /* Live: ask the server to answer the moment anything changes, then repaint.
     The timer above stays as the safety net. */
  var watch = 0;
  function follow() {
    var me = ++watch, seen = null;
    (function next() {
      if (me !== watch || !inc.open) return;
      if (document.hidden) return void setTimeout(next, 2000);
      GH.api('/admin/incidents/changes' + (seen == null ? '' : '?since=' + seen), { timeoutMs: 32000 }).then(function (r) {
        if (me !== watch) return;
        seen = r.version; if (r.changed) { loadBoard(); loadIncidentRows(); }
        setTimeout(next, 300);
      }, function () { setTimeout(next, 5000); });
    })();
  }
  function loadBoard() {
    if (!inc.open) return;
    GH.api('/admin/incidents/' + encodeURIComponent(inc.open) + '/board').then(function (b) {
      var i = b.incident, t = b.totals;
      $('#incBoardTitle').textContent = i.name;
      $('#incBoardSub').textContent = i.incident_id + ' · ' + i.kind_label + ' · declared ' + GH.dateTime(i.declared_at) + (i.status === 'CLOSED' ? ' · closed ' + GH.dateTime(i.closed_at) : '') + (i.notes ? ' · ' + i.notes : '');
      $('#incCloseBtn').hidden = i.status !== 'OPEN';
      $('#incTiles').innerHTML =
        tile(t.patients + (t.expected ? ' / ' + t.expected : ''), 'Patients so far', t.expected ? 'of about ' + t.expected + ' expected' : 'tagged by crews') +
        tile(t.by_triage.RED, 'Immediate (RED)', t.by_triage.AMBER + ' delayed · ' + t.by_triage.GREEN + ' minor', t.by_triage.RED ? 'red' : '') +
        tile(t.status.waiting, 'Waiting for a hospital', t.status.no_hospital ? t.status.no_hospital + ' had no hospital' : '', t.status.waiting ? 'amber' : '') +
        tile(t.status.en_route, 'On the way', t.status.arrived + ' arrived');
      var sg = b.suggestion;
      $('#incSuggest').innerHTML = i.status !== 'OPEN' ? '<b>Closed.</b> The board is kept for the report.'
        : sg ? '<span class="inc-sug-k">Next immediate patient →</span> <b>' + esc(sg.name) + '</b> <span class="sub">' + esc(sg.distance_km) + ' km · ' + esc(sg.why) + '</span>'
        : '<b>No hospital within 30 km has room.</b> Every one is on diversion or full by its last report — ask the nearest to open surge capacity.';
      $('#incHospRows').innerHTML = (b.hospitals || []).map(function (h) {
        var room = (h.free_resus == null ? '<span class="sub">not reported</span>' : h.free_resus) + (h.diversion ? ' <span class="status status-locked">diversion</span>' : '');
        return '<tr><td><b>' + esc(h.name) + '</b></td><td>' + esc(h.distance_km) + ' km</td><td>' + h.received + '</td><td>' + h.red + '</td><td>' + h.en_route + '</td><td>' + h.arrived + '</td><td>' + room + (h.capacity_updated_at ? '<div class="sub">' + esc(ago(h.capacity_updated_at)) + '</div>' : '') + '</td></tr>';
      }).join('') || '<tr><td colspan="7" class="table-empty">No hospital with a GoldenHour login within 30 km.</td></tr>';
      var ST = { PENDING: 'Waiting', ACCEPTED: 'On the way', ARRIVED: 'Arrived', EXPIRED: 'No hospital', REJECTED: 'Declined by all', CANCELLED: 'Cancelled' };
      $('#incCaseRows').innerHTML = (b.cases || []).map(function (c) {
        return '<tr><td><span class="mono">' + esc(c.case_code) + '</span><div class="sub">' + esc(GH.timeOf(c.created_at)) + ' · ' + esc(c.chief_complaint || '') + '</div></td><td>' + prio(c.priority, c.triage ? TRIAGE[c.triage] : c.priority) + '</td><td>' + esc(ST[c.status] || c.status) + '</td><td>' + esc(c.ambulance || '—') + '</td><td>' + esc(c.hospital || '—') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="table-empty">No patient tagged to this incident yet.</td></tr>';
    }).catch(function () {});
  }
  function pickAt(lat, lng) {
    inc.pick = { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
    $('#incWhere').textContent = 'At ' + inc.pick.lat + ', ' + inc.pick.lng + ' — click again to move it.';
    if (!inc.pickMap) return;
    var r = Number($('#incRadius').value) || 3;
    if (!inc.marker) { inc.marker = L.marker([lat, lng]).addTo(inc.pickMap); inc.circle = L.circle([lat, lng], { radius: r * 1000, color: '#B42318', weight: 2, fillOpacity: .08 }).addTo(inc.pickMap); }
    else { inc.marker.setLatLng([lat, lng]); inc.circle.setLatLng([lat, lng]).setRadius(r * 1000); }
  }
  function openForm() {
    $('#incForm').hidden = false; $('#incError').hidden = true; $('#incName').focus();
    if (GH.maps.available() && !inc.pickMap) {
      inc.pickMap = GH.maps.create($('#incPickMap'), { zoom: 12, scrollWheelZoom: true });
      inc.pickMap.on('click', function (e) { pickAt(e.latlng.lat, e.latlng.lng); });
    } else if (!GH.maps.available()) $('#incWhere').innerHTML = 'Map unavailable: <label>lat <input id="incLat" size="9"></label> <label>lng <input id="incLng" size="9"></label>';
    if (inc.pickMap) setTimeout(function () { inc.pickMap.invalidateSize(); }, 80);
  }
  $('#incNewBtn').addEventListener('click', openForm);
  $('#incCancel').addEventListener('click', function () { $('#incForm').hidden = true; });
  $('#incRadius').addEventListener('input', function () { if (inc.circle) inc.circle.setRadius((Number(this.value) || 3) * 1000); });
  $('#incForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var where = inc.pick || ($('#incLat') ? { lat: Number($('#incLat').value), lng: Number($('#incLng').value) } : null);
    var err = $('#incError');
    if (!where) { err.textContent = 'Click the map where it happened.'; err.hidden = false; return; }
    if (!window.confirm('Declare "' + $('#incName').value + '"? Every hospital within 30 km is alerted now.')) return;
    $('#incSave').disabled = true;
    GH.api('/admin/incidents', { method: 'POST', body: { name: $('#incName').value, kind: $('#incKind').value, lat: where.lat, lng: where.lng,
      radius_km: Number($('#incRadius').value), expected_patients: $('#incExpected').value ? Number($('#incExpected').value) : null, notes: $('#incNotes').value } })
      .then(function (b) { $('#incForm').hidden = true; $('#incForm').reset(); inc.pick = null; GH.toast('Declared — hospitals within 30 km alerted'); openBoard(b.incident.incident_id); loadIncidents(); })
      .catch(function (e2) { err.textContent = e2.message; err.hidden = false; })
      .then(function () { $('#incSave').disabled = false; });
  });
  $('#incRows').addEventListener('click', function (e) { var b = e.target.closest('[data-inc]'); if (b) { openBoard(b.dataset.inc); loadIncidents(); $('#incBoard').scrollIntoView({ behavior: 'smooth' }); } });
  $('#incCloseBtn').addEventListener('click', function () {
    if (!inc.open || !window.confirm('Close this incident? Desks stop showing it; the board is kept.')) return;
    GH.api('/admin/incidents/' + encodeURIComponent(inc.open) + '/close', { method: 'POST', body: {} })
      .then(function () { GH.toast('Incident closed'); loadIncidents(); }).catch(function (e) { GH.toast(e.message); });
  });

  /* ── fleet ──────────────────────────────────────────────────────────── */
  var fleet = { map: null, layer: null, fitted: false };
  var FSTATE = { ON_CASE: ['On a case', 'status-change'], AVAILABLE: ['Available', 'status-active'], OFFLINE: ['Offline', 'status-locked'], NOT_SIGNED_IN: ['Not signed in', 'status-pending'], DISABLED: ['Disabled', 'status-disabled'] };
  function loadFleet() {
    GH.api('/admin/fleet').then(function (b) {
      var s = b.summary;
      $('#fleetTiles').innerHTML = tile(s.on_case, 'On a case', '', s.on_case ? 'amber' : '') + tile(s.available, 'Available', 'app open in the last ' + b.online_minutes + ' min') +
        tile(s.offline, 'Offline', s.not_signed_in + ' not signed in · ' + s.disabled + ' disabled', s.offline ? 'red' : '') +
        (s.low_battery ? tile(s.low_battery, 'Phones below 20 % battery', 'not charging', 'red') : '');
      $('#fleetSummary').textContent = s.total + ' ambulances · ' + s.on_case + ' on a case · ' + s.available + ' available';
      $('#fleetRows').innerHTML = (b.ambulances || []).map(function (a) {
        var st = FSTATE[a.fleet_state] || [a.fleet_state, ''];
        var now = a.current_case ? '<span class="mono">' + esc(a.current_case.case_code) + '</span> ' + prio(a.current_case.priority) +
            '<div class="sub">' + esc(a.current_case.status === 'PENDING' ? 'waiting for a hospital' : '→ ' + (a.current_case.hospital || 'hospital') + (a.current_case.live_eta_minutes != null ? ' · ' + a.current_case.live_eta_minutes + ' min' : '')) + (a.current_case.incident ? ' · ' + esc(a.current_case.incident) : '') + '</div>'
          : a.position ? '<span class="sub">last at ' + esc(a.position.lat.toFixed(4) + ', ' + a.position.lng.toFixed(4)) + ' · ' + esc(ago(a.position.at)) + '</span>' : '<span class="sub">—</span>';
        var batt = a.battery_pct == null ? '—' : '<span class="' + (a.battery_pct < 20 && !a.charging ? 'batt-low' : '') + '">' + Math.round(a.battery_pct) + '%' + (a.charging ? ' ⚡' : '') + '</span>';
        return '<tr><td><b>' + esc(a.registration) + '</b><div class="sub">' + esc([a.unit_name, a.vehicle_type, a.base_location].filter(Boolean).join(' · ')) + '</div></td>' +
          '<td><span class="status ' + st[1] + '">' + esc(st[0]) + '</span><div class="sub">' + (a.last_seen_at ? 'seen ' + esc(ago(a.last_seen_at)) : 'never seen') + '</div></td>' +
          '<td>' + now + '</td><td>' + esc(a.crew.map(function (c) { return c.name + ' (' + c.role + ')'; }).join(', ') || '—') + '</td>' +
          '<td>' + batt + '<div class="sub">' + esc(a.app_version || '') + '</div></td><td>' + a.cases_today + '</td></tr>';
      }).join('') || '<tr><td colspan="6" class="table-empty">No ambulance registered yet (Ambulances tab).</td></tr>';
      paintFleetMap(b.ambulances || []);
    }).catch(function (e) { $('#fleetRows').innerHTML = '<tr><td colspan="6" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  function paintFleetMap(list) {
    var box = $('#fleetMap'); if (!box) return;
    if (!GH.maps.available()) { box.innerHTML = '<p class="map-readout" style="padding:16px">The map is unavailable here — the table below has every ambulance.</p>'; return; }
    if (!fleet.map) { fleet.map = GH.maps.create(box, { zoom: 11, scrollWheelZoom: true }); fleet.layer = L.layerGroup().addTo(fleet.map); }
    else fleet.map.invalidateSize();
    fleet.layer.clearLayers();
    var pts = [];
    list.forEach(function (a) {
      if (!a.position || (a.fleet_state !== 'ON_CASE' && a.fleet_state !== 'AVAILABLE' && a.fleet_state !== 'OFFLINE')) return;
      var icon = L.divIcon({ className: 'gh-pin', html: '<div class="fleet-dot is-' + esc(a.fleet_state) + '" aria-hidden="true"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
      L.marker([a.position.lat, a.position.lng], { icon: icon, keyboard: false }).bindTooltip(a.registration + ' · ' + (FSTATE[a.fleet_state] || [a.fleet_state])[0] +
        (a.current_case ? ' · ' + a.current_case.case_code : '') + ' · ' + ago(a.position.at)).addTo(fleet.layer);
      pts.push([a.position.lat, a.position.lng]);
    });
    if (pts.length && !fleet.fitted) { if (pts.length === 1) fleet.map.setView(pts[0], 13); else fleet.map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 14 }); fleet.fitted = true; }
  }
  $('#fleetRefresh').addEventListener('click', loadFleet);
  function loadCorridor() {
    GH.api('/admin/corridor-contacts').then(function (b) {
      $('#corRows').innerHTML = (b.contacts || []).map(function (c) {
        return '<tr><td><b>' + esc(c.name) + '</b>' + (c.area ? '<div class="sub">' + esc(c.area) + '</div>' : '') + '</td><td>' + esc(c.phone) + '</td><td>' +
          (c.lat == null ? 'Everywhere' : c.radius_km + ' km around ' + c.lat.toFixed(3) + ', ' + c.lng.toFixed(3)) + '</td><td><button type="button" class="c-btn c-btn-quiet" data-cor-del="' + c.id + '">Remove</button></td></tr>';
      }).join('') || '<tr><td colspan="4" class="table-empty">No contact yet. Add the traffic-police control room for each city.</td></tr>';
    }).catch(function (e) { $('#corRows').innerHTML = '<tr><td colspan="4" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  $('#corForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('#corError'); err.hidden = true;
    GH.api('/admin/corridor-contacts', { method: 'POST', body: { name: $('#corName').value, phone: $('#corPhone').value, area: $('#corArea').value,
      lat: $('#corLat').value === '' ? null : Number($('#corLat').value), lng: $('#corLng').value === '' ? null : Number($('#corLng').value), radius_km: Number($('#corRadius').value) || null } })
      .then(function () { $('#corForm').reset(); GH.toast('Contact added'); loadCorridor(); })
      .catch(function (e2) { err.textContent = e2.message; err.hidden = false; });
  });
  $('#corRows').addEventListener('click', function (e) {
    var b = e.target.closest('[data-cor-del]'); if (!b || !window.confirm('Remove this contact?')) return;
    GH.api('/admin/corridor-contacts/' + b.dataset.corDel, { method: 'DELETE' }).then(loadCorridor).catch(function (e2) { GH.toast(e2.message); });
  });

  /* ── surge forecast ────────────────────────────────────────────────── */
  function loadForecast() {
    GH.api('/admin/forecast').then(function (f) {
      var t = f.today;
      var run = { hot: 'Running hot', quiet: 'Quieter than usual', usual: 'A usual day', unknown: 'Not enough history yet' }[t.running];
      $('#fcTiles').innerHTML = tile(f.next_6h, 'Patients expected, next 6 h', 'next 24 h: ' + f.next_24h) +
        tile(t.actual_so_far + ' / ' + t.expected_so_far, 'Today so far vs a usual day', run + (t.factor ? ' (×' + t.factor + ')' : ''), t.running === 'hot' ? 'red' : '') +
        tile(f.hospitals.filter(function (h) { return h.stretched; }).length, 'Hospitals likely stretched', 'immediate patients likely > free resus bays', f.hospitals.some(function (h) { return h.stretched; }) ? 'red' : '') +
        tile(f.history_weeks + ' wk', 'History used', f.cases_in_history + (f.cases_in_history === 1 ? ' case' : ' cases') + (f.enough_history ? '' : ' · too little for a firm forecast'));
      $('#fcChart').innerHTML = chart(f.hours);
      $('#fcRows').innerHTML = (f.hospitals || []).map(function (h) {
        return '<tr><td><b>' + esc(h.name) + '</b></td><td>' + h.expected_6h + '</td><td>' + h.expected_red_6h + ' <span class="sub">(up to ' + h.likely_red_6h + ')</span></td><td>' + (h.free_resus == null ? '<span class="sub">not reported</span>' : h.free_resus) + (h.diversion ? ' <span class="status status-locked">diversion</span>' : '') + '</td>' +
          '<td>' + (h.stretched ? '<span class="status status-locked">Likely stretched</span>' : '<span class="status status-active">OK</span>') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="table-empty">No hospital has accepted cases in the last 8 weeks yet.</td></tr>';
    }).catch(function (e) { $('#fcChart').textContent = e.message; });
  }
  function chart(hours) {
    var W = 960, H = 220, pad = 28, n = hours.length, bw = (W - pad * 2) / n;
    var max = Math.max(2, Math.max.apply(null, hours.map(function (h) { return h.high; })));
    var y = function (v) { return H - pad - (v / max) * (H - pad * 2); };
    var g = '';
    hours.forEach(function (h, i) {
      var x = pad + i * bw, hr = new Date(h.at).toLocaleTimeString('en-IN', { hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' });
      g += '<rect class="fc-band" x="' + (x + bw * .18) + '" y="' + y(h.high) + '" width="' + (bw * .64) + '" height="' + Math.max(1, y(h.low) - y(h.high)) + '" rx="3"><title>' + hr + ': ' + h.low + '–' + h.high + '</title></rect>';
      g += '<rect class="fc-bar' + (i < 6 ? ' is-near' : '') + '" x="' + (x + bw * .3) + '" y="' + y(h.expected) + '" width="' + (bw * .4) + '" height="' + Math.max(1, H - pad - y(h.expected)) + '" rx="2"><title>' + hr + ': about ' + h.expected + ' (' + h.low + '–' + h.high + ')</title></rect>';
      if (i % 3 === 0) g += '<text class="fc-x" x="' + (x + bw / 2) + '" y="' + (H - 8) + '">' + esc(hr) + '</text>';
    });
    for (var v = 0; v <= max; v += Math.max(1, Math.ceil(max / 4))) g += '<line class="fc-grid" x1="' + pad + '" x2="' + (W - pad) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="fc-y" x="' + (pad - 6) + '" y="' + (y(v) + 4) + '">' + v + '</text>';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="fc-svg">' + g + '</svg><p class="sub fc-key"><span class="fc-k near"></span>next 6 hours (lifted on a hot day) <span class="fc-k"></span>later <span class="fc-k band"></span>9 days in 10</p>';
  }
  $('#fcRefresh').addEventListener('click', loadForecast);

  /* ── accountability ────────────────────────────────────────────────── */
  function accQuery() {
    if (!$('#accTo').value) { var t = new Date(); $('#accTo').value = isoDay(t); $('#accFrom').value = isoDay(new Date(t.getTime() - 6 * 86400000)); }
    return 'from=' + encodeURIComponent($('#accFrom').value) + '&to=' + encodeURIComponent($('#accTo').value);
  }
  function loadAccountability() {
    GH.api('/admin/accountability?' + accQuery()).then(function (r) {
      var s = r.summary;
      $('#accTiles').innerHTML = tile(s.cases, 'Cases in the period', s.alerts_offered + ' hospital alerts') +
        tile(s.alerts_unanswered, 'Alerts nobody answered', 'let lapse at the desk', s.alerts_unanswered ? 'amber' : '') +
        tile(s.nobody_took, 'Cases no hospital took', s.nobody_took_red + ' of them RED', s.nobody_took_red ? 'red' : '');
      $('#accHospRows').innerHTML = (r.hospitals || []).map(function (h) {
        return '<tr><td><b>' + esc(h.name) + '</b></td><td>' + h.offered + '</td><td>' + h.accepted + '</td><td>' + h.declined + '</td>' +
          '<td>' + (h.unanswered ? '<span class="batt-low">' + h.unanswered + '</span>' + (h.unanswered_red ? ' <span class="sub">(' + h.unanswered_red + ' RED)</span>' : '') : '0') + '</td>' +
          '<td>' + h.taken_by_another + '</td><td>' + (h.answer_rate_pct == null ? '—' : h.answer_rate_pct + '%') + '</td><td>' + secs(h.median_seconds_to_answer) + '</td><td>' + h.transfers_out + '</td>' +
          '<td class="sub">' + esc(h.people.map(function (p) { return p.name + ' ' + p.accepted + '✓' + (p.declined ? ' ' + p.declined + '✗' : ''); }).join(' · ') || '—') + '</td></tr>';
      }).join('') || '<tr><td colspan="10" class="table-empty">No alerts in this period.</td></tr>';
      $('#accNobody').innerHTML = (r.nobody_took || []).map(function (n) {
        return '<tr><td><span class="mono">' + esc(n.case_code) + '</span><div class="sub">' + esc(GH.dateTime(n.created_at)) + ' · ' + esc(n.chief_complaint || '') + (n.ambulance ? ' · ' + esc(n.ambulance) : '') + '</div></td><td>' + prio(n.priority) + '</td>' +
          '<td>' + n.hospitals.map(function (h) { return esc(h.name) + ' <span class="sub">(' + esc(h.distance_km) + ' km)</span>: <b class="' + (h.answer === 'no answer' ? 'batt-low' : '') + '">' + esc(h.answer) + '</b>'; }).join('<br>') + (n.fallback ? '<div class="sub">Crew was shown the nearest government hospital.</div>' : '') + '</td>' +
          '<td><button type="button" class="c-btn c-btn-quiet" data-timeline="' + esc(n.case_code) + '">Timeline</button></td></tr>';
      }).join('') || '<tr><td colspan="4" class="table-empty">Every case in this period was taken by a hospital.</td></tr>';
      $('#accUnits').innerHTML = (r.ambulances || []).map(function (u) {
        return '<tr><td><b>' + esc(u.registration) + '</b><div class="sub">' + esc(u.unit_name || '') + '</div></td><td>' + u.cases + '</td><td>' + u.arrived + '</td><td>' + u.cancelled + '</td><td>' + u.no_hospital + '</td><td>' + u.delays + '</td><td>' + u.diverts + '</td></tr>';
      }).join('') || '<tr><td colspan="7" class="table-empty">No ambulance cases in this period.</td></tr>';
    }).catch(function (e) { $('#accHospRows').innerHTML = '<tr><td colspan="10" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  function showTimeline(code) {
    GH.api('/admin/cases/' + encodeURIComponent(code) + '/timeline').then(function (t) {
      var box = $('#accTimeline');
      box.innerHTML = '<div class="acc-tl-head"><h2>' + esc(t.case_code) + ' ' + prio(t.priority) + '</h2><button type="button" class="c-btn c-btn-quiet" id="accTlClose">Close</button></div>' +
        '<p class="sub">' + esc(t.chief_complaint || '') + (t.incident ? ' · incident ' + esc(t.incident.name) : '') + ' · ' + t.gps_fixes + ' GPS fixes</p>' +
        '<ol class="acc-tl">' + t.steps.map(function (s) { return '<li><time>' + esc(GH.dateTime(s.at)) + '</time><span>' + esc(s.text) + '</span></li>'; }).join('') + '</ol>';
      box.hidden = false; box.scrollIntoView({ behavior: 'smooth' });
      $('#accTlClose').addEventListener('click', function () { box.hidden = true; });
    }).catch(function (e) { GH.toast(e.message); });
  }
  $('#accNobody').addEventListener('click', function (e) { var b = e.target.closest('[data-timeline]'); if (b) showTimeline(b.dataset.timeline); });
  $('#accRefresh').addEventListener('click', loadAccountability);
  $('#accFrom').addEventListener('change', loadAccountability); $('#accTo').addEventListener('change', loadAccountability);
  $('#accPrint').addEventListener('click', function () { document.body.classList.add('print-acc'); window.print(); setTimeout(function () { document.body.classList.remove('print-acc'); }, 500); });

  /* ── automatic bed counts: integration keys ────────────────────────── */
  function loadIntegrations() {
    GH.api('/admin/capacity-map').then(function (b) {
      var sel = $('#intHospital'), cur = sel.value;
      sel.innerHTML = (b.hospitals || []).map(function (h) { return '<option value="' + esc(h.hospital_id) + '">' + esc(h.name) + '</option>'; }).join('') || '<option value="">No hospital with a login yet</option>';
      if (cur) sel.value = cur;
    }).catch(function () {});
    GH.api('/admin/integrations').then(function (b) {
      $('#intRows').innerHTML = (b.integrations || []).map(function (k) {
        var r = k.last_result;
        var last = !r ? '<span class="sub">nothing received yet</span>'
          : (r.ok ? '<span class="status status-active">OK</span> ' : '<span class="status status-locked">Refused</span> ') + '<span class="sub">' + esc(String(r.source || '').toUpperCase()) + ' · ' + esc(GH.secondsAgo(r.at)) +
            (r.ok ? ' · ' + esc(Object.keys(r.applied || {}).map(function (f) { return f.replace(/_available$/, '').replace(/_/g, ' ') + ' ' + r.applied[f]; }).join(', ')) : ' · ' + esc(r.error || '')) + '</span>';
        return '<tr><td><b>' + esc(k.hospital_name) + '</b></td><td>' + esc(k.label) + '</td><td>' + esc(GH.dateTime(k.created_at)) + '</td><td>' + last + '</td>' +
          '<td><button type="button" class="c-btn c-btn-quiet" data-int-del="' + k.id + '">Revoke</button></td></tr>';
      }).join('') || '<tr><td colspan="5" class="table-empty">No hospital system connected yet.</td></tr>';
    }).catch(function (e) { $('#intRows').innerHTML = '<tr><td colspan="5" class="table-empty">' + esc(e.message) + '</td></tr>'; });
  }
  $('#intForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('#intError'); err.hidden = true;
    GH.api('/admin/integrations', { method: 'POST', body: { hospital_id: Number($('#intHospital').value), label: $('#intLabel').value } }).then(function (b) {
      var base = GH.publicUrl + '/api/v1/integrations';
      $('#intSecret').innerHTML = '<b>Key for ' + esc(($('#intHospital').selectedOptions[0] || {}).textContent || 'the hospital') + ' — copy it now, it is not shown again.</b>' +
        '<code class="int-key">' + esc(b.key) + '</code>' +
        '<p class="sub">FHIR: <code>POST ' + esc(base) + '/fhir</code> with <code>Authorization: Bearer ' + esc(b.key.slice(0, 8)) + '…</code> and a Location bundle or MeasureReport.<br>HL7 v2: <code>POST ' + esc(base) + '/hl7</code> with the same header and an ADT^A20 message (text/plain); the answer is an HL7 ACK.</p>';
      $('#intSecret').hidden = false; $('#intLabel').value = '';
      loadIntegrations();
    }).catch(function (e2) { err.textContent = e2.message; err.hidden = false; });
  });
  $('#intRows').addEventListener('click', function (e) {
    var b = e.target.closest('[data-int-del]'); if (!b || !window.confirm('Revoke this key? The hospital system stops updating capacity until it gets a new one.')) return;
    GH.api('/admin/integrations/' + b.dataset.intDel, { method: 'DELETE' }).then(loadIntegrations).catch(function (e2) { GH.toast(e2.message); });
  });

  window.GHOps = {
    show: function (tab) {
      stopAll();
      if (tab === 'incidents') { loadIncidents(); every('incidents', function () { loadIncidents(); }, 20000); if (inc.open) { every('board', loadBoard, 15000); follow(); } }
      if (tab === 'fleet') { loadFleet(); loadCorridor(); every('fleet', loadFleet, 15000); }
      if (tab === 'forecast') loadForecast();
      if (tab === 'accountability') loadAccountability();
      if (tab === 'network') loadIntegrations();
    },
  };
})();
