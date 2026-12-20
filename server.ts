// House Tag AR: Bun server. Serves the game and keeps score between two phones.
//   bun install && bun server.ts
// Phones only open the camera on https pages, so this makes a self-signed certificate on first run
// (needs openssl). Set HTTP=1 to serve plain http instead, e.g. behind a tunnel that adds https.
import { existsSync, mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join, normalize } from "node:path";
import { handle } from "./game.ts";

const PORT = Number(process.env.PORT || 3000);
const ROOT = import.meta.dir;
const PUBLIC = join(ROOT, "public");
const VENDOR: Record<string, string> = {
  "/vendor/three.module.min.js": join(ROOT, "node_modules/three/build/three.module.min.js"),
};
const POSE_DIR = join(ROOT, "node_modules/@mediapipe/pose");
const FONT_DIRS = [
  join(ROOT, "node_modules/@fontsource/barlow-condensed/files"),
  join(ROOT, "node_modules/@fontsource/barlow/files"),
];

// ---------------------------------------------------------------- files
async function file(root: string, rel: string) {
  const path = normalize(join(root, rel));
  if (!path.startsWith(root)) return new Response("forbidden", { status: 403 });
  const f = Bun.file(path);
  if (!(await f.exists())) return new Response("not found", { status: 404 });
  return new Response(f, {
    headers: { "Cache-Control": root === PUBLIC ? "no-cache" : "public, max-age=86400" },
  });
}
async function fetch(req: Request) {
  const { pathname } = new URL(req.url);
  if (pathname === "/api" && req.method === "POST") {
    try {
      return Response.json(handle(await req.json()));
    } catch {
      return Response.json({ error: "bad request" }, { status: 400 });
    }
  }
  if (VENDOR[pathname])
    return new Response(Bun.file(VENDOR[pathname]), {
      headers: { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=86400" },
    });
  if (pathname.startsWith("/mp/")) return file(POSE_DIR, pathname.slice(4));
  if (pathname.startsWith("/fonts/")) {
    for (const dir of FONT_DIRS) {
      const res = await file(dir, pathname.slice(7));
      if (res.status !== 404) return res;
    }
    return new Response("not found", { status: 404 });
  }
  // "/" is the landing page, "/play" the game (invite links point there)
  if (pathname === "/play") return file(PUBLIC, "play.html");
  return file(PUBLIC, pathname === "/" ? "index.html" : pathname.slice(1));
}

// ---------------------------------------------------------------- https
const lanIps = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i!.address);
function certificate() {
  if (process.env.HTTP === "1") return undefined;
  const dir = join(ROOT, ".cert"),
    key = join(dir, "key.pem"),
    cert = join(dir, "cert.pem");
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(dir, { recursive: true });
    const san = ["DNS:localhost", "IP:127.0.0.1", ...lanIps.map((ip) => "IP:" + ip)].join(",");
    try {
      const r = Bun.spawnSync([
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "365",
        "-keyout",
        key,
        "-out",
        cert,
        "-subj",
        "/CN=house-tag",
        "-addext",
        "subjectAltName=" + san,
      ]);
      if (r.exitCode !== 0) throw new Error(r.stderr.toString());
    } catch (e) {
      console.warn(
        "Could not create a certificate with openssl; serving plain http.\n" +
          "Phones need https for the camera, so put this behind an https tunnel.\n",
        String(e).slice(0, 200),
      );
      return undefined;
    }
  }
  return { key: Bun.file(key), cert: Bun.file(cert) };
}
const tls = certificate();
Bun.serve({ port: PORT, hostname: "0.0.0.0", tls, fetch });
const scheme = tls ? "https" : "http";
console.log(`\nHouse Tag AR is running.\n  This computer:  ${scheme}://localhost:${PORT}`);
for (const ip of lanIps) console.log(`  On your phones: ${scheme}://${ip}:${PORT}`);
if (tls)
  console.log(
    "\nThe certificate is self-signed, so each phone shows a warning once: choose Advanced, then Proceed.",
  );
