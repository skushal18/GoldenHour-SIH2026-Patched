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
  NOT_ARRIVED: 'The patient has not arrived yet.', ALREADY: 'Already recorded.', BAD_TEAM: 'Unknown team.', BAD_BAY: 'Bay name is too long.' };
function fail(reason) { return { ok: false, reason, status: reason === 'NOT_FOUND' ? 404 : (reason === 'NOT_YOURS' ? 403 : (['EMPTY', 'TOO_LONG', 'BAD_ITEM', 'BAD_TEAM', 'BAD_BAY'].indexOf(reason) !== -1 ? 400 : 409)), message: MESSAGES[reason] || reason }; }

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
  const contacts = (profile.get(actor.hospital_id).teams || {})[team] || [];
  audit.record(caseCode, 'TEAM_ACTIVATED', { team, contacts: contacts.length }, actor);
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

module.exports = { CREW_CHECKLIST, PREP, QUICK, view, addMessage, setBay, setCrewItem, setPrepItem, activateTeam, handOver };
