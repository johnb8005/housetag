import { expect, test } from "bun:test";
import { buildTarget, hitTest } from "../public/detect.js";

// A person standing upright in a 1280x720 frame, as the pose model would report them.
const W = 1280,
  H = 720;
function person(visibility = 0.95) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const put = (i: number, x: number, y: number) => (lm[i] = { x: x / W, y: y / H, visibility });
  put(0, 640, 250);
  put(7, 622, 248);
  put(8, 658, 248); // nose, ears
  put(11, 590, 320);
  put(12, 690, 320); // shoulders
  put(13, 570, 400);
  put(14, 710, 400);
  put(15, 565, 470);
  put(16, 715, 470);
  put(23, 610, 470);
  put(24, 670, 470); // hips
  put(25, 605, 570);
  put(26, 675, 570);
  put(27, 600, 660);
  put(28, 680, 660);
  return lm;
}

test("head, body and limbs are hit; empty space is not", () => {
  const t = buildTarget(person(), W, H)!;
  expect(hitTest(t, 640, 250)).toBe("head");
  expect(hitTest(t, 640, 400)).toBe("body");
  expect(hitTest(t, 603, 615)).toBe("body"); // shin
  expect(hitTest(t, 568, 435)).toBe("body"); // forearm
  expect(hitTest(t, 900, 400)).toBeNull();
  expect(hitTest(t, 640, 120)).toBeNull(); // above the head
  expect(hitTest(t, 640, 600)).toBeNull(); // between the legs
});

test("aim forgiveness widens the body a little", () => {
  const t = buildTarget(person(), W, H)!;
  expect(hitTest(t, 745, 400)).toBeNull();
  expect(hitTest(t, 745, 400, 30)).toBe("body");
});

test("a low-confidence detection is not a target", () => {
  expect(buildTarget(person(0.3), W, H)).toBeNull();
  expect(hitTest(null, 640, 360)).toBeNull();
});

test("someone hidden from the waist down can still be hit in the chest and head", () => {
  const lm = person();
  for (const i of [23, 24, 25, 26, 27, 28]) lm[i]!.visibility = 0.1;
  const t = buildTarget(lm, W, H)!;
  expect(t.torso).toBeNull();
  expect(hitTest(t, 640, 250)).toBe("head");
  expect(hitTest(t, 640, 350)).toBe("body");
  expect(hitTest(t, 603, 615)).toBeNull(); // hidden leg
});
