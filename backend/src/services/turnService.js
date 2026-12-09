'use strict';
/* ============================================================================
   Video-call relay credentials (TURN REST API, "use-auth-secret").

   The relay (coturn on AWS, see infra/goldenhour.yaml) shares TURN_SECRET
   with the API. For each call the API hands out a username that carries
   its own expiry and a password that is HMAC-SHA1(secret, username), so a
   leaked credential stops working within the hour and the secret never
   leaves the server. Without TURN_HOST / TURN_SECRET the answer is no ICE
   servers: calls then only connect where the two networks allow it
   directly, and the apps say so.
   ========================================================================== */
const crypto = require('crypto');

const TTL_S = 3600;

function configured() { return !!(process.env.TURN_HOST && process.env.TURN_SECRET); }

/** ICE servers for one participant (tag: e.g. "desk-12179" or "crew-GH-2026-0001"). */
function iceFor(tag, now) {
  if (!configured()) return { relay: false, iceServers: [], ttl: 0 };
  const host = process.env.TURN_HOST, port = Number(process.env.TURN_PORT || 3478);
  const expiry = Math.floor((now || Date.now()) / 1000) + TTL_S;
  const username = expiry + ':' + String(tag || 'gh').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  const credential = crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
  return {
    relay: true, ttl: TTL_S,
    iceServers: [
      { urls: ['stun:' + host + ':' + port] },
      { urls: ['turn:' + host + ':' + port + '?transport=udp', 'turn:' + host + ':' + port + '?transport=tcp'], username, credential },
    ],
  };
}

module.exports = { iceFor, configured, TTL_S };
