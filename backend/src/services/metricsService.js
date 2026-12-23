/* ============================================================================
   Pilot metrics: one row per case, and a summary, for the administrator to
   export (admin console → Pilot metrics, or GET /api/v1/admin/metrics[.csv]).

   Built from the case records (broadcasts) and the case event log
   (case_events / auditService). De-identified on purpose: no patient name,
   notes, photos or coordinates leave the server here — only timings,
   counts and categories, which is what a pilot evaluation needs:

     time to accept      alert sent → first hospital accepts
     accept → arrival    how much warning the ER actually had
     ETA accuracy        road-route ETA at acceptance vs actual arrival, and
                         the crew's typed ETA vs actual
     GPS coverage        fixes received, share that were approximate (>200 m)
     outcome             accepted, arrived, expired, cancelled, declines
   ========================================================================== */
'use strict';
const audit = require('./auditService');
const { getStore } = require('../store');
const { currentPriority } = require('./triage');

const APPROX_M = 200;
const COLUMNS = [
  'case_code', 'created_at', 'priority', 'case_category', 'status', 'ambulance', 'ambulance_unit', 'origin_source',
  'hospitals_offered', 'declines', 'accepted_hospital_id', 'accepted_hospital', 'accepted_at', 'seconds_to_accept',
  'arrived_at', 'minutes_accept_to_arrival', 'crew_eta_minutes', 'route_eta_minutes', 'route_km',
  'eta_error_minutes', 'crew_eta_error_minutes', 'gps_fixes', 'gps_approx_pct', 'delays_reported', 'patient_updates', 'age_band',
  'offload_minutes', 'deteriorated', 'screen_result', 'capability_matched', 'messages', 'teams_activated',
  'outcome', 'screen_confirmed', 'final_category', 'handover_signed',
];
/* Ambulance offload: arrival at the hospital → patient handed over. The
   common standard (e.g. California) is 90 % within 30 minutes. */
const OFFLOAD_STANDARD_MIN = 30;

const round1 = x => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
function ageBand(age) {
  const a = Number(age);
  if (!Number.isFinite(a)) return null;
  if (a < 1) return '<1'; if (a < 13) return '1-12'; if (a < 18) return '13-17'; if (a < 40) return '18-39';
  if (a < 65) return '40-64'; return '65+';
}

function rowFor(r, evts) {
  const of = type => evts.filter(e => e.event_type === type);
  const first = type => evts.find(e => e.event_type === type) || null;
  const accepted = first('ACCEPTED'), arrived = first('ARRIVED'), planned = first('ROUTE_PLANNED');
  const winner = r.accepted_hospital_id ? (r.targets || []).find(t => Number(t.hospital_id) === Number(r.accepted_hospital_id)) : null;
  const acceptedAt = r.accepted_at ? new Date(r.accepted_at).getTime() : null;
  const arrivedAt = r.arrived_at ? new Date(r.arrived_at).getTime() : null;
  const minutesToArrive = acceptedAt && arrivedAt ? (arrivedAt - acceptedAt) / 60000 : null;
  const routeEta = planned && planned.event_data && planned.event_data.duration_s != null ? planned.event_data.duration_s / 60 : null;
  /* The route is planned a little after acceptance, from wherever the
     ambulance was then: compare it with the time from that moment. */
  const plannedAt = planned ? new Date(planned.performed_at).getTime() : null;
  const etaError = routeEta != null && plannedAt && arrivedAt ? (arrivedAt - plannedAt) / 60000 - routeEta : null;
  const crewEta = r.eta_minutes != null && r.eta_minutes !== '' ? Number(r.eta_minutes) : null;
  const fixes = of('POSITION');
  const approx = fixes.filter(e => Number(e.event_data && e.event_data.accuracy_m) > APPROX_M).length;
  const patient = r.patient || {};
  return {
    case_code: r.case_code,
    created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
    priority: currentPriority(r),
    case_category: r.case_category || null,
    status: r.status,
    ambulance: (r.ambulance && r.ambulance.registration) || r.ambulance_id || null,
    ambulance_unit: (r.ambulance && r.ambulance.unit_name) || null,
    origin_source: (r.origin && r.origin.source) || null,
    hospitals_offered: (r.targets || []).length,
    declines: Math.max(of('DECLINED').length, (r.targets || []).filter(t => t.status === 'DECLINED').length),
    accepted_hospital_id: r.accepted_hospital_id || null,
    accepted_hospital: winner ? winner.name : null,
    accepted_at: acceptedAt ? new Date(acceptedAt).toISOString() : null,
    seconds_to_accept: accepted && accepted.event_data && accepted.event_data.seconds_to_accept != null
      ? accepted.event_data.seconds_to_accept
      : (acceptedAt && r.created_at ? Math.round((acceptedAt - new Date(r.created_at).getTime()) / 1000) : null),
    arrived_at: arrivedAt ? new Date(arrivedAt).toISOString() : null,
    minutes_accept_to_arrival: round1(minutesToArrive),
    crew_eta_minutes: Number.isFinite(crewEta) ? crewEta : null,
    route_eta_minutes: round1(routeEta),
    route_km: planned && planned.event_data && planned.event_data.distance_m != null ? round1(planned.event_data.distance_m / 1000) : null,
    eta_error_minutes: round1(etaError),
    crew_eta_error_minutes: Number.isFinite(crewEta) && minutesToArrive != null ? round1(minutesToArrive - crewEta) : null,
    gps_fixes: fixes.length,
    gps_approx_pct: fixes.length ? Math.round((approx / fixes.length) * 100) : null,
    delays_reported: of('DELAY_REPORTED').length,
    patient_updates: of('PATIENT_UPDATED').length,
    age_band: ageBand(patient.age != null ? patient.age : r.age),
    offload_minutes: arrivedAt && r.handover_at ? round1((new Date(r.handover_at).getTime() - arrivedAt) / 60000) : null,
    deteriorated: !!r.deterioration,
    screen_result: r.screen && r.screen.result ? r.screen.result : null,
    capability_matched: r.capability_match ? !!r.capability_match.matched : null,
    messages: Array.isArray(r.messages) ? r.messages.length : 0,
    teams_activated: Array.isArray(r.teams) ? r.teams.map(t => t.team).join(' ') : '',
    /* v10: what happened next (recorded by the ER), and the signed handover. */
    outcome: r.outcome ? r.outcome.code : null,
    screen_confirmed: r.outcome ? r.outcome.screen_confirmed : null,
    final_category: r.outcome ? r.outcome.final_category : null,
    handover_signed: !!r.handover_pdf,
    _arrived: !!arrivedAt,
  };
}

function pct(arr, p) {
  const a = arr.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
}
function mean(arr) { const a = arr.filter(x => x != null && Number.isFinite(x)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; }

function summarise(rows) {
  const n = rows.length;
  const by = st => rows.filter(r => r.status === st).length;
  const accepted = rows.filter(r => r.accepted_at);
  const tta = accepted.map(r => r.seconds_to_accept);
  const lead = rows.map(r => r.minutes_accept_to_arrival);
  const etaErr = rows.map(r => r.eta_error_minutes);
  const crewErr = rows.map(r => r.crew_eta_error_minutes);
  const priorities = {};
  for (const r of rows) priorities[r.priority || 'NONE'] = (priorities[r.priority || 'NONE'] || 0) + 1;
  const withGps = rows.filter(r => r.accepted_at);
  return {
    cases: n,
    accepted: accepted.length, arrived: by('ARRIVED'), expired: by('EXPIRED'), cancelled: by('CANCELLED'), pending: by('PENDING'), en_route: by('ACCEPTED'),
    accept_rate_pct: n ? Math.round((accepted.length / n) * 100) : null,
    seconds_to_accept: { median: pct(tta, 50), p90: pct(tta, 90) },
    minutes_accept_to_arrival: { median: round1(pct(lead, 50)), p90: round1(pct(lead, 90)) },
    eta_error_minutes: { median: round1(pct(etaErr, 50)), mean_abs: round1(mean(etaErr.filter(x => x != null).map(Math.abs))), samples: etaErr.filter(x => x != null).length },
    crew_eta_error_minutes: { median: round1(pct(crewErr, 50)), mean_abs: round1(mean(crewErr.filter(x => x != null).map(Math.abs))), samples: crewErr.filter(x => x != null).length },
    gps: { cases_with_fixes: withGps.filter(r => r.gps_fixes > 0).length, of_accepted: withGps.length,
      median_approx_pct: pct(withGps.filter(r => r.gps_fixes > 0).map(r => r.gps_approx_pct), 50) },
    declines: rows.reduce((s, r) => s + r.declines, 0),
    delays_reported: rows.reduce((s, r) => s + r.delays_reported, 0),
    by_priority: priorities,
    offload_minutes: (() => { const o = rows.map(r => r.offload_minutes).filter(x => x != null);
      return { median: round1(pct(o, 50)), p90: round1(pct(o, 90)), samples: o.length,
        within_standard_pct: o.length ? Math.round((o.filter(x => x <= OFFLOAD_STANDARD_MIN).length / o.length) * 100) : null, standard_minutes: OFFLOAD_STANDARD_MIN }; })(),
    deteriorated: rows.filter(r => r.deteriorated).length,
    outcomes: (() => {
      const arrived = rows.filter(r => r._arrived), recorded = arrived.filter(r => r.outcome);
      const counts = {}; for (const r of recorded) counts[r.outcome] = (counts[r.outcome] || 0) + 1;
      const judged = rows.filter(r => r.screen_result && (r.screen_confirmed === 'yes' || r.screen_confirmed === 'no'));
      return { arrived: arrived.length, recorded: recorded.length,
        recorded_pct: arrived.length ? Math.round((recorded.length / arrived.length) * 100) : null, counts,
        screen_confirmed_pct: judged.length ? Math.round((judged.filter(r => r.screen_confirmed === 'yes').length / judged.length) * 100) : null,
        screen_judged: judged.length,
        handover_signed: rows.filter(r => r.handover_signed).length };
    })(),
  };
}

function parseDay(v, endOfDay) {
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (endOfDay) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/**
 * @param {{from?:string,to?:string,hospital_id?:number}} q  dates as YYYY-MM-DD (UTC), to inclusive
 */
async function load(q) {
  const to = parseDay(q.to, true) || new Date(Date.now() + 60000);
  const from = parseDay(q.from) || new Date(to.getTime() - 30 * 86400000);
  const store = getStore();
  const records = typeof store.listRange === 'function' ? await store.listRange(from, to) : (await store.listAll(5000))
    .filter(r => { const t = new Date(r.created_at).getTime(); return t >= from.getTime() && t < to.getTime(); });
  const byCase = new Map();
  for (const e of audit.caseEvents()) { if (!byCase.has(e.case_code)) byCase.set(e.case_code, []); byCase.get(e.case_code).push(e); }
  return { from, to, records, byCase };
}

/**
 * Per hospital, against the standards: how often it accepts what it is
 * offered, how fast, and how long ambulances wait to hand over.
 */
async function benchmarks(q = {}) {
  const { from, to, records, byCase } = await load(q);
  const per = new Map();
  const slot = (id, name) => { if (!per.has(id)) per.set(id, { hospital_id: id, name: name || ('Hospital #' + id), offered: 0, accepted: 0, declined: 0, tta: [], offload: [], lead: [], arrived: 0, outcomes: 0, signed: 0 }); return per.get(id); };
  for (const r of records) {
    const row = rowFor(r, byCase.get(r.case_code) || []);
    for (const t of r.targets || []) {
      const h = slot(Number(t.hospital_id), t.name); h.offered++;
      if (t.status === 'DECLINED') h.declined++;
    }
    if (r.accepted_hospital_id) {
      const w = (r.targets || []).find(t => Number(t.hospital_id) === Number(r.accepted_hospital_id)) || {};
      const h = slot(Number(r.accepted_hospital_id), w.name); h.accepted++;
      if (row.seconds_to_accept != null) h.tta.push(row.seconds_to_accept);
      if (row.offload_minutes != null) h.offload.push(row.offload_minutes);
      if (row.minutes_accept_to_arrival != null) h.lead.push(row.minutes_accept_to_arrival);
      if (row.arrived_at) h.arrived++;
      if (row.arrived_at && row.outcome) h.outcomes++;
      if (row.handover_signed) h.signed++;
    }
  }
  const hospitals = Array.from(per.values()).map(h => ({
    hospital_id: h.hospital_id, name: h.name, offered: h.offered, accepted: h.accepted, declined: h.declined, arrived: h.arrived,
    accept_rate_pct: h.offered ? Math.round((h.accepted / h.offered) * 100) : null,
    median_seconds_to_accept: pct(h.tta, 50),
    median_offload_minutes: round1(pct(h.offload, 50)), offload_samples: h.offload.length,
    offload_within_standard_pct: h.offload.length ? Math.round((h.offload.filter(x => x <= OFFLOAD_STANDARD_MIN).length / h.offload.length) * 100) : null,
    median_warning_minutes: round1(pct(h.lead, 50)),
    outcome_recorded_pct: h.arrived ? Math.round((h.outcomes / h.arrived) * 100) : null,
    handover_signed_pct: h.arrived ? Math.round((h.signed / h.arrived) * 100) : null,
  })).sort((a, b) => b.offered - a.offered);
  return { from: from.toISOString(), to: to.toISOString(), standard_minutes: OFFLOAD_STANDARD_MIN, hospitals };
}

async function build(q = {}) {
  const to = parseDay(q.to, true) || new Date(Date.now() + 60000);
  const from = parseDay(q.from) || new Date(to.getTime() - 30 * 86400000);
  const store = getStore();
  let records = typeof store.listRange === 'function' ? await store.listRange(from, to) : (await store.listAll(5000))
    .filter(r => { const t = new Date(r.created_at).getTime(); return t >= from.getTime() && t < to.getTime(); });
  if (q.hospital_id) {
    const hid = Number(q.hospital_id);
    records = records.filter(r => (r.targets || []).some(t => Number(t.hospital_id) === hid));
  }
  const events = audit.caseEvents();
  const byCase = new Map();
  for (const e of events) { if (!byCase.has(e.case_code)) byCase.set(e.case_code, []); byCase.get(e.case_code).push(e); }
  const rows = records.map(r => rowFor(r, byCase.get(r.case_code) || []))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return { from: from.toISOString(), to: to.toISOString(), hospital_id: q.hospital_id ? Number(q.hospital_id) : null,
    summary: summarise(rows), cases: rows.map(r => { const o = Object.assign({}, r); delete o._arrived; return o; }) };
}

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  /* Spreadsheet formula injection: a cell must not start with = + - @. */
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}
function toCsv(result) {
  const lines = [COLUMNS.join(',')];
  for (const r of result.cases) lines.push(COLUMNS.map(c => csvCell(r[c])).join(','));
  return lines.join('\r\n') + '\r\n';
}

module.exports = { build, benchmarks, toCsv, rowFor, summarise, COLUMNS, OFFLOAD_STANDARD_MIN };
