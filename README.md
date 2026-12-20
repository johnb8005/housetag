# House Tag AR

Laser tag through your phone camera, for 2 to 8 players. Each player sees the real room with a
blaster on top; a shot counts when your crosshair is on another player. Two body shots or one
headshot tags them out, they sit out for 3 seconds, and the first to 3 tags wins (5 with three
or more players).

| Aiming at another player                                           | Getting hit                                        | Result                                             |
| ------------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------- |
| ![Crosshair locked on a player](docs/screenshots/07-on-target.png) | ![Red flash when hit](docs/screenshots/08-hit.png) | ![Victory screen](docs/screenshots/11-victory.png) |

The screenshots are staged: a drawn room and stand-in figure play the camera so CI can make them.
All fourteen are in `docs/screenshots/`.

## Run it

Needs Bun 1.4.5 or newer (`bun upgrade`).

```
bun install
bun server.ts
```

The server prints an `https://192.168.x.x:3000` address. Open it on your phone (same Wi-Fi as the
computer). The certificate is self-signed, so each phone warns once: Advanced, Proceed.
You land on a page that explains the game (with a blaster you can try); **Create a room** takes
you into it. The game itself lives at `/play`, which is where invite links point.

1. Type a name and tap **Create room**.
2. **Scan yourself.** Point the camera down at your own top so it fills the box and tap
   **Capture**, then do the same for your trousers (or skip). That scan is how every other phone
   will know it's you. You do it once; the server remembers it for later rooms.
3. Tap **Invite players**. Your phone's share sheet opens with the room link; send it however
   you like. (Where there is no share sheet the link is copied instead, and it is always shown
   under the buttons.)
4. The others open the link, pick a name, tap **Join room** and scan themselves the same way. They appear in
   everyone's lobby straight away, each with the colour their scan found.
5. Anyone taps **Start match** once two or more are in. Latecomers drop into the running match.

Changed your top? **Scan yourself again** in the lobby.

**Practice** runs alone: anyone the camera sees is a target.

- A room is the five-character code after `#` in the link. **New room** on the first screen
  makes a fresh one; rooms disappear when the last player leaves.
- `PORT=4000 bun server.ts` changes the port.
- `HTTP=1 bun server.ts` serves plain http, for use behind an https tunnel
  (phones refuse the camera on plain http, except on localhost).
- The first run needs `openssl` to make the certificate. Delete `.cert/` to make a new one
  if your computer's address changes.

## Docker

Every green build of `main` is tagged with the next patch version and published:

```
docker run -p 3000:3000 ghcr.io/johnb8005/housetag:latest
```

Then open `https://<this computer's address>:3000` on the phones. The address the container
prints is its own internal one, so use the host's. Add `-v housetag-cert:/app/.cert` to keep the
same certificate across restarts, or `-e HTTP=1` when an https proxy sits in front.
`docker build -t housetag .` builds it locally.

## Controls

Left button (or a tap anywhere on the view) fires, hold it to keep firing. Right button reloads;
the ticks beside it are your 8 shots, and the button pulses when you're empty. The crosshair turns
red when the shot would land, and the name over the target's head says who it will land on.
Lines at the top say who tagged whom. The button top left leaves the match.

Tagged out means 3 seconds on the bench, then 1.5 seconds shielded so you can't be tagged again
on the spot.

Tap the clock for a small readout of how the detector is doing (looks per second, zoom, model,
camera size). Worth a screenshot if something feels off.

## How it works

- `server.ts`: Bun server. Serves the files and makes the https certificate.
- `game.ts`: match rules and the central store of player scans. Keeps health and score for every player. Phones poll `/api` about
  7 times a second, so there is nothing to keep connected and a new player shows up within a blink.
- `public/detect.js`: opens the back camera and runs MediaPipe Pose on the phone to find the
  person in view, then turns the skeleton into a head circle, torso and limbs to test shots against.
- `public/zoom.js`: decides how far the detector zooms into the middle of the picture. The model
  only finds people who fill a good part of what it is shown, so far-away players need a closer
  look, and the middle is where you are aiming anyway. See "How well it sees" below.
- `public/identify.js`: who is that? Your self-scan becomes an appearance embedding: 45 numbers
  describing the colours of your top and trousers. The server stores it against your
  player id and hands it to every phone in your room. In a match, the person in the crosshair
  gets the same treatment and is matched against the players still standing. Someone who
  matches nobody (a bystander) can't be hit.
- `public/gun.js`: the Three.js layer over the camera (blaster, muzzle flash, beams).
- `public/main.js`: match flow, HUD, trigger. `public/style.css`: the look.
- `public/index.html`, `landing.js`, `landing.css`, `scene.js`: the landing page and its playable
  demo (a drawn room, no camera). `public/play.html` is the game.

Everything comes from `node_modules`; the phones load nothing from the internet.

## How well it sees

Measured with the real model on frames from a phone video of someone playing at home (upper body
behind a kitchen counter, whole body on a staircase), resized so the player fills between a half
and a tenth of the picture:

| Player fills…                  | Whole picture only (before)       | Zooming on the middle (now)         |
| ------------------------------ | --------------------------------- | ----------------------------------- |
| half to a third of the picture | found in 14 of 18 looks           | found in 44 of 48                   |
| a fifth to a tenth             | found in 8 of 27, shot lands in 4 | found in 49 of 61, shot lands in 48 |

A fifth of the picture is roughly a standing adult 7 metres away with the phone held upright, or
someone 3 to 4 metres away with only their top half showing above a sofa.
With two people in view, a small one under the crosshair now wins over a big one at the edge.
That is one person in one house, measured on a computer: treat it as a direction, not a promise.

If you want to compare on your own phone, add `?zoom=off` to the game's address (for example
`/play?zoom=off`) to pin the detector to the whole picture.

## Development

Bun does all of it; there is no tsc, Prettier or ESLint here.

```
bun fmt              # format everything (settings in bunfig.toml)
bun check            # type-check server.ts, game.ts, tests, scripts (strict)
bun check -p public  # type-check the browser JavaScript
bun test             # match rules, hit detection, player recognition
bun run ci           # all of the above, as CI runs them
bun run screenshots  # replay a staged three-phone match; also refreshes public/shots for the landing page
```

`bun run screenshots` needs a Chromium: `bunx playwright install chromium` once, or set
`CHROME_PATH` to a Chrome you already have.

GitHub Actions (`.github/workflows/ci.yml`) runs format, types and tests on every push and pull
request. When that is green on `main`, it tags the commit `x.y.z+1` (starting from the version in
`package.json`) and pushes the image to `ghcr.io/johnb8005/housetag` for amd64 and arm64.
The screenshot run is a separate workflow you start by hand from the Actions tab.

## Tuning

- Damage, win scores, respawn time, player limit: `RULES` at the top of `game.ts`.
  The timings and scores also read environment variables, e.g. `RESPAWN_MS=5000 WIN_SCORE=5 bun server.ts`
  or `docker run -e RESPAWN_MS=5000 ...`.
- Magazine, fire rate, reload time: `RULES` at the top of `public/main.js`.
- Hit box generosity: limb widths in `LIMBS` (`detect.js`) and the `pad` value in `aim()`.
- Zoom steps and when to change them: the constants at the top of `public/zoom.js`.
- How sure a match must be: `MIN_SCORE` in `public/identify.js` (lower = more forgiving, more mix-ups).

## Limits worth knowing

- Recognition goes by clothes, not faces (phones cover faces here). Two players dressed alike
  will take each other's hits, and a scan made in very different light can miss. With exactly two
  players it is skipped: the person in view is taken to be the other player.
- The embedding is hand-built from colour histograms, not a trained neural network. It is small,
  fast and needs no download, but it is less discerning than a learned one would be.
- Scans live in the server's memory. Restart the server and everyone scans again.
- The detector follows one person at a time: whoever is nearest your crosshair. Name tags don't
  appear over everyone in view at once.
- It needs to see a head and shoulders. Someone fully behind cover, in the dark, or far across
  a big room can't be hit, which is rather the point of hiding.
- The server trusts the phones. Fine for a living room, not for strangers.
