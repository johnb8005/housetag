// Who did I just hit? The detector finds "a person", not which person. With two players it can
// only be the other one. With more, each player says what colour top they are wearing and the
// phone compares that with the colour it sees on the torso in its sights.

// Keep in step with COLORS in game.ts.
export const SWATCHES = {
  black: [28, 28, 32],
  white: [236, 236, 230],
  grey: [128, 130, 134],
  red: [205, 45, 50],
  yellow: [236, 200, 62],
  green: [48, 150, 84],
  blue: [44, 92, 204],
  pink: [214, 96, 172],
};

function hsl([r, g, b]) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s: Math.min(1, s), l };
}

// 0 = same colour. Hue matters when both colours are vivid; brightness decides between greys.
export function colorDistance(a, b) {
  const A = hsl(a);
  const B = hsl(b);
  const vivid = Math.min(A.s, B.s);
  const turn = Math.abs(A.h - B.h);
  const hue = Math.min(turn, 360 - turn) / 180;
  return vivid * hue * 2 + Math.abs(A.l - B.l) * (1 - vivid * 0.6) + Math.abs(A.s - B.s) * 0.6;
}

// opponents: [{ id, color }]. Returns the one whose declared colour is closest to what was seen.
export function pickTarget(seenRgb, opponents) {
  if (!opponents.length) return null;
  if (opponents.length === 1 || !seenRgb) return opponents[0];
  let best = opponents[0];
  let bestD = Infinity;
  for (const o of opponents) {
    const d = colorDistance(seenRgb, SWATCHES[o.color] || SWATCHES.grey);
    if (d < bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

// Median colour of the chest of the detected person, read from the current camera frame.
const SMALL = 96;
let scratch = null;
export function sampleTorso(video, target) {
  if (!target || !video.videoWidth) return null;
  if (!scratch) {
    const c = document.createElement("canvas");
    c.width = c.height = SMALL;
    scratch = c.getContext("2d", { willReadFrequently: true });
  }
  // the chest: between the shoulders and a little below, inset so the background stays out
  const core = target.limbs[0];
  const cx = core.a.x + (core.b.x - core.a.x) * 0.3;
  const cy = core.a.y + (core.b.y - core.a.y) * 0.3;
  const half = Math.max(4, target.size * 0.22);
  try {
    scratch.drawImage(video, cx - half, cy - half, half * 2, half * 2, 0, 0, SMALL, SMALL);
    const px = scratch.getImageData(0, 0, SMALL, SMALL).data;
    const r = [];
    const g = [];
    const b = [];
    for (let i = 0; i < px.length; i += 4 * 7) {
      r.push(px[i]);
      g.push(px[i + 1]);
      b.push(px[i + 2]);
    }
    const median = (v) => v.sort((p, q) => p - q)[v.length >> 1];
    return [median(r), median(g), median(b)];
  } catch (e) {
    return null;
  }
}
