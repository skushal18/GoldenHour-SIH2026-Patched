'use strict';
/* ============================================================================
   Accountability report — who answered, who did not, and how fast.

   For a period: every hospital's response to the alerts it was offered
   (accepted, declined, let lapse with no answer, or taken by another
   hospital first), its median time to answer and the desk logins that
   answered; the cases nobody took (critical ones first) with what each
   hospital offered did; and each ambulance's cases. Any case opens as a
   plain-language timeline from the case log.

   De-identified like the pilot metrics: no patient names, notes, photos.
   ========================================================================== */
const audit = require('./auditService');
const { getStore } = require('../store');
const { currentPriority } = require('./triage');

const PRIORITY_RANK = { RED: 0, AMBER: 1, GREEN: 2 };

function median(xs) {
  const a = xs.filter(x => x != null && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}
function parseDay(v, endOfDay) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (endOfDay) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}
function eventsByCase() {
  const by = new Map();
  for (const e of audit.caseEvents()) { if (!by.has(e.case_code)) by.set(e.case_code, []); by.get(e.case_code).push(e); }
  return by;
}
function answerSeconds(r, e) {
  const d = e.event_data || {};
  if (d.seconds_to_accept != null) return Number(d.seconds_to_accept);
  if (d.seconds_to_answer != null) return Number(d.seconds_to_answer);
  const t = Date.parse(e.performed_at) - Date.parse(r.created_at);
  return Number.isFinite(t) && t >= 0 ? Math.round(t / 1000) : null;
}

async function report(q) {
  const o = q || {};
  const to = parseDay(o.to, true) || new Date(Date.now() + 60000);
  const from = parseDay(o.from) || new Date(to.getTime() - 7 * 86400000);
  const store = getStore();
  const records = (typeof store.listRange === 'function' ? await store.listRange(from, to) : await store.listAll(5000))
    .filter(r => { const t = Date.parse(r.created_at); return t >= from.getTime() && t < to.getTime(); });
  const evByCase = eventsByCase();

  const hospitals = new Map();
  const slot = (id, name) => {
    if (!hospitals.has(id)) hospitals.set(id, { hospital_id: id, name: name || ('Hospital #' + id), offered: 0, accepted: 0, declined: 0,
      unanswered: 0, unanswered_red: 0, taken_by_another: 0, transfers_out: 0, answer_s: [], people: {} });
    return hospitals.get(id);
  };
  const units = new Map();
  const nobody = [];

  for (const r of records) {
    const evts = evByCase.get(r.case_code) || [];
    for (const t of r.targets || []) {
      const h = slot(Number(t.hospital_id), t.name);
      h.offered++;
      if (t.status === 'ACCEPTED' || Number(r.accepted_hospital_id) === Number(t.hospital_id)) h.accepted++;
      else if (t.status === 'DECLINED') h.declined++;
      else if (t.status === 'EXPIRED') { h.unanswered++; if (currentPriority(r) === 'RED') h.unanswered_red++; }
      else if (t.status === 'CANCELLED' && r.accepted_hospital_id) h.taken_by_another++;
    }
    for (const e of evts) {
      const d = e.event_data || {};
      if ((e.event_type === 'ACCEPTED' || e.event_type === 'DECLINED') && d.hospital_id != null) {
        const h = slot(Number(d.hospital_id));
        const s = answerSeconds(r, e); if (s != null) h.answer_s.push(s);
        if (d.by) { h.people[d.by] = h.people[d.by] || { accepted: 0, declined: 0 }; h.people[d.by][e.event_type === 'ACCEPTED' ? 'accepted' : 'declined']++; }
      }
      if (e.event_type === 'TRANSFERRED' && d.from_hospital_id != null) slot(Number(d.from_hospital_id)).transfers_out++;
    }
    const reg = r.ambulance ? r.ambulance.registration : r.ambulance_id;
    if (reg) {
      if (!units.has(reg)) units.set(reg, { registration: reg, unit_name: r.ambulance ? r.ambulance.unit_name : null, cases: 0, arrived: 0, cancelled: 0, no_hospital: 0, delays: 0, diverts: 0 });
      const u = units.get(reg);
      u.cases++;
      if (r.status === 'ARRIVED') u.arrived++;
      if (r.status === 'CANCELLED') u.cancelled++;
      if (r.status === 'EXPIRED' || r.status === 'REJECTED') u.no_hospital++;
      u.delays += evts.filter(e => e.event_type === 'DELAY_REPORTED').length;
      u.diverts += evts.filter(e => e.event_type === 'TRANSFERRED' && e.event_data && e.event_data.mode === 'crew').length;
    }
    if (r.status === 'EXPIRED' || r.status === 'REJECTED') {
      nobody.push({ case_code: r.case_code, created_at: r.created_at, priority: currentPriority(r), chief_complaint: r.chief_complaint,
        status: r.status, ambulance: reg || null,
        fallback: evts.some(e => e.event_type === 'FALLBACK_SUGGESTED'),
        hospitals: (r.targets || []).map(t => ({ hospital_id: t.hospital_id, name: t.name, distance_km: t.distance_km,
          answer: t.status === 'DECLINED' ? 'declined' : t.status === 'EXPIRED' ? 'no answer' : String(t.status || '').toLowerCase() })) });
    }
  }

  const hospitalRows = Array.from(hospitals.values()).filter(h => h.offered > 0).map(h => {
    const answered = h.accepted + h.declined;
    const out = Object.assign({}, h, {
      answered, answer_rate_pct: h.offered - h.taken_by_another > 0 ? Math.round((answered / (h.offered - h.taken_by_another)) * 100) : null,
      median_seconds_to_answer: median(h.answer_s),
      people: Object.keys(h.people).sort().map(name => Object.assign({ name }, h.people[name])),
    });
    delete out.answer_s;
    return out;
  }).sort((a, b) => b.unanswered_red - a.unanswered_red || b.unanswered - a.unanswered || a.name.localeCompare(b.name));
  nobody.sort((a, b) => (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) || String(b.created_at).localeCompare(String(a.created_at)));

  return {
    from: from.toISOString(), to: to.toISOString(), generated_at: new Date().toISOString(),
    summary: {
      cases: records.length, nobody_took: nobody.length, nobody_took_red: nobody.filter(n => n.priority === 'RED').length,
      alerts_unanswered: hospitalRows.reduce((s, h) => s + h.unanswered, 0),
      alerts_offered: hospitalRows.reduce((s, h) => s + h.offered, 0),
    },
    hospitals: hospitalRows,
    ambulances: Array.from(units.values()).sort((a, b) => b.cases - a.cases),
    nobody_took: nobody,
  };
}

/* One case, in plain language, from the case log. */
const SAY = {
  BROADCAST_CREATED: d => 'Alert sent to ' + d.targets + ' hospital' + (d.targets === 1 ? '' : 's') + ' (' + d.priority + (d.incident_id ? ', incident ' + d.incident_id + (d.mci_triage ? ' · ' + d.mci_triage.toLowerCase() : '') : '') + ')',
  ACCEPTED: d => 'Accepted by hospital #' + d.hospital_id + (d.by ? ' (' + d.by + ')' : '') + (d.seconds_to_accept != null ? ' after ' + d.seconds_to_accept + ' s' : ''),
  DECLINED: d => 'Declined by hospital #' + d.hospital_id + (d.by ? ' (' + d.by + ')' : ''),
  EXPIRED: () => 'No hospital answered in time',
  CANCELLED: () => 'Cancelled by the crew',
  ARRIVED: () => 'Ambulance arrived at the hospital',
  HANDED_OVER: () => 'Patient handed over (ER)',
  TRANSFERRED: d => (d.mode === 'crew' ? 'Crew diverted' : 'Hospital #' + d.from_hospital_id + ' handed the case on') + (d.reason ? ': ' + d.reason : ''),
  ROUTE_PLANNED: d => 'Road route planned' + (d.duration_s ? ' (' + Math.round(d.duration_s / 60) + ' min)' : ''),
  DELAY_REPORTED: d => 'Crew reported a delay' + (d.reason ? ': ' + d.reason : ''),
  PATIENT_UPDATED: () => 'Crew updated the patient details',
  DETERIORATED: () => 'Patient got worse on the way — ER alerted',
  MESSAGE: d => 'Message ' + (d.from === 'desk' ? 'from the ER' : 'from the crew'),
  TEAM_ACTIVATED: d => 'ER called the ' + (d.team || 'specialist') + ' team',
  FALLBACK_SUGGESTED: () => 'Nearest government hospital suggested to the crew',
  HANDOVER_SIGNED: d => 'Handover signed by the ' + (d.side === 'er' ? 'ER' : 'crew') + (d.name ? ' (' + d.name + ')' : ''),
  HANDOVER_PDF: () => 'Signed handover PDF kept with the case',
  VIDEO_CALL_STARTED: d => 'Video call started (answered by ' + (d.by === 'desk' ? 'the ER' : 'the crew') + ')',
  VIDEO_CALL_ENDED: d => 'Video call ended' + (d.seconds != null ? ' after ' + Math.floor(d.seconds / 60) + ' min ' + (d.seconds % 60) + ' s' : ''),
  CORRIDOR_REQUESTED: d => 'Green corridor requested by the ' + (d.by === 'desk' ? 'ER' : 'crew') + (d.contacts != null ? ' (' + d.contacts + ' traffic contact' + (d.contacts === 1 ? '' : 's') + ')' : ''),
  OUTCOME_RECORDED: d => 'ER recorded the outcome' + (d.outcome ? ': ' + d.outcome : ''),
  OUTCOME_CHANGED: d => 'ER changed the outcome' + (d.outcome ? ': ' + d.outcome : ''),
};
async function timeline(caseCode) {
  const r = await getStore().getBroadcast(caseCode);
  if (!r) return null;
  const evts = audit.list(caseCode);
  const fixes = evts.filter(e => e.event_type === 'POSITION').length;
  const names = new Map((r.targets || []).map(t => [Number(t.hospital_id), t.name]));
  const steps = evts.filter(e => e.event_type !== 'POSITION').map(e => {
    const d = e.event_data || {};
    let line = SAY[e.event_type] ? SAY[e.event_type](d) : e.event_type.replace(/_/g, ' ').toLowerCase();
    line = line.replace(/hospital #(\d+)/g, (m, id) => names.get(Number(id)) || m);
    return { at: e.performed_at, event: e.event_type, text: line, by: e.performed_by };
  });
  return { case_code: r.case_code, priority: currentPriority(r), status: r.status, chief_complaint: r.chief_complaint, created_at: r.created_at,
    incident: r.incident || null, gps_fixes: fixes,
    hospitals: (r.targets || []).map(t => ({ hospital_id: t.hospital_id, name: t.name, distance_km: t.distance_km, status: t.status })),
    steps };
}

module.exports = { report, timeline };
