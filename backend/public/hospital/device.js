/* ============================================================================
   GoldenHour ER desk — which PC is this? (window.GHDevice)

   This PC has a key of its own. In the GoldenHour ER Desk program the program
   keeps it, sealed by Windows; in a browser it is a key the page can sign
   with but never read. At sign-in the page signs a text from the server; while
   signed in, every request carries a fresh signature, so a copied sign-in is
   worth nothing elsewhere. The server's side is services/deviceService.js.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, D = window.GHDesktop;
  var RENEW_MS = 2 * 60 * 1000, CLOCK = 'goldenhour.desk.clock';
  var proofs = {}, keyAsked = null;

  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

  /* The browser's own key, kept by the browser (IndexedDB). */
  function open() {
    return new Promise(function (ok, no) {
      var r = indexedDB.open('goldenhour-device', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('keys'); };
      r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); };
    });
  }
  function run(db, mode, act) {
    return new Promise(function (ok, no) { var t = db.transaction('keys', mode), r = act(t.objectStore('keys')); t.oncomplete = function () { ok(r.result); }; t.onerror = t.onabort = function () { no(t.error); }; });
  }
  function browserKey() {
    if (!window.indexedDB || !window.crypto || !crypto.subtle) return Promise.reject(new Error('no key store'));
    return open().then(function (db) {
      return run(db, 'readonly', function (s) { return s.get('er-desk'); }).then(function (pair) {
        if (pair) return pair;
        return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']).then(function (fresh) {
          /* Two tabs at once: the first key saved wins. */
          return run(db, 'readwrite', function (s) { return s.add(fresh, 'er-desk'); }).catch(function () {}).then(function () { return run(db, 'readonly', function (s) { return s.get('er-desk'); }); });
        });
      });
    }).then(function (pair) {
      if (!pair) throw new Error('key not kept');
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      return crypto.subtle.exportKey('jwk', pair.publicKey).then(function (jwk) {
        return { kind: 'browser', name: null, jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
          sign: function (text) { return crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(text)).then(b64); } };
      });
    });
  }
  function programKey() {
    return D.deviceKey().then(function (jwk) {
      if (!jwk) throw new Error('Windows could not keep a key for this PC');
      return { kind: 'program', name: D.pcName, jwk: jwk, sign: function (text) { return D.deviceSign(text); } };
    });
  }
  function key() {
    if (!keyAsked) { keyAsked = D && D.deviceKey ? programKey() : browserKey(); keyAsked.catch(function () { keyAsked = null; }); }
    return keyAsked;
  }

  /* A PC with a wrong clock still signs the server's time. */
  function offset() { try { return Number(localStorage.getItem(CLOCK)) || 0; } catch (_) { return 0; } }
  function setClock(serverNow) { if (!serverNow) return; try { localStorage.setItem(CLOCK, String(Math.round(serverNow - Date.now()))); } catch (_) {} proofs = {}; }

  /** For the sign-in request; null when this PC cannot have a key. */
  function identity() {
    return Promise.all([key(), GH.api('/auth/device/challenge', { anonymous: true })]).then(function (r) {
      setClock(r[1].now);
      return r[0].sign('goldenhour-device-v1\n' + r[1].challenge).then(function (sig) {
        return { kind: r[0].kind, name: r[0].name, key: r[0].jwk, challenge: r[1].challenge, sig: sig };
      });
    }).catch(function (e) { if (e && e.network) throw e; return null; });
  }
  /** Goes with every request of a session that has a device; null otherwise. */
  function proof(deviceId) {
    var id = deviceId || (GH.session() || {}).device_id;
    if (!id) return Promise.resolve(null);
    var p = proofs[id];
    if (p && Math.abs(Date.now() - p.at) < RENEW_MS) return p.text;
    var t = Date.now() + offset();
    p = proofs[id] = { at: Date.now(), text: key().then(function (k) { return k.sign('goldenhour-proof-v1\n' + id + '\n' + t); }).then(function (sig) { return t + '.' + sig; }) };
    p.text = p.text.catch(function () { delete proofs[id]; return null; });
    return p.text;
  }

  window.GHDevice = { identity: identity, proof: proof, setClock: setClock };
})();
