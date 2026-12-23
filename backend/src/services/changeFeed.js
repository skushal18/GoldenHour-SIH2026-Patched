/* ============================================================================
   changeFeed: "has anything changed since I last looked?"

   A counter that moves on every case event, bed count and incident, and a
   wait() that answers as soon as it moves. The administrator's incident board
   uses it to repaint within a second. It carries no case data: the board is
   then fetched through its own checked route.
   ========================================================================== */
'use strict';
const WAIT_MS = 25000, SETTLE_MS = 250, MAX_WAITING = 200;
let version = 1;
const waiting = new Set();

function bump() { version += 1; for (const w of Array.from(waiting)) w(); }

/** Resolves { version, changed }: at once if `since` is old, else on the next change. */
function wait(since, req) {
  const seen = Number(since);
  if (!Number.isFinite(seen) || seen !== version) return Promise.resolve({ version, changed: Number.isFinite(seen) });
  if (waiting.size >= MAX_WAITING) return Promise.resolve({ version, changed: false });
  return new Promise(resolve => {
    let timer = null, settling = false;
    const finish = changed => { clearTimeout(timer); waiting.delete(moved); if (req) req.removeListener('close', gone); resolve({ version, changed }); };
    /* Changes come in bursts: answer once for the lot. */
    const moved = () => { if (settling) return; settling = true; clearTimeout(timer); timer = setTimeout(() => finish(true), SETTLE_MS); };
    const gone = () => finish(false);
    timer = setTimeout(() => finish(false), WAIT_MS);
    if (timer.unref) timer.unref();
    waiting.add(moved);
    if (req) req.once('close', gone);
  });
}
module.exports = { bump, wait };
