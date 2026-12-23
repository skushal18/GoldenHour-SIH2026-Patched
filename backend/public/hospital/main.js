/* ============================================================================
   GoldenHour ER desk — sign-in, password change and routing.

   Nothing but the sign-in form shows until the server has confirmed who this
   is. A hospital login opens that hospital's ER board; the URL cannot choose
   a hospital. This site signs in hospital logins only: administrators have
   their own site at /admin/ (the server answers WRONG_SITE here).

   A hospital whose login waits for activation opens #activate: it enters its
   one-time code, sees which hospital the code is for, then chooses its own
   username and password and lands on its own desk.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, $ = GH.$;
  var VIEWS = ['viewLogin', 'viewActivate', 'viewPassword', 'viewMfa', 'viewMfaSetup', 'viewDevice', 'viewBoard'];

  function show(id) {
    VIEWS.forEach(function (v) { $('#' + v).hidden = v !== id; });
    document.body.className = (id === 'viewBoard') ? 'look-glass' : 'look-clinical';
  }

  function keep(body) { GH.saveSession({ token: body.token, username: body.account.username, device_id: body.device_id || null }); }

  function route(me) {
    var account = me.account, hospital = me.hospital;
    GH.applySecurity(me.security);
    if (account.role !== 'HOSPITAL_STAFF') {
      GH.saveSession(null);
      return showLogin('Administrators sign in at /admin/.');
    }
    if (account.must_change_password) return showPassword(account, hospital);
    if (me.security && me.security.mfa_setup_required) return showMfaSetup(account, true);
    document.title = 'GoldenHour · ' + (hospital ? hospital.name : 'ER desk');
    if (location.pathname.indexOf('/hospital') !== 0 && history.replaceState) history.replaceState(null, '', '/hospital/');
    show('viewBoard');
    window.GHBoard.start(account, hospital);
  }

  function showLogin(message) {
    if (window.GHBoard) window.GHBoard.stop();
    stopWaiting();
    document.title = 'GoldenHour · Sign in';
    show('viewLogin');
    var err = $('#loginError');
    if (message) { err.textContent = message; err.hidden = false; } else err.hidden = true;
    $('#loginPass').value = '';
    setTimeout(function () { ($('#loginUser').value ? $('#loginPass') : $('#loginUser')).focus(); }, 30);
  }

  function showPassword(account, hospital) {
    show('viewPassword');
    $('#pwWho').textContent = 'Signed in as ' + account.username + (hospital ? ' · ' + hospital.name : '');
    $('#pwHospital').textContent = hospital ? hospital.name + ', ' + (hospital.district || '') + ', ' + (hospital.state || '') : 'GoldenHour administration';
    ['pwCurrent', 'pwNew', 'pwAgain'].forEach(function (id) { $('#' + id).value = ''; });
    $('#pwError').hidden = true;
    setTimeout(function () { $('#pwCurrent').focus(); }, 30);
  }

  /* ── show / hide password, on every password field on the sign-in screens ── */
  GH.$$('.signin-card input[type="password"]').forEach(function (input) {
    var wrap = document.createElement('span'); wrap.className = 'pw-wrap';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'pw-toggle'; b.textContent = 'Show';
    b.setAttribute('aria-label', 'Show password'); b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide' : 'Show';
      b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); b.setAttribute('aria-pressed', show ? 'true' : 'false');
      input.focus();
    });
    wrap.appendChild(b);
  });

  /* There is no self-service reset yet (it needs an email service): say who
     can reset it, honestly, rather than pretending to send an email. */
  $('#forgotBtn').addEventListener('click', function () {
    GH.openSheet('Forgot your password?',
      '<p>Ask your <b>GoldenHour administrator</b> to reset it. They give you a temporary password, and you choose a new one when you next sign in.</p>' +
      '<p class="sub">For your hospital’s safety, GoldenHour never shows or emails an existing password. If your hospital has not activated its login yet, use “Activate your hospital’s login” with the one-time code from your administrator.</p>');
  });

  /* ── sign in ─────────────────────────────────────────────────────────── */
  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var user = $('#loginUser').value.trim(), pass = $('#loginPass').value;
    var err = $('#loginError'), btn = $('#loginBtn');
    if (!user || !pass) { err.textContent = 'Enter your username and password.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Signing in…'; btn.classList.add('is-busy'); err.hidden = true;
    window.GHDevice.identity().then(function (device) { return GH.api('/auth/login', { method: 'POST', body: { username: user, password: pass, site: 'desk', device: device }, anonymous: true }); })
      .then(function (body) {
        if (body.mfa_required) return showMfa(body.mfa_token, user);
        keep(body);
        route(body);
      })
      .catch(function (e2) {
        if (e2.reason === 'DEVICE_PENDING') return showDevice(e2.body);
        err.textContent = e2.message; err.hidden = false; $('#loginPass').select();
        if (e2.reason === 'WRONG_SITE') err.innerHTML = GH.esc(e2.message) + ' <a href="/admin/">Open the administrator sign-in</a>.';
      })
      .then(function () { btn.disabled = false; btn.textContent = 'Sign in'; btn.classList.remove('is-busy'); });
  });

  /* ── activate (first time, with a one-time code) ─────────────────────── */
  var actCode = null;
  function showActivate() {
    if (window.GHBoard) window.GHBoard.stop();
    document.title = 'GoldenHour · Activate your login';
    show('viewActivate');
    actCode = null;
    $('#actCodeForm').hidden = false; $('#actForm').hidden = true;
    $('#actCodeError').hidden = true; $('#actCode').value = '';
    $('#actHospitalSide').textContent = 'The code works once and expires after 7 days.';
    setTimeout(function () { $('#actCode').focus(); }, 30);
  }
  $('#toActivate').addEventListener('click', function (e) { e.preventDefault(); if (history.replaceState) history.replaceState(null, '', '#activate'); showActivate(); });
  GH.$$('[data-to-login]').forEach(function (b) {
    b.addEventListener('click', function () { if (history.replaceState) history.replaceState(null, '', location.pathname); showLogin(); });
  });
  $('#actCodeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#actCode').value.trim(), err = $('#actCodeError'), btn = $('#actCodeBtn');
    if (code.replace(/[^0-9a-z]/gi, '').length !== 16) { err.textContent = 'The code is 16 letters and digits.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Checking…'; err.hidden = true;
    GH.api('/auth/activate/lookup', { method: 'POST', body: { code: code }, anonymous: true }).then(function (b) {
      actCode = code;
      var h = b.hospital || {};
      $('#actFor').textContent = 'For ' + (h.name || 'your hospital') + (h.district ? ', ' + h.district : '') + (h.state ? ', ' + h.state : '') +
        '. The code expires ' + GH.dateTime(b.expires_at) + '.';
      $('#actHospitalSide').textContent = h.name || '';
      $('#actCodeForm').hidden = true; $('#actForm').hidden = false;
      ['actUser', 'actPass', 'actAgain'].forEach(function (id) { $('#' + id).value = ''; });
      $('#actError').hidden = true;
      setTimeout(function () { $('#actUser').focus(); }, 30);
    }).catch(function (e2) { err.textContent = e2.message; err.hidden = false; })
      .then(function () { btn.disabled = false; btn.textContent = 'Continue'; });
  });
  $('#actBack').addEventListener('click', showActivate);
  $('#actForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var user = $('#actUser').value.trim(), pass = $('#actPass').value, again = $('#actAgain').value;
    var err = $('#actError'), btn = $('#actBtn');
    var say = function (m) { err.textContent = m; err.hidden = false; };
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(user)) return say('Usernames are 3–64 characters: letters, digits, dot, dash or underscore.');
    if (pass.length < 10) return say('Use at least 10 characters for the password.');
    if (pass !== again) return say('The two passwords do not match.');
    btn.disabled = true; btn.textContent = 'Activating…'; err.hidden = true;
    window.GHDevice.identity().then(function (device) { return GH.api('/auth/activate', { method: 'POST', body: { code: actCode, username: user, password: pass, device: device }, anonymous: true }); }).then(function (body) {
      if (history.replaceState) history.replaceState(null, '', '/hospital/');
      keep(body);
      GH.toast('Activated. Sign in as ' + body.account.username + ' from now on.', 6000);
      route(body);
    }).catch(function (e2) {
      if (e2.reason === 'DEVICE_PENDING') { if (history.replaceState) history.replaceState(null, '', '/hospital/'); return showDevice(e2.body); }
      if (e2.body && e2.body.activated) { if (history.replaceState) history.replaceState(null, '', '/hospital/'); return showLogin('Your login is activated. ' + e2.message); }
      say(e2.message);
      if (e2.reason === 'INVALID_CODE' || e2.reason === 'CODE_EXPIRED') { $('#actForm').hidden = true; $('#actCodeForm').hidden = false; $('#actCodeError').textContent = e2.message; $('#actCodeError').hidden = false; }
    }).then(function () { btn.disabled = false; btn.textContent = 'Activate and open the ER desk'; });
  });

  /* ── change password ─────────────────────────────────────────────────── */
  $('#pwForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var cur = $('#pwCurrent').value, next = $('#pwNew').value, again = $('#pwAgain').value;
    var err = $('#pwError'), btn = $('#pwBtn');
    if (next !== again) { err.textContent = 'The two new passwords do not match.'; err.hidden = false; return; }
    if (next.length < 10) { err.textContent = 'Use at least 10 characters.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Saving…'; err.hidden = true;
    GH.api('/auth/change-password', { method: 'POST', body: { current_password: cur, new_password: next } })
      .then(function (body) {
        keep(body);
        GH.toast('Password changed');
        route(body);
      })
      .catch(function (e2) { err.textContent = e2.message; err.hidden = false; })
      .then(function () { btn.disabled = false; btn.textContent = 'Save and continue'; });
  });

  /* ── authenticator code after the password (logins that use one) ─────── */
  var mfaTicket = null;
  function showMfa(ticket, user) {
    mfaTicket = ticket;
    document.title = 'GoldenHour · Verify';
    show('viewMfa');
    $('#mfaWho').textContent = 'Signed in as ' + user + '. Open your authenticator app and enter the 6-digit code for GoldenHour.';
    $('#mfaCode').value = ''; $('#mfaError').hidden = true;
    setTimeout(function () { $('#mfaCode').focus(); }, 30);
  }
  $('#mfaCode').addEventListener('input', function () {
    if (/^\d{6}$/.test(this.value.replace(/\s/g, '')) && !$('#mfaBtn').disabled) { if ($('#mfaForm').requestSubmit) $('#mfaForm').requestSubmit(); else $('#mfaBtn').click(); }
  });
  $('#mfaForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#mfaCode').value.trim(), err = $('#mfaError'), btn = $('#mfaBtn');
    if (!code) { err.textContent = 'Enter the code from your authenticator app.'; err.hidden = false; return; }
    btn.disabled = true; btn.classList.add('is-busy'); err.hidden = true;
    window.GHDevice.identity().then(function (device) { return GH.api('/auth/mfa/verify', { method: 'POST', body: { mfa_token: mfaTicket, code: code, device: device }, anonymous: true }); })
      .then(function (body) {
        mfaTicket = null;
        keep(body);
        if (body.used_recovery) GH.toast('Recovery code used. ' + body.recovery_left + ' left — make new ones under Security.', 8000);
        route(body);
      })
      .catch(function (e2) {
        if (e2.reason === 'DEVICE_PENDING') return showDevice(e2.body);
        if (/^DEVICE_|TOO_MANY_WAITING/.test(e2.reason || '')) return showLogin(e2.message);
        err.textContent = e2.message; err.hidden = false; $('#mfaCode').select();
        if (e2.reason === 'MFA_TICKET') setTimeout(function () { showLogin(e2.message); }, 1200);
      })
      .then(function () { btn.disabled = false; btn.classList.remove('is-busy'); });
  });

  /* ── this PC waits for the administrator ─────────────────────────────── */
  /* The password was right. The page asks again every few seconds with a
     ticket good only on this PC, and opens the desk once it is approved.
     Kept, so closing the page or restarting the PC does not start over. */
  var WAIT_KEY = 'goldenhour.desk.waiting', waitTimer = null, waiting = null;
  function stopWaiting() { clearTimeout(waitTimer); waiting = null; try { localStorage.removeItem(WAIT_KEY); } catch (_) {} }
  function showDevice(b) {
    if (window.GHBoard) window.GHBoard.stop();
    waiting = b;
    try { localStorage.setItem(WAIT_KEY, JSON.stringify({ device_ticket: b.device_ticket, device_id: b.device_id, username: b.username, hospital: b.hospital, device: b.device })); } catch (_) {}
    document.title = 'GoldenHour · Waiting for approval';
    show('viewDevice');
    $('#devPc').textContent = (b.device && b.device.name) || 'This PC';
    $('#devHospital').textContent = b.hospital ? b.hospital.name : '—';
    $('#devUser').textContent = b.username || '—';
    $('#devAsked').textContent = GH.dateTime(b.device && b.device.requested_at);
    $('#devNote').hidden = !!window.GHDesktop;
    $('#devError').hidden = true;
    clearTimeout(waitTimer); waitTimer = setTimeout(askApproved, 5000);
  }
  function askApproved() {
    var w = waiting, btn = $('#devCheck'); if (!w) return;
    clearTimeout(waitTimer); btn.disabled = true; btn.classList.add('is-busy');
    window.GHDevice.proof(w.device_id).then(function (p) {
      return GH.api('/auth/device/wait', { method: 'POST', body: { device_ticket: w.device_ticket }, anonymous: true, proof: p });
    }).then(function (body) {
      if (waiting !== w) return;
      stopWaiting(); keep(body); GH.toast('This PC is approved'); route(body);
    }).catch(function (e) {
      if (waiting !== w) return;
      if (e.reason === 'DEVICE_PENDING' || e.network || e.status === 429) {
        $('#devError').textContent = e.message; $('#devError').hidden = !e.network;
        waitTimer = setTimeout(askApproved, e.network ? 15000 : 6000);
      } else if (e.reason === 'DEVICE_PROOF') { window.GHDevice.setClock(e.body.now); waitTimer = setTimeout(askApproved, 3000); }
      else showLogin(e.message);
    }).then(function () { btn.disabled = false; btn.classList.remove('is-busy'); });
  }
  $('#devCheck').addEventListener('click', askApproved);

  /* ── authenticator set-up (optional, or required by the administrator) ── */
  var mfaNew = null, mfaCodes = [];
  function showMfaSetup(account, required) {
    if (window.GHBoard) window.GHBoard.stop();
    document.title = 'GoldenHour · Set up your authenticator';
    show('viewMfaSetup');
    $('#mfaSetupWho').textContent = 'Signed in as ' + account.username + '. ' + (required ? 'Your GoldenHour administrator requires this before the ER desk opens.' : 'Takes about a minute.');
    $('#mfaSetupLater').hidden = !!required;
    $('#mfaSetupForm').hidden = false; $('#mfaCodesCard').hidden = true;
    $('#mfaSetupCode').value = ''; $('#mfaSetupError').hidden = true;
    $('#mfaQr').innerHTML = '<span class="c-hint">Preparing…</span>'; $('#mfaSecret').textContent = '';
    GH.api('/auth/mfa/setup', { method: 'POST', body: {} }).then(function (b) {
      $('#mfaQr').innerHTML = b.qr_svg;   /* drawn by the server's QR library from our own otpauth URI */
      $('#mfaSecret').textContent = b.secret;
      setTimeout(function () { $('#mfaSetupCode').focus(); }, 30);
    }).catch(function (e2) { $('#mfaSetupError').textContent = e2.message; $('#mfaSetupError').hidden = false; });
  }
  window.GHShowMfaSetup = showMfaSetup;
  $('#mfaSetupForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#mfaSetupCode').value.replace(/\s/g, ''), err = $('#mfaSetupError'), btn = $('#mfaSetupBtn');
    if (!/^\d{6}$/.test(code)) { err.textContent = 'Enter the 6-digit code your app shows.'; err.hidden = false; return; }
    btn.disabled = true; btn.classList.add('is-busy'); err.hidden = true;
    GH.api('/auth/mfa/confirm', { method: 'POST', body: { code: code } }).then(function (body) {
      mfaNew = body; mfaCodes = body.recovery_codes || [];
      keep(body);
      $('#mfaCodes').innerHTML = mfaCodes.map(function (c) { return '<li>' + GH.esc(c) + '</li>'; }).join('');
      $('#mfaCodesAck').checked = false; $('#mfaCodesDone').disabled = true;
      $('#mfaSetupForm').hidden = true; $('#mfaCodesCard').hidden = false;
    }).catch(function (e2) { err.textContent = e2.message; err.hidden = false; $('#mfaSetupCode').select(); })
      .then(function () { btn.disabled = false; btn.classList.remove('is-busy'); });
  });
  function codesText() {
    return 'GoldenHour recovery codes for ' + (mfaNew ? mfaNew.account.username : '') + '\nEach code signs in once. Created ' + new Date().toLocaleString() + '\n\n' + mfaCodes.join('\n') + '\n';
  }
  $('#mfaCodesCopy').addEventListener('click', function () {
    if (navigator.clipboard) navigator.clipboard.writeText(codesText()).then(function () { GH.toast('Copied'); }, function () { GH.toast('Copy did not work — use Download'); });
  });
  $('#mfaCodesSave').addEventListener('click', function () {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([codesText()], { type: 'text/plain' }));
    a.download = 'goldenhour-recovery-codes.txt'; document.body.appendChild(a); a.click(); a.remove();
  });
  $('#mfaCodesAck').addEventListener('change', function () { $('#mfaCodesDone').disabled = !this.checked; });
  $('#mfaCodesDone').addEventListener('click', function () {
    var body = mfaNew; mfaNew = null; mfaCodes = []; $('#mfaCodes').innerHTML = '';
    GH.toast('Authenticator app is on for this login');
    if (body) route(body); else resume(0);
  });
  $('#mfaSetupLater').addEventListener('click', function () { resume(0); });
  $('#mfaSetupSignOut').addEventListener('click', function () { signOut(); });

  function signOut() {
    var had = GH.session();
    var done = function () { GH.saveSession(null); showLogin(); };
    if (!had) return done();
    /* A screen that signs out stops getting this hospital's phone alerts. */
    var stopAlerts = window.GHPush ? window.GHPush.forget() : Promise.resolve();
    stopAlerts.then(function () { return GH.api('/auth/logout', { method: 'POST', body: {} }); }).then(done, done);
  }
  $('#pwSignOut').addEventListener('click', signOut);
  window.GHSignOut = signOut;

  GH.onSignedOut(function (message) { showLogin(message || 'Your session has ended. Sign in again.'); });

  /* ── start ───────────────────────────────────────────────────────────── */
  /* An ER wall screen that reloads while the server is restarting should come
     back by itself, not sit on the sign-in form: keep the session and retry. */
  function resume(attempt) {
    GH.api('/auth/me').then(route).catch(function (e) {
      if (!e.network) { GH.saveSession(null); return showLogin(); }
      showLogin(e.status ? e.message : 'Cannot reach the GoldenHour server — retrying…');
      setTimeout(function () { if (GH.session() && !$('#viewLogin').hidden) resume(attempt + 1); }, Math.min(30000, 3000 * (attempt + 1)));
    });
  }
  if (/^#activate/.test(location.hash) || /[?&]activate\b/.test(location.search)) return showActivate();
  if (!GH.session()) {
    var kept = null; try { kept = JSON.parse(localStorage.getItem(WAIT_KEY) || 'null'); } catch (_) {}
    if (kept && kept.device_ticket) { showDevice(kept); askApproved(); return; }
  }
  if (!GH.session()) return showLogin(GH.signedOutReason() || undefined);
  resume(0);
})();
