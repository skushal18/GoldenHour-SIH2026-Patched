'use strict';
/* ============================================================================
   Surge forecast — how many patients to expect, hour by hour.

   Deliberately simple and explainable: for each hour of the week (Monday
   09:00, Monday 10:00, …) the average number of GoldenHour cases in the
   last 8 weeks, recent weeks counting more (×0.85 per week back). Today is
   then compared with what a usual day would have had by now; when it is
   running hot (or quiet) the next 6 hours are scaled by that, so a bus
   crash at 10:00 shows up in the 11:00 forecast. The band is the range a
   Poisson count would fall in 9 times out of 10.

   Network-wide for the administrator; per hospital (cases it accepted),
   next to its free resus bays, for the hospital and the administrator.
   Times are India Standard Time.
   ========================================================================== */
const { getStore } = require('../store');
const capacity = require('./capacityService');
const { currentPriority } = require('./triage');

const WEEKS = 8;
const DECAY = 0.85;
const TZ_MIN = 330;              // IST
const HOUR = 3600000;
const NEAR_HOURS = 6;

function local(t) { return new Date(t + TZ_MIN * 60000); }
function slotOf(t) { const d = local(t); return d.getUTCDay() * 24 + d.getUTCHours(); }
function hourStart(t) { return Math.floor((t + TZ_MIN * 60000) / HOUR) * HOUR - TZ_MIN * 60000; }
function dayStart(t) { const d = local(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - TZ_MIN * 60000; }
const r1 = x => Math.round(x * 10) / 10;

/** counts[week][slot] for the weeks before `now`, and how many weeks have data. */
function histogram(times, now, firstAt) {
  const counts = Array.from({ length: WEEKS }, () => new Array(168).fill(0));
  for (const t of times) {
    const ago = now - t;
    if (ago <= 0) continue;
    const w = Math.floor(ago / (7 * 86400000));
    if (w < WEEKS) counts[w][slotOf(t)]++;
  }
  const span = firstAt == null ? 0 : (now - firstAt) / (7 * 86400000);
  return { counts, weeks: Math.max(0, Math.min(WEEKS, Math.ceil(span))) };
}
/** Expected count in the hour starting at `t` (a timestamp). */
function expectedAt(h, t, now) {
  if (!h.weeks) return 0;
  const slot = slotOf(t);
  /* The same hour w weeks before `t`; only weeks wholly in the past count. */
  let num = 0, den = 0;
  for (let w = 0; w < h.weeks; w++) {
    const weight = Math.pow(DECAY, w);
    const back = Math.floor((now - (t - (w + 1) * 7 * 86400000)) / (7 * 86400000));
    if (back < 0 || back >= WEEKS) continue;
    num += weight * h.counts[back][slot]; den += weight;
  }
  return den ? num / den : 0;
}
function band(e) { const s = 1.645 * Math.sqrt(Math.max(e, 0)); return { low: Math.max(0, Math.floor(e - s)), high: Math.ceil(e + s) }; }

function series(times, now, firstAt, factor, hours) {
  const h = histogram(times, now, firstAt);
  const start = hourStart(now);
  const out = [];
  for (let i = 0; i < hours; i++) {
    const at = start + i * HOUR;
    let e = expectedAt(h, at, now);
    if (factor && i < NEAR_HOURS) e *= factor;
    out.push(Object.assign({ at: new Date(at).toISOString(), expected: r1(e) }, band(e)));
  }
  return { hours: out, weeks: h.weeks, histogram: h };
}
/** Today so far against a usual day by this hour. */
function todayFactor(times, now, h) {
  const start = dayStart(now);
  const actual = times.filter(t => t >= start && t <= now).length;
  let expected = 0;
  for (let at = start; at < hourStart(now); at += HOUR) expected += expectedAt(h, at, now);
  /* the current hour, pro rata */
  expected += expectedAt(h, hourStart(now), now) * ((now - hourStart(now)) / HOUR);
  const factor = expected >= 2 ? Math.max(0.5, Math.min(3, actual / expected)) : null;
  return { actual_so_far: actual, expected_so_far: r1(expected), factor: factor == null ? null : Math.round(factor * 100) / 100,
    running: factor == null ? 'unknown' : factor >= 1.4 ? 'hot' : factor <= 0.6 ? 'quiet' : 'usual' };
}

async function load(now) {
  const store = getStore();
  const from = new Date(now - WEEKS * 7 * 86400000);
  const to = new Date(now + 60000);
  return typeof store.listRange === 'function' ? store.listRange(from, to) : (await store.listAll(20000)).filter(r => Date.parse(r.created_at) >= from.getTime());
}

/** Network forecast, and each hospital's next 6 hours against its free resus bays. */
async function network(opts) {
  const now = (opts && opts.now) || Date.now();
  const records = await load(now);
  const times = records.map(r => Date.parse(r.created_at)).filter(Number.isFinite);
  const firstAt = times.length ? Math.min.apply(null, times) : null;
  const base = series(times, now, firstAt, null, 24);
  const today = todayFactor(times, now, base.histogram);
  const s = series(times, now, firstAt, today.factor && today.running !== 'usual' ? today.factor : null, 24);
  const next6 = s.hours.slice(0, NEAR_HOURS).reduce((a, x) => a + x.expected, 0);

  const perHospital = new Map();
  for (const r of records) {
    if (!r.accepted_hospital_id) continue;
    const id = Number(r.accepted_hospital_id);
    if (!perHospital.has(id)) perHospital.set(id, { name: ((r.targets || []).find(t => Number(t.hospital_id) === id) || {}).name || ('Hospital #' + id), all: [], red: [] });
    const t = Date.parse(r.created_at);
    perHospital.get(id).all.push(t);
    if (currentPriority(r) === 'RED') perHospital.get(id).red.push(t);
  }
  const factor = today.factor && today.running !== 'usual' ? today.factor : null;
  const hospitals = Array.from(perHospital.entries()).map(([id, v]) => hospitalOutlook(id, v.name, v.all, v.red, now, firstAt, factor))
    .sort((a, b) => (b.stretched - a.stretched) || (b.expected_6h - a.expected_6h));
  return {
    generated_at: new Date(now).toISOString(), timezone: 'Asia/Kolkata', history_weeks: s.weeks, cases_in_history: times.length,
    enough_history: s.weeks >= 2 && times.length >= 20,
    today, next_6h: r1(next6), next_24h: r1(s.hours.reduce((a, x) => a + x.expected, 0)), hours: s.hours, hospitals,
  };
}

function hospitalOutlook(id, name, all, red, now, firstAt, factor) {
  const a = series(all, now, firstAt, factor, 24);
  const rd = series(red, now, firstAt, factor, NEAR_HOURS);
  const e6 = a.hours.slice(0, NEAR_HOURS).reduce((s, x) => s + x.expected, 0);
  const red6 = rd.hours.reduce((s, x) => s + x.expected, 0);
  const cap = capacity.get(id);
  const free = cap && cap.resus_bays_available != null ? Number(cap.resus_bays_available) : null;
  /* Stretched: the immediate patients likely in the next 6 hours (rounded
     up at the top of the band) are more than the free resus bays. */
  const likelyRed = band(red6).high;
  const stretched = free != null && red6 >= 0.5 && likelyRed > free;
  return { hospital_id: id, name, expected_6h: r1(e6), expected_red_6h: r1(red6), likely_red_6h: likelyRed, free_resus: free,
    diversion: !!(cap && cap.diversion_active), stretched, hours: a.hours };
}

/** One hospital (the ER desk): its own outlook. */
async function forHospital(hospitalId, name, opts) {
  const now = (opts && opts.now) || Date.now();
  const records = await load(now);
  const times = records.map(r => Date.parse(r.created_at)).filter(Number.isFinite);
  const firstAt = times.length ? Math.min.apply(null, times) : null;
  const h = histogram(times, now, firstAt);
  const today = todayFactor(times, now, h);
  const factor = today.factor && today.running !== 'usual' ? today.factor : null;
  const mine = records.filter(r => Number(r.accepted_hospital_id) === Number(hospitalId));
  const all = mine.map(r => Date.parse(r.created_at)), red = mine.filter(r => currentPriority(r) === 'RED').map(r => Date.parse(r.created_at));
  const out = hospitalOutlook(Number(hospitalId), name, all, red, now, firstAt, factor);
  return Object.assign(out, { generated_at: new Date(now).toISOString(), history_weeks: h.weeks, network_today: today,
    enough_history: h.weeks >= 2 && all.length >= 10 });
}

module.exports = { network, forHospital, _internal: { slotOf, hourStart, dayStart, histogram, expectedAt, band } };
