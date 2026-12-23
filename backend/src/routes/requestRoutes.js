/* ============================================================================
   Ambulance-facing routes: create a broadcast, read its status, cancel it,
   record arrival.

   These are the endpoints a crew's phone depends on, so they are the ones
   that must not surprise anybody. Two things are load-bearing:

   * Idempotency. The offline outbox retries, and "flush on `online`" and
     "flush on socket connect" can fire together. Without a client request id
     that pair puts the same patient on two ER boards.

   * Validation before creation. A case that reaches a desk is a case a nurse
     acts on; it is much cheaper to refuse a malformed one here than to
     explain a phantom ambulance later.
   ========================================================================== */
'use strict';

const express = require('express');
const router = express.Router();

const { CASE_TYPES } = require('../data/caseTypes');
const { crewDivert, DIVERT_REASONS, createBroadcast, cancelBroadcast, markArrived, toAmbulanceStatus, crewTokenValid, recordPosition, hospitalEnd } = require('../services/broadcastService');
const routing = require('../services/routingService');
const fallback = require('../services/fallbackService');
const audit = require('../services/auditService');
const tracking = require('../services/trackingService');
const { getStore } = require('../store');
const { validateBroadcast } = require('../services/validation');
const { createRateLimiter } = require('../middleware/protect');
const ambulances = require('../services/ambulanceService');
const { currentPriority } = require('../services/triage');

/* ── Idempotency ────────────────────────────────────────────────────────────
   client_request_id -> { case_code, expires }. In-process because the
   deployment is a single instance; a multi-instance deployment would move
   this to the database or to Redis, and the TTL is the only tuning knob. */
const idemMap = new Map();
const IDEM_TTL = Number(process.env.REQUEST_IDEMPOTENCY_TTL_MS || 30 * 60 * 1000);

const idemSweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of idemMap.entries()) if (entry.expires < now) idemMap.delete(key);
}, 60_000);
if (idemSweeper.unref) idemSweeper.unref();

/* Generous on purpose: a refused emergency broadcast is a far worse failure
   than the flood this prevents. It is a runaway-client guard, not a policy. */
const broadcastLimiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'broadcasts' });
const readLimiter = createRateLimiter({ windowMs: 60_000, max: 600, name: 'status checks' });
/* One fix every 10 s per ambulance; many ambulances can share a mobile
   carrier's address, so the ceiling is per address and generous. */
const positionLimiter = createRateLimiter({ windowMs: 60_000, max: 600, name: 'position updates' });

router.get('/case-types', readLimiter, (req, res) => res.json(CASE_TYPES));

router.post('/requests', broadcastLimiter, async (req, res, next) => {
  const body = req.body || {};
  const crid = req.get('X-Client-Request-Id') || body.client_request_id || null;

  /* Which ambulance is sending this. A token, when sent, must be good; with
     none, the case is refused where ambulance sign-in is required
     (production) and sent unattributed elsewhere (development, tests). */
  let unit = null;
  const auth = req.get('Authorization') || '';
  const token = /^Bearer\s+(.+)$/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : null;
  if (token || ambulances.required()) {
    let v;
    try { v = await ambulances.verify(token); } catch (err) { return next(err); }
    if (!v.ok) return res.status(v.status).json({ success: false, reason: v.reason, message: v.message });
    unit = ambulances.caseStamp(v.ambulance);
  }


  if (crid && idemMap.has(crid)) {
    const entry = idemMap.get(crid);
    if (entry.expires > Date.now()) {
      const record = await getStore().getBroadcast(entry.case_code);
      /* 200, not 201: this repeat created nothing. The client can tell the
         difference and so can anybody reading the access log. */
      return res.status(200).json({
        id: entry.case_code,
        crew_token: entry.crew_token,
        hospitals_notified: record ? record.targets.length : 0,
        status: record && record.status,
        priority: currentPriority(record),
        expires_at: record && record.expires_at,
        call_ahead: (record && record.call_ahead) || [],
        idempotent_replay: true,
      });
    }
    idemMap.delete(crid);
  }

  const valid = validateBroadcast(body);
  if (!valid.ok) {
    return res.status(400).json({ success: false, reason: 'INVALID_REQUEST', field: valid.field, message: valid.message });
  }

  try {
    const record = await createBroadcast(body, req.app.get('io'), { ambulance: unit });
    /* The replay entry keeps the crew token so a retried POST (offline
       outbox, double flush) hands the same ambulance the same token. It
       lives only in process memory, for REQUEST_IDEMPOTENCY_TTL_MS. */
    if (crid) idemMap.set(crid, { case_code: record.case_code, crew_token: record.crew_token, expires: Date.now() + IDEM_TTL });
    res.status(201).json({
      id: record.case_code,
      crew_token: record.crew_token,
      hospitals_notified: record.targets.length,
      status: record.status,
      priority: record.priority,
      expires_at: record.expires_at,
      call_ahead: record.call_ahead || [],
      incident: record.incident || null,
    });
  } catch (err) {
    next(err);
  }
});

/* Everything below acts on one case and needs that case's crew token,
   sent as X-Crew-Token. A wrong token and a missing case look the same, so
   probing sequential codes learns nothing. */
function crewToken(req) { return req.get('X-Crew-Token') || (req.body && req.body.crew_token) || null; }
async function loadForCrew(req, res) {
  const record = await getStore().getBroadcast(req.params.code);
  if (!record || !crewTokenValid(record, crewToken(req))) {
    res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such case for this ambulance' });
    return null;
  }
  return record;
}

router.get('/requests/:code', readLimiter, async (req, res, next) => {
  try {
    const record = await loadForCrew(req, res);
    if (!record) return;
    res.json(toAmbulanceStatus(record));
  } catch (err) { next(err); }
});

router.post('/requests/:code/cancel', broadcastLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const result = await cancelBroadcast(req.params.code, req.app.get('io'));
    if (!result.ok && result.reason === 'NOT_FOUND') return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such case' });
    /* Too late: a hospital accepted (or the alert ended) before the cancel
       arrived. The case as it is now goes back, so the app can show it. */
    if (!result.ok) {
      const status = toAmbulanceStatus(result.record);
      return res.status(409).json(Object.assign({ success: false, reason: result.reason, case: status,
        message: result.reason === 'ALREADY_ACCEPTED' ? (status.accepted_by || 'A hospital') + ' has already accepted this patient.' : 'This alert has already ended.' }));
    }
    res.json(toAmbulanceStatus(result.record));
  } catch (err) { next(err); }
});

/* The socket is the normal path for arrival, because the crew's phone is
   already holding one. This exists for the case that matters most: the socket
   dropped somewhere between acceptance and the hospital forecourt, and the
   crew still has to be able to close the case. Arrival is always recorded at
   the accepting hospital; the body cannot name another. */
router.post('/requests/:code/arrived', broadcastLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const result = await markArrived(req.params.code, { actor: 'crew' }, req.app.get('io'));
    if (!result.ok) {
      const status = result.reason === 'NOT_FOUND' ? 404 : 409;
      return res.status(status).json({ success: false, reason: result.reason, message: result.message });
    }
    res.json(Object.assign({ success: true, already: !!result.already }, toAmbulanceStatus(result.record)));
  } catch (err) { next(err); }
});

/* GPS from the crew's phone. The socket is the normal path; this is the same
   thing over plain HTTP for when the socket is down — a phone switching
   between towers, a captive Wi-Fi, a proxy that will not upgrade — so the
   ER map keeps moving. Same checks, same code: recordPosition. */
router.post('/requests/:code/position', positionLimiter, async (req, res, next) => {
  try {
    const record = await loadForCrew(req, res);
    if (!record) return;
    const b = req.body || {};
    const r = recordPosition(record.case_code, record, {
      lat: b.lat, lng: b.lng, accuracy_m: b.accuracy_m, speed_kmh: b.speed_kmh, at: b.at,
    }, req.app.get('io'));
    if (!r.ok) {
      const status = r.reason === 'NOT_TRACKING' || r.reason === 'NO_ACCEPTOR' ? 409 : 400;
      return res.status(status).json({ success: false, reason: r.reason, message: r.message });
    }
    res.json({ success: true, message: r.message, approximate: !!r.approximate });
  } catch (err) { next(err); }
});

/* Navigation for the crew once a hospital has accepted: the road route from
   where the ambulance is now (its last GPS fix, else where it sent the case
   from) to the hospital end, turn-by-turn directions, and a link that opens
   the same trip in the phone's maps app. */
router.get('/requests/:code/route', readLimiter, async (req, res, next) => {
  try {
    const record = await loadForCrew(req, res);
    if (!record) return;
    if (record.status !== 'ACCEPTED' && record.status !== 'ARRIVED') {
      return res.status(409).json({ success: false, reason: 'NOT_ACCEPTED', message: 'No hospital has accepted this case yet.' });
    }
    const winner = record.targets.find(t => t.hospital_id === record.accepted_hospital_id) || {};
    const end = hospitalEnd(record);
    const live = tracking.snapshot(record.case_code);
    const lp = live.last_position;
    const from = lp ? { lat: lp.lat, lng: lp.lng } : (record.origin && record.origin.lat != null ? { lat: record.origin.lat, lng: record.origin.lng } : null);
    const route = record.status === 'ACCEPTED' && end && from ? await routing.routeFor(record.case_code, from, { lat: end.lat, lng: end.lng }) : null;
    res.json({
      success: true, case_code: record.case_code, status: record.status,
      hospital: { name: winner.name || null, phone: winner.contact || null, lat: end ? end.lat : null, lng: end ? end.lng : null, source: end ? end.source : null },
      from: from ? Object.assign({ source: lp ? 'gps' : 'sent-from', at: lp ? lp.at : record.created_at }, from) : null,
      route,
      live: { distance_km: live.distance_km == null ? null : live.distance_km, live_eta_minutes: live.live_eta_minutes, est_eta_minutes: live.est_eta_minutes, eta_source: live.eta_source },
      navigate_url: end ? 'https://www.google.com/maps/dir/?api=1&destination=' + end.lat + ',' + end.lng + '&travelmode=driving' : null,
    });
  } catch (err) { next(err); }
});

/* The crew diverts an accepted case (patient got worse, road blocked…): it
   is offered to the other GoldenHour hospitals nearby and the accepting desk
   is told the ambulance is not coming. */
router.get('/requests/:code/divert-reasons', readLimiter, (req, res) => res.json({ success: true, reasons: DIVERT_REASONS }));
router.post('/requests/:code/divert', broadcastLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const r = await crewDivert(req.params.code, req.body || {}, req.app.get('io'));
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.json(Object.assign({ success: true, offered_to: r.offered_to }, toAmbulanceStatus(r.record)));
  } catch (err) { next(err); }
});

/* v9.8: the crew's side of the working parts — messages with the ER and
   the on-the-way checklist. */
const extras = require('../services/caseExtrasService');
const extrasLimiter = createRateLimiter({ windowMs: 60_000, max: 120, name: 'case-extras' });
router.post('/requests/:code/message', extrasLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const r = await extras.addMessage(req.params.code, { kind: 'crew' }, (req.body || {}).text, req.app.get('io'));
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.json(Object.assign({ success: true, message: r.message }, toAmbulanceStatus(r.record)));
  } catch (err) { next(err); }
});
router.post('/requests/:code/checklist', extrasLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const b = req.body || {};
    const r = await extras.setCrewItem(req.params.code, b.item, b.done !== false, req.app.get('io'));
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.json(Object.assign({ success: true }, toAmbulanceStatus(r.record)));
  } catch (err) { next(err); }
});

/* v10: the crew signs the handover at the door; once the ER has signed too,
   the PDF is kept with the case and the crew can open it. */
router.post('/requests/:code/sign', extrasLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const r = await extras.signHandover(req.params.code, { kind: 'crew' }, req.body || {}, req.app.get('io'));
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.json(Object.assign({ success: true }, toAmbulanceStatus(r.record)));
  } catch (err) { next(err); }
});
/* v10: video-call relay credentials for the crew of this case. */
router.get('/requests/:code/ice', extrasLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({ success: true }, require('../services/turnService').iceFor('crew-' + req.params.code)));
  } catch (err) { next(err); }
});

/* v10: green corridor. The crew asks; the answer is a private live link and
   the traffic-control contacts for the area, for the app to put in a text
   message the crew sends themselves. */
const corridor = require('../services/corridorService');
router.post('/requests/:code/corridor', extrasLimiter, async (req, res, next) => {
  try {
    if (!(await loadForCrew(req, res))) return;
    const r = await corridor.request(req.params.code, { kind: 'crew' }, corridor.defaultDeps());
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    audit.record(req.params.code, 'CORRIDOR_REQUESTED', { by: 'crew', contacts: r.contacts.length }, { kind: 'crew' });
    const io = req.app.get('io');
    if (io && r.record.accepted_hospital_id) io.to('hospital_' + r.record.accepted_hospital_id).emit('case:corridor', { case_code: req.params.code, corridor: corridor.publicCorridor(r.record) });
    res.json({ success: true, path: r.path, contacts: r.contacts, message: r.message, link_hours: corridor.LINK_HOURS });
  } catch (err) { next(err); }
});
/* The public side of the link: where the ambulance is, its route and destination. No patient details. */
router.get('/corridor/:token', readLimiter, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const v = await corridor.view(req.params.token, corridor.defaultDeps());
    if (!v) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'This green-corridor link has ended or is not valid.' });
    res.json(Object.assign({ success: true }, v));
  } catch (err) { next(err); }
});

/* The phone opens the PDF in its own browser or viewer, which cannot send
   the crew token header, so the app first asks for a short-lived link. The
   ticket only opens this one PDF, for five minutes. */
const pdfTickets = new Map();
const PDF_TICKET_MS = 5 * 60_000;
router.post('/requests/:code/handover-pdf/link', extrasLimiter, async (req, res, next) => {
  try {
    const record = await loadForCrew(req, res);
    if (!record) return;
    if (!record.handover_pdf) return res.status(404).json({ success: false, reason: 'NOT_SIGNED', message: 'The handover has not been signed by both sides yet.' });
    const now = Date.now();
    for (const [k, v] of pdfTickets) if (v.exp < now) pdfTickets.delete(k);
    if (pdfTickets.size > 5000) pdfTickets.clear();
    const ticket = require('crypto').randomBytes(24).toString('base64url');
    pdfTickets.set(ticket, { code: record.case_code, exp: now + PDF_TICKET_MS });
    res.json({ success: true, ticket, path: '/requests/' + encodeURIComponent(record.case_code) + '/handover-pdf?ticket=' + ticket, expires_in: PDF_TICKET_MS / 1000 });
  } catch (err) { next(err); }
});
function ticketValid(req) {
  const t = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const v = t && pdfTickets.get(t);
  return !!v && v.exp >= Date.now() && v.code === req.params.code;
}
router.get('/requests/:code/handover-pdf', extrasLimiter, async (req, res, next) => {
  try {
    if (!ticketValid(req) && !(await loadForCrew(req, res))) return;
    const r = await extras.handoverPdf(req.params.code, { kind: 'crew' });
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + r.filename + '"', 'X-Content-SHA256': r.sha256, 'Cache-Control': 'private, no-store' }).send(r.content);
  } catch (err) { next(err); }
});

/* Nobody took the case (every hospital declined, or none answered before it
   expired): the nearest government hospital with an emergency department,
   by road, never one of the hospitals already asked. `lat`/`lng` are where
   the ambulance is now; `hospital_id` keeps an existing destination and only
   refreshes its route. */
router.get('/requests/:code/fallback', readLimiter, async (req, res, next) => {
  try {
    const record = await loadForCrew(req, res);
    if (!record) return;
    if (record.status !== 'REJECTED' && record.status !== 'EXPIRED') {
      return res.status(409).json({ success: false, reason: 'NOT_UNANSWERED', message: 'This case is not waiting for a fallback hospital.' });
    }
    const q = req.query || {};
    const lat = Number(q.lat), lng = Number(q.lng);
    const from = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null;
    const hospitalId = q.hospital_id != null && /^\d+$/.test(String(q.hospital_id)) ? Number(q.hospital_id) : null;
    const body = await fallback.suggestCached(record, from, { hospitalId });
    if (!body.ok) return res.status(409).json({ success: false, reason: body.reason, message: body.message });
    if (body.hospital && hospitalId == null) {
      try {
        if (!audit.list(record.case_code).some(e => e.event_type === 'FALLBACK_SUGGESTED')) {
          audit.record(record.case_code, 'FALLBACK_SUGGESTED', { hospital_id: body.hospital.hospital_id, distance_km: body.hospital.distance_km, drive_minutes: body.hospital.drive_minutes }, { kind: 'system' });
        }
      } catch (_) { /* best effort */ }
    }
    const h = body.hospital;
    res.json({
      success: true, case_code: record.case_code, status: record.status,
      reason: record.status === 'REJECTED' ? 'ALL_DECLINED' : 'NO_ANSWER',
      hospital: h ? Object.assign({ source: 'directory' }, h) : null,
      alternatives: body.alternatives, route: body.route || null,
      from: body.from ? Object.assign({ source: from ? 'gps' : 'sent-from' }, body.from) : null,
      radius_km: body.radius_km, excluded: body.excluded, declined: body.declined, message: body.message || null,
      navigate_url: h ? 'https://www.google.com/maps/dir/?api=1&destination=' + h.lat + ',' + h.lng + '&travelmode=driving' : null,
    });
  } catch (err) { next(err); }
});

module.exports = router;
