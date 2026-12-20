// Plays a full three-phone match in headless Chromium and saves a screenshot of each stage
// to docs/screenshots. Run with: bun run screenshots
//
// There is no camera in CI, so the scene is staged: a drawn room with a stand-in figure plays
// the camera feed, and the person detector is replaced by one that reports that figure.
// Everything else (server, match rules, HUD, Three.js layer) is the real thing.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "docs/screenshots");
const PORT = 3111;
const URL = `http://localhost:${PORT}/`;
mkdirSync(OUT, { recursive: true });

// ---- the stand-in for camera and detector; runs inside the page before the game loads
function stage(tops: { self: string; other: string }) {
  // the back camera shows another player; during the self-scan it shows this player's own clothes
  const view = { top: tops.other, person: true, closeup: "", draw: () => {} };
  (window as any).__stage = view;
  const W = 1280;
  const H = 720;
  // where the figure's joints are, in camera pixels (pose model landmark numbers)
  const joints: Record<number, [number, number]> = {
    0: [640, 250],
    7: [622, 248],
    8: [658, 248],
    11: [590, 320],
    12: [690, 320],
    13: [572, 398],
    14: [708, 398],
    15: [622, 362],
    16: [658, 362],
    23: [610, 470],
    24: [670, 470],
    25: [606, 570],
    26: [674, 570],
    27: [602, 660],
    28: [678, 660],
  };
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d")!;
  const line = (points: number[], width: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    points.forEach((n, i) => (i ? g.lineTo(...joints[n]!) : g.moveTo(...joints[n]!)));
    g.stroke();
  };
  function draw() {
    if (view.closeup) {
      // the phone held close to a piece of clothing: nothing but fabric
      g.fillStyle = view.closeup;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = "rgba(0,0,0,.06)";
      g.lineWidth = 3;
      for (let x = -H; x < W; x += 14) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + H, H);
        g.stroke();
      }
      return;
    }
    // room
    const wall = g.createLinearGradient(0, 0, 0, 470);
    wall.addColorStop(0, "#d9d3c7");
    wall.addColorStop(1, "#ece7dd");
    g.fillStyle = wall;
    g.fillRect(0, 0, W, 470);
    g.fillStyle = "#f4f2ed";
    g.fillRect(0, 470, W, 250);
    g.strokeStyle = "rgba(120,124,132,.35)";
    g.lineWidth = 2;
    for (let i = -6; i <= 6; i++) {
      g.beginPath();
      g.moveTo(640 + i * 90, 470);
      g.lineTo(640 + i * 330, 720);
      g.stroke();
    }
    for (const y of [500, 548, 622]) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }
    g.fillStyle = "#cfc8ba";
    g.fillRect(0, 462, W, 10);
    // window, doorway, lamp
    g.fillStyle = "#c9dde6";
    g.fillRect(130, 110, 250, 250);
    g.fillStyle = "#b9b2a4";
    g.fillRect(110, 96, 46, 290);
    g.fillRect(354, 96, 46, 290);
    g.fillStyle = "#8d7257";
    g.fillRect(918, 138, 196, 334);
    g.fillStyle = "#272b36";
    g.fillRect(934, 154, 164, 318);
    g.fillStyle = "#5d6168";
    g.fillRect(498, 0, 4, 70);
    g.beginPath();
    g.moveTo(500, 60);
    g.lineTo(470, 120);
    g.lineTo(530, 120);
    g.fill();
    // sofa and kitchen island
    g.fillStyle = "#b8ae9f";
    g.fillRect(40, 420, 440, 70);
    g.fillStyle = "#c9c0b2";
    g.fillRect(40, 480, 440, 110);
    g.fillStyle = "#a59b8c";
    g.fillRect(40, 580, 440, 26);
    g.fillStyle = "#e6dac6";
    g.fillRect(900, 540, 380, 180);
    g.fillStyle = "#fbfaf7";
    g.fillRect(884, 524, 396, 22);
    // the stand-in figure, holding a phone up
    g.fillStyle = "rgba(60,60,70,.18)";
    g.beginPath();
    g.ellipse(640, 668, 80, 14, 0, 0, Math.PI * 2);
    g.fill();
    line([23, 25, 27], 36, "#56698a");
    line([24, 26, 28], 36, "#56698a");
    g.fillStyle = view.top;
    g.beginPath();
    g.roundRect(588, 296, 104, 190, 26);
    g.fill();
    line([11, 13, 15], 24, "#c98f6b");
    line([12, 14, 16], 24, "#c98f6b");
    g.fillStyle = "#16181c";
    g.beginPath();
    g.roundRect(606, 342, 68, 36, 6);
    g.fill();
    g.fillStyle = "#c98f6b";
    g.beginPath();
    g.arc(640, 250, 36, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#2a1b12";
    g.beginPath();
    g.arc(640, 244, 38, Math.PI * 1.05, Math.PI * 1.95);
    g.fill();
    g.beginPath();
    g.arc(640, 204, 15, 0, Math.PI * 2);
    g.fill();
  }
  draw();
  setInterval(draw, 100); // keeps frames flowing so the video element stays live
  const media = navigator.mediaDevices ?? ((navigator as any).mediaDevices = {});
  view.draw = draw;
  media.getUserMedia = async () => canvas.captureStream(15);

  const landmarks = Array.from({ length: 33 }, (_, i) => {
    const p = joints[i];
    return p
      ? { x: p[0] / W, y: p[1] / H, z: 0, visibility: 0.98 }
      : { x: 0.5, y: 0.5, z: 0, visibility: 0 };
  });
  (window as any).Pose = class {
    callback: (results: object) => void = () => {};
    setOptions() {}
    onResults(callback: (results: object) => void) {
      this.callback = callback;
    }
    async initialize() {}
    async send() {
      this.callback(view.person ? { poseLandmarks: landmarks } : {});
    }
    close() {}
  };
}

// ---- helpers
const server = Bun.spawn(["bun", "server.ts"], {
  cwd: ROOT,
  // Slow timings: a screenshot can take ten seconds on a CI runner, and the screen it is
  // capturing (countdown, tagged out) must still be there when it finishes.
  env: {
    ...process.env,
    HTTP: "1",
    PORT: String(PORT),
    COUNTDOWN_MS: "20000",
    RESPAWN_MS: "30000",
    STALE_MS: "600000",
    WIN_SCORE_CROWD: "3",
  },
  stdout: "ignore",
  stderr: "inherit",
});
async function serverReady() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) return;
    } catch {}
    await Bun.sleep(100);
  }
  throw new Error("server did not start");
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
async function phone(
  name: string,
  tops: { self: string; other: string },
  viewport: { width: number; height: number },
  invite = URL,
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.route("**/mp/pose.js", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await page.addInitScript(stage, tops);
  await page.goto(invite);
  await page.fill("#name", name);
  await page.evaluate(() => document.fonts.ready);
  return page;
}
// The self-scan: hold the "phone" to the player's top, capture, then to their trousers, capture.
const JEANS = "#56698a";
async function closeup(page: Page, colour: string) {
  await page.evaluate((c) => {
    const stage = (window as any).__stage;
    stage.closeup = c;
    stage.draw();
  }, colour);
  await page.waitForTimeout(600); // let the new picture reach the video element and the swatch
}
async function scanSelf(page: Page, top: string, picture?: string) {
  await page.waitForSelector("#scan.on", { timeout: 90_000 });
  await closeup(page, top);
  if (picture) await shot(page, picture);
  await page.click("#scan-capture");
  await closeup(page, JEANS);
  await page.click("#scan-capture");
  await closeup(page, "");
}
const shot = async (page: Page, name: string) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log("saved", `docs/screenshots/${name}.png`);
};
const phase = (page: Page, want: string) =>
  page.waitForFunction((w) => window.__tag.S.phase === w, want, { timeout: 90_000 });
const meAlive = (page: Page, alive: boolean) =>
  page.waitForFunction(
    (a) => {
      const S = window.__tag.S;
      return S.server?.players.find((p: any) => p.id === S.id)?.alive === a;
    },
    alive,
    { timeout: 90_000 },
  );
const fire = (page: Page) =>
  page.evaluate(() => {
    const t = window.__tag;
    t.S.cooldownUntil = 0;
    t.S.reloadUntil = 0;
    t.S.ammo = Math.max(t.S.ammo, 3);
    t.fire();
  });

// ---- the match
try {
  await serverReady();
  // Ana creates a room; the others arrive by her invite link. Each scans their own clothes on
  // the way in, and from then on the phones tell them apart by those scans: Ana wears blue,
  // Beto teal, Cy red, and each camera is pointed at the player named in "other".
  const TEAL = "#19a7a0";
  const BLUE = "#2c5ccc";
  const RED = "#cd2d32";
  const ana = await phone("Ana", { self: BLUE, other: TEAL }, { width: 844, height: 390 });
  await shot(ana, "01-menu");
  await ana.click("#play");
  await scanSelf(ana, BLUE, "02-scan-yourself");
  await ana.waitForFunction(() => window.__tag.S.server?.players.length === 1);
  await ana.waitForTimeout(400);
  await shot(ana, "03-room-created");
  const link = await ana.evaluate(() => document.getElementById("lobby-link")!.textContent!);

  const beto = await phone("Beto", { self: TEAL, other: BLUE }, { width: 390, height: 780 }, link);
  await shot(beto, "04-invited");
  const cy = await phone("Cy", { self: RED, other: BLUE }, { width: 844, height: 390 }, link);
  await Promise.all([beto.click("#play"), cy.click("#play")]);
  await Promise.all([scanSelf(beto, TEAL), scanSelf(cy, RED)]);
  await ana.waitForFunction(() => window.__tag.S.server?.players.length === 3);
  await beto.waitForFunction(() => window.__tag.S.server?.players.length === 3, null, {
    timeout: 90_000,
  });
  await ana.waitForTimeout(400);
  await shot(ana, "05-lobby");

  await ana.click("#go");
  await phase(beto, "countdown");
  await beto.waitForTimeout(250);
  await shot(beto, "06-countdown");

  await Promise.all([phase(ana, "play"), phase(beto, "play")]);
  await ana.waitForSelector("#cross.locked");
  await ana.waitForTimeout(500);
  await shot(ana, "07-on-target");

  await fire(ana); // first body shot: Beto drops to 50
  await beto.waitForFunction(() => window.__tag.S.server?.players.some((p: any) => p.hp === 50));
  await beto.evaluate(() => {
    // hold the red flash, which otherwise fades in under a second
    const hurt = document.getElementById("hurt")!;
    hurt.style.transition = "none";
    hurt.style.opacity = "0.6";
  });
  await shot(beto, "08-hit");
  await beto.evaluate(() => (document.getElementById("hurt")!.style.opacity = "0"));

  await fire(ana); // second one tags him out
  await shot(ana, "09-damage");
  await meAlive(beto, false);
  await shot(beto, "10-tagged-out");

  // Finish the match: Ana tags Cy (who never comes into view, so straight through the server),
  // then Beto once more when he is back.
  await ana.evaluate(() => {
    const t = window.__tag;
    const cy = t.S.server.players.find((p: any) => p.name === "CY");
    return t.api({ act: "hit", part: "head", target: cy.id });
  });
  await meAlive(beto, true);
  while ((await ana.evaluate(() => window.__tag.S.phase)) === "play") {
    await fire(ana);
    await ana.waitForTimeout(500);
  }
  await Promise.all([phase(ana, "over"), phase(beto, "over")]);
  await ana.waitForTimeout(400);
  await shot(ana, "11-victory");
  await shot(beto, "12-defeat");
} finally {
  await browser.close();
  server.kill();
}
