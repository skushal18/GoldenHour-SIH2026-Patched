/* ============================================================================
   v5 broadcastService — Part II–V extensions.

   Adds:
     - match_score and match_reasons on each target's card
     - track, last_position, live_eta_minutes, eta_source on the record
     - emergencyNeeds attached to the card
     - patient_history kept on every patient edit (bounded to 40 entries)
     - audit hook on every state transition
   ========================================================================== */
'use strict';
const crypto = require('crypto');
const tracking = require('./trackingService');
const hospitalsConfig = require('../config/hospitals');
const security = require('../config/security');
const { getStore, getAccounts } = require('../store');
const { CASE_TYPES, labelFor, categoryFor } = require('../data/caseTypes');
const { haversine, roundKm, computePriority, criticalFlags } = require('./triage');
const capacity = require('./capacityService');
const match = require('./matchService');
const audit = require('./auditService');
const directory = require('./directoryService');
const deskLocation = require('./deskLocationService');
const screens = require('./screenService');
const profile = require('./profileService');
const extras = require('./caseExtrasService');
const incidents = require('./incidentService');

const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const text = v => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

/* ── Crew tokens ─────────────────────────────────────────────────────────
   Case codes are sequential (GH-2026-0001, -0002 …), so a code alone is not a
   secret. Every broadcast mints a random crew token, returned once to the
   ambulance that created it; reading the patient details, editing them,
   sharing GPS, reporting a delay, cancelling and closing the case all
   require it. Only its SHA-256 is stored. */
function newCrewToken() { return crypto.randomBytes(24).toString('base64url'); }
function hashToken(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function crewTokenValid(record, token) {
  if (!record || !record.crew_token_hash || !token) return false;
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(String(record.crew_token_hash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ── Targets ─────────────────────────────────────────────────────────────
   Only hospitals with an active GoldenHour login can receive and accept a
   case, so those are the targets. The rest of the national directory still
   matters: the nearest hospitals that are NOT on GoldenHour are returned to
   the crew as "call ahead" options, with their phone numbers.

   HACKATHON_MODE: every hospital with a login is alerted regardless of
   distance, so a demo does not depend on where the venue is.
   DESK_AUTH=ip (LAN rehearsal): the two hardcoded demo laptops, as before. */
function targetFrom(h, lat, lng) {
  return {
    hospital_id: h.hospital_id, name: h.name, contact: h.contact || null,
    lat: h.lat === undefined ? null : h.lat, lng: h.lng === undefined ? null : h.lng,
    distance_km: roundKm(haversine(lat, lng, h.lat, h.lng)), status: 'PENDING',
    coord_source: h.coord_source || null,
  };
}

async function resolveTargets(origin, radiusKm, screenEval) {
  const inRange = await resolveInRange(origin, radiusKm);
  const required = screenEval && Array.isArray(screenEval.required) ? screenEval.required : [];
  if (!required.length || security.deskAuthMode() !== 'jwt') return { targets: inRange, match: null };
  const capable = inRange.filter(t => required.every(cap => profile.has(t.hospital_id, cap)));
  /* A screened case goes only to the hospitals that can treat it — when there
     are any in range. Otherwise everyone in range gets it, and says so. */
  return capable.length
    ? { targets: capable, match: { required, matched: true, capable: capable.length, in_range: inRange.length } }
    : { targets: inRange, match: { required, matched: false, capable: 0, in_range: inRange.length } };
}

async function resolveInRange(origin, radiusKm) {
  const lat = origin ? num(origin.lat) : null;
  const lng = origin ? num(origin.lng) : null;
  const radius = num(radiusKm) || 15;

  if (security.deskAuthMode() !== 'jwt') {
    const laptops = hospitalsConfig.HOSPITAL_LAPTOPS.map(h => targetFrom(h, lat, lng));
    if (hospitalsConfig.HACKATHON_MODE) return laptops;
    return laptops.filter(h => h.distance_km !== null && h.distance_km <= radius);
  }

  const ids = await getAccounts().activeHospitalIds();
  const onBoard = ids.map(id => directory.getActive(id)).filter(Boolean).map(h => targetFrom(h, lat, lng));
  const sorted = onBoard.sort((a, b) => (a.distance_km == null ? 1e9 : a.distance_km) - (b.distance_km == null ? 1e9 : b.distance_km));
  if (hospitalsConfig.HACKATHON_MODE) return sorted;
  return sorted.filter(h => h.distance_km !== null && h.distance_km <= radius);
}

/** Nearest emergency-capable hospitals that have no GoldenHour login. */
async function callAheadOptions(origin, radiusKm, excludeIds) {
  const lat = origin ? num(origin.lat) : null;
  const lng = origin ? num(origin.lng) : null;
  if (lat === null || lng === null) return [];
  const exclude = new Set(excludeIds || []);
  try {
    const onBoard = new Set(await getAccounts().activeHospitalIds());
    return directory.nearbyReliable(lat, lng, Math.max(num(radiusKm) || 15, 10), {
      emergencyOnly: true, limit: 5,
      filter: h => !onBoard.has(h.hospital_id) && !exclude.has(h.hospital_id) && !!h.contact,
    }).map(h => ({ hospital_id: h.hospital_id, name: h.name, distance_km: h.distance_km, phone: h.contact,
      lat: h.lat, lng: h.lng, district: h.district, location_quality: directory.locationOk(h) ? 'listed' : 'approximate' }));
  } catch (_) { return []; }
}

/* ── Shapes ─────────────────────────────────────────────────────────── */
function lifecycleFor(record) {
  if (!record) return 'resolved';
  if (record.status === 'ARRIVED') return 'resolved';
  if (record.status === 'ACCEPTED') return 'active';
  return record.status === 'PENDING' ? 'pending' : 'resolved';
}

/* Phone and browser alerts (pushService). Never awaited by the caller and
   never throws: the desk screen and the crew must not wait on a push service. */
function pushAlert(hospitalId, message) {
  try {
    require('./pushService').notifyHospital(hospitalId, message)
      .catch(e => console.warn('push failed for hospital ' + hospitalId + ': ' + (e && e.message)));
  } catch (e) { console.warn('push unavailable: ' + (e && e.message)); }
}
function alertText(record) {
  const prio = { RED: 'RED · critical', AMBER: 'AMBER · urgent', GREEN: 'GREEN · stable' }[record.priority_now || record.priority] || '';
  const eta = record.eta_minutes != null ? ' · ETA ' + record.eta_minutes + ' min' : '';
  return { title: (prio ? prio + ' — ' : '') + (record.chief_complaint || 'Emergency'), body: record.case_code + eta + ' · Open the ER desk to accept.' };
}

function toDashboardCard(record, hospitalId) {
  const mine = record.targets.find(t => t.hospital_id === Number(hospitalId)) || null;
  const winner = record.accepted_hospital_id
    ? record.targets.find(t => t.hospital_id === record.accepted_hospital_id)
    : null;
  const ownTrack = record.status === 'ACCEPTED' && Number(hospitalId) === Number(record.accepted_hospital_id);
  const live = ownTrack ? tracking.snapshot(record.case_code) : {};
  const myCap = mine ? capacity.get(mine.hospital_id) : null;
  const score = mine ? match.scoreFor(record, mine, myCap) : null;
  const reasons = mine ? match.reasonsFor(record, mine, myCap) : [];
  return {
    case_code: record.case_code, status: record.status, priority: record.priority,
    created_at: record.created_at, expires_at: record.expires_at,
    chief_complaint: record.chief_complaint, case_category: record.case_category,
    patient: record.patient, critical_flags: record.critical_flags,
    stroke_assessment: record.stroke_assessment || null, notes: record.notes,
    ambulance_id: record.ambulance_id, eta_minutes: record.eta_minutes,
    origin: record.origin, images: record.images || [],
    hospitals_notified: record.targets.length, distance_km: mine ? mine.distance_km : null,
    /* hospitals the case is waiting on right now (after a transfer, not the one that handed it on) */
    offered_now: record.targets.filter(t => t.status === 'PENDING').length,
    my_status: mine ? mine.status : null,
    accepted_hospital_id: record.accepted_hospital_id || null,
    accepted_by: winner ? winner.name : null,
    accepted_at: record.accepted_at || null, arrived_at: record.arrived_at || null,
    lifecycle: lifecycleFor(record),
    last_patient_updated_at: record.last_patient_updated_at || record.accepted_at || null,
    /* v5 additions */
    match_score: score, match_reasons: reasons,
    needs: match.needsFromCase(record),
    last_position: live.last_position || null,
    track: live.track || [],
    tracking_hospital: ownTrack ? hospitalEnd(record) : null,
    remaining_distance_km: live.distance_km == null ? null : live.distance_km,
    live_eta_minutes: live.live_eta_minutes == null ? null : live.live_eta_minutes,
    est_eta_minutes: live.est_eta_minutes == null ? null : live.est_eta_minutes,
    moving_kmh: live.moving_kmh == null ? null : live.moving_kmh,
    eta_source: live.eta_source || 'crew',
    patient_history: record.patient_history || [],
    capacity: myCap || null,
    /* v9.3: when another hospital handed this case on (it could not take
       the patient after accepting): who, why and when. */
    transferred_from: Array.isArray(record.transfers) && record.transfers.length ? record.transfers[record.transfers.length - 1] : null,
    transfers: Array.isArray(record.transfers) ? record.transfers : [],
    /* v9.8 */
    image_tags: Array.isArray(record.image_tags) ? record.image_tags : [],
    handover: record.handover || null,
    screen: record.screen || null,
    capability_match: record.capability_match || null,
    priority_now: record.priority_now || null,
    extras: mine && (Number(hospitalId) === Number(record.accepted_hospital_id)) ? extras.view(record) : null,
    incident: record.incident || null,
    corridor: require('./corridorService').publicCorridor(record),
  };
}

function toAmbulanceStatus(record) {
  const winner = record.accepted_hospital_id
    ? record.targets.find(t => t.hospital_id === record.accepted_hospital_id)
    : null;
  const body = {
    id: record.case_code, status: record.status,
    hospitals_notified: record.targets.length,
    accepted_by: winner ? winner.name : null, priority: record.priority,
  };
  if (winner) {
    body.accepted_hospital = {
      name: winner.name, hospital_id: winner.hospital_id,
      distance_km: winner.distance_km, eta_min: record.eta_minutes || null,
      phone: winner.contact || null, lat: winner.lat, lng: winner.lng,
    };
  }
  /* A transfer is under way: the crew hears who stepped back and why. */
  if (record.status === 'PENDING' && Array.isArray(record.transfers) && record.transfers.length) {
    const t = record.transfers[record.transfers.length - 1];
    body.transfer = { from: t.from_name, reason: t.reason_label, note: t.note || null, mode: t.mode, to: t.to_name || null, at: t.at, by: t.by || 'hospital' };
  }
  /* v9.8: the shared working parts (messages, bay, ER prep, teams). */
  if (record.status === 'ACCEPTED' || record.status === 'ARRIVED') body.extras = extras.view(record);
  if (record.screen && record.screen.label) body.screen = { label: record.screen.label, result: record.screen.result };
  if (record.capability_match) body.capability_match = record.capability_match;
  if (record.incident) body.incident = record.incident;
  if (record.corridor) body.corridor = require('./corridorService').publicCorridor(record);
  if (Array.isArray(record.call_ahead) && record.call_ahead.length &&
      (record.status !== 'ACCEPTED' && record.status !== 'ARRIVED')) {
    body.call_ahead = record.call_ahead;
  }
  if (record.status === 'ACCEPTED' || record.status === 'ARRIVED') {
    body.patient = record.patient || null;
    body.notes = record.notes || null;
    body.arrived_at = record.arrived_at || null;
    body.last_patient_updated_at = record.last_patient_updated_at || record.accepted_at || null;
    const live = record.status === 'ACCEPTED' ? tracking.snapshot(record.case_code) : {};
    body.live_eta_minutes = live.live_eta_minutes == null ? null : live.live_eta_minutes;
    body.est_eta_minutes = live.est_eta_minutes == null ? null : live.est_eta_minutes;
    body.remaining_distance_km = live.distance_km == null ? null : live.distance_km;
    body.eta_source = live.eta_source || 'crew';
    body.position_at = live.last_position ? live.last_position.at : null;
  }
  return body;
}

/* ── Live position ──────────────────────────────────────────────────────
   The hospital end of the map and the ETA: the accepting desk's own reported
   location when it is usable, else the hospital's directory address. */
function hospitalEnd(record) {
  if (!record || !record.accepted_hospital_id) return null;
  const eff = deskLocation.effective(record.accepted_hospital_id);
  if (eff) return eff;
  const winner = record.targets.find(t => t.hospital_id === record.accepted_hospital_id);
  return winner && winner.lat != null && winner.lng != null
    ? { lat: Number(winner.lat), lng: Number(winner.lng), source: 'directory', accuracy_m: null, at: null, coord_source: winner.coord_source || null, reason: 'NO_DESK_FIX' }
    : null;
}

/**
 * Record one GPS fix from the crew, by socket or by the HTTP fallback.
 * Returns { ok, reason?, message }.
 */
function recordPosition(code, record, pos, io) {
  if (record.status !== 'ACCEPTED' || record.arrived_at) return { ok: false, reason: 'NOT_TRACKING', message: 'Case is not in tracking state' };
  if (!pos || pos.lat == null || pos.lng == null) return { ok: false, reason: 'INVALID_COORD', message: 'lat/lng required' };
  const winner = record.targets.find(t => t.hospital_id === record.accepted_hospital_id);
  if (!winner) return { ok: false, reason: 'NO_ACCEPTOR', message: 'No accepting hospital' };
  const end = hospitalEnd(record) || { lat: null, lng: null };

  const r = tracking.append(code, end.lat, end.lng, {
    lat: pos.lat, lng: pos.lng,
    accuracy_m: pos.accuracy_m == null ? null : Number(pos.accuracy_m),
    speed_kmh: pos.speed_kmh == null ? null : Number(pos.speed_kmh),
    source: 'gps',
    at: pos.at || new Date().toISOString(),
  });
  if (r.error) return { ok: false, reason: r.error, message: 'Location fix is invalid, too rough (over ' + tracking.MAX_ACCURACY_M + ' m) or too old' };
  if (r.throttled) return { ok: true, message: 'throttled' };
  if (r.duplicate) return { ok: true, message: 'duplicate' };

  const live = tracking.snapshot(code);
  audit.record(code, 'POSITION', { lat: r.point.lat, lng: r.point.lng, accuracy_m: r.point.accuracy_m,
    live_eta: r.record.live_eta_minutes, eta_source: r.record.eta_source }, { kind: 'crew' });
  if (io) {
    /* The accepting hospital gets the full position. */
    io.to(`hospital_${record.accepted_hospital_id}`).emit('case:position', {
      case_code: code, lat: r.point.lat, lng: r.point.lng,
      accuracy_m: r.point.accuracy_m, approximate: r.point.approximate, speed_kmh: r.point.speed_kmh,
      source: r.point.source, at: r.point.at,
      distance_km: live.distance_km, live_eta_minutes: live.live_eta_minutes, eta_source: live.eta_source,
      est_eta_minutes: live.est_eta_minutes, moving_kmh: live.moving_kmh,
      hospital: hospitalEnd(record),
    });
    /* The crew gets only the derived ETA and distance. */
    io.to(`case_${code}`).emit('case:position', {
      case_code: code, distance_km: live.distance_km,
      live_eta_minutes: live.live_eta_minutes, est_eta_minutes: live.est_eta_minutes,
      eta_source: live.eta_source, at: r.point.at, approximate: r.point.approximate,
    });
  }
  /* "Arriving in about 2 minutes", once per case: the bay should be ready. */
  const etaNow = live.live_eta_minutes != null ? live.live_eta_minutes : live.est_eta_minutes;
  if (etaNow != null && etaNow <= 2 && !record.arrived_at && require('./pushService').arrivingOnce(code)) {
    pushAlert(record.accepted_hospital_id, { kind: 'arriving', case_code: code, category: record.case_category, priority: record.priority_now || record.priority,
      title: 'Arriving in about ' + Math.max(1, Math.round(etaNow)) + ' min — ' + code,
      body: (record.chief_complaint || 'Ambulance') + (live.distance_km != null ? ' · ' + (live.distance_km < 1 ? Math.round(live.distance_km * 1000) + ' m' : live.distance_km.toFixed(1) + ' km') + ' away' : '') });
  }
  return { ok: true, message: 'ok', approximate: r.point.approximate };
}

/** A desk reported a new location: move the hospital end of its live cases. */
async function retargetHospital(hospitalId) {
  const end = deskLocation.effective(hospitalId);
  if (!end) return 0;
  const records = await getStore().listForHospital(hospitalId);
  let n = 0;
  for (const rec of records) {
    if (rec.status === 'ACCEPTED' && Number(rec.accepted_hospital_id) === Number(hospitalId) && !rec.arrived_at) {
      if (tracking.retarget(rec.case_code, end.lat, end.lng)) n++;
    }
  }
  return n;
}

/* ── Handover (ATMIST) ─────────────────────────────────────────────────
   Age and Signs come from the case itself; the crew adds Time (how long ago
   it happened), Mechanism, Injuries/illness and Treatment given. */
const IMAGE_TAGS = ['ecg', 'scene', 'wound', 'medicine', 'other'];
const TREATMENTS = {
  oxygen: 'Oxygen', iv_access: 'IV access', iv_fluids: 'IV fluids', cpr: 'CPR', defib: 'Defibrillation',
  airway: 'Airway adjunct', c_collar: 'Cervical collar', splint: 'Splint', tourniquet: 'Tourniquet',
  dressing: 'Pressure dressing', aspirin: 'Aspirin', nitrate: 'GTN / nitrate', glucose: 'Glucose given',
  nebuliser: 'Nebuliser', pain_relief: 'Pain relief', adrenaline: 'Adrenaline',
};
function cleanHandover(h) {
  if (!h || typeof h !== 'object') return null;
  const out = {
    minutes_ago: num(h.minutes_ago),
    mechanism: text(h.mechanism) ? String(h.mechanism).slice(0, 120) : null,
    injuries: text(h.injuries) ? String(h.injuries).slice(0, 200) : null,
    treatment: Array.isArray(h.treatment) ? Array.from(new Set(h.treatment.filter(t => TREATMENTS[t]))) : [],
  };
  return out.minutes_ago === null && !out.mechanism && !out.injuries && !out.treatment.length ? null : out;
}

/* ── Create ─────────────────────────────────────────────────────────── */
async function createBroadcast(body, io, opts) {
  const unit = opts && opts.ambulance ? opts.ambulance : null;
  const store = getStore();
  const payload = body || {};
  const vitals = payload.vitals || {};
  /* v10: a patient from a declared mass-casualty incident carries the
     field-triage colour the crew gave; it can raise the priority, never
     lower what the vitals say. */
  const incident = incidents.tagFor(payload.incident_id, payload.mci_triage);
  const RANK = { GREEN: 1, AMBER: 2, RED: 3 };
  const computed = computePriority(vitals, payload.consciousness, payload.case_type_id);
  const priority = incident && incident.triage_priority && RANK[incident.triage_priority] > (RANK[computed] || 0) ? incident.triage_priority : computed;
  const screenEval = screens.evaluate(payload.screen, { age: num(payload.age), category: categoryFor(payload.case_type_id) });
  const resolved = await resolveTargets(payload.origin, payload.broadcast_radius_km, screenEval);
  const targets = resolved.targets;
  const callAhead = await callAheadOptions(payload.origin, payload.broadcast_radius_km, targets.map(t => t.hospital_id));
  const crewToken = newCrewToken();
  const createdAt = new Date();
  /* Nobody on GoldenHour within range: expire at once, so the crew is told
     within one expiry tick and sees the call-ahead list, instead of waiting
     three minutes on a case no desk can see. */
  const expiresAt = new Date(createdAt.getTime() + (targets.length ? hospitalsConfig.ACCEPT_WINDOW_SECONDS * 1000 : 0));

  const record = {
    case_code: null, case_id: null, status: 'PENDING', priority,
    created_at: createdAt.toISOString(), expires_at: expiresAt.toISOString(),
    accepted_hospital_id: null, accepted_at: null, arrived_at: null,
    case_type_id: num(payload.case_type_id),
    chief_complaint: labelFor(payload.case_type_id),
    case_category: categoryFor(payload.case_type_id),
    patient: {
      age: num(payload.age), gender: payload.gender || 'U',
      blood_group: text(payload.blood_group),
      consciousness: text(payload.consciousness),
      vitals: {
        systolic_bp: num(vitals.systolic_bp), diastolic_bp: num(vitals.diastolic_bp),
        heart_rate: num(vitals.heart_rate), resp_rate: num(vitals.resp_rate),
        spo2: num(vitals.spo2), glucose: num(vitals.glucose),
      },
    },
    critical_flags: criticalFlags(vitals, payload.consciousness, payload.case_type_id),
    stroke_assessment: payload.stroke_assessment || null,
    origin: {
      lat: payload.origin ? num(payload.origin.lat) : null,
      lng: payload.origin ? num(payload.origin.lng) : null,
      accuracy_m: payload.origin ? num(payload.origin.accuracy_m) : null,
      source: payload.origin ? (text(payload.origin.source) || 'gps') : 'gps',
    },
    radius_km: num(payload.broadcast_radius_km),
    eta_minutes: num(payload.eta_minutes),
    notes: text(payload.notes), ambulance_id: unit ? unit.registration : text(payload.ambulance_id),
    /* The signed-in vehicle that sent the case; the body cannot claim another. */
    ambulance: unit,
    images: Array.isArray(payload.images) ? payload.images.slice(0, 4) : [],
    /* v9.8: what each photo is (ECG first), the ATMIST handover and the
       field screen, and how the screen chose the hospitals. */
    image_tags: Array.isArray(payload.image_tags) ? payload.image_tags.slice(0, 4).map(t => (IMAGE_TAGS.indexOf(t) !== -1 ? t : 'other')) : [],
    handover: cleanHandover(payload.handover),
    screen: screenEval,
    capability_match: resolved.match,
    targets,
    /* v5 */
    track: [], last_position: null, live_eta_minutes: null, eta_source: 'crew',
    patient_history: [],
    crew_token_hash: hashToken(crewToken),
    call_ahead: callAhead,
    incident,
  };
  /* Two simultaneous broadcasts can be handed the same next code by a
     count-based allocator; the primary key rejects the second, so take the
     next code and try again rather than failing an emergency with a 500. */
  let caseCode = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    caseCode = await store.nextCaseCode();
    record.case_code = caseCode;
    try { await store.insertBroadcast(record); break; }
    catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY' && attempt < 4) continue;
      throw err;
    }
  }

  audit.record(caseCode, 'BROADCAST_CREATED', {
    priority, case_category: record.case_category, targets: targets.length,
    radius_km: record.radius_km, origin_source: record.origin.source,
    incident_id: incident ? incident.incident_id : undefined, mci_triage: incident ? incident.triage : undefined,
  }, { kind: 'crew' });

  if (io) {
    for (const t of targets) io.to(`hospital_${t.hospital_id}`).emit('broadcast:new', toDashboardCard(record, t.hospital_id));
  }
  for (const t of targets) pushAlert(t.hospital_id, Object.assign({ kind: 'new', case_code: caseCode, category: record.case_category, priority }, alertText(record)));
  console.log(`📡 ${caseCode} ${priority} "${record.chief_complaint}" → ${targets.length ? targets.map(t => `#${t.hospital_id} ${t.name}`).join(' + ') : 'no hospital on GoldenHour in range'}`);
  /* A copy: the stored record keeps only the hash, never the token itself. */
  return Object.assign({}, record, { crew_token: crewToken });
}

/* ── Accept ─────────────────────────────────────────────────────────── */
async function acceptBroadcast(caseCode, hospitalId, io, by) {
  const store = getStore();
  const result = await store.claim(caseCode, hospitalId);
  if (!result.ok) {
    const winner = result.record && result.record.accepted_hospital_id
      ? result.record.targets.find(t => t.hospital_id === result.record.accepted_hospital_id) : null;
    return { ok: false, reason: result.reason,
      accepted_by: winner ? winner.name : null,
      accepted_hospital_id: result.record ? result.record.accepted_hospital_id : null,
      record: result.record };
  }
  const record = result.record;
  const winner = record.targets.find(t => t.hospital_id === Number(hospitalId));

  audit.record(caseCode, 'ACCEPTED', {
    hospital_id: Number(hospitalId),
    seconds_to_accept: Math.round((Date.now() - new Date(record.created_at).getTime())/1000),
    needs_met: (() => {
      const c = capacity.get(Number(hospitalId));
      if (!c) return null;
      const needs = match.needsFromCase(record);
      return !(needs.needs_ventilator && (c.ventilators_available|0)===0)
          && !(needs.needs_blood && !c.blood_available)
          && !(needs.needs_imaging && !c.ct_available)
          && !(needs.needs_ot && !c.ot_available)
          && !(needs.needs_cathlab && !c.cathlab_available);
    })(),
    by: by && by.username ? by.username : undefined,
  }, by || { kind: 'desk', hospital_id: Number(hospitalId) });

  if (io) {
    for (const t of record.targets) {
      io.to(`hospital_${t.hospital_id}`).emit('broadcast:claimed', {
        case_code: record.case_code, accepted_hospital_id: Number(hospitalId),
        accepted_by: winner ? winner.name : null, accepted_at: record.accepted_at,
        won: t.hospital_id === Number(hospitalId),
      });
    }
    io.to(`case_${record.case_code}`).emit('case:status', toAmbulanceStatus(record));
    io.to(`case_${record.case_code}`).emit('case:position', { case_code: record.case_code, status: 'tracking_started' });
  }
  console.log(`✅ ${caseCode} accepted by #${hospitalId} ${winner ? winner.name : ''}`);
  return { ok: true, record };
}

/* ── Decline / cancel / expire ─────────────────────────────────────── */
async function declineBroadcast(caseCode, hospitalId, io, by) {
  const store = getStore();
  const result = await store.decline(caseCode, hospitalId);
  if (!result.ok) return result;
  audit.record(caseCode, 'DECLINED', { hospital_id: Number(hospitalId), by: by && by.username ? by.username : undefined,
    seconds_to_answer: Math.round((Date.now() - new Date(result.record.created_at).getTime()) / 1000) }, by || { kind: 'desk', hospital_id: Number(hospitalId) });
  if (io) {
    io.to(`hospital_${hospitalId}`).emit('broadcast:declined', { case_code: caseCode, hospital_id: Number(hospitalId) });
    if (result.record.status === 'REJECTED') {
      /* Everybody turned it down. The crew has to hear that immediately — it
         is the moment they need to widen the radius or call ahead by voice —
         and every desk should drop the card rather than leave it sitting
         there unanswerable. (This line previously referenced an undeclared
         `record`, so it threw instead of notifying anyone.) */
      for (const t of result.record.targets) {
        io.to(`hospital_${t.hospital_id}`).emit('broadcast:expired', { case_code: caseCode, reason: 'REJECTED' });
      }
      io.to(`case_${caseCode}`).emit('case:status', toAmbulanceStatus(result.record));
    }
  }
  return result;
}
async function cancelBroadcast(caseCode, io) {
  const store = getStore();
  const result = await store.cancel(caseCode);
  if (!result.ok) return result;
  audit.record(caseCode, 'CANCELLED', {}, { kind: 'crew' });
  if (io) {
    for (const t of result.record.targets) {
      io.to(`hospital_${t.hospital_id}`).emit('broadcast:cancelled', { case_code: caseCode });
    }
    io.to(`case_${caseCode}`).emit('case:status', toAmbulanceStatus(result.record));
  }
  return result;
}

/* ── Patient update ─────────────────────────────────────────────────── */
const PATIENT_SCALAR_KEYS = ['age', 'gender', 'blood_group', 'consciousness'];
const PATIENT_NOTES_KEY = 'notes';
const PATIENT_VITAL_KEYS = ['systolic_bp', 'diastolic_bp', 'heart_rate', 'resp_rate', 'spo2', 'glucose'];

function numOrNull(v){ if (v===null||v===undefined||v==='') return null; const n=Number(v); return Number.isFinite(n)?n:null; }
function textOrNull(v, max){ if (v===null||v===undefined) return null; const s=String(v).trim(); if(!s) return null; return s.length>max?s.slice(0,max):s; }

async function updatePatient(caseCode, patch, io) {
  const store = getStore();
  const record = await store.getBroadcast(caseCode);
  if (!record) return { ok:false, reason:'NOT_FOUND', message:'Case not found' };
  if (record.status === 'ARRIVED' || record.status === 'CANCELLED' ||
      record.status === 'EXPIRED' || record.status === 'REJECTED')
    return { ok:false, reason:'NOT_ACTIVE', message:'Case is no longer active.' };
  if (record.status !== 'ACCEPTED')
    return { ok:false, reason:'NOT_ACCEPTED', message:'No hospital has accepted this case.' };

  const before = JSON.parse(JSON.stringify(record.patient || {}));
  const cleanPatient = Object.assign({}, record.patient || {});
  for (const key of PATIENT_SCALAR_KEYS) {
    if (!(key in patch)) continue;
    if (key === 'age') {
      const n = numOrNull(patch.age);
      if (n !== null && (n < 0 || n > 120)) return { ok:false, reason:'INVALID_AGE' };
      cleanPatient.age = n;
    } else if (key === 'gender') {
      if (patch.gender !== null && patch.gender !== undefined && !['M','F','O','U'].includes(String(patch.gender)))
        return { ok:false, reason:'INVALID_GENDER' };
      cleanPatient.gender = (patch.gender === null || patch.gender === undefined) ? null : String(patch.gender);
    } else {
      cleanPatient[key] = textOrNull(patch[key], 16);
    }
  }
  if ('vitals' in patch && patch.vitals && typeof patch.vitals === 'object' && !Array.isArray(patch.vitals)) {
    const v = patch.vitals;
    const cleanVitals = Object.assign({}, cleanPatient.vitals || {});
    for (const key of PATIENT_VITAL_KEYS) {
      if (!(key in v)) continue;
      const n = numOrNull(v[key]);
      if (n !== null) {
        const ranges = {
          systolic_bp:[40,300], diastolic_bp:[20,200],
          heart_rate:[20,300], resp_rate:[4,80],
          spo2:[50,100], glucose:[10,900],
        };
        const r = ranges[key];
        if (r && (n < r[0] || n > r[1])) return { ok:false, reason:'INVALID_VITALS', message: key + ' out of range.' };
      }
      cleanVitals[key] = n;
    }
    cleanPatient.vitals = cleanVitals;
  }
  const updatedAt = new Date().toISOString();
  const result = await store.updatePatientFields(caseCode, {
    patient: cleanPatient,
    notes: 'notes' in patch ? textOrNull(patch[PATIENT_NOTES_KEY], 500) : record.notes,
    last_patient_updated_at: updatedAt,
  });
  if (!result || !result.ok) return { ok:false, reason:(result && result.reason) || 'NOT_FOUND' };

  /* v5 — bounded history of changes */
  const changed = diff(before, cleanPatient);
  if (changed && Object.keys(changed).length) {
    result.record.patient_history = result.record.patient_history || [];
    result.record.patient_history.push({ at: updatedAt, changed, by: 'crew' });
    if (result.record.patient_history.length > 40) result.record.patient_history.shift();
    await store.appendHistory(caseCode, result.record.patient_history);
  }
  audit.record(caseCode, 'PATIENT_UPDATED', { changed }, { kind:'crew' });

  /* v9.8 — the patient got worse: the priority went up, or a critical sign
     appeared that was not there. The receiving desk is alerted at once. */
  const RANK = { GREEN: 0, AMBER: 1, RED: 2 };
  const prevPriority = record.priority_now || record.priority;
  const nowPriority = computePriority(cleanPatient.vitals, cleanPatient.consciousness, record.case_type_id);
  const prevFlags = criticalFlags((before && before.vitals) || {}, before && before.consciousness, record.case_type_id);
  const nowFlags = criticalFlags(cleanPatient.vitals || {}, cleanPatient.consciousness, record.case_type_id);
  const newFlags = Object.keys(nowFlags).filter(k => nowFlags[k] && !prevFlags[k]);
  const worse = RANK[nowPriority] > RANK[prevPriority] || newFlags.length > 0;
  if (nowPriority !== prevPriority || worse) {
    const det = worse ? { at: updatedAt, from: prevPriority, to: nowPriority, new_flags: newFlags } : null;
    const snap = await store.updateSnapshot(caseCode, r => { r.priority_now = nowPriority; if (det) r.deterioration = det; });
    if (snap && snap.ok) result.record = snap.record;
    if (det) {
      audit.record(caseCode, 'DETERIORATED', det, { kind: 'crew' });
      if (io && result.record.accepted_hospital_id) {
        io.to(`hospital_${result.record.accepted_hospital_id}`).emit('case:deteriorated', Object.assign({ case_code: caseCode }, det));
      }
      if (result.record.accepted_hospital_id && !result.record.arrived_at) {
        pushAlert(result.record.accepted_hospital_id, { kind: 'worse', case_code: caseCode, category: result.record.case_category, priority: 'RED',
          title: 'Patient got worse — ' + caseCode, body: (result.record.chief_complaint || 'Case') + ': now ' + nowPriority + (newFlags.length ? ' · ' + newFlags.join(', ') : '') });
      }
    }
  }

  const accepted = result.record.accepted_hospital_id;
  if (io && accepted) {
    const card = toDashboardCard(result.record, accepted);
    io.to(`hospital_${accepted}`).emit('patient:updated', {
      case_code: caseCode, patient: card.patient, notes: card.notes,
      updated_at: updatedAt, patient_history: card.patient_history,
    });
  }
  if (io) io.to(`case_${caseCode}`).emit('case:status', toAmbulanceStatus(result.record));
  return { ok:true, record: result.record };
}
function diff(a, b){
  const out = {};
  function walk(x, y, path){
    if (Array.isArray(x) || Array.isArray(y)) return;
    if (x && typeof x === 'object' && y && typeof y === 'object'){
      const keys = new Set([...Object.keys(x||{}), ...Object.keys(y||{})]);
      for (const k of keys) walk(x ? x[k] : undefined, y ? y[k] : undefined, path.concat(k));
      return;
    }
    if (x !== y) out[path.join('.')] = [x, y];
  }
  walk(a, b, []);
  return out;
}

/* ── Arrived ─────────────────────────────────────────────────────────── */
async function markArrived(caseCode, payload, io) {
  const store = getStore();
  const record = await store.getBroadcast(caseCode);
  if (!record) return { ok:false, reason:'NOT_FOUND' };
  const hospitalId = Number(payload&&payload.hospital_id) || record.accepted_hospital_id || null;
  if (!hospitalId || hospitalId !== record.accepted_hospital_id) {
    return { ok:false, reason:'WRONG_HOSPITAL', message:'Arrival must be at the accepting hospital.' };
  }
  if (record.status === 'ARRIVED') return { ok:true, record, already:true };
  if (record.status !== 'ACCEPTED') return { ok:false, reason:'NOT_ACCEPTED' };

  const result = await store.markArrived(caseCode);
  if (!result || !result.ok) return { ok:false, reason:(result && result.reason) || 'NOT_FOUND' };
  if (result.already) return { ok:true, record:result.record, already:true };

  const t = require('./trackingService');
  const aggregate = t.drop(caseCode);
  /* ETA accuracy: the first road-route ETA against the time it actually took. */
  const plannedEvt = audit.list(caseCode).find(e => e.event_type === 'ROUTE_PLANNED');
  const etaError = plannedEvt && plannedEvt.event_data && plannedEvt.event_data.duration_s != null
    ? Math.round(((Date.now() - new Date(plannedEvt.performed_at).getTime()) / 60000 - plannedEvt.event_data.duration_s / 60) * 10) / 10 : null;
  audit.record(caseCode, 'ARRIVED', {
    hospital_id: hospitalId,
    seconds_accept_to_arrival: Math.round((Date.now() - new Date(record.accepted_at).getTime())/1000),
    eta_error_minutes: etaError,
  }, payload && payload.actor === 'desk' ? { kind: 'desk', hospital_id: hospitalId } : { kind:'crew' });

  if (io) {
    io.to(`hospital_${result.record.accepted_hospital_id}`).emit('case:arrived', {
      case_code: caseCode, status:'ARRIVED', arrived_at: result.record.arrived_at,
    });
    io.to(`case_${caseCode}`).emit('case:status', toAmbulanceStatus(result.record));
  }
  console.log(`🏥 ${caseCode} arrived at #${result.record.accepted_hospital_id}`);
  return { ok:true, record: result.record };
}

function startExpiryLoop(io, intervalMs) {
  const tick = async () => {
    try {
      const expired = await getStore().expireOverdue();
      for (const record of expired) {
        audit.record(record.case_code, 'EXPIRED', {
          targets_notified: record.targets.length,
          seconds_open: Math.round((Date.now() - new Date(record.created_at).getTime())/1000),
        }, { kind:'system' });
        if (!io) continue;
        for (const t of record.targets) io.to(`hospital_${t.hospital_id}`).emit('broadcast:expired', { case_code: record.case_code });
        io.to(`case_${record.case_code}`).emit('case:status', toAmbulanceStatus(record));
      }
    } catch (e) { console.warn('⚠️  expiry failed:', e.message); }
  };
  const timer = setInterval(tick, intervalMs || 10000);
  if (timer.unref) timer.unref();
  return timer;
}

/* ── Transfer ─────────────────────────────────────────────────────────
   The accepting hospital finds, at the last moment, that it cannot take the
   patient (no bed, equipment down, specialist unavailable…). It hands the
   case on — to one hospital it names (its other branch, a neighbour) or to
   every nearby hospital on GoldenHour again — with a reason. The case goes
   back to "waiting for a hospital" for those targets only; the first to
   accept takes it, exactly like a new alert, and the crew is told at once. */
const TRANSFER_REASONS = {
  no_bed: 'No resus bed free', equipment: 'Equipment down (CT, theatre, ventilator…)', specialist: 'Specialist not available',
  overcrowded: 'Emergency department overcrowded', diversion: 'Hospital going on diversion', other: 'Other reason',
};
/* The crew can divert too (the patient got worse on the way, the road is
   blocked…): the case is offered to the other GoldenHour hospitals nearby,
   exactly like a transfer, and the accepting desk is told the ambulance is
   no longer coming. */
const DIVERT_REASONS = {
  condition: 'Patient got worse — needs a nearer hospital', road: 'Road blocked or very heavy traffic',
  specialty: 'Needs a different specialty', family: 'Family asked for another hospital', other: 'Other reason',
};
function ambulancePoint(record) {
  const live = tracking.snapshot(record.case_code) || {};
  const lp = live.last_position;
  if (lp && lp.lat != null && lp.lng != null) return { lat: Number(lp.lat), lng: Number(lp.lng), source: 'gps' };
  const o = record.origin || {};
  return o.lat != null && o.lng != null ? { lat: Number(o.lat), lng: Number(o.lng), source: 'origin' } : null;
}
/** GoldenHour hospitals the case could go to, nearest first (from where the ambulance is now). */
async function transferOptions(caseCode, fromHospitalId) {
  const record = await getStore().getBroadcast(caseCode);
  if (!record) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such case.' };
  if (record.status !== 'ACCEPTED' || Number(record.accepted_hospital_id) !== Number(fromHospitalId) || record.arrived_at) {
    return { ok: false, status: 409, reason: 'NOT_YOURS', message: 'Only the hospital that accepted the case can transfer it, before arrival.' };
  }
  const at = ambulancePoint(record);
  const ids = (await getAccounts().activeHospitalIds()).filter(id => Number(id) !== Number(fromHospitalId));
  const hospitals = ids.map(id => directory.getActive(id)).filter(Boolean).map(h => {
    const t = targetFrom(h, at ? at.lat : null, at ? at.lng : null);
    const c = capacity.get(h.hospital_id);
    return { hospital_id: h.hospital_id, name: h.name, district: h.district || null, state: h.state || null, distance_km: t.distance_km,
      capacity: c ? { resus_bays_available: c.resus_bays_available, ventilators_available: c.ventilators_available, diversion_active: !!c.diversion_active, updated_at: c.updated_at } : null };
  }).sort((a, b) => (a.distance_km == null ? 1e9 : a.distance_km) - (b.distance_km == null ? 1e9 : b.distance_km));
  return { ok: true, from_point: at, radius_km: num(record.radius_km) || 15, hospitals: hospitals.slice(0, 40), reasons: TRANSFER_REASONS };
}
async function transferBroadcast(caseCode, fromHospitalId, body, io, by) {
  const b = body || {};
  const crew = by === 'crew';
  const REASONS = crew ? DIVERT_REASONS : TRANSFER_REASONS;
  const reason = String(b.reason || '');
  if (!REASONS[reason]) return { ok: false, status: 400, reason: 'BAD_REASON', message: crew ? 'Choose why you are diverting.' : 'Choose why your hospital cannot take the patient.' };
  const note = b.note == null ? null : String(b.note).trim().slice(0, 200) || null;
  if (reason === 'other' && !note) return { ok: false, status: 400, reason: 'NOTE_REQUIRED', message: 'Say briefly why, so the next hospital knows.' };
  const opts = await transferOptions(caseCode, fromHospitalId);
  if (!opts.ok) return opts;
  const record = await getStore().getBroadcast(caseCode);
  const at = opts.from_point;
  let chosen;
  if (b.mode === 'hospital') {
    chosen = opts.hospitals.filter(h => Number(h.hospital_id) === Number(b.hospital_id));
    if (!chosen.length) return { ok: false, status: 400, reason: 'BAD_HOSPITAL', message: 'That hospital is not on GoldenHour, or it is your own.' };
  } else if (b.mode === 'nearby') {
    const radius = Math.max(opts.radius_km, 15);
    chosen = opts.hospitals.filter(h => h.distance_km != null && h.distance_km <= radius && !(h.capacity && h.capacity.diversion_active));
    if (hospitalsConfig.HACKATHON_MODE) chosen = opts.hospitals;
    if (!chosen.length) return { ok: false, status: 409, reason: 'NO_TARGETS', message: 'No other GoldenHour hospital within ' + radius + ' km. Pick one from the list, or phone a hospital directly.' };
  } else return { ok: false, status: 400, reason: 'BAD_MODE', message: 'Send it to one hospital, or offer it to every nearby hospital.' };
  const targets = chosen.map(h => targetFrom(directory.get(h.hospital_id), at ? at.lat : null, at ? at.lng : null));
  const from = record.targets.find(t => Number(t.hospital_id) === Number(fromHospitalId)) || {};
  const entry = { from_hospital_id: Number(fromHospitalId), from_name: from.name || ('Hospital #' + fromHospitalId), reason, reason_label: REASONS[reason], note, by: crew ? 'crew' : 'hospital',
    mode: b.mode, to_hospital_id: b.mode === 'hospital' ? targets[0].hospital_id : null, to_name: b.mode === 'hospital' ? targets[0].name : null,
    offered_to: targets.length, at: new Date().toISOString() };
  const expiresAt = new Date(Date.now() + hospitalsConfig.ACCEPT_WINDOW_SECONDS * 1000);
  const r = await getStore().transfer(caseCode, fromHospitalId, targets, expiresAt, entry);
  if (!r.ok) return { ok: false, status: 409, reason: r.reason, message: 'The case changed meanwhile — it is no longer yours to transfer.' };
  try { require('./routingService').drop(caseCode); } catch (_) {}
  audit.record(caseCode, 'TRANSFERRED', { from_hospital_id: entry.from_hospital_id, reason, mode: b.mode, to: targets.map(t => t.hospital_id) },
    crew ? { kind: 'crew' } : { kind: 'desk', hospital_id: Number(fromHospitalId) });
  if (io) {
    io.to(`hospital_${fromHospitalId}`).emit('case:transferred', { case_code: caseCode, mode: b.mode, to_name: entry.to_name, offered_to: targets.length, by: entry.by, reason_label: entry.reason_label });
    for (const t of targets) io.to(`hospital_${t.hospital_id}`).emit('broadcast:new', toDashboardCard(r.record, t.hospital_id));
    io.to(`case_${caseCode}`).emit('case:status', toAmbulanceStatus(r.record));
  }
  for (const t of targets) pushAlert(t.hospital_id, Object.assign({ kind: 'new', case_code: caseCode, category: r.record.case_category, priority: r.record.priority_now || r.record.priority }, alertText(r.record)));
  console.log(`🔁 ${caseCode} ${crew ? 'diverted by the crew from' : 'transferred by'} #${fromHospitalId} (${reason}) → ${targets.map(t => '#' + t.hospital_id).join(' + ')}`);
  return { ok: true, record: r.record, entry, offered_to: targets.map(t => ({ hospital_id: t.hospital_id, name: t.name, distance_km: t.distance_km })) };
}

/** The crew diverts an accepted case: offered to the other GoldenHour hospitals nearby. */
async function crewDivert(caseCode, body, io) {
  const record = await getStore().getBroadcast(caseCode);
  if (!record) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such case.' };
  if (record.status !== 'ACCEPTED' || record.arrived_at) return { ok: false, status: 409, reason: 'NOT_ACCEPTED', message: 'Only an accepted case, before arrival, can be diverted.' };
  return transferBroadcast(caseCode, record.accepted_hospital_id, { mode: 'nearby', reason: body && body.reason, note: body && body.note }, io, 'crew');
}

module.exports = {
  pushAlert,
  IMAGE_TAGS, TREATMENTS, cleanHandover,
  transferOptions, transferBroadcast, crewDivert, TRANSFER_REASONS, DIVERT_REASONS,
  crewTokenValid, hashToken, callAheadOptions,
  CASE_TYPES, createBroadcast, acceptBroadcast, declineBroadcast, cancelBroadcast,
  updatePatient, markArrived, resolveTargets, toDashboardCard, toAmbulanceStatus,
  lifecycleFor, startExpiryLoop, hospitalEnd, recordPosition, retargetHospital,
};
