/* ============================================================================
   requireAuth(roles, options) — the only way into a signed-in endpoint.

   Verifies the bearer token and the account behind it (see authService.verify)
   on every request, puts the account on req.account, and refuses an account
   that still has to change its temporary password unless the route opts in
   with { allowPasswordChange: true } (the change-password route itself), and
   an administrator who must still enrol a second factor (ADMIN_MFA=required)
   unless the route opts in with { allowMfaSetup: true }.
   ========================================================================== */
'use strict';
const auth = require('../services/authService');
const adminDoor = require('../services/adminDoor');

function requireAuth(roles, options) {
  const allowed = roles && roles.length ? roles : null;
  const opts = options || {};
  return async function (req, res, next) {
    try {
      const result = await auth.verify(auth.bearer(req), req.get('x-goldenhour-device'));
      if (!result.ok) return res.status(result.status).json({ success: false, reason: result.reason, message: result.message, now: result.now });
      const account = result.account;
      /* An administrator's session works only where administration does. */
      if (account.role === 'SUPER_ADMIN' && !adminDoor.allows(req)) return res.status(403).json(adminDoor.REFUSED);
      if (allowed && allowed.indexOf(account.role) === -1) {
        return res.status(403).json({ success: false, reason: 'FORBIDDEN', message: 'This login cannot open that page.' });
      }
      if (account.must_change_password && !opts.allowPasswordChange) {
        return res.status(403).json({ success: false, reason: 'PASSWORD_CHANGE_REQUIRED', message: 'Set a new password before continuing.' });
      }
      if (result.mfa_setup_required && !opts.allowMfaSetup) {
        return res.status(403).json({ success: false, reason: 'MFA_SETUP_REQUIRED', message: 'Set up your authenticator app before continuing.' });
      }
      req.account = account;
      req.mfa = !!result.mfa;
      req.sid = result.sid || null;
      req.deviceId = result.did || null;
      next();
    } catch (err) { next(err); }
  };
}

module.exports = { requireAuth };
