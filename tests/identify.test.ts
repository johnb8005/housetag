import { expect, test } from "bun:test";
import { COLORS } from "../game.ts";
import { colorDistance, pickTarget, SWATCHES } from "../public/identify.js";

const P = (id: string, color: string) => ({ id, color });

test("server and phones agree on the colour list", () => {
  expect(Object.keys(SWATCHES)).toEqual(COLORS);
});

test("with one opponent it is always them, whatever the camera sees", () => {
  expect(pickTarget([200, 30, 30], [P("beto", "blue")])?.id).toBe("beto");
  expect(pickTarget(null, [P("beto", "blue")])?.id).toBe("beto");
  expect(pickTarget([0, 0, 0], [])).toBeNull();
});

test("a top seen in ordinary room light matches the colour its wearer declared", () => {
  const crowd = COLORS.map((c) => P(c, c));
  const seen: Record<string, number[]> = {
    black: [48, 44, 46], // washed-out black
    white: [208, 200, 188], // warm indoor light
    grey: [118, 116, 120],
    red: [168, 52, 48],
    yellow: [214, 190, 96],
    green: [62, 122, 74],
    blue: [58, 84, 158],
    pink: [196, 110, 160],
  };
  for (const [color, rgb] of Object.entries(seen)) expect(pickTarget(rgb, crowd)?.id).toBe(color);
});

test("distance is zero for the same colour and symmetric", () => {
  expect(colorDistance([40, 90, 200], [40, 90, 200])).toBe(0);
  expect(colorDistance([200, 40, 45], [44, 92, 204])).toBeCloseTo(
    colorDistance([44, 92, 204], [200, 40, 45]),
  );
});

test("an unknown colour name falls back to grey instead of breaking", () => {
  expect(pickTarget([120, 120, 120], [P("a", "tartan"), P("b", "red")])?.id).toBe("a");
});
