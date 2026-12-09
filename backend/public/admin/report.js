/* The weekly report for the district health officer: GET /api/v1/admin/report,
   laid out for A4. Opened from Benchmarks → Weekly report (admin session). */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var q = location.search.replace(/^\?/, '');
  function day(iso) { return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); }
  function tile(v, k, s) { return '<div class="rp-tile"><b>' + esc(v) + '</b><span>' + esc(k) + '</span>' + (s ? '<small>' + esc(s) + '</small>' : '') + '</div>'; }
  $('#rpPrint').addEventListener('click', function () { window.print(); });
  GH.api('/admin/report' + (q ? '?' + q : '')).then(function (r) {
    var s = r.summary || {}, o = s.offload_minutes || {};
    var end = new Date(Date.parse(r.to) - 1);
    $('#rpPeriod').textContent = day(r.from) + ' – ' + day(end.toISOString()) + ' · generated ' + new Date(r.generated_at).toLocaleString();
    $('#rpStd').textContent = r.standard_minutes || 30;
    $('#rpTiles').innerHTML = [
      tile(s.cases || 0, 'Alerts sent', (s.by_priority && s.by_priority.RED ? s.by_priority.RED + ' RED' : '')),
      tile(s.accept_rate_pct == null ? '—' : s.accept_rate_pct + '%', 'Accepted by a hospital', (s.accepted || 0) + ' accepted · ' + (s.expired || 0) + ' unanswered'),
      tile(s.seconds_to_accept && s.seconds_to_accept.median != null ? GH.secs(s.seconds_to_accept.median) : '—', 'Median time to accept', ''),
      tile(s.minutes_accept_to_arrival && s.minutes_accept_to_arrival.median != null ? s.minutes_accept_to_arrival.median + ' min' : '—', 'Median warning before arrival', ''),
      tile(o.median != null ? o.median + ' min' : '—', 'Median offload', (o.samples || 0) + ' handover' + (o.samples === 1 ? '' : 's')),
      tile(o.within_standard_pct != null ? o.within_standard_pct + '%' : '—', 'Offloads within ' + (o.standard_minutes || 30) + ' min', 'standard: 90 %'),
      tile(s.deteriorated || 0, 'Patients who got worse en route', 'alerted to the ER'),
      tile(s.arrived || 0, 'Patients delivered', ''),
      tile(s.outcomes && s.outcomes.recorded_pct != null ? s.outcomes.recorded_pct + '%' : '—', 'Arrivals with an ER outcome', s.outcomes ? s.outcomes.recorded + ' of ' + s.outcomes.arrived : ''),
      tile(s.outcomes ? s.outcomes.handover_signed : 0, 'Handovers signed by both sides', 'PDF kept with the case'),
    ].join('');
    $('#rpRows').innerHTML = (r.hospitals || []).map(function (h) {
      return '<tr><td>' + esc(h.name) + '</td><td>' + h.offered + '</td><td>' + h.accepted + '</td><td>' + (h.accept_rate_pct == null ? '—' : h.accept_rate_pct + '%') + '</td><td>' +
        (h.median_seconds_to_accept == null ? '—' : GH.secs(h.median_seconds_to_accept)) + '</td><td>' + (h.median_offload_minutes == null ? '—' : h.median_offload_minutes + ' min') + '</td><td class="' +
        (h.offload_within_standard_pct != null && h.offload_within_standard_pct < 90 ? 'bad' : '') + '">' + (h.offload_within_standard_pct == null ? '—' : h.offload_within_standard_pct + '%') + '</td><td>' +
        (h.outcome_recorded_pct == null ? '—' : h.outcome_recorded_pct + '%') + '</td><td>' + (h.handover_signed_pct == null ? '—' : h.handover_signed_pct + '%') + '</td></tr>';
    }).join('') || '<tr><td colspan="9">No cases in this period.</td></tr>';
    $('#rpDq').innerHTML = (r.data_quality || []).slice(0, 40).map(function (i) { return '<li class="' + esc(i.severity) + '">' + esc(i.text) + '</li>'; }).join('') || '<li>Nothing to fix.</li>';
    $('#rpFoot').textContent = 'GoldenHour · de-identified: timings, counts and categories only. No patient names, notes, photos or locations.';
  }).catch(function (e) {
    $('#rpPeriod').textContent = e.status === 401 ? 'Sign in to the admin console first, then open the report from Benchmarks.' : 'Report unavailable — ' + e.message;
  });
})();
