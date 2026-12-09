/* Green corridor — public live view of one ambulance (no patient details). */
(function () {
  'use strict';
  var token = new URLSearchParams(location.search).get('t') || '';
  var API = location.origin + '/api/v1/corridor/' + encodeURIComponent(token);
  var cfg = window.GH_DESK_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var map = null, amb = null, hosp = null, routeLine = null, trail = null, fitted = false, timer = null;
  function initMap() {
    if (map || !window.L || !cfg.MAP_TILE_URL) return;
    map = L.map('corMap', { zoomControl: true, attributionControl: true });
    L.tileLayer(cfg.MAP_TILE_URL, { maxZoom: 19, attribution: cfg.MAP_ATTRIBUTION || '', referrerPolicy: cfg.MAP_TILE_REFERRER_POLICY || 'strict-origin-when-cross-origin' }).addTo(map);
    map.setView([12.9716, 77.5946], 13);
  }
  function fallback(text) { var f = $('corFallback'); f.hidden = !text; f.textContent = text || ''; }
  function paint(v) {
    var a = v.ambulance || {};
    var unit = (a.registration || 'Ambulance') + (a.unit_name ? ' · ' + a.unit_name : '');
    if (v.status !== 'EN_ROUTE') {
      document.body.classList.add('is-ended');
      $('corTitle').textContent = v.status === 'ARRIVED' ? 'The ambulance has arrived' : 'This trip has ended';
      $('corSub').textContent = unit + (v.destination ? ' · ' + v.destination.name : '');
      $('corEta').textContent = '✓';
      $('corNote').textContent = 'Thank you. The corridor can be released.';
      clearInterval(timer);
    } else {
      $('corTitle').textContent = (v.priority === 'RED' ? 'Critical patient · ' : '') + 'Ambulance ' + (a.registration || '');
      $('corSub').textContent = (a.unit_name ? a.unit_name + ' · ' : '') + 'to ' + (v.destination ? v.destination.name : 'hospital') + (v.distance_km != null ? ' · ' + v.distance_km + ' km' : '');
      $('corEta').textContent = v.eta_minutes != null ? String(v.eta_minutes) : '—';
    }
    document.title = (v.status === 'EN_ROUTE' ? 'Green corridor · ' : 'Arrived · ') + (a.registration || 'Ambulance');
    initMap();
    if (!map) { fallback(v.position ? 'Ambulance at ' + v.position.lat.toFixed(5) + ', ' + v.position.lng.toFixed(5) : 'Waiting for the ambulance’s GPS.'); return; }
    fallback('');
    var pts = [];
    if (v.destination) {
      var hp = [v.destination.lat, v.destination.lng];
      if (!hosp) hosp = L.marker(hp, { icon: L.divIcon({ className: '', html: '<div class="cor-hosp">H</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map).bindTooltip(v.destination.name);
      pts.push(hp);
    }
    if (v.route && v.route.geometry && v.route.geometry.length > 1) {
      if (routeLine) routeLine.setLatLngs(v.route.geometry); else routeLine = L.polyline(v.route.geometry, { color: '#0f7a3a', weight: 7, opacity: .85 }).addTo(map);
    }
    if (v.track && v.track.length > 1) {
      if (trail) trail.setLatLngs(v.track); else trail = L.polyline(v.track, { color: '#c62828', weight: 3, opacity: .6, dashArray: '4 6' }).addTo(map);
    }
    if (v.position) {
      var p = [v.position.lat, v.position.lng];
      if (amb) amb.setLatLng(p); else amb = L.marker(p, { icon: L.divIcon({ className: '', html: '<div class="cor-amb"></div>', iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 1000 }).addTo(map).bindTooltip('Ambulance');
      pts.push(p);
    }
    if (!fitted && pts.length) { if (pts.length === 1) map.setView(pts[0], 15); else map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 16 }); fitted = true; }
  }
  function tick() {
    fetch(API, { cache: 'no-store' }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (x) {
        if (!x.ok) { document.body.classList.add('is-ended'); $('corTitle').textContent = 'Link ended'; $('corSub').textContent = (x.b && x.b.message) || 'This green-corridor link has ended.'; $('corEta').textContent = '—'; fallback('This link has ended or is not valid.'); clearInterval(timer); return; }
        paint(x.b);
      }).catch(function () { $('corSub').textContent = 'No connection — retrying…'; });
  }
  if (!token) { $('corTitle').textContent = 'No link'; $('corSub').textContent = 'Open the link from the message you received.'; fallback('Open the link from the message you received.'); return; }
  tick(); timer = setInterval(tick, 5000);
})();
