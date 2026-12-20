// House Tag AR: the match itself. Camera in the background, Three.js gun on top,
// a hit counts when your crosshair is on the person the camera sees.
import { startCamera, createDetector, hitTest } from "./detect.js";
import { createGunLayer } from "./gun.js";
import { BOX, MIN_SCORE, boxLook, describe, encode, matchPlayer } from "./identify.js";
import { initAudio, sfx } from "./sfx.js";

const RULES = {
  magazine: 8,
  fireGapMs: 220,
  reloadMs: 1250,
  head: 100,
  body: 50,
  practiceRespawnMs: 1500,
  pollMs: 100,
};
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const button = (id) => /** @type {HTMLButtonElement} */ ($(id));
const video = /** @type {HTMLVideoElement} */ ($("cam"));
const gun = createGunLayer($("fx"));
gun.show(false);

function storedId() {
  try {
    let id = localStorage.getItem("house-tag-id");
    if (!id)
      localStorage.setItem(
        "house-tag-id",
        (id = crypto.randomUUID?.() || String(Math.random()).slice(2)),
      );
    return id;
  } catch (e) {
    return String(Math.random()).slice(2);
  }
}
const S = {
  id: storedId(),
  name: "PLAYER",
  room: /** @type {string | null} */ (null), // from the invite link, or made when you create one
  mode: /** @type {null | 'match' | 'practice'} */ (null),
  guess: null, // which opponent the person in view is taken to be
  guessAt: 0,
  scores: /** @type {Record<string, number>} */ ({}), // running match score per opponent
  shareNote: "",
  tagAt: /** @type {any} */ (null),
  debug: false,
  scan: /** @type {any} */ (null), // the self-scan in progress, if any
  detectorLoading: false,
  detectorError: "",
  reloading: false,
  server: null,
  since: 0,
  phase: "menu",
  polling: null,
  busy: false,
  ammo: RULES.magazine,
  cooldownUntil: 0,
  reloadUntil: 0,
  startedAt: 0,
  practice: { hp: 100, score: 0, downUntil: 0 },
  detector: null,
  wasAlive: true,
  lastCount: 0,
};

// ------------------------------------------------------------------ screens
const SCREENS = ["menu", "lobby", "pause", "end", "scan"];
function show(id) {
  for (const s of SCREENS) $(s).classList.toggle("on", s === id);
  const playing = id === null || id === "pause";
  $("hud").classList.toggle("on", playing);
  gun.show(playing);
}
const notice = (text) => ($("notice").textContent = text || "");

// ------------------------------------------------------------------ getting in
async function enter(mode) {
  try {
    await enterUnguarded(mode);
  } catch (e) {
    // never fail silently: say what went wrong where the player is looking
    show("menu");
    notice(`Something went wrong: ${e?.message || e}`);
  }
}
async function enterUnguarded(mode) {
  initAudio();
  notice("");
  S.name = (field("name").value.trim() || "PLAYER").toUpperCase().slice(0, 12);
  // these two must be asked for straight from the tap
  try {
    // iOS only: motion access has to be asked for; elsewhere it is simply on
    const motion = /** @type {{ requestPermission?: () => Promise<string> }} */ (
      /** @type {unknown} */ (window.DeviceMotionEvent)
    );
    await motion?.requestPermission?.();
  } catch (e) {
    /* gun just won't sway */
  }
  try {
    await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
  } catch (e) {
    /* stay windowed */
  }
  try {
    await navigator.wakeLock?.request("screen");
  } catch (e) {
    /* screen may dim */
  }

  button("play").disabled = button("practice").disabled = true;
  try {
    if (!video.srcObject) {
      notice("Starting the camera…");
      await startCamera(video);
    }
  } catch (e) {
    const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
    notice(
      denied
        ? "Camera access was blocked. Allow the camera for this page and try again."
        : e?.message || "Could not start the camera.",
    );
    return;
  } finally {
    button("play").disabled = button("practice").disabled = false;
  }
  notice("");
  loadDetector(); // carries on in the background; nothing below waits for it
  if (mode === "match") {
    // nobody plays unidentified: scan yourself first unless the server already knows you
    if (!(await enrolled()) && !(await scanYourself())) return;
    if (!S.room) S.room = newRoomCode();
    history.replaceState(null, "", "#" + S.room); // the address bar is now the invite link
    refreshMenu();
  }
  S.mode = mode;
  S.ammo = RULES.magazine;
  S.reloadUntil = 0;
  S.startedAt = performance.now();
  if (mode === "practice") {
    S.practice = { hp: 100, score: 0, downUntil: 0 };
    S.phase = "play";
    show(null);
  } else {
    S.since = 0;
    S.server = null;
    S.phase = "lobby";
    S.shareNote = "";
    renderLobby();
    show("lobby");
    clearInterval(S.polling);
    S.polling = setInterval(() => {
      if (!S.busy) api();
    }, RULES.pollMs);
    api();
  }
}
function leave() {
  clearInterval(S.polling);
  S.polling = null;
  if (S.mode === "match") api({ act: "leave" });
  S.mode = null;
  S.phase = "menu";
  S.server = null;
  $("dead").classList.remove("on");
  $("count").classList.remove("on");
  show("menu");
}

// ------------------------------------------------------------------ talking to the server
async function api(extra) {
  if (!extra) S.busy = true;
  try {
    const res = await fetch("/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: S.id,
        room: S.room,
        name: S.name,
        since: S.since,
        ...extra,
      }),
    });
    const data = await res.json();
    if (S.mode === "match") apply(data);
  } catch (e) {
    /* wifi hiccup: the next poll retries */
  } finally {
    if (!extra) S.busy = false;
  }
}
const mine = () => S.server?.players.find((p) => p.id === S.id);
const others = () => S.server?.players.filter((p) => p.id !== S.id) || [];
const rgb = (tint) => (tint ? `rgb(${tint.join(",")})` : "transparent");

function apply(data) {
  if (data.left || data.error) return;
  if (data.needScan) {
    // the server forgot us (it restarted): scan again, then carry on
    if (!S.scan) scanYourself().then((ok) => (ok ? show("lobby") : leave()));
    return;
  }
  if (data.full) {
    leave();
    notice("This game is full. Try again when someone leaves.");
    return;
  }
  S.server = data;
  for (const e of data.events) {
    if (e.n <= S.since) continue;
    S.since = e.n;
    // with two players a miss was meant for you; in a crowd it could be anyone's
    if (e.type === "shot" && e.by !== S.id && data.players.length === 2) {
      sfx.incoming();
      gun.incoming();
    }
    if (e.type === "hit" && e.target === S.id) {
      gun.incoming();
      hurtFlash();
      e.killed ? sfx.out() : sfx.hurt();
    }
    if (e.type === "hit" && e.by === S.id && e.killed) sfx.kill();
    if (e.type === "hit" && e.killed) {
      const name = (id) => data.players.find((p) => p.id === id)?.name || "Someone";
      if (e.by === S.id) feed(`You tagged ${name(e.target)}`, "good");
      else if (e.target === S.id) feed(`${name(e.by)} tagged you`, "bad");
      else feed(`${name(e.by)} tagged ${name(e.target)}`);
    }
  }
  const me = mine();
  if (data.phase !== S.phase) {
    const from = S.phase;
    S.phase = data.phase;
    if (data.phase === "lobby" && !S.scan) show("lobby");
    if (data.phase === "countdown") {
      S.ammo = RULES.magazine;
      S.reloadUntil = 0;
      S.lastCount = 0;
      S.scan?.done(false); // a match is starting: a half-done rescan can wait
      show(null);
    }
    if (data.phase === "play") {
      S.startedAt = performance.now();
      sfx.beep(true);
      if (from !== "countdown") show(null);
    }
    if (data.phase === "over") finish(data.winner === S.id);
  }
  if (data.phase === "lobby") renderLobby();
  const counting = data.phase === "countdown";
  $("count").classList.toggle("on", counting);
  if (counting) {
    const n = Math.min(3, Math.ceil(data.countdown / 1000));
    if (n !== S.lastCount && n > 0) {
      S.lastCount = n;
      $("count").textContent = String(n);
      sfx.beep(false);
    }
  }
  const out = data.phase === "play" && me && !me.alive;
  $("dead").classList.toggle("on", !!out);
  if (out) $("dead-count").textContent = String(Math.max(1, Math.ceil(me.respawnIn / 1000)));
  if (me && me.alive && !S.wasAlive && data.phase === "play")
    feed("You're back in. Shielded for a moment.");
  if (me && me.alive && !S.wasAlive) {
    S.ammo = RULES.magazine;
    S.reloadUntil = 0;
  }
  if (me) S.wasAlive = me.alive;
}
// ------------------------------------------------------------------ scanning yourself
// The server keeps one appearance embedding per player. You make your own: the selfie camera
// looks at you for a second or two, and what it finds is what other phones will look for.
async function post(body) {
  const res = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: S.id, ...body }),
  });
  return res.json();
}
async function enrolled() {
  try {
    return !!(await post({ act: "profile" })).enrolled;
  } catch (e) {
    return false;
  }
}
// The person detector is 10 MB of model: it loads while you scan and wait in the lobby.
function loadDetector() {
  if (S.detector || S.detectorLoading) return;
  S.detectorLoading = true;
  S.detectorError = "";
  createDetector(video)
    .then((d) => (S.detector = d))
    .catch((e) => (S.detectorError = e?.message || String(e)))
    .finally(() => {
      S.detectorLoading = false;
      if ($("lobby").classList.contains("on")) renderLobby();
    });
}

// Two taps, no cleverness: fill the box with your top and capture, then your trousers.
// It uses the same back camera everyone will later aim at you with.
function scanYourself() {
  return new Promise((resolve) => {
    const back = $("lobby").classList.contains("on") ? "lobby" : "menu";
    S.scan = {
      step: 0,
      top: null,
      busy: false,
      done: (ok) => (show(back), (S.scan = null), resolve(ok)),
    };
    renderScan();
    show("scan");
  });
}
function renderScan(message) {
  const top = S.scan.step === 0;
  $("scan-step").textContent = top ? "Step 1 of 2" : "Step 2 of 2";
  $("scan-title").textContent = top ? "Scan your top" : "Scan your trousers";
  $("scan-status").textContent =
    message ||
    (top
      ? "Point the camera down at your own top so it fills the box, then capture."
      : "Now fill the box with your trousers, shorts or skirt.");
  $("scan-skip").hidden = top;
}
async function capture(skip) {
  const scan = S.scan;
  if (!scan || scan.busy) return;
  const look = skip ? null : boxLook(video);
  if (!skip && !look)
    return renderScan("The camera isn't showing a picture yet. Give it a second.");
  if (scan.step === 0) {
    scan.top = look;
    scan.step = 1;
    sfx.hit();
    return renderScan();
  }
  scan.busy = true;
  renderScan("Saving…");
  try {
    // the top stands for chest and waist; trousers are optional
    const me = { parts: [scan.top.hist, scan.top.hist, look?.hist || null], tint: scan.top.tint };
    const reply = await post({ act: "enroll", emb: encode(me), tint: me.tint });
    if (!reply.enrolled) throw new Error(reply.error || "The server did not accept the scan.");
    sfx.kill();
    scan.done(true);
  } catch (e) {
    scan.busy = false;
    renderScan(`Could not save: ${e?.message || e}. Try again.`);
  }
}
// keeps the on-screen box over the exact part of the picture that gets read, and shows its colour
setInterval(() => {
  if (!S.scan || !video.videoWidth) return;
  const side = BOX * Math.min(video.videoWidth, video.videoHeight) * coverScale();
  $("scan-box").style.width = $("scan-box").style.height = `${side}px`;
  const look = boxLook(video);
  if (look) $("scan-swatch").style.background = `rgb(${look.tint.join(",")})`;
}, 200);

// ------------------------------------------------------------------ rooms and invites
// A room is just a short code in the address after #. Creating one makes a fresh code;
// opening someone's link puts you in theirs.
function newRoomCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I to misread
  const pick = crypto.getRandomValues(new Uint8Array(5));
  return [...pick].map((n) => letters[n % letters.length]).join("");
}
function roomFromAddress() {
  const code = decodeURIComponent(location.hash.slice(1))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return code || null;
}
const inviteLink = () => `${location.origin}${location.pathname}#${S.room}`;
function refreshMenu() {
  $("play").textContent = S.room ? `Join room ${S.room}` : "Create room";
  $("fresh").hidden = !S.room;
}
// The phone's own share sheet (Web Share API); copying the link is the fallback.
async function invite() {
  const url = inviteLink();
  const say = (text) => {
    S.shareNote = text;
    renderLobby();
  };
  if (navigator.share) {
    try {
      await navigator.share({
        title: "House Tag",
        text: `Join my House Tag game (room ${S.room})`,
        url,
      });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return; // they closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    say("Invite link copied. Paste it to the other players.");
  } catch (e) {
    say("Send the other players the link below.");
  }
}

function renderLobby() {
  $("lobby-room").textContent = S.room;
  $("lobby-link").textContent = inviteLink();
  const list = $("lobby-players");
  list.textContent = "";
  const players = S.server?.players || [{ id: S.id, name: S.name, tint: null }];
  for (const p of players) {
    const li = document.createElement("li");
    const dot = document.createElement("i");
    dot.style.background = rgb(p.tint); // the colour their own scan found on their top
    li.append(dot, p.name);
    if (p.id === S.id) li.className = "me";
    list.appendChild(li);
  }
  const ready = players.length >= 2;
  button("go").disabled = !ready;
  // the next thing to do is the bright button: invite while alone, start once there is company
  $("go").classList.toggle("ghost", !ready);
  $("share").classList.toggle("ghost", ready);
  $("lobby-status").textContent =
    (S.detectorError &&
      `The person detector failed to load (${S.detectorError}). Reload the page.`) ||
    S.shareNote ||
    (ready
      ? `${players.length} players are in. Spread out, then anyone can start.`
      : "Invite the others. They show up here the moment they join.");
}
// Everyone on a podium, winner on the right as the tallest block.
function finish(won) {
  $("dead").classList.remove("on");
  $("count").classList.remove("on");
  $("end-title").textContent = won ? "Victory" : "Defeat";
  const ranked = [...(S.server?.players || [])].sort((a, b) => b.score - a.score);
  $("end-kicker").textContent = `Free for all · ${ranked.length} players`;
  const podium = $("podium");
  podium.textContent = "";
  const template = /** @type {HTMLTemplateElement} */ ($("place"));
  ranked.forEach((p, i) => {
    const el = /** @type {HTMLElement} */ (
      /** @type {DocumentFragment} */ (template.content.cloneNode(true)).firstElementChild
    );
    el.classList.add(i === 0 ? "first" : i === 1 ? "second" : "rest");
    el.querySelector(".name").textContent = p.name;
    /** @type {HTMLElement} */ (el.querySelector(".you")).hidden = p.id !== S.id;
    el.querySelector(".rank").textContent = String(i + 1);
    el.querySelector("small").textContent = `${p.score} ${p.score === 1 ? "tag" : "tags"}`;
    podium.prepend(el);
  });
  show("end");
  won ? sfx.win() : sfx.lose();
}

// ------------------------------------------------------------------ aiming at a real person
// The camera picture is centre-cropped to fill the screen, so the crosshair is always the centre of the video frame.
function coverScale() {
  return Math.max(innerWidth / (video.videoWidth || 1), innerHeight / (video.videoHeight || 1));
}
function toScreen(p) {
  const k = coverScale();
  return {
    x: (p.x - video.videoWidth / 2) * k + innerWidth / 2,
    y: (p.y - video.videoHeight / 2) * k + innerHeight / 2,
  };
}
// Works out which opponent the person in view is, a few times a second.
function identify(target) {
  const now = performance.now();
  if (now - S.guessAt < 150) return S.guess;
  if (now - S.guessAt > 800) S.scores = {}; // lost sight of them: start the judgement afresh
  S.guessAt = now;
  const standing = others().filter((p) => p.alive);
  // two players: it can only be the other one. More: match what the camera sees to their scans.
  if (others().length <= 1) return (S.guess = standing[0] || null);
  const seen = describe(video, target);
  let best = null;
  for (const p of standing) {
    const score = matchPlayer(seen, [p], 0)?.score ?? 0;
    // averaged over the last few looks so one odd frame does not swap the name
    S.scores[p.id] = (S.scores[p.id] ?? score) * 0.6 + score * 0.4;
    if (!best || S.scores[p.id] > S.scores[best.id]) best = p;
  }
  return (S.guess = best && S.scores[best.id] >= MIN_SCORE ? best : null);
}
function aim() {
  const target = S.detector?.current();
  if (!target) return { target: null, part: null, victim: null };
  if (S.mode === "practice" && performance.now() < S.practice.downUntil)
    return { target, part: null, victim: null };
  const victim = S.mode === "match" ? identify(target) : null;
  if (S.mode === "match" && !victim?.alive) return { target, part: null, victim: null };
  if (victim?.shield > 0) return { target, part: null, victim }; // just back in: can't be hit yet
  const pad = 14 / coverScale();
  const part = hitTest(target, video.videoWidth / 2, video.videoHeight / 2, pad);
  return { target, part, victim };
}
function canShoot() {
  if (S.mode === "practice") return S.phase === "play";
  return S.mode === "match" && S.phase === "play" && !!mine()?.alive;
}

// ------------------------------------------------------------------ trigger
function reload() {
  const now = performance.now();
  if (!canShoot() || now < S.reloadUntil || S.ammo === RULES.magazine) return;
  S.reloadUntil = now + RULES.reloadMs;
  S.reloading = true;
  gun.reload(RULES.reloadMs / 1000);
  sfx.reload();
}
function fire() {
  const now = performance.now();
  if (!canShoot() || now < S.cooldownUntil || now < S.reloadUntil) return;
  if (S.ammo <= 0) {
    sfx.empty();
    reload();
    S.cooldownUntil = now + 250;
    return;
  }
  S.ammo--;
  S.cooldownUntil = now + RULES.fireGapMs;
  gun.fire();
  sfx.shot();
  const { part, victim } = aim();
  if (part) {
    const dmg = RULES[part];
    damageNumber(dmg, part === "head");
    const cross = $("cross");
    cross.classList.remove("hit");
    void cross.offsetWidth;
    cross.classList.add("hit");
    sfx.hit();
    if (S.mode === "practice") {
      S.practice.hp -= dmg;
      if (S.practice.hp <= 0) {
        S.practice.score++;
        S.practice.hp = 100;
        S.practice.downUntil = now + RULES.practiceRespawnMs;
        sfx.kill();
      }
    } else api({ act: "hit", part, target: victim.id });
  } else if (S.mode === "match") api({ act: "shot" });
  if (S.ammo === 0) setTimeout(reload, 200);
}
function damageNumber(amount, crit) {
  const el = document.createElement("b");
  el.textContent = String(amount);
  if (crit) el.dataset.note = "Headshot";
  if (crit) el.className = "crit";
  el.style.left = innerWidth / 2 + (Math.random() - 0.5) * 30 + "px";
  el.style.top = innerHeight / 2 - 26 + "px";
  $("dmg").appendChild(el);
  setTimeout(() => el.remove(), 800);
}
// short lines at the top of the view: who tagged whom
function feed(text, kind = "") {
  const el = document.createElement("div");
  el.textContent = text;
  if (kind) el.className = kind;
  $("feed").prepend(el);
  while ($("feed").children.length > 3) $("feed").lastChild.remove();
  setTimeout(() => el.remove(), 2600);
}
function hurtFlash() {
  const h = $("hurt");
  h.style.transition = "none";
  h.style.opacity = "0.7";
  void h.offsetWidth;
  h.style.transition = "opacity .7s ease-out";
  h.style.opacity = "0";
}

// ------------------------------------------------------------------ HUD, every frame
for (let i = 0; i < RULES.magazine; i++) $("ammo").appendChild(document.createElement("i"));
const ammoTicks = [...$("ammo").children];
function hudFrame() {
  requestAnimationFrame(hudFrame);
  if (!S.mode || !$("hud").classList.contains("on")) return;
  const now = performance.now();
  if (S.reloading && now >= S.reloadUntil) {
    S.reloading = false;
    S.ammo = RULES.magazine;
  }
  if (autoFire) fire();

  const me = mine();
  const lead = others().sort((a, b) => b.score - a.score)[0];
  const hp = S.mode === "match" ? (me ? me.hp : 100) : 100;
  $("hp-fill").style.height = hp + "%";
  $("hp-fill").classList.toggle("low", hp <= 50);
  $("hp-num").textContent = String(hp);
  ammoTicks.forEach((el, i) => el.classList.toggle("spent", i >= S.ammo));
  $("reload").classList.toggle("busy", now < S.reloadUntil);
  $("score").textContent =
    S.mode === "match"
      ? `${me?.name ?? S.name} ${me?.score ?? 0}  ·  ${lead?.score ?? 0} ${lead?.name ?? "—"}`
      : `PRACTICE  ·  ${S.practice.score} ${S.practice.score === 1 ? "TAG" : "TAGS"}`;
  if (!S.detector)
    $("score").textContent = S.detectorError ? "DETECTOR FAILED · RELOAD" : "LOADING DETECTOR…";
  const secs = Math.floor((now - S.startedAt) / 1000);
  $("timer").textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  // name tag over the head of whoever the camera sees, and a red crosshair when the shot would land
  const { target, part, victim } = aim();
  const tag = $("tag");
  const visible =
    !!target &&
    (S.mode === "practice" ? now >= S.practice.downUntil : !!victim && S.phase !== "lobby");
  tag.classList.toggle("on", visible);
  if (visible) {
    const p = toScreen(target.top);
    const goal = {
      x: Math.max(50, Math.min(innerWidth - 50, p.x)),
      y: Math.max(innerWidth <= 560 ? 124 : 78, p.y - 8),
    };
    // glide between detections instead of jumping; snap when it has only just appeared
    const at = S.tagAt && now - S.tagAt.seen < 300 ? S.tagAt : { ...goal };
    at.x += (goal.x - at.x) * 0.35;
    at.y += (goal.y - at.y) * 0.35;
    at.seen = now;
    S.tagAt = at;
    tag.textContent =
      S.mode !== "match" ? "TARGET" : victim.shield > 0 ? `${victim.name} (shielded)` : victim.name;
    tag.style.transform = `translate(${at.x}px,${at.y}px) translate(-50%,-100%)`;
  }
  $("reload").classList.toggle("empty", S.ammo === 0 && now >= S.reloadUntil);
  if (S.debug) {
    const d = S.detector;
    $("debug").textContent = d
      ? `${d.fps.toFixed(0)} looks/s, zoom ${(1 / d.zoom).toFixed(1)}x, ${d.model ? "full" : "lite"} model, camera ${video.videoWidth}x${video.videoHeight}`
      : "detector not loaded";
  }
  $("cross").classList.toggle("locked", !!part && canShoot());
}
requestAnimationFrame(hudFrame);

// ------------------------------------------------------------------ controls
let autoFire = false;
const fireBtn = $("fire");
fireBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
  initAudio();
  autoFire = true;
  fireBtn.classList.add("down");
  fire();
  try {
    fireBtn.setPointerCapture(e.pointerId);
  } catch (err) {
    /* fine */
  }
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
  fireBtn.addEventListener(type, () => {
    autoFire = false;
    fireBtn.classList.remove("down");
  });
$("reload").addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  reload();
});
$("exit").addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  show("pause");
});
$("hud").addEventListener("pointerdown", (e) => {
  if (e.target === $("hud")) fire();
}); // tapping the view also fires
$("hud").addEventListener("contextmenu", (e) => e.preventDefault());
addEventListener("keydown", (e) => {
  if (/** @type {HTMLElement} */ (e.target).tagName === "INPUT") return;
  if (e.code === "Space") {
    e.preventDefault();
    fire();
  }
  if (e.code === "KeyR") reload();
});

$("join").addEventListener("submit", (e) => e.preventDefault());
$("play").addEventListener("click", () => enter("match"));
$("practice").addEventListener("click", () => enter("practice"));
$("go").addEventListener("click", () => api({ act: "start" }));
$("again").addEventListener("click", () => api({ act: "start" }));
$("leave").addEventListener("click", leave);
$("end-leave").addEventListener("click", leave);
$("quit").addEventListener("click", leave);
$("stay").addEventListener("click", () => show(null));

try {
  field("name").value = localStorage.getItem("house-tag-name") || "";
} catch (e) {
  /* no saved name */
}
$("name").addEventListener("change", () => {
  try {
    localStorage.setItem("house-tag-name", field("name").value);
  } catch (e) {
    /* not saved */
  }
});
// arriving by invite link puts you in that room; otherwise you create one
S.room = roomFromAddress();
refreshMenu();
addEventListener("hashchange", () => {
  if (S.mode) return; // already in a game; the link applies next time
  S.room = roomFromAddress();
  refreshMenu();
});
$("fresh").addEventListener("click", () => {
  S.room = null;
  history.replaceState(null, "", location.pathname);
  refreshMenu();
});
$("share").addEventListener("click", invite);
// tap the clock for a readout of how the detector is doing (handy when reporting a problem)
$("timer").addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  S.debug = !S.debug;
  $("debug").textContent = "";
});
$("rescan").addEventListener("click", scanYourself);
$("scan-capture").addEventListener("click", () => capture(false));
$("scan-skip").addEventListener("click", () => capture(true));
$("scan-cancel").addEventListener("click", () => S.scan?.done(false));
if (!isSecureContext)
  notice(
    "This page is not on https, so the phone will refuse the camera. Use the https address the server printed.",
  );

// Anything unexpected is shown on screen, small, so a player can read it out or screenshot it.
function crash(text) {
  $("crash").textContent = String(text).slice(0, 200);
}
addEventListener("error", (e) =>
  crash(`${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`),
);
addEventListener("unhandledrejection", (e) => crash(e.reason?.message || e.reason));

window.__tag = { S, aim, fire, reload, enter, gun, show, api }; // handles for automated checks
