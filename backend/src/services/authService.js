/* ============================================================================
   Central sign-in for GoldenHour.

   One central server, one account database. Each hospital has its own login;
   signing in opens that hospital's ER desk and nothing else, because the
   hospital a desk acts for comes from the signed token — never from the URL,
   a header, the IP address or anything else the browser can change.

   Rules:
   * Passwords are bcrypt hashes. A temporary password set by an administrator
     must be changed at first sign-in; until then the desk API refuses.
   * Five wrong passwords lock the account for 15 minutes. "No such user" and
     "wrong password" give the same answer and take the same time.
   * A token names its account and the account's token_version. Disabling an
     account, resetting its password or signing out everywhere bumps the
     version, which voids every token issued before — so a disabled hospital
     is locked out on its very next request, not when its token expires.
   * Activation: the administrator creates a hospital's login as PENDING with
     a random one-time code (shown once, stored as a SHA-256, valid for 7
     days). The hospital enters the code, then chooses its own username and
     password; the code is then spent.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const adminDoor = require('./adminDoor');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getAccounts } = require('../store');
const { publicView } = require('../store/accountStore');
const directory = require('./directoryService');
const mfa = require('./mfaService');
const sessions = require('./sessionService');
const devices = require('./deviceService');

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 11;
const MIN_PASSWORD = 10;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const TOKEN_TTL = process.env.JWT_TTL || '12h';
const ROLES = ['SUPER_ADMIN', 'HOSPITAL_STAFF'];
const USERNAME_RE = /^[a-z0-9._-]{3,64}$/;
const USERNAME_RULE = 'Usernames are 3–64 characters: letters, digits, dot, dash or underscore.';
const ACTIVATION_DAYS = Number(process.env.ACTIVATION_DAYS) || 7;
/* Crockford base32 (no I, L, O or U), so a code read over the phone survives:
   typed O is read as 0 and I or L as 1. 16 symbols = 80 random bits. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/* A real bcrypt hash of a random string, compared against when the user does
   not exist so both paths take the same time. */
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 4);

let ephemeralSecret = null;
function secret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  /* Development only (production refuses to boot without one): a random
     per-process secret, so sign-in works out of the box and nobody can
     forge a token with a value printed in the repository. Restarting the
     server signs everybody out. */
  if (!ephemeralSecret) ephemeralSecret = crypto.randomBytes(48).toString('base64url');
  return ephemeralSecret;
}

function hashPassword(pw) { return bcrypt.hash(String(pw), BCRYPT_ROUNDS); }

/** A readable temporary password: no 0/O/1/l/I, grouped for reading aloud. */
function generatePassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(15);
  let s = '';
  for (let i = 0; i < 15; i++) s += alphabet[bytes[i] % alphabet.length];
  return s.slice(0, 5) + '-' + s.slice(5, 10) + '-' + s.slice(10);
}

function passwordProblem(pw, username) {
  const p = String(pw || '');
  if (p.length < MIN_PASSWORD) return 'Use at least ' + MIN_PASSWORD + ' characters.';
  if (p.length > 200) return 'That password is too long.';
  if (username && p.toLowerCase().indexOf(String(username).toLowerCase()) !== -1) return 'The password must not contain the username.';
  if (/^(.)\1+$/.test(p)) return 'That password is too easy to guess.';
  if (['password123', 'goldenhour1', '1234567890', 'qwertyuiop'].includes(p.toLowerCase())) return 'That password is too easy to guess.';
  return null;
}

function normaliseUsername(u) { return String(u || '').trim().toLowerCase(); }

function activeHospital(id) {
  const h = id == null ? null : directory.get(id);
  return h && h.active !== false ? h : null;
}

/* A login makes a hospital receive cases, chosen by distance. Where its
   position is only an estimate (a pincode or district centre can be tens of
   kilometres off), an administrator puts the pin on the hospital first. */
const UNPLACED = { ok: false, status: 409, reason: 'LOCATION_NOT_CONFIRMED',
  message: 'Its place on the map is only an estimate. Put the pin on the hospital first, then create the login.' };

function hospitalFor(account) {
  if (!account || account.hospital_id == null) return null;
  const h = directory.get(account.hospital_id);
  if (!h) return { hospital_id: account.hospital_id, name: 'Hospital #' + account.hospital_id };
  return {
    hospital_id: h.hospital_id, name: h.name, state: h.state, district: h.district, pincode: h.pincode,
    lat: h.lat, lng: h.lng, contact: h.contact, ownership: h.ownership, coord_source: h.coord_source,
    logo_url: require('./brandingService').logoUrl(h.hospital_id),
  };
}

/* mf: 1 marks a session that passed the second factor. */
/* meta { userAgent, ip }: when given (every sign-in through the API), the
   token gets a session (`sid`) the login can see and end. */
function issueToken(account, withMfa, meta) {
  const claims = { sub: String(account.account_id), role: account.role, hospital_id: account.hospital_id, tv: account.token_version || 0 };
  if (withMfa) claims.mf = 1;
  if (meta && meta.did) claims.did = meta.did;   // the approved device this session belongs to (deviceService)
  if (meta) claims.sid = sessions.create(account, Object.assign({}, meta, { mfa: !!withMfa })).session_id;
  return jwt.sign(claims, secret(), { expiresIn: TOKEN_TTL, algorithm: 'HS256' });
}

/* Whether this administrator still has to enrol a second factor. */
/* Hospital logins: HOSPITAL_MFA = optional (default: each login may turn
   it on) | required (every hospital login) | off (not offered); and an
   administrator can require it for one hospital login (mfa_required). */
function hospitalMfaPolicy(account) {
  const v = String(process.env.HOSPITAL_MFA || '').trim().toLowerCase();
  const base = ['required', 'optional', 'off'].includes(v) ? v : 'optional';
  if (account && account.mfa_required) return 'required';
  return base;
}
function mfaPolicyFor(account) {
  if (!account) return 'off';
  return account.role === 'SUPER_ADMIN' ? mfa.policy() : hospitalMfaPolicy(account);
}
function mfaSetupRequired(account) {
  return !!account && !account.mfa_enabled_at && mfaPolicyFor(account) === 'required';
}
function tokenTtlMs() {
  const m = /^(\d+)\s*([smhd])$/.exec(String(TOKEN_TTL).trim());
  return m ? Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]] : 12 * 36e5;
}
/* ── Sign-in timeouts ──────────────────────────────────────────────────────
   relogin_minutes: how long a page may be closed (or the browser left)
   before the next visit asks for the password again. 0 = never: a dedicated
   ER wall screen. Per hospital login (set by an administrator), else
   DESK_RELOGIN_MINUTES (default 5). Administrators: ADMIN_RELOGIN_MINUTES
   (default 5, never 0) and ADMIN_IDLE_MINUTES (default 30): signed out
   after that long without activity even with the page open. */
const RELOGIN_CHOICES = [0, 5, 15, 30, 60, 240, 720];
function envMinutes(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function reloginMinutes(account) {
  if (!account) return 5;
  if (account.role === 'SUPER_ADMIN') return envMinutes('ADMIN_RELOGIN_MINUTES', 5, 1, 60);
  if (account.relogin_minutes != null) return Number(account.relogin_minutes);
  return envMinutes('DESK_RELOGIN_MINUTES', 5, 0, 720);
}
function securityView(account) {
  const admin = !!account && account.role === 'SUPER_ADMIN';
  return {
    mfa_policy: mfaPolicyFor(account), mfa_enabled: !!(account && account.mfa_enabled_at), mfa_setup_required: mfaSetupRequired(account),
    relogin_minutes: reloginMinutes(account),
    idle_minutes: admin ? envMinutes('ADMIN_IDLE_MINUTES', 30, 5, 240) : 0,
  };
}

async function setReloginMinutes(accountId, minutes) {
  const a = await getAccounts().findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such login.' };
  if (a.role !== 'HOSPITAL_STAFF') return { ok: false, status: 400, reason: 'NOT_HOSPITAL', message: 'Administrator sign-in times are set on the server.' };
  const value = minutes === null || minutes === '' || minutes === 'default' ? null : Number(minutes);
  if (value !== null && RELOGIN_CHOICES.indexOf(value) === -1) {
    return { ok: false, status: 400, reason: 'BAD_VALUE', message: 'Choose one of: default, ' + RELOGIN_CHOICES.join(', ') + ' minutes.' };
  }
  const updated = await getAccounts().update(a.account_id, { relogin_minutes: value });
  return { ok: true, account: publicView(updated), relogin_minutes: reloginMinutes(updated), default_minutes: envMinutes('DESK_RELOGIN_MINUTES', 5, 0, 720) };
}

function sessionBody(account, token) {
  return { token, device_id: (jwt.decode(token) || {}).did || null, expires_in: TOKEN_TTL, account: publicView(account), hospital: hospitalFor(account), security: securityView(account) };
}

/* The last step of every sign-in: which PC is this, and may it open this
   hospital's desk? A PC nobody has decided about gets no session but a
   ticket, with which it asks again (waitForDevice) until it is approved. */
async function admit(account, withMfa, meta) {
  if (account.role !== 'HOSPITAL_STAFF' || !meta) return { ok: true, meta };
  const r = await devices.admit(account, meta.device, { agent: sessions.describeAgent(meta.userAgent), ip: sessions.shortIp(meta.ip) });
  if (r.ok) return { ok: true, meta: Object.assign({}, meta, { did: r.device_id }), device: r };
  if (r.reason === 'DEVICE_PENDING') {
    r.device_ticket = jwt.sign(Object.assign({ sub: String(account.account_id), kind: 'device', did: r.device_id, tv: account.token_version || 0 }, withMfa ? { mf: 1 } : {}),
      secret(), { expiresIn: '24h', algorithm: 'HS256' });
    r.hospital = hospitalFor(account);
  }
  return r;
}
function signedIn(account, withMfa, gate) { return { session: sessionBody(account, issueToken(account, withMfa, gate.meta)), device: gate.device }; }

/** A waiting PC asks whether it has been approved: its session, or still 403. */
async function waitForDevice(ticket, proof, meta) {
  let claims;
  try { claims = jwt.verify(String(ticket || ''), secret(), { algorithms: ['HS256'] }); } catch (_) { claims = null; }
  const account = claims && claims.kind === 'device' ? await getAccounts().findById(claims.sub) : null;
  if (!account || (account.token_version || 0) !== (claims.tv || 0) || account.status !== 'ACTIVE' || (account.mfa_enabled_at && !claims.mf)) {
    return { ok: false, status: 401, reason: 'DEVICE_TICKET', message: 'Sign in again.' };
  }
  const r = devices.check(account.hospital_id, claims.did, proof);
  if (!r.ok) return Object.assign({}, r, { status: 403 });
  const updated = await getAccounts().update(account.account_id, { last_login_at: new Date().toISOString() });
  return Object.assign({ ok: true }, signedIn(updated, !!claims.mf, { meta: Object.assign({}, meta, { did: claims.did }) }));
}

/**
 * @returns {Promise<{ok:true, session}|{ok:false, status, reason, message, retry_after?}>}
 */
/* site: 'admin' (the console at /admin/) or 'desk' (the ER desk at
   /hospital/). Each site signs in only its own kind of login; without a site
   (older clients, scripts) both are accepted. */
async function login(username, password, site, meta) {
  const accounts = getAccounts();
  const name = normaliseUsername(username);
  if (!name || !password) return { ok: false, status: 400, reason: 'MISSING', message: 'Enter your username and password.' };

  /* Where administrators may not sign in (adminDoor), an administrator's name
     is answered exactly like a name that does not exist, and wrong passwords
     there cannot lock the login. */
  const found = await accounts.findByUsername(name);
  const account = found && found.role === 'SUPER_ADMIN' && meta && meta.admins === false ? null : found;
  const ok = await bcrypt.compare(String(password), account && account.password_hash ? account.password_hash : DUMMY_HASH)
    && !!(account && account.password_hash);
  const now = Date.now();

  if (account && account.locked_until && new Date(account.locked_until).getTime() > now) {
    const mins = Math.ceil((new Date(account.locked_until).getTime() - now) / 60000);
    return { ok: false, status: 423, reason: 'LOCKED', retry_after: mins * 60,
      message: 'Too many wrong passwords. Try again in ' + mins + ' minute' + (mins === 1 ? '' : 's') + ', or ask your administrator.' };
  }
  if (!account || !ok) {
    if (account) {
      const failed = (account.failed_attempts || 0) + 1;
      const patch = { failed_attempts: failed };
      if (failed >= MAX_FAILED) { patch.locked_until = new Date(now + LOCK_MINUTES * 60000).toISOString(); patch.failed_attempts = 0; }
      await accounts.update(account.account_id, patch);
      if (patch.locked_until) {
        return { ok: false, status: 423, reason: 'LOCKED', retry_after: LOCK_MINUTES * 60,
          message: 'Too many wrong passwords. This login is locked for ' + LOCK_MINUTES + ' minutes.' };
      }
      return { ok: false, status: 401, reason: 'INVALID', remaining: MAX_FAILED - failed,
        message: 'Username or password is incorrect. ' + (MAX_FAILED - failed) + ' tr' + (MAX_FAILED - failed === 1 ? 'y' : 'ies') + ' left.' };
    }
    return { ok: false, status: 401, reason: 'INVALID', message: 'Username or password is incorrect.' };
  }
  if (account.status !== 'ACTIVE') {
    return { ok: false, status: 403, reason: 'DISABLED', message: 'This login has been disabled. Contact your GoldenHour administrator.' };
  }
  if (account.role === 'HOSPITAL_STAFF' && !activeHospital(account.hospital_id)) {
    return { ok: false, status: 403, reason: 'NO_HOSPITAL', message: 'This login is not linked to a hospital on GoldenHour.' };
  }
  if (site === 'admin' && account.role !== 'SUPER_ADMIN') {
    return { ok: false, status: 403, reason: 'WRONG_SITE', site: 'desk', message: 'This is the administrator sign-in. ER desks sign in at /hospital/.' };
  }
  if (site === 'desk' && account.role === 'SUPER_ADMIN') {
    return { ok: false, status: 403, reason: 'WRONG_SITE', site: 'admin', message: 'Administrators sign in at /admin/.' };
  }
  /* Enrolled in a second factor: the password alone opens nothing. A short
     ticket lets the next request (verifyMfa) finish the sign-in. */
  if (account.mfa_enabled_at && account.mfa_secret) {
    const ticket = jwt.sign({ sub: String(account.account_id), kind: 'mfa', tv: account.token_version || 0 }, secret(),
      { expiresIn: MFA_TICKET_S, algorithm: 'HS256' });
    return { ok: true, mfa: { mfa_token: ticket, expires_in: MFA_TICKET_S, username: account.username } };
  }
  const gate = await admit(account, false, meta);
  const updated = await accounts.update(account.account_id, Object.assign({ failed_attempts: 0, locked_until: null }, gate.ok ? { last_login_at: new Date().toISOString() } : {}));
  if (!gate.ok) return Object.assign({ username: updated.username }, gate);
  return Object.assign({ ok: true }, signedIn(updated, false, gate));
}

const MFA_TICKET_S = 300;

async function failedAttempt(account) {
  const failed = (account.failed_attempts || 0) + 1;
  const patch = { failed_attempts: failed };
  if (failed >= MAX_FAILED) { patch.locked_until = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString(); patch.failed_attempts = 0; }
  await getAccounts().update(account.account_id, patch);
  if (patch.locked_until) {
    return { ok: false, status: 423, reason: 'LOCKED', retry_after: LOCK_MINUTES * 60,
      message: 'Too many wrong codes. This login is locked for ' + LOCK_MINUTES + ' minutes.' };
  }
  return null;
}

/**
 * Second step of sign-in: the ticket from login() plus a 6-digit code from
 * the authenticator app, or one of the recovery codes.
 */
async function verifyMfa(ticket, code, meta) {
  const accounts = getAccounts();
  let claims;
  try { claims = jwt.verify(String(ticket || ''), secret(), { algorithms: ['HS256'] }); }
  catch (_) { return { ok: false, status: 401, reason: 'MFA_TICKET', message: 'That took too long. Sign in again.' }; }
  if (claims.kind !== 'mfa') return { ok: false, status: 401, reason: 'MFA_TICKET', message: 'Sign in again.' };
  const account = await accounts.findById(claims.sub);
  if (!account || (account.token_version || 0) !== (claims.tv || 0) || !account.mfa_enabled_at) {
    return { ok: false, status: 401, reason: 'MFA_TICKET', message: 'Sign in again.' };
  }
  if (account.role === 'SUPER_ADMIN' && meta && meta.admins === false) return { ok: false, status: 403, reason: adminDoor.REFUSED.reason, message: adminDoor.REFUSED.message };
  if (account.status !== 'ACTIVE') return { ok: false, status: 403, reason: 'DISABLED', message: 'This login has been disabled.' };
  const now = Date.now();
  if (account.locked_until && new Date(account.locked_until).getTime() > now) {
    const mins = Math.ceil((new Date(account.locked_until).getTime() - now) / 60000);
    return { ok: false, status: 423, reason: 'LOCKED', retry_after: mins * 60, message: 'Too many wrong codes. Try again in ' + mins + ' minute' + (mins === 1 ? '' : 's') + '.' };
  }
  const patch = { failed_attempts: 0, locked_until: null, last_login_at: new Date(now).toISOString() };
  let usedRecovery = false, recoveryLeft = null;
  const secretB32 = mfa.open(account.mfa_secret);
  const step = secretB32 ? mfa.checkCode(secretB32, code, { now, lastStep: account.mfa_last_step }) : null;
  if (step != null) patch.mfa_last_step = step;
  else if (mfa.looksLikeRecovery(code)) {
    const used = mfa.useRecovery(account.mfa_recovery, code);
    if (used) { patch.mfa_recovery = used.json; usedRecovery = true; recoveryLeft = used.remaining.length; }
  }
  if (step == null && !usedRecovery) {
    const locked = await failedAttempt(account);
    if (locked) return locked;
    return { ok: false, status: 401, reason: 'MFA_INVALID', message: 'That code is not right. Use the current 6-digit code from your authenticator app, or a recovery code.' };
  }
  const gate = await admit(account, true, meta);
  if (!gate.ok) delete patch.last_login_at;
  const updated = await accounts.update(account.account_id, patch);
  if (!gate.ok) return Object.assign({ username: updated.username }, gate);
  return Object.assign({ ok: true, used_recovery: usedRecovery, recovery_left: recoveryLeft }, signedIn(updated, true, gate));
}

/* Enrolment: a new secret waits (sealed) until a code from it is confirmed. */
async function startMfaEnrolment(account) {
  if (account.mfa_enabled_at) return { ok: false, status: 409, reason: 'MFA_ENABLED', message: 'A second factor is already set up for this login.' };
  const secretB32 = mfa.newSecret();
  await getAccounts().update(account.account_id, { mfa_pending_secret: mfa.seal(secretB32) });
  const uri = mfa.otpauthUri(secretB32, account.username);
  return { ok: true, secret: secretB32.replace(/(.{4})/g, '$1 ').trim(), otpauth_uri: uri, qr_svg: await mfa.qrSvg(uri) };
}

async function confirmMfaEnrolment(account, code, meta) {
  const fresh = await getAccounts().findById(account.account_id);
  const pending = fresh && mfa.open(fresh.mfa_pending_secret);
  if (!pending) return { ok: false, status: 400, reason: 'MFA_NOT_STARTED', message: 'Start the set-up again.' };
  const step = mfa.checkCode(pending, code);
  if (step == null) return { ok: false, status: 400, reason: 'MFA_INVALID', message: 'That code is not right. Check the phone\'s clock is set automatically, and enter the code showing now.' };
  const codes = mfa.newRecoveryCodes();
  const updated = await getAccounts().update(fresh.account_id, {
    mfa_secret: mfa.seal(pending), mfa_pending_secret: null, mfa_enabled_at: new Date().toISOString(), mfa_last_step: step,
    mfa_recovery: JSON.stringify(codes.map(mfa.hashRecovery)), token_version: (fresh.token_version || 0) + 1,
  });
  /* Every other session ends; this one continues with the second factor. */
  return { ok: true, recovery_codes: codes, session: sessionBody(updated, issueToken(updated, true, meta)) };
}

/* New recovery codes (the old ones stop working); needs a current code. */
async function regenerateRecovery(account, code) {
  const fresh = await getAccounts().findById(account.account_id);
  const secretB32 = fresh && mfa.open(fresh.mfa_secret);
  if (!secretB32) return { ok: false, status: 400, reason: 'MFA_NOT_ENABLED', message: 'Set up the second factor first.' };
  const step = mfa.checkCode(secretB32, code, { lastStep: fresh.mfa_last_step });
  if (step == null) return { ok: false, status: 400, reason: 'MFA_INVALID', message: 'That code is not right.' };
  const codes = mfa.newRecoveryCodes();
  await getAccounts().update(fresh.account_id, { mfa_recovery: JSON.stringify(codes.map(mfa.hashRecovery)), mfa_last_step: step });
  return { ok: true, recovery_codes: codes };
}

/* Another administrator lost their phone: clear their second factor and end
   their sessions. They enrol again at their next sign-in. Never your own. */
async function resetMfa(accountId, actor) {
  const accounts = getAccounts();
  const a = await accounts.findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such login.' };
  if (actor && a.account_id === actor.account_id) return { ok: false, status: 400, reason: 'SELF', message: 'You cannot reset your own second factor. Use a recovery code, or ask another administrator.' };
  const updated = await accounts.update(a.account_id, { mfa_secret: null, mfa_pending_secret: null, mfa_enabled_at: null, mfa_recovery: null,
    mfa_last_step: null, token_version: (a.token_version || 0) + 1 });
  return { ok: true, account: publicView(updated) };
}

/* Turn the second factor off for your own login — only where no policy
   requires it, and only with a current code (or a recovery code). */
async function disableMfa(account, code, meta) {
  const fresh = await getAccounts().findById(account.account_id);
  if (!fresh || !fresh.mfa_enabled_at) return { ok: false, status: 400, reason: 'MFA_NOT_ENABLED', message: 'The authenticator app is not on for this login.' };
  if (mfaPolicyFor(fresh) === 'required') return { ok: false, status: 403, reason: 'MFA_POLICY', message: 'Your administrator requires the authenticator app for this login, so it cannot be turned off.' };
  const secretB32 = mfa.open(fresh.mfa_secret);
  const ok = (secretB32 && mfa.checkCode(secretB32, code, { lastStep: fresh.mfa_last_step }) != null) || (mfa.looksLikeRecovery(code) && !!mfa.useRecovery(fresh.mfa_recovery, code));
  if (!ok) {
    const locked = await failedAttempt(fresh);
    if (locked) return locked;
    return { ok: false, status: 400, reason: 'MFA_INVALID', message: 'That code is not right.' };
  }
  const updated = await getAccounts().update(fresh.account_id, { mfa_secret: null, mfa_pending_secret: null, mfa_enabled_at: null, mfa_recovery: null,
    mfa_last_step: null, failed_attempts: 0, token_version: (fresh.token_version || 0) + 1 });
  return { ok: true, session: sessionBody(updated, issueToken(updated, false, meta)) };
}

/* An administrator requires (or stops requiring) the authenticator app for
   a hospital login. The login sets it up at its next sign-in. */
async function setMfaRequired(accountId, required) {
  const a = await getAccounts().findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such login.' };
  if (a.role !== 'HOSPITAL_STAFF') return { ok: false, status: 400, reason: 'NOT_HOSPITAL', message: 'Administrators follow the server policy (ADMIN_MFA).' };
  const updated = await getAccounts().update(a.account_id, { mfa_required: !!required });
  return { ok: true, account: publicView(updated) };
}

/* Where this login is signed in; the current one is marked. */
async function listSessions(account, currentSid) {
  const rows = await sessions.listFor(account, tokenTtlMs());
  return rows.map(r => ({ session_id: r.session_id, device: r.device, ip: r.ip, created_at: r.created_at, last_seen_at: r.last_seen_at,
    mfa: r.mfa, current: r.session_id === currentSid }));
}
async function endSession(account, sid) { return sessions.revoke(account, sid); }
async function endOtherSessions(account, currentSid) { return sessions.revokeOthers(account, currentSid, tokenTtlMs()); }

function mfaStatus(account) {
  return { policy: mfaPolicyFor(account), enabled: !!account.mfa_enabled_at, enabled_at: account.mfa_enabled_at || null,
    recovery_left: account.mfa_enabled_at ? mfa.recoveryLeft(account.mfa_recovery) : 0, setup_required: mfaSetupRequired(account) };
}

/**
 * Verifies a bearer token AND the account behind it, on every request — and,
 * for an ER desk, the PC it comes from (proof: the x-goldenhour-device header).
 * @returns {Promise<{ok:true, account}|{ok:false, status, reason, message}>}
 */
async function verify(token, proof) {
  if (!token) return { ok: false, status: 401, reason: 'NO_TOKEN', message: 'Sign in first.' };
  let claims;
  try { claims = jwt.verify(String(token), secret(), { algorithms: ['HS256'] }); }
  catch (err) {
    const expired = err && err.name === 'TokenExpiredError';
    return { ok: false, status: 401, reason: expired ? 'EXPIRED' : 'BAD_TOKEN', message: expired ? 'Your session has ended. Sign in again.' : 'Sign in again.' };
  }
  /* Sign-in tickets and ambulance tokens are not desk sessions. */
  if (claims.kind) return { ok: false, status: 401, reason: 'BAD_TOKEN', message: 'Sign in again.' };
  const account = await getAccounts().findById(claims.sub);
  if (!account) return { ok: false, status: 401, reason: 'NO_ACCOUNT', message: 'Sign in again.' };
  if ((account.token_version || 0) !== (claims.tv || 0)) return { ok: false, status: 401, reason: 'REVOKED', message: 'You were signed out. Sign in again.' };
  if (account.status !== 'ACTIVE') return { ok: false, status: 403, reason: 'DISABLED', message: 'This login has been disabled.' };
  /* An enrolled administrator's session must have passed the second factor. */
  if (account.mfa_enabled_at && !claims.mf) return { ok: false, status: 401, reason: 'MFA_REQUIRED', message: 'Sign in again with your authenticator code.' };
  /* A session that was ended from the Security page signs out at once. */
  if (claims.sid) {
    const row = await sessions.get(claims.sid);
    if (!row || row.revoked_at || row.account_id !== Number(account.account_id)) {
      return { ok: false, status: 401, reason: 'REVOKED', message: 'This session was ended. Sign in again.' };
    }
    sessions.touch(row);
  }
  if (account.role === 'HOSPITAL_STAFF') {
    const device = devices.check(account.hospital_id, claims.did, proof);
    if (!device.ok) return device;
  }
  return { ok: true, account, mfa: !!claims.mf, sid: claims.sid || null, did: claims.did || null, mfa_setup_required: mfaSetupRequired(account) };
}

function bearer(req) {
  const h = req.headers && req.headers.authorization;
  if (h && /^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
  return null;
}

async function changePassword(account, current, next, withMfa, meta) {
  const accounts = getAccounts();
  const fresh = await accounts.findById(account.account_id);
  if (!fresh || !fresh.password_hash || !(await bcrypt.compare(String(current || ''), fresh.password_hash))) {
    return { ok: false, status: 400, reason: 'WRONG_CURRENT', message: 'Your current password is not right.' };
  }
  const problem = passwordProblem(next, fresh.username);
  if (problem) return { ok: false, status: 400, reason: 'WEAK', message: problem };
  if (await bcrypt.compare(String(next), fresh.password_hash)) {
    return { ok: false, status: 400, reason: 'SAME', message: 'Choose a password different from the old one.' };
  }
  const updated = await accounts.update(fresh.account_id, {
    password_hash: await hashPassword(next), must_change_password: false, token_version: (fresh.token_version || 0) + 1,
  });
  /* Every other session for this login ends; this one gets a fresh token. */
  return { ok: true, session: sessionBody(updated, issueToken(updated, withMfa, meta)) };
}

async function signOutEverywhere(account) {
  const fresh = await getAccounts().findById(account.account_id);
  if (fresh) await getAccounts().update(fresh.account_id, { token_version: (fresh.token_version || 0) + 1 });
}

/* ── Administration ──────────────────────────────────────────────────────── */

async function createHospitalAccount({ hospital_id, username }, actor) {
  const accounts = getAccounts();
  const h = activeHospital(hospital_id);
  if (!h) return { ok: false, status: 400, reason: 'NO_HOSPITAL', message: 'Pick a hospital from the GoldenHour directory.' };
  if (!directory.locationOk(h)) return Object.assign({}, UNPLACED);
  const name = normaliseUsername(username) || suggestUsername(h);
  if (!USERNAME_RE.test(name)) return { ok: false, status: 400, reason: 'BAD_USERNAME', message: USERNAME_RULE };
  const temp = generatePassword();
  try {
    const account = await accounts.create({ username: name, password_hash: await hashPassword(temp), role: 'HOSPITAL_STAFF',
      hospital_id: h.hospital_id, must_change_password: true, created_by: actor ? actor.username : null });
    return { ok: true, account: publicView(account), hospital: hospitalFor(account), temporary_password: temp };
  } catch (err) {
    if (err.code === 'DUPLICATE') return { ok: false, status: 409, reason: 'TAKEN', message: 'That username is already in use.' };
    throw err;
  }
}

function suggestUsername(h) {
  const words = String(h.name).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter(w => w && !['the', 'and', 'of', 'hospital', 'hospitals', 'pvt', 'ltd', 'private', 'limited', 'centre', 'center', 'st', 'dr', 'shri', 'sri'].includes(w));
  const core = (words.slice(0, 2).join('-') || 'hospital').slice(0, 40);
  return 'er.' + core + '.' + h.hospital_id;
}

async function resetPassword(accountId, actor) {
  const accounts = getAccounts();
  const a = await accounts.findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such account.' };
  if (a.role === 'SUPER_ADMIN' && actor && a.account_id === actor.account_id) {
    return { ok: false, status: 400, reason: 'SELF', message: 'Change your own password from your account menu.' };
  }
  if (!a.username) {
    return { ok: false, status: 409, reason: 'PENDING', message: 'This login has not been activated yet. Re-issue its activation code instead.' };
  }
  const temp = generatePassword();
  const updated = await accounts.update(a.account_id, { password_hash: await hashPassword(temp), must_change_password: true,
    status: a.status === 'PENDING' ? 'ACTIVE' : a.status, activation_code_hash: null, activation_expires_at: null,
    failed_attempts: 0, locked_until: null, token_version: (a.token_version || 0) + 1 });
  return { ok: true, account: publicView(updated), temporary_password: temp };
}

async function setStatus(accountId, status, actor) {
  const accounts = getAccounts();
  const a = await accounts.findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such account.' };
  if (actor && a.account_id === actor.account_id) return { ok: false, status: 400, reason: 'SELF', message: 'You cannot disable your own login.' };
  if (status === 'ACTIVE' && !a.password_hash) {
    return { ok: false, status: 409, reason: 'PENDING', message: 'This login has not been activated yet. Re-issue its activation code instead.' };
  }
  if (status === 'DISABLED' && a.role === 'SUPER_ADMIN' && (await accounts.countByRole('SUPER_ADMIN')) <= 1) {
    return { ok: false, status: 400, reason: 'LAST_ADMIN', message: 'This is the only administrator.' };
  }
  const updated = await accounts.update(a.account_id, { status, token_version: (a.token_version || 0) + 1,
    failed_attempts: 0, locked_until: null });
  return { ok: true, account: publicView(updated) };
}

/**
 * What the administrator sees for a login:
 * PENDING (waiting for activation) · EXPIRED (activation code ran out) ·
 * LOCKED (too many wrong passwords) · DISABLED · ACTIVE.
 */
function accountState(a, now) {
  const t = now || Date.now();
  if (a.status === 'PENDING') {
    return a.activation_expires_at && new Date(a.activation_expires_at).getTime() <= t ? 'EXPIRED' : 'PENDING';
  }
  if (a.status === 'DISABLED') return 'DISABLED';
  if (a.locked_until && new Date(a.locked_until).getTime() > t) return 'LOCKED';
  return 'ACTIVE';
}

async function listAccounts({ q, state, status } = {}) {
  const all = await getAccounts().list();
  const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const st = state ? String(state).toLowerCase() : null;
  const want = status ? String(status).toUpperCase() : null;
  return all.map(a => Object.assign(publicView(a), { state: accountState(a), hospital: hospitalFor(a) })).filter(a => {
    if (st && !(a.hospital && String(a.hospital.state || '').toLowerCase() === st)) return false;
    if (want && a.state !== want) return false;
    if (!terms.length) return true;
    const hay = ((a.username || '') + ' ' + (a.hospital ? a.hospital.name + ' ' + a.hospital.district + ' ' + a.hospital.state : '') + ' ' + a.role).toLowerCase();
    return terms.every(t => hay.indexOf(t) !== -1);
  });
}

/* ── Activation codes ────────────────────────────────────────────────────── */

function generateActivationCode() {
  const bytes = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += CODE_ALPHABET[bytes[i] % 32];
  return s.match(/.{4}/g).join('-');
}

/** Case, spaces and dashes do not matter when the code is typed in. */
function normaliseCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
function hashCode(code) { return crypto.createHash('sha256').update(normaliseCode(code)).digest('hex'); }

function activationExpiry() { return new Date(Date.now() + ACTIVATION_DAYS * 86_400_000).toISOString(); }

function issued(account, code) {
  const h = hospitalFor(account);
  return { account: publicView(account), hospital: h, activation_code: code, expires_at: account.activation_expires_at };
}

/** One PENDING login for a hospital, with a fresh activation code (returned once). */
async function createPendingAccount({ hospital_id }, actor) {
  const h = activeHospital(hospital_id);
  if (!h) return { ok: false, status: 400, reason: 'NO_HOSPITAL', message: 'Pick a hospital from the GoldenHour directory.' };
  if (!directory.locationOk(h)) return Object.assign({}, UNPLACED);
  const code = generateActivationCode();
  const account = await getAccounts().create({ username: null, password_hash: null, role: 'HOSPITAL_STAFF', hospital_id: h.hospital_id,
    status: 'PENDING', must_change_password: false, activation_code_hash: hashCode(code), activation_expires_at: activationExpiry(),
    created_by: actor ? actor.username : null });
  return Object.assign({ ok: true }, issued(account, code));
}

/**
 * A PENDING login with an activation code for every active network hospital
 * that has no hospital login yet. Hospitals that already have one (in any
 * state but retired) are skipped; re-issue a code for those one at a time.
 * hospitals: only these (the whole directory when left out). Refused above
 * BULK_LOGINS_MAX — a file of thousands of codes cannot be handed out safely.
 */
const BULK_LOGINS_MAX = 500;
async function createPendingForAll(actor, hospitals) {
  const accounts = getAccounts();
  /* A login retired from the old seed file does not count: that hospital still needs one. */
  const have = new Set((await accounts.list()).filter(a => a.role === 'HOSPITAL_STAFF' && a.created_by !== 'seed-file').map(a => a.hospital_id));
  const created = [];
  let skipped = 0, unplaced = 0;
  const todo = [];
  for (const h of hospitals || directory.list()) {
    if (h.active === false) continue;
    if (have.has(h.hospital_id)) skipped++; else if (!directory.locationOk(h)) unplaced++; else todo.push(h);
  }
  if (todo.length > BULK_LOGINS_MAX) {
    return { ok: false, status: 400, reason: 'TOO_MANY', message: todo.length.toLocaleString('en-IN') + ' hospitals would get a login. Do at most ' + BULK_LOGINS_MAX + ' at a time: pick a district, or narrow the list first.' };
  }
  for (const h of todo) {
    const r = await createPendingAccount({ hospital_id: h.hospital_id }, actor);
    if (r.ok) { created.push(r); have.add(h.hospital_id); }
  }
  return { ok: true, created, skipped, unplaced };
}

/**
 * A new activation code for a hospital login. The login goes back to PENDING:
 * its password stops working and every session ends; the hospital chooses a
 * username and password again when it activates. Any earlier code is void.
 */
async function reissueActivation(accountId) {
  const accounts = getAccounts();
  const a = await accounts.findById(accountId);
  if (!a) return { ok: false, status: 404, reason: 'NOT_FOUND', message: 'No such account.' };
  if (a.role !== 'HOSPITAL_STAFF') return { ok: false, status: 400, reason: 'NOT_HOSPITAL', message: 'Only hospital logins are activated with a code.' };
  if (!activeHospital(a.hospital_id)) return { ok: false, status: 400, reason: 'NO_HOSPITAL', message: 'This hospital is switched off in the directory.' };
  const code = generateActivationCode();
  const updated = await accounts.update(a.account_id, { status: 'PENDING', password_hash: null, must_change_password: false,
    activation_code_hash: hashCode(code), activation_expires_at: activationExpiry(), failed_attempts: 0, locked_until: null,
    token_version: (a.token_version || 0) + 1 });
  return Object.assign({ ok: true }, issued(updated, code));
}

async function pendingFor(code) {
  const norm = normaliseCode(code);
  if (norm.length !== 16) return { ok: false, status: 400, reason: 'INVALID_CODE', message: 'That activation code is not right. Check it and try again.' };
  const a = await getAccounts().findByActivationHash(hashCode(norm));
  if (!a || a.status !== 'PENDING') return { ok: false, status: 400, reason: 'INVALID_CODE', message: 'That activation code is not right, or it has already been used.' };
  if (!a.activation_expires_at || new Date(a.activation_expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 410, reason: 'CODE_EXPIRED', message: 'That activation code has expired. Ask your GoldenHour administrator for a new one.' };
  }
  const h = activeHospital(a.hospital_id);
  if (!h) return { ok: false, status: 403, reason: 'NO_HOSPITAL', message: 'This hospital is not on GoldenHour any more.' };
  return { ok: true, account: a, hash: hashCode(norm) };
}

/** Which hospital a code is for, so the screen can say so before anything is chosen. */
async function lookupActivation(code) {
  const r = await pendingFor(code);
  if (!r.ok) return r;
  return { ok: true, hospital: hospitalFor(r.account), expires_at: r.account.activation_expires_at };
}

/**
 * The hospital spends its code and chooses its own username and password.
 * @returns {Promise<{ok:true, session}|{ok:false, status, reason, message}>}
 */
async function activate(code, username, password, meta) {
  const r = await pendingFor(code);
  if (!r.ok) return r;
  const name = normaliseUsername(username);
  if (!USERNAME_RE.test(name)) return { ok: false, status: 400, reason: 'BAD_USERNAME', message: USERNAME_RULE };
  const problem = passwordProblem(password, name);
  if (problem) return { ok: false, status: 400, reason: 'WEAK', message: problem };
  const accounts = getAccounts();
  const taken = await accounts.findByUsername(name);
  if (taken && taken.account_id !== r.account.account_id) return { ok: false, status: 409, reason: 'TAKEN', message: 'That username is already in use. Choose another.' };
  let updated;
  try {
    updated = await accounts.activate(r.account.account_id, r.hash, {
      username: name, password_hash: await hashPassword(password), status: 'ACTIVE', must_change_password: false,
      activation_code_hash: null, activation_expires_at: null, activated_at: new Date().toISOString(),
      failed_attempts: 0, locked_until: null, last_login_at: new Date().toISOString(),
      token_version: (r.account.token_version || 0) + 1,
    });
  } catch (err) {
    if (err.code === 'DUPLICATE') return { ok: false, status: 409, reason: 'TAKEN', message: 'That username is already in use. Choose another.' };
    throw err;
  }
  if (!updated) return { ok: false, status: 400, reason: 'INVALID_CODE', message: 'That activation code has already been used.' };
  const gate = await admit(updated, false, meta);
  if (!gate.ok) return Object.assign({ username: updated.username, hospital_id: updated.hospital_id, activated: true }, gate);
  return Object.assign({ ok: true }, signedIn(updated, false, gate));
}

/* ── First run ───────────────────────────────────────────────────────────── */

/**
 * Makes sure someone can sign in.
 * * SUPER_ADMIN_USERNAME / SUPER_ADMIN_PASSWORD create the administrator on a
 *   database that has none (the password must pass the same rules; it is
 *   flagged for change at first sign-in).
 * * Outside production, an empty store also gets demo logins for two
 *   Bengaluru hospitals, with random passwords printed once in the log —
 *   unless DEMO_SEED=false. DEMO_PASSWORD fixes them for a rehearsed demo.
 */
/* Up to v6 a file of built-in logins (backend/seed/accounts.json) was loaded
   at every start. It is gone, and any login it ever created is retired here:
   disabled, its password replaced by an unusable random hash and every token
   voided — so those published passwords stop working on any server that runs
   this code, including one whose database still holds them. */
async function retireSeedAccounts(logger) {
  const accounts = getAccounts();
  let retired = 0;
  for (const a of await accounts.list()) {
    if (a.created_by !== 'seed-file' || a.status === 'DISABLED') continue;
    await accounts.update(a.account_id, { status: 'DISABLED', password_hash: await hashPassword(crypto.randomBytes(32).toString('hex')),
      token_version: (a.token_version || 0) + 1, failed_attempts: 0, locked_until: null });
    retired++;
  }
  if (retired) logger.log('👤 retired ' + retired + ' built-in login' + (retired === 1 ? '' : 's') + ' from the old seed file');
  return retired;
}

async function bootstrap(log) {
  const logger = log || console;
  const accounts = getAccounts();
  const prod = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
  const printed = [];
  await retireSeedAccounts(logger);

  if ((await accounts.countByRole('SUPER_ADMIN')) === 0) {
    const envUser = normaliseUsername(process.env.SUPER_ADMIN_USERNAME || '');
    const envPass = process.env.SUPER_ADMIN_PASSWORD || '';
    if (envUser && envPass) {
      const problem = passwordProblem(envPass, envUser);
      if (problem) logger.error('❌ SUPER_ADMIN_PASSWORD rejected: ' + problem + ' No administrator was created.');
      else {
        await accounts.create({ username: envUser, password_hash: await hashPassword(envPass), role: 'SUPER_ADMIN', must_change_password: true, created_by: 'bootstrap' });
        logger.log('👤 administrator "' + envUser + '" created from SUPER_ADMIN_USERNAME — change the password at first sign-in.');
      }
    } else if (!prod && String(process.env.DEMO_SEED || 'true').toLowerCase() !== 'false') {
      const pw = process.env.DEMO_PASSWORD || generatePassword();
      await accounts.create({ username: 'admin', password_hash: await hashPassword(pw), role: 'SUPER_ADMIN', must_change_password: false, created_by: 'demo-seed' });
      printed.push(['admin', pw, 'GoldenHour administrator']);
    } else {
      logger.warn('⚠️  No administrator exists. Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD and restart to create one.');
    }
  }

  if (!prod && String(process.env.DEMO_SEED || 'true').toLowerCase() !== 'false' && (await accounts.countByRole('HOSPITAL_STAFF')) === 0) {
    for (const [username, id] of demoHospitals()) {
      if (!activeHospital(id)) continue;
      const pw = process.env.DEMO_PASSWORD || generatePassword();
      const made = await accounts.create({ username, password_hash: await hashPassword(pw), role: 'HOSPITAL_STAFF', hospital_id: id, must_change_password: false, created_by: 'demo-seed' });
      /* Counted as used, so the demo's first alert already has somewhere to go. */
      await accounts.update(made.account_id, { last_login_at: new Date().toISOString() });
      printed.push([username, pw, directory.get(id).name]);
    }
  }

  if (printed.length) {
    logger.log('');
    logger.log('  Demo sign-ins (shown once — set DEMO_PASSWORD to fix them, DEMO_SEED=false to skip):');
    for (const [u, p, what] of printed) logger.log('    ' + u.padEnd(22) + p.padEnd(20) + what);
    logger.log('');
  }
}

/* Two Bengaluru hospitals with directory-listed coordinates, so distances in
   the demo are measured rather than pincode estimates. Override with
   DEMO_HOSPITAL_IDS=12179,12815 (directory ids). */
function demoHospitals() {
  const ids = String(process.env.DEMO_HOSPITAL_IDS || '').split(',').map(s => Number(s.trim())).filter(Boolean);
  const chosen = ids.length ? ids : [12179, 12815];
  return chosen.map((id, i) => {
    const h = directory.get(id);
    return [h ? suggestUsername(h) : 'er.demo' + (i + 1), id];
  });
}

module.exports = {
  login, verify, bearer, issueToken, changePassword, signOutEverywhere,
  verifyMfa, startMfaEnrolment, confirmMfaEnrolment, regenerateRecovery, resetMfa, mfaStatus, mfaSetupRequired, securityView,
  setReloginMinutes, reloginMinutes, RELOGIN_CHOICES, waitForDevice,
  disableMfa, setMfaRequired, listSessions, endSession, endOtherSessions, mfaPolicyFor, tokenTtlMs,
  createHospitalAccount, resetPassword, setStatus, listAccounts, accountState, bootstrap, retireSeedAccounts,
  createPendingAccount, createPendingForAll, reissueActivation, lookupActivation, activate,
  generateActivationCode, normaliseCode, hashCode,
  hashPassword, generatePassword, passwordProblem, suggestUsername, hospitalFor, secret,
  ROLES, MIN_PASSWORD, MAX_FAILED, LOCK_MINUTES, ACTIVATION_DAYS, USERNAME_RE,
};
