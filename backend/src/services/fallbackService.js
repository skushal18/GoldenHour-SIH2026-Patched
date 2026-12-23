/* ============================================================================
   When no hospital takes the case.

   Every hospital that was offered the case declined it, or nobody answered
   before it expired. The crew still has a patient on board, so the app
   points them at the nearest government hospital with an emergency
   department: government hospitals cannot turn an emergency away.

   * A general hospital, or a specialty one that fits the patient (a
     children's hospital for a child, a maternity hospital for a delivery) —
     never a mental health institute, an endocrinology institute or a cancer
     centre for a road accident. One-organ hospitals (heart, bone, nerve) are
     suggested only for their own kind of patient.
   * Never one of the hospitals already asked — they said no, or did not
     answer in time.
   * Nearest by road where a road route is available (the closest few by
     straight line are routed, the quickest wins); by straight line otherwise.
   * Within the radius the crew broadcast to first; widened step by step up to
     MAX_KM only when there is none inside it.
   * A hospital whose location is only an estimate (the centre of its PIN code
     or district) is suggested only when none with a known location is within
     twice that radius, and the app shows its distance with "≈".
   ========================================================================== */
'use strict';

const catalogue = require('./catalogueService');
const directory = require('./directoryService');
const routing = require('./routingService');

const MAX_KM = Number(process.env.FALLBACK_MAX_KM || 60);
const ROUTED = 3;                 // how many of the nearest get a road route
const CACHE_MS = 60 * 1000;
const cache = new Map();          // case_code -> { at, from, body }

const GOVT_NAME = /\b(govt\.?|government|general hospital|district hospital|taluk(a)? hospital|sub[- ]?divisional hospital|civil hospital|community health cent(re|er)|primary health cent(re|er)|esi(c)?|aiims|bbmp|referral hospital)\b/i;
/* Private hospitals whose names read like a government one. */
const PRIVATE_NAME = /columb[ai]+ asia|manipal univ/i;
const GOVT_CARE = /community health cent|primary health cent/i;

/** Run by the state or central government (as far as the directory knows). */
function isGovernment(h) {
  if (!h) return false;
  const own = String(h.ownership || '').toLowerCase();
  if (own) return own.indexOf('gov') !== -1 || own.indexOf('public') !== -1;
  if (PRIVATE_NAME.test(String(h.name || ''))) return false;
  return GOVT_NAME.test(String(h.name || '')) || GOVT_CARE.test(String(h.care_type || ''));
}

/* Single-specialty places a general emergency cannot be taken to (a mental
   health institute, a cancer centre, an eye hospital…), and AYUSH-only ones.
   Children's and maternity hospitals are fine for their own patients. */
const NOT_GENERAL = /mental|psychiatr|nimhans|neuro ?psych|cancer|oncolog|kidwai|\beye\b|ophthalm|dental|tuberculosis|\btb\b|chest diseases|leprosy|\bskin\b|dermat|ayurved|homo?eopath|unani|siddha|naturopath|\byoga\b|ayush|rehabilitat|de-?addiction|dispensary|cghs|veterinary|infectious disease|epidemic diseases/i;
/* Hospitals for one organ or one disease. With no list of patients they never
   suit an ambulance; with one, only those. "… and General Hospital" is general. */
const GENERAL = /\bgeneral\b|multi[- ]?special|medical college|district hospital|taluk/i;
const ONE_SPECIALITY = [
  [/endocrin|diabet|thyroid|metabolic|kidney|nephro|\brenal\b|urolog|dialysis|gastro|\bliver\b|hepat|fertility|\bivf\b|\bent\b|rheumat|arthrit|allerg|sickle|thalass|h(a)?ematolog|blood bank|laborator|diagnostic|plastic surg|cosmetic|palliative|hospice|fistula|piles/i, null],
  [/card(i)?olog|card(i)?o[- ]?(vascular|thoracic)|cardi?ac|jayadeva|\bheart (institute|cent(re|er)|hospital|care|foundation|clinic)/i, ['CARDIAC']],
  [/neuro|\bbrain\b|\bstroke\b/i, ['STROKE', 'NEURO']],
  [/ortho(?!dox)|\bspin(e|al)\b|\bbones?\b|\bjoints?\b|\btrauma\b|accident|\bburns?\b/i, ['TRAUMA']],
];
const CHILDREN = /child|children|paediatric|pediatric|\bkids\b|sishu|shishu|bal(a)? /i;
const MATERNITY = /maternity|women|\bgyn|obstet|\bmch\b|mother/i;

/** Can take this patient: a general hospital, or the right specialty one. */
function suitsCase(h, record) {
  const name = String(h.name || '') + ' ' + String(h.care_type || '');
  const system = String(h.system || '');
  if (system && !/allopath/i.test(system)) return false;
  if (NOT_GENERAL.test(name)) return false;
  /* The directory's own list of specialities counts when it names just one. */
  const listed = String(h.specialties || '').split(/[,;/]/).map(s => s.trim()).filter(Boolean);
  const about = name + (listed.length === 1 ? ' ' + listed[0] : '');
  const only = GENERAL.test(about) ? null : ONE_SPECIALITY.find(([re]) => re.test(about));
  if (only && !(only[1] && record && only[1].includes(record.case_category))) return false;
  const age = record && record.patient ? num(record.patient.age) : null;
  const cat = record ? String(record.case_category || '') : '';
  if (CHILDREN.test(name)) return cat === 'PAEDIATRIC' || (age !== null && age < 14);
  if (MATERNITY.test(name)) return cat === 'OBSTETRIC';
  return true;
}

function num(v) { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n; }

function radiusSteps(first) {
  const r = Math.max(5, Math.min(num(first) || 15, MAX_KM));
  const steps = [r];
  for (const k of [2, 4]) if (r * k < MAX_KM) steps.push(r * k);
  if (steps[steps.length - 1] < MAX_KM) steps.push(MAX_KM);
  return steps;
}

/* The GoldenHour directory once it holds the national list — it has the
   administrator's corrections and switch-offs; the raw list otherwise. */
function hospitals() { return directory.isNational() ? directory : catalogue; }

function shape(h, route) {
  return {
    hospital_id: h.hospital_id, name: h.name, phone: h.contact || null,
    lat: h.lat, lng: h.lng, district: h.district || null, address: h.address || null,
    distance_km: h.distance_km,
    road_km: route ? Math.round(route.distance_m / 100) / 10 : null,
    drive_minutes: route ? Math.max(1, Math.round(route.duration_s / 60)) : null,
    ownership: 'Government', location_quality: hospitals().locationOk(h) ? 'listed' : 'approximate',
  };
}

/**
 * The government hospital to head for now.
 * @param record   the case (its targets are excluded)
 * @param from     {lat,lng} where the ambulance is now (else where it sent the case from)
 * @param opts     { hospitalId } keep heading to this one (it must still qualify)
 */
async function suggest(record, from, opts) {
  const o = opts || {};
  const at = from && num(from.lat) !== null && num(from.lng) !== null ? { lat: Number(from.lat), lng: Number(from.lng) }
    : (record.origin && record.origin.lat != null ? { lat: Number(record.origin.lat), lng: Number(record.origin.lng) } : null);
  if (!at) return { ok: false, reason: 'NO_POSITION', message: 'Your position is not known yet.' };

  const asked = new Set((record.targets || []).map(t => Number(t.hospital_id)));
  const declined = (record.targets || []).filter(t => t.status === 'DECLINED').length;
  const allowed = h => isGovernment(h) && suitsCase(h, record) && !asked.has(Number(h.hospital_id)) && h.lat != null && h.lng != null;

  /* Already heading somewhere: keep that destination, refresh the route. */
  if (o.hospitalId != null) {
    const h = hospitals().get(Number(o.hospitalId));
    if (h && allowed(h)) {
      const d = hospitals().nearby(at.lat, at.lng, MAX_KM * 2, { filter: x => x.hospital_id === h.hospital_id, limit: 1 })[0] || Object.assign({}, h, { distance_km: null });
      const route = await routing.routeBetween(at, { lat: h.lat, lng: h.lng });
      return { ok: true, from: at, hospital: shape(d, route), route, alternatives: [], radius_km: null, excluded: asked.size, declined };
    }
  }

  let found = [], radius = null;
  const list = hospitals(), steps = radiusSteps(record.radius_km);
  const known = h => allowed(h) && list.locationOk(h);
  for (const [r, filter] of steps.slice(0, 2).map(r => [r, known]).concat(steps.map(r => [r, allowed]))) {
    found = list.nearby(at.lat, at.lng, r, { emergencyOnly: true, filter, limit: 6 });
    radius = r;
    if (found.length) break;
  }
  if (!found.length) {
    return { ok: true, from: at, hospital: null, route: null, alternatives: [], radius_km: radius, excluded: asked.size, declined,
      message: 'No government emergency hospital found within ' + radius + ' km.' };
  }

  const routes = await Promise.all(found.slice(0, ROUTED).map(h => routing.routeBetween(at, { lat: h.lat, lng: h.lng })));
  /* Quickest by road; a hospital without a route is ranked on a city-speed
     estimate (straight line × 1.3 at 25 km/h), so it can still win when routing is down. */
  const cost = x => x.route ? x.route.duration_s : (x.h.distance_km * 1.3 / 25) * 3600;
  const ranked = found.map((h, i) => ({ h, route: routes[i] || null })).sort((a, b) => cost(a) - cost(b));
  const best = ranked[0];
  return {
    ok: true, from: at, hospital: shape(best.h, best.route), route: best.route,
    alternatives: ranked.slice(1, 3).map(x => shape(x.h, x.route)),
    radius_km: radius, excluded: asked.size, declined,
  };
}

/** suggest(), cached a minute per case while the ambulance has not moved far. */
async function suggestCached(record, from, opts) {
  const key = record.case_code + ':' + ((opts && opts.hospitalId) || '');
  const hit = cache.get(key);
  const moved = hit && from && hit.from ? Math.abs(hit.from.lat - from.lat) + Math.abs(hit.from.lng - from.lng) > 0.002 : false;
  if (hit && Date.now() - hit.at < CACHE_MS && !moved) return hit.body;
  const body = await suggest(record, from, opts);
  if (body.ok) cache.set(key, { at: Date.now(), from: from ? { lat: Number(from.lat), lng: Number(from.lng) } : null, body });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return body;
}

module.exports = { suggest, suggestCached, isGovernment, suitsCase, radiusSteps, MAX_KM };
