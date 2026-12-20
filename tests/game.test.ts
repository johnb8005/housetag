import { beforeEach, expect, test } from "bun:test";
import { EMBEDDING_LENGTH, handle, profiles, rooms, RULES } from "../game.ts";

const T0 = 1_000_000;
const EMB = Array.from({ length: EMBEDDING_LENGTH }, (_, i) => (i % 15 === 3 ? 1 : 0));
const enroll = (id: string, emb: unknown = EMB, tint: unknown = [200, 40, 40]) =>
  handle({ id, act: "enroll", emb, tint }) as any;
// most tests are about the match, so players arrive already scanned
const post = (id: string, at = T0, extra: object = {}) => {
  if (!profiles.has(id)) enroll(id);
  return handle({ id, room: "test", name: id, ...extra }, at) as any;
};
const player = (state: any, id: string) => state.players.find((p: any) => p.id === id);
function startedMatch(...ids: string[]) {
  for (const id of ids) post(id);
  post(ids[0]!, T0, { act: "start" });
  const t = T0 + RULES.countdownMs + 1; // first moment of play
  for (const id of ids) post(id, t); // every phone keeps polling
  return t;
}
beforeEach(() => {
  rooms.clear();
  profiles.clear();
});

test("nobody joins a room until they have scanned themselves", () => {
  expect(handle({ id: "ana", room: "test", name: "ana" }, T0)).toEqual({ needScan: true });
  expect(handle({ id: "ana", act: "profile" })).toEqual({ enrolled: false });
  expect(enroll("ana")).toEqual({ enrolled: true });
  expect(handle({ id: "ana", act: "profile" })).toEqual({ enrolled: true });
  expect((handle({ id: "ana", room: "test", name: "ana" }, T0) as any).players).toHaveLength(1);
});

test("a scan is stored centrally against its sender and shown to the whole room", () => {
  enroll("ana", EMB, [10, 120, 250]);
  post("ana");
  const seenByBeto = post("beto");
  expect(player(seenByBeto, "ana")).toMatchObject({ emb: EMB, tint: [10, 120, 250] });
  // it outlives the room, and scanning again replaces it for everyone
  rooms.clear();
  const again = EMB.map((v) => 1 - v);
  enroll("ana", again);
  post("ana");
  expect(player(post("beto"), "ana").emb).toEqual(again);
});

test("a malformed scan is refused", () => {
  expect(enroll("x", [1, 2, 3])).toEqual({ error: "bad embedding" });
  expect(enroll("x", "nope")).toEqual({ error: "bad embedding" });
  expect(enroll("x", new Array(EMBEDDING_LENGTH).fill(0))).toEqual({ error: "bad embedding" });
  expect(enroll("x", new Array(EMBEDDING_LENGTH).fill("a"))).toEqual({ error: "bad embedding" });
  expect(profiles.has("x")).toBe(false);
  // out-of-range numbers are clamped rather than trusted
  enroll("y", new Array(EMBEDDING_LENGTH).fill(7), [999, -5, 12.6]);
  expect(profiles.get("y")).toEqual({
    emb: new Array(EMBEDDING_LENGTH).fill(1),
    tint: [255, 0, 13],
  });
});

test("joining puts you in front of everyone straight away", () => {
  expect(post("ana").players).toHaveLength(1);
  post("beto");
  expect(post("ana").players.map((p: any) => p.name)).toEqual(["ANA", "BETO"]);
  expect(post("cy").players).toHaveLength(3);
});

test("the game holds eight players and turns the ninth away", () => {
  for (let i = 0; i < RULES.maxPlayers; i++) expect(post("p" + i).players).toHaveLength(i + 1);
  expect(post("late")).toEqual({ full: true, room: "TEST" });
});

test("a match needs two players, then counts down into play", () => {
  expect(post("ana", T0, { act: "start" }).phase).toBe("lobby");
  post("beto");
  const s = post("ana", T0, { act: "start" });
  expect(s).toMatchObject({ phase: "countdown", countdown: RULES.countdownMs });
  expect(post("ana", T0 + RULES.countdownMs).phase).toBe("play");
});

test("shots during the countdown do nothing", () => {
  post("ana");
  post("beto");
  post("ana", T0, { act: "start" });
  const s = post("ana", T0 + 100, { act: "hit", part: "head", target: "beto" });
  expect(player(s, "beto").hp).toBe(100);
});

test("two body shots or one headshot tag a player out, and they come back", () => {
  const t = startedMatch("ana", "beto");
  let s = post("ana", t, { act: "hit", part: "body", target: "beto" });
  expect(player(s, "beto").hp).toBe(50);
  s = post("ana", t, { act: "hit", part: "body", target: "beto" });
  expect(player(s, "beto")).toMatchObject({ hp: 0, alive: false, respawnIn: RULES.respawnMs });
  expect(player(s, "ana").score).toBe(1);
  expect(s.events.at(-1)).toMatchObject({ type: "hit", by: "ana", target: "beto", killed: true });

  // while out: can't shoot, can't be shot
  post("beto", t + 10, { act: "hit", part: "head", target: "ana" });
  s = post("ana", t + 20, { act: "hit", part: "head", target: "beto" });
  expect(player(s, "ana")).toMatchObject({ hp: 100, score: 1 });

  s = post("beto", t + RULES.respawnMs);
  expect(player(s, "beto")).toMatchObject({ hp: 100, alive: true });
  s = post("beto", t + RULES.respawnMs, { act: "hit", part: "head", target: "ana" });
  expect(player(s, "ana")).toMatchObject({ hp: 0, alive: false });
});

test("just back from being tagged out, a player is shielded for a moment", () => {
  const t = startedMatch("ana", "beto");
  post("ana", t, { act: "hit", part: "head", target: "beto" });
  const back = t + RULES.respawnMs;
  let s = post("beto", back);
  expect(player(s, "beto")).toMatchObject({ alive: true, shield: RULES.shieldMs });
  s = post("ana", back + RULES.shieldMs - 1, { act: "hit", part: "head", target: "beto" });
  expect(player(s, "beto")).toMatchObject({ hp: 100, alive: true });
  expect(player(s, "ana").score).toBe(1);
  // the shield does not stop him shooting, and it runs out
  s = post("beto", back + 100, { act: "hit", part: "body", target: "ana" });
  expect(player(s, "ana").hp).toBe(50);
  s = post("ana", back + RULES.shieldMs, { act: "hit", part: "head", target: "beto" });
  expect(player(s, "beto")).toMatchObject({ alive: false, shield: 0 });
});

test("a hit lands only on the named target, never on yourself or a stranger", () => {
  const t = startedMatch("ana", "beto", "cy");
  let s = post("ana", t, { act: "hit", part: "head", target: "cy" });
  expect(player(s, "cy").alive).toBe(false);
  expect(player(s, "beto").hp).toBe(100);
  s = post("ana", t, { act: "hit", part: "head", target: "ana" });
  s = post("ana", t, { act: "hit", part: "head", target: "nobody" });
  s = post("ana", t, { act: "hit", part: "head" });
  expect(player(s, "ana")).toMatchObject({ hp: 100, score: 1 });
});

test("two players race to 3, a crowd races to 5, and anyone can start a rematch", () => {
  let t = startedMatch("ana", "beto");
  expect(post("ana", t).winScore).toBe(RULES.winScoreDuel);
  let s: any;
  for (let i = 0; i < RULES.winScoreDuel; i++) {
    s = post("ana", t, { act: "hit", part: "head", target: "beto" });
    t += RULES.respawnMs + RULES.shieldMs + 1; // back in, and no longer shielded
    post("ana", t);
    post("beto", t);
  }
  expect(s).toMatchObject({ phase: "over", winner: "ana" });

  post("cy", t);
  s = post("beto", t, { act: "start" });
  expect(s).toMatchObject({ phase: "countdown", winScore: RULES.winScoreCrowd });
  expect(s.players.every((p: any) => p.score === 0 && p.hp === 100)).toBe(true);
});

test("someone who joins mid-match is in it at once", () => {
  const t = startedMatch("ana", "beto");
  expect(post("cy", t)).toMatchObject({ phase: "play" });
  const s = post("cy", t, { act: "hit", part: "body", target: "ana" });
  expect(player(s, "ana").hp).toBe(50);
});

test("events are only sent once per client cursor", () => {
  const t = startedMatch("ana", "beto");
  const s = post("ana", t, { act: "shot" });
  expect(s.events).toHaveLength(1);
  expect(post("beto", t, { since: s.n }).events).toHaveLength(0);
});

test("players who stop polling are dropped; the match goes on while two remain", () => {
  let t = startedMatch("ana", "beto", "cy");
  t += RULES.staleMs / 2;
  post("ana", t);
  post("beto", t);
  t += RULES.staleMs / 2 + 1; // cy has now been silent too long
  let s = post("ana", t);
  post("beto", t);
  expect(s).toMatchObject({ phase: "play" });
  expect(s.players).toHaveLength(2);
  s = post("ana", t + RULES.staleMs + 1); // and now beto
  expect(s).toMatchObject({ phase: "lobby" });
  expect(s.players).toHaveLength(1);
});

test("leaving takes you out of everyone's list", () => {
  post("ana");
  post("beto");
  expect(post("beto", T0, { act: "leave" })).toEqual({ left: true });
  expect(post("ana").players).toHaveLength(1);
});

test("names are cleaned up", () => {
  const s = post("x", T0, { name: "<b>zé  da silva longname</b>" });
  expect(s.players[0]).toMatchObject({ name: "BZÉ  DA SILV" });
  expect(post("y", T0, { name: "   " }).players[1].name).toBe("PLAYER");
});

test("rooms are separate games", () => {
  for (const id of ["ana", "beto", "cy"]) enroll(id);
  handle({ id: "ana", room: "abcde", name: "ana" }, T0);
  const other = handle({ id: "beto", room: "fghjk", name: "beto" }, T0) as any;
  expect(other).toMatchObject({ room: "FGHJK" });
  expect(other.players).toHaveLength(1);
  expect((handle({ id: "cy", room: "ABCDE", name: "cy" }, T0) as any).players).toHaveLength(2);
});
