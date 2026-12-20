import { expect, test } from "bun:test";
import { EMBEDDING_LENGTH as SERVER_LENGTH } from "../game.ts";
import {
  average,
  BINS,
  decode,
  EMBEDDING_LENGTH,
  encode,
  histogram,
  liftShadows,
  matchPlayer,
  MIN_SCORE,
  similarity,
} from "../public/identify.js";

type RGB = [number, number, number];
// A patch of cloth: one colour with a little sensor noise, as flat r,g,b,r,g,b...
function cloth([r, g, b]: RGB, n = 60, seed = 1) {
  const out: number[] = [];
  let s = seed;
  const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 24;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < n; i++) out.push(clamp(r + noise()), clamp(g + noise()), clamp(b + noise()));
  return out;
}
// Someone as the camera sees them: top colour (chest and waist) and trouser colour.
const outfit = (top: RGB, legs: RGB | null, seed = 1) => ({
  parts: [
    histogram(cloth(top, 60, seed)),
    histogram(cloth(top, 60, seed + 1)),
    legs ? histogram(cloth(legs, 40, seed + 2)) : null,
  ],
  tint: top,
});
const light = ([r, g, b]: RGB, gain: number, warm = 0): RGB => [
  Math.min(255, r * gain + warm),
  Math.min(255, g * gain),
  Math.max(0, b * gain - warm),
];

const JEANS: RGB = [70, 90, 130];
const TOPS: Record<string, RGB> = {
  red: [200, 45, 50],
  yellow: [230, 195, 60],
  green: [50, 150, 85],
  teal: [25, 167, 160],
  blue: [45, 90, 200],
  pink: [214, 96, 172],
  black: [30, 30, 34],
  white: [232, 232, 226],
};
const roster = Object.entries(TOPS).map(([id, top]) => ({ id, emb: encode(outfit(top, JEANS)) }));

test("server and phones agree on the embedding size", () => {
  expect(EMBEDDING_LENGTH).toBe(SERVER_LENGTH);
  expect(encode(outfit(TOPS.red!, JEANS))).toHaveLength(EMBEDDING_LENGTH);
});

test("a histogram is a distribution over the colour bins", () => {
  const h = histogram(cloth([200, 45, 50]))!;
  expect(h).toHaveLength(BINS);
  expect(h.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  expect(h.indexOf(Math.max(...h))).toBe(0); // red is the first hue bin
  expect(histogram([1, 2, 3])).toBeNull(); // too little to judge
});

test("everyone in a room of eight different tops is recognised, all wearing the same jeans", () => {
  for (const [id, top] of Object.entries(TOPS)) {
    const seen = outfit(top, JEANS, 99); // a fresh look, different noise
    expect(matchPlayer(seen, roster)?.player.id).toBe(id);
  }
});

test("recognition survives dimmer, brighter and warmer light", () => {
  for (const [id, top] of Object.entries(TOPS)) {
    for (const [gain, warm] of [
      [0.7, 0],
      [1.2, 0],
      [0.85, 18],
    ] as const) {
      const seen = outfit(light(top, gain, warm), light(JEANS, gain, warm), 7);
      expect(matchPlayer(seen, roster)?.player.id).toBe(id);
    }
  }
});

test("a selfie scan that only caught the chest still matches a full-body view", () => {
  const selfie = { id: "ana", emb: encode(outfit(TOPS.teal!, null)) };
  const others = roster.filter((p) => p.id !== "teal");
  const seen = outfit(TOPS.teal!, JEANS, 5);
  expect(matchPlayer(seen, [...others, selfie])?.player.id).toBe("ana");
});

test("a bystander in clothes nobody scanned is nobody", () => {
  const players = roster.filter((p) => ["red", "blue", "black"].includes(p.id));
  const bystander = outfit([240, 150, 30], [200, 190, 170]); // orange top, beige trousers
  expect(matchPlayer(bystander, players)).toBeNull();
  expect(matchPlayer(null, players)).toBeNull();
  expect(matchPlayer(outfit(TOPS.red!, JEANS), [])).toBeNull();
});

test("similarity is 1 for identical looks, symmetric, and low for different tops", () => {
  const red = outfit(TOPS.red!, JEANS);
  const blue = outfit(TOPS.blue!, JEANS);
  expect(similarity(red, red)).toBeCloseTo(1, 5);
  expect(similarity(red, blue)).toBeCloseTo(similarity(blue, red)!, 10);
  expect(similarity(red, blue)!).toBeLessThan(MIN_SCORE);
  expect(
    similarity({ parts: [null, null, red.parts[2]] }, { parts: [red.parts[0], null, null] }),
  ).toBeNull();
});

test("encode and decode round-trip, and averaging several looks stays a valid descriptor", () => {
  const looks = [1, 2, 3, 4].map((seed) => outfit(TOPS.green!, seed % 2 ? JEANS : null, seed));
  const mean = average(looks);
  expect(mean.parts[2]).not.toBeNull(); // legs seen in half the looks is enough
  expect(mean.tint).toEqual([50, 150, 85]);
  const back = decode(encode(mean))!;
  expect(similarity(back, mean)!).toBeGreaterThan(0.999);
  expect(decode([1, 2, 3])).toBeNull();
  expect(decode(encode(outfit(TOPS.red!, null)))!.parts[2]).toBeNull();
});

test("a live view full of shadow still reads as the colour underneath", () => {
  // a yellow top seen across a dim room: a third yellow, the rest shadow
  const dim = histogram([...cloth([230, 195, 60], 30), ...cloth([20, 18, 16], 60)])!;
  const scan = { parts: [histogram(cloth([230, 195, 60]))!, null, null] };
  const black = { parts: [histogram(cloth([30, 30, 34]))!, null, null] };
  const raw = { parts: [dim, null, null] };
  const lifted = { parts: [liftShadows(dim), null, null] };
  expect(similarity(raw, scan)!).toBeLessThan(similarity(raw, black)!); // fooled without the lift
  expect(similarity(lifted, scan)!).toBeGreaterThan(similarity(lifted, black)! + 0.1);
  expect(liftShadows(dim)!.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(1, 5);
  // someone really in black is still black
  const inBlack = { parts: [liftShadows(histogram(cloth([30, 30, 34], 60, 4))), null, null] };
  expect(similarity(inBlack, black)!).toBeGreaterThan(0.85);
});
