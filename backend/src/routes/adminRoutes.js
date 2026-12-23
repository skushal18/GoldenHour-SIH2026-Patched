/* ============================================================================
   Super-admin console API. Every route requires a SUPER_ADMIN login.

   GET  /api/v1/admin/accounts?q=&state=&status=  hospital and admin logins (status PENDING|EXPIRED|LOCKED|DISABLED|ACTIVE)
   POST /api/v1/admin/accounts                  { hospital_id, username? } → temporary password, shown once
                                                { hospital_id, mode: 'activation' } → activation code, shown once
   POST /api/v1/admin/accounts/activation-codes  a PENDING login + activation code for every hospital without a login
   POST /api/v1/admin/accounts/:id/activation   re-issue an activation code (the login goes back to PENDING)
   POST /api/v1/admin/accounts/:id/reset-password                          → temporary password, shown once
   POST /api/v1/admin/accounts/:id/disable | /enable
   GET  /api/v1/admin/directory?q=&state=&limit=  the GoldenHour network (hospitals table)
   GET  /api/v1/admin/directory/states
   GET  /api/v1/admin/directory/summary
   POST /api/v1/admin/directory/import          { ids: [directory id, …] } add hospitals from the national catalogue
   POST /api/v1/admin/directory/:id/enable | /disable  switch a network hospital on or off
   GET  /api/v1/admin/catalogue?q=&state=&limit=  search the all-India catalogue (CSV) to import from
   GET  /api/v1/admin/catalogue/states
   GET  /api/v1/admin/live                      open cases across the network
   GET  /api/v1/admin/devices                   PCs of ER desks, and each hospital's "only approved PCs" switch
   POST /api/v1/admin/devices/:id/approve | /refuse | /remove
   PUT  /api/v1/admin/devices/:id               { name }
   PUT  /api/v1/admin/devices/switch/:hospital  { required, approve_waiting?, confirm? }
   GET  /api/v1/admin/audit?limit=              recent sign-in and account events
   ========================================================================== */
'use strict';
const express = require('express');
const router = express.Router();
const auth = require('../services/authService');
const directory = require('../services/directoryService');
const catalogue = require('../services/catalogueService');
const audit = require('../services/auditService');
const { requireAuth } = require('../middleware/auth');
const { getStore, getAccounts } = require('../store');
const tracking = require('../services/trackingService');
const deskLocation = require('../services/deskLocationService');
const { hospitalEnd } = require('../services/broadcastService');
const ambulances = require('../services/ambulanceService');
const { currentPriority } = require('../services/triage');

router.use(requireAuth(['SUPER_ADMIN']));

function send(res, result) {
  if (!result.ok) return res.status(result.status).json({ success: false, reason: result.reason, message: result.message });
  const { ok, ...body } = result;
  return res.json(Object.assign({ success: true }, body));
}

router.get('/accounts', async (req, res, next) => {
  try { res.json({ success: true, accounts: await auth.listAccounts({ q: req.query.q, state: req.query.state, status: req.query.status }) }); }
  catch (err) { next(err); }
});

router.post('/accounts', async (req, res, next) => {
  try {
    const body = req.body || {};
    const byCode = body.mode === 'activation';
    const result = byCode
      ? await auth.createPendingAccount({ hospital_id: body.hospital_id }, req.account)
      : await auth.createHospitalAccount({ hospital_id: body.hospital_id, username: body.username }, req.account);
    if (result.ok) audit.record('ADMIN', 'ACCOUNT_CREATED', { username: result.account.username, hospital_id: result.account.hospital_id,
      method: byCode ? 'activation code' : 'temporary password', by: req.account.username }, { kind: 'admin' });
    send(res.status(result.ok ? 201 : result.status), result);
  } catch (err) { next(err); }
});

/* The codes are in this response and nowhere else: the server keeps only
   their hashes. The console turns them into a CSV for the administrator. */
router.post('/accounts/activation-codes', async (req, res, next) => {
  try {
    const b = req.body || {};
    const chosen = Array.isArray(b.ids) || b.filter ? await chosenHospitals(b) : { hospitals: undefined };
    if (chosen.error) return res.status(chosen.error.status).json(chosen.error.body);
    const result = await auth.createPendingForAll(req.account, chosen.hospitals);
    if (!result.ok) return send(res, result);
    audit.record('ADMIN', 'ACTIVATION_CODES_ISSUED', { count: result.created.length, skipped: result.skipped, unplaced: result.unplaced, by: req.account.username }, { kind: 'admin' });
    res.status(201).json({ success: true, skipped: result.skipped, unplaced: result.unplaced, created: result.created.map(r => ({
      account_id: r.account.account_id, hospital_id: r.account.hospital_id, hospital: r.hospital ? r.hospital.name : null,
      district: r.hospital ? r.hospital.district : null, state: r.hospital ? r.hospital.state : null,
      phone: r.hospital ? r.hospital.contact : null, activation_code: r.activation_code, expires_at: r.expires_at })) });
  } catch (err) { next(err); }
});

router.post('/accounts/:id/activation', async (req, res, next) => {
  try {
    const result = await auth.reissueActivation(req.params.id, req.account);
    if (result.ok) audit.record('ADMIN', 'ACTIVATION_REISSUED', { hospital_id: result.account.hospital_id, by: req.account.username }, { kind: 'admin' });
    send(res, result);
  } catch (err) { next(err); }
});

router.post('/accounts/:id/reset-password', async (req, res, next) => {
  try {
    const result = await auth.resetPassword(req.params.id, req.account);
    if (result.ok) audit.record('ADMIN', 'PASSWORD_RESET', { username: result.account.username, by: req.account.username }, { kind: 'admin' });
    send(res, result);
  } catch (err) { next(err); }
});

/* How long this hospital's desk may be left before it asks for the password
   again: null = server default, 0 = a dedicated ER screen. */
router.put('/accounts/:id/relogin', async (req, res, next) => {
  try {
    const result = await auth.setReloginMinutes(req.params.id, (req.body || {}).minutes);
    if (result.ok) audit.record('ADMIN', 'RELOGIN_TIME_SET', { username: result.account.username, minutes: result.account.relogin_minutes, by: req.account.username }, { kind: 'admin' });
    send(res, result);
  } catch (err) { next(err); }
});

/* Pilot metrics: one de-identified row per case, and a summary.
   ?from=YYYY-MM-DD&to=YYYY-MM-DD (UTC, inclusive; default the last 30 days)
   &hospital_id=… ; /metrics.csv downloads the rows as a spreadsheet. */
/* ── v9.8: what each hospital can do, how the network is doing ─────────── */
const profile = require('../services/profileService');
const capacity = require('../services/capacityService');
const metrics = require('../services/metricsService');

router.get('/capabilities', (req, res) => {
  res.json({ success: true, labels: profile.CAPABILITIES, hospitals: profile.all().map(p => ({ hospital_id: p.hospital_id, capabilities: p.capabilities, updated_at: p.updated_at })) });
});
router.put('/hospitals/:id/capabilities', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!directory.get(id)) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such hospital on GoldenHour.' });
    const r = await profile.setCapabilities(id, (req.body || {}).capabilities, req.account.username);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'CAPABILITIES_SET', { hospital_id: id, capabilities: r.profile.capabilities, by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, capabilities: r.profile.capabilities });
  } catch (e) { next(e); }
});

/* v10: the signed handover PDF of any case, for the administrator. */
router.get('/cases/:code/handover-pdf', async (req, res, next) => {
  try {
    const r = await require('../services/caseExtrasService').handoverPdf(req.params.code, { kind: 'admin' });
    if (!r.ok) return res.status(r.status || 409).json({ success: false, reason: r.reason, message: r.message });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + r.filename + '"', 'X-Content-SHA256': r.sha256, 'Cache-Control': 'private, no-store' }).send(r.content);
  } catch (e) { next(e); }
});
router.get('/benchmarks', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await metrics.benchmarks({ from: req.query.from, to: req.query.to }))); } catch (e) { next(e); }
});

/* The weekly report for the district health officer: the network summary,
   every hospital against the standards, and the data that needs fixing. */
router.get('/report', async (req, res, next) => {
  try {
    const q = { from: req.query.from, to: req.query.to };
    const [m, b, dq] = await Promise.all([metrics.build(q), metrics.benchmarks(q), dataQuality()]);
    res.json({ success: true, from: m.from, to: m.to, generated_at: new Date().toISOString(), summary: m.summary, hospitals: b.hospitals, standard_minutes: b.standard_minutes, data_quality: dq });
  } catch (e) { next(e); }
});

/* Every hospital with a live login on the map, coloured by what it can take. */
router.get('/capacity-map', async (req, res, next) => {
  try {
    const ids = await getAccounts().activeHospitalIds();
    const hospitals = ids.map(id => directory.get(id)).filter(Boolean).map(h => {
      const c = capacity.get(h.hospital_id);
      const age = c ? capacity.minutesSince(c.updated_at) : null;
      const stale = !c || age == null || age > 120 || c.resus_bays_available == null;
      const state = c && c.diversion_active ? 'diversion' : (stale ? 'unknown' : ((c.resus_bays_available | 0) > 0 ? 'open' : 'full'));
      return { hospital_id: h.hospital_id, name: h.name, district: h.district || null, lat: h.lat, lng: h.lng, state,
        capacity: c || null, minutes_since_update: age, capabilities: profile.capabilitiesOf(h.hospital_id) };
    });
    res.json({ success: true, hospitals });
  } catch (e) { next(e); }
});

/* Missing or stale data that makes GoldenHour route badly. */
async function dataQuality() {
  const accounts = await getAccounts().list();
  const live = new Set(await getAccounts().activeHospitalIds());
  const out = [];
  const add = (severity, kind, text, ref) => out.push({ severity, kind, text, ref: ref || null });
  for (const id of live) {
    const h = directory.get(id); if (!h) continue;
    if (!directory.locationOk(h)) add('warn', 'location', h.name + ': location is not verified (' + (h.coord_source || 'none') + '). Set it in Directory. Distances and ETAs to it are rough.', { hospital_id: id });
    if (!h.contact) add('warn', 'phone', h.name + ': no phone number. Crews cannot call ahead.', { hospital_id: id });
    const c = capacity.get(id); const age = c ? capacity.minutesSince(c.updated_at) : null;
    if (!c) add('warn', 'capacity', h.name + ': has never reported its capacity.', { hospital_id: id });
    else if (age != null && age > 120) add('info', 'capacity', h.name + ': capacity last updated ' + Math.round(age / 60) + ' h ago.', { hospital_id: id });
    if (!profile.capabilitiesOf(id).length) add('info', 'capabilities', h.name + ': no capabilities set. Screened stroke, STEMI and trauma cases cannot be matched to it.', { hospital_id: id });
  }
  const week = 7 * 86400000, now = Date.now();
  for (const a of accounts) {
    if (a.role === 'HOSPITAL_STAFF' && a.status === 'PENDING' && a.created_at && now - new Date(a.created_at).getTime() > week) {
      const h = directory.get(a.hospital_id); add('info', 'activation', (h ? h.name : 'Hospital #' + a.hospital_id) + ': login not activated after 7 days.', { hospital_id: a.hospital_id });
    }
  }
  for (const a of await ambulances.list()) {
    if (a.state === 'ACTIVE' && a.last_seen_at && now - new Date(a.last_seen_at).getTime() > 86400000) add('info', 'ambulance', a.registration + ': app not seen for over a day.', { ambulance_id: a.ambulance_id });
  }
  const rank = { warn: 0, info: 1 };
  return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
}
/* Today's arrivals across the network. `since` is the console's own local
   midnight (so "today" is the administrator's day, not the server's). */
router.get('/arrivals', async (req, res, next) => {
  try {
    const since = Date.parse(req.query.since);
    const from = Number.isFinite(since) ? since : new Date().setHours(0, 0, 0, 0);
    const store = getStore();
    const records = typeof store.listRange === 'function' ? await store.listRange(new Date(from - 86400000), new Date(Date.now() + 60000)) : await store.listAll(2000);
    const rows = records.filter(r => r.arrived_at && Date.parse(r.arrived_at) >= from).map(r => {
      const w = (r.targets || []).find(t => Number(t.hospital_id) === Number(r.accepted_hospital_id)) || {};
      return { case_code: r.case_code, chief_complaint: r.chief_complaint, priority: currentPriority(r), hospital: w.name || null,
        ambulance: (r.ambulance && r.ambulance.registration) || r.ambulance_id || null, arrived_at: r.arrived_at,
        offload_minutes: r.handover_at ? Math.round((Date.parse(r.handover_at) - Date.parse(r.arrived_at)) / 6000) / 10 : null };
    }).sort((a, b) => Date.parse(b.arrived_at) - Date.parse(a.arrived_at));
    res.json({ success: true, since: new Date(from).toISOString(), count: rows.length, arrivals: rows });
  } catch (e) { next(e); }
});

router.get('/data-quality', async (req, res, next) => {
  try { res.json({ success: true, issues: await dataQuality() }); } catch (e) { next(e); }
});

router.get('/metrics', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await require('../services/metricsService').build(req.query || {}))); }
  catch (err) { next(err); }
});
router.get('/metrics.csv', async (req, res, next) => {
  try {
    const metrics = require('../services/metricsService');
    const result = await metrics.build(req.query || {});
    audit.record('ADMIN', 'METRICS_EXPORTED', { from: result.from, to: result.to, hospital_id: result.hospital_id, cases: result.cases.length, by: req.account.username }, { kind: 'admin' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="goldenhour-pilot-metrics-' + result.from.slice(0, 10) + '-to-' + new Date(new Date(result.to).getTime() - 1).toISOString().slice(0, 10) + '.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(metrics.toCsv(result));
  } catch (err) { next(err); }
});

/* A hospital's logo on its ER desk: PNG, JPEG or WebP as a data URL, ≤200 KB. */
router.put('/hospitals/:id/logo', async (req, res, next) => {
  try {
    const branding = require('../services/brandingService');
    const r = await branding.set(req.params.id, (req.body || {}).data_url, req.account.username);
    if (r.ok) audit.record('ADMIN', 'HOSPITAL_LOGO_SET', { hospital_id: Number(req.params.id), bytes: r.bytes, by: req.account.username }, { kind: 'admin' });
    send(res, r);
  } catch (err) { next(err); }
});
router.delete('/hospitals/:id/logo', async (req, res, next) => {
  try {
    const r = await require('../services/brandingService').remove(req.params.id);
    audit.record('ADMIN', 'HOSPITAL_LOGO_REMOVED', { hospital_id: Number(req.params.id), by: req.account.username }, { kind: 'admin' });
    send(res, r);
  } catch (err) { next(err); }
});

/* Require (or stop requiring) the authenticator app for a hospital login. */
router.put('/accounts/:id/mfa-required', async (req, res, next) => {
  try {
    const result = await auth.setMfaRequired(req.params.id, !!(req.body || {}).required);
    if (result.ok) audit.record('ADMIN', result.account.mfa_required ? 'MFA_REQUIRED_SET' : 'MFA_REQUIRED_CLEARED', { username: result.account.username, by: req.account.username }, { kind: 'admin' });
    send(res, result);
  } catch (err) { next(err); }
});

/* Another administrator lost their phone: clear their second factor. */
router.post('/accounts/:id/reset-mfa', async (req, res, next) => {
  try {
    const result = await auth.resetMfa(req.params.id, req.account);
    if (result.ok) audit.record('ADMIN', 'MFA_RESET', { username: result.account.username, by: req.account.username }, { kind: 'admin' });
    send(res, result);
  } catch (err) { next(err); }
});

for (const [path, status, event] of [['disable', 'DISABLED', 'ACCOUNT_DISABLED'], ['enable', 'ACTIVE', 'ACCOUNT_ENABLED']]) {
  router.post('/accounts/:id/' + path, async (req, res, next) => {
    try {
      const result = await auth.setStatus(req.params.id, status, req.account);
      if (result.ok) audit.record('ADMIN', event, { username: result.account.username, by: req.account.username }, { kind: 'admin' });
      send(res, result);
    } catch (err) { next(err); }
  });
}

/* hospital_id → the state of its hospital login, for the directory tables. */
async function loginStates() {
  const out = new Map();
  for (const a of await getAccounts().list()) {
    if (a.role === 'HOSPITAL_STAFF' && !out.has(a.hospital_id)) out.set(a.hospital_id, auth.accountState(a));
  }
  return out;
}

/* A hospital as the directory tables show it. */
function directoryRow(h, logins) {
  return Object.assign({}, h, { has_login: logins.has(h.hospital_id), login_state: logins.get(h.hospital_id) || null, location_ok: directory.locationOk(h) });
}
const FILTER_KEYS = ['q', 'state', 'district', 'emergency', 'ownership', 'status', 'location', 'phone', 'login'];
function pickFilter(from) {
  const out = {};
  for (const k of FILTER_KEYS) if (from && from[k] != null && from[k] !== '') out[k] = String(from[k]).slice(0, 200);
  return out;
}

/* One page of the directory. Filters: q, state, district, emergency=1|0,
   ownership=government|private|trust|unknown, status=on|off, location=ok|verify,
   phone=1|0, login=any|none|active|pending|… ; page (from 1), limit (≤ 200). */
router.get('/directory', async (req, res, next) => {
  try {
    const logins = await loginStates();
    const hits = directory.filter(pickFilter(req.query), logins);
    const limit = Math.min(Math.max(Math.floor(Number(req.query.limit)) || 50, 1), 200);
    const pages = Math.max(1, Math.ceil(hits.length / limit));
    const page = Math.min(Math.max(Math.floor(Number(req.query.page)) || 1, 1), pages);
    res.json({ success: true, total: hits.length, page, pages, limit,
      hospitals: hits.slice((page - 1) * limit, page * limit).map(h => directoryRow(h, logins)) });
  } catch (err) { next(err); }
});

/* The same list, every page, as a spreadsheet. */
router.get('/directory.csv', async (req, res, next) => {
  try {
    const logins = await loginStates(), query = pickFilter(req.query);
    const rows = directory.filter(query, logins);
    const cell = v => {
      let s = String(v == null ? '' : v);
      if (/^[=@+\-\t\r]/.test(s) && !/^[+\-]?[\d\s,.()]+$/.test(s)) s = "'" + s;      // never a formula
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const head = ['id', 'name', 'state', 'district', 'pincode', 'address', 'phone', 'ownership', 'takes_emergencies', 'lat', 'lng', 'location', 'switched_on', 'login'];
    const lines = rows.map(h => [h.hospital_id, h.name, h.state, h.district, h.pincode, h.address, h.contact, h.ownership, h.emergency_likely ? 'yes' : 'no',
      h.lat, h.lng, directory.locationOk(h) ? 'ok' : 'to verify', h.active === false ? 'no' : 'yes', logins.get(h.hospital_id) || 'none'].map(cell).join(','));
    audit.record('ADMIN', 'DIRECTORY_EXPORTED', { hospitals: rows.length, filter: query, by: req.account.username }, { kind: 'admin' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="goldenhour-hospitals.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.send('\uFEFF' + [head.join(',')].concat(lines).join('\r\n') + '\r\n');
  } catch (err) { next(err); }
});

router.get('/directory/tree', async (req, res, next) => {
  try { res.json({ success: true, states: directory.tree(await loginStates()), extra_states: directory.STATES_WITHOUT_ROWS }); }
  catch (err) { next(err); }
});

router.get('/directory/states', (req, res) => res.json({ success: true, states: directory.states() }));

router.get('/directory/summary', async (req, res, next) => {
  try {
    const ids = await getAccounts().activeHospitalIds();
    const states = Array.from((await loginStates()).values());
    const pending = states.filter(s => s === 'PENDING').length;
    const summary = directory.summary();
    res.json({ success: true, summary: Object.assign(summary, { hospitals_with_login: ids.length,
      logins_pending: pending, catalogue_records: summary.national ? summary.records : catalogue.count() }) });
  } catch (err) { next(err); }
});

/* The hospitals a bulk action is about: { ids } ticked by hand, or { filter }
   — everything the filters match. A filter needs a state, so no single click
   can change the whole country, and `expect` is the number the administrator
   was shown: if the list has changed since, nothing is done. */
async function chosenHospitals(body) {
  const refuse = (status, reason, message, extra) => ({ error: { status, body: Object.assign({ success: false, reason, message }, extra || {}) } });
  let hospitals;
  if (Array.isArray(body.ids)) {
    if (!body.ids.length || body.ids.length > 500) return refuse(400, 'BAD_IDS', 'Choose 1–500 hospitals.');
    hospitals = Array.from(new Set(body.ids.map(Number))).map(id => directory.get(id));
    if (hospitals.some(h => !h)) return refuse(404, 'NOT_FOUND', 'One of those hospitals is not in the GoldenHour directory.');
  } else {
    const filter = pickFilter(body.filter);
    if (!filter.state) return refuse(400, 'STATE_REQUIRED', 'Pick a state first. Changes are made one state or district at a time.');
    hospitals = directory.filter(filter, await loginStates());
  }
  if (body.expect != null && Number(body.expect) !== hospitals.length) {
    return refuse(409, 'LIST_CHANGED', 'The list changed: it is ' + hospitals.length + ' hospitals now. Check it and try again.', { total: hospitals.length });
  }
  return { hospitals };
}

/* { action: 'enable' | 'disable', ids | filter, expect } */
router.post('/directory/bulk', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.action !== 'enable' && b.action !== 'disable') return res.status(400).json({ success: false, reason: 'BAD_ACTION', message: 'Switch on or switch off.' });
    const chosen = await chosenHospitals(b);
    if (chosen.error) return res.status(chosen.error.status).json(chosen.error.body);
    const changed = await directory.setActiveMany(chosen.hospitals.map(h => h.hospital_id), b.action === 'enable');
    if (changed.length) audit.record('ADMIN', b.action === 'enable' ? 'HOSPITALS_ENABLED' : 'HOSPITALS_DISABLED',
      { count: changed.length, where: Array.isArray(b.ids) ? 'ticked' : pickFilter(b.filter), ids: changed.slice(0, 50), by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, changed: changed.length, unchanged: chosen.hospitals.length - changed.length });
  } catch (err) { next(err); }
});

/* A hospital the national list does not have. */
router.post('/directory', async (req, res, next) => {
  try {
    const r = await directory.createHospital(req.body);
    if (r.ok) r.hospital = directoryRow(r.hospital, await loginStates());
    if (r.ok) audit.record('ADMIN', 'HOSPITAL_ADDED', { hospital_id: r.hospital.hospital_id, name: r.hospital.name, by: req.account.username }, { kind: 'admin' });
    send(res.status(r.ok ? 201 : r.status), r);
  } catch (err) { next(err); }
});

router.get('/directory/:id', async (req, res, next) => {
  try {
    const h = directory.get(req.params.id);
    if (!h) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'That hospital is not in the GoldenHour directory.' });
    const at = deskLocation.effective(h.hospital_id);
    res.json({ success: true, hospital: directoryRow(h, await loginStates()),
      desk_location: at && at.source === 'desk' ? { lat: at.lat, lng: at.lng, accuracy_m: at.accuracy_m, at: at.at, drift_km: at.drift_km } : null });
  } catch (err) { next(err); }
});

router.put('/directory/:id', async (req, res, next) => {
  try {
    const r = await directory.updateHospital(req.params.id, req.body);
    if (r.ok) r.hospital = directoryRow(r.hospital, await loginStates());
    if (r.ok && r.changed.length) audit.record('ADMIN', 'HOSPITAL_EDITED', { hospital_id: r.hospital.hospital_id, name: r.hospital.name, changed: r.changed, by: req.account.username }, { kind: 'admin' });
    send(res, r);
  } catch (err) { next(err); }
});

router.post('/directory/import', async (req, res, next) => {
  try {
    const ids = (req.body && req.body.ids) || [];
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) {
      return res.status(400).json({ success: false, reason: 'BAD_IDS', message: 'Send 1–500 directory ids.' });
    }
    const result = await directory.importFromCatalogue(ids);
    if (result.added.length) audit.record('ADMIN', 'HOSPITALS_IMPORTED', { ids: result.added, by: req.account.username }, { kind: 'admin' });
    res.json(Object.assign({ success: true }, result));
  } catch (err) { next(err); }
});

for (const [path, active, event] of [['enable', true, 'HOSPITAL_ENABLED'], ['disable', false, 'HOSPITAL_DISABLED']]) {
  router.post('/directory/:id/' + path, async (req, res, next) => {
    try {
      const h = await directory.setActive(req.params.id, active);
      if (!h) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'That hospital is not in the GoldenHour directory.' });
      audit.record('ADMIN', event, { hospital_id: h.hospital_id, by: req.account.username }, { kind: 'admin' });
      res.json({ success: true, hospital: h });
    } catch (err) { next(err); }
  });
}

router.get('/catalogue', (req, res) => {
  const hits = catalogue.search(req.query.q, { state: req.query.state, limit: req.query.limit,
    emergencyOnly: req.query.emergency === '1' });
  res.json({ success: true, hospitals: hits.map(h => Object.assign({}, h, { in_network: !!directory.get(h.hospital_id) })) });
});

router.get('/catalogue/states', (req, res) => res.json({ success: true, states: catalogue.states() }));

/* Live cases, and what the network map needs: where each open case was sent
   from, where each accepted ambulance is now and where it is going, and the
   hospitals that can receive cases. Patient details stay with the hospitals. */
/* ── v10: mass-casualty incidents, fleet, accountability, surge forecast ── */
const changes = require('../services/changeFeed');
const incidents = require('../services/incidentService');
const network = require('../services/networkService');
const pushSvc = require('../services/pushService');
const answer = (res, r, extra) => r.ok ? res.json(Object.assign({ success: true }, extra || {}, r.incident ? { incident: r.incident } : {}))
  : res.status(r.status || 400).json({ success: false, reason: r.reason, message: r.message });
async function incidentCases(id) {
  return (await getStore().listAll(3000)).filter(r => r.incident && r.incident.incident_id === id);
}
router.get('/incidents', async (req, res, next) => {
  try {
    const list = incidents.list();
    const all = await getStore().listAll(3000);
    res.json({ success: true, kinds: incidents.KINDS, incidents: list.map(i => Object.assign({}, i,
      { patients: all.filter(r => r.incident && r.incident.incident_id === i.incident_id).length })) });
  } catch (e) { next(e); }
});
router.post('/incidents', async (req, res, next) => {
  try {
    const r = await incidents.declare(req.body, req.account, req.app.get('io'));
    if (r.ok) {
      audit.record('ADMIN', 'INCIDENT_DECLARED', { incident_id: r.incident.incident_id, name: r.incident.name, by: req.account.username }, { kind: 'admin' });
      /* Alert the phones of every hospital within reach. */
      network.activeHospitalsNear(r.incident.lat, r.incident.lng, incidents.DESK_REACH_KM).then(list => {
        for (const h of list) pushSvc.notifyHospital(h.hospital_id, { kind: 'incident', priority: 'RED', title: 'Mass-casualty incident: ' + r.incident.name,
          body: r.incident.kind_label + ' · ' + h.distance_km + ' km from you' + (r.incident.expected_patients ? ' · about ' + r.incident.expected_patients + ' patients expected' : '') + '. Open GoldenHour.' }).catch(() => {});
      }).catch(() => {});
    }
    answer(res, r);
  } catch (e) { next(e); }
});
router.put('/incidents/:id', async (req, res, next) => {
  try { answer(res, await incidents.update(req.params.id, req.body, req.app.get('io'))); } catch (e) { next(e); }
});
router.post('/incidents/:id/close', async (req, res, next) => {
  try {
    const r = await incidents.close(req.params.id, req.account, req.app.get('io'));
    if (r.ok) audit.record('ADMIN', 'INCIDENT_CLOSED', { incident_id: req.params.id, by: req.account.username }, { kind: 'admin' });
    answer(res, r);
  } catch (e) { next(e); }
});
/* Waits (up to 25 s) until something changes in any case, bed count or
   incident, so the open board repaints at once instead of on a timer. */
router.get('/incidents/changes', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await changes.wait(req.query.since, req))); } catch (e) { next(e); }
});
router.get('/incidents/:id/board', async (req, res, next) => {
  try {
    const inc = incidents.get(req.params.id);
    if (!inc) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such incident.' });
    const [cases, near] = await Promise.all([incidentCases(inc.incident_id), network.activeHospitalsNear(inc.lat, inc.lng, incidents.DESK_REACH_KM)]);
    res.json(Object.assign({ success: true }, incidents.board(inc, cases, near)));
  } catch (e) { next(e); }
});
/* v10: automatic bed counts — integration keys per hospital. */
router.get('/integrations', (req, res) => {
  const integration = require('../services/integrationService');
  const list = integration.list().map(k => { const h = directory.get(k.hospital_id); return Object.assign(k, { hospital_name: h ? h.name : ('Hospital #' + k.hospital_id) }); });
  res.json({ success: true, integrations: list, endpoints: { fhir: '/api/v1/integrations/fhir', hl7: '/api/v1/integrations/hl7' }, code_system: integration.SYSTEM });
});
router.post('/integrations', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!directory.get(b.hospital_id)) return res.status(400).json({ success: false, reason: 'BAD_HOSPITAL', message: 'Pick a hospital from the directory.' });
    const r = await require('../services/integrationService').issue(b.hospital_id, b.label);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'INTEGRATION_KEY_ISSUED', { hospital_id: Number(b.hospital_id), id: r.integration.id, by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, key: r.key, integration: r.integration });
  } catch (e) { next(e); }
});
router.delete('/integrations/:id', async (req, res, next) => {
  try {
    const r = await require('../services/integrationService').revoke(req.params.id);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'INTEGRATION_KEY_REVOKED', { id: Number(req.params.id), by: req.account.username }, { kind: 'admin' });
    res.json({ success: true });
  } catch (e) { next(e); }
});

/* v10: green corridor — traffic-control contacts by area. */
router.get('/corridor-contacts', (req, res) => res.json({ success: true, contacts: require('../services/corridorService').listContacts() }));
router.post('/corridor-contacts', async (req, res, next) => {
  try {
    const r = await require('../services/corridorService').addContact(req.body);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'CORRIDOR_CONTACT_ADDED', { name: r.contact.name, by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, contact: r.contact });
  } catch (e) { next(e); }
});
router.delete('/corridor-contacts/:id', async (req, res, next) => {
  try {
    const r = await require('../services/corridorService').removeContact(req.params.id);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'CORRIDOR_CONTACT_REMOVED', { id: Number(req.params.id), by: req.account.username }, { kind: 'admin' });
    res.json({ success: true });
  } catch (e) { next(e); }
});
router.get('/fleet', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await require('../services/fleetService').status())); } catch (e) { next(e); }
});
router.get('/accountability', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await require('../services/accountabilityService').report(req.query))); } catch (e) { next(e); }
});
router.get('/cases/:code/timeline', async (req, res, next) => {
  try {
    const t = await require('../services/accountabilityService').timeline(req.params.code);
    if (!t) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such case.' });
    res.json(Object.assign({ success: true }, t));
  } catch (e) { next(e); }
});
router.get('/forecast', async (req, res, next) => {
  try { res.json(Object.assign({ success: true }, await require('../services/forecastService').network())); } catch (e) { next(e); }
});

router.get('/live', async (req, res, next) => {
  try {
    const recent = await getStore().listAll(100);
    const point = (lat, lng) => (lat == null || lng == null ? null : { lat: Number(lat), lng: Number(lng) });
    const cases = recent.map(r => {
      const winner = r.accepted_hospital_id ? r.targets.find(t => t.hospital_id === r.accepted_hospital_id) || null : null;
      const row = {
        case_code: r.case_code, status: r.status, priority: currentPriority(r), chief_complaint: r.chief_complaint,
        created_at: r.created_at, accepted_at: r.accepted_at, arrived_at: r.arrived_at,
        hospitals_notified: r.targets.length,
        accepted_by: winner ? winner.name : null,
        ambulance: r.ambulance ? r.ambulance.registration : (r.ambulance_id || null),
        origin: r.status === 'PENDING' || r.status === 'ACCEPTED' ? point(r.origin && r.origin.lat, r.origin && r.origin.lng) : null,
      };
      if (r.status === 'ACCEPTED' && winner) {
        const live = tracking.snapshot(r.case_code);
        const end = hospitalEnd(r);
        row.destination = end ? { hospital_id: winner.hospital_id, name: winner.name, lat: end.lat, lng: end.lng, source: end.source } : null;
        row.position = live.last_position ? { lat: live.last_position.lat, lng: live.last_position.lng, at: live.last_position.at,
          accuracy_m: live.last_position.accuracy_m, approximate: !!live.last_position.approximate } : null;
        row.remaining_distance_km = live.distance_km == null ? null : Math.round(live.distance_km * 10) / 10;
        row.live_eta_minutes = live.live_eta_minutes;
        row.est_eta_minutes = live.est_eta_minutes;
        row.eta_source = live.eta_source;
      }
      return row;
    });
    const ids = await getAccounts().activeHospitalIds();
    const hospitals = ids.map(id => {
      const h = directory.get(id);
      const end = deskLocation.effective(id);
      if (!h || !end) return null;
      return { hospital_id: id, name: h.name, lat: end.lat, lng: end.lng, source: end.source };
    }).filter(Boolean);
    res.json({ success: true, cases, hospitals });
  } catch (err) { next(err); }
});

/* ── Ambulances: one login per vehicle ─────────────────────────────────────
   Register a vehicle (a one-time sign-in code comes back once), see which
   phone the app is signed in on and the crew on shift, issue a new code
   (signs the old phone out), switch a vehicle off or on, edit details. */
router.get('/ambulances', async (req, res, next) => {
  try {
    const units = await ambulances.list();
    const open = (await getStore().listAll(100)).filter(r => r.ambulance && (r.status === 'PENDING' || r.status === 'ACCEPTED'));
    for (const u of units) {
      const c = open.find(r => r.ambulance.ambulance_id === u.ambulance_id);
      if (!c) { u.current_case = null; continue; }
      const winner = c.accepted_hospital_id ? c.targets.find(t => t.hospital_id === c.accepted_hospital_id) : null;
      const live = c.status === 'ACCEPTED' ? tracking.snapshot(c.case_code) : {};
      u.current_case = { case_code: c.case_code, status: c.status, priority: currentPriority(c), chief_complaint: c.chief_complaint,
        hospital: winner ? winner.name : null, remaining_distance_km: live.distance_km == null ? null : Math.round(live.distance_km * 10) / 10 };
    }
    res.json({ success: true, ambulances: units, vehicle_types: ambulances.VEHICLE_TYPES,
      sign_in_required: ambulances.required() });
  } catch (err) { next(err); }
});
router.post('/ambulances', async (req, res, next) => {
  try {
    const r = await ambulances.create(req.body || {}, req.account);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'AMBULANCE_CREATED', { ambulance_id: r.ambulance.ambulance_id, registration: r.ambulance.registration, by: req.account.username }, { kind: 'admin' });
    res.status(201).json({ success: true, ambulance: r.ambulance, sign_in_code: r.sign_in_code, expires_at: r.expires_at });
  } catch (err) { next(err); }
});
router.put('/ambulances/:id', async (req, res, next) => {
  try {
    const r = await ambulances.edit(req.params.id, req.body || {});
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'AMBULANCE_EDITED', { ambulance_id: r.ambulance.ambulance_id, registration: r.ambulance.registration, by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, ambulance: r.ambulance });
  } catch (err) { next(err); }
});
router.post('/ambulances/:id/code', async (req, res, next) => {
  try {
    const r = await ambulances.reissueCode(req.params.id);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'AMBULANCE_CODE_ISSUED', { ambulance_id: r.ambulance.ambulance_id, registration: r.ambulance.registration, by: req.account.username }, { kind: 'admin' });
    res.json({ success: true, ambulance: r.ambulance, sign_in_code: r.sign_in_code, expires_at: r.expires_at });
  } catch (err) { next(err); }
});
for (const [path, on, evt] of [['disable', false, 'AMBULANCE_DISABLED'], ['enable', true, 'AMBULANCE_ENABLED']]) {
  router.post('/ambulances/:id/' + path, async (req, res, next) => {
    try {
      const r = await ambulances.setEnabled(req.params.id, on);
      if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
      audit.record('ADMIN', evt, { ambulance_id: r.ambulance.ambulance_id, registration: r.ambulance.registration, by: req.account.username }, { kind: 'admin' });
      res.json({ success: true, ambulance: r.ambulance });
    } catch (err) { next(err); }
  });
}

/* ── approved devices for ER desks (services/deviceService.js) ─────────── */
const devices = require('../services/deviceService');
const deviceAudit = (event, d, req, extra) => audit.record('ADMIN', event, Object.assign({ hospital_id: d.hospital_id, name: hospitalName(d.hospital_id),
  device: d.name, device_id: d.device_id, by: req.account.username }, extra), { kind: 'admin' });
const hospitalName = id => { const h = directory.get(id); return h ? h.name : null; };

router.get('/devices', async (req, res, next) => {
  try {
    const place = id => { const h = directory.get(id); return { hospital: h ? h.name : 'Hospital #' + id, district: h ? h.district : null, state: h ? h.state : null }; };
    const rows = new Map(devices.hospitals().map(h => [h.hospital_id, h]));
    /* Every hospital that can sign in is listed, so its switch can be set. */
    for (const a of await auth.listAccounts({})) {
      if (a.role === 'HOSPITAL_STAFF' && a.hospital_id && a.status === 'ACTIVE' && !rows.has(Number(a.hospital_id))) {
        rows.set(Number(a.hospital_id), { hospital_id: Number(a.hospital_id), required: false, changed_at: null, changed_by: null, approved: 0, pending: 0, refused: 0 });
      }
    }
    const list = devices.list().map(d => Object.assign(d, place(d.hospital_id)));
    res.json({ success: true, devices: list, hospitals: Array.from(rows.values()).map(h => Object.assign(h, place(h.hospital_id))).sort((a, b) => a.hospital.localeCompare(b.hospital)),
      waiting: list.filter(d => d.status === 'PENDING' && d.blocked).length });
  } catch (err) { next(err); }
});
for (const [path, status, event] of [['approve', 'APPROVED', 'DEVICE_APPROVED'], ['refuse', 'REFUSED', 'DEVICE_REFUSED'], ['remove', 'REMOVED', 'DEVICE_REMOVED']]) {
  router.post('/devices/:id/' + path, async (req, res, next) => {
    try {
      const r = await devices.decide(req.params.id, status, req.account);
      if (r.ok) deviceAudit(r.decided === 'REMOVED' ? 'DEVICE_REMOVED' : event, r.device, req);
      send(res, r);
    } catch (err) { next(err); }
  });
}
router.put('/devices/switch/:hospital', async (req, res, next) => {
  try {
    const id = Number(req.params.hospital), body = req.body || {}, on = body.required === true;
    if (!directory.get(id)) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such hospital.' });
    if (on && !devices.required(id)) {
      const left = devices.wouldLockOut(id), approved = devices.list({ hospital_id: id, status: 'APPROVED' }).length;
      /* Never a surprise: say which working PCs would stop, first. */
      if (body.approve_waiting === true) { for (const d of left) { await devices.decide(d.device_id, 'APPROVED', req.account); deviceAudit('DEVICE_APPROVED', d, req); } }
      else if (body.confirm !== true && (left.length || !approved)) {
        return res.status(409).json({ success: false, reason: 'WOULD_LOCK_OUT', devices: left, approved,
          message: left.length ? left.length + ' PC' + (left.length === 1 ? '' : 's') + ' used in the last 14 days would stop working until you approve ' + (left.length === 1 ? 'it.' : 'them.')
            : 'No PC of this hospital is approved yet. Its desk will not open anywhere until you approve one.' });
      }
    }
    const r = await devices.setRequired(id, on, req.account);
    audit.record('ADMIN', on ? 'DEVICES_ONLY_ON' : 'DEVICES_ONLY_OFF', { hospital_id: id, name: hospitalName(id), by: req.account.username }, { kind: 'admin' });
    send(res, r);
  } catch (err) { next(err); }
});
router.put('/devices/:id', async (req, res, next) => {
  try {
    const before = devices.get(req.params.id), r = await devices.rename(req.params.id, (req.body || {}).name);
    if (r.ok && before.name !== r.device.name) deviceAudit('DEVICE_RENAMED', r.device, req, { was: before.name });
    send(res, r);
  } catch (err) { next(err); }
});

router.get('/audit', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const events = audit.all().filter(e => e.case_code === 'AUTH' || e.case_code === 'ADMIN').slice(-limit).reverse();
  res.json({ success: true, events });
});

module.exports = router;
