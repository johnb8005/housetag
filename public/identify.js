// Who is that? The pose detector finds "a person"; this file works out which player it is.
//
// Each player is scanned once by another player's phone. The scan produces an appearance
// embedding: for three body regions (chest, waist, thighs) a 15-bin colour histogram, 45 numbers
// in all. During a match the person in the crosshair gets the same treatment and is matched
// against the embeddings of the players still standing.
//
// It describes clothing, not faces: phones cover faces in this game, and people are often far
// away or half hidden. Hue carries most of the signal because it survives changes in brightness.

export const BINS = 15; // 12 hues, then black, grey, white
export const PARTS = 3; // chest, waist, thighs
export const EMBEDDING_LENGTH = BINS * PARTS; // keep in step with game.ts
export const MIN_SCORE = 0.5; // below this the person is nobody we know (a bystander, say)
const WEIGHTS = [0.55, 0.15, 0.3]; // the top says most; waist and trousers look alike on many people

// hue in degrees, chroma (how far from grey, 0..1) and lightness (0..1)
function hcl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const c = max - min;
  const l = (max + min) / 2;
  if (c < 1e-6) return [0, 0, l];
  const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return [(h * 60 + 360) % 360, c, l];
}

// pixels: flat [r, g, b, r, g, b, ...]. Returns BINS numbers summing to 1, or null if too few.
export function histogram(pixels) {
  if (pixels.length < 3 * 8) return null;
  const bins = new Array(BINS).fill(0);
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const [h, c, l] = hcl(pixels[i], pixels[i + 1], pixels[i + 2]);
    // How colourful the pixel is decides how much of it goes to a hue bin rather than a grey one.
    // Chroma, not saturation: a white shirt under warm light is "saturated" but barely coloured.
    const colour = Math.max(0, Math.min(1, (c - 0.1) / 0.18));
    if (colour > 0) {
      const at = h / 30; // shared between the two nearest hue bins, so a hue on a boundary is stable
      const lo = Math.floor(at) % 12;
      const frac = at - Math.floor(at);
      bins[lo] += colour * (1 - frac);
      bins[(lo + 1) % 12] += colour * frac;
    }
    if (colour < 1) {
      // shared between black, grey and white by lightness
      const rest = 1 - colour;
      const dark = Math.max(0, Math.min(1, (0.42 - l) / 0.3));
      const light = Math.max(0, Math.min(1, (l - 0.52) / 0.3));
      bins[12] += rest * dark;
      bins[14] += rest * light;
      bins[13] += rest * (1 - dark - light);
    }
  }
  const total = pixels.length / 3;
  return bins.map((v) => v / total);
}

// A player seen across a room is darker than their close-up scan: shadow, folds, a strip of
// background. So in a live view, dark pixels count for less than coloured ones.
const SHADOW = 0.35;
export function liftShadows(hist) {
  if (!hist) return null;
  const out = hist.slice();
  out[12] *= SHADOW;
  const total = out.reduce((a, b) => a + b, 0);
  return total > 0 ? out.map((v) => v / total) : hist;
}

// A descriptor is { parts: [histogram | null, ...], tint: [r, g, b] | null }.
// Flat form for the network: missing parts are all zeros.
export function encode(desc) {
  return desc.parts.flatMap((p) =>
    (p || new Array(BINS).fill(0)).map((v) => Math.round(v * 1000) / 1000),
  );
}
export function decode(flat) {
  if (!Array.isArray(flat) || flat.length !== EMBEDDING_LENGTH) return null;
  const parts = [];
  for (let i = 0; i < PARTS; i++) {
    const p = flat.slice(i * BINS, (i + 1) * BINS);
    parts.push(p.some((v) => v > 0) ? p : null);
  }
  return { parts, tint: null };
}
// Mean of several descriptors, part by part: the scan takes a dozen looks and keeps the average.
export function average(list) {
  const parts = [];
  for (let i = 0; i < PARTS; i++) {
    const seen = list.map((d) => d.parts[i]).filter(Boolean);
    parts.push(
      seen.length >= Math.max(1, list.length / 3)
        ? seen[0].map((_, b) => seen.reduce((sum, p) => sum + p[b], 0) / seen.length)
        : null,
    );
  }
  const tints = list.map((d) => d.tint).filter(Boolean);
  const tint = tints.length
    ? [0, 1, 2].map((c) => Math.round(tints.reduce((sum, t) => sum + t[c], 0) / tints.length))
    : null;
  return { parts, tint };
}

// 0..1, how alike two descriptors are (Bhattacharyya coefficient per part, weighted), or null
// when they have no body part in common.
export function similarity(a, b) {
  let score = 0;
  let weight = 0;
  for (let i = 0; i < PARTS; i++) {
    const p = a.parts[i];
    const q = b.parts[i];
    if (!p || !q) continue;
    let bc = 0;
    for (let k = 0; k < BINS; k++) bc += Math.sqrt(p[k] * q[k]);
    score += WEIGHTS[i] * bc;
    weight += WEIGHTS[i];
  }
  return weight ? score / weight : null;
}

// opponents: [{ id, emb }] with emb in flat form. Returns { player, score } for the best match
// at or above minScore, else null.
export function matchPlayer(desc, opponents, minScore = MIN_SCORE) {
  let best = null;
  for (const player of opponents) {
    const known = decode(player.emb);
    const score = known && desc ? similarity(desc, known) : null;
    if (score !== null && (!best || score > best.score)) best = { player, score };
  }
  return best && best.score >= minScore ? best : null;
}

// ---- reading a descriptor off the camera (browser only)
// The self-scan: the middle square of the picture, BOX of its shorter side across.
export const BOX = 0.4;
let boxScratch = null;
export function boxLook(video) {
  if (!video.videoWidth) return null;
  const side = BOX * Math.min(video.videoWidth, video.videoHeight);
  if (!boxScratch) {
    const c = document.createElement("canvas");
    c.width = c.height = 48;
    boxScratch = c.getContext("2d", { willReadFrequently: true });
  }
  try {
    boxScratch.drawImage(
      video,
      (video.videoWidth - side) / 2,
      (video.videoHeight - side) / 2,
      side,
      side,
      0,
      0,
      48,
      48,
    );
    const px = boxScratch.getImageData(0, 0, 48, 48).data;
    const rgb = [];
    for (let i = 0; i < px.length; i += 4) rgb.push(px[i], px[i + 1], px[i + 2]);
    const hist = histogram(rgb);
    if (!hist) return null;
    const channel = (c) => {
      const v = [];
      for (let i = c; i < rgb.length; i += 3) v.push(rgb[i]);
      return v.sort((p, q) => p - q)[v.length >> 1];
    };
    return { hist, tint: [channel(0), channel(1), channel(2)] };
  } catch (e) {
    return null;
  }
}

const SMALL = 224;
let scratch = null;
// Looks at the detected person in the current video frame. target comes from detect.js.
export function describe(video, target) {
  const vw = video.videoWidth || video.width;
  const vh = video.videoHeight || video.height;
  if (!target?.joints || !vw) return null;
  // Read from a close crop around the person, not the whole frame shrunk down: someone far away
  // is only a few dozen pixels tall and their clothes need all of them.
  const b = target.box;
  const pad = target.size * 0.3;
  const rx = Math.max(0, b.x0 - pad);
  const ry = Math.max(0, b.y0 - pad);
  const rw = Math.min(vw, b.x1 + pad) - rx;
  const rh = Math.min(vh, b.y1 + pad) - ry;
  if (rw < 4 || rh < 4) return null;
  const scale = Math.min(1, SMALL / Math.max(rw, rh));
  const w = Math.max(2, Math.round(rw * scale));
  const h = Math.max(2, Math.round(rh * scale));
  if (!scratch)
    scratch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (scratch.canvas.width !== w || scratch.canvas.height !== h) {
    scratch.canvas.width = w;
    scratch.canvas.height = h;
  }
  let frame;
  try {
    scratch.drawImage(video, rx, ry, rw, rh, 0, 0, w, h);
    frame = scratch.getImageData(0, 0, w, h).data;
  } catch (e) {
    return null;
  }
  const read = (points) => {
    const out = [];
    for (const [x, y] of points) {
      const px = Math.round((x - rx) * scale);
      const py = Math.round((y - ry) * scale);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = (py * w + px) * 4;
      out.push(frame[i], frame[i + 1], frame[i + 2]);
    }
    return out;
  };
  const J = target.joints;
  const lerp = (a, b, t) => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
  // a grid of points across the torso between two heights (0 = shoulders, 1 = hips),
  // kept away from the edges so the background stays out
  const band = (from, to) => {
    if (!J.hipL || !J.hipR) return [];
    const points = [];
    for (let v = 0; v < 6; v++) {
      const t = from + ((to - from) * (v + 0.5)) / 6;
      const left = lerp(J.shoulderL, J.hipL, t);
      const right = lerp(J.shoulderR, J.hipR, t);
      for (let u = 0; u < 8; u++) {
        const k = 0.28 + (0.44 * (u + 0.5)) / 8;
        points.push([left[0] + (right[0] - left[0]) * k, left[1] + (right[1] - left[1]) * k]);
      }
    }
    return points;
  };
  const thighs = [];
  for (const [hip, knee] of [
    [J.hipL, J.kneeL],
    [J.hipR, J.kneeR],
  ]) {
    if (!hip || !knee) continue;
    for (let v = 0; v < 12; v++) {
      const [x, y] = lerp(hip, knee, 0.2 + (0.7 * (v + 0.5)) / 12);
      for (const dx of [-0.05, 0.05]) thighs.push([x + dx * target.size, y]);
    }
  }
  let chest = band(0.12, 0.48);
  if (!chest.length) {
    // hips hidden: a patch below the shoulder line
    const midX = (J.shoulderL.x + J.shoulderR.x) / 2;
    const midY = (J.shoulderL.y + J.shoulderR.y) / 2;
    for (let v = 0; v < 6; v++)
      for (let u = 0; u < 8; u++)
        chest.push([
          midX + ((u - 3.5) / 8) * target.size * 0.6,
          midY + ((v + 1) / 6) * target.size * 0.5,
        ]);
  }
  const chestPixels = read(chest);
  const parts = [chestPixels, read(band(0.55, 0.92)), read(thighs)].map((px) =>
    liftShadows(histogram(px)),
  );
  if (!parts[0]) return null;
  const channel = (c) => {
    const v = [];
    for (let i = c; i < chestPixels.length; i += 3) v.push(chestPixels[i]);
    return v.sort((p, q) => p - q)[v.length >> 1];
  };
  return { parts, tint: [channel(0), channel(1), channel(2)] };
}
