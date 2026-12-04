/* ============================================================================
   The ambulance app in LIVE mode (fake server): what happens after a case is
   sent.

     - the form is cleared for the next patient, and closing the status sheet
       lands on Home — not on the old case's form
     - once a hospital accepts, the app is the trip: map, a big Navigate
       button, call / edit / delay / divert, and the other tabs are locked
       until arrival
     - divert hands the case back to other hospitals and leaves the trip
     - arrival ends the trip
     - when nobody accepts, the nearest government hospital is offered (never
       one that declined) and "Start directions" opens a trip to it, which
       survives an app restart and ends on "Reached hospital"

   Run:  node tests/trip.test.js   (after `npm run build`)
   ========================================================================== */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

const CASE_TYPES = [{ id: 1, category: 'TRAUMA', label: 'Road accident', quick: true, short: 'Road accident' }];
const HOSP = { name: 'City ER', hospital_id: 7, phone: '080-1234', lat: 12.93, lng: 77.62, distance_km: 2.1 };
const GOVT = { hospital_id: 11880, name: 'Victoria Hospital', phone: '080-26701150', lat: 12.9635, lng: 77.5737, distance_km: 2.7, drive_minutes: 9, road_km: 3.4, district: 'Bengaluru Urban' };

function boot(server, storageSeed) {
  const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
  const dom = new JSDOM(html, { url: 'https://gh.test/ambulance/', pretendToBeVisual: true, runScripts: 'outside-only', virtualConsole: vc });
  const w = dom.window;
  Object.keys(storageSeed || {}).forEach(k => w.localStorage.setItem(k, storageSeed[k]));
  w.localStorage.setItem('goldenhour.ambulance', JSON.stringify({ token: 'AMB', ambulance: { registration: 'KA01AB1234', unit_name: 'Unit 1' } }));
  w.confirm = () => true;
  w.open = () => null;
  Object.defineProperty(w.navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition: ok => ok({ coords: { latitude: 12.9166, longitude: 77.605, accuracy: 10 }, timestamp: Date.now() }),
    watchPosition: ok => { setTimeout(() => ok({ coords: { latitude: 12.917, longitude: 77.606, accuracy: 10 }, timestamp: Date.now() }), 5); return 1; },
    clearWatch() {},
  } });
  w.fetch = async (url, init) => {
    const u = String(url).replace(/^https:\/\/gh\.test\/api\/v1/, '');
    server.calls.push({ u, method: (init && init.method) || 'GET', body: init && init.body });
    const r = server.route(u, init || {});
    const status = r.status || 200;
    return { ok: status < 400, status, json: async () => r.body || {} };
  };
  w.__GH_POLL_MS = 10;
  w.eval(appSource);
  return { w, d: w.document, $: id => w.document.getElementById(id), dom };
}

function makeServer() {
  const s = { calls: [], status: 'PENDING', transfer: null, fallbackFor: null };
  s.route = (u, init) => {
    if (u === '/case-types') return { body: CASE_TYPES };
    if (u === '/requests' && init.method === 'POST') return { body: { id: 'GH-1', crew_token: 'CT', hospitals_notified: 2, call_ahead: [] } };
    if (u === '/requests/GH-1/route') return { body: { success: true, status: 'ACCEPTED', hospital: { name: HOSP.name, phone: HOSP.phone, lat: HOSP.lat, lng: HOSP.lng, source: 'directory' }, from: { lat: 12.9166, lng: 77.605 }, route: null, live: {} } };
    if (u === '/requests/GH-1/divert') { s.status = 'PENDING'; s.transfer = { from: HOSP.name, reason: 'Road blocked or very heavy traffic', by: 'crew', at: new Date().toISOString() };
      return { body: { success: true, id: 'GH-1', status: 'PENDING', hospitals_notified: 3, transfer: s.transfer, offered_to: [{ hospital_id: 9 }, { hospital_id: 10 }] } }; }
    if (u.indexOf('/requests/GH-1/fallback') === 0) {
      s.fallbackFor = u;
      return { body: { success: true, status: s.status, reason: 'ALL_DECLINED', hospital: GOVT, alternatives: [{ hospital_id: 11889, name: 'K C General Hospital', lat: 12.99, lng: 77.57, distance_km: 3.1 }], route: null, from: { lat: 12.9166, lng: 77.605 }, declined: 2, excluded: 2 } };
    }
    if (u === '/requests/GH-1/arrived') { s.status = 'ARRIVED'; return { body: { success: true, id: 'GH-1', status: 'ARRIVED', accepted_by: HOSP.name } }; }
    if (u === '/requests/GH-1') {
      const body = { id: 'GH-1', status: s.status, hospitals_notified: 2 };
      if (s.status === 'ACCEPTED') { body.accepted_by = HOSP.name; body.accepted_hospital = HOSP; }
      if (s.transfer && s.status === 'PENDING') body.transfer = s.transfer;
      return { body };
    }
    return { body: { success: true } };
  };
  return s;
}

async function sendCase(t) {
  await sleep(60);
  t.$('caseType').value = '1'; t.$('caseType').dispatchEvent(new t.w.Event('change', { bubbles: true }));
  t.$('systolicBp').value = '84'; t.$('systolicBp').dispatchEvent(new t.w.Event('input', { bubbles: true }));
  t.d.querySelector('#tabbar [data-view="new"]').click();
  await t.w.__GH.submitLoop();
  await sleep(20);
}

(async () => {
  console.log('\nAfter sending');
  const srv = makeServer();
  const t = boot(srv);
  await sendCase(t);
  check('the form is cleared for the next patient', () => {
    assert.strictEqual(t.$('caseType').value, '');
    assert.strictEqual(t.$('systolicBp').value, '');
  });
  check('closing the status sheet lands on Home, not the old form', () => {
    assert.strictEqual(t.$('successOverlay').hidden, false);
    t.d.querySelector('#successOverlay .sheet-x').click();
    assert.strictEqual(t.$('homeView').hidden, false);
    assert.strictEqual(t.$('formScroll').hidden, true);
  });

  console.log('\nAccepted: the trip');
  srv.status = 'ACCEPTED';
  await sleep(80);
  check('the app switches to the trip screen, tabs hidden', () => {
    assert.strictEqual(t.$('tripView').hidden, false);
    assert.strictEqual(t.$('homeView').hidden, true);
    assert.strictEqual(t.$('tabbar').hidden, true);
    assert.strictEqual(t.$('tripHospital').textContent, 'City ER');
  });
  check('a big Navigate button opens turn-by-turn in Google Maps', () => {
    assert.ok(/google\.com\/maps\/dir\/\?api=1&destination=12\.93,77\.62.*dir_action=navigate/.test(t.$('navBtn').getAttribute('href')));
    assert.strictEqual(t.$('navBtn').hidden, false);
  });
  check('call, edit, delay and divert are on the trip screen', () => {
    ['callBtn', 'editPatientBtn', 'delayedBtn', 'divertBtn', 'arrivedBtn'].forEach(id => assert.strictEqual(t.$(id).hidden, false, id));
    assert.strictEqual(t.$('fallbackAltBtn').hidden, true);
    assert.ok(t.$('tripView').contains(t.$('arrivedBtn')));
  });
  check('other tabs are locked until arrival', () => {
    t.w.__GH.showView ? t.w.__GH.showView('new') : null;
    t.d.querySelector('#tabbar [data-view="settings"]').click();
    assert.strictEqual(t.$('tripView').hidden, false);
    assert.strictEqual(t.$('settingsView').hidden, true);
  });

  console.log('\nDivert');
  t.$('divertBtn').click();
  check('the divert sheet opens with reasons', () => {
    assert.strictEqual(t.$('divertOverlay').hidden, false);
    assert.ok(t.$('divertReasons').querySelectorAll('[data-reason]').length >= 4);
  });
  t.$('divertReasons').querySelector('[data-reason="other"]').click();
  t.$('divertSendBtn').click();
  await sleep(10);
  check('"Other reason" needs a note', () => {
    assert.ok(/note/i.test(t.$('divertStatus').textContent));
    assert.ok(!srv.calls.some(c => c.u === '/requests/GH-1/divert'));
  });
  t.$('divertReasons').querySelector('[data-reason="road"]').click();
  t.$('divertSendBtn').click();
  await sleep(40);
  check('divert is sent with its reason and the trip ends: waiting for another hospital', () => {
    const c = srv.calls.find(x => x.u === '/requests/GH-1/divert');
    assert.ok(c && JSON.parse(c.body).reason === 'road');
    assert.strictEqual(t.$('tripView').hidden, true);
    assert.ok(/Diverting/.test(t.$('statusChipText').textContent));
    assert.ok(/You diverted away from City ER/.test(t.$('transferNotice').textContent));
  });

  console.log('\nAccepted again, then arrival');
  srv.status = 'ACCEPTED'; srv.transfer = null;
  await sleep(80);
  check('the trip comes back when another hospital accepts', () => assert.strictEqual(t.$('tripView').hidden, false));
  t.$('arrivedBtn').click();
  await sleep(60);
  check('"Reached hospital" ends the trip and unlocks the app', () => {
    assert.strictEqual(t.$('tripView').hidden, true);
    assert.strictEqual(t.$('homeView').hidden, false);
    assert.strictEqual(t.$('tabbar').hidden, false);
    assert.strictEqual(t.$('arrivedBanner').hidden, false);
  });
  t.dom.window.close();

  console.log('\nNobody accepted: nearest government hospital');
  const srv2 = makeServer();
  const t2 = boot(srv2);
  await sendCase(t2);
  srv2.status = 'REJECTED';
  await sleep(100);
  check('the crew is prompted straight away', () => {
    assert.strictEqual(t2.$('fallbackOverlay').hidden, false);
    assert.strictEqual(t2.$('fbTitle').textContent, 'No hospital accepted');
    assert.strictEqual(t2.$('fbName').textContent, 'Victoria Hospital');
    assert.ok(/9 min by road/.test(t2.$('fbMeta').textContent));
    assert.ok(/2 hospitals that declined/.test(t2.$('fbNote').textContent));
  });
  check('it asks from where the ambulance is now', () => assert.ok(/lat=12\.91/.test(srv2.fallbackFor), srv2.fallbackFor));
  check('Google Maps and Call are offered, plus other government hospitals', () => {
    assert.ok(/destination=12\.9635,77\.5737/.test(t2.$('fbMapsBtn').getAttribute('href')));
    assert.strictEqual(t2.$('fbCallBtn').getAttribute('href'), 'tel:080-26701150'.replace('-', ''));
    assert.strictEqual(t2.$('fbAlts').querySelectorAll('.fb-alt').length, 1);
  });
  t2.$('fbGoBtn').click();
  await sleep(30);
  check('"Start directions" opens a trip to it: no divert, edit or delay', () => {
    assert.strictEqual(t2.$('tripView').hidden, false);
    assert.strictEqual(t2.$('tripHospital').textContent, 'Victoria Hospital');
    assert.ok(/govt/i.test(t2.$('tripKind').textContent));
    ['divertBtn', 'editPatientBtn', 'delayedBtn'].forEach(id => assert.strictEqual(t2.$(id).hidden, true, id));
    assert.strictEqual(t2.$('fallbackAltBtn').hidden, false);
    assert.ok(/destination=12\.9635,77\.5737/.test(t2.$('navBtn').getAttribute('href')));
  });
  const saved = t2.w.localStorage.getItem('goldenhour.cases');
  t2.dom.window.close();

  const srv3 = makeServer(); srv3.status = 'REJECTED';
  const t3 = boot(srv3, { 'goldenhour.cases': saved });
  await sleep(80);
  check('the fallback trip survives an app restart', () => {
    assert.strictEqual(t3.$('tripView').hidden, false);
    assert.strictEqual(t3.$('tripHospital').textContent, 'Victoria Hospital');
    assert.strictEqual(t3.$('fallbackOverlay').hidden, true, 'not prompted again');
  });
  t3.$('arrivedBtn').click();
  await sleep(20);
  check('"Reached hospital" ends it', () => {
    assert.strictEqual(t3.$('tripView').hidden, true);
    assert.strictEqual(t3.$('tabbar').hidden, false);
  });
  t3.dom.window.close();

  console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
