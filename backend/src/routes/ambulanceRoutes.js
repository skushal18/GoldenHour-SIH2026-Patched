/* ============================================================================
   The signed-in ambulance app: who am I, the phone I run on, the crew on
   shift, sign out. Every route needs the ambulance's own token.
   ========================================================================== */
'use strict';
const express = require('express');
const router = express.Router();
const ambulances = require('../services/ambulanceService');
const audit = require('../services/auditService');
const { createRateLimiter } = require('../middleware/protect');

const limiter = createRateLimiter({ windowMs: 60_000, max: 120, name: 'ambulance app requests' });

router.use(limiter, async (req, res, next) => {
  try {
    const h = req.get('Authorization') || '';
    const token = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : null;
    const v = await ambulances.verify(token);
    if (!v.ok) return res.status(v.status).json({ success: false, reason: v.reason, message: v.message });
    req.ambulance = v.ambulance;
    next();
  } catch (err) { next(err); }
});

router.get('/me', (req, res) => res.json({ success: true, ambulance: ambulances.view(req.ambulance),
  vehicle_types: ambulances.VEHICLE_TYPES, crew_roles: ambulances.CREW_ROLES, max_crew: ambulances.MAX_CREW }));

/* The app reports the phone it runs on when it opens and every few minutes. */
/* v9.8: the live ticker in the app — every GoldenHour hospital within
   20 km (up to 50) of the ambulance, nearest first, with what its ER desk
   last reported: resus beds and ventilators free, diversion, and how fresh
   that is. Updated by the desks' capacity steppers. */
/* v10: open mass-casualty incidents near the ambulance (nearest first), so
   the crew can tag each patient to the incident with a triage colour. */
router.get('/incidents', (req, res) => {
  const incidents = require('../services/incidentService');
  res.json({ success: true, triage: Object.keys(incidents.TRIAGE), incidents: incidents.near(req.query.lat, req.query.lng)
    .map(i => ({ incident_id: i.incident_id, name: i.name, kind_label: i.kind_label, lat: i.lat, lng: i.lng, radius_km: i.radius_km,
      distance_km: i.distance_km, declared_at: i.declared_at, expected_patients: i.expected_patients })) });
});

router.get('/nearby-capacity', async (req, res, next) => {
  try {
    const { getAccounts } = require('../store');
    const directory = require('../services/directoryService');
    const capacity = require('../services/capacityService');
    const deskLocation = require('../services/deskLocationService');
    const profile = require('../services/profileService');
    const { haversine } = require('../services/triage');
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ success: false, reason: 'NO_POSITION', message: 'Send lat and lng.' });
    }
    const radius = Math.min(50, Math.max(1, Number(req.query.radius_km) || 20));
    const ids = await getAccounts().activeHospitalIds();
    const hospitals = ids.map(id => directory.getActive(id)).filter(h => h && h.lat != null && h.lng != null).map(h => {
      const at = deskLocation.placed(h), d = haversine(lat, lng, at.lat, at.lng);
      const c = capacity.get(h.hospital_id);
      const age = c ? capacity.minutesSince(c.updated_at) : null;
      return { hospital_id: h.hospital_id, name: h.name, distance_km: Math.round(d * 10) / 10,
        resus_beds: c ? c.resus_bays_available : null, ventilators: c ? c.ventilators_available : null,
        diversion: !!(c && c.diversion_active), ct: c ? c.ct_available : null, cath_lab: c ? c.cathlab_available : null,
        minutes_since_update: age, stale: !c || age == null || age > 120, capabilities: profile.capabilitiesOf(h.hospital_id) };
    }).filter(h => h.distance_km <= radius).sort((a, b) => a.distance_km - b.distance_km).slice(0, 30);
    res.json({ success: true, radius_km: radius, at: new Date().toISOString(), hospitals });
  } catch (e) { next(e); }
});

router.post('/heartbeat', async (req, res, next) => {
  try { res.json({ success: true, ambulance: await ambulances.heartbeat(req.ambulance, (req.body || {}).device) }); }
  catch (err) { next(err); }
});

router.put('/crew', async (req, res, next) => {
  try {
    const r = await ambulances.setCrew(req.ambulance, (req.body || {}).crew);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    res.json({ success: true, ambulance: r.ambulance });
  } catch (err) { next(err); }
});

router.post('/sign-out', async (req, res, next) => {
  try {
    await ambulances.signOut(req.ambulance);
    audit.record('ADMIN', 'AMBULANCE_SIGNED_OUT', { ambulance_id: req.ambulance.ambulance_id, registration: req.ambulance.registration }, { kind: 'ambulance' });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
