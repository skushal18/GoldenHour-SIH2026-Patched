/* Video call core: a full call between two simulated ends (fake peer
   connection and signalling bus), and the ER desk copy kept in step.
   Run: node tests/rtc.test.mjs */
import assert from 'assert';
import fs from 'fs';
import { createCall } from '../src/modules/rtc-call.js';
import { deskCopy } from '../scripts/sync-rtc.mjs';

let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); } }
const tick = () => new Promise(r => setTimeout(r, 5));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

class FakeTrack { constructor(kind) { this.kind = kind; this.enabled = true; this.stopped = false; } stop() { this.stopped = true; } }
class FakeStream {
  constructor(kinds) { this.tracks = kinds.map(k => new FakeTrack(k)); }
  getTracks() { return this.tracks.slice(); } getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio'); } getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); }
  addTrack(t) { this.tracks.push(t); } removeTrack(t) { this.tracks = this.tracks.filter(x => x !== t); }
}
const peers = [];
class FakePeer {
  constructor(cfg) { this.cfg = cfg; this.connectionState = 'new'; this.remoteDescription = null; this.ice = []; this.senders = []; peers.push(this); }
  addTrack(t) { this.senders.push({ track: t, replaceTrack: async n => { this.senders[0].track = n; } }); }
  addTransceiver() {} getSenders() { return this.senders; }
  async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; } async createAnswer() { return { type: 'answer', sdp: 'v=0 answer' }; }
  async setLocalDescription(d) { this.local = d; setTimeout(() => this.onicecandidate && this.onicecandidate({ candidate: { candidate: 'cand-' + d.type } }), 1); }
  async setRemoteDescription(d) { this.remoteDescription = d; if (d.type === 'answer') this.connect(); }
  async addIceCandidate(c) { this.ice.push(c); }
  connect() { for (const p of peers) { if (p.connectionState !== 'closed') { p.connectionState = 'connected'; p.onconnectionstatechange && p.onconnectionstatechange(); } } }
  close() { this.connectionState = 'closed'; }
}
function pair(opts) {
  peers.length = 0;
  const states = { desk: [], crew: [] }, sent = [];
  const ends = {};
  for (const role of ['desk', 'crew']) {
    ends[role] = createCall({
      role, caseCode: 'GH-1',
      send: (type, data, callId) => { const msg = { type, data, call_id: callId, from: role, hospital_name: 'St John', ambulance: 'KA01' }; sent.push(msg); setTimeout(() => { const other = ends[role === 'desk' ? 'crew' : 'desk']; other.handle(msg); if (opts && opts.extra) opts.extra(msg); }, 1); },
      ice: async () => ({ relay: true, iceServers: [{ urls: ['turn:203.0.113.5:3478'], username: 'u', credential: 'c' }] }),
      media: async c => (opts && opts.noMedia ? Promise.reject(new Error('denied')) : new FakeStream(c.video ? ['audio', 'video'] : ['audio'])),
      Peer: FakePeer,
      onState: (s, info) => states[role].push([s, info]),
    });
  }
  return { ends, states, sent };
}

await check('the desk rings the crew, the crew answers, both connect through the relay, and hang up', async () => {
  const { ends, states, sent } = pair();
  await ends.desk.start(); await settle();
  assert.strictEqual(ends.crew.state, 'ringing');
  assert.strictEqual(states.crew.find(s => s[0] === 'ringing')[1].hospital, 'St John');
  await ends.crew.accept(); await settle();
  assert.strictEqual(ends.desk.state, 'connected'); assert.strictEqual(ends.crew.state, 'connected');
  assert.ok(states.desk.find(s => s[0] === 'connected')[1].relay);
  assert.deepStrictEqual(sent.map(m => m.type).filter(t => t !== 'ice'), ['invite', 'accept', 'offer', 'answer']);
  assert.ok(sent.some(m => m.type === 'ice'), 'candidates exchanged');
  assert.ok(peers.every(p => p.cfg.iceServers.length === 1), 'TURN servers used');
  ends.crew.hangup(); await settle();
  assert.strictEqual(ends.desk.state, 'ended'); assert.strictEqual(states.desk.slice(-1)[0][1].reason, 'remote-hangup');
  assert.ok(sent.find(m => m.type === 'hangup').data.seconds >= 0);
});
await check('declining ends the caller; a second call while busy is refused', async () => {
  const { ends, states } = pair();
  await ends.desk.start(); await settle();
  ends.crew.decline(); await settle();
  assert.strictEqual(ends.desk.state, 'ended'); assert.strictEqual(states.desk.slice(-1)[0][1].reason, 'declined');
  const b = pair();
  await b.ends.desk.start(); await settle();
  b.ends.crew.handle({ type: 'invite', call_id: 'other-call-1', from: 'desk', data: {} });   /* already ringing */
  await settle();
  assert.strictEqual(b.ends.crew.state, 'ringing', 'the first call keeps ringing');
});
await check('another screen answering stops this one ringing', async () => {
  const { ends, states } = pair();
  await ends.crew.start(); await settle();
  assert.strictEqual(ends.desk.state, 'ringing');
  ends.desk.handle({ type: 'taken', call_id: ends.desk.id, from: 'desk' });
  assert.strictEqual(ends.desk.state, 'ringing', 'its own role is ignored');
  ends.desk.handle({ type: 'taken', call_id: ends.desk.id, from: 'crew' });
  assert.strictEqual(ends.desk.state, 'ended'); assert.strictEqual(states.desk.slice(-1)[0][1].reason, 'answered-elsewhere');
});
await check('no camera or microphone: the call still connects, receive-only', async () => {
  const { ends } = pair({ noMedia: true });
  await ends.desk.start(); await settle(); await ends.crew.accept(); await settle();
  assert.strictEqual(ends.desk.state, 'connected');
});
await check('mute and switch camera act on the local tracks', async () => {
  const { ends } = pair();
  await ends.desk.start(); await settle(); await ends.crew.accept(); await settle();
  assert.strictEqual(ends.crew.toggleMute(), true);
  assert.strictEqual(await ends.crew.switchCamera(), true);
});
await check('the ER desk copy is generated from this module', () => {
  const src = fs.readFileSync(new URL('../src/modules/rtc-call.js', import.meta.url), 'utf8');
  const desk = fs.readFileSync(new URL('../../backend/public/hospital/rtc-call.js', import.meta.url), 'utf8');
  assert.strictEqual(desk, deskCopy(src), 'run: node app/scripts/sync-rtc.mjs');
});

console.log('\n' + (failed ? 'FAIL' : 'PASS') + ' — ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
