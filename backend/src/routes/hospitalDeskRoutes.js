/* ============================================================================
   Hospital desk routes — v5 (capacity, track, timeline, handover, analytics).
   ========================================================================== */
'use strict';
const express = require('express');
const router = express.Router();
const hospitalsConfig = require('../config/hospitals');
const { deskGuard, deskAuthMode } = require('../middleware/hospitalIdentity');
const { getStore, getAccounts } = require('../store');
const directory = require('../services/directoryService');
const { acceptBroadcast, declineBroadcast, markArrived, toDashboardCard, hospitalEnd, retargetHospital } = require('../services/broadcastService');
const deskLocation = require('../services/deskLocationService');
const capacity = require('../services/capacityService');
const tracking = require('../services/trackingService');
const audit = require('../services/auditService');
const match = require('../services/matchService');
const { currentPriority } = require('../services/triage');

router.use(deskGuard);

router.get('/me', (req, res) => {
  const c = capacity.get(req.hospital.hospital_id);
  res.json({ hospital: req.hospital, matched_by: req.hospitalMatchedBy, client_ip: req.clientIp,
    hackathon_mode: hospitalsConfig.HACKATHON_MODE,
    accept_window_seconds: hospitalsConfig.ACCEPT_WINDOW_SECONDS,
    auth_mode: deskAuthMode(), capacity: c, location: deskLocation.effective(req.hospital.hospital_id) });
});

/* The location of the screen this desk runs on — the hospital end of the
   live map and of every ETA to this hospital (see deskLocationService for
   when it is not used). Reported on every desk start and when it moves. */
router.put('/location', async (req, res, next) => {
  try {
    const r = deskLocation.report(req.hospital.hospital_id, req.body || {});
    if (!r.ok) return res.status(400).json({ success: false, reason: r.error, message: r.message });
    const moved = await retargetHospital(req.hospital.hospital_id);
    res.json({ success: true, location: r.location, live_cases_updated: moved,
      limits: { max_accuracy_m: deskLocation.MAX_ACCURACY_M, max_drift_km: deskLocation.MAX_DRIFT_KM } });
  } catch (err) { next(err); }
});

// Identity comes from deskGuard, never the submitted hospital_id.
router.post('/arrived/:caseCode', async (req, res, next) => {
  try {
    const result = await markArrived(req.params.caseCode, { hospital_id: req.hospital.hospital_id, actor: 'desk' }, req.app.get('io'));
    if (!result.ok) return res.status(result.reason === 'NOT_FOUND' ? 404 : result.reason === 'WRONG_HOSPITAL' ? 403 : 409).json({ success: false, reason: result.reason, message: result.message || 'Arrival could not be recorded' });
    res.json({ success: true, already: !!result.already, status: result.record.status, case_code: result.record.case_code, arrived_at: result.record.arrived_at });
  } catch (err) { next(err); }
});

/* The demo laptop list (with IPs) only means anything in the LAN rehearsal mode. */
router.get('/laptops', (req, res) => {
  if (deskAuthMode() === 'jwt') return res.status(404).json({ success: false, reason: 'NOT_FOUND' });
  res.json({ hackathon_mode: hospitalsConfig.HACKATHON_MODE,
    laptops: hospitalsConfig.HOSPITAL_LAPTOPS.map(h => ({ hospital_id:h.hospital_id, code:h.code, ip:h.ip, name:h.name, accent:h.accent })) });
});

/* Hospitals near this one from the national directory, flagged by whether
   they are on GoldenHour and what they last reported. */
router.get('/nearby', async (req, res, next) => {
  try {
    const h = req.hospital;
    if (!h || h.lat == null || h.lng == null) return res.json({ hospitals: [] });
    const km = Math.min(Math.max(Number(req.query.km) || 5, 1), 30);
    const onBoard = new Set(await getAccounts().activeHospitalIds());
    const list = directory.nearbyReliable(h.lat, h.lng, km, { emergencyOnly: true, limit: 12,
      filter: x => x.hospital_id !== h.hospital_id });
    res.json({ km, hospitals: list.map(x => ({ hospital_id: x.hospital_id, name: x.name, distance_km: x.distance_km,
      on_goldenhour: onBoard.has(x.hospital_id), capacity: onBoard.has(x.hospital_id) ? capacity.get(x.hospital_id) : null,
      phone: x.contact, location_quality: directory.locationOk(x) ? 'listed' : 'approximate' })) });
  } catch (err) { next(err); }
});

router.get('/queue', async (req, res) => {
  try{
    const records = await getStore().listForHospital(req.hospital.hospital_id);
    const cards = records.map(r => toDashboardCard(r, req.hospital.hospital_id));
    /* v9.8: arrived here but not yet handed over (last 12 h) — the
       ambulance is still waiting at the door; the offload clock runs. */
    const hid = Number(req.hospital.hospital_id), since = Date.now() - 12 * 3600 * 1000;
    const resolved = await getStore().listForHospital(hid, { includeResolved: true });
    const waiting = resolved.filter(r => r.status === 'ARRIVED' && Number(r.accepted_hospital_id) === hid && !r.handover_at &&
      r.arrived_at && Date.parse(r.arrived_at) >= since).map(r => toDashboardCard(r, hid));
    res.json({ hospital: req.hospital, matched_by: req.hospitalMatchedBy, cases: cards,
      pending: cards.filter(c => c.lifecycle==='pending'), active: cards.filter(c => c.lifecycle==='active'), awaiting_handover: waiting });
  }catch(e){ res.status(500).json({ success:false }); }
});

router.get('/history', async (req, res) => {
  try{
    const records = await getStore().listForHospital(req.hospital.hospital_id, { includeResolved:true });
    res.json({ hospital: req.hospital, cases: records.slice(0,50).map(r => toDashboardCard(r, req.hospital.hospital_id)) });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* Who at the desk did it: the hospital, and the login when there is one
   (the accountability report names the person who accepted or declined). */
const deskActor = req => ({ kind: 'desk', hospital_id: Number(req.hospital.hospital_id),
  user_id: req.account && req.account.username ? 'desk:' + req.hospital.hospital_id + ':' + req.account.username : undefined,
  username: req.account && req.account.username ? req.account.username : undefined });

router.post('/accept/:caseCode', async (req, res) => {
  try{
    const r = await acceptBroadcast(req.params.caseCode, req.hospital.hospital_id, req.app.get('io'), deskActor(req));
    if (!r.ok){
      const code = r.reason==='NOT_FOUND'?404:409;
      return res.status(code).json({ success:false, reason:r.reason, accepted_by:r.accepted_by, accepted_hospital_id:r.accepted_hospital_id });
    }
    res.json({ success:true, message:'Case accepted — cleared from every other hospital', case: toDashboardCard(r.record, req.hospital.hospital_id) });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* Transfer an accepted case: this hospital cannot take the patient after all. */
router.get('/transfer-options/:caseCode', async (req, res, next) => {
  try {
    const r = await require('../services/broadcastService').transferOptions(req.params.caseCode, req.hospital.hospital_id);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    res.json({ success: true, from_point: r.from_point, radius_km: r.radius_km, hospitals: r.hospitals, reasons: r.reasons });
  } catch (e) { next(e); }
});
router.post('/transfer/:caseCode', async (req, res, next) => {
  try {
    const r = await require('../services/broadcastService').transferBroadcast(req.params.caseCode, req.hospital.hospital_id, req.body, req.app.get('io'));
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    res.json({ success: true, message: r.entry.mode === 'hospital' ? 'Offered to ' + r.entry.to_name : 'Offered to ' + r.offered_to.length + ' nearby hospital' + (r.offered_to.length === 1 ? '' : 's'),
      offered_to: r.offered_to, transfer: r.entry });
  } catch (e) { next(e); }
});

router.post('/decline/:caseCode', async (req, res) => {
  try{
    const r = await declineBroadcast(req.params.caseCode, req.hospital.hospital_id, req.app.get('io'), deskActor(req));
    if (!r.ok) return res.status(404).json({ success:false });
    res.json({ success:true, case: toDashboardCard(r.record, req.hospital.hospital_id) });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* v5 ── Capacity ── */
router.get('/capacity', (req, res) => {
  const c = capacity.get(req.hospital.hospital_id);
  res.json({ capacity: c });
});
router.put('/capacity', (req, res) => {
  const c = capacity.upsert(req.hospital.hospital_id, req.body || {});
  if (c.error) return res.status(400).json({ success: false, reason: 'INVALID_CAPACITY', field: c.field, message: c.message });
  audit.record('CAPACITY', 'CAPACITY_CHANGED', { hospital_id: req.hospital.hospital_id, after: c }, { kind: 'desk', hospital_id: req.hospital.hospital_id });
  res.json({ capacity: c });
});

/* v5 ── Track ── */
router.get('/track/:caseCode', async (req, res) => {
  try{
    const record = await getStore().getBroadcast(req.params.caseCode);
    if (!record) return res.status(404).json({ success:false });
    if (Number(record.accepted_hospital_id) !== Number(req.hospital.hospital_id))
      return res.status(403).json({ success:false, message:'Case is not yours' });
    const t = record.status === 'ACCEPTED' ? tracking.snapshot(req.params.caseCode) : {};
    const winner = record.targets.find(x => x.hospital_id === record.accepted_hospital_id);
    res.json({ case_code: req.params.caseCode, track: t.track || [],
      last_position: t.last_position || null,
      remaining_distance_km: t.distance_km == null ? null : t.distance_km,
      live_eta_minutes: t.live_eta_minutes || null, eta_source: t.eta_source || 'crew',
      est_eta_minutes: t.est_eta_minutes == null ? null : t.est_eta_minutes, moving_kmh: t.moving_kmh == null ? null : t.moving_kmh,
      hospital: winner ? Object.assign({ name: winner.name, distance_km: winner.distance_km }, hospitalEnd(record) || { lat: winner.lat, lng: winner.lng }) : null });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* v5 ── Handover ── */
/* ── v9.8: the working parts of an accepted case ─────────────────────────
   Messages with the crew, the bay, what the ER has made ready, team
   activation and the handover time (offload). Only the accepting hospital. */
const extras = require('../services/caseExtrasService');
const profile = require('../services/profileService');

const reply = (res, r, body) => r.ok ? res.json(Object.assign({ success: true }, body || {}, { case: toDashboardCard(r.record, r.record.accepted_hospital_id) }))
  : res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });

/* v10: open mass-casualty incidents within reach of this hospital, with
   how many of their patients are coming here, and this hospital's surge
   forecast. */
router.get('/incidents', async (req, res, next) => {
  try {
    const incidents = require('../services/incidentService');
    const { haversine } = require('../services/hospitalIndex');
    const end = deskLocation.effective(req.hospital.hospital_id);
    const hid = Number(req.hospital.hospital_id);
    const open = incidents.open().map(i => Object.assign({}, i, { distance_km: end ? Math.round(haversine(end.lat, end.lng, i.lat, i.lng) * 10) / 10 : null }))
      .filter(i => i.distance_km == null || i.distance_km <= incidents.DESK_REACH_KM);
    if (!open.length) return res.json({ success: true, incidents: [] });
    const all = await getStore().listAll(3000);
    res.json({ success: true, incidents: open.map(i => {
      const cases = all.filter(r => r.incident && r.incident.incident_id === i.incident_id);
      const mine = cases.filter(r => Number(r.accepted_hospital_id) === hid);
      return Object.assign(i, { patients: cases.length, red: cases.filter(r => currentPriority(r) === 'RED').length,
        coming_here: mine.filter(r => r.status === 'ACCEPTED').length, arrived_here: mine.filter(r => r.status === 'ARRIVED').length,
        waiting: cases.filter(r => r.status === 'PENDING').length });
    }) });
  } catch (e) { next(e); }
});
/* v10: the ER asks for a green corridor for an ambulance coming to it. */
router.post('/corridor/:caseCode', async (req, res, next) => {
  try {
    const corridor = require('../services/corridorService');
    const r = await corridor.request(req.params.caseCode, { kind: 'desk', hospital_id: Number(req.hospital.hospital_id) }, corridor.defaultDeps());
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    audit.record(req.params.caseCode, 'CORRIDOR_REQUESTED', { by: 'desk', contacts: r.contacts.length }, deskActor(req));
    res.json({ success: true, path: r.path, contacts: r.contacts, message: r.message, link_hours: corridor.LINK_HOURS });
  } catch (e) { next(e); }
});
/* v10: video-call relay credentials for this desk (short-lived). */
router.get('/ice', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(Object.assign({ success: true }, require('../services/turnService').iceFor('desk-' + req.hospital.hospital_id)));
});
router.get('/forecast', async (req, res, next) => {
  try {
    const f = await require('../services/forecastService').forHospital(req.hospital.hospital_id, req.hospital.name);
    res.json(Object.assign({ success: true }, f));
  } catch (e) { next(e); }
});

router.get('/profile', (req, res) => {
  const p = profile.get(req.hospital.hospital_id);
  res.json({ success: true, capabilities: p.capabilities, capability_labels: profile.CAPABILITIES, teams: p.teams || {},
    team_labels: profile.TEAMS, prep_labels: extras.PREP, crew_checklist_labels: extras.CREW_CHECKLIST, quick_replies: extras.QUICK.desk,
    outcome_labels: extras.OUTCOMES, final_categories: extras.FINAL_CATEGORIES });
});
router.put('/teams', async (req, res, next) => {
  try {
    const r = await profile.setTeams(req.hospital.hospital_id, (req.body || {}).teams, req.account ? req.account.username : null);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('HOSPITAL', 'TEAMS_UPDATED', { hospital_id: Number(req.hospital.hospital_id) }, deskActor(req));
    res.json({ success: true, teams: r.profile.teams });
  } catch (e) { next(e); }
});
/* ── Phone and browser alerts (pushService) ───────────────────────────── */
const push = require('../services/pushService');
const pushReply = (res, r, body) => r.ok ? res.json(Object.assign({ success: true }, body || {}))
  : res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
router.get('/push', (req, res) => {
  res.json({ success: true, public_key: push.publicKey(), devices: push.list(req.hospital.hospital_id) });
});
router.post('/push', async (req, res, next) => {
  try {
    const b = req.body || {};
    const r = await push.subscribe(req.hospital.hospital_id, req.account ? req.account.username : null, b.subscription, { label: b.label, filter: b.filter, device_id: req.deviceId });
    if (r.ok) audit.record('HOSPITAL', 'PUSH_DEVICE_ADDED', { hospital_id: Number(req.hospital.hospital_id), device: r.device.id, label: r.device.label }, deskActor(req));
    pushReply(res, r, r.ok ? { device: r.device } : null);
  } catch (e) { next(e); }
});
router.put('/push/filter', async (req, res, next) => {
  try { const b = req.body || {}; const r = await push.setFilter(req.hospital.hospital_id, b.endpoint, b.filter, req.deviceId); pushReply(res, r, r.ok ? { device: r.device } : null); } catch (e) { next(e); }
});
router.post('/push/test', async (req, res, next) => {
  try { pushReply(res, await push.sendTest(req.hospital.hospital_id, (req.body || {}).device || (req.body || {}).endpoint)); } catch (e) { next(e); }
});
router.delete('/push/:device', async (req, res, next) => {
  try {
    const r = await push.unsubscribe(req.hospital.hospital_id, req.params.device);
    if (r.ok) audit.record('HOSPITAL', 'PUSH_DEVICE_REMOVED', { hospital_id: Number(req.hospital.hospital_id), device: req.params.device }, deskActor(req));
    pushReply(res, r);
  } catch (e) { next(e); }
});
router.post('/push/remove', async (req, res, next) => {
  /* The same, by endpoint, for a device removing itself (sign-out, alerts off). */
  try { pushReply(res, await push.unsubscribe(req.hospital.hospital_id, (req.body || {}).endpoint)); } catch (e) { next(e); }
});

router.post('/message/:caseCode', async (req, res, next) => {
  try { reply(res, await extras.addMessage(req.params.caseCode, deskActor(req), (req.body || {}).text, req.app.get('io'))); } catch (e) { next(e); }
});
router.put('/bay/:caseCode', async (req, res, next) => {
  try { reply(res, await extras.setBay(req.params.caseCode, deskActor(req), (req.body || {}).bay, req.app.get('io'))); } catch (e) { next(e); }
});
router.post('/prep/:caseCode', async (req, res, next) => {
  try { const b = req.body || {}; reply(res, await extras.setPrepItem(req.params.caseCode, deskActor(req), b.item, b.done !== false, req.app.get('io'))); } catch (e) { next(e); }
});
router.post('/team/:caseCode', async (req, res, next) => {
  try { const r = await extras.activateTeam(req.params.caseCode, deskActor(req), (req.body || {}).team, req.app.get('io')); reply(res, r, r.ok ? { contacts: r.contacts } : null); } catch (e) { next(e); }
});
router.post('/outcome/:caseCode', async (req, res, next) => {
  try { reply(res, await extras.setOutcome(req.params.caseCode, deskActor(req), req.body || {}, req.app.get('io'))); } catch (e) { next(e); }
});
router.post('/sign/:caseCode', async (req, res, next) => {
  try { reply(res, await extras.signHandover(req.params.caseCode, deskActor(req), req.body || {}, req.app.get('io'))); } catch (e) { next(e); }
});
router.get('/handover-pdf/:caseCode', async (req, res, next) => {
  try {
    const r = await extras.handoverPdf(req.params.caseCode, deskActor(req));
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + r.filename + '"', 'X-Content-SHA256': r.sha256, 'Cache-Control': 'private, no-store' }).send(r.content);
  } catch (e) { next(e); }
});
router.post('/handed-over/:caseCode', async (req, res, next) => {
  try { const r = await extras.handOver(req.params.caseCode, deskActor(req), req.app.get('io')); reply(res, r, r.ok ? { offload_minutes: r.offload_minutes } : null); } catch (e) { next(e); }
});

router.get('/handover/:caseCode', async (req, res) => {
  try{
    const record = await getStore().getBroadcast(req.params.caseCode);
    if (!record) return res.status(404).json({ success:false });
    if (Number(record.accepted_hospital_id) !== Number(req.hospital.hospital_id))
      return res.status(403).json({ success:false });
    const winner = record.targets.find(x => x.hospital_id === record.accepted_hospital_id);
    const intervals = {
      broadcast_to_accept: record.accepted_at ? Math.round((new Date(record.accepted_at)-new Date(record.created_at))/1000) : null,
      accept_to_arrival: record.arrived_at && record.accepted_at ? Math.round((new Date(record.arrived_at)-new Date(record.accepted_at))/1000) : null,
    };
    const h = directory.get(Number(req.hospital.hospital_id)) || {};
    res.json({
      case_code: record.case_code, priority: currentPriority(record), priority_at_alert: record.priority, status: record.status,
      hospital: Object.assign({}, req.hospital, { address: h.address || null, phone: h.contact || req.hospital.contact || null }),
      ambulance_id: record.ambulance_id,
      created_at: record.created_at, accepted_at: record.accepted_at, arrived_at: record.arrived_at,
      intervals: Object.assign(intervals, {
        broadcast_to_arrival: record.arrived_at ? Math.round((new Date(record.arrived_at)-new Date(record.created_at))/1000) : null,
      }),
      patient_history: record.patient_history || [],
      patient: record.patient, patient_at_broadcast: patientAtBroadcast(record),
      vitals_initial_vs_latest: vitalsHistory(record),
      chief_complaint: record.chief_complaint, case_category: record.case_category,
      critical_flags: record.critical_flags, stroke_assessment: record.stroke_assessment,
      needs: match.needsFromCase(record),
      resources: record.resources, notes: record.notes, etas: { eta_minutes: record.eta_minutes,
        live_eta_minutes: record.live_eta_minutes, eta_source: record.eta_source },
      track_aggregate: record.last_position ? { last: record.last_position } : null,
      origin: record.origin || null,
      images: record.images || [],
      distance_km: winner ? winner.distance_km : null,
      hospitals_notified: record.targets.length,
    });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* record.patient holds the CURRENT values: every crew edit is applied to it,
   and patient_history keeps each change as [before, after]. The value at
   broadcast is therefore the "before" of the first change to that field. */
function patientAtBroadcast(record){
  const now = JSON.parse(JSON.stringify(record.patient || {}));
  const first = {};
  for (const entry of (record.patient_history || [])) {
    for (const [k, pair] of Object.entries(entry.changed || {})) if (!(k in first) && Array.isArray(pair)) first[k] = pair[0];
  }
  for (const [k, v] of Object.entries(first)) {
    if (k.startsWith('vitals.')) { now.vitals = now.vitals || {}; now.vitals[k.slice(7)] = v; }
    else now[k] = v;
  }
  return now;
}

function vitalsHistory(record){
  const latest = (record.patient && record.patient.vitals) || {};
  const initial = patientAtBroadcast(record).vitals || {};
  const keys = ['systolic_bp', 'diastolic_bp', 'heart_rate', 'resp_rate', 'spo2', 'glucose']
    .filter(k => k in latest || k in initial);
  return keys.map(k => ({ key: k, initial: initial[k] == null ? null : initial[k], latest: latest[k] == null ? null : latest[k] }));
}

/* v5 ── Timeline ── */
router.get('/timeline/:caseCode', async (req, res) => {
  try{
    const record = await getStore().getBroadcast(req.params.caseCode);
    if (!record) return res.status(404).json({ success:false });
    if (Number(record.accepted_hospital_id) !== Number(req.hospital.hospital_id))
      return res.status(403).json({ success:false });
    res.json({ case_code: req.params.caseCode, events: audit.list(req.params.caseCode) });
  }catch(e){ res.status(500).json({ success:false }); }
});

/* v5 ── Analytics ── */
/* Hospital scope = cases this hospital was offered. Network scope = every case.
   (Previously the hospital filter was computed and then never used, so
   "your hospital" figures were network-wide.) */
router.get('/analytics', async (req, res) => {
  try{
    const scope = req.query.scope === 'network' ? 'network' : 'hospital';
    const myId = Number(req.hospital.hospital_id);
    const events = audit.caseEvents();
    let inScope = null;
    if (scope === 'hospital') {
      const offered = await getStore().listForHospital(myId, { includeResolved: true, offeredOnly: true });
      inScope = new Set(offered.map(r => r.case_code));
    }
    const mine = inScope ? events.filter(e => inScope.has(e.case_code)) : events;
    const acceptedEvents = mine.filter(e => e.event_type === 'ACCEPTED' && (scope === 'network' || Number(e.event_data && e.event_data.hospital_id) === myId));
    const arrivedEvents = mine.filter(e => e.event_type === 'ARRIVED' && (scope === 'network' || Number(e.event_data && e.event_data.hospital_id) === myId));
    const broadcastToAccept = acceptedEvents.map(e => e.event_data && e.event_data.seconds_to_accept).filter(x => typeof x === 'number');
    const leadTime = arrivedEvents.map(e => e.event_data && e.event_data.seconds_accept_to_arrival).filter(x => typeof x === 'number');
    const created = mine.filter(e => e.event_type === 'BROADCAST_CREATED').length;
    const expired = mine.filter(e => e.event_type === 'EXPIRED').length;

    function percentile(arr, p){
      if (!arr.length) return null;
      const a = arr.slice().sort((x,y)=>x-y);
      return a[Math.min(a.length-1, Math.floor((p/100) * a.length))];
    }
    const store = getStore().driver;
    res.json({
      scope, store,
      counts: { created, accepted: acceptedEvents.length, arrived: arrivedEvents.length, expired,
        lead_time_samples: leadTime.length, time_to_accept_samples: broadcastToAccept.length },
      time_to_accept: { median: percentile(broadcastToAccept, 50), p90: percentile(broadcastToAccept, 90) },
      lead_time: { median: percentile(leadTime, 50) },
      accept_rate: created ? Math.round((acceptedEvents.length/created) * 100) : 0,
      delays: mine.filter(e => e.event_type === 'DELAY_REPORTED').length,
    });
  }catch(e){ res.status(500).json({ success:false }); }
});

module.exports = router;
