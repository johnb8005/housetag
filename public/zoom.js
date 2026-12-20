// Where the person detector looks. It is only dependable when a person fills roughly a third to
// three quarters of the picture it is given (measured on real footage: at a fifth it misses most
// of the time). So instead of always handing it the whole camera frame, we hand it the middle of
// the frame at a zoom that keeps the person that size. The middle is where the crosshair is, so
// this also means the player being aimed at wins over someone bigger at the edge.
//
// This file is only the decision: which zoom to use next, given what the last look found.
// It knows nothing about cameras or models, which keeps it testable.

// Share of the frame (each way) handed to the detector. 1 = everything.
export const LEVELS = [1, 0.55, 0.3, 0.18];
const SEARCH = [1, 2, 0, 3]; // order to try levels in when nobody is in view: mid zooms first
const TOO_BIG = 0.85; // person takes up this much of the look: widen
const TOO_SMALL = 0.38; // ...or this little: zoom in
const PROBE_AFTER_MS = 500; // crosshair off the tracked person this long: check the middle for someone else
const PROBE_EVERY_MS = 900;
// A wide look at a small person still "finds" them, but sloppily: the skeleton comes out up to
// twice too big and shots miss. The size it reports can't be trusted to say so. So when a tighter
// look might still hold the person, try it; keep it if it works, and leave it alone for a while
// if it doesn't.
const TRY_TIGHTER_BELOW = [1.7, 1.3, 1.3]; // per level: predicted share of the tighter look
const RETRY_TIGHTER_MS = 4000;

// A box is { x0, y0, x1, y1 } in whole-frame units, 0..1.
const crop = (z) => ({ x0: 0.5 - z / 2, y0: 0.5 - z / 2, x1: 0.5 + z / 2, y1: 0.5 + z / 2 });
const inside = (b, c, margin) =>
  b.x0 >= c.x0 + margin && b.y0 >= c.y0 + margin && b.x1 <= c.x1 - margin && b.y1 <= c.y1 - margin;
const apart = (b, c) => b.x1 <= c.x0 || b.x0 >= c.x1 || b.y1 <= c.y0 || b.y0 >= c.y1;

export function createZoomPolicy() {
  let level = 1; // index into LEVELS; start a little zoomed, the commonest case indoors
  let misses = 0;
  let searchAt = 0;
  let offAimSince = 0;
  let lastAimProbe = -Infinity;
  let noTighterUntil = -Infinity; // no trial looks closer in before this time
  let noZoomInUntil = -Infinity; // no moving closer at all before this time (it keeps bouncing back)
  let bounceMs = RETRY_TIGHTER_MS;
  let retryMs = RETRY_TIGHTER_MS; // doubles each time a closer look fails for the same person
  let looks = 0;
  let zoomedInAt = -10; // which look last moved closer
  // a probe is one trial look at the next tighter level: { back: level to return to, kind }
  let probe = null;

  return {
    // zoom for the coming look
    next: () => LEVELS[level],
    get level() {
      return level;
    },
    // found: null, or { box, onAim } for the person the last look saw. now: milliseconds.
    report(found, now = 0) {
      looks++;
      const z = LEVELS[level];
      const box = found?.box;
      const fill = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) / z : 0;
      const cut = box ? !inside(box, crop(z), 0.02 * z) : false; // running off the edge of the look

      if (probe) {
        const { back, kind } = probe;
        probe = null;
        // "is anyone else in the middle?" is settled by finding anybody;
        // "is this person clearer closer up?" only by finding them whole
        const worked = found && (kind === "aim" || (!cut && fill <= TOO_BIG));
        if (!worked) {
          level = back;
          if (kind === "tighter") {
            noTighterUntil = now + retryMs;
            retryMs = Math.min(retryMs * 2, 30000);
          }
          return;
        }
      }
      if (!found) {
        // one miss is a blink; after two, go looking at other zooms
        if (++misses >= 2) {
          let nextLevel = SEARCH[searchAt++ % SEARCH.length];
          if (nextLevel === level) nextLevel = SEARCH[searchAt++ % SEARCH.length]; // just tried that one
          level = nextLevel;
          noTighterUntil = noZoomInUntil = -Infinity;
          retryMs = bounceMs = RETRY_TIGHTER_MS;
        }
        return;
      }
      misses = 0;
      if ((fill > TOO_BIG || cut) && level > 0) {
        level--;
        offAimSince = 0;
        noTighterUntil = now + RETRY_TIGHTER_MS; // we just came from there
        if (looks - zoomedInAt <= 2) {
          // moved in and straight back out: that zoom doesn't suit this person, so stop trying for
          // a while, and longer each time (each change of zoom costs an extra look)
          noZoomInUntil = now + bounceMs;
          bounceMs = Math.min(bounceMs * 2, 30000);
        }
        return;
      }
      const tighter = level + 1 < LEVELS.length ? LEVELS[level + 1] : 0;
      if (
        tighter &&
        now >= noZoomInUntil &&
        fill < TOO_SMALL &&
        inside(box, crop(tighter), 0.06 * tighter)
      ) {
        level++; // plainly small: zoom in and stay
        zoomedInAt = looks;
        offAimSince = 0;
        return;
      }
      const middle = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
      const central =
        Math.abs(middle.x - 0.5) < tighter * 0.3 && Math.abs(middle.y - 0.5) < tighter * 0.3;
      if (
        tighter &&
        central &&
        now >= noTighterUntil &&
        (fill * z) / tighter <= TRY_TIGHTER_BELOW[level]
      ) {
        probe = { back: level, kind: "tighter" };
        level++;
        return;
      }
      // Tracking someone the crosshair is not on? Someone smaller may be standing in the middle.
      if (found.onAim) offAimSince = 0;
      else {
        if (!offAimSince) offAimSince = now;
        // the widest closer look that leaves the tracked person out entirely
        let clear = -1;
        for (let l = level + 1; l < LEVELS.length && clear < 0; l++)
          if (apart(box, crop(LEVELS[l]))) clear = l;
        if (
          clear >= 0 &&
          now - offAimSince >= PROBE_AFTER_MS &&
          now - lastAimProbe >= PROBE_EVERY_MS
        ) {
          probe = { back: level, kind: "aim" };
          level = clear;
          lastAimProbe = now;
        }
      }
    },
  };
}
