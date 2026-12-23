/* ============================================================================
   An in-memory index over a list of hospitals: lookup by id, radius search
   on a grid, word search, per-state counts and a location-quality summary.

   Used twice: by directoryService for the GoldenHour network (the hospitals
   table in MySQL) and by catalogueService for the all-India CSV the admin
   imports from. Radius search over a grid in memory answers in microseconds
   with no database round trip, and works the same under the memory store.

   Locations come in three grades, and callers must keep them apart:
     coord_source = 'listed'   — the directory's own coordinates
     coord_source = 'pincode'  — the centre of the hospital's PIN code
     coord_source = 'district' — the centre of its district
     coord_source = 'confirmed' — an administrator put the pin there

   locationOk(h) is the one test for "this point is where the hospital is":
   confirmed, or listed and not a point the source gave to many hospitals.
   Everything else is an estimate and must not win a "nearest" ranking.
   ========================================================================== */
'use strict';

const CELL = 0.1;               // degrees per grid cell (~11 km)
/* The source repeats one "listed" point for many hospitals of a town. This many
   sharing a point means it is the town's, not the hospital's. */
const SHARED_POINT = 4;

function cellKey(lat, lng) { return Math.floor(lat / CELL) + ':' + Math.floor(lng / CELL); }

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function createIndex() {
  let byId = new Map();
  let grid = new Map();
  let all = [];
  let points = new Map();       // 'lat,lng' -> how many listed hospitals claim it
  let words = new Map();        // id -> what search looks in
  let memo = {};                // summary() and states(), until the next change

  const pointKey = h => h.lat + ',' + h.lng;
  const hasPoint = h => h.lat != null && h.lng != null;

  /* Everything but the ordered list. */
  function link(h) {
    byId.set(h.hospital_id, h);
    words.set(h.hospital_id, (h.name + ' ' + h.district + ' ' + (h.pincode || '') + ' ' + h.state).toLowerCase());
    if (!hasPoint(h)) return;
    const k = cellKey(h.lat, h.lng);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(h);
    if (h.coord_source === 'listed') points.set(pointKey(h), (points.get(pointKey(h)) || 0) + 1);
  }
  function unlink(h) {
    byId.delete(h.hospital_id); words.delete(h.hospital_id);
    if (!hasPoint(h)) return;
    const bucket = grid.get(cellKey(h.lat, h.lng));
    if (bucket) { const i = bucket.indexOf(h); if (i !== -1) bucket.splice(i, 1); }
    if (h.coord_source === 'listed') points.set(pointKey(h), (points.get(pointKey(h)) || 1) - 1);
  }
  /* Where id is, or belongs, in the list (kept in id order). */
  function position(id) {
    let lo = 0, hi = all.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid].hospital_id < id) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function locationOk(h) {
    if (!h || !hasPoint(h)) return false;
    if (h.coord_source === 'confirmed') return true;
    return h.coord_source === 'listed' && (points.get(pointKey(h)) || 0) < SHARED_POINT;
  }

  return {
    /** Replace the whole index. */
    replace(records) {
      byId = new Map(); grid = new Map(); points = new Map(); words = new Map(); memo = {};
      records.forEach(link);
      all = Array.from(byId.values()).sort((a, b) => a.hospital_id - b.hospital_id);
    },
    /** Add or replace one hospital, without rebuilding the rest. */
    put(h) {
      const old = byId.get(h.hospital_id);
      if (old) unlink(old);
      link(h);
      all.splice(position(h.hospital_id), old ? 1 : 0, h);
      memo = {};
    },
    locationOk,

    get(id) { return byId.get(Number(id)) || null; },
    all() { return all; },
    count() { return all.length; },

    /** Hospitals within radiusKm of a point, nearest first, with distance_km. */
    nearby(lat, lng, radiusKm, options) {
      const opts = options || {};
      const la = Number(lat), lo = Number(lng), r = Number(radiusKm) || 15;
      if (!Number.isFinite(la) || !Number.isFinite(lo)) return [];
      const span = Math.ceil((r / 111) / CELL) + 1;
      const ci = Math.floor(la / CELL), cj = Math.floor(lo / CELL);
      const out = [];
      for (let i = ci - span; i <= ci + span; i++) {
        for (let j = cj - span; j <= cj + span; j++) {
          const bucket = grid.get(i + ':' + j);
          if (!bucket) continue;
          for (const h of bucket) {
            if (opts.emergencyOnly && !h.emergency_likely) continue;
            if (opts.filter && !opts.filter(h)) continue;
            const d = haversine(la, lo, h.lat, h.lng);
            if (d <= r) out.push(Object.assign({}, h, { distance_km: Math.round(d * 10) / 10 }));
          }
        }
      }
      out.sort((a, b) => a.distance_km - b.distance_km);
      return opts.limit ? out.slice(0, opts.limit) : out;
    },

    /** Does every word of the query appear in the hospital's name, district, pincode or state? */
    matches(h, query) {
      const hay = words.get(h.hospital_id) || '';
      return String(query || '').trim().toLowerCase().split(/\s+/).every(t => hay.indexOf(t) !== -1);
    },

    /** Name / district / pincode search; every word must match. */
    search(query, options) {
      const opts = options || {};
      const q = String(query || '').trim().toLowerCase();
      const state = opts.state ? String(opts.state).toLowerCase() : null;
      const limit = Math.min(Number(opts.limit) || 25, opts.maxLimit || 200);
      const terms = q.split(/\s+/).filter(Boolean);
      const out = [];
      for (const h of all) {
        if (state && String(h.state || '').toLowerCase() !== state) continue;
        if (opts.emergencyOnly && !h.emergency_likely) continue;
        if (opts.filter && !opts.filter(h)) continue;
        if (terms.length) {
          const hay = words.get(h.hospital_id);
          if (!terms.every(t => hay.indexOf(t) !== -1)) continue;
        }
        out.push(h);
        if (out.length >= limit) break;
      }
      return out;
    },

    states() {
      if (memo.states) return memo.states;
      const counts = new Map();
      for (const h of all) counts.set(h.state, (counts.get(h.state) || 0) + 1);
      return (memo.states = Array.from(counts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => String(a.name).localeCompare(String(b.name))));
    },

    summary() {
      if (memo.summary) return Object.assign({}, memo.summary);
      let listed = 0, pincode = 0, district = 0, none = 0, emergency = 0, confirmed = 0, ok = 0;
      for (const h of all) {
        if (locationOk(h)) ok++;
        if (h.coord_source === 'listed') listed++;
        else if (h.coord_source === 'confirmed') confirmed++;
        else if (h.coord_source === 'pincode') pincode++;
        else if (h.coord_source === 'district') district++;
        else none++;
        if (h.emergency_likely) emergency++;
      }
      memo.summary = { records: all.length, location_listed: listed, location_confirmed: confirmed, location_pincode: pincode, location_district: district, no_location: none,
        location_to_verify: all.length - ok, emergency_likely: emergency, states: this.states().length };
      return Object.assign({}, memo.summary);
    },
  };
}

module.exports = { createIndex, haversine, SHARED_POINT };
