/* ============================================================================
   Sign-in for hospital ER desks and GoldenHour administrators.

   POST /api/v1/auth/login            { username, password } → { token, account, hospital }
   GET  /api/v1/auth/me               the signed-in account and its hospital
   POST /api/v1/auth/change-password  { current_password, new_password } → fresh session
   POST /api/v1/auth/logout           ends every session of this login
   POST /api/v1/auth/activate/lookup  { code } → which hospital the activation code is for
   POST /api/v1/auth/activate         { code, username, password } → the hospital's first session
   GET  /api/v1/auth/device/challenge → { challenge } for the PC to sign at sign-in
   POST /api/v1/auth/device/wait      { device_ticket } → session once an administrator approved this PC
   POST /api/v1/auth/mfa/verify       { mfa_token, code } → session (second step of sign-in)
   GET  /api/v1/auth/mfa              this login's second-factor status
   POST /api/v1/auth/mfa/setup        → { secret, otpauth_uri, qr_svg } (not yet active)
   POST /api/v1/auth/mfa/confirm      { code } → { recovery_codes, session } (now active)
   POST /api/v1/auth/mfa/recovery     { code } → new recovery codes (old ones stop working)

   There is no public registration: accounts are created by an administrator
   (routes/adminRoutes.js) or at first run (authService.bootstrap). A
   hospital whose login was created with an activation code chooses its own
   username and password here.
   ========================================================================== */
'use strict';
const express = require('express');
const router = express.Router();
const auth = require('../services/authService');
const { requireAuth } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/protect');
const { publicView } = require('../store/accountStore');
const audit = require('../services/auditService');
const devices = require('../services/deviceService');
const adminDoor = require('../services/adminDoor');

/* What a session records about where it was signed in (sessionService). */
/* `device`: what the PC says about itself at sign-in; `did`: the device of a
   session that is already open (a new password keeps the same PC). */
const meta = req => ({ userAgent: req.get('user-agent') || '', ip: req.ip, device: (req.body || {}).device, did: req.deviceId || undefined, admins: adminDoor.allows(req) });

/* What the audit log says about the PC, at any kind of sign-in. */
function noteDevice(result) {
  const d = result.device && (result.device.device || (result.device.device_id ? result.device : null));
  if (!d) return;
  const about = { username: d.username, hospital_id: d.hospital_id, device: devices.nameOf(d), device_id: d.device_id };
  if (result.fresh || (result.device && result.device.fresh)) audit.record('AUTH', result.ok ? 'DEVICE_SEEN' : 'DEVICE_WAITING', about, { kind: 'auth' });
  if (result.reason === 'DEVICE_REMOVED' || result.reason === 'DEVICE_REFUSED') audit.record('AUTH', 'DEVICE_BLOCKED', about, { kind: 'auth' });
}
/* The right password on a PC that may not open the desk (yet). */
function deviceAnswer(res, result) {
  noteDevice(result);
  return res.status(result.status).json({ success: false, reason: result.reason, message: result.message, now: result.now,
    device_ticket: result.device_ticket, device_id: result.device_id, username: result.username, hospital: result.hospital,
    device: result.device ? { name: devices.nameOf(result.device), requested_at: result.device.requested_at } : undefined, activated: result.activated });
}
const DEVICE_REASON = /^(DEVICE_|TOO_MANY_WAITING$)/;

/* Per client address. The per-account lockout in authService is what stops a
   guess against one login from many addresses. */
const loginLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 30, name: 'sign-in attempts' });
/* Codes are 80 random bits, so this is about noise, not about guessing. */
const activationLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 20, name: 'activation attempts' });

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { username, password, site } = req.body || {};
    /* The same answer whatever name or password was typed. */
    if (site === 'admin' && !adminDoor.allows(req)) return res.status(403).json(adminDoor.REFUSED);
    const result = await auth.login(username, password, site === 'admin' || site === 'desk' ? site : null, meta(req));
    if (result.ok && result.mfa) {
      audit.record('AUTH', 'PASSWORD_OK_MFA_PENDING', { username: result.mfa.username }, { kind: 'auth' });
      return res.json({ success: true, mfa_required: true, mfa_token: result.mfa.mfa_token, expires_in: result.mfa.expires_in });
    }
    if (!result.ok && DEVICE_REASON.test(result.reason)) return deviceAnswer(res, result);
    if (!result.ok) {
      if (result.retry_after) res.setHeader('Retry-After', String(result.retry_after));
      audit.record('AUTH', 'SIGN_IN_FAILED', { username: String(username || '').slice(0, 64).toLowerCase(), reason: result.reason }, { kind: 'auth' });
      return res.status(result.status).json({ success: false, reason: result.reason, message: result.message, site: result.site });
    }
    noteDevice(result);
    audit.record('AUTH', 'SIGNED_IN', { username: result.session.account.username, hospital_id: result.session.account.hospital_id }, { kind: 'auth' });
    res.json(Object.assign({ success: true }, result.session));
  } catch (err) { next(err); }
});

/* ── approved devices (services/deviceService.js) ───────────────────────── */
router.get('/device/challenge', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(Object.assign({ success: true }, devices.challenge())); });

/* A PC waiting for approval asks every few seconds; several may share one
   hospital's address. */
const waitLimiter = createRateLimiter({ windowMs: 60_000, max: 240, name: 'approval checks' });
router.post('/device/wait', waitLimiter, async (req, res, next) => {
  try {
    const result = await auth.waitForDevice((req.body || {}).device_ticket, req.get('x-goldenhour-device'), meta(req));
    if (!result.ok) return res.status(result.status).json({ success: false, reason: result.reason, message: result.message, now: result.now });
    audit.record('AUTH', 'SIGNED_IN', { username: result.session.account.username, hospital_id: result.session.account.hospital_id }, { kind: 'auth' });
    res.json(Object.assign({ success: true }, result.session));
  } catch (err) { next(err); }
});

router.get('/me', requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), (req, res) => {
  res.json({ success: true, account: publicView(req.account), hospital: auth.hospitalFor(req.account), security: auth.securityView(req.account) });
});

/* ── second factor ──────────────────────────────────────────────────────── */
router.post('/mfa/verify', loginLimiter, async (req, res, next) => {
  try {
    const { mfa_token, code } = req.body || {};
    const result = await auth.verifyMfa(mfa_token, code, meta(req));
    if (!result.ok && DEVICE_REASON.test(result.reason)) return deviceAnswer(res, result);
    if (!result.ok) {
      if (result.retry_after) res.setHeader('Retry-After', String(result.retry_after));
      audit.record('AUTH', 'MFA_FAILED', { reason: result.reason }, { kind: 'auth' });
      return res.status(result.status).json({ success: false, reason: result.reason, message: result.message });
    }
    noteDevice(result);
    audit.record('AUTH', result.used_recovery ? 'SIGNED_IN_RECOVERY_CODE' : 'SIGNED_IN',
      { username: result.session.account.username, mfa: true, recovery_left: result.recovery_left }, { kind: 'auth' });
    res.json(Object.assign({ success: true, used_recovery: result.used_recovery, recovery_left: result.recovery_left }, result.session));
  } catch (err) { next(err); }
});

/* Any login: administrators (required in production) and hospital logins
   (optional, or required by an administrator for that login). */
const mfaRoute = requireAuth(null, { allowMfaSetup: true });
router.get('/mfa', mfaRoute, (req, res) => res.json({ success: true, mfa: auth.mfaStatus(req.account) }));

router.post('/mfa/setup', loginLimiter, mfaRoute, async (req, res, next) => {
  try {
    const r = await auth.startMfaEnrolment(req.account);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    res.json({ success: true, secret: r.secret, otpauth_uri: r.otpauth_uri, qr_svg: r.qr_svg });
  } catch (err) { next(err); }
});

router.post('/mfa/confirm', loginLimiter, mfaRoute, async (req, res, next) => {
  try {
    const r = await auth.confirmMfaEnrolment(req.account, (req.body || {}).code, meta(req));
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('AUTH', 'MFA_ENABLED', { username: req.account.username }, { kind: 'auth' });
    res.json(Object.assign({ success: true, recovery_codes: r.recovery_codes }, r.session));
  } catch (err) { next(err); }
});

router.post('/mfa/recovery', loginLimiter, requireAuth(null), async (req, res, next) => {
  try {
    const r = await auth.regenerateRecovery(req.account, (req.body || {}).code);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('AUTH', 'MFA_RECOVERY_REGENERATED', { username: req.account.username }, { kind: 'auth' });
    res.json({ success: true, recovery_codes: r.recovery_codes });
  } catch (err) { next(err); }
});

router.post('/mfa/disable', loginLimiter, requireAuth(null), async (req, res, next) => {
  try {
    const r = await auth.disableMfa(req.account, (req.body || {}).code, meta(req));
    if (!r.ok) {
      if (r.retry_after) res.setHeader('Retry-After', String(r.retry_after));
      return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    }
    audit.record('AUTH', 'MFA_DISABLED', { username: req.account.username }, { kind: 'auth' });
    res.json(Object.assign({ success: true }, r.session));
  } catch (err) { next(err); }
});

/* ── sessions: where this login is signed in ────────────────────────────── */
router.get('/sessions', requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), async (req, res, next) => {
  try { res.json({ success: true, sessions: await auth.listSessions(req.account, req.sid), current_tracked: !!req.sid }); }
  catch (err) { next(err); }
});
router.post('/sessions/:sid/revoke', requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), async (req, res, next) => {
  try {
    const ok = await auth.endSession(req.account, String(req.params.sid));
    if (!ok) return res.status(404).json({ success: false, reason: 'NOT_FOUND', message: 'No such session for this login.' });
    audit.record('AUTH', 'SESSION_ENDED', { username: req.account.username, own: req.params.sid === req.sid }, { kind: 'auth' });
    res.json({ success: true });
  } catch (err) { next(err); }
});
router.post('/sessions/revoke-others', requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), async (req, res, next) => {
  try {
    const n = await auth.endOtherSessions(req.account, req.sid);
    audit.record('AUTH', 'OTHER_SESSIONS_ENDED', { username: req.account.username, count: n }, { kind: 'auth' });
    res.json({ success: true, ended: n });
  } catch (err) { next(err); }
});

router.post('/change-password', loginLimiter, requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body || {};
    const result = await auth.changePassword(req.account, current_password, new_password, req.mfa, meta(req));
    if (!result.ok) return res.status(result.status).json({ success: false, reason: result.reason, message: result.message });
    audit.record('AUTH', 'PASSWORD_CHANGED', { username: req.account.username }, { kind: 'auth' });
    res.json(Object.assign({ success: true }, result.session));
  } catch (err) { next(err); }
});

router.post('/logout', requireAuth(null, { allowPasswordChange: true, allowMfaSetup: true }), async (req, res, next) => {
  try { await auth.signOutEverywhere(req.account); res.json({ success: true }); }
  catch (err) { next(err); }
});

/* An ambulance's phone signs in with the one-time code from the
   administrator, and reports the phone it is installed on. */
router.post('/ambulance/pair', activationLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const r = await require('../services/ambulanceService').pair(b.code, b.device);
    if (!r.ok) return res.status(r.status).json({ success: false, reason: r.reason, message: r.message });
    audit.record('ADMIN', 'AMBULANCE_SIGNED_IN', { ambulance_id: r.ambulance.ambulance_id, registration: r.ambulance.registration,
      model: r.ambulance.device && r.ambulance.device.model }, { kind: 'ambulance' });
    res.json({ success: true, token: r.token, expires_in: r.expires_in, ambulance: r.ambulance });
  } catch (err) { next(err); }
});

router.post('/activate/lookup', activationLimiter, async (req, res, next) => {
  try {
    const result = await auth.lookupActivation((req.body || {}).code);
    if (!result.ok) return res.status(result.status).json({ success: false, reason: result.reason, message: result.message });
    res.json({ success: true, hospital: result.hospital, expires_at: result.expires_at });
  } catch (err) { next(err); }
});

router.post('/activate', activationLimiter, async (req, res, next) => {
  try {
    const { code, username, password } = req.body || {};
    const result = await auth.activate(code, username, password, meta(req));
    if (!result.ok && DEVICE_REASON.test(result.reason)) {
      audit.record('AUTH', 'ACCOUNT_ACTIVATED', { username: result.username, hospital_id: result.hospital_id }, { kind: 'auth' });
      return deviceAnswer(res, result);
    }
    if (!result.ok) {
      if (['INVALID_CODE', 'CODE_EXPIRED'].includes(result.reason)) {
        audit.record('AUTH', 'ACTIVATION_FAILED', { reason: result.reason }, { kind: 'auth' });
      }
      return res.status(result.status).json({ success: false, reason: result.reason, message: result.message });
    }
    noteDevice(result);
    audit.record('AUTH', 'ACCOUNT_ACTIVATED', { username: result.session.account.username, hospital_id: result.session.account.hospital_id }, { kind: 'auth' });
    res.status(201).json(Object.assign({ success: true }, result.session));
  } catch (err) { next(err); }
});

module.exports = router;
