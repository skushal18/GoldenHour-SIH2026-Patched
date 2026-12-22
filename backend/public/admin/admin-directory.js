/* ============================================================================
   Admin console — the hospital directory (window.GHDirectory).

   Some 30,000 hospitals, so nothing here loads the list: the mind map
   (admin-mindmap.js) is counts per state and district, and hospitals come a
   page at a time, filtered on the server. The map chooses the place; the
   filters, bulk actions and table under it act on that place. Loaded after
   admin.js, which calls reload() when the tab opens and after a login is
   created.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var PER_PAGE = 50;
  var LOGIN = { PENDING: ['Pending activation', 'status-pending'], EXPIRED: ['Code expired', 'status-change'], ACTIVE: ['Active', 'status-active'],
    LOCKED: ['Locked', 'status-locked'], DISABLED: ['Disabled', 'status-disabled'], MUST_CHANGE: ['Must change password', 'status-change'] };
  var CHIPS = [
    ['', 'All', function (c) { return c.total; }, {}],
    ['login', 'With a login', function (c) { return c.logins; }, { login: 'any' }],
    ['verify', 'Location to verify', function (c) { return c.to_verify; }, { location: 'verify' }],
    ['off', 'Switched off', function (c) { return c.off; }, { status: 'off' }],
  ];
  var LEAVES = 24;                /* hospitals shown on the map at once */
  var tree = [], extraStates = [], ticked = {}, rows = [], leaves = null, leafAsked = 0;
  var view = { state: '', district: '', chip: '', page: 1, total: 0, pages: 1 };
  var asked = 0, timer = null, editing = null, map = null, pin = null, point = null, opener = null;

  function n(x) { return Number(x || 0).toLocaleString('en-IN'); }
  function plural(x) { return n(x) + ' hospital' + (Number(x) === 1 ? '' : 's'); }
  function byName(list, name) { return list.filter(function (x) { return x.name === name; })[0]; }

  /* ── what is being looked at ───────────────────────────────────────── */
  function counts() {
    var s = view.state && byName(tree, view.state), d = s && view.district && byName(s.districts, view.district);
    if (d || s) return d || s;
    return tree.reduce(function (t, x) {
      ['total', 'emergency', 'logins', 'to_verify', 'off'].forEach(function (k) { t[k] += x[k]; }); return t;
    }, { total: 0, emergency: 0, logins: 0, to_verify: 0, off: 0 });
  }
  function place() { return view.district ? view.district + ', ' + view.state : view.state || 'All India'; }
  function filters() {
    var chip = CHIPS.filter(function (c) { return c[0] === view.chip; })[0] || CHIPS[0];
    var f = Object.assign({}, chip[3]);
    if (view.state) f.state = view.state;
    if (view.district) f.district = view.district;
    if ($('#dirSearch').value.trim()) f.q = $('#dirSearch').value.trim();
    if ($('#dirOwner').value) f.ownership = $('#dirOwner').value;
    if ($('#dirEmergency').value) f.emergency = $('#dirEmergency').value;
    return f;
  }
  function query(f) { return Object.keys(f).map(function (k) { return k + '=' + encodeURIComponent(f[k]); }).join('&'); }

  /* ── the mind map: India → state → district → hospitals ─────────────── */
  var COUNT = { '': 'total', login: 'logins', verify: 'to_verify', off: 'off' };
  function branch(x, extra) { return Object.assign({ label: x.name || 'Not given', count: x[COUNT[view.chip]], quiet: !x[COUNT[view.chip]] }, extra); }
  function paintMap() {
    var c = counts(), key = COUNT[view.chip], s = view.state && byName(tree, view.state), path = [{ label: 'India', to: ['', ''] }], items;
    if (s) path.push({ label: s.name, to: [s.name, ''] });
    if (view.district) path.push({ label: view.district, to: [s.name, view.district] });
    if (view.district) {
      items = !leaves ? null : leaves.hospitals.map(function (h) {
        return { id: 'h' + h.hospital_id, label: h.name, leaf: true, tone: h.active === false ? 'off' : h.login_state === 'ACTIVE' ? 'live' : h.has_login ? 'wait' : h.location_ok ? 'known' : 'check',
          hint: h.active === false ? 'switched off' : h.login_state === 'ACTIVE' ? 'receives cases' : h.has_login ? 'login waiting' : h.location_ok ? 'no login yet' : 'location to verify', act: function () { manage(h.hospital_id); } };
      });
    } else items = (s ? s.districts : tree).map(function (x) { return branch(x, { id: (s ? 'd:' : 's:') + x.name, act: function () { if (s) go(s.name, x.name); else go(x.name, ''); } }); });
    window.GHMindMap.show({ key: path.map(function (p) { return p.label; }).join('>') + (leaves ? ':' + leaves.page : ''), depth: path.length, centre: { label: path[path.length - 1].label, count: c[key] }, items: items,
      up: path.length > 1 ? function () { var to = path[path.length - 2].to; go(to[0], to[1]); } : null });
    $('#mindPath').innerHTML = path.map(function (p, i) {
      return i === path.length - 1 ? '<b aria-current="page">' + esc(p.label) + '</b>' : '<button type="button" data-state="' + esc(p.to[0]) + '" data-district="">' + esc(p.label) + '</button><i aria-hidden="true">›</i>';
    }).join('');
    $('#mindFoot').innerHTML = view.district ?
      '<span class="mind-key"><i class="t-live"></i>Receives cases<i class="t-wait"></i>Login waiting<i class="t-known"></i>No login yet<i class="t-check"></i>Location to verify<i class="t-off"></i>Off</span>' +
      (leaves && leaves.pages > 1 ? '<span class="mind-pages"><button type="button" class="c-btn c-btn-quiet" data-leaf="-1"' + (leaves.page <= 1 ? ' disabled' : '') + '>Previous</button><span>' + n((leaves.page - 1) * LEAVES + 1) + '–' + n(Math.min(leaves.total, leaves.page * LEAVES)) + ' of ' + n(leaves.total) + '</span><button type="button" class="c-btn c-btn-quiet" data-leaf="1"' + (leaves.page >= leaves.pages ? ' disabled' : '') + '>Next</button></span>' : '') :
      '<span>' + (s ? 'Choose a district to see its hospitals.' : 'Choose a state to open its districts.') + '</span>';
  }
  /* The hospitals on the map: the same filters as the table under it. */
  function loadLeaves(page) {
    var mine = ++leafAsked;
    if (!view.district) { leaves = null; paintMap(); return; }
    GH.api('/admin/directory?limit=' + LEAVES + '&page=' + (page || 1) + '&' + query(filters())).then(function (b) {
      if (mine !== leafAsked) return;
      leaves = b; paintMap();
    }).catch(function (e) { if (mine === leafAsked) GH.toast(e.message); });
  }
  /* Find: jump straight to any state or district. */
  function paintHits() {
    var find = $('#dirFind').value.trim().toLowerCase(), hits = [], box = $('#mindHits');
    if (find) tree.forEach(function (s) {
      if (s.name.toLowerCase().indexOf(find) !== -1) hits.push([s.name.toLowerCase().indexOf(find), s.name, '', 'State', s.total]);
      s.districts.forEach(function (d) { if (d.name.toLowerCase().indexOf(find) !== -1) hits.push([d.name.toLowerCase().indexOf(find) + 0.5, s.name, d.name, s.name, d.total]); });
    });
    hits.sort(function (a, b) { return a[0] - b[0] || b[4] - a[4]; });
    box.innerHTML = hits.slice(0, 8).map(function (h) { return '<button type="button" data-state="' + esc(h[1]) + '" data-district="' + esc(h[2]) + '"><span>' + esc(h[2] || h[1]) + '<small>' + esc(h[3]) + '</small></span><b>' + n(h[4]) + '</b></button>'; }).join('') ||
      '<p>No state or district matches.</p>';
    box.hidden = !find; $('#dirFind').setAttribute('aria-expanded', String(!!find));
  }
  function paintPlace() {
    var c = counts();
    $('#dirPlace').textContent = place();
    $('#dirChips').innerHTML = CHIPS.map(function (x) {
      return '<button type="button" class="dir-chip" data-chip="' + x[0] + '" aria-pressed="' + (view.chip === x[0]) + '"><b>' + n(x[2](c)) + '</b> ' + esc(x[1]) + '</button>';
    }).join('');
  }
  function go(state, district) {
    view.state = state || ''; view.district = district || ''; leaves = null;
    paintMap(); paintPlace(); load(1);
  }

  /* ── one page of hospitals ─────────────────────────────────────────── */
  function load(page) {
    var mine = ++asked, f = filters();
    if (page) { view.page = page; ticked = {}; if (view.district) loadLeaves(1); }
    $('#dirClear').hidden = !(f.q || f.ownership || f.emergency || view.chip);
    return GH.api('/admin/directory?limit=' + PER_PAGE + '&page=' + view.page + '&' + query(f)).then(function (b) {
      if (mine !== asked) return;
      rows = b.hospitals || []; view.total = b.total; view.pages = b.pages; view.page = b.page;
      paintRows(); paintBulk(); paintPager();
    }).catch(function (e) {
      if (mine === asked) $('#dirRows').innerHTML = '<tr><td colspan="7" class="table-empty">' + esc(e.message) + '</td></tr>';
    });
  }
  function where(h) {
    if (h.location_ok) return '<span class="dir-loc-ok">' + (h.coord_source === 'confirmed' ? 'Confirmed' : 'As listed') + '</span>';
    var why = { pincode: 'PIN code centre', district: 'district centre', listed: 'shared point' }[h.coord_source] || 'not known';
    return '<span class="dir-loc-check">To verify</span><div class="sub">' + why + '</div>';
  }
  function paintRows() {
    $('#dirRows').innerHTML = rows.map(function (h) {
      var login = h.login_state ? (LOGIN[h.login_state] || LOGIN.ACTIVE) : null;
      return '<tr' + (h.active === false ? ' class="is-off"' : '') + '><td class="dir-tick"><input type="checkbox" data-tick="' + h.hospital_id + '"' + (ticked[h.hospital_id] ? ' checked' : '') + ' aria-label="Tick ' + esc(h.name) + '"></td>' +
        '<td class="dir-name"><b>' + esc(h.name) + '</b>' + (h.active === false ? ' <span class="status status-disabled">Off</span>' : '') +
          '<div class="sub">' + esc([h.district, h.state].filter(Boolean).join(' · ')) + ' · ID ' + h.hospital_id + '</div></td>' +
        '<td>' + esc(h.ownership || 'Not known') + (h.emergency_likely ? '' : '<div class="sub">probably no emergencies</div>') + '</td>' +
        '<td>' + where(h) + '</td><td class="dir-phone">' + esc(h.contact || '—') + '</td>' +
        '<td>' + (login ? '<span class="status ' + login[1] + '">' + login[0] + '</span>' : '<span class="sub">none</span>') + '</td>' +
        '<td class="actions"><button type="button" class="c-btn acc-opts" data-manage="' + h.hospital_id + '" aria-haspopup="dialog">Manage</button></td></tr>';
    }).join('') || '<tr><td colspan="7" class="table-empty">No hospital matches. Clear the filters, or add it with “＋ Add a hospital”.</td></tr>';
    var on = rows.filter(function (h) { return ticked[h.hospital_id]; }).length;
    $('#dirAll').checked = !!rows.length && on === rows.length; $('#dirAll').indeterminate = on > 0 && on < rows.length;
  }
  function paintPager() {
    var from = view.total ? (view.page - 1) * PER_PAGE + 1 : 0, to = Math.min(view.total, view.page * PER_PAGE);
    $('#dirPager').innerHTML = '<span role="status">' + n(from) + '–' + n(to) + ' of ' + n(view.total) + '</span>' + (view.pages > 1 ?
      '<div><button type="button" class="c-btn c-btn-quiet" data-page="' + (view.page - 1) + '"' + (view.page <= 1 ? ' disabled' : '') + '>Previous</button>' +
      '<label>Page <input id="dirPage" type="number" min="1" max="' + view.pages + '" value="' + view.page + '"> of ' + n(view.pages) + '</label>' +
      '<button type="button" class="c-btn c-btn-quiet" data-page="' + (view.page + 1) + '"' + (view.page >= view.pages ? ' disabled' : '') + '>Next</button></div>' : '');
  }

  /* ── many at once ──────────────────────────────────────────────────── */
  function tickedIds() { return Object.keys(ticked).map(Number); }
  function paintBulk() {
    var t = tickedIds().length, box = $('#dirBulk');
    if (!t && !view.state) { box.innerHTML = '<span>Pick a state, or tick hospitals, to change several at once.</span>'; return; }
    box.innerHTML = '<b>' + (t ? n(t) + ' ticked' : 'All ' + n(view.total) + ' in this list') + '</b>' +
      '<button type="button" class="c-btn-link" data-bulk="logins">Create logins</button>' +
      '<button type="button" class="c-btn-link" data-bulk="enable">Switch on</button>' +
      '<button type="button" class="c-btn-link danger" data-bulk="disable">Switch off</button>' +
      (t ? '<button type="button" class="c-btn-link" data-bulk="clear">Untick</button>' : '');
  }
  function bulk(action, btn) {
    if (action === 'clear') { ticked = {}; paintRows(); paintBulk(); return; }
    var ids = tickedIds(), size = ids.length || view.total;
    if (!size) { GH.toast('No hospital in this list.'); return; }
    var body = ids.length ? { ids: ids } : { filter: filters(), expect: view.total };
    var label = ids.length ? 'the ' + plural(size) + ' you ticked' : 'the ' + plural(size) + ' listed for ' + place();
    if (action === 'logins') {
      btn.disabled = true;
      window.GHAdmin.bulkCreate(body, label).then(function (done) { btn.disabled = false; if (done) { ticked = {}; reload(); } });
      return;
    }
    var on = action === 'enable';
    if (!window.confirm((on ? 'Switch on ' : 'Switch off ') + label + '?\n\n' + (on ? 'Those with a working login can be offered cases again.' : 'No new case is offered to them, and crews are not told to phone them. Logins stay as they are.'))) return;
    btn.disabled = true;
    GH.api('/admin/directory/bulk', { method: 'POST', body: Object.assign({ action: action }, body), timeoutMs: 60000 }).then(function (b) {
      GH.toast(plural(b.changed) + (on ? ' switched on' : ' switched off') + (b.unchanged ? ', ' + n(b.unchanged) + ' already ' + (on ? 'on' : 'off') : ''));
      ticked = {}; reload(); window.GHAdmin.loadCoverage();
    }).catch(function (e) { GH.toast(e.message); btn.disabled = false; if (e.reason === 'LIST_CHANGED') reload(); });
  }

  /* ── add or manage one hospital ────────────────────────────────────── */
  function districtsOf(state) {
    var s = byName(tree, state);
    $('#dfDistricts').innerHTML = (s ? s.districts : []).map(function (d) { return '<option value="' + esc(d.name) + '"></option>'; }).join('');
  }
  function setPoint(lat, lng, opts) {
    var o = opts || {};
    point = lat == null ? null : { lat: Number(lat), lng: Number(lng) };
    if (!o.typed) { $('#dfLat').value = point ? point.lat.toFixed(6) : ''; $('#dfLng').value = point ? point.lng.toFixed(6) : ''; }
    if (o.moved) $('#dfConfirm').checked = true;
    if (!map) return;
    if (pin) { pin.remove(); pin = null; }
    if (point) {
      pin = window.L.marker([point.lat, point.lng], { icon: GH.maps.icons.hospital(true), keyboard: false }).addTo(map);
      if (!o.keepView) map.setView([point.lat, point.lng], Math.max(map.getZoom(), o.zoom || 15));
    }
  }
  function showForm(h, desk) {
    editing = h; opener = opener || document.activeElement;
    $('#dirFormTitle').textContent = h ? h.name : 'Add a hospital';
    $('#dirFormSub').textContent = h ? 'ID ' + h.hospital_id + (h.address ? ' · ' + h.address : '') : 'For a hospital that is not in the national list. Search the directory first.';
    var states = tree.map(function (s) { return s.name; }).concat(extraStates).sort();
    $('#dfState').innerHTML = '<option value="">Pick a state</option>' + states.map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('');
    var v = h || { state: view.state, district: view.district, emergency_likely: true };
    $('#dfName').value = v.name || ''; $('#dfState').value = v.state || ''; $('#dfDistrict').value = v.district || ''; $('#dfPhone').value = v.contact || '';
    $('#dfPin').value = v.pincode || ''; $('#dfAddress').value = v.address || ''; $('#dfEmergency').checked = !!v.emergency_likely;
    var own = /^gov/i.test(v.ownership || '') ? 'Government' : /trust/i.test(v.ownership || '') ? 'Trust' : /^priv/i.test(v.ownership || '') ? 'Private' : '';
    $('#dfOwner').value = own; $('#dfOwner').dataset.was = own;
    districtsOf(v.state);
    $('#dfError').hidden = true; $('#dfSave').disabled = false;
    $('#dfConfirm').checked = false;
    $('#dfConfirmRow').hidden = !!(h && h.coord_source === 'confirmed');
    $('#dfWhere').textContent = !h ? 'Click the map, or type the position.' : h.coord_source === 'confirmed' ? 'Confirmed by an administrator.' : h.location_ok ? 'As listed in the national directory.' :
      h.lat == null ? 'Not known yet — place it on the map.' : 'An estimate, not the real place — move the pin to the hospital.';
    $('#dfLogin').hidden = !h || h.has_login || h.active === false;
    $('#dfSwitch').hidden = !h; $('#dfSwitch').textContent = h && h.active === false ? 'Switch on' : 'Switch off';
    $('#dfMaps').hidden = !h;
    if (h) $('#dfMaps').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([h.name, h.address, h.district, h.state].filter(Boolean).join(', '));
    var deskBtn = $('#dfDesk');
    deskBtn.hidden = !desk;
    deskBtn.onclick = desk ? function () { setPoint(desk.lat, desk.lng, { moved: true }); } : null;
    if (desk) deskBtn.textContent = 'Use the ER desk’s own location (' + (desk.drift_km == null ? '' : GH.km(desk.drift_km) + ' from this pin, ') + '±' + n(desk.accuracy_m || 0) + ' m)';
    $('#dirBack').hidden = false;
    if (GH.maps.available() && !map) {
      map = GH.maps.create($('#dfMap'), { zoom: 13, scrollWheelZoom: true });
      map.on('click', function (e) { setPoint(e.latlng.lat, e.latlng.lng, { moved: true, keepView: true }); });
    }
    if (map) setTimeout(function () { map.invalidateSize(); if (point) map.setView([point.lat, point.lng], map.getZoom()); }, 60);
    if (h && h.lat != null) { if (map) map.setZoom(h.location_ok ? 16 : 13); setPoint(h.lat, h.lng, { zoom: h.location_ok ? 16 : 13 }); }
    else { setPoint(null); if (map) map.setView([22.5, 79], 4); }
    $('.dir-sheet').scrollTop = 0;
    setTimeout(function () { $(h ? '#dirClose' : '#dfName').focus(); }, 30);
  }
  function manage(id) {
    opener = document.activeElement;
    GH.api('/admin/directory/' + id).then(function (b) { showForm(b.hospital, b.desk_location); }).catch(function (e) { GH.toast(e.message); });
  }
  function closeForm() {
    $('#dirBack').hidden = true; editing = null;
    if (opener && document.contains(opener)) opener.focus();
    opener = null;
  }
  function save(e) {
    e.preventDefault();
    var err = $('#dfError'), h = editing;
    var fail = function (m) { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };
    err.hidden = true;
    var body = { name: $('#dfName').value, state: $('#dfState').value, district: $('#dfDistrict').value, contact: $('#dfPhone').value,
      pincode: $('#dfPin').value, address: $('#dfAddress').value, emergency_likely: $('#dfEmergency').checked };
    if (h) {
      /* Send only what was changed: old rows can hold values the form would refuse. */
      Object.keys(body).forEach(function (k) { if (typeof body[k] === 'string' ? body[k].trim() === String(h[k] || '') : body[k] === !!h[k]) delete body[k]; });
    }
    if (!h || $('#dfOwner').value !== $('#dfOwner').dataset.was) body.ownership = $('#dfOwner').value;
    var moved = point && (!h || h.lat == null || Math.abs(point.lat - h.lat) > 1e-6 || Math.abs(point.lng - h.lng) > 1e-6);
    if ($('#dfLat').value.trim() && !point) return fail('That latitude or longitude is not a number.');
    if (moved && !$('#dfConfirm').checked && !(h && h.coord_source === 'confirmed')) return fail('Tick that you have checked the pin, or put it back.');
    if (point && (moved || $('#dfConfirm').checked)) { body.lat = point.lat; body.lng = point.lng; }
    if (h && !Object.keys(body).length) { closeForm(); return; }
    $('#dfSave').disabled = true;
    GH.api('/admin/directory' + (h ? '/' + h.hospital_id : ''), { method: h ? 'PUT' : 'POST', body: body }).then(function (b) {
      GH.toast(b.hospital.name + (h ? ' saved' : ' added'));
      closeForm();
      if (!h) { view.state = b.hospital.state; view.district = b.hospital.district; view.chip = ''; $('#dirSearch').value = b.hospital.name; view.page = 1; }
      reload(); window.GHAdmin.loadCoverage();
    }).catch(function (e2) { fail(e2.message); $('#dfSave').disabled = false; });
  }
  function switchOne() {
    var h = editing, on = h.active === false;
    if (!on && !window.confirm('Switch off ' + h.name + '? No new case will be offered to it. Its login stays as it is.')) return;
    $('#dfSwitch').disabled = true;
    GH.api('/admin/directory/' + h.hospital_id + '/' + (on ? 'enable' : 'disable'), { method: 'POST', body: {} })
      .then(function () { GH.toast(h.name + (on ? ' switched on' : ' switched off')); closeForm(); reload(); window.GHAdmin.loadCoverage(); })
      .catch(function (e) { GH.toast(e.message); })
      .then(function () { $('#dfSwitch').disabled = false; });
  }

  /* ── wiring ────────────────────────────────────────────────────────── */
  function reload() {
    return GH.api('/admin/directory/tree').then(function (b) {
      tree = b.states || []; extraStates = b.extra_states || [];
      var s = view.state && byName(tree, view.state);
      if (view.state && !s) { view.state = ''; view.district = ''; }
      else if (s && view.district && !byName(s.districts, view.district)) view.district = '';
      paintPlace();
      if (view.district) loadLeaves(leaves ? leaves.page : 1); else paintMap();
      return load();
    }).catch(function (e) { $('#mindStage').innerHTML = '<p class="table-empty">' + esc(e.message) + '</p>'; });
  }
  $('#mind').addEventListener('click', function (e) {
    var to = e.target.closest('[data-state]'), leaf = e.target.closest('[data-leaf]');
    if (to) { $('#dirFind').value = ''; paintHits(); go(to.dataset.state, to.dataset.district); }
    else if (leaf) loadLeaves(leaves.page + Number(leaf.dataset.leaf));
  });
  $('#dirFind').addEventListener('input', paintHits);
  $('#dirFind').addEventListener('keydown', function (e) {
    var first = $('#mindHits button');
    if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
    if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
    if (e.key === 'Escape') { this.value = ''; paintHits(); }
  });
  $('#mindHits').addEventListener('keydown', function (e) {
    var b = e.target.closest('button'), to = b && (e.key === 'ArrowDown' ? b.nextElementSibling : e.key === 'ArrowUp' ? b.previousElementSibling || $('#dirFind') : null);
    if (to) { e.preventDefault(); to.focus(); }
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.mind-find')) $('#mindHits').hidden = true; });
  $('#dirChips').addEventListener('click', function (e) { var b = e.target.closest('[data-chip]'); if (b) { view.chip = b.dataset.chip; paintPlace(); if (!view.district) paintMap(); load(1); } });
  $('#dirSearch').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { load(1); }, 250); });
  $('#dirOwner').addEventListener('change', function () { load(1); });
  $('#dirEmergency').addEventListener('change', function () { load(1); });
  $('#dirClear').addEventListener('click', function () {
    $('#dirSearch').value = ''; $('#dirOwner').value = ''; $('#dirEmergency').value = ''; view.chip = ''; paintPlace(); if (!view.district) paintMap(); load(1);
  });
  $('#dirRows').addEventListener('click', function (e) { var b = e.target.closest('[data-manage]'); if (b) manage(b.dataset.manage); });
  $('#dirRows').addEventListener('change', function (e) {
    var id = e.target.dataset.tick; if (!id) return;
    if (e.target.checked) ticked[id] = true; else delete ticked[id];
    paintRows(); paintBulk();
    var again = $('[data-tick="' + id + '"]', $('#dirRows')); if (again) again.focus();
  });
  $('#dirAll').addEventListener('change', function () {
    var on = this.checked;
    rows.forEach(function (h) { if (on) ticked[h.hospital_id] = true; else delete ticked[h.hospital_id]; });
    paintRows(); paintBulk();
  });
  $('#dirBulk').addEventListener('click', function (e) { var b = e.target.closest('[data-bulk]'); if (b) bulk(b.dataset.bulk, b); });
  $('#dirPager').addEventListener('click', function (e) { var b = e.target.closest('[data-page]'); if (b) turn(b.dataset.page); });
  $('#dirPager').addEventListener('change', function (e) { if (e.target.id === 'dirPage') turn(e.target.value); });
  function turn(p) { load(Math.min(Math.max(Math.floor(Number(p)) || 1, 1), view.pages)).then(function () { $('.dir-main').scrollIntoView({ block: 'start' }); }); }
  $('#dirExport').addEventListener('click', function () { window.GHAdmin.saveCsv(this, 'directory.csv?' + query(filters()), 'goldenhour-hospitals.csv'); });
  $('#dirAdd').addEventListener('click', function () { opener = this; showForm(null, null); });
  $('#dirForm').addEventListener('submit', save);
  $('#dirClose').addEventListener('click', closeForm);
  $('#dirBack').addEventListener('click', function (e) { if (e.target.id === 'dirBack') closeForm(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#dirBack').hidden) closeForm(); });
  $('#dfState').addEventListener('change', function () { districtsOf(this.value); });
  $('#dfLogin').addEventListener('click', function () { var h = editing; closeForm(); window.GHAdmin.createLoginFor(h); });
  $('#dfSwitch').addEventListener('click', switchOne);
  ['#dfLat', '#dfLng'].forEach(function (sel) {
    $(sel).addEventListener('change', function () {
      var a = $('#dfLat').value.trim(), b = $('#dfLng').value.trim(), la = Number(a), ln = Number(b);
      if (a && b && isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) setPoint(la, ln, { typed: true });
      else setPoint(null, null, { typed: true });
    });
  });

  window.GHDirectory = { reload: reload };
})();
