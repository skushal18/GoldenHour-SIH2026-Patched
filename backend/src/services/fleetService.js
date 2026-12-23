'use strict';
/* ============================================================================
   Fleet status — every registered ambulance at a glance, for the control
   room: on a case (which, where, heading to which hospital), available
   (app open and checking in), offline (no check-in for a while), or not
   signed in / disabled. Battery and where the phone last was come from the
   app's check-in; a vehicle on a case is placed by the case's live GPS.
   ========================================================================== */
const { getStore, getAmbulances } = require('../store');
const ambulances = require('./ambulanceService');
const tracking = require('./trackingService');
const { currentPriority } = require('./triage');


function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

async function status(now) {
  const t = now || Date.now();
  const [units, recent] = await Promise.all([getAmbulances().list(), getStore().listAll(1000)]);
  const today = startOfToday();
  const byUnit = new Map();
  for (const r of recent) {
    const id = r.ambulance && r.ambulance.ambulance_id;
    if (!id) continue;
    if (!byUnit.has(id)) byUnit.set(id, []);
    byUnit.get(id).push(r);
  }
  const rows = units.map(a => {
    const v = ambulances.view(a);
    const cases = (byUnit.get(a.ambulance_id) || []).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
    /* The case it is driving (accepted) first, else the newest still waiting. */
    const current = cases.find(r => r.status === 'ACCEPTED') || cases.find(r => r.status === 'PENDING') || null;
    const last = cases[0] || null;
    const device = a.device || {};
    let position = device.position ? Object.assign({ source: 'phone' }, device.position) : null;
    let currentCase = null;
    if (current) {
      const winner = current.accepted_hospital_id ? (current.targets || []).find(x => Number(x.hospital_id) === Number(current.accepted_hospital_id)) : null;
      const live = current.status === 'ACCEPTED' ? tracking.snapshot(current.case_code) : {};
      if (live.last_position) position = { lat: live.last_position.lat, lng: live.last_position.lng, at: live.last_position.at, accuracy_m: live.last_position.accuracy_m, source: 'case' };
      else if (!position && current.origin && current.origin.lat != null) position = { lat: current.origin.lat, lng: current.origin.lng, at: current.created_at, source: 'sent-from' };
      currentCase = { case_code: current.case_code, status: current.status, priority: currentPriority(current), chief_complaint: current.chief_complaint,
        created_at: current.created_at, hospital: winner ? winner.name : null,
        live_eta_minutes: live.live_eta_minutes == null ? null : live.live_eta_minutes,
        remaining_km: live.distance_km == null ? null : Math.round(live.distance_km * 10) / 10,
        incident: current.incident ? current.incident.name : null };
    }
    const isOnline = ambulances.online(a, t);
    const fleetState = v.state !== 'ACTIVE' ? (v.state === 'DISABLED' ? 'DISABLED' : 'NOT_SIGNED_IN')
      : currentCase ? 'ON_CASE' : isOnline ? 'AVAILABLE' : 'OFFLINE';
    return {
      ambulance_id: a.ambulance_id, registration: a.registration, unit_name: a.unit_name, operator: a.operator,
      vehicle_type: a.vehicle_type, base_location: a.base_location, fleet_state: fleetState,
      last_seen_at: a.last_seen_at || null, battery_pct: device.battery_pct == null ? null : device.battery_pct, charging: device.charging,
      app_version: device.app_version || null, crew: Array.isArray(a.crew) ? a.crew.map(c => ({ name: c.name, role: c.role })) : [],
      position, current_case: currentCase,
      cases_today: cases.filter(r => Date.parse(r.created_at) >= today).length,
      last_case_at: last ? last.created_at : null,
    };
  });
  const ORDER = { ON_CASE: 0, AVAILABLE: 1, OFFLINE: 2, NOT_SIGNED_IN: 3, DISABLED: 4 };
  rows.sort((a, b) => ORDER[a.fleet_state] - ORDER[b.fleet_state] || String(a.registration).localeCompare(String(b.registration)));
  const count = s => rows.filter(r => r.fleet_state === s).length;
  return {
    generated_at: new Date(t).toISOString(), online_minutes: ambulances.ONLINE_MINUTES,
    summary: { total: rows.length, on_case: count('ON_CASE'), available: count('AVAILABLE'), offline: count('OFFLINE'),
      not_signed_in: count('NOT_SIGNED_IN'), disabled: count('DISABLED'),
      low_battery: rows.filter(r => r.fleet_state !== 'DISABLED' && r.battery_pct != null && r.battery_pct < 20 && !r.charging).length },
    ambulances: rows,
  };
}

module.exports = { status };
