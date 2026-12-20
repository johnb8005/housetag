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
const SITE = `http://localhost:${PORT}`;
const URL = `${SITE}/play`;
const SHOTS = join(ROOT, "public/shots"); // the four pictures the landing page shows
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

// ---- the stand-in for camera and detector; runs inside the page before the game loads.
// The room and figure are the same drawing the landing page uses (public/scene.js).
function stage(tops: { self: string; other: string }) {
  // the back camera shows another player; during the self-scan it shows this player's own clothes
  const view = { top: tops.other, person: true, closeup: "", draw: () => {} };
  (window as any).__stage = view;
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const g = canvas.getContext("2d")!;
  let scene: any = null;
  view.draw = () => scene?.drawScene(g, { top: view.top, closeup: view.closeup });
  let levels: number[] = [1];
  const paths = ["/scene.js", "/zoom.js"];
  const ready = Promise.all(paths.map((p) => import(p))).then(([m, zoom]) => {
    scene = m;
    levels = zoom.LEVELS;
    view.draw();
    setInterval(view.draw, 100); // keeps frames flowing so the video element stays live
  });
  const media = navigator.mediaDevices ?? ((navigator as any).mediaDevices = {});
  media.getUserMedia = async () => {
    await ready;
    return canvas.captureStream(15);
  };
  (window as any).Pose = class {
    callback: (results: object) => void = () => {};
    setOptions() {}
    onResults(callback: (results: object) => void) {
      this.callback = callback;
    }
    async initialize() {}
    reset() {}
    // The real detector is handed the middle of the frame at some zoom and answers in that
    // picture's own coordinates. Work out the zoom from the picture's size and do the same.
    async send({ image }: { image: HTMLCanvasElement }) {
      // (a tiny picture is the detector's "let go of whoever you were following" frame)
      if (!view.person || !scene || image.width < 100) return this.callback({});
      const widthAt = (z: number) => Math.round(1280 * z * Math.min(1, 720 / (1280 * z)));
      const z = levels.find((l) => Math.abs(widthAt(l) - image.width) <= 1) ?? 1;
      const poseLandmarks = scene.LANDMARKS.map((q: any) => ({
        ...q,
        x: (q.x - (0.5 - z / 2)) / z,
        y: (q.y - (0.5 - z / 2)) / z,
      }));
      this.callback({ poseLandmarks });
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
  if (picture) await shot(page, picture, "scan");
  await page.click("#scan-capture");
  await closeup(page, JEANS);
  await page.click("#scan-capture");
  await closeup(page, "");
}
const shot = async (page: Page, name: string, landing?: string) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log("saved", `docs/screenshots/${name}.png`);
  if (landing)
    await page.screenshot({ path: join(SHOTS, `${landing}.jpg`), type: "jpeg", quality: 82 });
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
  await shot(ana, "03-room-created", "room");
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
  await shot(ana, "07-on-target", "aim");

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
  await shot(ana, "11-victory", "win");
  await shot(beto, "12-defeat");

  // the landing page, wide and on a phone, with its playable hero mid-shot
  for (const [name, viewport] of [
    ["13-landing", { width: 1280, height: 800 }],
    ["14-landing-phone", { width: 390, height: 780 }],
  ] as const) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.on("pageerror", (e) => {
      throw e;
    });
    await page.goto(SITE + "/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200); // blaster layer
    const box = (await page.locator("#view").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(120);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log("saved", `docs/screenshots/${name}.png`);
    await context.close();
  }
} finally {
  await browser.close();
  server.kill();
}
