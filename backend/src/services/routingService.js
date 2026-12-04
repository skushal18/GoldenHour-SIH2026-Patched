/* ============================================================================
   Road route from the ambulance to the accepting hospital: the line to draw,
   the road distance and time, and turn-by-turn directions.

   Providers (ROUTING_PROVIDER):
   * amazon — Amazon Location Service routes (CalculateRoutes, HERE road
     data), in this AWS project's own Region, licensed for commercial use,
     signed with the server's AWS role: no key in any page or app. The
     production default on AWS (set in infra/goldenhour.yaml).
   * osrm — an OSRM server (ROUTING_URL, default the public OSRM demo at
     router.project-osrm.org: fine for development, not for real traffic).
   If Amazon Location fails, OSRM is tried before giving up.
   ROUTING=off switches routing off.
   The server asks, not the phone: the pages' security policy lets them talk
   only to this site, and one cached answer serves every poll.

   Cached per case: a new route is fetched only when the ambulance has moved
   more than ROUTE_REFRESH_M from where the last one started, or it is older
   than ROUTE_TTL_S. Any failure returns null — the app then draws a straight
   line and the estimate it already has. A route is never invented.
   ========================================================================== */
'use strict';

const BASE = String(process.env.ROUTING_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const ENABLED = String(process.env.ROUTING || 'on').toLowerCase() !== 'off';
const TIMEOUT_MS = Number(process.env.ROUTING_TIMEOUT_MS || 6000);
const REFRESH_M = Number(process.env.ROUTE_REFRESH_M || 250);
const TTL_S = Number(process.env.ROUTE_TTL_S || 90);

const PROVIDER = String(process.env.ROUTING_PROVIDER || 'osrm').toLowerCase();
const AWS_REGION = process.env.ROUTING_REGION || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-southeast-2';

const cache = new Map();   // case_code -> { from, to, at, route }

function metres(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* OSRM maneuver → a sentence a driver can act on. */
const MOD = { left: 'left', right: 'right', 'slight left': 'slightly left', 'slight right': 'slightly right', 'sharp left': 'sharp left',
  'sharp right': 'sharp right', straight: 'straight', uturn: 'around (U-turn)' };
function instruction(step) {
  const m = step.maneuver || {}, type = m.type, mod = MOD[m.modifier] || '';
  const road = step.name ? step.name : (step.ref || '');
  const onto = road ? ' onto ' + road : '';
  if (m.modifier === 'uturn' && type !== 'depart' && type !== 'arrive') return 'Make a U-turn' + onto;
  switch (type) {
    case 'depart': return 'Head ' + (m.bearing_after != null ? compass(m.bearing_after) : 'off') + (road ? ' on ' + road : '');
    case 'arrive': return 'Arrive at the hospital' + (mod && mod !== 'straight' ? ', on your ' + m.modifier.replace('slight ', '') : '');
    case 'turn': case 'end of road': return (mod === 'straight' ? 'Continue straight' : 'Turn ' + mod) + onto;
    case 'new name': case 'continue': return 'Continue' + (mod && mod !== 'straight' ? ' ' + mod : '') + onto;
    case 'merge': return 'Merge' + (mod ? ' ' + mod.replace('slightly ', '') : '') + onto;
    case 'on ramp': return 'Take the ramp' + (mod ? ' on the ' + m.modifier.replace('slight ', '') : '') + onto;
    case 'off ramp': return 'Take the exit' + (mod ? ' on the ' + m.modifier.replace('slight ', '') : '') + onto;
    case 'fork': return 'Keep ' + (m.modifier && m.modifier.indexOf('left') !== -1 ? 'left' : 'right') + ' at the fork' + onto;
    case 'roundabout': case 'rotary': return 'At the roundabout, take exit ' + (m.exit || 1) + onto;
    case 'exit roundabout': case 'exit rotary': return 'Leave the roundabout' + onto;
    default: return (mod ? 'Go ' + mod : 'Continue') + onto;
  }
}
function compass(b) { return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((b % 360) + 360) % 360 / 45) % 8]; }

async function fetchRoute(from, to) {
  const url = BASE + '/route/v1/driving/' + from.lng + ',' + from.lat + ';' + to.lng + ',' + to.lat +
    '?overview=full&geometries=geojson&steps=true&alternatives=false';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'GoldenHour/7 (ambulance pre-arrival)' } });
    if (!res.ok) return null;
    const body = await res.json();
    const r = body && body.code === 'Ok' && body.routes && body.routes[0];
    if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates)) return null;
    const steps = [];
    for (const leg of r.legs || []) for (const s of leg.steps || []) {
      if (!s.maneuver) continue;
      steps.push({ instruction: instruction(s), distance_m: Math.round(s.distance || 0), duration_s: Math.round(s.duration || 0),
        road: s.name || null, type: s.maneuver.type, modifier: s.maneuver.modifier || null,
        at: Array.isArray(s.maneuver.location) ? { lat: s.maneuver.location[1], lng: s.maneuver.location[0] } : null });
    }
    return {
      distance_m: Math.round(r.distance), duration_s: Math.round(r.duration),
      geometry: r.geometry.coordinates.map(c => [Math.round(c[1] * 1e5) / 1e5, Math.round(c[0] * 1e5) / 1e5]),
      steps, source: 'osrm', from, to, fetched_at: new Date().toISOString(),
    };
  } catch (_) { return null; }
  finally { clearTimeout(timer); }
}

/* ── Amazon Location Service ─────────────────────────────────────────────
   Its step types mapped onto the OSRM-style maneuver the app already draws
   and words (instruction() above), so the app does not change. */
let geoClient = null;
function geo() {
  if (!geoClient) {
    const { GeoRoutesClient } = require('@aws-sdk/client-geo-routes');
    geoClient = new GeoRoutesClient({ region: AWS_REGION });
  }
  return geoClient;
}
function roadName(road) {
  const names = road && Array.isArray(road.RoadName) ? road.RoadName : [];
  const en = names.find(n => n && /^en/.test(n.Language || '')) || names[0];
  return en && en.Value ? en.Value : null;
}
function steer(dir, intensity) {
  const d = String(dir || '').toLowerCase();
  if (d !== 'left' && d !== 'right') return 'straight';
  const i = String(intensity || '').toLowerCase();
  return i === 'slight' ? 'slight ' + d : i === 'sharp' ? 'sharp ' + d : d;
}
function amazonManeuver(st) {
  const t = st.Type;
  const det = st.TurnStepDetails || st.KeepStepDetails || st.RampStepDetails || st.ExitStepDetails || st.UTurnStepDetails || {};
  switch (t) {
    case 'Depart': return { type: 'depart' };
    case 'Arrive': return { type: 'arrive' };
    case 'UTurn': return { type: 'turn', modifier: 'uturn' };
    case 'Turn': return { type: 'turn', modifier: steer(det.SteeringDirection, det.TurnIntensity) };
    case 'Keep': return { type: 'fork', modifier: steer(det.SteeringDirection, 'Slight') };
    case 'Ramp': return { type: 'on ramp', modifier: steer(det.SteeringDirection, 'Slight') };
    case 'Exit': return { type: 'off ramp', modifier: steer(det.SteeringDirection, 'Slight') };
    case 'EnterHighway': return { type: 'merge', modifier: steer(det.SteeringDirection, 'Slight') };
    case 'RoundaboutEnter': case 'RoundaboutPass': {
      const rd = st.RoundaboutEnterStepDetails || st.RoundaboutPassStepDetails || {};
      return { type: 'roundabout', exit: rd.RelativeExit || 1 };
    }
    case 'RoundaboutExit': return { type: 'exit roundabout', exit: (st.RoundaboutExitStepDetails || {}).RelativeExit || 1 };
    default: return { type: 'continue', modifier: 'straight' };
  }
}
async function fetchAmazon(from, to) {
  const { CalculateRoutesCommand } = require('@aws-sdk/client-geo-routes');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const out = await geo().send(new CalculateRoutesCommand({
      Origin: [from.lng, from.lat], Destination: [to.lng, to.lat], TravelMode: 'Car',
      LegGeometryFormat: 'Simple', TravelStepType: 'TurnByTurn', Languages: ['en'], InstructionsMeasurementSystem: 'Metric',
    }), { abortSignal: ctrl.signal });
    const r = out && out.Routes && out.Routes[0];
    if (!r || !r.Legs || !r.Legs.length) return null;
    const line = [], steps = [];
    let distance = 0, duration = 0;
    for (const leg of r.Legs) {
      const coords = (leg.Geometry && leg.Geometry.LineString) || [];
      const base = line.length;
      for (const c of coords) line.push([Math.round(c[1] * 1e5) / 1e5, Math.round(c[0] * 1e5) / 1e5]);
      const v = leg.VehicleLegDetails || {};
      for (const st of v.TravelSteps || []) {
        const m = amazonManeuver(st), road = roadName(st.NextRoad) || roadName(st.CurrentRoad);
        const at = line[base + (st.GeometryOffset || 0)];
        steps.push({ instruction: instruction({ maneuver: m, name: road }), distance_m: Math.round(st.Distance || 0), duration_s: Math.round(st.Duration || 0),
          road, type: m.type, modifier: m.modifier || null, at: at ? { lat: at[0], lng: at[1] } : null });
        distance += st.Distance || 0; duration += st.Duration || 0;
      }
    }
    if (line.length < 2) return null;
    const sum = r.Summary || {};
    return {
      distance_m: Math.round(sum.Distance != null ? sum.Distance : distance), duration_s: Math.round(sum.Duration != null ? sum.Duration : duration),
      geometry: line, steps, source: 'amazon-location', attribution: '© AWS, © HERE', from, to, fetched_at: new Date().toISOString(),
    };
  } catch (err) {
    if (!fetchAmazon.warned) { fetchAmazon.warned = true; console.warn('⚠️  Amazon Location routing failed, using OSRM:', err && (err.name || err.message)); }
    return null;
  } finally { clearTimeout(timer); }
}

async function fetchAny(from, to) {
  if (PROVIDER === 'amazon') {
    const r = await fetchAmazon(from, to);
    if (r) return r;
  }
  return fetchRoute(from, to);
}

/** The route for a case from `from` to `to`, cached; null when unavailable. */
async function routeFor(caseCode, from, to) {
  if (!ENABLED || !from || !to || from.lat == null || to.lat == null) return null;
  const hit = cache.get(caseCode);
  const fresh = hit && Date.now() - hit.at < TTL_S * 1000 && metres(hit.from, from) < REFRESH_M && metres(hit.to, to) < 50;
  if (fresh) return hit.route;
  const route = await fetchAny(from, to);
  if (route) {
    /* The first road route after acceptance is the ETA a pilot measures
       accuracy against (metricsService): log it once per case. */
    if (!hit && !planned.has(caseCode)) {
      planned.add(caseCode);
      try {
        const audit = require('./auditService');
        if (!audit.list(caseCode).some(e => e.event_type === 'ROUTE_PLANNED')) {
          audit.record(caseCode, 'ROUTE_PLANNED', { duration_s: Math.round(route.duration_s), distance_m: Math.round(route.distance_m) }, { kind: 'system' });
        }
      } catch (_) { /* metrics are best effort */ }
    }
    cache.set(caseCode, { from, to, at: Date.now(), route });
  }
  else if (hit) return hit.route;          // keep the last good one rather than nothing
  return route;
}

/** A one-off road route (no case cache): null when routing is off or fails. */
async function routeBetween(from, to) {
  if (!ENABLED || !from || !to || from.lat == null || to.lat == null) return null;
  try { return await fetchAny(from, to); } catch (_) { return null; }
}

const planned = new Set();
function drop(caseCode) { cache.delete(caseCode); planned.delete(caseCode); }

module.exports = { routeFor, routeBetween, drop, instruction, amazonManeuver, ENABLED, BASE, PROVIDER };
