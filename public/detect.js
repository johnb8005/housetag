// Camera + person detection. Finds the body of whoever the phone is pointed at
// and answers "is this screen point on their head, their body, or nothing?".
// Uses MediaPipe Pose (loaded as a global by /mp/pose.js); everything runs on the phone.

// facing: "environment" for the back camera (aiming), "user" for the selfie camera (scanning yourself)
export async function startCamera(video, facing = "environment") {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error(
      isSecureContext
        ? "This browser has no camera access."
        : "The camera only works on an https address.",
    );
  // most phones can only run one camera at a time, so let go of the current one first
  const old = /** @type {MediaStream | null} */ (video.srcObject);
  old?.getTracks().forEach((t) => t.stop());
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  video.classList.toggle("selfie", facing === "user"); // mirrored, like every selfie preview
  await video.play();
  return stream;
}

// Landmark numbers from the pose model.
const NOSE = 0,
  EAR_L = 7,
  EAR_R = 8,
  SH_L = 11,
  SH_R = 12,
  EL_L = 13,
  EL_R = 14,
  WR_L = 15,
  WR_R = 16,
  HIP_L = 23,
  HIP_R = 24,
  KN_L = 25,
  KN_R = 26,
  AN_L = 27,
  AN_R = 28;
const LIMBS = [
  [SH_L, EL_L, 0.16],
  [EL_L, WR_L, 0.13],
  [SH_R, EL_R, 0.16],
  [EL_R, WR_R, 0.13],
  [HIP_L, KN_L, 0.2],
  [KN_L, AN_L, 0.16],
  [HIP_R, KN_R, 0.2],
  [KN_R, AN_R, 0.16],
];
const SEEN = 0.45;

// Turn raw landmarks into simple shapes in video pixels: a head circle, a torso quad, limb capsules.
export function buildTarget(lm, vw, vh) {
  const P = (i) => ({ x: lm[i].x * vw, y: lm[i].y * vh, v: lm[i].visibility ?? 0 });
  const nose = P(NOSE),
    sl = P(SH_L),
    sr = P(SH_R),
    hl = P(HIP_L),
    hr = P(HIP_R),
    el = P(EAR_L),
    er = P(EAR_R);
  if ((nose.v + sl.v + sr.v) / 3 < 0.6) return null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const shoulders = dist(sl, sr);
  const midS = { x: (sl.x + sr.x) / 2, y: (sl.y + sr.y) / 2 },
    midH = { x: (hl.x + hr.x) / 2, y: (hl.y + hr.y) / 2 };
  const hipsSeen = hl.v > SEEN || hr.v > SEEN;
  // body scale that survives the person standing side-on (shoulders overlap) or being cut off at the waist
  const size = Math.max(shoulders, hipsSeen ? dist(midS, midH) * 0.55 : 0, dist(nose, midS) * 0.9);
  if (size < 6) return null;
  const head = { x: nose.x, y: nose.y - size * 0.05, r: Math.max(dist(el, er) * 0.75, size * 0.3) };
  let torso = null;
  if (hipsSeen) {
    const grow = (p, c, k) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k });
    const c = { x: (midS.x + midH.x) / 2, y: (midS.y + midH.y) / 2 };
    torso = [sl, sr, hr, hl].map((p) => grow(p, c, 1.15));
  }
  const limbs = [];
  if (!torso)
    limbs.push({ a: midS, b: { x: midS.x, y: midS.y + size * 0.6 }, r: size * 0.5 }); // chest only
  else limbs.push({ a: midS, b: midH, r: size * 0.42 }); // core, for side-on poses
  for (const [i, j, k] of LIMBS) {
    const a = P(i),
      b = P(j);
    if (a.v > SEEN && b.v > SEEN) limbs.push({ a, b, r: size * k });
  }
  const seen = (i) => (lm[i].visibility > SEEN ? P(i) : null);
  // named joints, for reading clothing colours off the body (identify.js)
  const joints = {
    shoulderL: sl,
    shoulderR: sr,
    hipL: hipsSeen ? hl : null,
    hipR: hipsSeen ? hr : null,
    kneeL: hipsSeen ? seen(KN_L) : null,
    kneeR: hipsSeen ? seen(KN_R) : null,
  };
  return { head, torso, limbs, size, joints, top: { x: head.x, y: head.y - head.r } };
}

function inPolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i],
      b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function segmentDistance(a, b, x, y) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
  return Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
}
// pad: forgiveness in video pixels around the aim point.
export function hitTest(target, x, y, pad = 0) {
  if (!target) return null;
  if (Math.hypot(x - target.head.x, y - target.head.y) <= target.head.r + pad * 0.5) return "head";
  if (target.torso && inPolygon(target.torso, x, y)) return "body";
  for (const l of target.limbs) if (segmentDistance(l.a, l.b, x, y) <= l.r + pad) return "body";
  return null;
}

// Runs the model on the video as fast as the phone allows and keeps the newest result.
export async function createDetector(video) {
  if (typeof Pose === "undefined") throw new Error("The person detector did not load.");
  const state = { target: null, seenAt: 0, fps: 0, model: 1, running: true, error: null };
  const pose = new Pose({ locateFile: (f) => `/mp/${f}` });
  const options = () =>
    pose.setOptions({
      modelComplexity: state.model,
      smoothLandmarks: true,
      enableSegmentation: false,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  options();
  pose.onResults((r) => {
    const t = r.poseLandmarks
      ? buildTarget(r.poseLandmarks, video.videoWidth, video.videoHeight)
      : null;
    if (t) {
      state.target = t;
      state.seenAt = performance.now();
    }
  });
  await pose.initialize();

  let frames = 0,
    windowStart = performance.now(),
    checked = false;
  (async function loop() {
    while (state.running) {
      if (video.readyState >= 2 && video.videoWidth) {
        try {
          await pose.send({ image: video });
        } catch (e) {
          state.error = e;
        }
        frames++;
        const now = performance.now();
        if (now - windowStart > 3000) {
          state.fps = (frames * 1000) / (now - windowStart);
          // a slow phone gets the lighter model once, so aiming stays responsive
          if (!checked && state.fps < 9 && state.model === 1) {
            state.model = 0;
            options();
          }
          checked = true;
          frames = 0;
          windowStart = now;
        }
      }
      await new Promise((r) => {
        // next camera frame, or a short wait if the video is stalled
        setTimeout(r, 250);
        video.requestVideoFrameCallback
          ? video.requestVideoFrameCallback(r)
          : requestAnimationFrame(r);
      });
    }
  })();
  state.current = (maxAgeMs = 350) =>
    performance.now() - state.seenAt <= maxAgeMs ? state.target : null;
  state.stop = () => {
    state.running = false;
    pose.close?.();
  };
  return state;
}
