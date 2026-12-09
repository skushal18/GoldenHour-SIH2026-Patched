/* ============================================================================
   The working parts of an accepted case between the ambulance and the ER:

   * messages      — a short thread per case, desk ↔ crew, with quick replies
   * bay           — where the ER wants the patient ("Resus 2", "CT direct")
   * crew_checklist— what the crew has done on the way (oxygen, IV, glucose…)
   * prep          — what the ER has made ready (resus bay, CT warned, blood…)
   * teams         — "Activate stroke team" and friends, with the time
   * handover_at   — the patient handed over after arrival: the offload time

   Only the hospital that accepted the case may set the ER's side; only the
   phone that sent the case (its crew token) may set the crew's side.
   Everything is kept on the case (store.updateSnapshot), audited, and sent
   live to both ends.
   ========================================================================== */
'use strict';

const { getStore } = require('../store');
const audit = require('./auditService');
const profile = require('./profileService');

const CREW_CHECKLIST = {
  oxygen: 'Oxygen on', iv: 'IV access', glucose: 'Glucose checked', ecg: '12-lead ECG done',
  airway: 'Airway secured', bleeding: 'Bleeding controlled', splint: 'Splint / collar on', pain: 'Pain relief given',
};
const PREP = {
  resus: 'Resus bay ready', ct: 'CT warned', blood: 'Blood ready', cath: 'Cath lab ready',
  ventilator: 'Ventilator ready', theatre: 'Theatre warned', specialist: 'Specialist called',
};
const QUICK = {
  desk: ['Bring straight to CT', 'Cath lab ready — come direct', 'Stroke team waiting at the door', 'Call the ER', 'Received'],
  crew: ['5 minutes out', 'Patient getting worse', 'Need help at the door', 'Stuck in traffic', 'Received'],
};
const MAX_MESSAGES = 120, MAX_TEXT = 300, MAX_BAY = 40;

/* v10: what happened to the patient after handover, recorded by the ER. */
const OUTCOMES = {
  admitted_ward: 'Admitted to a ward', icu: 'Admitted to ICU', theatre: 'Taken to theatre (surgery)',
  cath_lab: 'Cath lab / thrombectomy', transferred_out: 'Transferred to another hospital',
  discharged: 'Discharged from the ER', died: 'Died in the ER', left: 'Left against advice',
};
const FINAL_CATEGORIES = ['TRAUMA', 'CARDIAC', 'STROKE', 'NEURO', 'RESP', 'PAEDIATRIC', 'OBSTETRIC', 'METABOLIC', 'POISONING', 'ALLERGY', 'OTHER'];
const OUTCOME_WINDOW_DAYS = 7;
const MAX_SIGNATURE_BYTES = 90 * 1024;

function nowIso() { return new Date().toISOString(); }
function isDesk(actor) { return actor && actor.kind === 'desk'; }

/* What both ends see. */
function view(record) {
  const r = record || {};
  const arrived = r.arrived_at ? Date.parse(r.arrived_at) : null;
  const handed = r.handover_at ? Date.parse(r.handover_at) : null;
  return {
    messages: Array.isArray(r.messages) ? r.messages : [],
    bay: r.bay || null,
    crew_checklist: r.crew_checklist || {},
    prep: r.prep || {},
    teams: Array.isArray(r.teams) ? r.teams : [],
    handover_at: r.handover_at || null,
    offload_minutes: arrived && handed ? Math.round((handed - arrived) / 6000) / 10 : null,
    deterioration: r.deterioration || null,
    outcome: r.outcome || null,
    /* Who signed and when; the signature images stay in the PDF. */
    signatures: {
      crew: r.handover_signatures && r.handover_signatures.crew ? { name: r.handover_signatures.crew.name, role: r.handover_signatures.crew.role, at: r.handover_signatures.crew.at } : null,
      er: r.handover_signatures && r.handover_signatures.er ? { name: r.handover_signatures.er.name, role: r.handover_signatures.er.role, at: r.handover_signatures.er.at } : null,
    },
    handover_pdf: r.handover_pdf || null,
  };
}

/* Shared guard: the accepting hospital for desk actions, any time from
   acceptance until it closes; the crew while the case is open. */
function guard(r, actor, opts) {
  const o = opts || {};
  const statuses = o.statuses || ['ACCEPTED'];
  if (statuses.indexOf(r.status) === -1) return { error: o.statusError || 'NOT_ACTIVE' };
  if (isDesk(actor) && Number(r.accepted_hospital_id) !== Number(actor.hospital_id)) return { error: 'NOT_YOURS' };
  return null;
}

async function change(caseCode, actor, opts, mutate) {
  let after = null, refused = null;
  const res = await getStore().updateSnapshot(caseCode, r => {
    const g = guard(r, actor, opts); if (g) { refused = g.error; return g; }
    const out = mutate(r); if (out && out.error) { refused = out.error; return out; }
    after = r;
  });
  if (!res.ok) return { ok: false, reason: refused || res.reason };
  return { ok: true, record: res.record || after };
}

function emit(io, record, event, extra) {
  if (!io || !record) return;
  const payload = Object.assign({ case_code: record.case_code, extras: view(record) }, extra || {});
  if (record.accepted_hospital_id) io.to(`hospital_${record.accepted_hospital_id}`).emit('case:extras', Object.assign({ event }, payload));
  io.to(`case_${record.case_code}`).emit('case:extras', Object.assign({ event }, payload));
}

const MESSAGES = { NOT_ACTIVE: 'This case is not active any more.', NOT_YOURS: 'Only the hospital that accepted the case can do that.',
  NOT_FOUND: 'No such case.', EMPTY: 'Type a message.', TOO_LONG: 'Keep it under ' + MAX_TEXT + ' characters.', BAD_ITEM: 'Unknown item.',
  NOT_ARRIVED: 'The patient has not arrived yet.', ALREADY: 'Already recorded.', BAD_TEAM: 'Unknown team.', BAD_BAY: 'Bay name is too long.',
  BAD_OUTCOME: 'Pick an outcome from the list.', TOO_LATE: 'Outcomes can be recorded for ' + OUTCOME_WINDOW_DAYS + ' days after arrival.',
  BAD_NAME: 'Type the name of the person signing.', BAD_SIGNATURE: 'Sign in the box first.', SIGNED: 'Already signed.' };
const BAD_REQUEST = ['EMPTY', 'TOO_LONG', 'BAD_ITEM', 'BAD_TEAM', 'BAD_BAY', 'BAD_OUTCOME', 'BAD_NAME', 'BAD_SIGNATURE'];
function fail(reason) { return { ok: false, reason, status: reason === 'NOT_FOUND' ? 404 : (reason === 'NOT_YOURS' ? 403 : (BAD_REQUEST.indexOf(reason) !== -1 ? 400 : 409)), message: MESSAGES[reason] || reason }; }

async function addMessage(caseCode, actor, text, io) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return fail('EMPTY');
  if (t.length > MAX_TEXT) return fail('TOO_LONG');
  const from = isDesk(actor) ? 'desk' : 'crew';
  const msg = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from, text: t, at: nowIso() };
  const r = await change(caseCode, actor, { statuses: ['ACCEPTED', 'ARRIVED'] }, rec => {
    rec.messages = (Array.isArray(rec.messages) ? rec.messages : []).concat([msg]).slice(-MAX_MESSAGES);
  });
  if (!r.ok) return fail(r.reason);
  audit.record(caseCode, 'MESSAGE', { from, length: t.length }, isDesk(actor) ? actor : { kind: 'crew' });
  emit(io, r.record, 'message', { message: msg });
  if (from === 'crew' && r.record.accepted_hospital_id) {
    /* A crew message reaches ER phones too. Not awaited: the crew never waits on a push service. */
    try {
      require('./pushService').notifyHospital(r.record.accepted_hospital_id, { kind: 'message', case_code: caseCode,
        category: r.record.case_category, priority: r.record.priority_now || r.record.priority,
        title: 'Crew message — ' + caseCode, body: t.slice(0, 140) }).catch(() => {});
    } catch (_) {}
  }
  return { ok: true, message: msg, record: r.record };
}

async function setBay(caseCode, actor, bay, io) {
  const b = bay == null ? '' : String(bay).trim();
  if (b.length > MAX_BAY) return fail('BAD_BAY');
  const r = await change(caseCode, actor, { statuses: ['ACCEPTED', 'ARRIVED'] }, rec => { rec.bay = b || null; rec.bay_at = nowIso(); });
  if (!r.ok) return fail(r.reason);
  audit.record(caseCode, 'BAY_ASSIGNED', { bay: b || null }, actor);
  emit(io, r.record, 'bay');
  return { ok: true, record: r.record };
}

async function setCrewItem(caseCode, item, done, io) {
  if (!CREW_CHECKLIST[item]) return fail('BAD_ITEM');
  const r = await change(caseCode, { kind: 'crew' }, { statuses: ['PENDING', 'ACCEPTED'] }, rec => {
    rec.crew_checklist = Object.assign({}, rec.crew_checklist || {});
    if (done) rec.crew_checklist[item] = nowIso(); else delete rec.crew_checklist[item];
  });
  if (!r.ok) return fail(r.reason);
  emit(io, r.record, 'checklist');
  return { ok: true, record: r.record };
}

async function setPrepItem(caseCode, actor, item, done, io) {
  if (!PREP[item]) return fail('BAD_ITEM');
  const r = await change(caseCode, actor, { statuses: ['ACCEPTED'] }, rec => {
    rec.prep = Object.assign({}, rec.prep || {});
    if (done) rec.prep[item] = nowIso(); else delete rec.prep[item];
  });
  if (!r.ok) return fail(r.reason);
  emit(io, r.record, 'prep');
  return { ok: true, record: r.record };
}

async function activateTeam(caseCode, actor, team, io) {
  if (!profile.TEAMS[team]) return fail('BAD_TEAM');
  const at = nowIso();
  const r = await change(caseCode, actor, { statuses: ['ACCEPTED', 'ARRIVED'] }, rec => {
    const list = Array.isArray(rec.teams) ? rec.teams : [];
    if (list.some(x => x.team === team)) return { error: 'ALREADY' };
    rec.teams = list.concat([{ team, label: profile.TEAMS[team], at }]);
  });
  if (!r.ok) return fail(r.reason);
  /* On duty first; everyone is still listed, so a call can go to whoever answers. */
  const now = new Date();
  const contacts = ((profile.get(actor.hospital_id).teams || {})[team] || [])
    .map(c => Object.assign({}, c, { on_duty: profile.onDuty(c, now) }))
    .sort((a, b) => Number(b.on_duty) - Number(a.on_duty));
  audit.record(caseCode, 'TEAM_ACTIVATED', { team, contacts: contacts.length, on_duty: contacts.filter(c => c.on_duty).length }, actor);
  /* Phones that asked for this team's calls (Phone alerts → team calls). */
  try {
    require('./pushService').notifyHospital(actor.hospital_id, { kind: 'team', team, case_code: caseCode, category: r.record.case_category,
      priority: r.record.priority_now || r.record.priority, title: profile.TEAMS[team] + ' called — ' + caseCode,
      body: (r.record.chief_complaint || 'Incoming case') + (r.record.bay ? ' · ' + r.record.bay : '') }).catch(() => {});
  } catch (_) {}
  emit(io, r.record, 'team', { team, label: profile.TEAMS[team], at });
  if (io) io.to(`hospital_${actor.hospital_id}`).emit('team:activated', { case_code: caseCode, team, label: profile.TEAMS[team], at, contacts });
  return { ok: true, record: r.record, contacts };
}

async function handOver(caseCode, actor, io) {
  const r = await change(caseCode, actor, { statuses: ['ARRIVED'], statusError: 'NOT_ARRIVED' }, rec => {
    if (rec.handover_at) return { error: 'ALREADY' };
    rec.handover_at = nowIso();
  });
  if (!r.ok) return fail(r.reason);
  const v = view(r.record);
  audit.record(caseCode, 'HANDED_OVER', { hospital_id: Number(actor.hospital_id), offload_seconds: v.offload_minutes == null ? null : Math.round(v.offload_minutes * 60) }, actor);
  emit(io, r.record, 'handover');
  return { ok: true, record: r.record, offload_minutes: v.offload_minutes };
}

/* ── v10: outcome ─────────────────────────────────────────────────────── */
async function setOutcome(caseCode, actor, body, io) {
  const b = body || {};
  if (!OUTCOMES[b.outcome]) return fail('BAD_OUTCOME');
  const screen = b.screen_confirmed == null || b.screen_confirmed === '' ? null : String(b.screen_confirmed);
  if (screen !== null && ['yes', 'no', 'unsure'].indexOf(screen) === -1) return fail('BAD_OUTCOME');
  const cat = b.final_category == null || b.final_category === '' ? null : String(b.final_category);
  if (cat !== null && FINAL_CATEGORIES.indexOf(cat) === -1) return fail('BAD_OUTCOME');
  const at = nowIso();
  let first = true;
  const r = await change(caseCode, actor, { statuses: ['ARRIVED'], statusError: 'NOT_ARRIVED' }, rec => {
    if (rec.arrived_at && Date.now() - Date.parse(rec.arrived_at) > OUTCOME_WINDOW_DAYS * 86400000) return { error: 'TOO_LATE' };
    first = !rec.outcome;
    rec.outcome = { code: b.outcome, label: OUTCOMES[b.outcome], screen_confirmed: screen, final_category: cat, at,
      first_at: rec.outcome ? rec.outcome.first_at || rec.outcome.at : at };
  });
  if (!r.ok) return fail(r.reason);
  audit.record(caseCode, first ? 'OUTCOME_RECORDED' : 'OUTCOME_CHANGED', { outcome: b.outcome, screen_confirmed: screen, final_category: cat }, actor);
  emit(io, r.record, 'outcome');
  return { ok: true, record: r.record };
}

/* ── v10: signed handover ──────────────────────────────────────────────── */
function cleanSignature(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 100 || buf.length > MAX_SIGNATURE_BYTES) return null;
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;   // PNG magic
  return 'data:image/png;base64,' + buf.toString('base64');
}

/**
 * The crew (side 'crew', proven by the crew token in the route) or the
 * accepting hospital (side 'er') signs. When both have signed, the PDF is
 * made once and kept with the case.
 */
async function signHandover(caseCode, actor, body, io) {
  const b = body || {};
  const name = String(b.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
  const role = String(b.role || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
  if (name.length < 2) return fail('BAD_NAME');
  const sig = cleanSignature(b.signature);
  if (!sig) return fail('BAD_SIGNATURE');
  const side = isDesk(actor) ? 'er' : 'crew';
  const r = await change(caseCode, actor, { statuses: ['ARRIVED'], statusError: 'NOT_ARRIVED' }, rec => {
    const s = rec.handover_signatures || {};
    if (s[side]) return { error: 'SIGNED' };
    rec.handover_signatures = Object.assign({}, s, { [side]: { name, role, at: nowIso(), signature: sig } });
  });
  if (!r.ok) return fail(r.reason);
  audit.record(caseCode, 'HANDOVER_SIGNED', { side, name }, isDesk(actor) ? actor : { kind: 'crew' });
  let record = r.record;
  const s = record.handover_signatures || {};
  if (s.crew && s.er && !record.handover_pdf) {
    const made = await makePdf(record);
    const snap = await getStore().updateSnapshot(caseCode, rec => { if (!rec.handover_pdf) rec.handover_pdf = made; });
    if (snap && snap.ok) record = snap.record;
    audit.record(caseCode, 'HANDOVER_PDF', { sha256: made.sha256, bytes: made.bytes }, { kind: 'system' });
  }
  emit(io, record, 'signed', { side });
  return { ok: true, record };
}

async function makePdf(record) {
  /* Required here, not at the top: broadcastService requires this module. */
  const { toDashboardCard } = require('./broadcastService');
  const pdf = require('./handoverPdf');
  const docs = require('./documentService');
  const winner = (record.targets || []).find(t => t.hospital_id === record.accepted_hospital_id) || {};
  const card = toDashboardCard(record, record.accepted_hospital_id);
  const buf = await pdf.build(card, view(record), record.handover_signatures, {
    hospital_name: winner.name || ('Hospital #' + record.accepted_hospital_id),
    ambulance_label: [record.ambulance_id, record.ambulance && record.ambulance.unit_name].filter(Boolean).join(' · ') || null,
    generated_at: nowIso(),
    labels: { prep: PREP, crew: CREW_CHECKLIST, treatment: require('./broadcastService').TREATMENTS || {} },
  });
  const saved = await docs.put(record.case_code, 'handover', buf);
  return { sha256: saved.sha256, bytes: saved.bytes, at: saved.created_at };
}

/** The stored PDF, for the accepting hospital, the crew (route checks the token) or an administrator. */
async function handoverPdf(caseCode, actor) {
  const record = await getStore().getBroadcast(caseCode);
  if (!record) return fail('NOT_FOUND');
  if (isDesk(actor) && Number(record.accepted_hospital_id) !== Number(actor.hospital_id)) return fail('NOT_YOURS');
  if (!record.handover_pdf) return { ok: false, status: 404, reason: 'NOT_SIGNED', message: 'The handover has not been signed by both sides yet.' };
  const doc = await require('./documentService').get(caseCode, 'handover');
  if (!doc) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'The PDF is missing.' };
  return { ok: true, content: doc.content, sha256: doc.sha256, filename: 'GoldenHour-handover-' + caseCode + '.pdf' };
}

module.exports = { CREW_CHECKLIST, PREP, QUICK, OUTCOMES, FINAL_CATEGORIES, view, addMessage, setBay, setCrewItem, setPrepItem, activateTeam, handOver,
  setOutcome, signHandover, handoverPdf, cleanSignature };
