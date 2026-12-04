/* ============================================================================
   GoldenHour administration — sign-in, second factor, password change and
   the console. A separate site from the ER desk (/hospital/): it signs in
   administrator logins only (the server refuses hospital logins here with
   WRONG_SITE), and an administrator must pass an authenticator code.

   Order after the password: change a temporary password → set up the
   authenticator (when the server requires it) → the console.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, $ = GH.$;
  var VIEWS = ['viewLogin', 'viewMfa', 'viewMfaSetup', 'viewPassword', 'viewAdmin'];

  function show(id) {
    VIEWS.forEach(function (v) { $('#' + v).hidden = v !== id; });
    document.body.classList.toggle('adm-in', id === 'viewAdmin');
  }

  function route(me) {
    var account = me.account;
    GH.applySecurity(me.security);
    if (account.role !== 'SUPER_ADMIN') {
      /* A hospital session (e.g. from an old tab): this site is not for it. */
      GH.saveSession(null);
      return showLogin('This is the administrator console. ER desks sign in at /hospital/.');
    }
    if (account.must_change_password) return showPassword(account);
    if (me.security && me.security.mfa_setup_required) return showMfaSetup(account, true);
    document.title = 'GoldenHour · Administration';
    show('viewAdmin');
    window.GHAdmin.start(account, me.security);
  }

  function showLogin(message) {
    if (window.GHAdmin) window.GHAdmin.stop();
    document.title = 'GoldenHour · Administrator sign-in';
    show('viewLogin');
    var err = $('#loginError');
    if (message) { err.textContent = message; err.hidden = false; } else err.hidden = true;
    $('#loginPass').value = '';
    setTimeout(function () { ($('#loginUser').value ? $('#loginPass') : $('#loginUser')).focus(); }, 30);
  }

  function busy(btn, on, label) {
    btn.disabled = on;
    var span = btn.querySelector('span');
    if (span) span.textContent = label; else btn.textContent = label;
    btn.classList.toggle('is-busy', on);
  }

  /* ── password ─────────────────────────────────────────────────────────── */
  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var user = $('#loginUser').value.trim(), pass = $('#loginPass').value;
    var err = $('#loginError'), btn = $('#loginBtn');
    if (!user || !pass) { err.textContent = 'Enter your username and password.'; err.hidden = false; return; }
    busy(btn, true, 'Checking…'); err.hidden = true;
    GH.api('/auth/login', { method: 'POST', body: { username: user, password: pass, site: 'admin' }, anonymous: true })
      .then(function (body) {
        if (body.mfa_required) return showMfa(body.mfa_token, user);
        GH.saveSession({ token: body.token, username: body.account.username });
        route(body);
      })
      .catch(function (e2) {
        err.textContent = e2.message; err.hidden = false; $('#loginPass').select();
        if (e2.reason === 'WRONG_SITE') { err.innerHTML = GH.esc(e2.message) + ' <a href="/hospital/">Open the ER desk sign-in</a>.'; }
      })
      .then(function () { busy(btn, false, 'Continue'); });
  });

  /* ── second factor ────────────────────────────────────────────────────── */
  var mfaTicket = null;
  function showMfa(ticket, user) {
    mfaTicket = ticket;
    document.title = 'GoldenHour · Verify';
    show('viewMfa');
    $('#mfaWho').textContent = 'Signed in as ' + user + '. Enter the 6-digit code from your authenticator app.';
    $('#mfaCode').value = ''; $('#mfaError').hidden = true;
    setTimeout(function () { $('#mfaCode').focus(); }, 30);
  }
  $('#mfaCode').addEventListener('input', function () {
    var v = this.value.replace(/\s/g, '');
    /* Six digits: submit by itself. */
    if (/^\d{6}$/.test(v) && !$('#mfaBtn').disabled) { if ($('#mfaForm').requestSubmit) $('#mfaForm').requestSubmit(); else $('#mfaBtn').click(); }
  });
  $('#mfaForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#mfaCode').value.trim(), err = $('#mfaError'), btn = $('#mfaBtn');
    if (!code) { err.textContent = 'Enter the code from your authenticator app.'; err.hidden = false; return; }
    busy(btn, true, 'Checking…'); err.hidden = true;
    GH.api('/auth/mfa/verify', { method: 'POST', body: { mfa_token: mfaTicket, code: code }, anonymous: true })
      .then(function (body) {
        mfaTicket = null;
        GH.saveSession({ token: body.token, username: body.account.username });
        if (body.used_recovery) GH.toast('Recovery code used. ' + body.recovery_left + ' left — make new ones under Security.', 8000);
        route(body);
      })
      .catch(function (e2) {
        err.textContent = e2.message; err.hidden = false; $('#mfaCode').select();
        if (e2.reason === 'MFA_TICKET') setTimeout(function () { showLogin(e2.message); }, 1200);
      })
      .then(function () { busy(btn, false, 'Verify'); });
  });

  /* ── authenticator set-up ─────────────────────────────────────────────── */
  var mfaNewSession = null, mfaCodes = [];
  function showMfaSetup(account, required) {
    if (window.GHAdmin) window.GHAdmin.stop();
    document.title = 'GoldenHour · Set up your authenticator';
    show('viewMfaSetup');
    $('#mfaSetupWho').textContent = 'Signed in as ' + account.username + '. ' +
      (required ? 'Required before the console opens — it takes a minute.' : 'A stolen password alone will no longer open the console.');
    $('#mfaSetupLater').hidden = !!required;
    $('#mfaSetupForm').hidden = false; $('#mfaCodesCard').hidden = true;
    $('#mfaSetupCode').value = ''; $('#mfaSetupError').hidden = true;
    $('#mfaQr').innerHTML = '<span class="adm-hint">Preparing…</span>'; $('#mfaSecret').textContent = '';
    GH.api('/auth/mfa/setup', { method: 'POST', body: {} }).then(function (b) {
      /* qr_svg is drawn by the server's QR library from our own otpauth URI. */
      $('#mfaQr').innerHTML = b.qr_svg;
      $('#mfaSecret').textContent = b.secret;
      setTimeout(function () { $('#mfaSetupCode').focus(); }, 30);
    }).catch(function (e2) { $('#mfaSetupError').textContent = e2.message; $('#mfaSetupError').hidden = false; });
  }
  window.GHShowMfaSetup = showMfaSetup;
  $('#mfaSetupForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#mfaSetupCode').value.replace(/\s/g, ''), err = $('#mfaSetupError'), btn = $('#mfaSetupBtn');
    if (!/^\d{6}$/.test(code)) { err.textContent = 'Enter the 6-digit code your app shows.'; err.hidden = false; return; }
    busy(btn, true, 'Checking…'); err.hidden = true;
    GH.api('/auth/mfa/confirm', { method: 'POST', body: { code: code } }).then(function (body) {
      mfaNewSession = body; mfaCodes = body.recovery_codes || [];
      GH.saveSession({ token: body.token, username: body.account.username });
      $('#mfaCodes').innerHTML = mfaCodes.map(function (c) { return '<li>' + GH.esc(c) + '</li>'; }).join('');
      $('#mfaCodesAck').checked = false; $('#mfaCodesDone').disabled = true;
      $('#mfaSetupForm').hidden = true; $('#mfaCodesCard').hidden = false;
    }).catch(function (e2) { err.textContent = e2.message; err.hidden = false; $('#mfaSetupCode').select(); })
      .then(function () { busy(btn, false, 'Turn on'); });
  });
  function codesText() {
    return 'GoldenHour recovery codes for ' + (mfaNewSession ? mfaNewSession.account.username : '') + '\n' +
      'Each code signs you in once. Created ' + new Date().toLocaleString() + '\n\n' + mfaCodes.join('\n') + '\n';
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
    var body = mfaNewSession; mfaNewSession = null; mfaCodes = [];
    $('#mfaCodes').innerHTML = '';
    GH.toast('Authenticator app is on for this login');
    if (body) route(body); else resume(0);
  });
  $('#mfaSetupLater').addEventListener('click', function () { resume(0); });
  $('#mfaSetupSignOut').addEventListener('click', function () { signOut(); });

  /* ── temporary password ───────────────────────────────────────────────── */
  function showPassword(account) {
    show('viewPassword');
    $('#pwWho').textContent = 'Signed in as ' + account.username + '. The password you were given was temporary.';
    ['pwCurrent', 'pwNew', 'pwAgain'].forEach(function (id) { $('#' + id).value = ''; });
    $('#pwError').hidden = true;
    setTimeout(function () { $('#pwCurrent').focus(); }, 30);
  }
  $('#pwForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var cur = $('#pwCurrent').value, next = $('#pwNew').value, again = $('#pwAgain').value;
    var err = $('#pwError'), btn = $('#pwBtn');
    if (next !== again) { err.textContent = 'The two new passwords do not match.'; err.hidden = false; return; }
    if (next.length < 10) { err.textContent = 'Use at least 10 characters.'; err.hidden = false; return; }
    busy(btn, true, 'Saving…'); err.hidden = true;
    GH.api('/auth/change-password', { method: 'POST', body: { current_password: cur, new_password: next } })
      .then(function (body) {
        GH.saveSession({ token: body.token, username: body.account.username });
        GH.toast('Password changed');
        route(body);
      })
      .catch(function (e2) { err.textContent = e2.message; err.hidden = false; })
      .then(function () { busy(btn, false, 'Save and continue'); });
  });

  function signOut() {
    var had = GH.session();
    var done = function () { GH.saveSession(null); showLogin(); };
    if (!had) return done();
    GH.api('/auth/logout', { method: 'POST', body: {} }).then(done, done);
  }
  $('#pwSignOut').addEventListener('click', signOut);
  GH.$$('[data-to-login]').forEach(function (b) { b.addEventListener('click', function () { mfaTicket = null; showLogin(); }); });
  window.GHSignOut = signOut;

  GH.onSignedOut(function (message) { showLogin(message || 'Your session has ended. Sign in again.'); });

  /* ── start ───────────────────────────────────────────────────────────── */
  function resume(attempt) {
    GH.api('/auth/me').then(route).catch(function (e) {
      if (!e.network) { GH.saveSession(null); return showLogin(); }
      showLogin(e.status ? e.message : 'Cannot reach the GoldenHour server — retrying…');
      setTimeout(function () { if (GH.session() && !$('#viewLogin').hidden) resume(attempt + 1); }, Math.min(30000, 3000 * (attempt + 1)));
    });
  }
  if (!GH.session()) return showLogin(GH.signedOutReason() || undefined);
  resume(0);
})();
