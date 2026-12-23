/* ============================================================================
   GoldenHour — ambulance app entry point.

   Everything with a rule in it lives in ./modules and is unit-tested in plain
   Node. What is left here is wiring: read the DOM, call a module, paint the
   result. When something in this file gets complicated enough to argue about,
   that is the signal it belongs in a module.

   The bundle is UMD on purpose. In the WebView it defines a global; under
   `node tests/test.js` it is a CommonJS module whose pure functions can be
   required directly. One artefact, both jobs.
   ========================================================================== */

import './styles.css';
import { Geolocation } from './modules/geolocation-plugin.js';
import { watchPosition } from './modules/position-watch.js';
import { BackgroundGeolocation, nativeFetch, prepareNotifications, notify } from './modules/native-bridge.js';
import { recordArrival } from './modules/arrival.js';
import { fixFromPosition, sharePosition, describeShare } from './modules/position-share.js';
import {
  readAuth, writeAuth, describeDevice, signIn as ambSignIn, heartbeat as ambHeartbeat, saveCrew as ambSaveCrew,
  signOut as ambSignOut, fetchRoute, isSignedOut, nextStep, formatDistance, metres,
  fetchFallback, sendDivert, mapsUrl, fetchNearbyCapacity, sendCaseMessage, setCrewCheck,
  signHandover, handoverPdfLink, fetchIncidents, requestCorridor, fetchIce, cancelAlert,
} from './modules/ambulance.js';
import {
  fastEdScore, strokeVerdict, cardiacVerdict, traumaVerdict, buildScreen, parseSpokenVitals, atmistRows,
  tickerItem, tickerTone, familySms, smsHref, sameLocalDay,
} from './modules/coord.js';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { connectMonitor } from './modules/ble-vitals.js';
import { createCall } from './modules/rtc-call.js';

import {
  MAX_IMAGES, VITAL_KEYS, DEMO_CASE_TYPES, CATEGORY_LABELS,
  AGE_BANDS, ageBandById, describeAgeBand, ageBandLabel,
  getBandFor, isOutOfRange, toNumberOrNull, toTextOrNull,
  buildPayload, deriveNeeds, categoryOf,
} from './modules/logic.js';

import { resolveEnvironment, isCapacitorRuntime } from './modules/env.js';

import {
  validCoords, describeGeoError, noGeolocationMessage, describeAge,
  readLastFix, writeLastFix, SOURCE_LABELS,
} from './modules/geo.js';

import { createLiveTransport, createDemoTransport, NetworkError } from './modules/transport.js';
import { createOutbox } from './modules/outbox.js';
import { createCaseBook, describeWhen, STATUS_TEXT, STATUS_TONE } from './modules/cases.js';

/* ── The pure-logic API ─────────────────────────────────────────────────────
   Published as `GH` on the global object: `window.GH` inside the WebView, and
   `globalThis.GH` under Node, where the build's footer (vite.config.mjs) hands
   it to `module.exports` so app/tests/test.js can `require('../www/app.js')`.
   This file must not mention the CommonJS `module` itself: the bundler would
   then wrap it as a CommonJS module and `module.exports` would land in the
   wrapper, not in Node's module, leaving the tests requiring an empty object. */
const PUBLIC_API = {
  MAX_IMAGES, VITAL_KEYS, DEMO_CASE_TYPES, CATEGORY_LABELS,
  AGE_BANDS, ageBandById, describeAgeBand, ageBandLabel,
  getBandFor, isOutOfRange, toNumberOrNull, toTextOrNull,
  buildPayload, deriveNeeds, categoryOf,
};
(typeof window !== 'undefined' ? window : globalThis).GH = PUBLIC_API;

/* ── Boot guard ─────────────────────────────────────────────────────────────
   Required so `require('../www/app.js')` in the unit tests can pull the pure
   functions out without a DOM anywhere in sight. */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  /* The tag sits at the end of <body>, so by the time this runs the markup it
     needs already exists — even though readyState is still "loading". Waiting
     for DOMContentLoaded would delay the form for no reason, and would leave
     the app un-booted for any caller that inspects it synchronously. Presence
     of the root element is the honest test. */
  if (document.getElementById('app')) start();
  else document.addEventListener('DOMContentLoaded', start);
}

function start() {
  try { boot(window, document); }
  catch (err) {
    /* A crash here means a blank form for a paramedic. Say so, on screen. */
    try {
      const banner = document.getElementById('loadError');
      const text = document.getElementById('loadErrorText');
      if (text) text.textContent = 'The app failed to start: ' + ((err && err.message) || err);
      if (banner) banner.hidden = false;
    } catch (_) {}
    if (window.console && console.error) console.error('[GoldenHour] boot failed', err);
  }
}

/* ══════════════════════════════════════════════════════════════════════════ */

function boot(win, doc) {
  const $ = id => doc.getElementById(id);
  const $$ = sel => Array.prototype.slice.call(doc.querySelectorAll(sel));
  const on = (el, evt, fn) => { if (el) el.addEventListener(evt, fn); };

  const storage = safeStorage(win);
  /* This ambulance's own login (live mode only): { token, ambulance }. */
  let auth = null;

  /* ── Environment ─────────────────────────────────────────────────────── */

  const env = resolveEnvironment({
    config: win.GH_CONFIG,
    location: win.location,
    capacitor: isCapacitorRuntime(win),
    forceDemo: typeof win.__GH_DEMO === 'boolean' ? win.__GH_DEMO : undefined,
  });

  const pollMs = () => Number(win.__GH_POLL_MS) > 0 ? Number(win.__GH_POLL_MS) : env.pollMs;

  const transport = env.demo
    ? createDemoTransport({
        caseTypes: DEMO_CASE_TYPES,
        postMs: () => Number(win.__GH_DEMO_POST_MS) || 300,
        shouldFail: () => !!win.__GH_DEMO_FAIL,
      })
    : createLiveTransport(env.apiRoot || '', (url, opts) => {
        if (typeof win.fetch !== 'function') return Promise.reject(new NetworkError('No fetch in this runtime'));
        const o = Object.assign({}, opts || {});
        if (auth && auth.token) o.headers = Object.assign({}, o.headers || {}, { Authorization: 'Bearer ' + auth.token });
        return win.fetch(url, o).then(res => {
          if (res.status >= 502 && res.status <= 504) wakeServer();
          if ((res.status === 401 || res.status === 403) && res.clone) {
            res.clone().json().then(b => { if (b && isSignedOut(b)) ambulanceSignedOut(b.message); }).catch(() => {});
          }
          return res;
        }, err => { wakeServer(); throw err; });
      });

  /* On AWS the server sleeps after two idle hours. A gateway error or no
     answer at all asks it to start (at most once a minute); the outbox keeps
     any case until the server is back, a few minutes later, and sends it. */
  let lastWake = 0;
  function wakeServer() {
    if (!env.serverRoot || typeof win.fetch !== 'function' || Date.now() - lastWake < 60000) return;
    lastWake = Date.now();
    win.fetch(env.serverRoot + '/wake', { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
  }

  const outbox = createOutbox(storage, {
    onRejected: entry => toast('A queued case was refused by the server and discarded'),
  });
  const caseBook = createCaseBook(storage);

  /* ── State ───────────────────────────────────────────────────────────── */

  const state = {
    demo: env.demo,
    caseTypes: DEMO_CASE_TYPES.slice(),
    selected: { caseTypeId: null, category: null, gender: 'U', ageBand: 'unknown', bloodGroup: null, consciousness: null, radiusKm: 15 },
    /* "Has a person actually chosen this?" — distinct from the value, which
       always has a safe default so nothing can be blocked by it. */
    touched: { age: false, gender: false },
    fastState: { face: false, arm: false, speech: false },
    needs: { ventilator: false, blood: false, imaging: false, ot: false, cathlab: false },
    needsTouched: false,
    location: { lat: null, lng: null, accuracy: null, source: null, status: 'locating' },
    images: [],
    activeCaseCode: null,
    lastResponse: null,
    lastPayload: null,
    lastClientRequestId: null,
    crewTokens: {},
    lastShare: null,
    /* v9.8 */
    fastEd: { armGrade: 1, speechGrade: 1, eye: 0, neglect: 0 },
    cardiac: { stemi: 'unknown', rosc: false, chestPain: false },
    trauma: { criteria: [] }, autoCrit: {},
    handover: { ago: null, treatment: [] },
    imageTags: [],
    extras: null,
    chatSeen: 0,
    arrivingShown: {},
    deteriorationSeen: null,
    view: null,
  };

  let pollTimer = null;
  let flushTimer = null;
  let socket = null;
  let geoWatch = null;

  /* ── Theme ─────────────────────────────────────────────────────────────
     There is no colour-theme control any more, in the form or in Settings.
     GoldenHour has one visual identity and a crew mid-shift should not be
     choosing palettes. The stylesheet still answers the device's own
     light/dark preference — a night shift gets the dark surfaces without
     anybody configuring anything — which is why tokens.css keeps both sets. */

  /* ── Views ───────────────────────────────────────────────────────────── */

  /* Settings used to map to 'formScroll', which meant the Settings tab
     opened the emergency form and expanded a details card inside it. Device
     configuration has no business living in the alert workflow. */
  const VIEWS = { home: 'homeView', new: 'formScroll', cases: 'casesView', settings: 'settingsView', signin: 'signinView', trip: 'tripView' };
  const VIEW_IDS = ['homeView', 'formScroll', 'casesView', 'settingsView', 'signinView', 'tripView'];

  function showView(name) {
    /* Live: nothing opens until this ambulance has signed in. */
    if (!state.demo && !auth) name = 'signin';
    /* On a trip (a hospital accepted, or the crew is driving to a fallback
       hospital) the map is the only screen until they get there. */
    const onTrip = name !== 'signin' && tripMode();
    if (onTrip) name = 'trip'; else if (name === 'trip') name = 'home';
    state.view = name;
    const tabs = $('tabbar');
    if (tabs) tabs.hidden = name === 'signin' || name === 'trip';
    doc.body.classList.toggle('on-trip', name === 'trip');
    const target = VIEWS[name] || VIEWS.home;
    VIEW_IDS.forEach(id => {
      const el = $(id);
      if (el) el.hidden = (id !== target);
    });
    $$('#tabbar .tab').forEach(t => {
      const isOn = t.dataset.view === name;
      t.classList.toggle('is-on', isOn);
      if (isOn) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    if (name === 'home') renderHome();
    if (name === 'cases') renderCaseList();
    if (name === 'settings') renderSettings();
    if (name === 'new') loadIncidents();
    if (typeof paintTicker === 'function') { try { paintTicker(); } catch (_) {} }
    if (name === 'home' && typeof renderToday === 'function') { try { renderToday(); } catch (_) {} }
    if (name === 'trip') {
      paintTrip();
      setTimeout(() => { if (nav.map) { try { nav.map.invalidateSize(); } catch (_) {} } }, 60);
    }
    /* A view swap should start at the top, not wherever the previous screen
       happened to be scrolled to. */
    const el = $(target);
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 });
    else if (el) el.scrollTop = 0;
  }

  on($('tabbar'), 'click', e => {
    const t = e.target.closest('.tab');
    if (t) showView(t.dataset.view);
  });
  on($('startAlertBtn'), 'click', () => showView('new'));
  $$('.quick-row').forEach(row => on(row, 'click', () => {
    const go = row.dataset.go;
    if (go === 'active') { showView('home'); const box = $('activeCaseBox'); if (box && !box.hidden && box.scrollIntoView) box.scrollIntoView({ block: 'start' }); }
    else showView(go === 'new' ? 'new' : 'cases');
  }));
  on($('continueCaseBtn'), 'click', () => {
    if (state.lastResponse) $('successOverlay').hidden = false;
    else showView('new');
  });

  /* ── Case types ──────────────────────────────────────────────────────── */

  function renderCaseTypes() {
    const sel = $('caseType');
    const quick = $('quickCase');
    if (!sel) return;
    const keep = sel.value;

    sel.textContent = '';
    const placeholder = doc.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a case type…';
    sel.appendChild(placeholder);

    CATEGORY_LABELS.forEach(([key, label]) => {
      const inGroup = state.caseTypes.filter(t => t.category === key);
      if (!inGroup.length) return;
      const group = doc.createElement('optgroup');
      group.label = label;
      inGroup.forEach(t => {
        const opt = doc.createElement('option');
        opt.value = String(t.id);
        opt.textContent = t.label;
        group.appendChild(opt);
      });
      sel.appendChild(group);
    });
    /* Anything the server sends in a category this build does not know about
       still has to be selectable — never silently drop a case type. */
    const known = CATEGORY_LABELS.map(c => c[0]);
    const others = state.caseTypes.filter(t => known.indexOf(t.category) === -1);
    if (others.length) {
      const group = doc.createElement('optgroup');
      group.label = 'Other';
      others.forEach(t => {
        const opt = doc.createElement('option');
        opt.value = String(t.id); opt.textContent = t.label;
        group.appendChild(opt);
      });
      sel.appendChild(group);
    }
    sel.value = keep;

    if (quick) {
      quick.textContent = '';
      state.caseTypes.filter(t => t.quick).forEach(t => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'chip chip-xs';
        b.setAttribute('data-case-id', String(t.id));
        b.textContent = t.short || t.label;
        quick.appendChild(b);
      });
    }
  }

  function selectCaseType(id) {
    const n = toNumberOrNull(id);
    state.selected.caseTypeId = n;
    state.selected.category = categoryOf(state.caseTypes, n);
    const sel = $('caseType');
    if (sel) sel.value = n === null ? '' : String(n);
    $$('#quickCase .chip').forEach(c => c.classList.toggle('is-on', toNumberOrNull(c.dataset.caseId) === n));
    const stroke = $('strokeSection');
    if (stroke) stroke.hidden = state.selected.category !== 'STROKE';
    const cardiac = $('cardiacSection'); if (cardiac) cardiac.hidden = state.selected.category !== 'CARDIAC';
    const trauma = $('traumaSection'); if (trauma) trauma.hidden = state.selected.category !== 'TRAUMA';
    paintScreens();
    refreshNeeds();
    refreshSubmitHint();
  }

  on($('caseType'), 'change', e => selectCaseType(e.target.value));
  on($('quickCase'), 'click', e => {
    const chip = e.target.closest('.chip');
    if (chip) selectCaseType(chip.dataset.caseId);
  });

  async function loadCaseTypes() {
    try {
      const list = await transport.caseTypes();
      if (Array.isArray(list) && list.length) {
        state.caseTypes = list;
        renderCaseTypes();
        selectCaseType(state.selected.caseTypeId);
      }
      setLoadError(null);
    } catch (err) {
      /* The bundled list is already on screen, so this is a notice, not a
         failure — the crew can still send. */
      setLoadError('Using the built-in case list — the server list could not be loaded.');
    }
  }
  function setLoadError(message) {
    const banner = $('loadError');
    const text = $('loadErrorText');
    if (!banner) return;
    if (!message) { banner.hidden = true; return; }
    if (text) text.textContent = message;
    banner.hidden = false;
  }
  on($('retryListsBtn'), 'click', () => { setLoadError(null); loadCaseTypes(); });

  /* ── Simple pickers ──────────────────────────────────────────────────── */

  function bindRadioGroup(containerId, attr, onPick) {
    const container = $(containerId);
    on(container, 'click', e => {
      const b = e.target.closest('[' + attr + ']');
      if (!b || !container.contains(b)) return;
      container.querySelectorAll('[' + attr + ']').forEach(x => {
        const isOn = x === b;
        x.classList.toggle('is-on', isOn);
        if (x.hasAttribute('role')) x.setAttribute('aria-checked', isOn ? 'true' : 'false');
      });
      onPick(b.getAttribute(attr), b);
    });
  }

  bindRadioGroup('genderSeg', 'data-value', v => {
    state.selected.gender = v;
    state.touched.gender = true;
    markAnswered();
  });
  bindRadioGroup('consciousnessGroup', 'data-value', v => {
    state.selected.consciousness = v;
    refreshNeeds();
  });
  ['fastFace', 'fastArm', 'fastSpeech'].forEach(id => {
    bindRadioGroup(id, 'data-yn', v => {
      state.fastState[id.replace('fast', '').toLowerCase()] = (v === 'yes');
      paintScreens();
    });
  });
  /* v9.8 — FAST-ED grades, the heart check, the trauma check, ATMIST */
  bindRadioGroup('armGrade', 'data-grade', v => { state.fastEd.armGrade = Number(v); paintScreens(); });
  bindRadioGroup('speechGrade', 'data-grade', v => { state.fastEd.speechGrade = Number(v); paintScreens(); });
  bindRadioGroup('eyeGrade', 'data-grade', v => { state.fastEd.eye = Number(v); paintScreens(); });
  bindRadioGroup('neglectGrade', 'data-grade', v => { state.fastEd.neglect = Number(v); paintScreens(); });
  bindRadioGroup('stemiSeg', 'data-yn', v => { state.cardiac.stemi = v; paintScreens(); });
  bindRadioGroup('roscSeg', 'data-yn', v => { state.cardiac.rosc = v === 'yes'; paintScreens(); });
  bindRadioGroup('cpainSeg', 'data-yn', v => { state.cardiac.chestPain = v === 'yes'; paintScreens(); });
  on($('traumaChips'), 'click', e => {
    const c = e.target.closest('[data-crit]'); if (!c) return;
    const k = c.dataset.crit, list = state.trauma.criteria, i = list.indexOf(k);
    if (i === -1) list.push(k); else list.splice(i, 1);
    c.classList.toggle('is-on', i === -1);
    paintScreens();
  });
  on($('burnsPct'), 'input', () => paintScreens());
  on($('onsetHours'), 'input', () => paintScreens());
  on($('agoChips'), 'click', e => {
    const c = e.target.closest('[data-ago]'); if (!c) return;
    const v = Number(c.dataset.ago), was = state.handover.ago === v;
    state.handover.ago = was ? null : v;
    $$('#agoChips .chip').forEach(x => x.classList.toggle('is-on', !was && x === c));
  });
  on($('treatChips'), 'click', e => {
    const c = e.target.closest('[data-treat]'); if (!c) return;
    const k = c.dataset.treat, list = state.handover.treatment, i = list.indexOf(k);
    if (i === -1) list.push(k); else list.splice(i, 1);
    c.classList.toggle('is-on', i === -1);
  });
  function screenInput() {
    return { face: state.fastState.face, arm: state.fastState.arm, speech: state.fastState.speech,
      armGrade: state.fastEd.armGrade, speechGrade: state.fastEd.speechGrade, eye: state.fastEd.eye, neglect: state.fastEd.neglect,
      onsetHours: $('onsetHours') ? $('onsetHours').value : '', stemi: state.cardiac.stemi, rosc: state.cardiac.rosc, chestPain: state.cardiac.chestPain,
      criteria: state.trauma.criteria, burns: $('burnsPct') ? $('burnsPct').value : '' };
  }
  function paintVerdict(id, v) {
    const el = $(id); if (!el || !v) return;
    el.textContent = v.text; el.className = 'screen-result tone-' + v.level;
  }
  function paintScreens() {
    const armRow = $('armGradeRow'); if (armRow) armRow.hidden = !state.fastState.arm;
    const spRow = $('speechGradeRow'); if (spRow) spRow.hidden = !state.fastState.speech;
    const x = screenInput();
    paintVerdict('strokeResult', strokeVerdict(fastEdScore(x), x.onsetHours));
    paintVerdict('cardiacResult', cardiacVerdict(x.stemi, x.rosc));
    paintVerdict('traumaResult', traumaVerdict(x.criteria, x.burns));
  }
  /* What travels beside buildPayload(): the screen, the ATMIST handover and
     the photo tags (ECG first, so it is the first thing the ER opens). */
  function extraPayload(payload) {
    const out = {};
    const scr = buildScreen(state.selected.category, screenInput());
    if (scr) out.screen = scr;
    const h = { minutes_ago: state.handover.ago, mechanism: toTextOrNull($('mechanism') && $('mechanism').value),
      injuries: toTextOrNull($('injuries') && $('injuries').value), treatment: state.handover.treatment.slice() };
    if (h.minutes_ago != null || h.mechanism || h.injuries || h.treatment.length) out.handover = h;
    const imgs = (payload.images || []).map((src, i) => ({ src, tag: state.imageTags[i] || 'other' }));
    imgs.sort((a, b) => (a.tag === 'ecg' ? 0 : 1) - (b.tag === 'ecg' ? 0 : 1));
    out.images = imgs.map(x => x.src);
    out.image_tags = imgs.map(x => x.tag);
    if (state.mci && state.mci.id && state.mci.tag) { out.incident_id = state.mci.id; if (state.mci.triage) out.mci_triage = state.mci.triage; }
    return out;
  }

  /* -- v10: mass-casualty incident nearby ------------------------------
     When the control room has declared an incident near this ambulance,
     the form offers to tag the patient to it, with a field-triage colour.
     The tag stays on for the next patient (crews often shuttle several);
     the colour is chosen afresh each time. */
  state.mci = { list: [], id: null, tag: true, triage: null, at: 0 };
  async function loadIncidents(force) {
    if (state.demo || !auth || !auth.token) { paintIncident(); return; }
    if (!force && Date.now() - state.mci.at < 60000) { paintIncident(); return; }
    state.mci.at = Date.now();
    try {
      const b = await fetchIncidents(fetcher, env.apiRoot, auth.token, hereNow());
      state.mci.list = b.incidents || [];
      if (!state.mci.list.some(i => i.incident_id === state.mci.id)) { state.mci.id = state.mci.list.length ? state.mci.list[0].incident_id : null; state.mci.tag = true; }
    } catch (_) {}
    paintIncident();
  }
  function paintIncident() {
    const card = $('mciCard'); if (!card) return;
    const inc = state.mci.list.find(i => i.incident_id === state.mci.id);
    card.hidden = !inc;
    if (!inc) return;
    const t = $('mciText');
    if (t) t.textContent = inc.name + ' · ' + inc.kind_label + (inc.distance_km != null ? ' · ' + inc.distance_km + ' km away' : '') + '. Tag each patient from it so the control room can spread them across hospitals.';
    const tag = $('mciTag'); if (tag) tag.checked = !!state.mci.tag;
    const seg = $('mciTriage'); if (seg) seg.hidden = !state.mci.tag;
    const lab = $('mciTriageLabel'); if (lab) lab.hidden = !state.mci.tag;
    $$('#mciTriage [data-triage]').forEach(b => { const onNow = b.dataset.triage === state.mci.triage; b.classList.toggle('is-on', onNow); b.setAttribute('aria-checked', onNow ? 'true' : 'false'); });
    card.classList.toggle('is-tagged', !!state.mci.tag);
  }
  on($('mciTag'), 'change', e => { state.mci.tag = !!e.target.checked; paintIncident(); });
  on($('mciTriage'), 'click', e => {
    const b = e.target.closest('[data-triage]'); if (!b) return;
    state.mci.triage = state.mci.triage === b.dataset.triage ? null : b.dataset.triage;
    paintIncident();
  });
  bindRadioGroup('editGender', 'data-value', () => {});
  bindRadioGroup('editConsciousness', 'data-value', () => {});

  /* Blood group is a toggle, not a radio: "I checked and it is O+" and
     "I do not know" are different statements and both must be sayable. */
  on($('bloodChips'), 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const wasOn = chip.classList.contains('is-on');
    $$('#bloodChips .chip').forEach(c => c.classList.remove('is-on'));
    if (wasOn) { state.selected.bloodGroup = null; }
    else { chip.classList.add('is-on'); state.selected.bloodGroup = chip.dataset.blood; }
  });
  on($('editBloodRow'), 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const wasOn = chip.classList.contains('is-on');
    $$('#editBloodRow .chip').forEach(c => c.classList.remove('is-on'));
    if (!wasOn) chip.classList.add('is-on');
  });

  function bindFillChips(containerId, dataKey, targetId, after) {
    on($(containerId), 'click', e => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      $$('#' + containerId + ' .chip').forEach(c => c.classList.toggle('is-on', c === chip));
      const target = $(targetId);
      if (target) target.value = chip.dataset[dataKey];
      if (after) after(chip.dataset[dataKey]);
    });
  }
  bindFillChips('etaChips', 'eta', 'eta');
  bindFillChips('onsetChips', 'onset', 'onsetHours');
  bindFillChips('radiusChips', 'radius', 'radiusKm', v => setRadius(v));

  function setRadius(value) {
    const n = toNumberOrNull(value);
    if (n === null) return;
    state.selected.radiusKm = n;
    const out = $('radiusOut');
    if (out) out.textContent = n + ' km';
    $$('#radiusChips .chip').forEach(c => c.classList.toggle('is-on', toNumberOrNull(c.dataset.radius) === n));
  }
  on($('radiusKm'), 'input', e => setRadius(e.target.value));

  on($('notes'), 'input', e => {
    const count = $('notesCount');
    if (count) count.textContent = String(e.target.value.length) + ' / 160';
  });
  on($('ambulanceId'), 'change', e => {
    try { storage.setItem('goldenhour.ambulanceId', e.target.value); } catch (_) {}
  });
  try {
    const savedUnit = storage.getItem('goldenhour.ambulanceId');
    if (savedUnit && $('ambulanceId')) $('ambulanceId').value = savedUnit;
  } catch (_) {}

  /* ── Age group ─────────────────────────────────────────────────────────
     Five taps instead of a number pad. A crew at a roadside knows which of
     these a patient is at a glance and often cannot know more than that; the
     representative number behind each band is what travels on the wire, so
     nothing downstream changes. */

  function renderAgeBands(containerId) {
    const wrap = $(containerId);
    if (!wrap) return;
    wrap.textContent = '';
    AGE_BANDS.forEach(band => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'band';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.setAttribute('data-age-band', band.id);
      /* Kept so the existing quick-chip contract still reads naturally, and so
         a test or a script can address a band by the value it will set. */
      if (band.value !== null) b.setAttribute('data-age', String(band.value));
      const label = doc.createElement('b');
      label.textContent = band.label;
      const hint = doc.createElement('small');
      hint.textContent = band.hint;
      b.appendChild(label);
      b.appendChild(hint);
      wrap.appendChild(b);
    });
  }

  function paintAgeBands(containerId, bandId) {
    $$('#' + containerId + ' .band').forEach(b => {
      const isOn = b.dataset.ageBand === bandId;
      b.classList.toggle('is-on', isOn);
      b.setAttribute('aria-checked', isOn ? 'true' : 'false');
      b.tabIndex = isOn ? 0 : -1;
    });
  }

  function setAgeBand(bandId, opts) {
    const band = ageBandById(bandId);
    if (!band) return;
    state.selected.ageBand = band.id;
    if (!opts || opts.touched !== false) state.touched.age = true;
    const field = $('age');
    if (field) field.value = band.value === null ? '' : String(band.value);
    paintAgeBands('ageChips', band.id);
    syncTraumaSigns();
    markAnswered();
    refreshNeeds();
  }

  on($('ageChips'), 'click', e => {
    const b = e.target.closest('.band');
    if (b) setAgeBand(b.dataset.ageBand);
  });

  ['ageChips', 'editAgeChips'].forEach(id => {
    on($(id), 'keydown', e => {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      const buttons = Array.from($(id).querySelectorAll('.band'));
      const index = buttons.indexOf(e.target.closest('.band'));
      if (index < 0) return;
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
        : (index + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].click();
      buttons[next].focus();
    });
  });

  /* ── Required-but-never-blocking ───────────────────────────────────────
     Age and sex are marked Required and default to Unknown, so the form
     always carries a valid answer and the crew is nudged to improve it. They
     are deliberately NOT a hard gate: a broadcast must never be held up by a
     demographic field while somebody is doing compressions. The cue is
     visual, on the two groups, and it clears the moment either is answered. */
  function markAnswered() {
    const age = $('ageChips');
    const sex = $('genderSeg');
    if (age) age.classList.toggle('needs-answer', !state.touched.age);
    if (sex) sex.classList.toggle('needs-answer', !state.touched.gender);
  }

  /* ── Vitals ──────────────────────────────────────────────────────────── */

  const VITAL_FIELDS = [
    ['systolicBp', 'sysChip'], ['diastolicBp', 'diaChip'], ['heartRate', 'hrChip'],
    ['respRate', 'rrChip'], ['spo2', 'spo2Chip'], ['glucose', 'glcChip'],
  ];
  const BAND_WORD = { good: 'Normal', caution: 'Caution', critical: 'Critical' };

  /* The two halves of the blood-pressure pair carry their own name, because
     an unlabelled chip under a two-input row does not say which input it is
     about. They also stay hidden while that half is normal — the summary chip
     beside the label already says so. */
  const VITAL_PREFIX = { systolicBp: 'Systolic ', diastolicBp: 'Diastolic ' };
  const QUIET_WHEN_GOOD = ['systolicBp', 'diastolicBp'];

  function paintVital(inputId, chipId) {
    const input = $(inputId);
    const chip = $(chipId);
    if (!input || !chip) return;
    const raw = input.value;
    const prefix = VITAL_PREFIX[inputId] || '';
    input.classList.remove('in-good', 'in-caution', 'in-critical', 'in-range');

    if (toNumberOrNull(raw) === null) { chip.hidden = true; chip.textContent = ''; chip.className = 'chip-state'; return; }
    if (isOutOfRange(inputId, raw)) {
      chip.hidden = false;
      chip.className = 'chip-state state-range';
      chip.textContent = prefix ? prefix + 'out of range' : 'Check value';
      input.classList.add('in-range');
      return;
    }
    const band = getBandFor(inputId, raw);
    if (!band) { chip.hidden = true; chip.textContent = ''; chip.className = 'chip-state'; return; }
    input.classList.add('in-' + band);
    if (band === 'good' && QUIET_WHEN_GOOD.indexOf(inputId) !== -1) {
      chip.hidden = true; chip.textContent = ''; chip.className = 'chip-state'; return;
    }
    chip.hidden = false;
    chip.className = 'chip-state state-' + band;
    /* The word is the signal; the colour only reinforces it. Roughly one in
       twelve men has a red-green deficiency, and this is the ER's traffic
       light. */
    chip.textContent = prefix ? prefix + BAND_WORD[band].toLowerCase() : BAND_WORD[band];
  }

  /* Vitals that are a major-trauma sign tick it by themselves. The crew can
     still untick it: it is only touched again when the vital sign changes sides. */
  function syncTraumaSigns() {
    const num = id => ($(id) && !isOutOfRange(id, $(id).value) ? toNumberOrNull($(id).value) : null);
    const sbp = num('systolicBp'), rr = num('respRate'), age = num('age');
    /* Under 90 is ordinary for a small child, so it is left to the crew there. */
    const now = { sbp_under_90: sbp !== null && sbp < 90 && !(age !== null && age < 10), rr_abnormal: rr !== null && (rr < 10 || rr > 29) };
    let changed = false;
    Object.keys(now).forEach(k => {
      if (now[k] === !!state.autoCrit[k]) return;
      state.autoCrit[k] = now[k];
      const list = state.trauma.criteria, i = list.indexOf(k);
      if (now[k] && i === -1) { list.push(k); changed = true; }
      if (!now[k] && i !== -1) { list.splice(i, 1); changed = true; }
      const chip = $('traumaChips') && $('traumaChips').querySelector('[data-crit="' + k + '"]');
      if (chip) chip.classList.toggle('is-on', list.indexOf(k) !== -1);
    });
    if (changed) paintScreens();
  }

  function readVitals() {
    const out = {};
    VITAL_FIELDS.forEach(([inputId]) => {
      const el = $(inputId);
      out[inputId] = el ? el.value : '';
    });
    return out;
  }

  VITAL_FIELDS.forEach(([inputId, chipId]) => {
    on($(inputId), 'input', () => { paintVital(inputId, chipId); paintBpSummary(); syncTraumaSigns(); refreshNeeds(); });
  });

  function repaintAllVitals() { VITAL_FIELDS.forEach(([i, c]) => paintVital(i, c)); paintBpSummary(); syncTraumaSigns(); }

  /* The two readings stay separate everywhere that matters; this is the one
     chip that speaks for the pair, because a clinician reads 82/50 as a
     single fact. The per-field chips still exist and still say which half is
     out of range. */
  function paintBpSummary() {
    const chip = $('bpChip');
    if (!chip) return;
    const sys = $('systolicBp') ? $('systolicBp').value : '';
    const dia = $('diastolicBp') ? $('diastolicBp').value : '';
    if (toNumberOrNull(sys) === null && toNumberOrNull(dia) === null) {
      chip.hidden = true; chip.textContent = ''; chip.className = 'chip-state'; return;
    }
    if (isOutOfRange('systolicBp', sys) || isOutOfRange('diastolicBp', dia)) {
      chip.hidden = false; chip.className = 'chip-state state-range'; chip.textContent = 'Check value'; return;
    }
    const bands = [getBandFor('systolicBp', sys), getBandFor('diastolicBp', dia)].filter(Boolean);
    if (!bands.length) { chip.hidden = true; chip.textContent = ''; chip.className = 'chip-state'; return; }
    /* The worse of the two: a normal diastolic does not make a systolic of 82
       reassuring. */
    const worst = bands.indexOf('critical') !== -1 ? 'critical'
      : bands.indexOf('caution') !== -1 ? 'caution' : 'good';
    chip.hidden = false;
    chip.className = 'chip-state state-' + worst;
    chip.textContent = BAND_WORD[worst];
  }

  /* ── Resource needs ──────────────────────────────────────────────────── */

  const NEED_BUTTONS = { ventilator: 'needVent', blood: 'needBlood', imaging: 'needImaging', ot: 'needOt', cathlab: 'needCath' };

  function refreshNeeds() {
    if (state.needsTouched) return paintNeeds();
    const v = readVitals();
    state.needs = deriveNeeds({
      category: state.selected.category,
      consciousness: state.selected.consciousness,
      vitals: { spo2: v.spo2, systolic_bp: v.systolicBp },
    });
    paintNeeds();
  }
  function paintNeeds() {
    Object.keys(NEED_BUTTONS).forEach(key => {
      const b = $(NEED_BUTTONS[key]);
      if (!b) return;
      b.classList.toggle('is-on', !!state.needs[key]);
      b.setAttribute('aria-pressed', state.needs[key] ? 'true' : 'false');
    });
  }
  on($('needsChips'), 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const key = chip.dataset.need;
    if (!(key in state.needs)) return;
    state.needs[key] = !state.needs[key];
    state.needsTouched = true;
    paintNeeds();
  });

  /* ── Location ────────────────────────────────────────────────────────── */

  function setLocation(fix) {
    state.location = {
      lat: fix.lat, lng: fix.lng,
      accuracy: fix.accuracy === undefined ? null : fix.accuracy,
      source: fix.source,
      status: 'ready',
    };
    const box = $('locBox');
    const measured = fix.source === 'gps';
    if (box) box.className = 'locbox ' + (measured || fix.source === 'demo' ? 'loc-ready' : 'loc-manual');
    const status = $('locationStatus');
    const meta = $('locationMeta');
    if (status) {
      status.textContent = fix.source === 'gps' ? 'GPS fix ready'
        : fix.source === 'demo' ? 'Demo position locked'
        : fix.source === 'last-known' ? 'Using the last fix from this shift'
        : 'Using coordinates set by hand';
    }
    if (meta) {
      meta.textContent = measured && fix.accuracy != null
        ? '±' + Math.round(fix.accuracy) + ' m · ' + fix.lat.toFixed(4) + ', ' + fix.lng.toFixed(4)
        : fix.lat.toFixed(4) + ', ' + fix.lng.toFixed(4) + ' · ' + (SOURCE_LABELS[fix.source] || fix.source);
    }
    const fallback = $('locFallback');
    if (fallback) fallback.hidden = true;
    const retry = $('locRetryBtn');
    if (retry) retry.hidden = true;
    refreshSubmitHint();
  }

  function setLocationFailed(message) {
    state.location = { lat: null, lng: null, accuracy: null, source: null, status: 'unavailable' };
    const box = $('locBox');
    if (box) box.className = 'locbox loc-error';
    const status = $('locationStatus');
    if (status) status.textContent = message;
    const meta = $('locationMeta');
    if (meta) meta.textContent = 'No position yet';
    const retry = $('locRetryBtn');
    if (retry) retry.hidden = false;
    renderFallbackChips();
    const fallback = $('locFallback');
    if (fallback) fallback.hidden = false;
    refreshSubmitHint();
  }

  function renderFallbackChips() {
    const wrap = $('locFallbackChips');
    if (!wrap) return;
    wrap.textContent = '';

    /* Order matters: the most recent real measurement is the best guess the
       app has, so it is offered first. */
    const last = readLastFix(storage, Date.now());
    if (last) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'chip chip-xs';
      b.textContent = 'Last fix · ' + describeAge(last.age);
      b.addEventListener('click', () => setLocation({ lat: last.lat, lng: last.lng, accuracy: null, source: 'last-known' }));
      wrap.appendChild(b);
    }

    const preset = env.fallbackOrigin;
    if (preset && toNumberOrNull(preset.lat) !== null) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'chip chip-xs';
      b.textContent = preset.label || 'Use city centre';
      b.addEventListener('click', () => setLocation({
        lat: Number(preset.lat), lng: Number(preset.lng), accuracy: null, source: 'manual',
      }));
      wrap.appendChild(b);
    }
  }

  function useTypedCoordinates() {
    const coords = validCoords($('manualLat') && $('manualLat').value, $('manualLng') && $('manualLng').value);
    if (!coords) {
      toast('Those coordinates are not valid — check the latitude and longitude');
      return false;
    }
    setLocation({ lat: coords.lat, lng: coords.lng, accuracy: null, source: 'manual' });
    return true;
  }
  on($('useManualBtn'), 'click', useTypedCoordinates);

  function locate() {
    if (state.demo) {
      /* Demo mode never asks for a permission it cannot use, and never
         pretends the position is measured. */
      setLocation({ lat: 12.9716, lng: 77.5946, accuracy: null, source: 'demo' });
      return;
    }
    const geo = isCapacitorRuntime(win) ? {
      getCurrentPosition: (success, failure, options) => {
        Geolocation.requestPermissions({ permissions: ['location'] }).then(permission => {
          if (permission.location !== 'granted') throw new Error('Precise location permission is required');
          return Geolocation.getCurrentPosition(options);
        }).then(success, failure);
      }
    } : win.navigator && win.navigator.geolocation;
    if (!geo || typeof geo.getCurrentPosition !== 'function') {
      setLocationFailed(noGeolocationMessage());
      return;
    }
    state.location.status = 'locating';
    const status = $('locationStatus');
    if (status) status.textContent = 'Locating device…';
    try {
      geo.getCurrentPosition(
        pos => {
          const c = pos && pos.coords;
          const coords = validCoords(c && c.latitude, c && c.longitude);
          if (!coords) { setLocationFailed('The device returned an impossible position. Pick a starting point below.'); return; }
          const accuracy = toNumberOrNull(c.accuracy);
          setLocation({ lat: coords.lat, lng: coords.lng, accuracy: accuracy, source: 'gps' });
          writeLastFix(storage, { lat: coords.lat, lng: coords.lng, accuracy: accuracy });
        },
        err => setLocationFailed(describeGeoError(err)),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
      );
    } catch (err) {
      setLocationFailed(noGeolocationMessage());
    }
  }
  on($('locRetryBtn'), 'click', locate);

  function hasUsableLocation() {
    return state.location.status === 'ready' && state.location.lat !== null && state.location.lng !== null;
  }

  /* ── Readiness ───────────────────────────────────────────────────────── */

  function blockingReason() {
    if (state.selected.caseTypeId === null) return 'Pick a case type to broadcast';
    if (!hasUsableLocation()) return 'A position is needed before this can be sent';
    return null;
  }

  function refreshSubmitHint() {
    const hint = $('submitHint');
    const btn = $('submitBtn');
    if (!hint) return;
    const blocked = blockingReason();
    if (blocked) {
      hint.className = 'submit-hint is-bad';
      hint.textContent = blocked;
    } else {
      hint.className = 'submit-hint is-ok';
      const src = state.location.source;
      const detail = src === 'gps'
        ? 'GPS' + (state.location.accuracy != null ? ' ±' + Math.round(state.location.accuracy) + ' m' : '')
        : src === 'demo' ? 'demo position'
        : src === 'last-known' ? 'recalled fix, set by hand' : 'position set by hand';
      hint.textContent = 'Ready to broadcast · ' + detail;
    }
    if (btn) btn.disabled = false;
  }

  /* ── Photos ──────────────────────────────────────────────────────────── */

  function renderPhotos() {
    const grid = $('photoGrid');
    const count = $('photoCount');
    const add = $('addPhotoBtn');
    if (!grid) return;
    grid.querySelectorAll('.photo-tile').forEach(el => el.remove());
    state.images.forEach((src, index) => {
      const tile = doc.createElement('div');
      tile.className = 'photo-tile';
      const img = doc.createElement('img');
      img.alt = 'Attached photo ' + (index + 1);
      img.src = src;
      const remove = doc.createElement('button');
      remove.type = 'button';
      remove.className = 'photo-remove';
      remove.setAttribute('aria-label', 'Remove photo ' + (index + 1));
      remove.textContent = '×';
      remove.addEventListener('click', () => { state.images.splice(index, 1); state.imageTags.splice(index, 1); renderPhotos(); });
      /* What the photo is. ECG goes first and is flagged on the ER desk. */
      const tag = doc.createElement('select');
      tag.className = 'photo-tag' + (state.imageTags[index] === 'ecg' ? ' is-ecg' : '');
      tag.setAttribute('aria-label', 'What photo ' + (index + 1) + ' shows');
      [['other', 'Photo'], ['ecg', 'ECG'], ['scene', 'Scene'], ['wound', 'Wound'], ['medicine', 'Medicine']].forEach(([v, l]) => {
        const o = doc.createElement('option'); o.value = v; o.textContent = l; tag.appendChild(o);
      });
      tag.value = state.imageTags[index] || 'other';
      tag.addEventListener('change', () => { state.imageTags[index] = tag.value; tag.classList.toggle('is-ecg', tag.value === 'ecg'); });
      tile.appendChild(img);
      tile.appendChild(remove);
      tile.appendChild(tag);
      grid.insertBefore(tile, add || null);
    });
    if (count) count.textContent = state.images.length + ' / ' + MAX_IMAGES;
    if (add) add.hidden = state.images.length >= MAX_IMAGES;
  }

  async function addImage(dataUrl) {
    if (!dataUrl || state.images.length >= MAX_IMAGES) return false;
    state.images.push(dataUrl);
    renderPhotos();
    return true;
  }

  /* Android hands back the camera only when the input carries `capture`, and
     the gallery only when it does not — so the choice has to be made before
     the picker opens, not inside it. Hence two inputs and one small sheet. */
  on($('addPhotoBtn'), 'click', () => {
    if (state.images.length >= MAX_IMAGES) { toast('Four photos is the limit'); return; }
    openOverlay('photoSheet');
  });
  on($('photoCameraBtn'), 'click', () => { closeOverlay('photoSheet'); const i = $('cameraInput'); if (i) i.click(); });
  on($('photoGalleryBtn'), 'click', () => { closeOverlay('photoSheet'); const i = $('photoInput'); if (i) i.click(); });

  async function ingestFiles(e) {
    const files = Array.prototype.slice.call(e.target.files || []);
    let skipped = 0;
    for (const file of files) {
      if (state.images.length >= MAX_IMAGES) { skipped++; continue; }
      try { await addImage(await compressImage(file, 1280)); }
      catch (_) { toast('That photo could not be read'); }
    }
    if (skipped) toast(skipped + ' photo' + (skipped === 1 ? '' : 's') + ' skipped — four is the limit');
    /* Cleared so choosing the same file twice in a row still fires `change`. */
    e.target.value = '';
  }
  on($('photoInput'), 'change', ingestFiles);
  on($('cameraInput'), 'change', ingestFiles);

  function compressImage(file, maxSide) {
    return new Promise((resolve, reject) => {
      const reader = new win.FileReader();
      reader.onerror = () => reject(new Error('read failed'));
      reader.onload = () => {
        const raw = reader.result;
        let canvas;
        try { canvas = doc.createElement('canvas'); } catch (_) { return resolve(raw); }
        if (!canvas.getContext) return resolve(raw);
        const img = new win.Image();
        img.onerror = () => resolve(raw);
        img.onload = () => {
          try {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.72));
          } catch (_) { resolve(raw); }
        };
        img.src = raw;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ── Submit ──────────────────────────────────────────────────────────── */

  function collectForm() {
    const v = readVitals();
    return {
      caseTypeId: state.selected.caseTypeId,
      category: state.selected.category,
      age: $('age') ? $('age').value : '',
      gender: state.selected.gender,
      bloodGroup: state.selected.bloodGroup,
      systolicBp: v.systolicBp, diastolicBp: v.diastolicBp, heartRate: v.heartRate,
      respRate: v.respRate, spo2: v.spo2, glucose: v.glucose,
      consciousness: state.selected.consciousness,
      lat: state.location.lat, lng: state.location.lng,
      accuracy: state.location.accuracy, originSource: state.location.source,
      radiusKm: state.selected.radiusKm,
      images: state.images,
      eta: $('eta') ? $('eta').value : '',
      notes: $('notes') ? $('notes').value : '',
      ambulanceId: auth && auth.ambulance ? auth.ambulance.registration : ($('ambulanceId') ? $('ambulanceId').value : ''),
      face: state.fastState.face, arm: state.fastState.arm, speech: state.fastState.speech,
      onsetHours: $('onsetHours') ? $('onsetHours').value : '',
    };
  }

  async function submitLoop() {
    const blocked = blockingReason();
    if (blocked) {
      toast(state.selected.caseTypeId === null ? 'Pick a case type first' : blocked);
      refreshSubmitHint();
      return null;
    }

    const payload = buildPayload(collectForm());
    Object.assign(payload, extraPayload(payload));
    state.familyPhone = toTextOrNull($('familyPhone') && $('familyPhone').value);
    /* Recorded before the attempt, so a failed send is still inspectable. */
    win.__GH_LAST_PAYLOAD = payload;
    state.lastPayload = payload;

    const btn = $('submitBtn');
    if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
    const crid = state.lastClientRequestId || ('cr-' + Date.now() + '-' + Math.floor(Math.random() * 1e6).toString(36));
    state.lastClientRequestId = crid;

    try {
      const res = await transport.broadcast(payload, crid);
      beginCase(res.id);
      state.caseFamilyPhone = state.familyPhone;
      state.lastResponse = res;
      state.activeCaseCode = res.id;
      state.lastClientRequestId = null;
      setNetPill(state.demo ? 'demo' : 'live');
      recordCase(res, payload, 'PENDING');
      openSuccess(res, payload);
      startPolling(res.id);
      followCase(res.id);
      /* The case is sent: the form is for the next patient now. The sent
         case lives on Home (and in state.lastPayload for "Edit patient"). */
      resetForNewCase();
      return res;
    } catch (err) {
      /* The outbox exists to survive a real signal gap. In demo mode there is
         no server to flush to, so queueing would promise a delivery that can
         never happen — say it failed instead. */
      if (err && err.network && !state.demo) queueForLater(payload, err);
      else showError((err && err.message) || 'The server refused this case.');
      return null;
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
    }
  }

  function queueForLater(payload, err) {
    const queued = outbox.enqueue(payload);
    if (!queued) {
      showError('No signal, and this case could not be queued on the device. Please retry.');
      return;
    }
    setNetPill('offline');
    renderOutbox();
    const info = $('outboxInfo');
    if (info) info.textContent = 'No signal. This case is queued and sends itself the moment you have a connection.';
    $('successOverlay').hidden = true;
    openOverlay('outboxOverlay');
    recordCase({ id: queued.id }, payload, 'QUEUED');
    resetForNewCase();
  }

  on($('submitBtn'), 'click', () => { submitLoop(); });

  /* ── Overlays ──────────────────────────────────────────────────────────
     Every sheet opens and closes through here so that four things are true
     of all of them without being written four times: the X works, Escape
     works, focus moves into the sheet and comes back to whatever opened it,
     and nothing typed is discarded on the way out. */

  const overlayReturn = {};

  function openOverlay(id) {
    const el = $(id);
    if (!el) return;
    overlayReturn[id] = doc.activeElement;
    el.hidden = false;
    const focusable = el.querySelector('button, [href], input, select, textarea');
    if (focusable && typeof focusable.focus === 'function') {
      try { focusable.focus({ preventScroll: true }); } catch (_) { focusable.focus(); }
    }
  }

  function closeOverlay(id) {
    const el = $(id);
    if (!el || el.hidden) return;
    el.hidden = true;
    if ((id === 'successOverlay' || id === 'outboxOverlay') && state.view === 'new') showView('home');
    const back = overlayReturn[id];
    overlayReturn[id] = null;
    if (back && doc.contains(back) && typeof back.focus === 'function') {
      try { back.focus({ preventScroll: true }); } catch (_) { back.focus(); }
    }
  }

  function topOverlay() {
    return $$('.overlay').filter(el => !el.hidden).pop() || null;
  }

  /* One listener for every X in the application. */
  on(doc, 'click', e => {
    const x = e.target.closest && e.target.closest('[data-close]');
    if (x) closeOverlay(x.getAttribute('data-close'));
  });

  on(doc, 'keydown', e => {
    if (e.key !== 'Escape') return;
    const open = topOverlay();
    if (open && open.id) { closeOverlay(open.id); e.preventDefault(); }
  });

  /* ── Overlay content ─────────────────────────────────────────────────── */

  function openSuccess(res, payload) {
    const overlay = $('successOverlay');
    const info = $('broadcastInfo');
    if (info) {
      const count = Number(res.hospitals_notified) || 0;
      info.textContent = 'Sent to ' + count + ' nearby hospital' + (count === 1 ? '' : 's') +
        ' within ' + payload.broadcast_radius_km + ' km.';
    }
    updateStatusChip({ status: 'PENDING' });
    paintCallAhead(res.call_ahead, Number(res.hospitals_notified) || 0);
    const accepted = $('acceptedBox');
    if (accepted) accepted.hidden = true;
    ['callBtn', 'navBtn'].forEach(id => { const el = $(id); if (el) el.hidden = true; });
    $('errorOverlay').hidden = true;
    if (overlay) openOverlay('successOverlay');
  }

  function showError(message) {
    const el = $('errorMessage');
    if (el) el.textContent = message || 'The case could not be sent.';
    $('successOverlay').hidden = true;
    openOverlay('errorOverlay');
  }

  on($('backBtn'), 'click', () => closeOverlay('errorOverlay'));
  on($('retryBtn'), 'click', () => { closeOverlay('errorOverlay'); submitLoop(); });
  on($('newRequestBtn'), 'click', () => { closeOverlay('successOverlay'); resetForNewCase(); showView('new'); });
  on($('retryConnBtn'), 'click', () => { $('demoBanner').hidden = true; loadCaseTypes(); });
  on($('outboxPill'), 'click', () => openOverlay('outboxOverlay'));
  on($('tryFlushBtn'), 'click', () => flushOutbox());
  on($('discardQueuedBtn'), 'click', () => {
    caseBook.all().filter(c => c.status === 'QUEUED').forEach(c => caseBook.remove(c.case_code));
    outbox.clear(); renderOutbox(); closeOverlay('outboxOverlay'); renderHome();
  });

  /* ── Cancel an alert that is still waiting ───────────────────────────── */
  function paintCancel(status) {
    const waiting = status === 'PENDING' && !!state.activeCaseCode;
    if ($('cancelAlertBtn')) $('cancelAlertBtn').hidden = !waiting || !$('cancelAsk').hidden;
    if (!waiting && $('cancelAsk')) $('cancelAsk').hidden = true;
  }
  function askCancel(open) {
    $('cancelAsk').hidden = !open; $('cancelAlertBtn').hidden = open; $('cancelAskState').hidden = true;
    $(open ? 'cancelNoBtn' : 'cancelAlertBtn').focus();
    if (open) $('cancelAsk').scrollIntoView({ block: 'nearest' });
  }
  on($('cancelAlertBtn'), 'click', () => askCancel(true));
  on($('cancelNoBtn'), 'click', () => askCancel(false));
  on($('cancelYesBtn'), 'click', async () => {
    const code = state.activeCaseCode, btn = $('cancelYesBtn'), say = $('cancelAskState');
    if (!code) return;
    btn.disabled = true; say.hidden = true;
    try {
      const body = await cancelAlert(fetcher, env.apiRoot, code, crewTokenFor(code));
      if (code === state.activeCaseCode) { applyStatus(body); renderHome(); }
      toast('Alert cancelled');
    } catch (e) {
      /* Too late: a hospital accepted first. Show that instead. */
      const now = e && e.body && e.body.case;
      if (e && e.status === 409 && now) {
        if (code === state.activeCaseCode) applyStatus(now);
        toast(now.status === 'ACCEPTED' ? 'Not cancelled: a hospital has already accepted this patient' : 'This alert has already ended');
      } else {
        say.textContent = e && e.network ? 'No signal. The alert is NOT cancelled. Try again.' : 'The alert is NOT cancelled. Try again.';
        say.hidden = false;
      }
    } finally { btn.disabled = false; }
  });

  function updateStatusChip(body) {
    paintCancel(body && body.status);
    const chip = $('statusChip');
    const text = $('statusChipText');
    const accepted = $('acceptedBox');
    if (!chip || !text) return;
    const status = body && body.status;

    if (status === 'ACCEPTED' || status === 'ARRIVED') {
      paintCallAhead(null, 1);
      paintTransfer(null);
      chip.className = 'status-chip status-accepted';
      const name = (body.accepted_hospital && body.accepted_hospital.name) || body.accepted_by || 'a hospital';
      text.textContent = status === 'ARRIVED' ? 'Arrived at ' + name : 'Accepted by ' + name;
      if (body.accepted_hospital) paintAcceptedHospital(body.accepted_hospital, body.priority);
      return;
    }
    if (status === 'EXPIRED' || status === 'REJECTED' || status === 'CANCELLED') {
      chip.className = 'status-chip status-failed';
      text.textContent = status === 'CANCELLED' ? 'Cancelled'
        : (Number(body.hospitals_notified) === 0 ? 'No GoldenHour hospital in range' : 'No hospital accepted');
      if (accepted) accepted.hidden = true;
      if (status !== 'CANCELLED') paintCallAhead(body.call_ahead, Number(body.hospitals_notified) || 0);
      return;
    }
    chip.className = 'status-chip status-pending';
    text.textContent = body && body.transfer ? (body.transfer.by === 'crew' ? 'Diverting — waiting for another hospital…' : 'Transferring — waiting for another hospital…') : 'Waiting for a hospital to accept…';
    if (accepted) accepted.hidden = true;
    paintTransfer(body && body.transfer);
  }

  /* The hospital that accepted could not take the patient after all and
     handed the case on. Say who, why, and where it is going now. */
  let lastTransferAt = null;
  function paintTransfer(t) {
    const box = $('transferNotice');
    if (!box) return;
    if (!t) { box.hidden = true; return; }
    box.hidden = false;
    const crewDiverted = t.by === 'crew';
    box.innerHTML = '<b>' + (crewDiverted ? 'You diverted away from ' + escapeHtml(t.from || 'the hospital') : escapeHtml(t.from || 'The hospital') + ' can no longer take this patient') + '</b>' +
      '<span>' + escapeHtml(t.reason || '') + (t.note ? ' — ' + escapeHtml(t.note) : '') + '</span>' +
      '<span>' + (t.to ? 'Sent to ' + escapeHtml(t.to) + '. Waiting for them to accept.' : 'Offered to nearby hospitals. The first to accept becomes your destination.') + '</span>';
    if (t.at && t.at !== lastTransferAt) {
      lastTransferAt = t.at;
      if (crewDiverted) return;
      toast((t.from || 'The hospital') + ' cannot take the patient — finding another hospital');
      if (navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch (_) {} }
    }
  }

  /* Hospitals near the ambulance that are not on GoldenHour, with phone
     numbers, from the national directory. Shown when nobody on GoldenHour
     could take the case (or none was in range), so the crew can call ahead
     instead of staring at "no hospital accepted". */
  function paintCallAhead(list, notified) {
    const box = $('callAheadBox'), rows = $('callAheadList'), title = $('callAheadTitle');
    if (!box || !rows) return;
    const items = Array.isArray(list) ? list.filter(h => h && h.phone) : [];
    if (!items.length) { box.hidden = true; return; }
    if (title) title.textContent = notified === 0 ? 'No GoldenHour hospital in range — call ahead' : 'Also nearby — call ahead';
    rows.textContent = '';
    items.slice(0, 5).forEach(h => {
      const row = doc.createElement('div'); row.className = 'call-ahead-row';
      const name = doc.createElement('span'); name.textContent = h.name;
      const meta = doc.createElement('small');
      meta.textContent = (h.location_quality === 'listed' ? '' : '≈ ') + Number(h.distance_km).toFixed(1) + ' km' + (h.district ? ' · ' + h.district : '');
      name.appendChild(meta);
      const call = doc.createElement('a'); call.href = 'tel:' + String(h.phone).split(/[,/]/)[0].replace(/[^\d+]/g, '');
      call.textContent = 'Call';
      call.setAttribute('aria-label', 'Call ' + h.name);
      row.appendChild(name); row.appendChild(call); rows.appendChild(row);
    });
    box.hidden = false;
  }

  function paintAcceptedHospital(hospital, priority) {
    const box = $('acceptedBox');
    const name = $('acceptedName');
    const meta = $('acceptedMeta');
    if (name) name.textContent = hospital.name || '—';
    if (meta) {
      const bits = [];
      if (priority) bits.push(priority);
      if (hospital.distance_km != null) bits.push(Number(hospital.distance_km).toFixed(1) + ' km');
      if (hospital.phone) bits.push('☎ ' + hospital.phone);
      meta.textContent = bits.join(' · ');
    }
    if (box) box.hidden = false;

    const call = $('callBtn');
    if (call) {
      if (hospital.phone) { call.setAttribute('href', 'tel:' + hospital.phone); call.hidden = false; }
      else call.hidden = true;
    }
    const nav = $('navBtn');
    if (nav) {
      if (hospital.lat != null && hospital.lng != null) {
        /* geo: hands off to whatever navigation app the crew actually uses.
           GoldenHour is not trying to be a maps app. */
        nav.setAttribute('href', mapsUrl(hospital.lat, hospital.lng));
        nav.setAttribute('target', '_blank');
        nav.hidden = false;
      } else nav.hidden = true;
    }
  }


  /* ── This ambulance: sign-in, the phone it runs on, the crew ─────────────
     Each ambulance has its own login: a one-time code from the GoldenHour
     administrator, entered once on this phone. The phone then reports what it
     is every few minutes, and the crew on shift lives with the vehicle. */
  let heartbeatTimer = null;
  const fetcher = (u, o) => (typeof win.fetch === 'function' ? win.fetch(u, o) : Promise.reject(new Error('No network')));

  function ambulanceSignedOut(message) {
    if (state.demo || !auth) return;
    auth = null; writeAuth(storage, null);
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    const err = $('signinError');
    if (err) { err.textContent = message || 'This phone was signed out. Enter a new sign-in code from your administrator.'; err.hidden = false; }
    showView('signin');
  }

  async function sendHeartbeat() {
    if (state.demo || !auth) return;
    try {
      const device = await describeDevice(win, storage, isCapacitorRuntime(win));
      /* v10: where the phone is, for the control room's fleet map (only a fix we already have). */
      const fix = state.lastFix || null;
      const loc = state.location;
      if (fix && fix.lat != null) device.position = { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy != null ? Math.round(fix.accuracy) : null, at: new Date(fix.at || Date.now()).toISOString() };
      else if (loc && loc.lat != null && loc.source !== 'manual') device.position = { lat: loc.lat, lng: loc.lng, accuracy_m: loc.accuracy != null ? Math.round(loc.accuracy) : null };
      const b = await ambHeartbeat(fetcher, env.apiRoot, auth.token, device);
      auth.ambulance = b.ambulance; writeAuth(storage, auth); paintUnit();
    } catch (e) { if (isSignedOut(e)) ambulanceSignedOut(e.message); }
  }
  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    sendHeartbeat();
    heartbeatTimer = setInterval(sendHeartbeat, 5 * 60000);
  }

  on($('signinForm'), 'submit', async e => {
    e.preventDefault();
    const code = ($('signinCode') && $('signinCode').value) || '';
    const err = $('signinError'), btn = $('signinBtn');
    if (err) err.hidden = true;
    if (code.replace(/[^0-9a-z]/gi, '').length !== 16) {
      if (err) { err.textContent = 'The sign-in code has 16 letters and digits.'; err.hidden = false; }
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const b = await ambSignIn(fetcher, env.apiRoot, code, await describeDevice(win, storage, isCapacitorRuntime(win)));
      auth = { token: b.token, ambulance: b.ambulance }; writeAuth(storage, auth);
      if ($('signinCode')) $('signinCode').value = '';
      showView('home'); paintUnit(); startHeartbeat();
      toast('Signed in as ' + b.ambulance.registration);
    } catch (ex) {
      if (err) { err.textContent = ex.message; err.hidden = false; }
    } finally { if (btn) btn.disabled = false; }
  });

  function paintUnit() {
    const signed = !!(auth && auth.ambulance);
    const a = signed ? auth.ambulance : null;
    const show = (id, v) => { const el = $(id); if (el) el.hidden = !v; };
    /* The phone's details go to the administrator; the crew does not need them on screen. */
    show('unitSigned', signed); show('unitManual', !signed); show('crewCard', signed); show('deviceCard', false);
    const sub = doc.querySelector('.brand-sub');
    if (sub) sub.textContent = signed ? a.registration + (a.unit_name ? ' · ' + a.unit_name : '') : 'Pre-arrival emergency coordination';
    if (!signed) return;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v == null || v === '' ? '—' : String(v); };
    set('unitReg', a.registration); set('unitType', a.vehicle_type || 'Ambulance'); set('unitName', a.unit_name);
    set('unitOperator', a.operator); set('unitBase', a.base_location);
    set('unitSince', a.paired_at ? new Date(a.paired_at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
    const list = $('crewList');
    if (list) {
      list.textContent = '';
      (a.crew || []).forEach((m, i) => {
        const li = doc.createElement('li'); li.className = 'crew-row';
        const t = doc.createElement('span'); t.className = 'crew-text';
        const b = doc.createElement('b'); b.textContent = m.name;
        const r = doc.createElement('span'); r.className = 'crew-role'; r.textContent = m.role;
        t.appendChild(b); t.appendChild(r);
        if (m.phone) { const ph = doc.createElement('small'); ph.textContent = m.phone; t.appendChild(ph); }
        const x = doc.createElement('button'); x.type = 'button'; x.className = 'crew-remove'; x.setAttribute('aria-label', 'Remove ' + m.name); x.textContent = '×';
        x.addEventListener('click', () => updateCrew((a.crew || []).filter((_, j) => j !== i)));
        li.appendChild(t); li.appendChild(x); list.appendChild(li);
      });
      if (!(a.crew || []).length) { const li = doc.createElement('li'); li.className = 'empty-note'; li.textContent = 'Add who is on this shift.'; list.appendChild(li); }
    }
    const d = a.device || {};
    const rows = [
      ['Phone', [d.manufacturer, d.model].filter(Boolean).join(' ') || '—'],
      ['System', d.os ? d.os + (d.os_version ? ' ' + d.os_version : '') : '—'],
      ['App', d.app_version ? 'GoldenHour ' + d.app_version + (d.platform === 'android' ? ' (Android app)' : ' (browser)') : '—'],
      ['Screen', d.screen || '—'], ['Battery', d.battery_pct != null ? Math.round(d.battery_pct) + '%' + (d.charging ? ' · charging' : '') : '—'],
      ['Network', d.network ? d.network.toUpperCase() : '—'], ['Location', d.location_permission || '—'],
      ['Screen lock', d.screen_lock === true ? 'On' : d.screen_lock === false ? 'Off' : '—'],
    ];
    const lockWarn = $('unitLockWarn');
    if (lockWarn) lockWarn.hidden = d.screen_lock !== false;
    const dl = $('deviceList');
    if (dl) dl.innerHTML = rows.map(r => '<div class="setting-row"><span class="setting-label">' + escapeHtml(r[0]) + '</span><b class="setting-value">' + escapeHtml(r[1]) + '</b></div>').join('') +
      /* No screen lock: anyone who picks up this phone can send alerts as this ambulance. */
      (d.screen_lock === false ? '<p class="lock-warning" role="note"><b>This phone has no screen lock.</b> Set a PIN or fingerprint lock in Android Settings → Security, so nobody else can send alerts as this ambulance. GoldenHour adds no extra step before an alert.</p>' : '');
  }
  function escapeHtml(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

  async function updateCrew(crew) {
    const err = $('crewError'); if (err) err.hidden = true;
    try {
      const b = await ambSaveCrew(fetcher, env.apiRoot, auth.token, crew);
      auth.ambulance = b.ambulance; writeAuth(storage, auth); paintUnit();
      return true;
    } catch (e) {
      if (isSignedOut(e)) { ambulanceSignedOut(e.message); return false; }
      if (err) { err.textContent = e.message; err.hidden = false; }
      return false;
    }
  }
  on($('crewAddBtn'), 'click', async () => {
    if (!auth) return;
    const name = ($('crewName').value || '').trim();
    if (!name) { const err = $('crewError'); if (err) { err.textContent = 'Enter a name.'; err.hidden = false; } return; }
    const roleBtn = doc.querySelector('#crewRoleSeg .seg-btn.is-on');
    const ok = await updateCrew((auth.ambulance.crew || []).concat([{ name, role: roleBtn ? roleBtn.dataset.value : 'Other', phone: ($('crewPhone').value || '').trim() || null }]));
    if (ok) { $('crewName').value = ''; $('crewPhone').value = ''; toast('Crew updated'); }
  });
  on($('crewRoleSeg'), 'click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    doc.querySelectorAll('#crewRoleSeg .seg-btn').forEach(x => { const onNow = x === b; x.classList.toggle('is-on', onNow); x.setAttribute('aria-checked', onNow ? 'true' : 'false'); });
  });
  on($('unitSignOutBtn'), 'click', async () => {
    if (!auth) return;
    if (win.confirm && !win.confirm('Sign this phone out of ' + auth.ambulance.registration + '?\n\nYou will need a new code from your administrator to sign in again.')) return;
    try { await ambSignOut(fetcher, env.apiRoot, auth.token); } catch (_) {}
    ambulanceSignedOut('Signed out. Enter a new sign-in code from your administrator to sign in again.');
  });

  /* ── Navigation to the accepting hospital ───────────────────────────────
     Once an ER accepts, the active case shows the road route on a map, the
     next turn, every direction, the distance left and the ETA. The route
     comes from the GoldenHour server (OpenStreetMap roads); the crew's own
     GPS moves the marker between refreshes. "Navigate" opens the same trip
     in Google Maps for voice guidance. */
  const nav = { code: null, mode: null, hospitalId: null, timer: null, data: null, map: null, layers: null, userAt: 0, fitted: false, loading: null, resize: null };
  function loadLeaflet() {
    if (win.L) return Promise.resolve(win.L);
    if (nav.loading) return nav.loading;
    nav.loading = new Promise((resolve, reject) => {
      const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = 'vendor/leaflet/leaflet.css'; doc.head.appendChild(link);
      const sc = doc.createElement('script'); sc.src = 'vendor/leaflet/leaflet.js';
      sc.onload = () => resolve(win.L); sc.onerror = () => { nav.loading = null; reject(new Error('map unavailable')); };
      doc.head.appendChild(sc);
    });
    return nav.loading;
  }
  function startNav(code) {
    if (state.demo || !code) return;
    const card = $('navCard'); if (card) card.hidden = false;
    if (nav.code === code && nav.timer && nav.mode === 'case') return;
    stopNav(true);
    nav.code = code; nav.mode = 'case';
    refreshNav();
    nav.timer = setInterval(refreshNav, 15000);
  }
  function stopNav(keepCard) {
    if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
    nav.code = null; nav.mode = null; nav.hospitalId = null; nav.data = null; nav.fitted = false;
    stopTripWatch();
    if (nav.resize) { try { nav.resize.disconnect(); } catch (_) {} nav.resize = null; }
    if (nav.map) { try { nav.map.remove(); } catch (_) {} nav.map = null; nav.layers = null; }
    if (!keepCard) { const card = $('navCard'); if (card) card.hidden = true; }
  }
  async function refreshNav() {
    const code = nav.code; if (!code) return;
    try {
      const body = nav.mode === 'fallback'
        ? fallbackNavData(await fetchFallback(fetcher, env.apiRoot, code, crewTokenFor(code), hereNow(), nav.hospitalId))
        : await fetchRoute(fetcher, env.apiRoot, code, crewTokenFor(code));
      if (nav.code !== code) return;
      nav.data = body;
      paintNav();
    } catch (e) {
      const note = $('navNote'); if (note) note.textContent = e.network ? 'No signal — showing the last route.' : '';
    }
  }
  const TURN = { left: '←', right: '→', 'slight left': '↖', 'slight right': '↗', 'sharp left': '↙', 'sharp right': '↘', uturn: '↶', straight: '↑' };
  function turnGlyph(step) {
    if (!step) return '↑';
    if (step.type === 'arrive') return '⚑';
    if (step.type === 'roundabout' || step.type === 'rotary') return '⟳';
    return TURN[step.modifier] || '↑';
  }
  function hereFor(d) { return state.lastFix || (d && d.from) || null; }
  /* Before the first GPS fix the only position known is where the alert was
     sent from. That is good enough to draw the map, but it is not where the
     ambulance is: no "you are X away" and no arrival from it. */
  function measuredHere(d) { return state.lastFix || (d && d.from && d.from.source === 'gps' ? d.from : null); }
  function paintNav() {
    const d = nav.data; if (!d) return;
    const r = d.route, here = hereFor(d);
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const remainingM = r ? r.distance_m : (d.live && d.live.distance_km != null ? d.live.distance_km * 1000 : (here && d.hospital ? metres(here, d.hospital) : null));
    let etaMin = d.live && d.live.live_eta_minutes != null ? d.live.live_eta_minutes : (r ? Math.max(1, Math.round(r.duration_s / 60)) : (d.live ? d.live.est_eta_minutes : null));
    /* No road route and nobody tracking us (a fallback hospital): a city-speed guess beats a dash. */
    if (etaMin == null && remainingM != null) etaMin = Math.max(1, Math.round(remainingM * 1.3 / 1000 / 25 * 60));
    const placed = !!measuredHere(d);
    setT('navRemain', (placed || remainingM == null ? '' : '≈ ') + formatDistance(remainingM) + (r ? ' by road' : ''));
    setT('navEta', etaMin != null ? (placed ? '' : '≈ ') + etaMin + ' min' : '—');
    /* Keep the status tile in step with the route: the crew's typed ETA is only a first guess. */
    if (etaMin != null) setT('activeEta', etaMin + ' min');
    setT('navArrive', etaMin != null ? new Date(Date.now() + etaMin * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
    const steps = $('navSteps');
    if (steps) steps.innerHTML = r && r.steps ? r.steps.map(st => '<li><span class="nav-glyph" aria-hidden="true">' + turnGlyph(st) + '</span><span>' + escapeHtml(st.instruction) + '</span><small>' + escapeHtml(formatDistance(st.distance_m)) + '</small></li>').join('') : '';
    const box = $('navStepsBox'); if (box) box.hidden = !(r && r.steps && r.steps.length);
    const note = $('navNote');
    if (note) note.textContent = !placed ? 'No GPS yet. Distance and time are counted from where the alert was sent.' : r ? 'Route on OpenStreetMap roads, updated as you drive. ' + (d.hospital && d.hospital.source === 'desk' ? 'Ends at the ER desk’s location.' : 'Ends at the hospital’s address.')
      : 'Road route unavailable — the line shows the direction to the hospital.';
    const hh = d.hospital || {};
    if (hh.lat != null && hh.lng != null) { const n = $('navBtn'); if (n) { n.setAttribute('href', mapsUrl(hh.lat, hh.lng)); n.hidden = false; } }
    else if (d.navigate_url) { const n = $('navBtn'); if (n) { n.setAttribute('href', d.navigate_url); n.hidden = false; } }
    if (hh.phone) { const c = $('callBtn'); if (c) { c.setAttribute('href', 'tel:' + String(hh.phone).split(/[,/]/)[0].replace(/[^\d+]/g, '')); c.hidden = false; } }
    if (hh.name) { const t = $('tripHospital'); if (t) t.textContent = hh.name; }
    paintNavPosition();
    loadLeaflet().then(drawNavMap).catch(() => { const m = $('navMap'); if (m) m.hidden = true; });
  }
  function paintNavPosition() {
    const d = nav.data; if (!d) return;
    const here = hereFor(d), r = d.route, placed = measuredHere(d);
    maybeArriving(d, placed);
    const nx = r && placed ? nextStep(r.steps, here) : null;
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    if (nx) { setT('navNextDist', formatDistance(nx.metres)); setT('navNextText', nx.step.instruction); setT('navTurnIcon', turnGlyph(nx.step)); }
    else { setT('navNextDist', placed && d.hospital ? formatDistance(metres(placed, d.hospital)) : placed ? '—' : 'Waiting for GPS'); setT('navNextText', 'Head to ' + ((d.hospital && d.hospital.name) || 'the hospital')); setT('navTurnIcon', '↑'); }
    if (nav.map && nav.layers && here) {
      nav.layers.me.setLatLng([here.lat, here.lng]);
      /* Follow the ambulance, unless the crew has just moved the map by hand. */
      if (Date.now() - nav.userAt > 20000 && nav.fitted && !nav.map.getBounds().pad(-0.2).contains([here.lat, here.lng])) {
        nav.map.panTo([here.lat, here.lng], { animate: true });
      }
    }
  }
  function drawNavMap(L) {
    const d = nav.data, el = $('navMap'); if (!d || !el || !L) return;
    el.hidden = false;
    const here = hereFor(d), hosp = d.hospital && d.hospital.lat != null ? [d.hospital.lat, d.hospital.lng] : null;
    if (!nav.map) {
      nav.map = L.map(el, { zoomControl: false, attributionControl: true });
      /* Zoom at the bottom: the top of the map belongs to the next turn. */
      L.control.zoom({ position: 'bottomleft' }).addTo(nav.map);
      cachedTiles(L).addTo(nav.map);
      nav.map.on('dragstart', () => { nav.userAt = Date.now(); });
      const dot = (cls, size) => L.divIcon({ className: '', html: '<div class="' + cls + '"></div>', iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
      nav.layers = {
        casing: L.polyline([], { color: '#5A2A06', weight: 9, opacity: 0.35 }).addTo(nav.map),
        route: L.polyline([], { color: '#F59E0B', weight: 6, opacity: 0.95 }).addTo(nav.map),
        line: L.polyline([], { color: '#D9622B', weight: 2, dashArray: '6 6' }).addTo(nav.map),
        hosp: L.marker(hosp || [0, 0], { icon: dot('nav-hosp', 26), keyboard: false }).addTo(nav.map),
        me: L.marker(here ? [here.lat, here.lng] : [0, 0], { icon: dot('nav-me', 22), keyboard: false, zIndexOffset: 500 }).addTo(nav.map),
      };
      /* The card can be created while hidden (0 × 0): measure again whenever
         its size changes, and frame the route only once it has a size. */
      if (typeof win.ResizeObserver === 'function') {
        nav.resize = new win.ResizeObserver(() => {
          if (!nav.map) return;
          try { nav.map.invalidateSize(); } catch (_) {}
          if (!nav.fitted) fitNav(L);
        });
        nav.resize.observe(el);
      }
    }
    const geom = d.route && d.route.geometry ? d.route.geometry : [];
    nav.layers.casing.setLatLngs(geom); nav.layers.route.setLatLngs(geom);
    nav.layers.line.setLatLngs(!geom.length && here && hosp ? [[here.lat, here.lng], hosp] : []);
    if (hosp) nav.layers.hosp.setLatLng(hosp).bindTooltip((d.hospital && d.hospital.name) || 'Hospital');
    if (here) nav.layers.me.setLatLng([here.lat, here.lng]);
    try { nav.map.invalidateSize(); } catch (_) {}
    if (!nav.fitted) fitNav(L);
  }
  /* v9.8 — the map keeps working with no signal: every tile shown is kept
     on the phone (the newest ~2500), and read back first. Only tiles the
     crew has actually seen are kept — no bulk download from OpenStreetMap.
     Where the page may not fetch tiles itself (the web version's security
     policy), it falls back to ordinary tiles. */
  const TILE_CACHE = 'gh-tiles-v1', TILE_MAX = 2500;
  let tilePuts = 0;
  function cachedTiles(L) {
    const url = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const opts = { maxZoom: 19, attribution: '© OpenStreetMap contributors', referrerPolicy: 'strict-origin-when-cross-origin' };
    if (!win.caches || !win.fetch || !L.TileLayer.extend || state.demo) return L.tileLayer(url, opts);
    const Cached = L.TileLayer.extend({
      createTile(coords, done) {
        const img = doc.createElement('img');
        img.alt = ''; img.setAttribute('role', 'presentation');
        const src = this.getTileUrl(coords);
        const show = blob => { const u = URL.createObjectURL(blob); img.onload = () => { URL.revokeObjectURL(u); done(null, img); }; img.onerror = () => done(new Error('tile'), img); img.src = u; };
        const plain = () => { img.referrerPolicy = 'strict-origin-when-cross-origin'; img.onload = () => done(null, img); img.onerror = () => done(new Error('tile'), img); img.src = src; };
        win.caches.open(TILE_CACHE).then(cache => cache.match(src).then(hit => {
          if (hit) return hit.blob().then(show);
          return win.fetch(src, { mode: 'cors', referrerPolicy: 'strict-origin-when-cross-origin' }).then(res => {
            if (!res.ok) throw new Error('tile ' + res.status);
            cache.put(src, res.clone()).then(() => { if (++tilePuts % 100 === 0) trimTiles(cache); }).catch(() => {});
            return res.blob().then(show);
          });
        })).catch(plain);
        return img;
      },
    });
    return new Cached(url, opts);
  }
  function trimTiles(cache) {
    cache.keys().then(keys => { const extra = keys.length - TILE_MAX; for (let i = 0; i < extra; i++) cache.delete(keys[i]); }).catch(() => {});
  }

  function fitNav(L) {
    const d = nav.data, el = $('navMap');
    if (!d || !nav.map || !el || !el.clientWidth || !el.clientHeight) return;
    const here = hereFor(d), hosp = d.hospital && d.hospital.lat != null ? [d.hospital.lat, d.hospital.lng] : null;
    const geom = d.route && d.route.geometry ? d.route.geometry : [];
    const pts = geom.length ? geom : [here ? [here.lat, here.lng] : null, hosp].filter(Boolean);
    if (pts.length > 1) nav.map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 16 }); else if (pts.length) nav.map.setView(pts[0], 15);
    nav.fitted = true;
  }

  /* ── Trip ──────────────────────────────────────────────────────────────
     A hospital accepted (or nobody did and the crew is driving to the
     nearest government hospital): the app becomes the trip — map, a big
     Navigate button and the few things the crew does on the road — and the
     rest of the app waits until they get there. */
  function tripMode() {
    /* Demo builds have no server, so no route or map to lock the crew into. */
    if (state.demo) return null;
    const cur = caseBook.current();
    if (!cur) return null;
    if (cur.status === 'ACCEPTED') return 'case';
    if (cur.fallback_active && cur.fallback) return 'fallback';
    return null;
  }
  function syncTrip() {
    const mode = tripMode();
    if (mode && state.view !== 'trip' && state.view !== 'signin') {
      ['successOverlay', 'fallbackOverlay', 'outboxOverlay'].forEach(closeOverlay);
      showView('trip');
    } else if (!mode && state.view === 'trip') showView('home');
    paintTrip();
  }
  function paintTrip() {
    const mode = tripMode(), cur = caseBook.current();
    if (!mode || !cur) return;
    const fb = mode === 'fallback' ? cur.fallback : null;
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
    setT('tripCode', cur.case_code);
    setT('tripKind', fb ? 'Nearest govt. hospital' : 'Accepted — going to');
    const navH = nav.data && nav.data.hospital;
    setT('tripHospital', fb ? fb.name : (cur.accepted_by || (navH && navH.name) || 'the hospital'));
    const bits = [];
    if (fb) {
      bits.push('No hospital accepted');
      if (fb.district) bits.push(fb.district);
    } else {
      bits.push('Expecting you');
      if (navH && navH.phone) bits.push('☎ ' + String(navH.phone).replace(/-/g, '\u2011'));
    }
    setT('tripMeta', bits.join(' · '));
    show('editPatientBtn', !fb); show('delayedBtn', !fb); show('divertBtn', !fb);
    show('fallbackAltBtn', !!fb);
    if (fb) {
      const call = $('callBtn');
      if (call) { if (fb.phone) { call.setAttribute('href', 'tel:' + String(fb.phone).split(/[,/]/)[0].replace(/[^\d+]/g, '')); call.hidden = false; } else call.hidden = true; }
      const n = $('navBtn'); if (n && fb.lat != null) n.setAttribute('href', mapsUrl(fb.lat, fb.lng));
      const tr = $('activeTracking'); if (tr) tr.hidden = true;
    }
    const arrived = $('arrivedBtn');
    if (arrived) { arrived.hidden = false; arrived.disabled = false; }
    const card = $('navCard'); if (card) card.hidden = false;
  }
  /* v9.8 — the shared working parts on the trip screen */
  function paintExtras() {
    const x = state.extras || {};
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
    show('tripBay', !!x.bay); setT('tripBayText', x.bay || '—');
    const teams = (x.teams || []).map(t => t.label + ' ' + new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    show('tripTeams', teams.length); setT('tripTeams', teams.length ? 'Waiting for you: ' + teams.join(' · ') : '');
    const PREP = { resus: 'Resus bay', ct: 'CT warned', blood: 'Blood', cath: 'Cath lab', ventilator: 'Ventilator', theatre: 'Theatre', specialist: 'Specialist' };
    const prep = Object.keys(x.prep || {}).map(k => PREP[k] || k);
    show('tripPrep', prep.length); setT('tripPrep', prep.length ? 'ER ready: ' + prep.join(' · ') : '');
    show('tripEr', !!x.bay || teams.length > 0 || prep.length > 0);
    $$('#crewChecks [data-check]').forEach(c => c.classList.toggle('is-on', !!(x.crew_checklist || {})[c.dataset.check]));
    const msgs = x.messages || [];
    const unread = msgs.filter((m, i) => m.from === 'desk' && i >= state.chatSeen).length;
    const badge = $('chatBadge'); if (badge) { badge.hidden = !unread; badge.textContent = String(unread); }
    if ($('chatOverlay') && !$('chatOverlay').hidden) paintChat();
    if (x.deterioration && x.deterioration.at !== state.deteriorationSeen) {
      state.deteriorationSeen = x.deterioration.at;
      toast('The hospital has been alerted: the patient is getting worse');
    }
    paintFamily();
    paintHandover();
    if ($('arrivingOverlay') && !$('arrivingOverlay').hidden) paintArriving();
  }
  function takeExtras(ex, fromSocket) {
    if (!ex) return;
    const before = state.extras && state.extras.messages ? state.extras.messages.length : 0;
    const bayBefore = state.extras ? state.extras.bay : undefined;
    state.extras = ex;
    const msgs = ex.messages || [];
    if (msgs.length > before && msgs[msgs.length - 1].from === 'desk' && (fromSocket || before)) {
      toast('ER: ' + msgs[msgs.length - 1].text);
      notifyIfAway('Message from the ER', msgs[msgs.length - 1].text);
      if (win.navigator && win.navigator.vibrate) { try { win.navigator.vibrate([120, 60, 120]); } catch (_) {} }
    }
    if (fromSocket && ex.bay && ex.bay !== bayBefore) notifyIfAway('Go to ' + ex.bay, 'The ER has your bay ready.');
    paintExtras();
  }
  /* A phone notification, only when the crew is not looking at the app
     (switched to Maps, screen locked). On screen, the toast is enough. */
  function notifyIfAway(title, body) {
    if (win.document && win.document.visibilityState === 'hidden') notify(isCapacitorRuntime(win), title, body);
  }
  function paintChat() {
    const list = $('chatThread'); if (!list) return;
    const msgs = (state.extras && state.extras.messages) || [];
    list.innerHTML = msgs.length ? msgs.map(m => '<li class="chat-msg from-' + m.from + '"><span>' + escapeHtml(m.text) + '</span><small>' + (m.from === 'desk' ? 'ER' : 'You') + ' · ' +
      new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</small></li>').join('') : '<li class="chat-empty">No messages yet.</li>';
    state.chatSeen = msgs.length;
    const badge = $('chatBadge'); if (badge) badge.hidden = true;
    list.scrollTop = list.scrollHeight;
  }
  async function sendChat(text) {
    const code = state.activeCaseCode, st = $('chatStatus');
    const t = String(text || '').trim(); if (!t || !code) return;
    if (st) st.textContent = 'Sending…';
    try {
      const body = await sendCaseMessage(fetcher, env.apiRoot, code, crewTokenFor(code), t);
      if (st) st.textContent = '';
      if ($('chatInput')) $('chatInput').value = '';
      takeExtras(body.extras); paintChat();
    } catch (e) { if (st) st.textContent = e && e.network ? 'No signal — not sent.' : ((e && e.message) || 'Not sent.'); }
  }
  on($('chatBtn'), 'click', () => { if (state.demo) { toast('Demo mode — no ER to message'); return; } openOverlay('chatOverlay'); paintChat(); });
  on($('chatSend'), 'click', () => sendChat($('chatInput') && $('chatInput').value));
  on($('chatInput'), 'keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendChat(e.target.value); } });
  on($('chatQuick'), 'click', e => { const c = e.target.closest('[data-quick]'); if (c) sendChat(c.dataset.quick); });
  on($('crewChecks'), 'click', async e => {
    const c = e.target.closest('[data-check]'); const code = state.activeCaseCode;
    if (!c || !code || state.demo) return;
    const done = !c.classList.contains('is-on');
    c.classList.toggle('is-on', done);
    try { const body = await setCrewCheck(fetcher, env.apiRoot, code, crewTokenFor(code), c.dataset.check, done); takeExtras(body.extras); }
    catch (err) { c.classList.toggle('is-on', !done); toast(err && err.network ? 'No signal — not saved' : 'Not saved'); }
  });
  function openHandover() {
    const p = Object.assign({}, state.lastPayload || {});
    const entry = caseBook.get(state.activeCaseCode) || {};
    const rows = atmistRows(Object.assign({}, p, { vitals: (p.vitals || {}), consciousness: p.consciousness }), entry.case_label || '', ageBandLabel(p.age));
    const dl = $('atmistList');
    if (dl) dl.innerHTML = rows.map(r => '<div class="atmist-row"><dt><b>' + r[0] + '</b><span>' + escapeHtml(r[1]) + '</span></dt><dd>' + escapeHtml(r[2]) + '</dd></div>').join('');
    openOverlay('handoverOverlay');
  }
  on($('handoverBtn'), 'click', openHandover);
  on($('arrHandoverBtn'), 'click', () => { closeOverlay('arrivingOverlay'); openHandover(); });
  on($('arrArrivedBtn'), 'click', () => { closeOverlay('arrivingOverlay'); const b = $('arrivedBtn'); if (b) b.click(); });

  /* ── v10: the signed handover and the ER's outcome ───────────────────
     Once the patient is in, the crew signs on the phone; when the ER has
     signed too the server keeps a PDF with both signatures. The ER's
     outcome (admitted, theatre, ICU…) comes back to the crew here and in
     the case list, so they learn what happened to the patient. */
  const SIGNER_KEY = 'goldenhour.app.signer';
  let signPad = null;

  function arrivedEntry() {
    const code = state.activeCaseCode;
    const entry = code ? caseBook.get(code) : null;
    return entry && entry.status === 'ARRIVED' ? entry : null;
  }
  /* The trip's polling stops at arrival; one quiet re-read brings the ER's
     signature, the PDF and the outcome. At most every 20 seconds a case. */
  async function refreshClosed(code, force) {
    if (state.demo || !code || !crewTokenFor(code)) return null;
    const seen = state.closedRefreshAt || (state.closedRefreshAt = {});
    if (!force && seen[code] && Date.now() - seen[code] < 20000) return null;
    seen[code] = Date.now();
    try {
      const body = await transport.status(code, crewTokenFor(code));
      const ex = body && body.extras;
      if (ex) {
        const extra = {};
        if (ex.outcome && ex.outcome.label) extra.outcome_label = ex.outcome.label;
        if (ex.handover_pdf) extra.handover_signed = true;
        if (Object.keys(extra).length) caseBook.setStatus(code, body.status || 'ARRIVED', extra);
        if (code === state.activeCaseCode) takeExtras(ex);
      }
      return body;
    } catch (_) { return null; }
  }
  function paintHandover() {
    const box = $('arrivedExtras'); if (!box) return;
    const entry = arrivedEntry();
    const show = !!entry && !state.demo;
    box.hidden = !show;
    if (!show) return;
    const x = state.extras || {};
    const sg = x.signatures || {};
    const o = x.outcome;
    const ol = $('outcomeLine');
    if (ol) { ol.hidden = !o; ol.textContent = o ? 'ER outcome: ' + o.label : ''; }
    const sl = $('signLine');
    if (sl) sl.textContent = sg.crew && sg.er ? 'Handover signed by ' + sg.crew.name + ' and ' + sg.er.name + ' (ER).'
      : sg.crew ? 'You signed as ' + sg.crew.name + '. Waiting for the ER to sign.'
      : sg.er ? sg.er.name + ' (ER) has signed. Add your signature.'
      : 'Sign once the ER has taken the patient.';
    const sb = $('signHandoverBtn'); if (sb) sb.hidden = !!sg.crew;
    const pb = $('handoverPdfBtn'); if (pb) pb.hidden = !x.handover_pdf;
    const keep = {};
    if (o && o.label && entry.outcome_label !== o.label) keep.outcome_label = o.label;
    if (x.handover_pdf && !entry.handover_signed) keep.handover_signed = true;
    if (Object.keys(keep).length) caseBook.setStatus(entry.case_code, 'ARRIVED', keep);
    if (!state.extras || !x.handover_pdf || !o) refreshClosed(entry.case_code);
  }
  function readSigner() { try { return JSON.parse(storage.getItem(SIGNER_KEY) || 'null') || {}; } catch (_) { return {}; } }
  function openSignSheet() {
    const entry = arrivedEntry(); if (!entry) return;
    const crew = (auth && auth.ambulance && auth.ambulance.crew) || [];
    const last = readSigner();
    const box = $('signCrew');
    if (box) {
      box.innerHTML = crew.map((c, i) => '<button type="button" class="chip" data-crew="' + i + '">' + escapeHtml(c.name) + (c.role ? ' · ' + escapeHtml(c.role) : '') + '</button>').join('');
      box.hidden = !crew.length;
    }
    if ($('signName')) $('signName').value = last.name || (crew[0] && crew[0].name) || '';
    if ($('signRole')) $('signRole').value = last.role || (crew[0] && crew[0].role) || '';
    if ($('signStatus')) $('signStatus').textContent = '';
    openOverlay('signOverlay');
    const canvas = $('signPad');
    if (canvas && !signPad) signPad = makeSignPad(canvas);
    if (signPad) signPad.clear();
  }
  function makeSignPad(canvas) {
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    let drawing = false, last = null, inked = false;
    const reset = () => {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#0f1934'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      inked = false; canvas.classList.remove('is-inked');
    };
    const pt = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
    canvas.addEventListener('pointerdown', e => { drawing = true; last = pt(e); const st = $('signStatus'); if (st) st.textContent = ''; if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (_) {} } e.preventDefault(); });
    canvas.addEventListener('pointermove', e => {
      if (!drawing) return; const p = pt(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p;
      if (!inked) { inked = true; canvas.classList.add('is-inked'); }
      e.preventDefault();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => canvas.addEventListener(ev, () => { drawing = false; }));
    canvas.style.touchAction = 'none';
    reset();
    return { clear: reset, empty: () => !inked, toDataURL: () => canvas.toDataURL('image/png') };
  }
  on($('signHandoverBtn'), 'click', openSignSheet);
  on($('signClearBtn'), 'click', () => { if (signPad) signPad.clear(); });
  on($('signCrew'), 'click', e => {
    const b = e.target.closest('[data-crew]'); if (!b) return;
    const c = ((auth && auth.ambulance && auth.ambulance.crew) || [])[Number(b.dataset.crew)]; if (!c) return;
    if ($('signName')) $('signName').value = c.name || '';
    if ($('signRole')) $('signRole').value = c.role || '';
  });
  on($('signSaveBtn'), 'click', async () => {
    const entry = arrivedEntry(); const st = $('signStatus');
    if (!entry) { closeOverlay('signOverlay'); return; }
    const name = (($('signName') && $('signName').value) || '').trim();
    const role = (($('signRole') && $('signRole').value) || '').trim();
    if (name.length < 2) { if (st) st.textContent = 'Type the name of the person signing.'; return; }
    if (!signPad || signPad.empty()) { if (st) st.textContent = 'Sign in the box first.'; return; }
    const btn = $('signSaveBtn'); if (btn) btn.disabled = true;
    if (st) st.textContent = 'Saving…';
    try {
      const body = await signHandover(fetcher, env.apiRoot, entry.case_code, crewTokenFor(entry.case_code), { name, role, signature: signPad.toDataURL() });
      try { storage.setItem(SIGNER_KEY, JSON.stringify({ name, role })); } catch (_) {}
      if (body.extras) takeExtras(body.extras);
      if (body.extras && body.extras.handover_pdf) caseBook.setStatus(entry.case_code, 'ARRIVED', { handover_signed: true });
      closeOverlay('signOverlay');
      toast(body.extras && body.extras.handover_pdf ? 'Signed — the handover PDF is ready' : 'Signed — waiting for the ER');
      renderHome();
    } catch (e) {
      if (st) st.textContent = e && e.network ? 'No signal — not signed. Try again.' : ((e && e.message) || 'Not signed.');
    } finally { if (btn) btn.disabled = false; }
  });
  on($('handoverPdfBtn'), 'click', async () => {
    const entry = arrivedEntry(); if (!entry) return;
    /* A browser blocks a window opened after a wait, so open it now; the
       Android app hands the link to the phone's own PDF viewer instead. */
    const native = isCapacitorRuntime(win);
    const tab = !native && win.open ? win.open('', '_blank') : null;
    try {
      const body = await handoverPdfLink(fetcher, env.apiRoot, entry.case_code, crewTokenFor(entry.case_code));
      const url = env.apiRoot + body.path;
      if (tab) { tab.location.href = url; return; }
      const a = doc.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      doc.body.appendChild(a); a.click(); a.remove();
    } catch (e) {
      if (tab) tab.close();
      toast(e && e.network ? 'No signal — try again' : ((e && e.message) || 'The PDF could not be opened'));
    }
  });
  function paintFamily() {
    const a = $('familyBtn'); if (!a) return;
    const cur = caseBook.current() || {};
    const phone = cur.family_phone;
    const h = nav.data && nav.data.hospital;
    const href = phone && h ? smsHref(phone, familySms(h, cur.case_code)) : null;
    a.hidden = !href;
    if (href) a.setAttribute('href', href);
  }
  /* Full-screen "you are here" card when the ambulance is ~300 m out. */
  function maybeArriving(d, here) {
    const code = nav.code;
    if (!code || nav.mode !== 'case' || state.arrivingShown[code] || !here || !d.hospital || d.hospital.lat == null) return;
    const m = metres(here, d.hospital);
    if (m == null || m > 300) return;
    state.arrivingShown[code] = true;
    const title = $('arrTitle'); if (title) title.textContent = d.hospital.name || 'the hospital';
    paintArriving();
    openOverlay('arrivingOverlay');
    if (win.navigator && win.navigator.vibrate) { try { win.navigator.vibrate([300, 100, 300]); } catch (_) {} }
  }
  /* Where to go inside. The ER often assigns the bay in the last minute, so
     this is painted again whenever the shared details change. */
  function paintArriving() {
    const x = state.extras || {};
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    setT('arrBay', x.bay || 'ER entrance');
    setT('arrTeams', (x.teams || []).length ? 'Waiting: ' + x.teams.map(t => t.label).join(' · ') : '');
    const PREPL = { resus: 'Resus bay', ct: 'CT warned', blood: 'Blood', cath: 'Cath lab', ventilator: 'Ventilator', theatre: 'Theatre', specialist: 'Specialist' };
    const prep = Object.keys(x.prep || {}).map(k => PREPL[k] || k);
    setT('arrPrep', prep.length ? 'Ready: ' + prep.join(' · ') : '');
  }

  /* v9.8 — voice. The phone's own speech recogniser (Android, through the
     Capacitor plugin); in a browser, the Web Speech API where allowed. Text
     goes into the field; "Speak vitals" fills the vitals it recognises. */
  function speechLang() { return (doc.documentElement.lang || '').indexOf('kn') === 0 ? 'kn-IN' : 'en-IN'; }
  async function listen() {
    const native = isCapacitorRuntime(win);
    if (native) {
      const avail = await SpeechRecognition.available().catch(() => ({ available: false }));
      if (!avail || !avail.available) throw new Error('Voice input is not available on this phone.');
      const perm = await SpeechRecognition.requestPermissions().catch(() => null);
      if (perm && perm.speechRecognition && perm.speechRecognition !== 'granted') throw new Error('Allow the microphone for GoldenHour in Settings.');
      const r = await SpeechRecognition.start({ language: speechLang(), maxResults: 1, prompt: 'Speak now', partialResults: false, popup: true });
      return (r && r.matches && r.matches[0]) || '';
    }
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) throw new Error('Voice input is not available here — use the keyboard microphone.');
    return new Promise((resolve, reject) => {
      const rec = new Rec(); rec.lang = speechLang(); rec.maxAlternatives = 1; rec.interimResults = false;
      rec.onresult = e => resolve((e.results[0] && e.results[0][0] && e.results[0][0].transcript) || '');
      rec.onerror = e => reject(new Error(e && e.error === 'not-allowed' ? 'Allow the microphone to use voice input.' : 'Did not catch that — try again.'));
      rec.start();
    });
  }
  on(doc, 'click', async e => {
    const b = e.target.closest && e.target.closest('[data-mic]'); if (!b) return;
    e.preventDefault();
    const target = b.getAttribute('data-mic');
    b.classList.add('is-listening');
    try {
      const said = String(await listen()).trim();
      if (!said) { toast('Did not catch that — try again'); return; }
      if (target === 'vitals') {
        const v = parseSpokenVitals(said);
        const map = { systolic_bp: 'systolicBp', diastolic_bp: 'diastolicBp', heart_rate: 'heartRate', resp_rate: 'respRate', spo2: 'spo2', glucose: 'glucose' };
        const keys = Object.keys(v);
        keys.forEach(k => { const el = $(map[k]); if (el) { el.value = String(v[k]); el.dispatchEvent(new win.Event('input', { bubbles: true })); } });
        toast(keys.length ? 'Filled: ' + keys.length + ' vital' + (keys.length === 1 ? '' : 's') : 'Heard "' + said + '" — no vitals recognised');
      } else {
        const el = $(target); if (!el) return;
        el.value = (el.value ? el.value.replace(/\s+$/, '') + ' ' : '') + said;
        el.dispatchEvent(new win.Event('input', { bubbles: true }));
      }
    } catch (err) { toast((err && err.message) || 'Voice input failed'); }
    finally { b.classList.remove('is-listening'); }
  });

  /* -- v10: Bluetooth patient monitor -----------------------------------
     A monitor that speaks the standard Bluetooth health profiles fills the
     vitals as it measures. Once a hospital has accepted, changed readings
     go to the ER as a patient update, at most once a minute, so the ER
     watches the same numbers the crew does (and a patient getting worse
     raises the usual alert there). */
  const ble = { link: null, last: {}, sentAt: 0, sent: {}, timer: null };
  const BLE_FIELDS = { systolic_bp: 'systolicBp', diastolic_bp: 'diastolicBp', heart_rate: 'heartRate', spo2: 'spo2' };
  const BLE_SEND_MS = 60000;
  function paintBle(text) {
    const on = !!ble.link;
    const line = $('bleLine');
    if (line) { line.hidden = !text; line.textContent = text || ''; line.classList.toggle('is-live', on); }
    const btn = $('bleBtn');
    if (btn) { btn.classList.toggle('is-on', on); const sp = btn.querySelector('span'); if (sp) sp.textContent = on ? 'Disconnect' : 'Monitor'; }
    paintBleTrip();
  }
  function readingText(r) {
    const bits = [];
    if (r.heart_rate != null) bits.push('HR ' + r.heart_rate);
    if (r.spo2 != null) bits.push('SpO₂ ' + r.spo2 + '%');
    if (r.systolic_bp != null) bits.push('BP ' + r.systolic_bp + '/' + (r.diastolic_bp != null ? r.diastolic_bp : '—'));
    if (r.temperature_c != null) bits.push(r.temperature_c + ' °C');
    return bits.join(' · ');
  }
  function paintBleTrip() {
    const el = $('bleTripLine'); if (!el) return;
    const active = state.activeCaseCode ? caseBook.get(state.activeCaseCode) : null;
    const live = !!ble.link && active && active.status === 'ACCEPTED';
    el.hidden = !live;
    if (live) el.textContent = 'Live from ' + ble.link.name + ': ' + (readingText(ble.last) || 'waiting for a reading') + (ble.sentAt ? ' · ER updated ' + new Date(ble.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
  }
  function bleChanged(a, b) {
    const d = (k, n) => a[k] != null && (b[k] == null || Math.abs(a[k] - b[k]) >= n);
    return d('heart_rate', 5) || d('spo2', 2) || d('systolic_bp', 10) || d('diastolic_bp', 8);
  }
  function maybeSendLiveVitals() {
    const code = state.activeCaseCode;
    const active = code ? caseBook.get(code) : null;
    if (!ble.link || !active || active.status !== 'ACCEPTED' || state.demo) return;
    if (!socket || !socket.connected) return;
    if (Date.now() - ble.sentAt < BLE_SEND_MS || !bleChanged(ble.last, ble.sent)) return;
    const vitals = {};
    Object.keys(BLE_FIELDS).forEach(k => { if (ble.last[k] != null) vitals[k] = ble.last[k]; });
    if (!Object.keys(vitals).length) return;
    ble.sentAt = Date.now();
    socket.emit('patient:update', { case_code: code, crew_token: crewTokenFor(code), patient: { vitals } }, body => {
      if (body && body.success) { ble.sent = Object.assign({}, ble.last); applyLocalPatch({ vitals }); }
      paintBleTrip();
    });
  }
  function onBleReading(r) {
    Object.assign(ble.last, r);
    /* The form, while it is open, fills from the monitor. */
    Object.keys(BLE_FIELDS).forEach(k => {
      if (r[k] == null) return;
      const el = $(BLE_FIELDS[k]); if (!el) return;
      el.value = String(r[k]); el.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    paintBle('Live from ' + (ble.link ? ble.link.name : 'monitor') + ': ' + readingText(ble.last));
    maybeSendLiveVitals();
  }
  async function toggleMonitor() {
    if (ble.link) {
      const l = ble.link; ble.link = null; clearInterval(ble.timer); ble.timer = null;
      try { await l.disconnect(); } catch (_) {}
      ble.last = {}; paintBle(''); toast('Monitor disconnected');
      return;
    }
    paintBle('Looking for a monitor…');
    try {
      ble.link = await connectMonitor(BleClient, onBleReading, s => {
        if (s.state === 'connecting') paintBle('Connecting to ' + s.name + '…');
        if (s.state === 'disconnected' && ble.link) { ble.link = null; clearInterval(ble.timer); ble.timer = null; paintBle('Monitor disconnected — tap Monitor to reconnect.'); toast('Monitor disconnected'); }
      });
      ble.sent = {}; ble.sentAt = 0;
      ble.timer = setInterval(maybeSendLiveVitals, 15000);
      paintBle('Connected to ' + ble.link.name + ' — reading ' + ble.link.reads.join(', ') + '.');
      toast('Monitor connected');
    } catch (e) {
      ble.link = null;
      paintBle((e && e.message) || 'Could not connect to the monitor.');
    }
  }
  on($('bleBtn'), 'click', toggleMonitor);

  /* -- v10: green corridor -------------------------------------------------
     One tap makes a private live map for traffic police and opens a ready
     text message to the traffic-control contacts for this area. The crew
     presses Send; nothing is sent behind their back. */
  const corridor = { url: null, text: null };
  function publicBase() { return String(env.apiRoot || '').replace(/\/api\/v1\/?$/, '') || (win.location && win.location.origin) || ''; }
  async function openCorridor() {
    const code = state.activeCaseCode;
    if (state.demo) { toast('Demo mode — no corridor link'); return; }
    if (!code) return;
    const st = $('corStatus'), list = $('corContacts'), sms = $('corSmsBtn');
    if (st) st.textContent = 'Making the link…';
    if (list) list.innerHTML = '';
    if (sms) sms.hidden = true;
    openOverlay('corridorOverlay');
    try {
      const b = await requestCorridor(fetcher, env.apiRoot, code, crewTokenFor(code));
      corridor.url = publicBase() + b.path;
      corridor.text = b.message + corridor.url;
      const phones = (b.contacts || []).map(c => String(c.phone).replace(/[^\d+]/g, '')).filter(Boolean);
      if (list) list.innerHTML = (b.contacts || []).map(c => '<li><b>' + escapeHtml(c.name) + '</b><span>' + escapeHtml(c.phone) + (c.area ? ' · ' + escapeHtml(c.area) : '') + '</span></li>').join('');
      if (sms) { sms.hidden = !phones.length; sms.setAttribute('href', 'sms:' + phones.join(',') + '?body=' + encodeURIComponent(corridor.text)); }
      if (st) st.textContent = phones.length ? 'Tap “Text traffic control”, then Send. The link works for ' + (b.link_hours || 6) + ' hours.'
        : 'No traffic-control contact is set for this area — share the link with the control room yourself. (Your administrator can add contacts.)';
    } catch (e) {
      if (st) st.textContent = e && e.network ? 'No signal — try again.' : ((e && e.message) || 'The link could not be made.');
    }
  }
  on($('corridorBtn'), 'click', openCorridor);

  /* -- v10: video call with the ER ---------------------------------------
     The crew shows the patient on the rear camera; the ER sees and talks.
     Either side can ring. Media goes peer to peer or through GoldenHour's
     own relay; signalling rides the case's live connection. */
  const vcall = { ctl: null, code: null, clock: null };
  function appCall(code) {
    vcall.code = code;
    vcall.ctl = createCall({
      role: 'crew', caseCode: code,
      send: (type, data, callId) => { if (socket) socket.emit('call:signal', { case_code: code, crew_token: crewTokenFor(code), call_id: callId, type, data }); },
      ice: () => fetchIce(fetcher, env.apiRoot, code, crewTokenFor(code)),
      media: c => (win.navigator.mediaDevices && win.navigator.mediaDevices.getUserMedia ? win.navigator.mediaDevices.getUserMedia(c) : Promise.reject(new Error('no media'))),
      Peer: win.RTCPeerConnection,
      onLocal: s => { const v = $('callLocal'); if (v) { v.srcObject = s; v.hidden = !(s && s.getVideoTracks().length); } },
      onRemote: s => { const v = $('callRemote'); if (v && s) { v.srcObject = s; if (v.play) v.play().catch(() => {}); } },
      onState: (st, info) => paintAppCall(st, info),
    });
    return vcall.ctl;
  }
  function paintAppCall(st, info) {
    const scr = $('callScreen'); if (!scr) return;
    const entry = vcall.code ? caseBook.get(vcall.code) : null;
    const who = (entry && entry.accepted_by) || (info && info.hospital) || 'The ER';
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
    scr.hidden = false; scr.dataset.state = st;
    set('callTitle', who);
    show('callAccept', st === 'ringing'); show('callDecline', st === 'ringing');
    show('callMute', st === 'connecting' || st === 'connected'); show('callFlip', st === 'connected');
    show('callEnd', st === 'calling' || st === 'connecting' || st === 'connected');
    clearInterval(vcall.clock);
    if (st === 'ringing') {
      set('callStatus', 'is video-calling you');
      if (win.navigator && win.navigator.vibrate) { try { win.navigator.vibrate([400, 200, 400, 200, 400]); } catch (_) {} }
      notifyIfAway(who + ' is video-calling', 'Open GoldenHour to answer.');
    }
    if (st === 'calling') set('callStatus', 'Calling the ER…');
    if (st === 'connecting') set('callStatus', 'Connecting…');
    if (st === 'connected') {
      const tick = () => { const s = vcall.ctl ? vcall.ctl.seconds() : 0; set('callStatus', 'Live · ' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2)); };
      tick(); vcall.clock = setInterval(tick, 1000);
    }
    if (st === 'ended') {
      const why = { 'no-answer': 'No answer from the ER.', declined: 'The ER declined.', busy: 'The ER is on another call.', failed: 'The call could not connect — check the signal.', 'remote-hangup': 'The ER hung up.', missed: 'Missed call from the ER.', 'answered-elsewhere': 'Call ended.' }[info && info.reason] || 'Call ended.';
      set('callStatus', why);
      setTimeout(() => { if (vcall.ctl && vcall.ctl.state === 'ended') { scr.hidden = true; vcall.ctl = null; vcall.code = null; ['callRemote', 'callLocal'].forEach(id => { const v = $(id); if (v) v.srcObject = null; }); } }, 2200);
    }
  }
  function onAppCallSignal(msg) {
    if (!msg || msg.case_code !== state.activeCaseCode) return;
    if (msg.type === 'invite') {
      if (vcall.ctl && vcall.ctl.state !== 'ended' && vcall.ctl.state !== 'idle') { if (socket) socket.emit('call:signal', { case_code: msg.case_code, crew_token: crewTokenFor(msg.case_code), call_id: msg.call_id, type: 'busy', data: {} }); return; }
      appCall(msg.case_code).handle(msg); return;
    }
    if (vcall.ctl && msg.case_code === vcall.code) vcall.ctl.handle(msg);
  }
  on($('videoBtn'), 'click', () => {
    const code = state.activeCaseCode;
    if (state.demo) { toast('Demo mode — no ER to call'); return; }
    if (!code || !socket || !socket.connected) { toast('Not connected — try again in a moment'); return; }
    if (!win.RTCPeerConnection) { toast('This phone cannot make video calls'); return; }
    if (vcall.ctl && vcall.ctl.state !== 'ended') return;
    appCall(code).start();
  });
  on($('callAccept'), 'click', () => { if (vcall.ctl) vcall.ctl.accept(); });
  on($('callDecline'), 'click', () => { if (vcall.ctl) vcall.ctl.decline(); });
  on($('callEnd'), 'click', () => { if (vcall.ctl) vcall.ctl.hangup(); });
  on($('callMute'), 'click', e => { if (!vcall.ctl) return; const m = vcall.ctl.toggleMute(); const b = e.currentTarget; b.classList.toggle('is-on', m); const sp = b.querySelector('span'); if (sp) sp.textContent = m ? 'Unmute' : 'Mute'; });
  on($('callFlip'), 'click', () => { if (vcall.ctl) vcall.ctl.switchCamera(); });
  on($('corShareBtn'), 'click', async () => {
    if (!corridor.url) return;
    try {
      if (win.navigator && win.navigator.share) { await win.navigator.share({ title: 'Green corridor', text: corridor.text }); return; }
    } catch (_) { return; }
    win.location.href = 'sms:?body=' + encodeURIComponent(corridor.text);
  });
  on($('corCopyBtn'), 'click', async () => {
    if (!corridor.url) return;
    try { await win.navigator.clipboard.writeText(corridor.text); toast('Link copied'); } catch (_) { toast(corridor.url); }
  });

  on($('tripRecenter'), 'click', () => {
    nav.userAt = 0;
    const here = hereFor(nav.data);
    if (nav.map && here) { try { nav.map.setView([here.lat, here.lng], 16, { animate: true }); } catch (_) {} }
  });

  /* A new case starts from nothing: no map, banner or notice from the last one. */
  function beginCase(code) {
    stopNav();
    stopSharingPosition();
    if (socket) { try { socket.disconnect(); } catch (_) {} socket = null; }
    paintTransfer(null);
    lastTransferAt = null;
    const banner = $('arrivedBanner'); if (banner) banner.hidden = true;
    caseBook.all().forEach(c => { if (c.fallback_active) caseBook.setStatus(c.case_code, c.status, { fallback_active: false }); });
    closeOverlay('fallbackOverlay');
    fallbackData = null;
    state.lastFix = null;
    state.extras = null; state.chatSeen = 0; state.deteriorationSeen = null;
    paintExtras();
  }

  /* ── Nobody accepted: the nearest government hospital ─────────────────
     Every hospital declined, or none answered in time, or none was in
     range. The crew is pointed at the nearest government hospital with an
     emergency department, by road — never one that already declined. */
  const fallbackAsked = {};
  let fallbackData = null;
  function hereNow() {
    if (state.lastFix) return state.lastFix;
    const l = state.location;
    return l && l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : null;
  }
  function fallbackNavData(body) {
    const h = body && body.hospital;
    return { hospital: h ? { name: h.name, phone: h.phone, lat: h.lat, lng: h.lng, source: 'directory' } : null,
      route: body ? body.route : null, from: body ? body.from : null, live: null, navigate_url: body ? body.navigate_url : null };
  }
  function fallbackMeta(h) {
    const bits = [];
    if (h.drive_minutes != null) bits.push('about ' + h.drive_minutes + ' min by road');
    bits.push((h.road_km != null ? h.road_km : Number(h.distance_km).toFixed(1)) + ' km');
    if (h.district) bits.push(h.district);
    return bits.join(' · ');
  }
  function paintFallback(body, status, phase, message) {
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
    const notified = Number(status && status.hospitals_notified) || 0;
    if (status && status.status === 'REJECTED') { setT('fbTitle', 'No hospital accepted'); setT('fbSub', 'Every hospital you alerted declined this case.'); }
    else if (notified === 0) { setT('fbTitle', 'No GoldenHour hospital in range'); setT('fbSub', 'No hospital on GoldenHour was inside your radius.'); }
    else { setT('fbTitle', 'No hospital answered in time'); setT('fbSub', 'None of the ' + notified + ' hospitals you alerted accepted before the alert ran out.'); }
    const h = body && body.hospital;
    show('fbBest', !!h); show('fbGoBtn', !!h); show('fbMapsBtn', !!h); show('fbCallBtn', !!(h && h.phone));
    show('fbRetryBtn', phase === 'error');
    const empty = $('fbEmpty');
    if (empty) {
      empty.hidden = !!h;
      empty.textContent = phase === 'loading' ? 'Finding the nearest government hospital…'
        : phase === 'error' ? (message || 'Could not find a hospital. Check the signal and try again.')
        : (body && body.message) || 'No government emergency hospital found nearby. Call 108 control for a destination.';
    }
    if (h) {
      setT('fbName', h.name);
      setT('fbMeta', fallbackMeta(h));
      const maps = $('fbMapsBtn'); if (maps) maps.setAttribute('href', mapsUrl(h.lat, h.lng));
      const call = $('fbCallBtn'); if (call && h.phone) call.setAttribute('href', 'tel:' + String(h.phone).split(/[,/]/)[0].replace(/[^\d+]/g, ''));
    }
    const alts = $('fbAlts');
    const list = (body && body.alternatives) || [];
    if (alts) {
      alts.hidden = !list.length;
      alts.innerHTML = list.length ? '<span class="fb-alts-head">Other government hospitals</span>' + list.map((a, i) =>
        '<div class="fb-alt"><span><b>' + escapeHtml(a.name) + '</b><small>' + escapeHtml(fallbackMeta(a)) + '</small></span>' +
        '<button type="button" class="btn-secondary btn-sm" data-fb-alt="' + i + '">Go here</button></div>').join('') : '';
    }
    const declined = body ? Number(body.declined) || 0 : 0;
    setT('fbNote', declined ? 'The ' + declined + ' hospital' + (declined === 1 ? '' : 's') + ' that declined ' + (declined === 1 ? 'is' : 'are') + ' not shown.' : 'Hospitals already alerted are not shown.');
  }
  async function offerFallback(code, status) {
    const entry = caseBook.get(code);
    if (state.demo || !code || fallbackAsked[code] || (entry && (entry.fallback_active || entry.fallback_reached_at))) return;
    fallbackAsked[code] = status;
    paintFallback(null, status, 'loading');
    closeOverlay('successOverlay');
    openOverlay('fallbackOverlay');
    if (win.navigator && win.navigator.vibrate) { try { win.navigator.vibrate([300, 120, 300]); } catch (_) {} }
    try {
      const body = await fetchFallback(fetcher, env.apiRoot, code, crewTokenFor(code), hereNow(), null);
      if (state.activeCaseCode !== code) return;
      fallbackData = { code, body };
      paintFallback(body, status);
    } catch (e) {
      paintFallback(null, status, 'error', e && e.network ? 'No signal — could not look up a hospital. Try again in a moment.' : e && e.message);
    }
  }
  on($('fbRetryBtn'), 'click', () => {
    const code = state.activeCaseCode; const status = fallbackAsked[code];
    if (!code || !status) return;
    fallbackAsked[code] = null;
    offerFallback(code, status);
  });
  function startFallbackTrip(h) {
    const code = fallbackData && fallbackData.code;
    const entry = code && caseBook.get(code);
    if (!entry || !h) return;
    caseBook.setStatus(code, entry.status, { fallback_active: true, fallback: {
      hospital_id: h.hospital_id, name: h.name, phone: h.phone || null, lat: h.lat, lng: h.lng,
      distance_km: h.distance_km, drive_minutes: h.drive_minutes, district: h.district || null } });
    closeOverlay('fallbackOverlay');
    const seed = fallbackData.body && fallbackData.body.hospital && fallbackData.body.hospital.hospital_id === h.hospital_id ? fallbackData.body : null;
    startFallbackNav(code, caseBook.get(code).fallback, seed);
    syncTrip();
    renderHome();
    toast('Directions to ' + h.name);
  }
  on($('fbGoBtn'), 'click', () => startFallbackTrip(fallbackData && fallbackData.body && fallbackData.body.hospital));
  on($('fbAlts'), 'click', e => {
    const b = e.target.closest('[data-fb-alt]'); if (!b || !fallbackData) return;
    startFallbackTrip((fallbackData.body.alternatives || [])[Number(b.getAttribute('data-fb-alt'))]);
  });
  on($('fallbackAltBtn'), 'click', () => {
    const cur = caseBook.current();
    if (!cur || !cur.fallback_active) return;
    if (!fallbackData || fallbackData.code !== cur.case_code) {
      fallbackData = { code: cur.case_code, body: { hospital: null, alternatives: [] } };
      paintFallback(null, { status: cur.status, hospitals_notified: 1 }, 'loading');
      openOverlay('fallbackOverlay');
      fetchFallback(fetcher, env.apiRoot, cur.case_code, crewTokenFor(cur.case_code), hereNow(), null)
        .then(body => { fallbackData = { code: cur.case_code, body }; paintFallback(body, { status: cur.status, hospitals_notified: 1 }); })
        .catch(e => paintFallback(null, { status: cur.status, hospitals_notified: 1 }, 'error', e && e.message));
      return;
    }
    paintFallback(fallbackData.body, { status: cur.status, hospitals_notified: 1 });
    openOverlay('fallbackOverlay');
  });
  function startFallbackNav(code, h, seedBody) {
    if (state.demo || !code || !h) return;
    stopNav(true);
    nav.code = code; nav.mode = 'fallback'; nav.hospitalId = h.hospital_id;
    nav.data = seedBody ? fallbackNavData(seedBody)
      : { hospital: { name: h.name, phone: h.phone, lat: h.lat, lng: h.lng, source: 'directory' }, route: null, from: hereNow(), live: null };
    const card = $('navCard'); if (card) card.hidden = false;
    paintNav();
    if (!seedBody || !seedBody.route) refreshNav();
    nav.timer = setInterval(refreshNav, 15000);
    startTripWatch();
  }
  function endFallbackTrip() {
    const cur = caseBook.current();
    if (!cur || !cur.fallback_active) return;
    caseBook.setStatus(cur.case_code, cur.status, { fallback_active: false, fallback_reached_at: new Date().toISOString() });
    stopNav();
    syncTrip();
    renderHome();
    toast('Trip ended at ' + ((cur.fallback && cur.fallback.name) || 'the hospital'));
  }
  /* Position for the map when no hospital is following the ambulance. */
  let tripWatch = null;
  function startTripWatch() {
    if (tripWatch != null || state.demo) return;
    const geo = win.navigator && win.navigator.geolocation;
    try {
      tripWatch = watchPosition({ native: isCapacitorRuntime(win), plugin: Geolocation, geolocation: geo,
        onPosition: pos => {
          const c0 = pos && pos.coords;
          if (c0 && Number.isFinite(c0.latitude) && Number.isFinite(c0.longitude)) {
            state.lastFix = { lat: c0.latitude, lng: c0.longitude, accuracy: c0.accuracy, at: Date.now() };
            paintNavPosition();
          }
        },
        onError: () => {},
      });
    } catch (_) { tripWatch = null; }
  }
  function stopTripWatch() {
    if (tripWatch != null) { try { tripWatch(); } catch (_) {} tripWatch = null; }
  }

  /* ── Divert ─────────────────────────────────────────────────────────── */
  let divertReason = 'condition';
  on($('divertBtn'), 'click', () => {
    if (tripMode() !== 'case') return;
    const st = $('divertStatus'); if (st) st.textContent = '';
    openOverlay('divertOverlay');
  });
  on($('divertReasons'), 'click', e => {
    const b = e.target.closest('[data-reason]'); if (!b) return;
    divertReason = b.getAttribute('data-reason');
    pickIn('divertReasons', 'data-reason', divertReason);
  });
  on($('divertSendBtn'), 'click', async () => {
    const st = $('divertStatus');
    const cur = caseBook.current();
    const code = state.activeCaseCode || (cur && cur.case_code);
    if (!code || tripMode() !== 'case') { closeOverlay('divertOverlay'); return; }
    const note = ($('divertNote') && $('divertNote').value || '').trim();
    if (divertReason === 'other' && !note) { if (st) st.textContent = 'Add a short note so the next hospital knows why.'; return; }
    if (state.demo) { if (st) st.textContent = 'Demo mode — nothing was sent.'; return; }
    const name = (cur && cur.accepted_by) || 'The hospital';
    if (win.confirm && !win.confirm(name + ' will be told you are not coming, and the case goes to other hospitals nearby. Divert?')) return;
    const btn = $('divertSendBtn'); if (btn) btn.disabled = true;
    if (st) st.textContent = 'Sending…';
    try {
      const body = await sendDivert(fetcher, env.apiRoot, code, crewTokenFor(code), divertReason, note);
      closeOverlay('divertOverlay');
      if ($('divertNote')) $('divertNote').value = '';
      applyStatus(body);
      const n = (body.offered_to || []).length;
      const info = $('broadcastInfo');
      if (info) info.textContent = 'Diverted. Offered to ' + n + ' hospital' + (n === 1 ? '' : 's') + ' nearby.';
      openOverlay('successOverlay');
      toast('Diverting — waiting for another hospital');
    } catch (e) {
      if (st) st.textContent = e && e.network ? 'No signal — not sent. ' + name + ' still expects you.' : (e && e.message) || 'The divert was refused.';
    } finally { if (btn) btn.disabled = false; }
  });

  /* ── Status polling ──────────────────────────────────────────────────── */

  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
    if (socket) { try { socket.disconnect(); } catch (_) {} socket = null; }
    if (geoWatch != null) {
      try { geoWatch(); } catch (_) {}
      geoWatch = null;
    }
  }

  function startPolling(caseCode) {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    let stopped = false;

    const tick = async () => {
      if (stopped || caseCode !== state.activeCaseCode) return;
      try {
        const body = await transport.status(caseCode, crewTokenFor(caseCode));
        applyStatus(body);
        if (body.status === 'ARRIVED' || body.status === 'EXPIRED' ||
            body.status === 'REJECTED' || body.status === 'CANCELLED') {
          stopped = true;
          return;
        }
      } catch (err) {
        /* A dropped poll is not an event worth shouting about — but a case
           the server no longer knows must not hold the crew on the trip. */
        if (err && err.status === 404 && caseCode === state.activeCaseCode) {
          stopped = true;
          caseBook.setStatus(caseCode, 'CANCELLED', { fallback_active: false });
          stopSharingPosition(); stopNav(); syncTrip(); renderHome();
          toast('This case is no longer on the server — the trip has ended');
          return;
        }
      }
      if (!stopped) pollTimer = setTimeout(tick, pollMs());
    };
    pollTimer = setTimeout(tick, pollMs());
  }

  function applyStatus(body) {
    if (!body) return;
    /* A late answer about an earlier case must not repaint this one. */
    if (body.id && state.activeCaseCode && body.id !== state.activeCaseCode) return;
    if (body.extras) takeExtras(body.extras);
    const before = state.activeCaseCode ? (caseBook.get(state.activeCaseCode) || {}).status : null;
    updateStatusChip(body);
    if (state.activeCaseCode) {
      /* Only fields the server actually reported. Object.assign happily
         writes an `undefined` value over a real one, which is how the crew's
         own typed ETA was being erased the moment the first status arrived. */
      const extra = {};
      const acceptedBy = (body.accepted_hospital && body.accepted_hospital.name) || body.accepted_by;
      if (acceptedBy) extra.accepted_by = acceptedBy;
      if (body.live_eta_minutes != null) extra.eta_minutes = body.live_eta_minutes;
      if (body.eta_source) extra.eta_source = body.eta_source;
      if (body.status === 'ARRIVED') extra.arrived_at = body.arrived_at || new Date().toISOString();
      caseBook.setStatus(state.activeCaseCode, body.status, extra);
    }
    if (body.status === 'ACCEPTED') { startSharingPosition(body); startNav(state.activeCaseCode); }
    /* Transferred: no destination until another hospital accepts. */
    if (body.status === 'PENDING' && body.transfer) { stopSharingPosition(); stopNav(); }
    if (['ARRIVED', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(body.status)) { stopSharingPosition(); if (nav.mode !== 'fallback') stopNav(); }
    if (body.status === 'ACCEPTED') paintTracking(body);
    if (body.status === 'ARRIVED') {
      const banner = $('arrivedBanner');
      if (banner) banner.hidden = false;
      stopSharingPosition();
    }
    renderHome();
    syncTrip();
    if (body.status === 'PENDING' && body.transfer && before === 'ACCEPTED') notifyIfAway('The hospital stepped back', 'Waiting for another hospital to accept. Open GoldenHour.');
    if ((body.status === 'REJECTED' || body.status === 'EXPIRED') && before !== body.status) notifyIfAway('No hospital accepted', 'Open GoldenHour for the nearest government hospital.');
    if (body.status === 'ACCEPTED' && before !== 'ACCEPTED') {
      const who = (body.accepted_hospital && body.accepted_hospital.name) || body.accepted_by || 'A hospital';
      notifyIfAway(who + ' accepted', 'They are expecting you. Open GoldenHour for directions.');
      toast(who + ' accepted — directions started');
      if (win.navigator && win.navigator.vibrate) { try { win.navigator.vibrate([200, 80, 200]); } catch (_) {} }
    }
    if ((body.status === 'REJECTED' || body.status === 'EXPIRED') && state.activeCaseCode) offerFallback(state.activeCaseCode, body);
  }

  /* ── Realtime + position sharing ─────────────────────────────────────── */

  /* The crew token for a case this phone created (kept in the case book so
     it survives an app restart). Every crew action on the case carries it. */
  function crewTokenFor(caseCode) {
    const entry = caseBook.get(caseCode);
    return (entry && entry.crew_token) || state.crewTokens[caseCode] || null;
  }

  function followCase(caseCode) {
    if (socket) { try { socket.disconnect(); } catch (_) {} socket = null; }
    if (state.demo || !env.realtime || !win.io) return;
    try {
      socket = win.io(env.serverBase || undefined, { transports: ['websocket', 'polling'] });
    } catch (_) { socket = null; return; }
    socket.on('connect', () => socket.emit('case:follow', { case_code: caseCode, crew_token: crewTokenFor(caseCode) }));
    socket.on('case:status', body => applyStatus(normaliseStatus(body)));
    socket.on('case:extras', body => { if (body && body.case_code === state.activeCaseCode) takeExtras(body.extras, true); });
    socket.on('case:position', body => paintTracking(body));
    socket.on('call:signal', msg => onAppCallSignal(msg));
    socket.on('disconnect', () => { const t = $('trackingText'); if (t) t.textContent = 'Disconnected — hospital is not receiving location updates'; });
    socket.on('patient:updated', () => {
      const t = $('updateTicker');
      if (!t) return;
      t.textContent = 'Patient details updated';
      setTimeout(() => { t.textContent = ''; }, 2400);
    });
  }
  function normaliseStatus(body) { return body || {}; }

  function startSharingPosition(body) {
    const tracking = $('activeTracking');
    if (tracking) tracking.hidden = false;
    if (state.demo || geoWatch != null) return;
    const geo = win.navigator && win.navigator.geolocation;
    const code = state.activeCaseCode;
    const text = $('trackingText');
    if (text) text.textContent = 'Waiting for GPS…';
    let lastSent = 0, inFlight = false;
    const native = isCapacitorRuntime(win);
    const accepted = (caseBook.get(code) || {}).accepted_by;
    prepareNotifications(native);
    geoWatch = watchPosition({ native, plugin: Geolocation, geolocation: geo,
      background: native ? BackgroundGeolocation : null,
      backgroundText: { title: 'GoldenHour is sharing your location', message: (accepted ? accepted + ' is' : 'The hospital is') + ' following the ambulance. Tap to open.' },
      onMode: m => { state.trackingMode = m; },
      onPosition: pos => {
        if (state.activeCaseCode !== code || (caseBook.get(code) || {}).status !== 'ACCEPTED') return;
        const c0 = pos && pos.coords;
        if (c0 && Number.isFinite(c0.latitude) && Number.isFinite(c0.longitude)) {
          state.lastFix = { lat: c0.latitude, lng: c0.longitude, accuracy: c0.accuracy, at: Date.now() };
          paintNavPosition();
        }
        const now = Date.now();
        if (inFlight || now - lastSent < 10000) return;
        const checked = fixFromPosition(pos, now);
        if (!checked.ok) { if (text) text.textContent = describeShare(checked); return; }
        lastSent = now; inFlight = true;
        /* Socket first, HTTP if the socket is down or the acknowledgement is
           lost — the hospital's map must not depend on one connection. */
        /* In the background the WebView's own network is throttled after a few
           minutes; native HTTP is not, so a hidden app reports that way. */
        const away = native && win.document && win.document.visibilityState === 'hidden';
        sharePosition({ socket: away ? null : socket, fetch: away ? nativeFetch : (win.fetch && win.fetch.bind(win)), apiRoot: env.apiRoot,
          caseCode: code, crewToken: crewTokenFor(code), fix: checked.fix }).then(result => {
          inFlight = false;
          if (state.activeCaseCode !== code || (caseBook.get(code) || {}).status !== 'ACCEPTED') return;
          state.lastShare = result;
          if (text) text.textContent = describeShare(result);
        });
      },
      onError: err => { if (text) text.textContent = 'GPS unavailable — allow location and notifications for GoldenHour, then tap Retry GPS'; },
    });
  }

  on($('retryTrackingBtn'), 'click', () => {
    if ((caseBook.get(state.activeCaseCode) || {}).status !== 'ACCEPTED') return;
    stopSharingPosition();
    startSharingPosition({});
  });

  function stopSharingPosition() {
    const tracking = $('activeTracking');
    if (tracking) tracking.hidden = true;
    if (geoWatch != null) {
      try { geoWatch(); } catch (_) {}
      geoWatch = null;
    }
  }

  function paintTracking(body) {
    const text = $('trackingText');
    const eta = $('activeEta');
    if (body && eta) {
      if (body.live_eta_minutes != null) eta.textContent = body.live_eta_minutes + ' min';
      else if (body.est_eta_minutes != null) eta.textContent = '≈ ' + body.est_eta_minutes + ' min';
    }
    if (!text || !body) return;
    if (body.eta_source === 'stale') { text.textContent = 'Location is stale — hospital is waiting for a fresh GPS fix'; if (eta) eta.textContent = 'Unavailable'; return; }
    if (!socket || !socket.connected) {
      /* The HTTP fallback may still be getting fixes through. */
      text.textContent = state.lastShare && state.lastShare.success ? describeShare(state.lastShare) : 'Disconnected — hospital is not receiving location updates';
      return;
    }
    if (!body.position_at && !body.at) return;
    text.textContent = ['stalled', 'stationary'].includes(body.eta_source)
      ? 'Not moving — tell the hospital if you are delayed'
      : (body.approximate ? 'Sharing an approximate location (GPS is rough here)' : 'Sharing location with the accepting hospital') +
        (body.live_eta_minutes != null ? ' · ' + body.live_eta_minutes + ' min out' : body.est_eta_minutes != null ? ' · about ' + body.est_eta_minutes + ' min out' : '');
  }

  /* Report delay: pick a reason and roughly how long, then tell the
     hospital. Success is shown only after the server confirms it reached
     the accepting hospital's board — never before. */
  const delayChoice = { reason: 'traffic', minutes: 10 };
  function pickIn(containerId, attr, value) {
    const c = $(containerId); if (!c) return;
    c.querySelectorAll('[' + attr + ']').forEach(b => b.setAttribute('aria-checked', b.getAttribute(attr) === String(value) ? 'true' : 'false'));
  }
  on($('delayedBtn'), 'click', () => {
    if (!state.activeCaseCode) { toast('No active case'); return; }
    if ((caseBook.get(state.activeCaseCode) || {}).status !== 'ACCEPTED') { toast('A delay can be reported once a hospital has accepted'); return; }
    const st = $('delayStatus'); if (st) st.textContent = '';
    openOverlay('delayOverlay');
  });
  on($('delayReasons'), 'click', e => {
    const b = e.target.closest('[data-reason]'); if (!b) return;
    delayChoice.reason = b.getAttribute('data-reason'); pickIn('delayReasons', 'data-reason', delayChoice.reason);
  });
  on($('delayMinutes'), 'click', e => {
    const b = e.target.closest('[data-minutes]'); if (!b) return;
    const v = b.getAttribute('data-minutes'); delayChoice.minutes = v === '' ? null : Number(v);
    pickIn('delayMinutes', 'data-minutes', v);
  });
  on($('delaySendBtn'), 'click', () => {
    const st = $('delayStatus');
    if (state.demo) { if (st) st.textContent = 'Demo mode — nothing was sent.'; setTimeout(() => closeOverlay('delayOverlay'), 800); return; }
    if (!socket || !socket.connected) { if (st) st.textContent = 'Not connected — the hospital has NOT been told. Call them if you can.'; return; }
    const btn = $('delaySendBtn'); if (btn) btn.disabled = true;
    if (st) st.textContent = 'Sending…';
    let answered = false;
    const timer = setTimeout(() => { if (!answered && st) st.textContent = 'No confirmation yet — the hospital may not have been told.'; if (btn) btn.disabled = false; }, 6000);
    socket.emit('ambulance:delayed', { case_code: state.activeCaseCode, crew_token: crewTokenFor(state.activeCaseCode),
      reason: delayChoice.reason, extra_minutes: delayChoice.minutes }, ack => {
      answered = true; clearTimeout(timer); if (btn) btn.disabled = false;
      if (ack && ack.success) { toast('The hospital has been told you are delayed'); closeOverlay('delayOverlay'); }
      else if (st) st.textContent = (ack && ack.message) || 'The server did not accept the delay report.';
    });
  });

  /* ── Arrived ─────────────────────────────────────────────────────────── */

  let arrivalInFlight = false;
  on($('arrivedBtn'), 'click', async () => {
    if (tripMode() === 'fallback') {
      const fb = (caseBook.current() || {}).fallback || {};
      if (win.confirm && !win.confirm('Reached ' + (fb.name || 'the hospital') + '? This ends the trip.')) return;
      endFallbackTrip();
      return;
    }
    if (!state.activeCaseCode || arrivalInFlight) return;
    const entry = caseBook.get(state.activeCaseCode);
    if (entry && entry.status === 'ARRIVED') { toast('Arrival is already recorded'); return; }
    if (win.confirm && !win.confirm('Record arrival and close this case?')) return;

    arrivalInFlight = true;
    try {
      if (!state.demo) await recordArrival({ socket, fetch: win.fetch && win.fetch.bind(win), apiRoot: env.apiRoot, caseCode: state.activeCaseCode, crewToken: crewTokenFor(state.activeCaseCode) });
      stopSharingPosition();
      caseBook.setStatus(state.activeCaseCode, 'ARRIVED', { arrived_at: new Date().toISOString() });
      updateStatusChip({ status: 'ARRIVED', accepted_by: (caseBook.get(state.activeCaseCode) || {}).accepted_by });
      const banner = $('arrivedBanner');
      if (banner) banner.hidden = false;
      toast('Arrival recorded');
      renderHome();
      syncTrip();
    } catch (err) {
      toast('Arrival could not be recorded — try again');
    } finally {
      arrivalInFlight = false;
    }
  });

  /* ── Edit patient in transit ─────────────────────────────────────────── */

  on($('editPatientBtn'), 'click', () => {
    if (!state.activeCaseCode) { toast('No active case to update'); return; }
    const p = state.lastPayload || {};
    const v = (p.vitals || {});
    const setVal = (id, value) => { const el = $(id); if (el) el.value = value == null ? '' : String(value); };
    /* Seeded from the band the stored age falls in, so re-saving without
       touching it cannot silently change the patient's age group. */
    paintAgeBands('editAgeChips', describeAgeBand(p.age).id);
    paintRadio('editGender', 'data-value', p.gender || 'U');
    paintRadio('editConsciousness', 'data-value', p.consciousness);
    paintChipRow('editBloodRow', 'data-blood', p.blood_group);
    setVal('editSys', v.systolic_bp); setVal('editDia', v.diastolic_bp);
    setVal('editHr', v.heart_rate); setVal('editRr', v.resp_rate);
    setVal('editSpo2', v.spo2); setVal('editGlc', v.glucose);
    setVal('editNotes', p.notes);
    const status = $('editStatus');
    if (status) status.textContent = '';
    openOverlay('editOverlay');
  });
  on($('editCancelBtn'), 'click', () => closeOverlay('editOverlay'));

  on($('editAgeChips'), 'click', e => {
    const b = e.target.closest('.band');
    if (b) paintAgeBands('editAgeChips', b.dataset.ageBand);
  });

  function paintRadio(containerId, attr, value) {
    const c = $(containerId);
    if (!c) return;
    c.querySelectorAll('[' + attr + ']').forEach(x => {
      const isOn = value != null && x.getAttribute(attr) === String(value);
      x.classList.toggle('is-on', isOn);
      if (x.hasAttribute('role')) x.setAttribute('aria-checked', isOn ? 'true' : 'false');
    });
  }
  function paintChipRow(containerId, attr, value) {
    const c = $(containerId);
    if (!c) return;
    c.querySelectorAll('[' + attr + ']').forEach(x => {
      x.classList.toggle('is-on', value != null && x.getAttribute(attr) === String(value));
    });
  }

  on($('editSaveBtn'), 'click', () => {
    const status = $('editStatus');
    if (!state.activeCaseCode) { if (status) status.textContent = 'No active case.'; return; }
    const selected = sel => { const el = doc.querySelector(sel); return el ? el : null; };
    const genderEl = selected('#editGender .seg-btn.is-on');
    const bloodEl = selected('#editBloodRow .chip.is-on');
    const consciousEl = selected('#editConsciousness .level.is-on');

    const bandEl = selected('#editAgeChips .band.is-on');
    const band = bandEl ? ageBandById(bandEl.dataset.ageBand) : null;

    const patch = {
      /* `null` is a real choice here — it is what "Unknown" means — so the
         key is sent whenever a band is selected, including that one. */
      age: band ? (band.id === 'unknown' ? null : describeAgeBand((state.lastPayload || {}).age).id === band.id
        ? (state.lastPayload || {}).age : band.value) : undefined,
      gender: genderEl ? genderEl.dataset.value : undefined,
      blood_group: bloodEl ? bloodEl.dataset.blood : undefined,
      consciousness: consciousEl ? consciousEl.dataset.value : undefined,
      vitals: {
        systolic_bp: toNumberOrNull($('editSys').value),
        diastolic_bp: toNumberOrNull($('editDia').value),
        heart_rate: toNumberOrNull($('editHr').value),
        resp_rate: toNumberOrNull($('editRr').value),
        spo2: toNumberOrNull($('editSpo2').value),
        glucose: toNumberOrNull($('editGlc').value),
      },
      notes: toTextOrNull($('editNotes').value),
    };
    Object.keys(patch).forEach(k => { if (patch[k] === undefined) delete patch[k]; });

    if (state.demo) {
      applyLocalPatch(patch);
      if (status) status.textContent = 'Saved on this device (demo mode).';
      setTimeout(() => closeOverlay('editOverlay'), 700);
      return;
    }
    if (!socket || !socket.connected) {
      if (status) status.textContent = 'Not connected — the hospital has not seen this change. It will need resending.';
      return;
    }
    if (status) status.textContent = 'Sending…';
    socket.emit('patient:update', { case_code: state.activeCaseCode, crew_token: crewTokenFor(state.activeCaseCode), patient: patch }, body => {
      if (body && body.success) {
        applyLocalPatch(patch);
        if (status) status.textContent = 'Saved. The hospital has it.';
        setTimeout(() => closeOverlay('editOverlay'), 700);
      } else if (status) {
        status.textContent = (body && body.message) || 'The server refused this update.';
      }
    });
  });

  function applyLocalPatch(patch) {
    if (!state.lastPayload) return;
    if ('age' in patch) state.lastPayload.age = patch.age;
    if ('gender' in patch) state.lastPayload.gender = patch.gender;
    if ('blood_group' in patch) state.lastPayload.blood_group = patch.blood_group;
    if ('consciousness' in patch) state.lastPayload.consciousness = patch.consciousness;
    if ('notes' in patch) state.lastPayload.notes = patch.notes;
    if (patch.vitals) state.lastPayload.vitals = Object.assign({}, state.lastPayload.vitals, patch.vitals);
    if (state.activeCaseCode) {
      caseBook.record({
        case_code: state.activeCaseCode,
        age: state.lastPayload.age,
        gender: state.lastPayload.gender,
      });
    }
    renderHome();
  }

  /* ── Outbox ──────────────────────────────────────────────────────────── */

  function renderOutbox() {
    const pill = $('outboxPill');
    const text = $('outboxText');
    const list = $('outboxList');
    const count = outbox.count();
    if (pill) pill.hidden = count === 0;
    if (text) text.textContent = count + ' case' + (count === 1 ? '' : 's') + ' queued';
    if (list) {
      list.textContent = '';
      outbox.all().forEach(entry => {
        const row = doc.createElement('div');
        row.className = 'recent-row';
        const main = doc.createElement('div');
        main.className = 'recent-main';
        const title = doc.createElement('span');
        title.className = 'recent-title';
        title.textContent = 'Queued case';
        const meta = doc.createElement('span');
        meta.className = 'recent-meta';
        meta.textContent = describeWhen(entry.created_at) +
          (entry.attempts ? ' · ' + entry.attempts + ' attempt' + (entry.attempts === 1 ? '' : 's') : '') +
          (entry.photos_dropped ? ' · photos dropped to fit' : '');
        main.appendChild(title); main.appendChild(meta);
        const status = doc.createElement('span');
        status.className = 'recent-status tone-caution';
        status.textContent = 'Queued';
        row.appendChild(main); row.appendChild(status);
        list.appendChild(row);
      });
    }
    if (count === 0) { const o = $('outboxOverlay'); if (o) o.hidden = true; }
  }

  async function flushOutbox() {
    if (outbox.isEmpty() || state.demo) return;
    const stale = outbox.stale();
    if (stale.length) {
      const info = $('outboxInfo');
      if (info) {
        info.textContent = stale.length + ' queued case' + (stale.length === 1 ? ' has' : 's have') +
          ' been waiting over 15 minutes. The patient may already be at a hospital — send or discard deliberately.';
      }
      if ($('outboxOverlay')) $('outboxOverlay').hidden = false;
    }
    try {
      const result = await outbox.flush((payload, id) => transport.broadcast(payload, id));
      if (result.sent.length) {
        toast(result.sent.length + ' queued case' + (result.sent.length === 1 ? '' : 's') + ' sent');
        setNetPill('live');
        const last = result.sent[result.sent.length - 1];
        result.sent.forEach(x => { if (x.entry && x.entry.id) caseBook.remove(x.entry.id); });
        beginCase(last.response.id);
        state.activeCaseCode = last.response.id;
        state.lastResponse = last.response;
        recordCase(last.response, last.entry.payload, 'PENDING');
        startPolling(last.response.id);
        followCase(last.response.id);
        /* Show the case that just went out, unless the crew has already begun
           the next patient: then it waits on the Home screen. */
        const busy = state.view === 'new' && (state.selected.caseTypeId !== null || state.touched.age || state.touched.gender);
        if (!busy) { if (state.view === 'new') showView('home'); closeOverlay('outboxOverlay'); openSuccess(last.response, last.entry.payload); }
      }
    } catch (_) { /* still no signal */ }
    renderOutbox();
    renderHome();
  }

  /* ── Case book / home ────────────────────────────────────────────────── */

  function recordCase(res, payload, status) {
    if (res && res.id && state.caseFamilyPhone !== undefined) { const fp = state.caseFamilyPhone; state.caseFamilyPhone = undefined; setTimeout(() => { if (fp) caseBook.setStatus(res.id, (caseBook.get(res.id) || {}).status || status, { family_phone: fp }); }, 0); }
    const type = state.caseTypes.find(t => Number(t.id) === Number(payload.case_type_id));
    if (res.crew_token) state.crewTokens[res.id] = res.crew_token;
    caseBook.record(Object.assign({
      case_code: res.id,
      case_label: type ? (type.short || type.label) : 'Case',
      age: payload.age,
      gender: payload.gender,
      status,
      eta_minutes: payload.eta_minutes,
    }, res.crew_token ? { crew_token: res.crew_token } : {}));
    renderHome();
  }

  function renderHome() {
    const active = caseBook.current();
    const box = $('activeCaseBox');
    const quickActive = $('quickActiveSub');
    const quickRecent = $('quickRecentSub');
    const all = caseBook.all();

    if (quickRecent) {
      quickRecent.textContent = all.length
        ? all.length + ' case' + (all.length === 1 ? '' : 's') + ' on this device.'
        : 'Nothing yet this shift.';
    }

    if (!active) {
      if (box) box.hidden = true;
      if (quickActive) quickActive.textContent = 'No case is running.';
    } else {
      if (box) box.hidden = false;
      if (quickActive) quickActive.textContent = active.case_label + ' · ' + (STATUS_TEXT[active.status] || active.status);
      const p = state.lastPayload || {};
      const v = p.vitals || {};
      const set = (id, value) => { const el = $(id); if (el) el.textContent = (value === null || value === undefined || value === '') ? '—' : String(value); };
      set('activeCaseCode', active.case_code);
      set('activePatientName', active.case_label);
      set('activeAgeBand', ageBandLabel(active.age));
      set('activeGenderLabel', ({ M: 'Male', F: 'Female', O: 'Other', U: 'Unknown' })[active.gender] || 'Unknown');
      set('activeBlood', p.blood_group);
      set('activeCondition', p.consciousness);
      set('activeHr', v.heart_rate);
      set('activeBp', (v.systolic_bp || '—') + '/' + (v.diastolic_bp || '—'));
      set('activeSpo2', v.spo2);
      set('activeStatusText', STATUS_TEXT[active.status] || active.status);
      const navEta = nav.data && nav.code === active.case_code && $('navEta') ? $('navEta').textContent : '';
      set('activeEta', /\d/.test(navEta) ? navEta : active.eta_minutes != null ? active.eta_minutes + ' min' : '— min');
      set('activeFacility', active.accepted_by || 'Waiting for a hospital');
      const notes = $('activeNotes');
      if (notes) notes.textContent = p.notes || 'No additional notes';
      const arrived = active.status === 'ARRIVED';
      const accepted = active.status === 'ACCEPTED';
      const arrivedBtn = $('arrivedBtn');
      if (arrivedBtn) { arrivedBtn.disabled = !accepted; arrivedBtn.hidden = arrived; }
      const banner = $('arrivedBanner');
      if (banner) banner.hidden = !arrived;
      /* Once the case is closed, the transit controls are noise. */
      ['editPatientBtn', 'delayedBtn', 'continueCaseBtn', 'corridorBtn', 'videoBtn'].forEach(id => {
        const el = $(id); if (el) el.hidden = arrived;
      });
      /* Editing a patient and reporting a delay both need a hospital that has
         accepted — the server refuses either before that, and there is no
         point letting a crew fill in a form only to be told so afterwards. */
      ['editPatientBtn', 'delayedBtn', 'corridorBtn', 'videoBtn'].forEach(id => {
        const el = $(id);
        if (!el) return;
        el.disabled = !accepted;
        el.title = accepted ? '' : 'Available once a hospital accepts this case';
      });
    }
    paintHandover();
    renderRecentInto('homeRecentList', 4);
    paintTrip();
    paintFallbackReopen();
    if (typeof paintBleTrip === "function") { try { paintBleTrip(); } catch (_) {} }
  }
  /* v9.8: the government-hospital suggestion stays one tap away after the
     crew closes it (for two hours, until they head somewhere). */
  function lostCase() {
    const c = caseBook.all()[0];
    if (!c || ['REJECTED', 'EXPIRED'].indexOf(c.status) === -1 || c.fallback_active || c.fallback_reached_at) return null;
    return Date.now() - new Date(c.updated_at || c.created_at).getTime() < 2 * 3600 * 1000 ? c : null;
  }
  function paintFallbackReopen() {
    const b = $('fallbackReopen'); if (!b) return;
    const c = state.demo ? null : lostCase();
    b.hidden = !c;
    if (c) { const t = $('fallbackReopenText'); if (t) t.textContent = 'No hospital accepted ' + c.case_code + '. See the nearest government hospital.'; }
  }
  on($('fallbackReopen'), 'click', () => {
    const c = lostCase(); if (!c) return;
    state.activeCaseCode = c.case_code;
    fallbackAsked[c.case_code] = null;
    offerFallback(c.case_code, { status: c.status, hospitals_notified: 1 });
  });

  function renderRecentInto(containerId, limit) {
    const list = $(containerId);
    if (!list) return;
    const all = caseBook.all().slice(0, limit || 50);
    list.textContent = '';
    if (!all.length) {
      const p = doc.createElement('p');
      p.className = 'empty-note';
      p.textContent = 'Cases you send appear here.';
      list.appendChild(p);
      return;
    }
    all.forEach(entry => {
      const row = doc.createElement('div');
      row.className = 'recent-row';
      const main = doc.createElement('div');
      main.className = 'recent-main';
      const title = doc.createElement('span');
      title.className = 'recent-title';
      title.textContent = entry.case_label || 'Case';
      const meta = doc.createElement('span');
      meta.className = 'recent-meta';
      const sex = ({ M: 'Male', F: 'Female', O: 'Other' })[entry.gender] || 'Sex not recorded';
      meta.textContent = ageBandLabel(entry.age) + ' · ' + sex + ' · ' + describeWhen(entry.created_at);
      main.appendChild(title); main.appendChild(meta);
      if (entry.status === 'ARRIVED' && (entry.outcome_label || entry.handover_signed)) {
        const out = doc.createElement('span');
        out.className = 'recent-outcome';
        out.textContent = [entry.outcome_label ? 'ER: ' + entry.outcome_label : '', entry.handover_signed ? 'Handover signed' : ''].filter(Boolean).join(' · ');
        main.appendChild(out);
      }
      const status = doc.createElement('span');
      status.className = 'recent-status tone-' + (STATUS_TONE[entry.status] || 'muted');
      status.textContent = STATUS_TEXT[entry.status] || entry.status;
      row.appendChild(main); row.appendChild(status);
      list.appendChild(row);
    });
  }
  function renderCaseList() {
    renderRecentInto('caseList', 50);
    /* The ER records the outcome after the crew has left: ask about recent
       arrivals that have none yet (the ER can record it for 7 days). */
    if (state.demo) return;
    const weekAgo = Date.now() - 7 * 86400000;
    const due = caseBook.all().filter(c => c.status === 'ARRIVED' && !c.outcome_label && crewTokenFor(c.case_code) &&
      Date.parse(c.arrived_at || c.updated_at || c.created_at || 0) > weekAgo).slice(0, 8);
    if (!due.length) return;
    Promise.all(due.map(c => refreshClosed(c.case_code))).then(r => { if (r.some(Boolean)) renderRecentInto('caseList', 50); });
  }

  /* ── Settings ──────────────────────────────────────────────────────────
     Only things this build actually has: which unit this is, what the app is
     connected to and why, what is queued, and what is stored locally. No
     invented switches, and deliberately no colour theme. */

  function renderSettings() {
    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };

    set('setMode', state.demo ? 'Demo — nothing is sent' : 'Live');
    set('setBackend', env.serverBase || (state.demo ? 'Not configured' : (win.location && win.location.origin) || '—'));
    set('setRealtime', env.realtime ? (socket && socket.connected ? 'Connected' : 'Enabled') : 'Off');
    set('setModeWhy', capitalise(env.reason) + '.');

    const queued = outbox.count();
    set('setOutboxSummary', queued
      ? queued + ' case' + (queued === 1 ? '' : 's') + ' waiting to send.'
      : 'Nothing is waiting to send.');
    const openBtn = $('setOutboxBtn');
    if (openBtn) openBtn.disabled = queued === 0;

    set('setCaseCount', String(caseBook.all().length));
  }
  function capitalise(text) {
    const t = String(text || '');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }

  on($('setRecheckBtn'), 'click', async () => {
    if (state.demo) { toast('This build has no backend configured'); renderSettings(); return; }
    await loadCaseTypes();
    toast('Connection re-checked');
    renderSettings();
  });
  on($('setOutboxBtn'), 'click', () => { if (outbox.count()) openOverlay('outboxOverlay'); });
  on($('setClearCasesBtn'), 'click', () => {
    if (caseBook.active()) { toast('Finish or close the active case first'); return; }
    if (win.confirm && !win.confirm('Clear the case history stored on this device?')) return;
    caseBook.clear();
    renderHome(); renderCaseList(); renderSettings();
    toast('Local case history cleared');
  });

  /* ── Reset ───────────────────────────────────────────────────────────── */

  function resetForNewCase() {
    if (state.mci) { state.mci.triage = null; try { paintIncident(); } catch (_) {} }
    state.selected.caseTypeId = null;
    state.selected.category = null;
    state.selected.gender = 'U';
    state.selected.ageBand = 'unknown';
    state.touched = { age: false, gender: false };
    state.selected.bloodGroup = null;
    state.selected.consciousness = null;
    state.fastState = { face: false, arm: false, speech: false };
    state.needsTouched = false;
    state.images = [];
    state.imageTags = [];
    state.lastClientRequestId = null;
    state.fastEd = { armGrade: 1, speechGrade: 1, eye: 0, neglect: 0 };
    state.cardiac = { stemi: 'unknown', rosc: false, chestPain: false };
    state.trauma = { criteria: [] }; state.autoCrit = {};
    state.handover = { ago: null, treatment: [] };
    ['mechanism', 'injuries', 'burnsPct', 'familyPhone'].forEach(id => { const el = $(id); if (el) el.value = ''; });
    $$('#agoChips .chip, #treatChips .chip, #traumaChips .chip').forEach(c => c.classList.remove('is-on'));
    resetRadioGroup('armGrade', 'data-grade', '1'); resetRadioGroup('speechGrade', 'data-grade', '1');
    resetRadioGroup('eyeGrade', 'data-grade', '0'); resetRadioGroup('neglectGrade', 'data-grade', '0');
    resetRadioGroup('stemiSeg', 'data-yn', 'unknown'); resetRadioGroup('roscSeg', 'data-yn', 'no'); resetRadioGroup('cpainSeg', 'data-yn', 'no');
    ['cardiacSection', 'traumaSection'].forEach(id => { const el = $(id); if (el) el.hidden = true; });

    ['age', 'systolicBp', 'diastolicBp', 'heartRate', 'respRate', 'spo2', 'glucose', 'eta', 'onsetHours', 'notes']
      .forEach(id => { const el = $(id); if (el) el.value = ''; });
    setAgeBand('unknown', { touched: false });
    const sel = $('caseType');
    if (sel) sel.value = '';
    const count = $('notesCount');
    if (count) count.textContent = '0 / 160';

    $$('#quickCase .chip, #bloodChips .chip, #etaChips .chip, #onsetChips .chip')
      .forEach(c => c.classList.remove('is-on'));

    resetRadioGroup('genderSeg', 'data-value', 'U');
    resetRadioGroup('consciousnessGroup', 'data-value', null);
    ['fastFace', 'fastArm', 'fastSpeech'].forEach(id => resetRadioGroup(id, 'data-yn', 'no'));

    setRadius(15);
    const stroke = $('strokeSection');
    if (stroke) stroke.hidden = true;

    repaintAllVitals();
    renderPhotos();
    paintScreens();
    refreshNeeds();
    markAnswered();
    /* The ambulance has moved since the last case. Ask again. */
    locate();
    refreshSubmitHint();
  }

  function resetRadioGroup(containerId, attr, value) {
    const container = $(containerId);
    if (!container) return;
    container.querySelectorAll('[' + attr + ']').forEach(x => {
      const isOn = value !== null && x.getAttribute(attr) === value;
      x.classList.toggle('is-on', isOn);
      if (x.hasAttribute('role')) x.setAttribute('aria-checked', isOn ? 'true' : 'false');
    });
  }

  /* ── Chrome ──────────────────────────────────────────────────────────── */

  let toastTimer = null;
  function toast(message) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
  }

  function setNetPill(mode) {
    const pill = $('netPill');
    if (!pill) return;
    pill.className = 'pill ' + (mode === 'live' ? 'pill-good' : mode === 'demo' ? 'pill-caution' : 'pill-critical');
    pill.textContent = mode === 'live' ? 'Live' : mode === 'demo' ? 'Demo' : 'Offline';
  }

  /* ── Go ──────────────────────────────────────────────────────────────── */

  renderCaseTypes();
  renderAgeBands('ageChips');
  renderAgeBands('editAgeChips');
  setAgeBand('unknown', { touched: false });
  markAnswered();
  setRadius(15);
  repaintAllVitals();
  renderPhotos();
  refreshNeeds();
  renderOutbox();
  renderHome();
  if (!state.demo) auth = readAuth(storage);
  paintUnit();
  renderSettings();
  locate();
  refreshSubmitHint();
  showView('home');
  if (!state.demo && auth) startHeartbeat();

  /* v9.8 — the live clock, today's count, and the live-beds ticker */
  function tickClock() {
    const now = new Date();
    const c = $('topClock');
    if (c) c.innerHTML = '<b>' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</b><small>' + now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + '</small>';
  }
  function renderToday() {
    const now = new Date();
    const all = caseBook.all();
    const sent = all.filter(c => c.created_at && sameLocalDay(c.created_at, now) && c.status !== 'QUEUED');
    const delivered = all.filter(c => (c.status === 'ARRIVED' && sameLocalDay(c.arrived_at || c.updated_at, now)) || (c.fallback_reached_at && sameLocalDay(c.fallback_reached_at, now)))
      .sort((a, b) => String(b.arrived_at || b.fallback_reached_at || b.updated_at).localeCompare(String(a.arrived_at || a.fallback_reached_at || a.updated_at)));
    const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    setT('todayDate', now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
    setT('todayDelivered', String(delivered.length)); setT('todaySent', String(sent.length));
    const list = $('todayList');
    if (list) list.innerHTML = delivered.map(c => '<li><time>' + new Date(c.arrived_at || c.fallback_reached_at || c.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) +
      '</time><span><b>' + escapeHtml(c.case_label || 'Case') + '</b><small>' + escapeHtml((c.fallback && c.fallback_reached_at ? c.fallback.name : c.accepted_by) || 'Hospital') + ' · ' + escapeHtml(c.case_code) + '</small></span></li>').join('');
    const empty = $('todayEmpty'); if (empty) empty.hidden = delivered.length > 0;
  }
  tickClock(); renderToday();
  setInterval(() => { tickClock(); if (new Date().getSeconds() < 2) renderToday(); }, 1000);

  let capTimer = null, capData = null;
  function hereForTicker() { return state.lastFix || (state.location && state.location.lat != null ? { lat: state.location.lat, lng: state.location.lng } : null); }
  async function refreshTicker() {
    const bar = $('capTicker');
    if (!bar || state.demo || !auth) return;
    const here = hereForTicker();
    if (!here) return;
    try {
      const body = await fetchNearbyCapacity(fetcher, env.apiRoot, auth.token, here, 20);
      capData = body.hospitals || [];
      paintTicker();
    } catch (_) { /* keep the last list */ }
  }
  function paintTicker() {
    const bar = $('capTicker'), track = $('capTrack');
    if (!bar || !track || !capData) return;
    const onTrip = state.view === 'trip' || state.view === 'signin';
    bar.hidden = onTrip || !capData.length;
    const items = capData.map(h => '<span class="cap-item tone-' + tickerTone(h) + '"><i aria-hidden="true"></i>' + escapeHtml(tickerItem(h)) + '</span>').join('');
    track.innerHTML = items + items;     /* twice, so the scroll loops without a gap */
    track.style.setProperty('--cap-secs', Math.max(18, capData.length * 7) + 's');
    const list = $('capList');
    if (list) list.innerHTML = capData.map(h => '<li class="cap-row tone-' + tickerTone(h) + '"><span><b>' + escapeHtml(h.name) + '</b><small>' + h.distance_km + ' km' +
      (h.minutes_since_update != null && !h.stale ? ' · updated ' + (h.minutes_since_update < 1 ? 'just now' : Math.round(h.minutes_since_update) + ' min ago') : ' · not reported recently') + '</small></span>' +
      (h.diversion ? '<em class="cap-div">Diversion</em>' : '<span class="cap-nums"><b>' + (h.resus_beds == null ? '—' : h.resus_beds) + '</b><small>beds</small></span><span class="cap-nums"><b>' + (h.ventilators == null ? '—' : h.ventilators) + '</b><small>vent.</small></span>') + '</li>').join('');
  }
  on($('capTicker'), 'click', () => { paintTicker(); openOverlay('capOverlay'); });
  if (!state.demo && auth) { setTimeout(refreshTicker, 2500); capTimer = setInterval(refreshTicker, 20000); }
  win.__GH_refreshTicker = refreshTicker;
  if (!state.demo && auth) {
    on(win, 'online', sendHeartbeat);
    const cur = caseBook.current();
    if (cur && (cur.status === 'ACCEPTED' || cur.status === 'PENDING') && crewTokenFor(cur.case_code)) {
      state.activeCaseCode = cur.case_code;
      startPolling(cur.case_code);
      followCase(cur.case_code);
    }
    if (cur && cur.status === 'ACCEPTED') startNav(cur.case_code);
    if (cur && cur.fallback_active && cur.fallback) { state.activeCaseCode = cur.case_code; startFallbackNav(cur.case_code, cur.fallback, null); }
    syncTrip();
  }

  if (state.demo) {
    setNetPill('demo');
    const banner = $('demoBanner');
    if (banner) banner.hidden = false;
  } else {
    setNetPill('live');
    const banner = $('demoBanner');
    if (banner) banner.hidden = true;
    loadCaseTypes();
    flushTimer = setInterval(() => { flushOutbox(); }, 20000);
    on(win, 'online', () => { setNetPill('live'); flushOutbox(); });
    on(win, 'offline', () => setNetPill('offline'));
  }

  /* ── Test handle ─────────────────────────────────────────────────────── */

  win.__GH = {
    state: () => ({
      demo: state.demo,
      location: Object.assign({}, state.location),
      selected: Object.assign({}, state.selected),
      touched: Object.assign({}, state.touched),
      fastState: Object.assign({}, state.fastState),
      needs: Object.assign({}, state.needs),
      images: state.images.slice(),
      activeCaseCode: state.activeCaseCode,
    }),
    buildPayload,
    getBandFor,
    isOutOfRange,
    submitLoop,
    addImage,
    useTypedCoordinates,
    hasUsableLocation,
    updateStatusChip,
    setAgeBand,
    openOverlay,
    closeOverlay,
    renderSettings,
    stopPolling,
    locate,
    flushOutbox,
    showView,
    env,
  };
}

/* ── Storage that cannot throw ───────────────────────────────────────────────
   Some Android WebViews throw on any localStorage access when third-party
   data is blocked. An ambulance app must not die on that. */
function safeStorage(win) {
  const memory = {};
  let real = null;
  try { real = win.localStorage; real.getItem('__gh_probe__'); } catch (_) { real = null; }
  return {
    getItem(k) { try { return real ? real.getItem(k) : (k in memory ? memory[k] : null); } catch (_) { return k in memory ? memory[k] : null; } },
    setItem(k, v) { memory[k] = String(v); try { if (real) real.setItem(k, v); } catch (_) {} },
    removeItem(k) { delete memory[k]; try { if (real) real.removeItem(k); } catch (_) {} },
  };
}
