import { expect, test } from "bun:test";
import { createZoomPolicy, LEVELS } from "../public/zoom.js";

type Box = { x0: number; y0: number; x1: number; y1: number };
// A standing person: cx, cy is their middle, h their height as a share of the frame.
const person = (cx: number, cy: number, h: number): Box => ({
  x0: cx - h * 0.12,
  x1: cx + h * 0.12,
  y0: cy - h / 2,
  y1: cy + h / 2,
});
// A stand-in for the pose model, as measured on real footage: it finds a person only when they
// fill between a third and nine tenths of the picture it is given, and are wholly inside it.
// Of several people it reports the one who fills most.
function look(zoom: number, people: Box[]) {
  const edge = { lo: 0.5 - zoom / 2, hi: 0.5 + zoom / 2 };
  let best: Box | null = null;
  for (const b of people) {
    const fill = (b.y1 - b.y0) / zoom;
    const within = b.x0 >= edge.lo && b.x1 <= edge.hi && b.y0 >= edge.lo && b.y1 <= edge.hi;
    if (within && fill >= 0.33 && fill <= 0.9 && (!best || b.y1 - b.y0 > best.y1 - best.y0))
      best = b;
  }
  return best;
}
const onAim = (b: Box) => b.x0 <= 0.5 && b.x1 >= 0.5 && b.y0 <= 0.5 && b.y1 >= 0.5;
// Runs the policy against a scene for some looks, 80 ms apart. Returns what each look saw.
function run(people: Box[], looks = 12, policy = createZoomPolicy(), startMs = 0) {
  const seen: (Box | null)[] = [];
  for (let i = 0; i < looks; i++) {
    const found = look(policy.next(), people);
    seen.push(found);
    policy.report(found ? { box: found, onAim: onAim(found) } : null, startMs + i * 80);
  }
  return { seen, policy };
}

test("starts a little zoomed in and offers four levels from everything to a tight middle", () => {
  expect(LEVELS[0]).toBe(1);
  expect([...LEVELS].sort((a, b) => b - a)).toEqual(LEVELS);
  expect(createZoomPolicy().next()).toBe(LEVELS[1]);
});

test("locks on to an aimed-at person at any distance within a few looks, and holds", () => {
  // from filling most of the frame (close) down to a tenth of it (far across a big room)
  for (const h of [0.85, 0.6, 0.45, 0.3, 0.2, 0.14, 0.1, 0.07]) {
    const { seen } = run([person(0.5, 0.5, h)], 12);
    const first = seen.findIndex(Boolean);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThanOrEqual(5);
    // may adjust zoom once, and may spend one look checking whether closer is clearer
    expect(seen.slice(first + 2).filter((b) => !b).length).toBeLessThanOrEqual(1);
  }
});

test("a whole-frame detector alone would miss the far ones (why the zoom exists)", () => {
  for (const h of [0.2, 0.14, 0.1]) expect(look(1, [person(0.5, 0.5, h)])).toBeNull();
});

test("someone walking away is followed inwards, someone walking up is followed outwards", () => {
  const policy = createZoomPolicy();
  // from close to far across the room and back, a few percent per look, as walking really is
  const heights: number[] = [];
  for (let h = 0.7; h > 0.08; h *= 0.97) heights.push(h);
  const there = heights.length;
  for (let h = 0.08; h < 0.7; h /= 0.97) heights.push(h);
  let missed = 0;
  heights.forEach((h, i) => {
    const found = look(policy.next(), [person(0.5, 0.5, h)]);
    if (!found && i > 5) missed++;
    policy.report(found ? { box: found, onAim: true } : null, i * 80);
  });
  expect(heights.length).toBeGreaterThan(100);
  expect(there).toBeGreaterThan(50);
  expect(missed).toBe(0);
});

test("with nobody in view it keeps trying every zoom level", () => {
  const policy = createZoomPolicy();
  const tried = new Set<number>();
  for (let i = 0; i < 12; i++) {
    tried.add(policy.next());
    policy.report(null, i * 80);
  }
  expect([...tried].sort()).toEqual([...LEVELS].sort());
});

test("one missed look does not throw away the zoom", () => {
  const policy = createZoomPolicy();
  run([person(0.5, 0.5, 0.15)], 8, policy);
  const zoom = policy.next();
  policy.report(null, 1000);
  expect(policy.next()).toBe(zoom);
});

test("the player under the crosshair wins over a bigger one at the edge of the frame", () => {
  const bystander = person(0.16, 0.5, 0.6); // close, off to the left
  const aimedAt = person(0.5, 0.5, 0.14); // far, dead centre
  const policy = createZoomPolicy();
  // the big one is found first at full frame...
  const first = run([bystander, aimedAt], 40, policy);
  // ...but before long the looks are landing on the one in the middle
  const last = first.seen.slice(-8);
  expect(last.filter((b) => b === aimedAt).length).toBeGreaterThanOrEqual(6);
});

test("...even when the bigger one stands close enough to spill into the middle of the frame", () => {
  const bystander = person(0.3, 0.5, 0.6); // overlaps the first two closer looks
  const aimedAt = person(0.5, 0.5, 0.14);
  const { seen } = run([bystander, aimedAt], 40);
  expect(seen.slice(-8).filter((b) => b === aimedAt).length).toBeGreaterThanOrEqual(6);
});

test("a sloppy wide-angle find is not trusted: it moves in until the person is properly in view", () => {
  // Measured on real footage: a small person in a wide look is often still "found", but the
  // skeleton comes out about twice too big. Model that, and check the policy sees through it.
  function sloppyLook(zoom: number, b: Box) {
    const fill = (b.y1 - b.y0) / zoom;
    if (fill >= 0.33) return look(zoom, [b]) ? { box: b, good: true } : null;
    if (fill < 0.18) return null;
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const k = 1.9;
    const fat = {
      x0: cx - (cx - b.x0) * k * 2,
      x1: cx + (b.x1 - cx) * k * 2,
      y0: cy - (cy - b.y0) * k,
      y1: cy + (b.y1 - cy) * k,
    };
    return { box: fat, good: false };
  }
  for (const h of [0.3, 0.25, 0.2, 0.14, 0.1]) {
    const who = person(0.5, 0.5, h);
    const policy = createZoomPolicy();
    const quality: (boolean | null)[] = [];
    for (let i = 0; i < 30; i++) {
      const r = sloppyLook(policy.next(), who);
      quality.push(r ? r.good : null);
      policy.report(r ? { box: r.box, onAim: true } : null, i * 80);
    }
    // settles on good looks, not sloppy ones
    expect(quality.slice(8).filter((q) => q === true).length).toBeGreaterThanOrEqual(20);
  }
});

test("aiming at the only person in view: trial looks closer in are rare and get rarer", () => {
  // 25 seconds of looks at someone who is already the right size
  const { seen } = run([person(0.5, 0.5, 0.5)], 312);
  const misses = seen.map((s, i) => (s ? -1 : i)).filter((i) => i >= 4);
  expect(misses.length).toBeLessThanOrEqual(4); // tried at about 0, 4, 12 and 28 seconds
  for (let i = 1; i < misses.length; i++)
    expect(misses[i]! - misses[i - 1]!).toBeGreaterThanOrEqual(45); // never two close together
});

test("a lone player off to the side is tracked, with only brief checks of the middle", () => {
  const { seen } = run([person(0.2, 0.5, 0.5)], 60);
  const misses = seen.filter((s) => !s).length;
  expect(misses).toBeGreaterThan(0); // it does look, now and then
  expect(misses).toBeLessThanOrEqual(8); // but mostly keeps the name tag up
});

test("a zoom that keeps bouncing straight back is given up on for a while", () => {
  // Seen on real footage: someone behind a counter looks small from afar, but close up the model
  // imagines the rest of their body running off the picture, so it backs out again.
  const policy = createZoomPolicy();
  const trueBox = person(0.5, 0.5, 0.2);
  let changes = 0;
  let last = policy.next();
  for (let i = 0; i < 125; i++) {
    const zoom = policy.next();
    if (zoom !== last) changes++;
    last = zoom;
    const tall = zoom < 0.5; // at the closer zooms the reported body spills past the edge
    const box = tall ? { ...trueBox, y1: 0.5 + zoom * 0.6 } : trueBox;
    policy.report({ box, onAim: true }, i * 80);
  }
  // ten seconds of looks: a couple of attempts, not a constant back-and-forth
  expect(changes).toBeLessThanOrEqual(6);
});

test("the detector never restarts the pose model between looks", async () => {
  // pose.reset() makes the following look about five times slower. It once ran on every zoom
  // change, which is every look while nobody is in view, and the game crawled on real phones.
  const source = await Bun.file(new URL("../public/detect.js", import.meta.url)).text();
  const code = source.replace(/\/\/.*$/gm, "");
  expect(code).not.toContain(".reset(");
});
