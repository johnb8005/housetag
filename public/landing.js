// The landing page's playable hero: a drawn room, a stand-in player called Nova, and the same
// blaster, hit shapes and rules as the real game. No camera involved.
import { buildTarget, hitTest } from "./detect.js";
import { drawScene, LANDMARKS, SCENE } from "./scene.js";
import { initAudio, sfx } from "./sfx.js";

const $ = (id) => document.getElementById(id);
const view = $("view");
const room = /** @type {HTMLCanvasElement} */ ($("room"));
const paint = room.getContext("2d");
const target = buildTarget(LANDMARKS, SCENE.width, SCENE.height);

const RULES = { body: 50, head: 100, outMs: 3000, gapMs: 220 };
const nova = { hp: 100, outUntil: 0 };
const aim = { x: 0, y: 0 }; // crosshair, in view pixels
let tags = 0;
let nextShot = 0;

// The blaster is the game's own Three.js layer. If WebGL is unavailable the page still works.
let gun = null;
import("./gun.js")
  .then(({ createGunLayer }) => (gun = createGunLayer($("blaster"), { fit: "element" })))
  .catch(() => {});

// The scene is drawn 1280x720 and fills the view like a photo (cropped, never squashed).
const fit = () => {
  const w = view.clientWidth;
  const h = view.clientHeight;
  const k = Math.max(w / SCENE.width, h / SCENE.height);
  return { w, h, k, left: (w - SCENE.width * k) / 2, top: (h - SCENE.height * k) / 2 };
};
const toScene = (x, y, f = fit()) => ({ x: (x - f.left) / f.k, y: (y - f.top) / f.k });
const toView = (p, f = fit()) => ({ x: p.x * f.k + f.left, y: p.y * f.k + f.top });

function draw() {
  const now = performance.now();
  const out = now < nova.outUntil;
  drawScene(paint, { alpha: out ? 0.22 : 1 });
  $("nametag").classList.toggle("out", out);
  const head = toView(target.top);
  $("nametag").style.transform = `translate(${head.x}px, ${head.y - 8}px) translate(-50%, -100%)`;
  $("crosshair").style.translate = `${aim.x}px ${aim.y}px`; // not transform: the lock-on scale must not move it
  const p = toScene(aim.x, aim.y);
  $("crosshair").classList.toggle("locked", !out && !!hitTest(target, p.x, p.y, 10));
  $("tally").textContent = out
    ? `Nova is out for ${Math.ceil((nova.outUntil - now) / 1000)}`
    : tags
      ? `${tags} ${tags === 1 ? "tag" : "tags"}`
      : "";
}
function place(x, y) {
  const box = view.getBoundingClientRect();
  aim.x = Math.max(0, Math.min(box.width, x - box.left));
  aim.y = Math.max(0, Math.min(box.height, y - box.top));
  draw();
}
function fire() {
  const now = performance.now();
  if (now < nextShot) return;
  nextShot = now + RULES.gapMs;
  initAudio();
  sfx.shot();
  const f = fit();
  gun?.fire((aim.x / f.w) * 2 - 1, 1 - (aim.y / f.h) * 2);
  if (now < nova.outUntil) return;
  const p = toScene(aim.x, aim.y, f);
  const part = hitTest(target, p.x, p.y, 10);
  if (!part) return;
  const damage = RULES[part];
  nova.hp -= damage;
  const number = document.createElement("b");
  number.textContent = String(damage);
  if (part === "head") number.className = "crit";
  number.style.left = `${aim.x}px`;
  number.style.top = `${aim.y - 28}px`;
  $("numbers").appendChild(number);
  setTimeout(() => number.remove(), 800);
  $("hint").classList.add("done");
  if (nova.hp <= 0) {
    tags++;
    nova.hp = 100;
    nova.outUntil = now + RULES.outMs;
    sfx.kill();
    tick();
  } else sfx.hit();
  draw();
}
// while Nova is out, keep the countdown fresh, then bring her back
function tick() {
  draw();
  if (performance.now() < nova.outUntil) setTimeout(tick, 200);
}

view.addEventListener("pointermove", (e) => place(e.clientX, e.clientY));
view.addEventListener("pointerdown", (e) => {
  if (/** @type {HTMLElement} */ (e.target).closest("a, button")) return;
  place(e.clientX, e.clientY);
  fire();
});
// keyboard: one button that aims at Nova and fires
$("demo-fire").addEventListener("click", () => {
  const box = view.getBoundingClientRect();
  const chest = toView({ x: SCENE.width / 2, y: 420 });
  place(box.left + chest.x, box.top + chest.y);
  fire();
});
addEventListener("resize", () => {
  const f = fit();
  aim.x = Math.min(aim.x, f.w);
  aim.y = Math.min(aim.y, f.h);
  draw();
});

// start a little off target, so there is something to do
{
  const f = fit();
  const start = toView({ x: 790, y: 300 }, f);
  aim.x = Math.max(20, Math.min(f.w - 20, start.x));
  aim.y = start.y;
  draw();
}

$("copy").addEventListener("click", async () => {
  const text = $("run").textContent;
  try {
    await navigator.clipboard.writeText(text);
    $("copy").textContent = "Copied";
  } catch (e) {
    const range = document.createRange();
    range.selectNodeContents($("run"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    $("copy").textContent = "Selected: press copy";
  }
  setTimeout(() => ($("copy").textContent = "Copy command"), 2000);
});
