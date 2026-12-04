/* ============================================================================
   GoldenHour — Security panel (window.GHSecurity), shared by the ER desk and
   the admin console. Everything here acts on the signed-in login only, and
   every rule is the server's: this panel only shows and asks.

     * Authenticator app: on/off, required or optional (who decides), set it
       up, make new recovery codes, turn it off where no policy requires it.
     * Sessions: where this login is signed in; end one, or all the others.
     * Email and SMS codes: not set up on this server — said plainly.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, $ = GH.$, esc = GH.esc;
  var lastExtra = null;   // a site's own extra section (the admin site lists its administrators)

  function policyText(m) {
    if (m.policy === 'required') return 'Required for this login by your GoldenHour administrator.';
    if (m.policy === 'off') return 'Not offered on this server.';
    return 'Optional. Recommended for any screen others can reach.';
  }
  function sessionRow(s) {
    return '<li class="sec-session' + (s.current ? ' is-current' : '') + '"><div><b>' + esc(s.device || 'Unknown device') + '</b>' +
      (s.current ? ' <span class="status status-active">This screen</span>' : '') +
      '<small>Signed in ' + esc(GH.dateTime(s.created_at)) + ' · last used ' + esc(GH.ago(s.last_seen_at)) + (s.ip ? ' · from ' + esc(s.ip) : '') + (s.mfa ? ' · with authenticator' : '') + '</small></div>' +
      (s.current ? '' : '<button type="button" class="c-btn-link danger" data-sec-end="' + esc(s.session_id) + '">End</button>') + '</li>';
  }

  function open(extra) {
    if (typeof extra === 'function') lastExtra = extra;
    Promise.all([GH.api('/auth/mfa'), GH.api('/auth/sessions'), lastExtra ? lastExtra().catch(function () { return ''; }) : '']).then(function (r) {
      var m = r[0].mfa || {}, list = r[1].sessions || [];
      var auth = m.enabled
        ? '<p><span class="status status-active">Authenticator app on</span> since ' + esc(GH.dateTime(m.enabled_at)) + '. ' + esc(policyText(m)) + '</p>' +
          '<p class="sub">' + m.recovery_left + ' of 10 recovery codes left.</p>' +
          '<div class="sec-row"><label class="c-field" style="margin:0"><input id="secCode" class="mfa-code" inputmode="numeric" maxlength="9" placeholder="Code" aria-label="Current authenticator code or a recovery code" style="max-width:170px"></label>' +
          '<button type="button" class="c-btn" data-sec="recovery">New recovery codes</button>' +
          (m.policy === 'required' ? '' : '<button type="button" class="c-btn-link danger" data-sec="disable">Turn off</button>') + '</div><div id="secOut"></div>'
        : m.policy === 'off' ? '<p>' + esc(policyText(m)) + '</p>'
        : '<p><span class="status status-change">Authenticator app off</span> ' + esc(policyText(m)) + '</p>' +
          '<p class="sub">With it on, a password alone no longer opens this login: a 6-digit code from a phone app is needed too.</p>' +
          '<button type="button" class="c-btn c-btn-primary" data-sec="setup">Set up authenticator app</button>';
      var sess = '<ul class="sec-sessions">' + (list.length ? list.map(sessionRow).join('') : '<li class="sub">No sessions recorded yet. Sessions are listed from the next sign-in.</li>') + '</ul>' +
        (list.filter(function (s) { return !s.current; }).length ? '<button type="button" class="c-btn" data-sec="others">Sign out everywhere else</button>' : '');
      GH.openSheet('Security',
        '<section class="sec-block"><h3>Two-step sign-in</h3>' + auth + '</section>' +
        '<section class="sec-block"><h3>Where you are signed in</h3>' + sess + '</section>' +
        (r[2] || '') +
        '<section class="sec-block"><h3>Email and text-message codes</h3><p class="sub">Not set up on this server. Sending codes by email or SMS needs an email service (for example Amazon SES with a verified sender) or an SMS provider; until one is configured, GoldenHour uses the authenticator app and recovery codes only.</p></section>');
      $('#sheetBody').dataset.secAccount = r[0].mfa ? '1' : '';
    }).catch(function (e) { GH.toast(e.message); });
  }

  function codeIn() { return (($('#secCode') || {}).value || '').trim(); }
  document.addEventListener('click', function (e) {
    var t = e.target; if (!t || !t.closest || !t.closest('#sheetBody')) return;
    var end = t.closest('[data-sec-end]');
    if (end) {
      end.disabled = true;
      return GH.api('/auth/sessions/' + encodeURIComponent(end.dataset.secEnd) + '/revoke', { method: 'POST', body: {} })
        .then(function () { GH.toast('That session was signed out'); open(); }).catch(function (x) { GH.toast(x.message); end.disabled = false; });
    }
    var b = t.closest('[data-sec]'); if (!b) return;
    var what = b.dataset.sec;
    if (what === 'setup') {
      GH.closeSheet();
      var who = GH.session() ? { username: GH.session().username } : { username: '' };
      if (window.GHShowMfaSetup) window.GHShowMfaSetup(who, false);
      return;
    }
    if (what === 'others') {
      if (!window.confirm('Sign out every other browser and device using this login?')) return;
      return GH.api('/auth/sessions/revoke-others', { method: 'POST', body: {} })
        .then(function (r) { GH.toast(r.ended + ' other session' + (r.ended === 1 ? '' : 's') + ' signed out'); open(); }).catch(function (x) { GH.toast(x.message); });
    }
    if (what === 'recovery') {
      b.disabled = true;
      return GH.api('/auth/mfa/recovery', { method: 'POST', body: { code: codeIn() } }).then(function (r) {
        $('#secOut').innerHTML = '<p style="margin-top:12px">New recovery codes — shown only now; the old ones no longer work.</p><ol class="mfa-recovery">' +
          (r.recovery_codes || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol>';
      }).catch(function (x) { GH.toast(x.message); }).then(function () { b.disabled = false; });
    }
    if (what === 'disable') {
      if (!window.confirm('Turn off the authenticator app for this login? A password alone will open it again, and other sessions are signed out.')) return;
      b.disabled = true;
      return GH.api('/auth/mfa/disable', { method: 'POST', body: { code: codeIn() } }).then(function (body) {
        GH.saveSession({ token: body.token, username: body.account.username });
        GH.toast('Authenticator app turned off'); open();
      }).catch(function (x) { GH.toast(x.message); b.disabled = false; });
    }
  });

  window.GHSecurity = { open: open };
})();
