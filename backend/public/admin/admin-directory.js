/* ============================================================================
   Admin console — the hospital directory (window.GHDirectory).

   Some 30,000 hospitals, so nothing here loads the list: the mind map
   (admin-mindmap.js) is counts per state and district, and hospitals come a
   page at a time, filtered on the server. The map chooses the place; the
   search, filters and hospital cards under it act on that place. A card opens
   the hospital's own panel: where it is, how it is, and what can be done. Loaded after
   admin.js, which calls reload() when the tab opens and after a login is
   created.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var PER_PAGE = 24;
  var CHIPS = [
    ['', 'All', function (c) { return c.total; }, {}],
    ['login', 'With a login', function (c) { return c.logins; }, { login: 'any' }],
    ['verify', 'Location to verify', function (c) { return c.to_verify; }, { location: 'verify' }],
    ['off', 'Switched off', function (c) { return c.off; }, { status: 'off' }],
  ];
  var LEAVES = 24;                /* hospitals shown on the map at once */
  var tree = [], extraStates = [], ticked = {}, rows = [], leaves = null, leafAsked = 0;
  var view = { state: '', district: '', chip: '', ownership: '', emergency: '', page: 1, total: 0, pages: 1 };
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
    if (view.ownership) f.ownership = view.ownership;
    if (view.emergency) f.emergency = view.emergency;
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
          hint: h.active === false ? 'switched off' : h.login_state === 'ACTIVE' ? 'receives cases' : h.has_login ? 'login waiting' : h.location_ok ? 'no login yet' : 'location to verify', act: function () { details(h.hospital_id); } };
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
    paintFilter();
    if (page) $('#dirRows').classList.add('is-loading');
    return GH.api('/admin/directory?limit=' + PER_PAGE + '&page=' + view.page + '&' + query(f)).then(function (b) {
      if (mine !== asked) return;
      rows = b.hospitals || []; view.total = b.total; view.pages = b.pages; view.page = b.page;
      paintRows(true); paintBulk(); paintPager();
    }).catch(function (e) {
      if (mine === asked) { $('#dirRows').classList.remove('is-loading'); $('#dirRows').innerHTML = '<li class="hcards-empty">' + esc(e.message) + '</li>'; }
    });
  }
  /* How a hospital is, in one word, one colour and three steps:
     a location that can be trusted, a login, a desk that takes cases. */
  function status(h) {
    if (h.active === false) return ['off', 'Switched off', 'Never offered a case.'];
    if (h.login_state === 'ACTIVE') return h.location_ok ? ['live', 'Receiving cases', 'Its ER desk is offered nearby cases.'] : ['check', 'Receiving, place unsure', 'Its ER desk works, but distances to it may be wrong.'];
    if (h.has_login) return ['wait', { PENDING: 'Waiting for activation', EXPIRED: 'Activation code expired', LOCKED: 'Login locked', DISABLED: 'Login disabled', MUST_CHANGE: 'Must set a password' }[h.login_state] || 'Login waiting', 'It cannot take cases until it can sign in.'];
    return h.location_ok ? ['known', 'No login yet', h.contact ? 'Crews can phone it ahead.' : 'Listed, but with no phone number.'] : ['check', 'Location to verify', 'The pin is an estimate.'];
  }
  function whereFrom(h) {
    if (h.location_ok) return h.coord_source === 'confirmed' ? 'Confirmed by an administrator' : 'As listed in the national directory';
    return { pincode: 'Only its PIN code area is known', district: 'Only its district is known', listed: 'Many hospitals share this listed point' }[h.coord_source] || 'Not known yet';
  }
  var IC = {
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3"/>', power: '<path d="M12 3v9"/><path d="M6.5 7a8 8 0 1 0 11 0"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', open: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    map: '<path d="m9 4-6 3v13l6-3 6 3 6-3V4l-6 3z"/><path d="M9 4v13M15 7v13"/>', down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', tick: '<path d="m5 12 5 5 9-10"/>', cross: '<path d="M12 5v14M5 12h14"/>', copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>',
  };
  function icon(k) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + IC[k] + '</svg>'; }
  function track(h) {
    var on = h.active !== false, s = [[h.location_ok, 'Place'], [h.login_state === 'ACTIVE', 'Login'], [on && h.login_state === 'ACTIVE' && h.location_ok, 'Ready']];
    return '<span class="hc-track" aria-hidden="true">' + s.map(function (x) { return '<i class="' + (x[0] ? 'is-done' : '') + '"><em>' + x[1] + '</em></i>'; }).join('') + '</span>';
  }
  function hue(text) { var t = 0; for (var i = 0; i < text.length; i++) t = (t * 31 + text.charCodeAt(i)) % 360; return t; }
  function card(h, i) {
    var st = status(h), id = h.hospital_id;
    return '<li class="hc t-' + st[0] + (ticked[id] ? ' is-ticked' : '') + '" data-id="' + id + '" style="--i:' + Math.min(i, 14) + ';--h:' + hue(h.name) + '">' +
      '<label class="hc-tick"><input type="checkbox" data-tick="' + id + '"' + (ticked[id] ? ' checked' : '') + ' aria-label="Tick ' + esc(h.name) + '"><span aria-hidden="true">' + esc(GH.initials(h.name.replace(/[^\p{L}\p{N} ]+/gu, ' ').trim())) + '</span></label>' +
      '<button type="button" class="hc-open" data-open="' + id + '"><b>' + esc(h.name) + '</b><span class="hc-place">' + icon('pin') + '<span>' + esc([h.district, h.state].filter(Boolean).join(', ') || 'Place not given') + '</span></span></button>' +
      '<button type="button" class="hc-more" data-more="' + id + '" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ' + esc(h.name) + '"><i></i><i></i><i></i></button>' +
      '<div class="hc-how"><span class="hc-state"><i></i>' + esc(st[1]) + '</span>' + track(h) + '</div>' +
      '<div class="hc-tags"><span>' + esc(h.ownership || 'Owner not known') + '</span>' + (h.emergency_likely ? '<span>Emergencies</span>' : '<span class="is-dim">Emergencies unlikely</span>') + (h.contact ? '' : '<span class="is-dim">No phone</span>') + '</div></li>';
  }
  function paintRows(fresh) {
    var box = $('#dirRows');
    box.classList.remove('is-loading');
    box.classList.toggle('is-fresh', !!fresh);
    box.innerHTML = rows.map(card).join('') || '<li class="hcards-empty"><b>No hospital matches</b><span>Clear the search or filters. If it really is missing, add it.</span><button type="button" class="c-btn c-btn-primary" data-add>＋ Add a hospital</button></li>';
  }
  function paintPager() {
    var from = view.total ? (view.page - 1) * PER_PAGE + 1 : 0, to = Math.min(view.total, view.page * PER_PAGE);
    $('#dirFound').textContent = plural(view.total);
    $('#dirPager').innerHTML = '<span>' + n(from) + '–' + n(to) + ' of ' + n(view.total) + '</span>' + (view.pages > 1 ?
      '<div><button type="button" class="c-btn c-btn-quiet" data-page="' + (view.page - 1) + '"' + (view.page <= 1 ? ' disabled' : '') + '>Previous</button>' +
      '<label>Page <input id="dirPage" type="number" min="1" max="' + view.pages + '" value="' + view.page + '"> of ' + n(view.pages) + '</label>' +
      '<button type="button" class="c-btn c-btn-quiet" data-page="' + (view.page + 1) + '"' + (view.page >= view.pages ? ' disabled' : '') + '>Next</button></div>' : '');
  }

  /* ── many at once ──────────────────────────────────────────────────── */
  function tickedIds() { return Object.keys(ticked).map(Number); }
  function paintBulk() {
    var t = tickedIds().length, box = $('#dirBulk');
    box.classList.toggle('is-up', t > 0);
    if (!t) { box.innerHTML = ''; return; }
    box.innerHTML = '<b>' + n(t) + ' ticked</b><button type="button" data-bulk="page">Tick this page</button><button type="button" data-bulk="logins">Create logins</button><button type="button" data-bulk="enable">Switch on</button>' +
      '<button type="button" class="danger" data-bulk="disable">Switch off</button><button type="button" class="quiet" data-bulk="clear" aria-label="Untick all">×</button>';
  }
  function bulk(action, btn) {
    if (action === 'clear') { ticked = {}; paintRows(); paintBulk(); return; }
    if (action === 'page') { rows.forEach(function (h) { ticked[h.hospital_id] = true; }); paintRows(); paintBulk(); return; }
    var ids = tickedIds(), size = ids.length || view.total;
    if (!size) { GH.toast('No hospital in this list.'); return; }
    var body = ids.length ? { ids: ids } : { filter: filters(), expect: view.total };
    var label = ids.length ? 'the ' + plural(size) + ' you ticked' : 'the ' + plural(size) + ' listed for ' + place();
    if (action === 'logins') {
      if (btn) btn.disabled = true;
      window.GHAdmin.bulkCreate(body, label).then(function (done) { if (btn) btn.disabled = false; if (done) { ticked = {}; reload(); } });
      return;
    }
    var on = action === 'enable';
    if (!window.confirm((on ? 'Switch on ' : 'Switch off ') + label + '?\n\n' + (on ? 'Those with a working login can be offered cases again.' : 'No new case is offered to them, and crews are not told to phone them. Logins stay as they are.'))) return;
    if (btn) btn.disabled = true;
    GH.api('/admin/directory/bulk', { method: 'POST', body: Object.assign({ action: action }, body), timeoutMs: 60000 }).then(function (b) {
      GH.toast(plural(b.changed) + (on ? ' switched on' : ' switched off') + (b.unchanged ? ', ' + n(b.unchanged) + ' already ' + (on ? 'on' : 'off') : ''));
      ticked = {}; reload(); window.GHAdmin.loadCoverage();
    }).catch(function (e) { GH.toast(e.message); if (btn) btn.disabled = false; if (e.reason === 'LIST_CHANGED') reload(); });
  }

  /* ── the options box: small, next to what it belongs to ──────────────── */
  var popFor = null, popActs = [];
  function item(ic, label, hint, act, cls) { popActs.push(act); return '<button type="button" role="menuitem" class="pop-item' + (cls ? ' ' + cls : '') + '" data-pop="' + (popActs.length - 1) + '"><i>' + icon(ic) + '</i><span><b>' + esc(label) + '</b>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</span></button>'; }
  function openPop(btn, build) {
    var again = popFor === btn; closePop(); if (again) return;
    var p = $('#pop'); popActs = []; popFor = btn;
    p.innerHTML = build(); p.hidden = false; btn.setAttribute('aria-expanded', 'true');
    var r = btn.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight, up = r.bottom + h + 14 > innerHeight && r.top - h - 14 > 0;
    var left = Math.min(Math.max(12, r.right - w), innerWidth - w - 12);
    p.style.left = left + 'px'; p.style.top = (up ? r.top - h - 8 : Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8))) + 'px';
    p.style.setProperty('--from', (r.left + r.width / 2 - left) + 'px ' + (up ? '100%' : '0'));
    p.classList.remove('is-in'); void p.offsetWidth; p.classList.add('is-in');
    var first = $('button', p); if (first) first.focus({ preventScroll: true });
  }
  function closePop(back) {
    if (!popFor) return;
    popFor.setAttribute('aria-expanded', 'false'); if (back) popFor.focus({ preventScroll: true });
    popFor = null; $('#pop').hidden = true;
  }
  function rowOf(id) { return rows.filter(function (h) { return h.hospital_id === Number(id); })[0]; }
  function mapsLink(h) { return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([h.name, h.address, h.district, h.state].filter(Boolean).join(', ')); }
  function loginAct(h) { return function () { closeDetails(); if (h.has_login) window.GHAdmin.openLogin(h.hospital_id); else window.GHAdmin.createLoginFor(h); }; }
  function cardMenu(h) {
    var off = h.active === false;
    return '<p class="pop-title">' + esc(h.name) + '</p>' +
      item('open', 'Open', 'Where it is, how it is', function () { details(h.hospital_id); }) +
      item('pin', h.location_ok ? 'Move the pin' : 'Fix the location', h.location_ok ? whereFrom(h) : 'Put the pin on the hospital', function () { manage(h.hospital_id); }) +
      (h.has_login || !off ? item('key', h.has_login ? 'Login options' : 'Create a login', h.has_login ? 'Password, code, time-out, logo' : 'A one-time code for its ER desk', loginAct(h)) : '') +
      (h.contact ? item('copy', 'Copy the phone number', h.contact, function () { copy(h.contact); }) : '') +
      item('map', 'Look it up on Google Maps', '', function () { window.open(mapsLink(h), '_blank', 'noopener'); }) +
      item('power', off ? 'Switch on' : 'Switch off', off ? 'It can be offered cases again' : 'It is never offered a case', function () { switchOne(h); }, off ? '' : 'danger');
  }
  function moreMenu() {
    var all = view.total, where = place();
    return '<p class="pop-title">' + esc(where) + ' · ' + plural(all) + ' in this list</p>' +
      item('down', 'Download this list', 'A spreadsheet, with the filters you set', function () { window.GHAdmin.saveCsv($('#dirMore'), 'directory.csv?' + query(filters()), 'goldenhour-hospitals.csv'); }) +
      (!view.state && !Object.keys(filters()).length ? '<p class="pop-note">Choose a state, search or filter first to change a whole list at once.</p>' : item('key', 'Create logins for all of them', 'A one-time code each, up to 500 at a time', function () { ticked = {}; bulk('logins', null); }) +
      item('power', 'Switch all of them on', '', function () { ticked = {}; bulk('enable', null); }) +
      item('power', 'Switch all of them off', 'Asks you first', function () { ticked = {}; bulk('disable', null); }, 'danger'));
  }
  var OWNERS = [['', 'Anyone'], ['government', 'Government'], ['private', 'Private'], ['trust', 'Trust'], ['unknown', 'Not known']], EMERG = [['', 'All'], ['1', 'Yes'], ['0', 'Probably not']];
  function filterMenu() {
    var set = function (key, options) { return '<div class="pop-pills">' + options.map(function (o) { return '<button type="button" data-set="' + key + '" data-value="' + o[0] + '" aria-pressed="' + (view[key] === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>'; };
    return '<p class="pop-title">Run by</p>' + set('ownership', OWNERS) + '<p class="pop-title">Takes emergencies</p>' + set('emergency', EMERG) +
      '<div class="pop-foot"><button type="button" class="c-btn-link" data-set="clear">Clear everything</button></div>';
  }
  function paintFilter() { var k = (view.ownership ? 1 : 0) + (view.emergency ? 1 : 0); $('#dirFilter').textContent = 'Filters' + (k ? ' · ' + k : ''); $('#dirFilter').classList.toggle('is-on', k > 0); }
  function copy(text) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { GH.toast('Copied ' + text); }, function () { GH.toast('Copy failed. The number is ' + text); });
    else GH.toast(text, 8000);
  }

  /* ── one hospital's panel: where it is, how it is, what to do ──────────── */
  var hdMap = null, hdPin = null, shown = null, hdOpener = null;
  function step(ok, title, hint, act, label) {
    var b = '';
    if (act) { popActs2.push(act); b = '<button type="button" class="c-btn-link" data-do="' + (popActs2.length - 1) + '">' + esc(label) + '</button>'; }
    return '<li class="' + (ok ? 'is-ok' : 'is-todo') + '"><i>' + (ok ? icon('tick') : '') + '</i><span><b>' + esc(title) + '</b><small>' + esc(hint) + '</small></span>' + b + '</li>';
  }
  var popActs2 = [];
  function details(id) {
    if ($('#hdBack').hidden) hdOpener = document.activeElement;
    GH.api('/admin/directory/' + id).then(function (b) { paintDetails(b.hospital, b.desk_location); }).catch(function (e) { GH.toast(e.message); });
  }
  function paintDetails(h, desk) {
    var st = status(h), off = h.active === false, ready = !off && h.location_ok && h.login_state === 'ACTIVE';
    shown = h; popActs2 = [];
    var fact = function (k, v) { return v ? '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>' : ''; };
    $('#hdBody').innerHTML = '<span class="hc-state t-' + st[0] + '"><i></i>' + esc(st[1]) + '</span><h2 id="hdName">' + esc(h.name) + '</h2><p class="sub">' + esc(st[2]) + '</p>' +
      '<section><h3>Where it is</h3><dl class="hd-facts">' + fact('Address', h.address) + fact('District', h.district) + fact('State', h.state) + fact('PIN code', h.pincode) + fact('Location', whereFrom(h)) +
        (h.lat != null && h.location_ok ? fact('Position', Number(h.lat).toFixed(5) + ', ' + Number(h.lng).toFixed(5)) : '') + '</dl></section>' +
      '<section><h3>How it is</h3><ul class="hd-steps">' +
        step(h.location_ok, 'Place on the map', h.location_ok ? whereFrom(h) : 'An estimate. Ambulances would see the wrong distance.', function () { closeDetails(true); showForm(h, desk); }, h.location_ok ? 'Move' : 'Fix it') +
        step(!!h.contact, 'Phone number', h.contact || 'None listed', function () { if (h.contact) copy(h.contact); else { closeDetails(true); showForm(h, desk); } }, h.contact ? 'Copy' : 'Add') +
        step(h.login_state === 'ACTIVE', 'ER desk login', h.login_state === 'ACTIVE' ? 'Working' : h.has_login ? status(Object.assign({}, h, { active: true, location_ok: true }))[1] : 'None yet', off && !h.has_login ? null : loginAct(h), h.has_login ? 'Options' : 'Create') +
        step(!off, off ? 'Switched off' : 'Switched on', off ? 'Never offered a case' : ready ? 'Offered nearby cases' : 'Offered cases once its ER desk signs in', function () { switchOne(h); }, off ? 'Switch on' : 'Switch off') +
      '</ul></section><section><h3>About</h3><dl class="hd-facts">' + fact('Run by', h.ownership || 'Not known') + fact('Emergencies', h.emergency_likely ? 'Yes' : 'Probably not') + fact('Medicine', h.medicine_system) + fact('Type', h.category || h.type) + fact('GoldenHour ID', String(h.hospital_id)) + '</dl></section>' +
      '<div class="hd-acts"><button type="button" class="c-btn c-btn-primary" data-edit>Edit details</button><a class="c-btn c-btn-quiet" target="_blank" rel="noopener noreferrer" href="' + esc(mapsLink(h)) + '">Google Maps</a></div>';
    $('#hdBody')._desk = desk;
    var back = $('#hdBack'), was = back.hidden;
    back.hidden = false; $('.hd').scrollTop = 0;
    if (was) { back.classList.remove('is-in'); void back.offsetWidth; back.classList.add('is-in'); $('#hdClose').focus({ preventScroll: true }); }
    $('#hdMap').hidden = h.lat == null;
    if (!GH.maps.available() || h.lat == null) return;
    if (!hdMap) hdMap = GH.maps.create($('#hdMap'), { zoom: 13, zoomControl: false });
    if (hdPin) hdPin.remove();
    hdPin = window.L.marker([h.lat, h.lng], { icon: GH.maps.icons.hospital(true), keyboard: false }).addTo(hdMap);
    hdMap.setView([h.lat, h.lng], h.location_ok ? 15 : 11, { animate: false });
    setTimeout(function () { hdMap.invalidateSize(); hdMap.setView([h.lat, h.lng], h.location_ok ? 15 : 11, { animate: false }); }, 60);
  }
  function closeDetails(quiet) {
    var back = $('#hdBack'); if (back.hidden) return;
    back.hidden = true; shown = null;
    if (!quiet && hdOpener && document.contains(hdOpener)) hdOpener.focus({ preventScroll: true });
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
  /* A login needs a confirmed place: the pin first, then `next(hospital)`. */
  var afterPlace = null;
  function placeFirst(id, next) {
    opener = document.activeElement;
    GH.api('/admin/directory/' + id).then(function (b) {
      showForm(b.hospital, b.desk_location); afterPlace = next;
      $('#dfWhere').textContent = 'Before this hospital gets a login, put the pin on the building and tick the box below. Its present place is an estimate.';
      $('#dfLogin').hidden = true;
    }).catch(function (e) { GH.toast(e.message); });
  }
  function showForm(h, desk) {
    editing = h; afterPlace = null; opener = opener || document.activeElement;
    $('#dirFormTitle').textContent = h ? h.name : 'Add a hospital';
    $('#dirFormSub').textContent = h ? 'ID ' + h.hospital_id + (h.address ? ' · ' + h.address : '') : 'All 29,844 hospitals in the national list are here already. Add one only if it is missing.';
    var states = tree.map(function (s) { return s.name; }).concat(extraStates);
    /* Opened from another screen, the list of states may not be here yet. */
    if (h && h.state && states.indexOf(h.state) === -1) states.push(h.state);
    states.sort();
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
    $('#dfSteps').hidden = !!h; $('#dfSame').innerHTML = '';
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
    $('#dirBack').hidden = true; editing = null; afterPlace = null;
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
    if (afterPlace && !(body.lat != null)) return fail('Put the pin on the hospital and tick that you have checked it.');
    if (h && !Object.keys(body).length) { closeForm(); return; }
    var next = afterPlace;
    $('#dfSave').disabled = true;
    GH.api('/admin/directory' + (h ? '/' + h.hospital_id : ''), { method: h ? 'PUT' : 'POST', body: body }).then(function (b) {
      GH.toast(b.hospital.name + (h ? ' saved' : ' added'));
      closeForm();
      if (!h) { view.state = b.hospital.state; view.district = b.hospital.district; view.chip = ''; $('#dirSearch').value = b.hospital.name; view.page = 1; }
      reload(); window.GHAdmin.loadCoverage();
      if (next && b.hospital) next(b.hospital);
    }).catch(function (e2) { fail(e2.message); $('#dfSave').disabled = false; });
  }
  function switchOne(h) {
    var on = h.active === false;
    if (!on && !window.confirm('Switch off ' + h.name + '? No new case will be offered to it. Its login stays as it is.')) return;
    GH.api('/admin/directory/' + h.hospital_id + '/' + (on ? 'enable' : 'disable'), { method: 'POST', body: {} })
      .then(function () { GH.toast(h.name + (on ? ' switched on' : ' switched off')); if (editing) closeForm(); if (shown) details(h.hospital_id); reload(); window.GHAdmin.loadCoverage(); })
      .catch(function (e) { GH.toast(e.message); });
  }

  /* Adding: is it here already? The national list has nearly all of them. */
  var sameTimer = null, sameAsked = 0;
  function lookForSame() {
    var q = $('#dfName').value.trim(), box = $('#dfSame'), mine = ++sameAsked;
    clearTimeout(sameTimer);
    if (editing || q.length < 4) { box.innerHTML = ''; return; }
    sameTimer = setTimeout(function () {
      GH.api('/admin/directory?limit=4&q=' + encodeURIComponent(q) + ($('#dfState').value ? '&state=' + encodeURIComponent($('#dfState').value) : '')).then(function (b) {
        if (mine !== sameAsked) return;
        box.innerHTML = b.total ? '<b>Already on GoldenHour?</b>' + b.hospitals.map(function (h) { return '<button type="button" data-same="' + h.hospital_id + '"><span>' + esc(h.name) + '</span><small>' + esc([h.district, h.state].filter(Boolean).join(', ')) + '</small></button>'; }).join('') + (b.total > 4 ? '<small>and ' + n(b.total - 4) + ' more</small>' : '')
          : '<small class="is-new">Not here yet. Carry on.</small>';
      }).catch(function () {});
    }, 300);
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
  function clearAll() { $('#dirSearch').value = ''; view.ownership = ''; view.emergency = ''; view.chip = ''; paintPlace(); if (!view.district) paintMap(); load(1); }
  $('#dirRows').addEventListener('click', function (e) {
    var open = e.target.closest('[data-open]'), more = e.target.closest('[data-more]');
    if (open) details(open.dataset.open);
    else if (more) openPop(more, function () { return cardMenu(rowOf(more.dataset.more)); });
    else if (e.target.closest('[data-add]')) showForm(null, null);
    else if (!e.target.closest('.hc-tick') && e.target.closest('.hc')) details(e.target.closest('.hc').dataset.id);
  });
  $('#dirRows').addEventListener('change', function (e) {
    var id = e.target.dataset.tick; if (!id) return;
    if (e.target.checked) ticked[id] = true; else delete ticked[id];
    e.target.closest('.hc').classList.toggle('is-ticked', e.target.checked); paintBulk();
  });
  $('#dirMore').addEventListener('click', function () { openPop(this, moreMenu); });
  $('#dirFilter').addEventListener('click', function () { openPop(this, filterMenu); });
  $('#pop').addEventListener('click', function (e) {
    var it = e.target.closest('[data-pop]'), set = e.target.closest('[data-set]');
    if (it) { var act = popActs[Number(it.dataset.pop)]; closePop(true); act(); }
    else if (set && set.dataset.set === 'clear') { closePop(true); clearAll(); }
    else if (set) { view[set.dataset.set] = set.dataset.value; GH.$$('[data-set="' + set.dataset.set + '"]', $('#pop')).forEach(function (b) { b.setAttribute('aria-pressed', String(b === set)); }); load(1); }
  });
  $('#pop').addEventListener('keydown', function (e) {
    var all = GH.$$('button', this), at = all.indexOf(document.activeElement), to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? at - 1 : null;
    if (to !== null) { e.preventDefault(); all[(to + all.length) % all.length].focus(); }
    if (e.key === 'Tab') closePop();
  });
  document.addEventListener('pointerdown', function (e) { if (popFor && !e.target.closest('#pop') && !popFor.contains(e.target)) closePop(); });
  window.addEventListener('scroll', function (e) { if (popFor && !(e.target.closest && e.target.closest('#pop'))) closePop(); }, true);
  window.addEventListener('resize', function () { closePop(); });
  $('#hdBody').addEventListener('click', function (e) {
    var d = e.target.closest('[data-do]');
    if (d) popActs2[Number(d.dataset.do)]();
    else if (e.target.closest('[data-edit]')) { var h = shown, desk = this._desk; closeDetails(true); showForm(h, desk); }
  });
  $('#hdClose').addEventListener('click', function () { closeDetails(); });
  $('#hdBack').addEventListener('click', function (e) { if (e.target.id === 'hdBack') closeDetails(); });
  $('#dfName').addEventListener('input', lookForSame);
  $('#dfSame').addEventListener('click', function (e) { var b = e.target.closest('[data-same]'); if (b) { closeForm(); details(b.dataset.same); } });
  $('#dirBulk').addEventListener('click', function (e) { var b = e.target.closest('[data-bulk]'); if (b) bulk(b.dataset.bulk, b); });
  $('#dirPager').addEventListener('click', function (e) { var b = e.target.closest('[data-page]'); if (b) turn(b.dataset.page); });
  $('#dirPager').addEventListener('change', function (e) { if (e.target.id === 'dirPage') turn(e.target.value); });
  function turn(p) { load(Math.min(Math.max(Math.floor(Number(p)) || 1, 1), view.pages)).then(function () { $('.dir-main').scrollIntoView({ block: 'start' }); }); }
  $('#dirAdd').addEventListener('click', function () { opener = this; showForm(null, null); });
  $('#dirForm').addEventListener('submit', save);
  $('#dirClose').addEventListener('click', closeForm);
  $('#dirBack').addEventListener('click', function (e) { if (e.target.id === 'dirBack') closeForm(); });
  document.addEventListener('keydown', function (e) { if (e.key !== 'Escape') return; if (popFor) closePop(true); else if (!$('#dirBack').hidden) closeForm(); else closeDetails(); });
  $('#dfState').addEventListener('change', function () { districtsOf(this.value); lookForSame(); });
  $('#dfLogin').addEventListener('click', function () { var h = editing; closeForm(); window.GHAdmin.createLoginFor(h); });
  $('#dfSwitch').addEventListener('click', function () { switchOne(editing); });
  ['#dfLat', '#dfLng'].forEach(function (sel) {
    $(sel).addEventListener('change', function () {
      var a = $('#dfLat').value.trim(), b = $('#dfLng').value.trim(), la = Number(a), ln = Number(b);
      if (a && b && isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) setPoint(la, ln, { typed: true });
      else setPoint(null, null, { typed: true });
    });
  });

  window.GHDirectory = { reload: reload, placeFirst: placeFirst, openPop: openPop, item: item };
})();
