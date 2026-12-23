/* ============================================================================
   Which door a request came through, and whether it may reach administration.

   GoldenHour listens twice:
     * the public door — PORT, behind nginx and CloudFront: ER desks,
       ambulances, families, the police corridor page;
     * the private door — ADMIN_PRIVATE_PORT on 127.0.0.1 only. Tailscale on
       this machine passes requests from the private network to it. Nothing
       else can reach it, and it is told apart by the listening socket, never
       by a header a caller could send.

   ADMIN_PRIVATE=on: administration (its pages, /api/v1/admin, administrator
   sign-in and any administrator session) is refused at the public door.
   Off (the default): both doors behave the same.

   The backup way in. A file on this machine, ADMIN_EMERGENCY_FILE, holds a
   time (seconds since 1970); until then the public door lets administrators
   in, with their password and authenticator code as always. Only root can
   write it — the AWS Run Command document goldenhour-admin-emergency does.
   A time further ahead than MAX_OPEN_MIN counts as that long from when the
   file was written, so a mistake there cannot leave the door open for good.
   ========================================================================== */
'use strict';
const fs = require('fs');

const MAX_OPEN_MIN = 60;
const PRIVATE = Symbol('goldenhour.private');
const REFUSED = { success: false, reason: 'ADMIN_PRIVATE', message: 'GoldenHour administration opens only through Tailscale. Connect to Tailscale on this PC, then use GoldenHour Admin.' };

const isPrivateOnly = () => /^(on|true|1)$/i.test(String(process.env.ADMIN_PRIVATE || '').trim());
const emergencyFile = () => process.env.ADMIN_EMERGENCY_FILE || '/run/goldenhour/admin-open-until';

let wasOpen = false;
/** When the emergency opening ends (ms), or 0 when it is not open. */
function emergencyUntil() {
  let until = 0;
  try {
    const file = emergencyFile(), asked = Number(fs.readFileSync(file, 'utf8').trim()) * 1000;
    if (Number.isFinite(asked)) until = Math.min(asked, fs.statSync(file).mtimeMs + MAX_OPEN_MIN * 60000);
  } catch (_) { /* no file: closed */ }
  const open = until > Date.now();
  if (open !== wasOpen) {
    wasOpen = open;
    try { require('./auditService').record('ADMIN', open ? 'ADMIN_EMERGENCY_OPENED' : 'ADMIN_EMERGENCY_CLOSED', open ? { until: new Date(until).toISOString() } : {}, { kind: 'system' }); } catch (_) {}
    console.warn(open ? '🔓 Emergency: public administrator sign-in is open until ' + new Date(until).toISOString() : '🔒 Emergency over: public administrator sign-in is closed');
  }
  return open ? until : 0;
}

/** Marks requests arriving on the private listener. */
function throughPrivateDoor(handler) { return (req, res) => { req[PRIVATE] = true; handler(req, res); }; }
const isPrivate = req => req[PRIVATE] === true;

/** May this request reach administration at all? */
function allows(req) { return !isPrivateOnly() || isPrivate(req) || emergencyUntil() > 0; }

/** Express guard for administration's API. */
function guard(req, res, next) { return allows(req) ? next() : res.status(403).json(REFUSED); }

/* The address hospitals and their systems use, whichever door is asked. */
const publicUrl = () => String(process.env.PUBLIC_URL || '').replace(/\/+$/, '') || null;

module.exports = { throughPrivateDoor, isPrivate, isPrivateOnly, allows, guard, emergencyUntil, publicUrl, REFUSED, MAX_OPEN_MIN };
