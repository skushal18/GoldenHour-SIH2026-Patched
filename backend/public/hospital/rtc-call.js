/* GENERATED from app/src/modules/rtc-call.js by app/scripts/sync-rtc.mjs — edit that file, not this one. */
(function () {
'use strict';
/* ============================================================================
   GoldenHour video call — one WebRTC call between the accepting ER desk and
   the ambulance crew of a case. Signalling travels over the case's existing
   Socket.IO connection ('call:signal'); media goes peer to peer, or through
   GoldenHour's own TURN relay when the networks need it.

   The same code runs in the ambulance app (this ES module) and on the ER
   desk (public/hospital/rtc-call.js, generated from this file — a test
   checks they match). Everything it touches is passed in, so it is tested
   with fakes.

   createCall({
     role: 'desk' | 'crew',
     caseCode, send(type, data, callId),        // emit one call:signal
     ice: () => Promise<{ iceServers, relay }>,  // short-lived TURN credentials
     media: (constraints) => Promise<MediaStream>,
     Peer: RTCPeerConnection,
     onState(state, info),                       // idle|calling|ringing|connecting|connected|ended
     onRemote(stream), onLocal(stream),
   })
   ========================================================================== */
function createCall(opts) {
  var o = opts || {};
  var call = { id: null, state: 'idle', pc: null, local: null, pending: [], startedAt: 0, timer: null, muted: false, facing: o.role === 'crew' ? 'environment' : 'user', relay: null };
  function say(state, info) { call.state = state; try { if (o.onState) o.onState(state, info || {}); } catch (_) {} }
  function newId() { return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(0, 24); }
  function constraints() {
    return { audio: { echoCancellation: true, noiseSuppression: true },
      video: { facingMode: call.facing, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 30 } } };
  }
  function getMedia() {
    if (call.local) return Promise.resolve(call.local);
    return o.media(constraints()).catch(function () {
      return o.media({ audio: true, video: false });           /* no camera: voice only */
    }).catch(function () { return null; })                      /* nothing: receive only */
      .then(function (s) { call.local = s; if (s && o.onLocal) o.onLocal(s); return s; });
  }
  function makePeer() {
    return o.ice().catch(function () { return { iceServers: [], relay: false }; }).then(function (cfg) {
      call.relay = !!cfg.relay;
      var pc = new o.Peer({ iceServers: cfg.iceServers || [], iceCandidatePoolSize: 2 });
      call.pc = pc;
      pc.onicecandidate = function (e) { if (e.candidate) o.send('ice', { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }, call.id); };
      pc.ontrack = function (e) { if (o.onRemote) o.onRemote(e.streams && e.streams[0] ? e.streams[0] : null); };
      pc.onconnectionstatechange = function () {
        var s = pc.connectionState;
        if (s === 'connected' && call.state !== 'connected') { call.startedAt = Date.now(); clearTimeout(call.timer); say('connected', { relay: call.relay }); }
        if (s === 'failed') end('failed', true);
      };
      if (call.local) call.local.getTracks().forEach(function (t) { pc.addTrack(t, call.local); });
      else { pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' }); }
      return pc;
    });
  }
  function flushIce() {
    var list = call.pending; call.pending = [];
    list.forEach(function (c) { call.pc.addIceCandidate(c).catch(function () {}); });
  }
  function cleanup() {
    clearTimeout(call.timer);
    if (call.pc) { try { call.pc.close(); } catch (_) {} }
    if (call.local) call.local.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
    call.pc = null; call.local = null; call.pending = [];
  }
  function seconds() { return call.startedAt ? Math.round((Date.now() - call.startedAt) / 1000) : 0; }
  function end(reason, tell) {
    if (call.state === 'idle' || call.state === 'ended') return;
    var secs = seconds();
    if (tell && call.id) o.send('hangup', { reason: reason, seconds: secs }, call.id);
    cleanup();
    say('ended', { reason: reason, seconds: secs });
    call.id = null; call.startedAt = 0;
  }

  return {
    get state() { return call.state; },
    get id() { return call.id; },
    get muted() { return call.muted; },
    /** Ring the other side. */
    start: function () {
      if (call.state !== 'idle' && call.state !== 'ended') return Promise.resolve(false);
      call.id = newId();
      say('calling');
      return getMedia().then(function () {
        if (call.state !== 'calling') return false;
        o.send('invite', { video: !!(call.local && call.local.getVideoTracks().length) }, call.id);
        call.timer = setTimeout(function () { if (call.state === 'calling') end('no-answer', true); }, 45000);
        return true;
      });
    },
    /** Answer a ringing call. */
    accept: function () {
      if (call.state !== 'ringing') return Promise.resolve(false);
      say('connecting');
      return getMedia().then(makePeer).then(function () { o.send('accept', {}, call.id); return true; })
        .catch(function () { end('failed', true); return false; });
    },
    decline: function () { if (call.state === 'ringing') { o.send('decline', {}, call.id); cleanup(); say('ended', { reason: 'declined-here' }); call.id = null; } },
    hangup: function () { end('hangup', true); },
    toggleMute: function () {
      call.muted = !call.muted;
      if (call.local) call.local.getAudioTracks().forEach(function (t) { t.enabled = !call.muted; });
      return call.muted;
    },
    /** Front / back camera (phones). */
    switchCamera: function () {
      if (!call.local || !call.local.getVideoTracks().length) return Promise.resolve(false);
      call.facing = call.facing === 'environment' ? 'user' : 'environment';
      return o.media({ audio: false, video: constraints().video }).then(function (s) {
        var track = s.getVideoTracks()[0];
        var old = call.local.getVideoTracks()[0];
        var sender = call.pc && call.pc.getSenders().find(function (x) { return x.track && x.track.kind === 'video'; });
        var done = sender ? sender.replaceTrack(track) : Promise.resolve();
        return done.then(function () {
          if (old) { call.local.removeTrack(old); try { old.stop(); } catch (_) {} }
          call.local.addTrack(track);
          if (o.onLocal) o.onLocal(call.local);
          return true;
        });
      }).catch(function () { return false; });
    },
    /** Every call:signal for this case comes here. */
    handle: function (msg) {
      if (!msg || msg.from === o.role) return;
      var t = msg.type, d = msg.data || {};
      if (t === 'invite') {
        if (call.state !== 'idle' && call.state !== 'ended') { o.send('busy', {}, msg.call_id); return; }
        call.id = msg.call_id; say('ringing', { from: msg.from, hospital: msg.hospital_name, ambulance: msg.ambulance, video: d.video });
        call.timer = setTimeout(function () { if (call.state === 'ringing') { cleanup(); say('ended', { reason: 'missed' }); call.id = null; } }, 45000);
        return;
      }
      if (msg.call_id !== call.id) return;
      if (t === 'taken') { if (call.state === 'ringing') { cleanup(); say('ended', { reason: 'answered-elsewhere' }); call.id = null; } return; }
      if (t === 'accept' && call.state === 'calling') {
        clearTimeout(call.timer);
        say('connecting');
        makePeer().then(function (pc) { return pc.createOffer(); })
          .then(function (offer) { return call.pc.setLocalDescription(offer).then(function () { o.send('offer', { sdp: offer.sdp, type: offer.type }, call.id); }); })
          .catch(function () { end('failed', true); });
        return;
      }
      if (t === 'offer' && call.pc) {
        call.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp }).then(function () { flushIce(); return call.pc.createAnswer(); })
          .then(function (answer) { return call.pc.setLocalDescription(answer).then(function () { o.send('answer', { sdp: answer.sdp, type: answer.type }, call.id); }); })
          .catch(function () { end('failed', true); });
        return;
      }
      if (t === 'answer' && call.pc) { call.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).then(flushIce).catch(function () { end('failed', true); }); return; }
      if (t === 'ice' && d.candidate) {
        if (call.pc && call.pc.remoteDescription) call.pc.addIceCandidate(d.candidate).catch(function () {});
        else call.pending.push(d.candidate);
        return;
      }
      if (t === 'decline' || t === 'busy') { end(t === 'busy' ? 'busy' : 'declined', false); return; }
      if (t === 'hangup') end('remote-hangup', false);
    },
    seconds: seconds,
  };
}

window.GHRtc = { createCall: createCall };
})();
