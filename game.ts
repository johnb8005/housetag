// House Tag AR: the match rules. Everyone who opens the page lands in one lobby (or the one named
// in the address after #). Phones post here to join, shoot and poll.
// Nothing runs on a timer: countdowns and respawns are settled whenever a request arrives.

// Each rule can be overridden with an environment variable, e.g. RESPAWN_MS=5000 bun server.ts
const rule = (name: string, fallback: number) => Number(process.env[name]) || fallback;
export const RULES = {
  maxPlayers: rule("MAX_PLAYERS", 8),
  winScoreDuel: rule("WIN_SCORE", 3), // two players
  winScoreCrowd: rule("WIN_SCORE_CROWD", 5), // three or more
  head: 100,
  body: 50,
  respawnMs: rule("RESPAWN_MS", 3000),
  countdownMs: rule("COUNTDOWN_MS", 3500),
  staleMs: rule("STALE_MS", 6000),
};
// Players say what colour top they are wearing; with three or more players that is how a phone
// guesses which of them it just hit. Keep in step with SWATCHES in public/identify.js.
export const COLORS = ["black", "white", "grey", "red", "yellow", "green", "blue", "pink"];

export type Player = {
  id: string;
  name: string;
  color: string;
  hp: number;
  score: number;
  alive: boolean;
  respawnAt: number;
  lastSeen: number;
};
export type GameEvent = {
  n: number;
  type: "hit" | "shot";
  by: string;
  target?: string;
  dmg?: number;
  part?: string;
  killed?: boolean;
};
export type Room = {
  phase: "lobby" | "countdown" | "play" | "over";
  players: Map<string, Player>;
  events: GameEvent[];
  n: number;
  startAt: number;
  winScore: number;
  winner: string | null;
};
export const rooms = new Map<string, Room>();

function tick(room: Room, now: number) {
  for (const p of [...room.players.values()])
    if (now - p.lastSeen > RULES.staleMs) room.players.delete(p.id);
  if (room.players.size < 2 && room.phase !== "lobby") room.phase = "lobby";
  if (room.phase === "countdown" && now >= room.startAt) room.phase = "play";
  if (room.phase === "play")
    for (const p of room.players.values())
      if (!p.alive && now >= p.respawnAt) {
        p.alive = true;
        p.hp = 100;
      }
}
function push(room: Room, e: Omit<GameEvent, "n">) {
  room.events.push({ ...e, n: ++room.n });
  if (room.events.length > 80) room.events.shift();
}

export function handle(body: any, now = Date.now()) {
  const id = String(body.id || "").slice(0, 40);
  const code =
    String(body.room || "HOME")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8) || "HOME";
  if (!id) return { error: "missing id" };
  let room = rooms.get(code);
  if (!room) {
    room = {
      phase: "lobby",
      players: new Map(),
      events: [],
      n: 0,
      startAt: 0,
      winScore: RULES.winScoreDuel,
      winner: null,
    };
    rooms.set(code, room);
  }
  tick(room, now);

  if (body.act === "leave") {
    room.players.delete(id);
    tick(room, now);
    if (!room.players.size) rooms.delete(code);
    return { left: true };
  }
  let me = room.players.get(id);
  if (!me) {
    if (room.players.size >= RULES.maxPlayers) return { full: true, room: code };
    // someone who walks in mid-match simply joins it
    me = {
      id,
      name: "PLAYER",
      color: "grey",
      hp: 100,
      score: 0,
      alive: true,
      respawnAt: 0,
      lastSeen: now,
    };
    room.players.set(id, me);
  }
  me.lastSeen = now;
  if (typeof body.name === "string")
    me.name =
      body.name
        .replace(/[^\p{L}\p{N} _-]/gu, "")
        .trim()
        .slice(0, 12)
        .toUpperCase() || "PLAYER";
  if (COLORS.includes(body.color)) me.color = body.color;

  if (
    body.act === "start" &&
    room.players.size >= 2 &&
    (room.phase === "lobby" || room.phase === "over")
  ) {
    for (const p of room.players.values()) Object.assign(p, { hp: 100, score: 0, alive: true });
    room.phase = "countdown";
    room.startAt = now + RULES.countdownMs;
    room.winScore = room.players.size > 2 ? RULES.winScoreCrowd : RULES.winScoreDuel;
    room.winner = null;
  }
  if (room.phase === "play" && me.alive) {
    if (body.act === "shot") push(room, { type: "shot", by: id });
    const target = body.act === "hit" ? room.players.get(String(body.target)) : undefined;
    if (target && target !== me && target.alive) {
      const part = body.part === "head" ? "head" : "body";
      const dmg = RULES[part];
      target.hp = Math.max(0, target.hp - dmg);
      const killed = target.hp === 0;
      if (killed) {
        target.alive = false;
        target.respawnAt = now + RULES.respawnMs;
        me.score++;
        if (me.score >= room.winScore) {
          room.phase = "over";
          room.winner = id;
        }
      }
      push(room, { type: "hit", by: id, target: target.id, dmg, part, killed });
    }
  }
  const since = Number(body.since) || 0;
  return {
    room: code,
    you: id,
    phase: room.phase,
    winner: room.winner,
    winScore: room.winScore,
    n: room.n,
    countdown: room.phase === "countdown" ? Math.max(0, room.startAt - now) : 0,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      hp: p.hp,
      score: p.score,
      alive: p.alive,
      respawnIn: p.alive ? 0 : Math.max(0, p.respawnAt - now),
    })),
    events: room.events.filter((e) => e.n > since),
  };
}
