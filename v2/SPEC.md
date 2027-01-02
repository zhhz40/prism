# Prism Tag v2 — build contract

Prism Tag is a first-person laser-tag game for phones (landscape, touch) and desktop. v1 was a 2D canvas overlay
(`vendor/v1-reference.html`, working, reviewed: use it as the reference for networking, host rules, GPS/compass/camera
code). v2 is a ground-up upgrade: real 3D, proper gunplay, drones that fight back, four modes, pro HUD and sound.
The owner's verdict on v1 was "make it way better" and earlier "realistic things, a pro max version". Aim for the
feel of a polished mobile shooter, not a tech demo. It is an ORIGINAL game: do not copy any existing game's name,
characters, art, UI layout, sounds or maps.

Two worlds, one engine:
- `sim` — the Foundry Yard, a virtual 64 x 44 m training yard at dusk. Step on the spot to walk (phone) / WASD. Works everywhere
  (also inside sandboxed webviews with no camera/GPS). Solo practice and online matches with friends anywhere.
- `ar` — the real world. The phone camera is the view, the phone is the blaster, you move with your legs. Real
  players are located by GPS + compass (as v1); drones and all effects are drawn in 3D over the camera.

## 1. Project layout, ownership, tools

```
SPEC.md                    this file
build.cjs                  node build.cjs -> dist/index.html (single self-contained page; three.js r128 global from cdnjs)
tools/shot.cjs             screenshot harness for module demos (see 1.2)
tools/smoke.cjs            boots the real page headless; --play starts a practice match
tools/browser.cjs          launch()/newPage() Playwright helpers (CDN scripts served from vendor/, fonts blocked)
vendor/three.min.js        three.js r128 (same file the page loads from cdnjs); vendor/peerjs.min.js (PeerJS 1.5.4)
vendor/v1-reference.html   v1 game (read-only reference)
src/index.html             page shell: #cam (video), #stage > #gl (canvas) + #hud + #screens + #toasts
src/main.js, src/flow.js   boot, frame loop, match flow glue            (orchestrator — do not edit)
src/core/*.js              const, util, bus, view, store, state, arena  (orchestrator — do not edit)
src/style/base.css         tokens + page frame                         (orchestrator — do not edit)
src/net/net.js             transport + session                         (platform agent)
src/client/sensors.js      camera, GPS, compass, person detector       (platform agent)
src/client/whereis.js      where a real friend is when he acts: 13.24
src/client/named.js        what may stand on the mark of somebody the camera sees: name, side or nothing; src/render/seen.js: the marks round everybody it sees: 13.10
src/client/outfit.js       who is who by what they wear: numbers only, in memory only (11.2.1, "The clothes")
src/client/dress.js        ... and what the phones say about it, at every look; who is this: nameOf, one answer for marks, plate and shot (11.2.1)
src/client/ties.js, src/client/pair.js, src/core/told.js   two phones that see each other: whose is tied to mine; the filter for one pair; the word that goes over the line: 13.25
src/host/host.js           authoritative match rules                   (host agent)
src/host/bots.js           drone AI                                    (bots agent)
src/client/client.js       local player sim, snapshots, hit claims     (client agent)
src/client/input.js        touch / mouse / keyboard / gamepad          (input agent)
src/render/engine.js, src/render/arena3d.js   renderer, camera, sky, yard   (engine agent)
src/render/actors.js       drones, remote players, nameplates          (actors agent)
src/render/viewmodel.js    first-person blasters                       (viewmodel agent)
src/render/fx.js           tracers, impacts, explosions, particles     (fx agent)
src/render/props.js        turrets, drops, zone, thrown gadgets        (props agent)
src/room/*.js              real cover: the depth network, its worker, the metres, the questions the game asks (16 to 19)
src/render/cover.js, src/ui/realcover.js   real cover: the cut on the screen; the question, the line and the ring
assets/room/               the network, its runtime, their licences (16.4)
src/hud/hud.js, src/style/hud.css            in-match HUD + touch controls (hud agent)
src/hud/ink.js             a side's colour as ink: lifted until it can be read over a dark edge (13.18)
src/hud/arcs.js            who hits me: where the red arc stands on the glass and which edge glows (13.18); sums only
src/ui/screens.js, src/style/screens.css     menus, lobby, end, settings   (screens agent)
src/ui/roll.js             the roll call: "Point at Ben" (15.3)
src/client/app.js, src/client/move.js, src/ui/move.js, src/style/app.css, app/   the game on the Home Screen, and the player's progress on its way there (14.13)
src/audio/audio.js         sound engine                                (audio agent)
test/unit/*.test.mjs       node --test (pure logic);  test/e2e/*.cjs  Playwright;  demo/*.demo.js  module demos
```

### 1.1 Rules for every agent
- Edit ONLY the files you own (plus your own tests/demos). Others are building their modules at the same time.
  If you need a change in someone else's file or in `core/`, do not make it: work around it locally and list it under
  `contractNotes` in your final report. Never change an export signature in this spec.
- Import only from `src/core/*` (and npm `qrcode-generator` for screens). Reach other modules through `ctx.mods.X`
  at call time (never at import time) or through bus events. `THREE` is a global (r128 — no CapsuleGeometry, no
  BufferGeometryUtils, no post-processing; use `outputEncoding = THREE.sRGBEncoding`).
- No network requests to other hosts (the page runs under a strict CSP in one of its homes): no fetch/XHR/WebSocket
  except PeerJS in net.js and MediaPipe in sensors.js, both loaded lazily exactly like v1. Images/textures must be
  generated in code (canvas) — no external image or audio URLs. localStorage only through `core/store.js`.
  No `alert/confirm/prompt`. Fullscreen, pointer lock, clipboard and audio start only inside user-gesture handlers,
  always in try/catch, and the game must work when they are refused.
- Everything user-supplied or received over the network (names, codes) goes into the DOM with `textContent`.
- Phones first: 60 fps on a mid-range phone. Budgets: whole scene <= 140 draw calls, <= 250k triangles, no per-frame
  allocations in hot paths (reuse vectors), pool everything that spawns. Respect `R.quality` (0 low, 1 mid, 2 high).
- Write plain modern JS (ES modules), no TypeScript, no frameworks. Keep functions short, name things clearly,
  comment only what is not obvious. No `console.log` spam in the frame loop.
- Check your work by running it: unit tests for logic (`node --test test/unit/yourfile.test.mjs`), and for anything
  visible a demo you look at (1.2). Do not run `node build.cjs` to judge your own module while others are mid-edit:
  it bundles everyone's files. Your demo bundles only what you import.
- Final report (your last message): what you built, how you verified it (commands + results), known gaps,
  `contractNotes` (anything another module must know or change), and the list of files you touched.

### 1.2 Seeing your work
`node tools/shot.cjs demo/<name>.demo.js --steps a,b,c --w 844 --h 390` bundles your demo entry into the real page
shell, opens it in headless Chromium (software WebGL, 844x390 = phone landscape), and writes `shots/<name>-<step>.png`.
Then LOOK at the PNGs with the Read tool and iterate until it looks great. A demo entry imports your module and
whatever core it needs, fakes the rest (a fake `ctx`, fake `G.players`, fake bus events), sets `window.__ready = true`
and may define `window.__step(name)` and `window.__info()`. Visual agents must iterate at least three times and also
check 667x375 (small phone) and 1280x720 (desktop). Headless frame rate is not representative; report
`renderer.info.render.calls` and triangles instead.

How real it looks is judged with the photo set: `node tools/realset.cjs <tag> [--dir <tree with dist>] [--half 1|2 |
--only name,name] [--tier high|phone|low] [--hud 1] [--jobs 1|2]` takes 31 photos of the built game (soldiers at 1.6 to
20 m in a bright room, behind a real sofa, outside, in a warm dim room, in a street at night; the weapon at the hip, in
the sights and firing; the frame of a hit on body and leg, near by and far away; the frame before and after a heavy shot;
marks of rounds in a real wall; a boss; the training yard) into `shots/set/<tag>-<tier>-<name>.png`. The page's clock,
chance, poses, clothes and camera picture are held, so two runs give the same dots and every difference between two tags
comes from the code. The tiers are quality 2 at full sharpness, quality 1 as an ordinary phone plays, and quality 0 at
half the sharpness. The real yard has a made-up day and place that put the sun where its picture has it; the report says
where the picture has the sun and where the game draws it. `PT_COST=120` adds what one frame of each photo costs.
`--list 1` prints the names. The all-round photographs behind it are fetched into `.tmp/panos` (or `PT_PANOS`) and are
for looking only.

Play with friends is judged with photographed people in the same places: `node tools/irlset.cjs <tag> [--only day8,room3,...]
[--moments all|hit,missed,struck,beside,...] [--tier phone|high|low]` writes `shots/irl/<tag>-<tier>-<scene>-<moment>.png` and, in
`<tag>-<tier>-numbers.json`, what the game knew at that moment beside what is true (`tools/irlfolk.cjs`: where his shot is drawn and
where his phone is, where the arc of a hit points and where he stands, how much of an edge glows). `tools/irlfilms.cjs` makes the
films, `tools/irlway.cjs` walks the way in (15.9) with two to six phones and, with `--only photo`, with a photographed friend.
`PT_PANOS`, `PT_PEOPLE` and `PT_FINDER` say where the places, the cut-out people and the finder lie; none of them is in this folder.

## 2. Conventions
- Arena frame: metres; x east, y up, z south (north = -z). `yaw` = compass heading in DEGREES, clockwise from north
  (0 = looking at -z, 90 = +x). `pitch` in degrees, up positive, clamp to [-80, 80]. Use `U.dirFrom(yaw, pitch)`.
  three.js camera: `rotation.order = 'YXZ'; rotation.y = -yaw * DEG; rotation.x = pitch * DEG`.
- Player body: feet at y = 0, eye at `EYE` 1.62. Hit volumes (pure maths, shared by client and host): body cylinder
  radius `BODY_R` up to `BODY_H`, head sphere `HEAD_R` at `HEAD_Y`. Models must match these sizes.
- Time: seconds from `performance.now() / 1000` (`G.now`). Network events carry durations relative to arrival
  (no clock sync). Host and guests may differ by latency; that is fine.
- Teams: 0 none, 1 Ember (west, orange), 2 Frost (east, blue). Friend/foe via `isFoe(a, b)` in `core/state.js`.
  Colours: your own team's colour for friends; foes in the enemy team colour, or `HOSTILE` red in FFA / horde.
- Ids: host player id is `'host'`, guests have random ids, bots `'b1', 'b2', ...`, turrets `'t1'...`, drops `'d1'...`.
- Rules tables live in `core/const.js` (`RULES, WEAPONS, GADGETS, MODES, BOT_LEVELS, DROPS, STREAKS, LINES, XP, SKINS`).
  Geometry in `core/arena.js` (`ARENA, blocked, collide, ray, los, canSee, clearWalk, findPath, randomOpen, pickSpawn,
  findCover, AR_RADIUS`). Read both files before you start; they are short.

## 3. Runtime
`main.js` builds `ctx = { G, bus, View, Store, C, Arena, U, Flow, dom, mods, query, R }` and calls, in order:
`Flow.init, Engine.init (returns R), Arena3D.init(ctx,R), Actors.init(ctx,R), Viewmodel.init(ctx,R), Fx.init(ctx,R),
Props.init(ctx,R), Sound.init, Sensors.init, Net.init, Host.init, Client.init, Hud.init, Screens.init, Input.init`.
Every frame: `Sensors.update, Input.update, Net.update(now), Client.update, Host.update(now) (if hosting),
Arena3D/Actors/Viewmodel/Fx/Props.update, Engine.render, Hud.update, Screens.update, Sound.update` — each `(dt, now)`.
A module that throws is reported in `window.__pt.errors` and the rest keep running; tests require that list to be empty.
`dom = { stage, gl, hud, screens, cam, toasts }`. `mods` holds every module object by export name.
Test hook: `window.__pt = { G, bus, ctx, mods, C, Arena, View, errors, frames, ready }`. URL flags: `?test=1`
(`G.test`, no behaviour change except: skip intro animations, deterministic seeds where cheap), `?local=1`
(net.js uses BroadcastChannel instead of PeerJS, as v1).

Phases (`G.phase`, changed only via `setPhase` in core/state.js, which emits `phase {from,to}`):
`home -> lobby -> countdown -> play -> end -> lobby|home`. Practice skips the lobby. `flow.js` reacts to phase:
sets `#stage[data-phase]`, `body.ar`, `View.setLock` (landscape lock), `Input.setMode('play'|'menu')`,
`Engine.setWorld`, wake lock.

Landscape lock: during countdown/play the stage is always landscape. If the real viewport is portrait, `View`
rotates `#stage` by 90 degrees. So: sizes come from `View.w / View.h`, pointer positions/deltas from
`View.point(clientX, clientY)` / `View.delta(dx, dy)`, device-sensor screen angle from `View.screenAngle()`.
Menus (home/lobby/end) are not locked: they must work in portrait and landscape.

## 4. State `G` (core/state.js)
4.1 Top level: `phase, world ('sim'|'ar'), role (null|'solo'|'host'|'guest'), meId, now, dt, set, clock {left, countdown, walk},
players (Map), self, ents {turrets, drops, zone, wave}, teamScore {1,2}, lobby {players, canStart, why}, result,
input, pose, net {code, status, ping}, origin {lat,lon}|null, cfg, profile, paused, test`.
`set = { mode: 'ffa'|'team'|'zone'|'horde', mins, world, botCount, botLevel (1-3), hit: 'both'|'cam'|'gps' }`.

4.2 Player view `G.players.get(id)` — written by Client from snapshots:
`id, name, team, bot (0 = human, 1-3 = drone skill), skin, w (weapon id), x, z, yaw, pitch, ads (bool), hp, alive,
guard (spawn protection), shield (absorb points left, 0 = none), over (overcharge active), energy, k (tags), d (downs),
a (assists), score, streak, lives, away (connection lost), acc (GPS accuracy m, AR)` plus client-derived, for drawing:
`rx, rz, ryaw, rpitch` (interpolated ~120 ms behind; for me they equal `G.self`), `speed` (m/s), `isMe`, `foe`
(relative to me), `lastShot`, `lastHurt`, `diedAt`, `spawnedAt` (seconds, `G.now` clock; -9 when never).

4.3 `G.self` (local player, written by Client; see `resetSelf`): `x, z, yaw, pitch, vx, vz, speed, hp, alive, respawnAt,
guard, shield, overcharge, slots [w1,w2], weapon, ammo {w: n}, reloadUntil, reloadDur, nextFire, lastShot, ads (0..1
blend), adsOn, spread (current degrees), kickPitch, kickYaw (recoil offsets in degrees, already included in yaw/pitch),
energy, blindUntil, lastDamageAt, lastDamageYaw (compass bearing to the attacker), killedBy (name), lives,
aim {ok, x, z, dist} (ground/box point under the crosshair), target {id, dist, zone}|null (foe under the crosshair),
stats {shots, hits, heads}`.

4.4 `G.ents`: `turrets: [{id, owner, team, x, z, yaw, hp}]`, `drops: [{id, kind, x, z, state: 'falling'|'ground'}]`,
`zone: null | {x, z, r, owner (0|1|2), cap (team capturing or 0), prog (0..1), contested}`,
`wave: null | {n, left, next (seconds to next wave, 0 while fighting)}`.

4.5 `G.input` (written by Input once per frame): `mx` (strafe, right +), `mz` (forward +) in [-1,1]; `lookX, lookY`
(degrees of yaw-right / pitch-up requested THIS frame, sensitivity and invert already applied); `fire` (held), `ads`
(the scope is up: held, see 13.18), one-frame pulses `reload, swap, pause`, `gadget` (id or null, one frame), `board` (held, scoreboard),
`touch` (last input was touch), `locked` (pointer lock active), `aimX` (degrees the PHONE ITSELF turned this frame
on the training range: applied 1:1 by the Client, never scaled by a sensitivity, the scope or the aim assist).

4.6 `G.pose` (written by Sensors): `ok, yaw, pitch, roll (degrees, camera pose), turn (the same yaw with no compass
correction in it: arbitrary zero, never nudged; what the training range aims by), gaps (how often the motion sensors were away and came back: then `turn` is another one: 13.25), heading (raw compass or null),
fix {lat, lon, acc, t}|null, acc, camera (stream live), seen (true/false = person in the sights, null = unknown),
box and found (that person on the stage, and as directions: 13.10), others (everybody the looks show, the person in the
sights too: the list of 11.2.1; null while the camera check does not look), look (the last look at the crosshair that said something: `{at, yaw, pitch, half}`, when, which way, half a side of its square in degrees), dark, blind (13.13), anchor (true = no usable GPS, player is pinned at the arena origin), last (where GPS had me before it was let rest, `{lat, lon, acc}`; null as soon as there is a new fix),
thin (how bright each picture of the camera is beside one of the rate it was asked for before: 30 a second in dim light, 24 in the dark; by day 1, else 0.65 to 1, on every phone; the night picture makes up for it, 14.13), err (readable)`.

## 5. Bus events
Emitted by Client unless noted. `mine` = I did it, `me` = it happened to me. Positions are `[x, y, z]` arrays.
- `phase {from, to}` (core) · `resize {w, h, rot}` (View) · `cfg {key, value}` (store) · `pause {on}` (Flow) ·
  `net {status, detail}` (main) · `quality {level}` (Engine) · `toast {text, kind}` (anyone; Screens shows it) ·
  `econ {why, cash}` (store.js `commit`: cash, items or worn things changed) · `ads {ready}` (Ads: an offer came or went) ·
  `result {result}` (Client: the match ended and was paid; `G.result` is set)
- `shot {by, w, o, d, len, pellet, mine, hit: null | {kind: 'player'|'turret'|'world', id, zone, p, n}}` — one per
  tracer. For my own shots Client emits immediately from the local raycast; for others when the host event arrives.
  `hit.real`: a thing of the real room, `hit.soft`: cloth, `hit.bare`: somebody may stand there, it is heard and not drawn (18.2).
  A real friend's also has `sure` (2 the camera has him, 1 worked out, 0 nobody knows where he is; `o` is the phone in his hands: 13.24).
- `mark {w, d, p, n, soft}` — a look has shown that nobody stands where a bare miss of mine went in: its hole and dust now (18.2).
- `maybe {id, x, y, z, part, k}` — the first beat (13.20): my shot is at a real person whom the camera has, said in the frame of the shot (with the claim, when a later look found them), before the
  host's word. `x, y, z` the point at the dot, as far away as they are; `part` head, body or legs by where the dot lies on them (only a guess, the host counts a body hit); `k` 0.5 to 1 how hard.
- `near {by, w, x, z, d, o, miss, far}` — a friend's round went past me (6.1.3): `x, z` the point beside me, `miss` metres off, `d` the way it flew (level), `o` the phone in his hand, `far` metres to whoever shot; `x`, `z`, `d` and `o` are null when nobody knows where he is (13.24).
- `soaked {id}` — my shot is at a real person who is just back in and cannot be hurt yet (13.20): it arrived and does not count. In the place of `maybe`.
- `hitconfirm {to, zone, dmg, kill, head}` — my shot or gadget hurt someone (host-confirmed).
- `flick {}` — the phone was snapped towards the ground (Sensors); Input reloads on it.
- `damage {to, by, amt, src, zone, hp, absorbed, me, mine, fromYaw}` — anyone hurt. `fromYaw` is null when a friend did it and nobody knows from where (13.24). `src` = weapon id or
  `nade|rocket|turret|strike`.
- `kill {by, to, src, head, streak, assists, first, mine, me, byName, toName}`
- `streak {n, label, line}` — my streak milestone (from `STREAKS`).
- `spawn {id, x, z, yaw, me}` · `reload {by, w, dur, mine}` · `swap {by, w, mine}` · `dry {}` (I pulled the trigger, empty)
- `need {g}` — simple controls only: I asked for the grenade and none is ready (13.14); the HUD answers on its prompt line.
- `chance {op, ...}` — the second chance of a run played alone (13.16): offered, an ad started or ended, taken, gone.
- `gadget {by, g, from, to, dur, d, speed, maxT, mine}` — `from` of a real friend is his hand as he is seen, or null (13.24). shield: dur; flash/nade: arc from->to over dur (boom follows);
  turret: placed at to; strike: target to, dur = warning; rocket: from + unit dir `d`, speed, maxT.
- `boom {kind: 'nade'|'rocket'|'strike'|'flash'|'turret', p, r}` · `blind {id, dur, me}`
- `turret {op: 'fire'|'die'|'expire', id, to, hit}` · `drop {op: 'call'|'land'|'pick', id, kind, x, z, eta, by, me}`
- `zone {op: 'cap'|'lost'|'move', team, x, z, mine}` · `wave {n, count}` · `say {line, text}` (announcer; `LINES`)
- `energy {amt, why}` (I gained energy) · `result {result}` (match over; `G.result` is set)

## 6. Module contracts
Export exactly these names and methods (stubs are in place). Extra private helpers are fine.

### 6.1 `Net` (src/net/net.js) — port of v1 `Net`, `hostMatch`, `joinMatch`, `beat`
`role, id, code, status`; callbacks set by main: `onHost(fromId, msg)`, `onClient(msg)`, `onPeer(id, 'open'|'close')`,
`onStatus(status, detail)`, `hello()` (returns the hello message for (re)connects).
`init(ctx)`, `async solo()` (role 'solo', id 'host', code 'SOLO', no network), `async host()` -> 4-letter code
(PeerJS id `NET_PREFIX + code`, retries on taken ids; BroadcastChannel when `?local=1`), `async join(code)` (resolves
when the connection is open and the hello was sent; rejects with a readable Error: "No match with that code.", etc.),
`close()`, `send(msg)` (me -> host), `toAll(msg)`, `to(id, msg)` (host -> guests), `update(now)`, `flush()`
(deliver every queued loopback message right now, in order; used by flow.js and tests so that
`send(hello); flush(); Host.start(); flush()` is deterministic). Take the local-transport flag from
`ctx.query.has('local')` so the module is testable in Node (BroadcastChannel is a Node global).
Loopback: for host/solo, `send` delivers to `onHost(this.id, msg)` and `toAll`/`to(this.id)` deliver to `onClient(msg)`
through a FIFO queue flushed asynchronously in order (never re-entrant). Guests: messages from the host go to
`onClient`. Statuses: `idle, connecting, open, reconnecting, lost, hostbye, closed`. Guest watchdog as v1: after 4 s
of host silence resend hello (status `reconnecting`), after 30 s report `lost`; forgive own sleep (if the tab was
frozen, do not count that time). The same goes for hosting and joining: the 15 s
(local 3 s) count only time awake (`patience`), and a guest whose line to the broker drops while it joins dials again
until that wait is over. Host: `onPeer(id,'close')` when a guest drops; a `{t:'hostbye'}` from the host makes
guests report `hostbye`. PeerJS is loaded lazily with the same URL + SRI as v1; if it cannot load or WebRTC is
blocked, reject with "Online play is not available in this viewer. Open the game in a browser." when the page stands inside another one
(`framed()`) or its own rules keep the library out; in a browser of its own it is the line, and the text says so.

### 6.1.1 The line: two lanes, short snapshots (`src/net/lane.js`, `src/net/lean.js`, numbers in `NET` of const.js)
Friends 1 m and 100 m apart must see each other move alike, so nothing that is soon outdated may wait for a lost packet.
- **Sure lane**: the PeerJS channel, reliable and in order; every message is numbered. **Fast lane**: a second channel both ends
  make themselves on `conn.peerConnection` (`negotiated`, id `NET.channel` 10, unordered, no repeats). PeerJS 1.5.4 cannot ask for
  one, and would take a channel the other end announces for its own. It carries the host's snapshots, a guest's pose (30 a second
  while it works, else 15) and copies of sure messages the other end has not confirmed yet (4 down, 8 up).
- Agreement: the guest says `#f1` on every new wire, a host that knows it answers `#f1`. Older versions ignore it: plain JSON over
  the one channel, as before, so `VERSION` stays. A fast channel that cannot be opened, closes or says nothing for 0.8 s:
  snapshots and poses go over the sure one as well (left out when it is congested) until it is heard again. No status changes.
- Snapshots are numbered; a guest confirms the newest with each pose, the host sends the difference to that one, in short
  readable JSON lists with whole numbers (positions 1 cm, angles 0.1 degrees). A whole one goes to whoever has none in common, and
  every 75th when it fits into 1100 bytes. An older or repeated one is dropped. Host and client code see the messages of section 7 only.
- Fight messages (`fire, swing, reload, swap, use`, events without `wave/perk/chance`) may overtake each other; anything that
  changes the state of the match never does. Each is handled exactly once. An event that a newer snapshot overtook carries `old`
  (not enumerable): the client shows it but keeps the snapshot's hp, place and alive.
- What the lane notes on a message, never listed among its fields: `when` (sent then, my clock: the quickest news of the last 2 to
  4 s counts as on time, so it is late by the shortest way here), `trip` on a guest's pose (shortest way there and back lately, from
  the snapshot it confirms), `old`. The same names in what comes in are thrown away (`bare`). A clock 3 s behind at once, or
  0.4 s behind in five messages in a row that did not come in a heap, has slept: it is learned anew.
- `Net.line(id)` -> `{on, fast, sent, got, owed, copies, newest, acked}` for tests. `Net.toAll(msg, more)`: more = another follows this tick.
### 6.1.2 Hits count as they were seen (`src/host/host.js`)
- `snap.at` and each player's `at` = ms of match time when that was true. A claim (`fire`, `swing` hits) carries `at`: the moment
  the target was drawn at. Turrets and real people the camera confirmed carry none. The host judges distance, direction, cover and
  cadence with both players where they stood then (`whereAt`, a trail of 1 s) and when the shot was fired (`msg.when`).
- `NET.lookBack` 0.8 s is the furthest the host looks back. An older shot, swing, claim or pose is not void, it counts as that old:
  no shot is lost for being late. A picture is no older than `trip` + `delayMax` + 0.15 s explains. No hit on somebody who came back
  into the match since. Without `at` (older guests) all is judged as before.
- A shot fired before its shooter's own tag counts, their way (`trip` / 2) allowed for: both can go down. One life (13.2): when the
  last guest out went down less than that way + 0.1 s ago the round waits, not "in the tick"; if their shot tags the last one in,
  it is a draw. Nobody waits for drones, the host's own player, guests who left or older versions.
- **The word of a hit does not wait for the tick** (`tellSoon` in host.js): what a person's shot has done to somebody (`shot`, `dmg`, with the `energy`, `reload` and `swap` that wait before it) leaves as soon as the host has
  judged it, one message every 20 ms at the most. A tag (`kill`) goes with its tick as before, and whatever comes after it waits behind it; so does everything while a `spawn`, a wave or an upgrade waits: the
  end of a round and the players' list belong together. So an event may come before the snapshot of its tick. It carries the number of the last snapshot and a half (`send`, lane.js): a snapshot that left before the hit and comes after the word of it is not used, or it would put my health back up for a moment
  and show "healing"; after the next snapshot, which knows of it, the word is `old` (6.1.1). Guests with an older page read it the same way. (400 hits on a guest, mobile line: 38 jumps of the health before this, 0 now.) From the trigger to the mark at my dot, medians, two
  guests: home Wi-Fi 47 -> 11 ms, good line 86 -> 59, mobile 177 -> 153, bad line 295 -> 275; the host's own hits 50 -> 0; a friend hit by the host at home 54 -> 6. Costs 2 % more bytes to a guest. Shots that hit nobody go with the tick.
### 6.1.3 Drawing other people (`src/client/playback.js`, one per player in client.js)
- Poses are played by when they were true, not by when they came. The delay covers 85 % of the waits of the last 4 s, 0.03 to
  0.35 s behind the quickest news, and moves by at most 0.1 s per second. Gaps: up to 0.25 s of fading last movement, then the
  figure stands still; a wrong guess is mended at up to 8 m/s, never by a jump. A respawn is a jump on purpose (`reset`).
- News 0.4 s fresher than ever: my own phone slept, the line is learned anew at once.
- Hosts without `at`: the old fixed 0.12 s; two snapshots less than 20 ms apart count as one.
- **A friend's round that goes past me** is heard by what their camera saw, not by GPS. When a shot of a person in the real world hits nobody, and a look of the last 0.5 s shows somebody of the other side whose
  body it passed by less than 1.5 m (`PAST_BY`, at their distance, and not if a wall before them stopped it), the shooter's phone names them as it would for a hit and says so with the shot (`near`, section 7). The
  host passes it on right behind the shot, one every 0.15 s for each player; my phone lets it whistle and crack by on that side and that far off, and the bolt of this shot passes there too. What GPS says about a
  friend's shot makes no whistle any more; bots and the yard are as before. With one opponent in the picture 90 to 100 of 100 such rounds are told, all on the right side, 0.1 m wrong, at any GPS and without a fix
  (by GPS it was 20 to 26 of 100 at 5 m, 6 to 9 at 15 m, none without a fix). Among three friends close together the name is as often wrong as the name of a hit is (11.2.1): then the one beside them hears it.
### Tests and the line simulator
- `test/unit/line.mjs`: clock and wires of our own (delay, jitter, loss in bursts, overtaking, a hole). `line.test.mjs` runs real
  Net + Host + Client, each phone on its own clock, over five lines (`far` = 0.4 s each way), and without the second channel.
  `node tools/linetest.mjs --secs 120 [--src other/src] [--lines edge] [--seeds 1,2] [--view guest,host] [--nofast both]` prints it.
- `test/e2e/net.cjs lanes`: two pages on real data channels: both lanes, no second channel, an older version, closed mid-match.
### Range, 1 m to 100 m (reviewed)
- Alike at every distance: movement, delay, rounding, claims (drones: distance and direction as drawn).
- The camera finds a friend from 1 m to 100 m without the scope: 11.2.1, with the numbers.
- `lock.js` holds a confirmed person as far as a weapon reaches (`REACH`, 160 m); plates stay readable to there; the radar opens for a far opponent.
- Several friends within a few metres: GPS cannot tell them apart, only the duel is settled by the camera alone.

### 6.2 `Host` (src/host/host.js) — authoritative rules. Pure logic: NO DOM, NO three.js. Must run in Node for tests.
`active`, `H` (state), `init(ctx)`, `open(set)` (fresh lobby, active = true), `close()`, `onMessage(fromId, msg)`,
`onPeer(id, what)`, `setOption(key, value)`, `addBot(level, team?)`, `removeBot(id?)`, `start()`, `next()` (15.9), `rematch()`,
`alone()` and `forms` (6.3.1), `update(now)` (fixed steps of 1/TICK_HZ with an accumulator; forgive sleeps > 3 s like v1; skip while
`G.paused && role === 'solo'`, shifting timers so nothing expires during a pause). Sends with
`ctx.mods.Net.toAll / to`. `Host.init` calls `ctx.mods.Bots.init(ctx, api)`; `addBot` creates the player record then
`Bots.create(p)`; every fixed step during play calls `Bots.tick(dt, now)`. All randomness through one seeded rng
(`U.makeRng`; seed from `ctx.query.get('seed')` when present) so tests are repeatable.
Full rules in section 8 and protocol in section 7. Port lobby/reconnect/away/GPS-fix gating logic from v1
(`hostHandle, hostDrop, hostStart, needFix, pub, hostTick`).

### 6.3 `Bots` (src/host/bots.js) — drone AI, host side. Pure logic, runs in Node.
`init(ctx, api)`, `create(p)` (attach AI state to a bot player record), `remove(p)`, `tick(dt, now)`, `reset()`, `seat(p, at)` (17.5: a bot arrives at `at`; true: `at` is
his place in the real room; false: the room is full, he waits outside).
Host player record `p` (shared with Host): `id, name, team, bot, w, slots, x, z, yaw, pitch, ads, hp, alive, guardUntil,
shield, energy, k, d, ...` and `p.ai` (yours). Bots move by writing `p.x, p.z, p.yaw, p.pitch` (always through
`Arena.collide`), and act only through `api`:
- `api.H` — host state: `{ players: Map, set, world, phase, now, centre {x,z} (AR play centre), ents, rng }`
- `api.foes(p)` -> alive, connected enemies of p · `api.canSee(a, b)` -> line of sight (always true in 'ar')
- `api.fire(bot, { w, yaw, pitch, hit: null | { id, zone: 'head'|'body' } })` — one trigger pull (host applies
  fire-rate, damage, events). You decide hit or miss (see BOT_LEVELS: reaction, aim error, distance, target motion).
- `api.use(bot, g, { x, z, yaw, pitch })` -> bool (same validation as humans) · `api.reload(bot)` · `api.swap(bot, w)`
- `api.posts` (`src/host/posts.js`) — with friends: the places where a bot is in reach of each of them, as their phones say (18.3)
- `api.set(bot, x, z, to?)` — he stands there from now on, facing `to`, whole and at once (event `spawn`; it carries `hp` for a bot who is hurt)
Behaviour: sim — navigate with `findPath`, hold angles, strafe, use cover (`findCover`) when hurt, push objectives
(zone, drops), never walk through boxes, never jitter in place; ar — no geometry: orbit and approach real players at
6-25 m around `H.centre`, keep moving so they are fun to track with a phone. Three clearly different skill levels;
Rookie must be beatable by a first-time player on a touchscreen, Elite should feel sharp but fair (never instant
head-snaps; always a visible reaction delay). Burst fire with pauses, reload when empty, drones lose track when
flashed (`p.blindUntil`).

#### 6.3.1 A match against bots is a fight
Why: two matches of one player against one Veteran in the real world, read off a recording of the screen, went 20-0 and 18-0. The bot lived 6 to 8 s, took 8 to 17 health in a life, hit with one shot in ten and
strolled at 0.7 m/s in the open while he shot; the player hit with 31 % and mostly the head. `AR_EASE` was what kept every skill from ever winning: 100 health of a player who does not move cost a Veteran 35 to 46 s.

**Where it applies** (`alone()` in `host.js`, asked by `Host.alone()` and `api.alone()`): one person plays with or against bots. That is practice, and just as well a match of his own ("Create game") nobody else is in. A friend
who is away for a moment is still in it. Never in Last Stand, and never on a boss. With a friend in the match nothing of this section happens; where bots stand then is in 18.3 ("Friends: where a bot is in reach"). Everything below goes by it, and so do the real room for bots
(18.3) and the wait of the 3-2-1 for the look at the floor (17.3); pausing, codes and the lobby do not. A friend who comes in or leaves while it runs changes it over at once: the skill picked holds again (or the following starts
again from it), every bot stays where he stands, and nobody is left in a wall. The menu says so under "Bot skill" and in the lobby (13.6).

**What they do** (alone, not in Last Stand; bosses and waves are untouched: `duel(a)` in `bots.js`):
- They sidestep the whole time, turn about every one or two seconds (`juke`) and often at once when hit (`dodge`), keep 65 to 92 % of their running speed while they shoot (`pace`), and change the distance every 2.5 to 6 s.
- Hurt, a Veteran or an Elite gives ground for 2.5 s; with real things about he steps behind one instead (18.3).
- Two of them do not stand on the same side of the player (`APART_DEG`), and who was tagged comes back at least 60 degrees from where he fell and from the others (`APART` in `host.js`).
- While the player is down they step back to 1.2 x `fight` and leave the place where he comes back alone.

**What is fair** (`REACT`, `unwarned`, `smoky`):
- No first shot sooner than 0.25 s after seeing somebody, whatever the skill; not at somebody whose spawn guard has just ended either.
- Whoever stands where the player cannot see him misses for `WARN` 1.2 s from his first shot: it is heard, its tracer is seen, and that is time to turn. After that his shots count, turned or not, and the glow of the hit shows the
  side. "Cannot see": more than 42 degrees off the middle of the picture, or, with the scope up, outside the picture of the very scope he holds (`sideOf`, from the zoom of the step he uses: the client says `ads: 2` for the second one).
  The rule is the same with and without a scope: looking through one is no shelter. The 1.2 s start again only once that bot has let him be for 3 s.
- No bot sees through what a blast leaves in the air, for 1.4 s (a ball of a quarter of its reach across, 2.2 m at most). Not in Last Stand: its waves are priced without; with it half as many squads met the second boss.
- `BOT_DMG` (14.2) is what one who hits the body all the time does in a second; a hit on the head counts 1.6 times that (1.25 with a shotgun), so for a moment it can be more.
- No single hit of a bot puts down somebody at full health, at no skill, Elite included: one hit takes 80 of 100 at most (`ONCE`; a whole blast of a shotgun counts as one, and one life each changes nothing about it). Two may.

**How good they are** (`src/core/form.js`; `H.form`, only while alone; null with friends, in Last Stand and while trying things out):
- The skill picked is where they start. Every bot the player tags makes them a little better, every time he goes down a little milder: `GROW.step` 0.16 of a level for a down, 0.3 / 0.55 / 0.9 of that for a tag (Rookie / Veteran /
  Elite). So it comes to rest where he goes down 0.3, 0.55 or 0.9 times for every bot he tags, whoever he is: 20 to 6, 20 to 11, or an open match.
- Never more than one level off the skill picked, never below 0.4 or above 3.6: enough to meet the player, not so much that the word in the menu is a lie. `skillRow(q)` draws `BOT_LEVELS` and `TRAITS` between the levels.
- The next match alone starts with 80 % of where the last one ended (`Store` key `form`, per world and skill picked, on this phone only).
- `AR_FORM` stands in for `AR_EASE` there: no leash on top of a skill that follows the player. With friends the skill picked and `AR_EASE` hold as before.
- **One life each** (13.2) is over in half a minute, all of them at once and nobody comes back: against bots made for a match with 20 tags it was as good as lost before it began. So they hit less there (`AR_ONE`: 0.36 of `AR_FORM` as
  Rookie, 0.15 more for every skill, less again the more of them there are for each on the player's side), nothing moves within the round, and its end counts a lot: a lost one 0.45 of a level down, a won one 0.11 / 0.3 / 0.45 up
  (Rookie / Veteran / Elite), so three in a row settle it. Only a round that was played out counts: one he left or ended himself says nothing, nor one his side won after he was out. The whole of it is kept for the next round, under
  a key of its own.
- Alone in the real world a bot is back after 3 s, not 4 (`BOT_BACK`), so that a closer match does not last much longer.

**Measured** with `node tools/solo.mjs` (`tools/player.mjs` is a person in numbers, set so that he does to the old bots what was recorded; 20 matches each, one bot, five minutes; score : the bot's tags, matches won):

| | Rookie | Veteran | Elite |
|---|---|---|---|
| before, yard | 20 : 0 | 20 : 0 | 20 : 1.4 |
| that player, yard | 20 : 4, 100 % | 20 : 11, 100 % | 20 : 18, 75 % |
| that player, field | 20 : 3, 100 % | 20 : 9, 100 % | 20 : 17, 85 % |
| that player, room | 20 : 3, 100 % | 20 : 8, 100 % | 20 : 12, 100 % |
| a beginner, yard | 20 : 6, 100 % | 18 : 14, 100 % | 13 : 20, 5 % |
| a beginner, field | 14 : 6, 100 % | 11 : 12, 25 % | 6 : 20, 0 % |

One life each, everybody against everybody, the first round (100 each; room / yard / field), won:

| | 1 bot | 3 bots | 7 bots |
|---|---|---|---|
| a beginner, Rookie | 100 / 100 / 96 % | 100 / 95 / 77 % | 88 / 95 / 99 % |
| that player, Veteran | | 77 / 63 / 75 % | 37 / 45 / 74 % |

A beginner who picks Veteran with 3 bots wins 15 % of the first rounds in the yard, 42 of the second, 52 of the third and stays there (field: 2, 12, 63 %).
A match takes longer than before, so a tag pays by how good the bot was (13.2, `tagWorth`): an hour is worth about what it was. The person in numbers is a model of one player: run the tool again after touching a skill, and trust a
new recording more than it.
`test/unit/solofight.test.mjs` holds all of this.

### 6.4 `Client` (src/client/client.js)
`init(ctx)`, `hello()`, `onMessage(msg)`, `update(dt, now)`, `fire()`, `reload()`, `swap()`, `useGadget(id)`,
`setTeam(team)`, `shown(now)` (the picture has been drawn: until the next one a shot goes where its dot is, 14.13) — the action methods return true when accepted and are also driven from `G.input` every frame.
A `lobby` message switches to the lobby screen except when `G.role === 'solo'` (practice goes straight to the
countdown). While `G.paused` skip local movement, firing and look. No DOM access: Client must run in Node for tests.
Owns: applying `welcome/lobby/phase/snap/ev/end`, `G.players` (+ interpolation), `G.self`, `G.ents`, `G.clock`,
movement + collision in sim, look (input in sim, `G.pose` in ar), ADS blend, spread/bloom/recoil, ammo/reload/swap,
local raycast hit detection and `fire` claims, gadget targeting (`G.self.aim`), `G.self.target`, sending `in` at
TICK_HZ during play (2 Hz in lobby), translating host events to bus events (section 5), announcer `say`, XP and
profile stats at match end (`saveProfile`), mild touch aim assist (`cfg.aimAssist`, never in ar against real people).
Hit detection: for every pellet cast a ray from the eye (`EYE`) along aim + spread; nearest of: foe hit volumes at
their interpolated positions, turrets (sphere r 0.5 at y 0.7), `Arena.ray`. In `ar`, real (non-bot) players are not
ray-tested: port v1 `resolveVictim` (compass cone + GPS distance + camera `G.pose.seen`, `set.hit` modes, weapon
`cone` multiplier) and claim at most one of them per trigger pull with zone 'body'. Unit-test the ray/volume maths.

### 6.5 `Input` (src/client/input.js)
`init(ctx)`, `update(dt, now)` (publishes `G.input` for this frame: pulses and look deltas collected since the last
frame, then clears its private buffers), `setMode('menu'|'play')`, `rumble(ms)` (vibrate when `cfg.haptics`; 0 stops it).
Touch: HUD elements carry `data-act` = `fire | ads | reload | swap | pause | board | g:<gadgetId>`; use event
delegation on `#stage` (`closest('[data-act]')`). `fire` is held and its pointer also looks while dragging; `ads`
is held (the scope is up while the thumb is down and comes down when it lifts; only with `cfg.scopeTap`, "Tap to
scope", does lifting within `ADS_TAP` 0.22 s count as a tap that switches it, see 13.18); the rest pulse. There is no joystick on
the glass (the owner's rule: two main buttons). On the range the player's own steps walk them forward at full speed, the
way the phone looks: `G.pose.steps` (Sensors `makeSteps`: three real steps in a steady beat, on the spot is enough). Call `ctx.Flow.pause(!G.paused)` for pause.
**On a phone you aim by moving the phone, in both worlds** (the owner's rule: no swipe-to-aim). In the real world
the Client reads `G.pose` as the absolute direction. On the training range the phone's tilt is the view's tilt
(`pose.pitch`, read by the Client) and its turn is published as `aimX` (the change of `pose.turn` since the last
frame; a jump of 30+ degrees faster than a hand can turn is the sensor re-centring and is dropped). While
A finger (or pen) on the glass NEVER aims: not on the empty view, not sliding on Fire, not on Scope, and not while the
phone's motion is not live either (a viewer that forbids the sensors, an iPhone that has not been asked yet). There is
no look-drag on touch at all; `cfg.sens`, `cfg.adsSens` and `cfg.invertY` belong to the mouse and the gamepad.
`Flow` switches the sensors on (`Sensors.prep({ motion: true })`) inside the tap that starts, creates or joins a game,
and again when a match opens; an iPhone answers only inside a tap, so whenever a match runs on a phone whose motion is
not live the play screen shows one button, "Switch on motion aim" (`#btnAimAsk`), in both worlds and solo too. A
refusal is said in the phone's own words and the button stays: it is the only way to an aim. There is no gyro
setting. Sensors that were allowed and stayed silent mean the device has none: `support().motion` turns false.
**Flick to reload** (`cfg.flick`, on by default; Settings, Controls): Sensors emits the bus event `flick {}` when the
phone is snapped towards the ground (`makeFlick`: the tilt dips 26 degrees within 0.14 s, at most once in 0.9 s; far
sharper than aiming). Input turns it into one `reload` pulse, only in live play and only while `G.pose.ok`.
Desktop: click the canvas -> pointer lock (try/catch; when refused fall back to hold-drag look), mouse look
(~0.08 deg/px x sens), LMB fire, RMB hold ADS, WASD/arrows, R reload, Q or wheel swap, 1-6 gadgets, Tab board,
Esc/P pause. Gamepad if present (sticks, RT fire, LT ADS, X reload, Y swap). In 'menu' mode Input must not swallow clicks, typing or scrolling.

### 6.6 `Sensors` (src/client/sensors.js) — port of v1 `S`, `startCamera, startGps, startMotion, startVision`
`init(ctx)`, `support()` -> `{secure, camera, motion, gps}`, `async prep({camera, motion, gps})` -> `{camera, motion,
gps, errors: [readable]}` (call iOS `DeviceOrientationEvent.requestPermission()` FIRST, synchronously inside the
gesture; then the rear camera into `#cam`; then GPS watch; person detector lazily), `stop()`, `update(dt, now)`
(writes `G.pose`). Compute the camera pose from the full device rotation (alpha/beta/gamma -> look vector) using
`View.screenAngle()`, so yaw/pitch/roll are right in any holding angle; use absolute compass when available
(`webkitCompassHeading` / `deviceorientationabsolute`), otherwise relative yaw (fine for solo AR practice).
Keep v1's safeguards: coarse fixes (> 100 m) rejected with a message, fix age, vision error counter and stale-result
timeout, `navigator.audioSession`. Smooth GPS before publishing. `pose.anchor = true` when there is no usable fix.

### 6.7 `Engine` + `Arena3D` (src/render/engine.js, src/render/arena3d.js)
`Engine.init(ctx)` -> `R = { THREE, renderer, scene, camera, world (Group, arena space), viewScene, viewCam (weapon
layer drawn after a depth clear, fixed 50 degree vertical fov), quality (0|1|2), isAR, env (environment map or null),
shake(amount 0..1), toScreen(x, y, z, out) -> out {x, y, behind} in stage px, muzzle: null (set by Viewmodel:
(outVec3) => world position of the muzzle) }`. `Engine.setWorld('sim'|'ar')`, `Engine.render(dt, now)`.
Standard lighting (every visual agent's demo should mimic it so models look the same in the real scene):
`renderer.outputEncoding = sRGBEncoding`, `toneMapping = ACESFilmicToneMapping`, exposure 1.05; world lit by
`HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8)` + a warm key `DirectionalLight(0xffd9a8, 1.15)` from high north-west +
environment map intensity ~0.6; `viewScene` has its own hemisphere + key light from the upper left. 1 unit = 1 m.
Actors/Fx/Props add their objects to `R.world`; the Viewmodel to `R.viewScene` (viewCam looks down -z, weapon
around x 0.16, y -0.14, z -0.38). `ctx.R` is null when WebGL is unavailable: non-render modules must cope.
Camera: at `G.self` (x, EYE, z, yaw, pitch) during a match; vertical fov 62 at hip, divided by weapon `zoom` as
`G.self.ads` goes 0->1; in `ar` horizontal fov = `cfg.arFov`, roll from `G.pose.roll`, transparent clear so the
camera video shows through, yard and sky hidden. When downed: a short pull-back. Outside a match (home/lobby/end):
a slow cinematic flight around the yard — it is the backdrop of the menus, make it a hero shot.
Look: dusk training yard — deep blue-violet sky with a warm horizon band, sodium floodlights with visible light
cones and warm pools on wet asphalt, light fog, distant industrial skyline silhouette, shipping containers with
ribbed steel and stencilled numbers, jersey barriers with hazard stripes, sandbags, plywood target walls, steel
watchtowers, painted lanes and team spawn boxes (Ember west, Frost east). Realistic materials (MeshStandardMaterial,
procedural canvas textures, an environment map from `PMREMGenerator.fromScene`), one shadow-casting key light at
quality 2 only (otherwise blob shadows), merged/instanced static geometry. Build every solid from `ARENA.boxes` so
visuals match collision exactly; decoration must not look like cover. Adaptive quality: watch frame time, step pixel
ratio and `R.quality` down (emit `quality`), honour `cfg.quality`.

### 6.8 `Actors` (src/render/actors.js) — `init(ctx, R)`, `update(dt, now)`
Draw every `G.players` entry except me. Drones (bot > 0): hovering combat machines of our own design (13.21: sensor
head with one glowing visor, armoured hull, an emitter on a gimbal, two lift pods, a thruster column) that bob and
bank into their travel, head and emitter following `ryaw` / `rpitch` ahead of the hull, recoil on their `shot`,
flinch on `damage`, lights out, tumble and sparks on `kill`, arrive from above on `spawn`, skill shown by subtle trim
(1-3 chevrons). Remote humans in `sim`: an operator figure in team colours who walks (procedural gait from `speed`,
torso and arms following `rpitch`).
Real humans in `ar`: NO body (the camera shows them) — only a floating marker where 13.24 has them (nobody knows: none): name, hp bar,
distance (while the camera has them), team colour. Actor attachments: armour (`shield > 0`: a steel bar under the health on the plate, a steel outline, sparks where it stops a round; never a glowing ball), spawn-guard shimmer,
overcharge glow, blob shadow. Nameplates as sprites: friends always; foes only while they are my `self.target` or
were hurt by me in the last 2 s (a bot in the sights has none, and nobody has one while the results stand: 13.18, "The picture's own words"). Share geometries/materials; <= 14 meshes per actor; 12 actors on screen.

### 6.9 `Viewmodel` (src/render/viewmodel.js) — `init(ctx, R)`, `update(dt, now)`; sets `R.muzzle`
Four distinct, believable blasters in `R.viewScene` (receiver, barrel, handguard, stock, grip, energy cell, sights or
scope, glowing strip in the weapon `tint`, finish from `SKINS[G.profile.skin]`), held in two gloved hands. Animation:
idle breathing, a short lag behind quick turns, walk bob, per-weapon recoil, muzzle flash that lights the blaster and
gloves, reload sequence fitted to `reloadDur`, swap lower/raise, ADS travel to the sight line (scope weapons hide the
model near full ADS — the HUD draws the scope), gadget throw flick. Hidden outside countdown/play and when downed.
Staging, feel, light and cost are set out in 13.19, which overrides this paragraph where they differ.

### 6.10 `Fx` (src/render/fx.js) — `init(ctx, R)`, `update(dt, now)`; listens to bus events
Tracers (from `R.muzzle` for my shots, from the shooter's gun otherwise), muzzle flashes of other actors, impact
sparks + small decals on boxes/ground (use hit normal `n`), energy bursts on player hits (bigger for head), kill
bursts (neither on a real person in the real world: 13.20), explosions (flash, shockwave ring, sparks, smoke, scorch, `R.shake` by distance), flash burst, floating
damage numbers for my hits (white body, yellow head, red kill; on the Pro screen only: 13.18), respawn beam, pickup sparkle, ambient dust.
All pooled, scaled by `R.quality`, additive glow done with sprites (no post-processing). Whatever a real friend does is drawn where 13.24 has him.

### 6.11 `Props` (src/render/props.js) — `init(ctx, R)`, `update(dt, now)`; reads `G.ents` + bus events
Turrets (tripod, rotating head following `yaw`, team light, firing flash, wreck on `die`), supply drops (crate under
a parachute for `eta` seconds, beacon light column and kind colour once landed), zone (ground ring of radius `r`,
soft light column in the owner colour, capture progress arc, contested flicker), thrown grenade/flash (arc, spin,
blinking light), rocket (body, flame, smoke trail until its `boom`), airstrike (pulsing ground designator during the
warning, then streaks from the sky for each `boom`), my own gadget aim marker on the ground at `G.self.aim` while a
spot gadget is affordable (subtle) - on the training range with the pro controls only (`marksFloor()`). In the real
world and on the simple screen nothing marks the floor: there is no measured floor to lie on, and the crosshair is a
dot and nothing else (12.1).

### 6.12 `Hud` (src/hud/hud.js + src/style/hud.css) — `init(ctx)`, `update(dt, now)`
DOM inside `#hud`. Required ids: `#hudHp`, `#hudAmmo`, `#hudClock`, `#hudEnergy`, `#hudScore`, `#hudFeed`,
`#hudBoard`; controls with `data-act` (6.5) — `fire`, `ads`, `reload`, `swap`, `pause`, `board`, and one
`g:<id>` per gadget showing its cost and whether it is affordable. Shows: crosshair that opens with `self.spread`,
hit marker (kill and head variants), damage direction arcs, low-health vignette, blind white-out, scope overlay
(scope weapon at full ADS), reload ring, vitals (hp, shield, energy cells), ammo + weapon name + the other slot,
radar (friends, foes only when they fired recently or are in view, turrets, drops, zone), compass tape, clock,
mode score (FFA rank and leader; team bars; zone owner/progress; wave + lives), kill feed, streak banner, announcer
line, danger alerts (grenade/strike near me with metres), target name, respawn panel (who tagged me, countdown),
3-2-1-GO, scoreboard overlay, small "aim assist/real world" status chips, pickup toasts. Layout for thumbs in
landscape (the pro screen; the simple screen's places are in 13.18): Fire
bottom-right with ADS/Reload/Swap around it, six gadgets reachable without stretching; mirror when `cfg.lefty`. No overlaps at 640x360, 667x375, 844x390, 932x430, 1280x720.
Touch targets >= 44 px. Hide touch-only controls when `G.input.locked`. Update DOM only when values change.

### 6.13 `Screens` (src/ui/screens.js + src/style/screens.css) — `init(ctx)`, `update(dt, now)`, `toast(text, kind)`
DOM inside `#screens` (+ `#toasts`). Home (title over the live yard, Practice, Host, Join by code, profile chip with
level/XP, Loadout, Settings, How to play; an invite link `#CODE` pre-fills Join), practice setup (mode, drones, skill,
minutes, world: Training yard | Camera AR when `Sensors.support()` allows), lobby (big code, QR + copy/share link,
players with teams, host controls: mode, minutes, world, AR hit mode, drones +/- and skill, Start with the reason it
is disabled; AR checklist + "Enable camera and location" calling `Flow.prepAR()`; real-world safety note), end
(result headline, board with stats, awards, XP gain / level up / unlocks, Play again, Leave), settings (every key of
`DEFAULT_CFG`, via `setCfg`), loadout (two blasters with stat bars, skins locked by level), how to play, pause
overlay (resume, quick settings, leave with a second-tap confirm). Required ids: `#btnPractice`, `#btnHost`,
`#btnJoin`, `#joinCode`, `#nameInput`, `#btnStart`, `#btnAgain`, `#btnLeave`, `#lobbyCode`, `#endTitle`.
Calls `Flow.practice/host/join/start/again/leave/setOption/addBot/removeBot/setTeam/goFullscreen` (fullscreen only
inside click handlers). Works in portrait and landscape, keyboard reachable, readable outdoors.

### 6.14 `Sound` (src/audio/audio.js) — `init(ctx)`, `unlock()`, `update(dt, now)`, `play(id, opts)`, `say(line)`, `music(name)`
WebAudio. The sounds are recordings: `assets/sfx-pack.js` sets `window.PT_SFX = { id: [peak dB, soft 0|1, [[seconds, base64
MP3, head ms, share?], ...]] }` (made by `tools/sfx`, all CC0, sources in `tools/sfx/SOURCES.txt`; under 1.8 MB, with the voice under
25 MB decoded). `head`: how far the first sample within half of the peak lies behind the true start, so that a take starts to
the sample whatever a decoder puts before it (a fourth field: another share of the peak, where that is surer). The voice is `window.PT_AUDIO = { id: base64 mp3 }` from `audio-pack.js`. They are
decoded one by one after the first tap, at the rate that is in them (`rateOf`): what I carry first. Until a take is there, and
where a pack is missing, the made version of the id plays (noise, knocks, struck metal: no zap, no beam) or the nearest id that
has one (`INSTEAD`). Ids: `shot_pulse, shot_scatter, shot_longshot, shot_volt, dry, reload, swap, hit, hit_head, kill, hurt,
shield_on, shield_break, throw, flash, boom, rocket, turret_place, turret_fire, strike_siren, strike_fall, drop, pickup,
zone_cap, zone_lost, beep, go, ui_tap, ui_back, level_up, step, whiz, heartbeat, respawn, win, lose, wall_hard, wall_soft`
(the last two: 18.1), voice `vo_<line>` for each `LINES` key, music `mus_menu, mus_match`; the armoury's own ids are in 14.11.
Recordings only: `mid_*, far_*, tail_*`, the steps of the hands, `case_*`, `step_in, step_grass, wall_stone, wall_wood, gear,
friend_in, friend_ready, link_sent, ui_go` (the gold button), `ui_switch` (small switches), `ui_done` (the closing note of the
results). Mixer: master/sfx/voice/music from `cfg`, limiter, music ducks under the announcer, the announcer goes 3 dB under a
step, a reload or a shot close by, the world steps back 2 dB while my health is low. Subscribes to bus events itself;
`opts = {x, y, z, vol, rate}`.
- **Takes** (`takes.js`): four to six for every report, in turn: `nextTake` picks one of the two that rested longest. Every shot
  gets 2 % of pitch and 1 dB of level of its own, the first after a rest is a little fuller.
- **Distance**: `layers(d)`: the weapon's own report near, `mid_<calibre>` from 9 to 24 m on, `far_<calibre>` from 34 to 60 m
  on, handed over with equal power, never more than two at once. The low push stays (`weight` in guns.py). Air takes the highs that the recording
  has not lost already (`dull`), sound comes at 343 m/s. A silenced one has only its own.
- **Walls** (`place.js`): `between(x, y, z)` asks the training yard (`Arena.los`) or the real things the phone knows
  (`Room.between`), one to four looks (straight, over it, left and right of it) for a place, kept for 0.15 s: over a sofa 0.45,
  round a corner 0.7, behind a wall 1. `muffle`: softer (up to 7 dB), down to 800 Hz, more of the room.
- **The answer of the place** (`place.js`): one convolver. The training yard is a square of paving with house fronts that slap
  back one by one. A room, a yard, a field as `set.space` says; and where the room is mapped, one ray a frame measures it
  (12 round, one up): the echoes come from where the walls stand and the tail follows size. Built at the countdown and
  while I am out, never in a fight. Every answer is made with the same energy (the browser's own levelling is off: it would give a
  small hard room less than a field) and `wet` alone says how loud the place is: a small room about as loud as 9 dB under my
  shot, a walled yard less, a field least and late. A small sound (send under `SMALL`: steps, hands, cases) gets half of it.
- **Direction**: `cfg.ears`: `phone` (default): pan, and what is behind is 2 dB softer, much duller and more of the room, below a
  little duller; `headphones`: eight of the voices can go through an HRTF panner, front, back, above and below (from the first sound on: the engine is made with the setting). What
  sounds on stays where it is while I turn. A bot within 14 m that stands out of my view and is silent rattles now and then.
- **Hits** come 20 ms (`HIT_GAP`) behind the crack of the shot that made them, which would swallow them.
- **A real friend** is heard from where 13.24 has him, and from the middle, as far off as people stand in this place, when nobody knows. His own phone is heard too: does the camera have him within 8 m (`CLOSE`),
  my copy of his shot is 6 dB softer and comes up over 30 ms (`BLUNT`), so that it has no second crack; never with headphones, never by GPS alone. The way the news took (`lineLag`) comes off the time the sound
  would take, never below 0. A round that goes by whistles and cracks where his camera says so (`near`); until his phone has told a first one (`_told`: an older page never does), where mine has him; worked-out places make no whistle. Nobody real drops gear (`fall`).
- **Being hit** on a phone that cannot buzz (no `navigator.vibrate`: an iPhone): the same blow again at 0.6 of its speed, which puts 7 dB more between 90 and 200 Hz.
- **Time**: what falls due in the next 0.12 s (counted from `G.now`, the clock of the picture) is given to the audio clock
  for its own moment, less what the output lags, so that one long frame makes nothing late: the steps of a reload are within 20 ms of the hands, and no two reloads sound quite the same (2 % of pitch, 1 dB).
- Every source leaves the graph when it has ended (`lab.state().alive` counts those that have not).

## 7. Protocol (JSON objects with `t`)
Guest/own client -> host:
- `{t:'hello', pid, name, ver, slots, mk: [m0, m1], skin, beam, use: [boost ids], level}` -> host answers `welcome`
  then `lobby` (or `phase`+`snap` when rejoining a running match; restore the record by `pid` as v1). The client sends
  only what its profile owns. The host sanitises every field: unknown or repeated blasters fall back to the defaults,
  marks outside 1-3 become 1, an unknown finish or beam becomes 'stock', `use` is cut to known boost ids, each once.
  The loadout is taken in the lobby; mid-match a hello only refreshes `use`, and only while the host holds no receipt.
  An older page may say `top`, the colour of its top as a number: the host hands it on to other older pages (also in the rows of `lobby` and `snap`) and nobody else reads it.
- `{t:'boost', use: [boost ids]}` — the receipt for the boosts the client used up, sent when play begins (an empty
  list too) and again on a repeated play message. The host takes one per player per match, only in countdown or
  play, only ids armed in that player's hello, and only `fair` boosts when `set.fair`.
- `{t:'in', x, z, yaw, pitch, w, ads (bool; 2 = the second step of the scope), fix (bool), acc, seen, dark?, see?, still?}` — my pose. In AR `x,z` come from GPS via `G.origin`;
  `dark: true` is said only while this phone's camera picture is too dark (13.13), `adrift: true` only while no compass vouches for its `yaw` (13.24); `see: [who, degrees, decimetres, sure, age, born, north?]` whom my camera has, at most five times a second, and `still: true` while my phone stands still, twice a second (both: 13.25); with real cover also `hid` and `seats` (18.6);
  before an origin exists (lobby) send `{t:'in', lat, lon, acc, fix, cam, find, aim?}` instead. `aim`: does the phone feel its own motion (true; false only once its camera has been on for 2 s without it; left out while nobody knows). `find` ('off', 'loading', 'on', 'failed': how far the finder of people is) goes along in the countdown too (15.9).
- `{t:'fire', w, yaw, pitch, hits: [{id, zone, dist} | {turret: id, dist}], n?, near?}` — one trigger pull (all pellets). `n` (real world only): this
  shot has found nobody yet and stays open, its running number. `near: [id, decimetres]` (real world only): it hit nobody and went past this player, minus = on their left as the shooter sees them (6.1.3).
- `{t:'late', n, hits: [{id, zone, dist}]}` — whom the open shot `n` has hit after all (11.2.1). Judged as the shot itself would have been, once, no
  more pellets than it had left, at most 1.2 s after it. Not loose (`net/lane.js`): it must not overtake its own shot.
  **An older page at the other end** (somebody has the game of before open; `VERSION` is the same, both ways were played: hit, tagged, back in, the end of the round).
  A new guest with an older host: `n`, `near`, `late`, `adrift` and `dark` mean nothing there and are skipped, so a shot that was fired before the camera had looked does not count after
  all; everything else does. An older guest with a new host plays as it did before. In the short form of a pose `dark` stands where the older page keeps "the rest" and is
  a plain number there, which it skips (`lean.test.mjs`): a next field needs the same thought. `see` and `still` (13.25) travel in "the rest" both ways: an older host drops them, an older guest skips them, and then no two phones are tied.
- `{t:'reload', w}` · `{t:'swap', w}` · `{t:'use', g, x, z, yaw, pitch}` · `{t:'team', team}` · `{t:'bye'}`
- `{t:'wear', of: <player id>, w: [[whole numbers], ...]}`: a roll call (15.3) on this phone says what this player wears (11.2.1, "The clothes"): one to three lists of 5 or 11 whole numbers, each ten times what `readCloth` says, and a `1` more at the end when it
  was dark (`cleanWear` in util.js: anything else is dropped). From anybody, before a match, after one, and in the first 10 s of one (`LATE_WEAR`); the last one counts, and no more than 16 in ten seconds of one phone (`WEARS`). The host keeps it with the lobby
  and sends the same message to everybody; what he has already goes back only to whoever says it again. For a phone that has not heard its own word back says it again every 2 s, three times for each line it has (`Cloth.mine`, `unheard` in client.js): it may have been said while the line was gone.
Host -> guests:
- `{t:'welcome', id, ver, set, phase, hid: 1}` (`hid`: this host understands the `hid` of 18.6) · `{t:'kick', why}` · `{t:'hostbye'}`
- `{t:'lobby', set, players: [{id, name, team, bot, host, fix, cam, find, aim, level, skin, beam, mk}], canStart, why}` (`cam`, `find`, `aim`: null = the phone has not said, as an older page); `set` also
  carries `space` and `fair`.
- `{t:'wear', of, w}` as above, to everybody, and all there are to whoever comes in; `{t:'wear', of, was}`: this player has come back under a new id, what he wears is known under the old one. Kept in the host's memory until the lobby closes (`wipe`).
  An older page at either end does not know this message and drops it: who is who is told there as it was before (played both ways: `artest ages`).
- `{t:'phase', phase: 'countdown'|'play'|'lobby', n, set, countdown, origin}` — `n` is the match number, counted up at
  every start. Only the copy that answers a hello may also carry `boosts: [ids]`: the receipt the host already holds
  for that player, so a reloaded page does not use its boosts up again. `wait: [ids]` comes with a countdown that is said again while it stands still for a phone that is loading, `[]` when it goes on (15.9).
- `{t:'snap', left, players: [4.2 fields without the derived ones], ents (4.4), score: {1, 2}}` every tick. Players
  carry `beam` and `mk` (the mark of the blaster in hand; 1 for drones and in fair matches), and `dark: true` while their own
  phone says that its picture is too dark (13.13), `adrift: true` while it says that its yaw is not tied to north (13.24; not said: it is), and in the real world `see` for 0.4 s after it has come (its age turned into the time of the match, so that it is the same in every snapshot until the next one) and `still: true` for 1.2 s (13.25).
- `{t:'ev', e: [...]}` batched per tick, in order. Event kinds (`k`):
  `shot {by, w, o, d, len, n (pellets), hits: [{id | turret, zone, p}]}` (client ignores its own),
  `near {by, to, off}` (right behind its `shot`: the shooter's camera saw it pass this player, `off` decimetres beside him, minus = on his left as the shooter sees him: 13.24),
  `dmg {to, by, amt, src, zone, hp, absorbed}`, `kill {by, to, src, head, streak, assists, first, worth?}` (worth: 13.2),
  `spawn {id, x, z, yaw}`, `reload {by, w, dur}` (the real time: mark and Fast Hands included), `swap {by, w}`, `gadget {by, g, from, to, dur, d, speed, maxT}`,
  `boom {kind, p, r}`, `blind {id, dur}`, `turret {op, id, to, hit}`, `drop {op, id, kind, x, z, eta, by}`,
  `zone {op, team, x, z}`, `wave {n, count}`, `say {line, to}` (`to`: null = all, a player id, or 't1'/'t2'),
  `energy {id, amt, why}`, `toast {text, to}`, `near {by, to, off}` (right behind its `shot`; real world, real people only; -25 to 25 decimetres, 6.1.3; in short `['n', by, to, off]`, which an older page skips).
- `{t:'end', n, result: {mode, reason: 'time'|'limit'|'wiped'|'left'|'last'|'quit', winner: {team, id, draw}, teamScore, waves, worth?,
  board: [{id, name, team, bot, k, d, a, score, heads, shots, hits, dmg, best (streak), awards: []}]}}`
  awards: `mvp, sharpshooter, headhunter, survivor, support` (humans and bots both eligible; at most one each).
  The client ignores an end whose `n` is not its current match and never pays the same match twice.
Numbers on the wire: positions 2 decimals, angles 1 decimal.

## 8. Rules (host)
- Lobby: up to `RULES.maxPlayers` including bots. Team modes: players pick a team, host can add bots to either;
  `start()` auto-balances an empty team. Solo practice (`role 'solo'`): `start()` adds `set.botCount` bots at
  `set.botLevel` — FFA: all hostile; team/zone: split so teams are even with the human on Ember; horde: no fill.
  `ar` world: start needs a fresh GPS fix from every human (v1 `needFix`), except solo practice where a missing
  fix just pins the player at the origin. `canStart/why` explain what is missing. Origin = centroid of human fixes.
- Countdown `RULES.countdown` s, or the time to walk apart when two or more real people are in the real world (`startSeconds`, 15.9) (players are placed on spawns in sim, cannot fire), then play for `set.mins`.
  The countdown is seen and heard in full: alone, a countdown frame that stalled (the range being built and first drawn)
  counts as a quarter second on the host, the most the page's own clocks step for one frame; with friends the host keeps
  real time and every client's countdown follows real time too, so after a stalled frame the numbers skip ahead and GO
  never cuts the last one short.
- Fire: token bucket per player from the weapon `gap` (v1 `p.tok`). Validate each claimed hit: victim alive, a foe,
  not spawn-guarded, distance (from host positions) within weapon range x 1.15 (+ GPS accuracy in ar), claimed
  distance roughly consistent, line of sight in sim (`canSee`), at most `pellets` hits. Damage = `dmg` x falloff x
  (head ? weapon `headMul` : 1) x (overcharge ? 1.6 : 1), shield absorbs first. Who comes back has no guard: a shot at them counts at once (only bots hold their fire for `RULES.spawnGuard` seconds, until they fire). A guard (`guardUntil`) is left for the second chance, a wave bot's first second and a perk that is just there; firing ends it.
- Down: victim `alive = false`, respawns after `RULES.respawn` (a bot of a match alone in ar: 3 s, 6.3.1) at `pickSpawn` (sim) or where they stand (ar humans);
  killer +1 tag, streak +1 (victim streak 0), energy +2; assists for anyone who hurt the victim in the last
  `assistWindow` s (+1 energy). No friendly fire. Self-damage from your own explosives: 50%.
- Energy: +1 every `energyEvery` s alive, max `energyMax`; gadgets spend it (`GADGETS[g].cost`).
- Gadgets: `shield` (absorbs `absorb` for `dur`), `flash` and `nade` (arc to the spot within `range`, `flight` then
  `fuse`, then `boom`; flash blinds everyone within `radius` with line of sight for `blind` s — friends half; real world: never its
  thrower, 13.14), `rocket` (flies `speed` m/s along the aim; host ray-casts the wall impact at launch and checks
  proximity 1.4 m to foes each tick, not to a person without a live fix in the real world, 13.14; `boom` on impact
  or `maxT`), `turret` (spot within `range`; shoots the nearest visible foe within `reach`;
  has `hp`, can be shot; expires after `life`), `strike` (spot within `range`; `warn` seconds of siren then `blasts`
  explosions spread over `spreadT`). Blast damage uses `U.blastDmg` with line of sight in sim. Spots must be in the
  yard (sim) / within `AR_RADIUS` of the centre (ar).
- Supply drops: every `RULES.dropEvery` s one drop (`DROPS`, random kind) is called to an `ARENA.drops` spot (sim) or
  near the centre (ar): `drop call` with `eta` 6 s, then `land`; first player within 2 m (ar: 2 m + accuracy) takes it.
- Modes: `ffa` first to `limit` tags or most at time; `team` team tags; `zone` — a zone of radius `zoneR` at
  `ARENA.zones` (ar: near the centre), capture by standing in it uncontested for 4 s, owner scores 1/s, moves every
  `zoneMove` s, first team to `limit`; `horde` — humans are a team, waves of drones (wave n: 2 + n + humans, skill
  rising 1 -> 3) spawn at the edges, 8 s between waves, each human has `lives`, ends when everyone is out
  (`result.waves`), friendly fire off.
- Announcer (`say`): `first` on the first tag, streak lines to the killer, `payback` when you tag your last killer,
  `lead_taken/lead_lost` (ffa: to the player; team: 't1'/'t2'), `one_min`, `ten_sec`, zone and drop and wave lines,
  `strike_in` to players inside the radius whom the strike can hurt (real world: never its caller, 13.14),
  `strike_out` to the caller otherwise, `turret_up` to the owner, `last_life` in horde. `win/lose/draw` are said
  by the client from the result.
- Connection: v1 behaviour — `away` after 15 s without `in`, dropped at 75 s, record kept for rejoin by `pid`. A line that is
  cut keeps its place in a running match for `LINE_KEEP` (20 s, 15.9); who taps Leave (`{t:'bye'}`) is gone at once;
  bots fill nothing automatically online. Host leaving ends the match for everyone (`hostbye`).
- Results: board sorted by score; awards as in section 7.

## 9. Look and feel
- Identity: a night-time training range. Stencil paint on steel and concrete, hazard stripes used sparingly, tight
  corners (`--r: 3px`), no glassy blur cards, no neon gradients, no emoji. Type: `var(--display)` Big Shoulders
  Stencil Display for titles/numbers that shout, `var(--ui)` Barlow Condensed for everything else, `var(--mono)`
  Chivo Mono for readouts (ammo, clock, coordinates). The one loud colour is signal orange `var(--hot)`; hazard yellow
  only for warnings; team colours only mean teams. HUD text must stay readable over a bright camera image
  (dark plate or strong shadow behind every glyph).
- Copy: short, plain, sentence case, active voice. Say "tag" (not kill), "drone" (not bot), "down" for defeated.
  Buttons say what happens ("Start match", "Leave match"). Errors say what to do next.
- Gunfeel is the product: instant response to the trigger, recoil you can see, a clear hit marker and sound within
  the same frame, damage numbers, readable tracers, and enemies that react when hit.

## 10. v1 reference map (vendor/v1-reference.html)
`Net/hostMatch/joinMatch/beat` networking + watchdog · `H, hostHandle, hostStart, hostFire, hostUse, hostDamage,
hostTick, pub, hostDrop, needFix, fresh, okPos` host rules · `resolveVictim, tryFire, useItem, reload` client ·
`S, startCamera, startGps, onOri, startMotion, myFix, myHeading` sensors · `V, startVision, visionTick,
personInSights` person detector (MediaPipe ObjectDetector, lazy import) · `sfx, tone, noise` synth ideas.

## 11. Direction change from the owner (after the first build) — this section overrides anything above it

> "We don't need the box and containers for cover as the real life things will be the cover."

Prism Tag is **real-world laser tag**. The camera is the view, the phone is the blaster, friends join with a code,
and real walls, cars and trees are the cover. Everything virtual that looked like cover is gone.

### 11.1 Worlds
- `ar` is the game. The UI calls it **Real world**. It is the default wherever a phone has a camera and motion
  sensors: `Flow.defaultWorld()`; `Flow.practice()` and `Flow.host()` use it when no world is given.
- `sim` is only the **Training range**: an open, flat, fenced 64 x 44 m range for devices without a camera or motion
  sensors (desktop, in-app previews) and for friends who are not in the same place. It is never the default on a
  phone that can run the camera and nothing in the UI presents it as the main way to play.
- `ARENA.boxes` is empty and stays empty: no containers, crates, barriers, walls, sandbags, towers, plywood — and
  no scenery that looks like any of them, in either world. The perimeter fence is the only solid on the range, so
  `Arena.los/canSee` are true everywhere on it and `findCover` returns null. Tests that relied on the old layout are
  rewritten for the open range.
- The words "Foundry Yard", "yard" (as the arena), "container" and virtual "cover" leave the UI and the comments.

### 11.2 Real cover
The real things around the players are the only cover. Nothing virtual ever stands in for it (11.1).
- **People** (unchanged): the default hit mode `both` = compass + GPS choose which player, and the camera must see a person in the
  sights (`G.pose.seen === true`). `seen === false` = no tag: that is how a real wall protects you. The person
  detector starts automatically (in the lobby, so it is ready at "Go") for every real-world match with more than one
  human. Its state is `G.pose.vision`: 'off' | 'loading' | 'on' | 'failed'. When it cannot run, the lobby and the HUD
  say plainly that tags fall back to compass + GPS and real cover will not block. It looks where the player aims, at two cuts of the picture: 11.2.1.
- **Bots, with "Real cover" on**: a small network on the phone (Depth Anything V2 Small) reads from the camera picture how far the walls, doors and
  sofas are. What the game draws behind them is hidden by them, shots and grenades end on them, a bot behind them sees nobody and is seen by nobody, and a bot who is
  hurt steps behind one when he plays against one person alone. Chapters: 16 how the network runs, 17 the picture, 18 the rules, 19 the metres.
- **Bots, without it** (switched off, not downloaded, a phone that cannot, a host with an older page): the game as it always was. Bots are drawn over the picture, real things do not
  stop them. You beat them by moving, healing and shooting first.
- It is off until the player says yes to the question before the first match, because it is a download of 22 or 26 MB (17.4). Nothing of it runs before.
- When unsure the soldier is shown. No picture and no map of the room leaves the phone or is stored; the three small things that go to the others in the match are in 18.6.

### 11.2.1 Finding a friend from 1 m to 100 m (`src/client/sights.js`, `src/client/vision.js`, `src/client/sensors.js`, `src/render/lock.js`)

What the player notices: a friend at 60 m is found as surely as one across the room and one at 100 m nearly so, without the
scope too; the plate, the lock and the radar stay with them as far as the longest weapon reaches; the crosshair forgives the same small
angle at every distance. A real wall still protects: `G.pose.seen === false` means no tag, as before.

**How small a friend is.** On a 1920 px wide camera picture (66 degrees) a standing person is 254 px tall at 10 m, 85 px
at 30 m, 42 px at 60 m and 25 px at 100 m. The detector (EfficientDet-Lite0, 320 x 320 px in) needs about 30 px of
person in its own input, so what it is shown decides everything.

**What each look shows it.** One look feeds one square around the crosshair, taken from the camera's own pixels:
- `CUTS = [1, 0.2]`: the whole visible height (887 px of a 1080 px picture on an 844 x 390 screen), or a tight cut of a
  fifth of it (177 px, magnified to 320). The old middle cut (0.45) is gone: it was too coarse from 50 m on and showed
  nothing the other two do not.
- Which one is next (`fits`, `better`, `choose`): after a sighting the one that suits that person's size (two looks of
  three); without one, those that suit the distance GPS puts the people to tag at (`expect`: everybody the compass
  points at within 30 degrees plus what GPS cannot tell; both phones' errors added), with a glance at the other cut
  every fourth look, because GPS may be wrong; with nothing known, both in turn. In a Room without GPS (`company` in sights.js, `aim.usual` = 9 m) nobody stands far away: the whole height, and the
  glance at the tight cut every fourth look, which still finds somebody at the end of the garden (a friend at 24 m within 1.6 s). The hand-over is at about 30 m: there a
  person is a tenth of the whole height and half of the tight cut, so nobody falls between the two.
- The size of the detector's input and the model are what they were, and so is the number of looks a second in nearly every place. Only
  where one look asks for the next (below) a slow or hot phone looks more often: 1.6 instead of 1.3 times a second with 250 ms a look and a
  friend at 24 m, 1.1 instead of 0.8 when it is hot. Along a hedge (`lately`) that is over after the first answer.

**The phone is swung round and comes to rest** (`SWUNG`, `REST` in vision.js): when nobody is in the sights, the direction is more than 12 degrees from that of the last look and the phone turns slower than 40 degrees a second, the next look
comes at once, like after a trigger pulled at nobody, at most one every 0.6 s, and it is the widest cut that fits; while the phone is that far from the last look no look is spent on the whole picture. Before, a slow phone waited out its pause
first and every other look went to the tight cut. Measured with the game's own code and made-up people (a Room, a friend 2 m away, a turn of 80 degrees in 0.35 to 0.65 s, 60 turns each; from the dot on his body to his name; the middle one, the
worst tenth): looks of 67 ms 0.20 and 0.42 s before, 0.17 and 0.30 now; 100 ms 0.28 and 0.55, now 0.18 and 0.22; 167 ms 0.78 and 0.88, now 0.27 and 0.30; 250 ms 0.35 and 0.60, now 0.35 and 0.40.

**What counts as a person** (`counts`), by cut and size:

| Where | At once | When a second look shows the same |
|---|---|---|
| whole height | score 0.32 | 0.20 |
| whole height, 0.6 of it or taller (nearer than 5 m: legs, an arm, a back) | 0.25 | 0.15 |
| tight cut, as large as GPS says they must be (within a factor 1.6) | 0.13 | 0.05 |
| tight cut, nothing known about the distance | 0.20 | 0.10 |
| tight cut, but GPS says everybody is at another distance (head and shoulders look further away than they are: for them the line above) | 0.32 | never |
| whole height in the dark (brightness under `DARK` = 38, 13.13), one picture | 0.32 | never |
| whole height in the dark, three to eight pictures laid over each other (`LAID`) | 0.32 | 0.22 |
| ... and there somebody wide who is as tall as the picture, as a dark wall looks, and anybody next to black (under `BLACK` = 6) (`FILLS`) | 0.40 | 0.32 |
| whole height of a picture with next to nothing in it (under `VOID` = 2; one picture) (`SHAPE`) | 0.40 | never |
| tight cut in the dark, as large as GPS says / nothing known (`DUSKY`, `FOG`) | 0.16 / 0.20 | 0.13 |

- In the tight cut a find counts only if it is wholly inside, at most half as tall as the cut and not wider than 1.4
  times its height (0.75 for a faint one). Nearly every false find there is a piece of a wall, a car or a bush that
  runs out of the cut; somebody that large is shown better by the wider cut, which is asked next (`ask`).
- Somebody under the crosshair who is too tall for the tight cut (`fills`: by score, whatever their shape, because near ones come back
  as wide as they are tall) is who I am aiming at: that look says nothing, neither "nobody" nor who is a degree beside them, and the
  whole height comes next (`wanted`). If it shows nobody either (at 20 to 28 m a person can be a little too small for it, `vainAt`), the
  tight cut comes back and decides, and for 2 s no more is asked in that place (`A`; a hedge I pointed at a moment ago says nothing about here).
  Asking and answering are half a look each, so on the worker they follow at once (`soon`), but not again and again in those 2 s: a phone that takes 250 ms a look has somebody 3 to 6 m away
  after a swing within 1.1 s nine times of ten, with the pause between them 1.6 s. There they count (`stands`) when they have the shape of a person and are
  in the cut but for their feet, which are outside it when I aim at the head. An "empty" look from before, on the way to them, is no such
  answer: after a quick sweep the one beside them would get the tag.
- A look that was asked for and shows nobody counts as one that found nobody only when it is the second one in those 2 s, or when it is
  the cut that showed them last (`K.i`): otherwise a friend who has gone behind a hedge I search along could be tagged for a minute. As it is
  they are gone after 1 to 3 s, at worst 4.5 s on a phone that needs 160 ms a look on the page itself and 6.6 s on a hot one with 250 ms.
  (Counting the look that only asks as well ends that sooner, 3 and 3.4 s, but a friend in plain sight then blinks out for up to 0.8 s: not taken.)
- One photo in four of people at 2 to 5 m shows the tight cut nobody, or somebody faint. While the whole height has just shown somebody under the
  crosshair who is too tall for the tight cut (`held`), whoever is much smaller in it stands behind them: nobody's sighting, and the look counts as
  one that found nobody, so a wall between us ends it as soon as ever. Not so whoever is under the crosshair itself: then the near one has left. Without it the tag jumped to and fro between the two, half of the time each.
- Whoever the crosshair is on comes before somebody it is only close to, whatever the scores.
- A look that shows only somebody beside the crosshair does not say that who I am on has gone: a friend 28 to 60 m away is often too small for the whole
  height, which shows the team-mate 6 m away instead. The cut that showed them comes next. Without it the friend blinked out up to 15 times a minute
  on phones that need 100 ms a look; it costs 0.1 s at a wall, and 0.2 s when I swing from the far one to the near one.
- `looksTo`: a person who looks much further away than any opponent can be (GPS, both errors added) is a stranger, and nobody.
  Otherwise a walker 100 m off would open the wall a friend stands behind, eight metres away. How much is "much" depends on what the box
  shows (`partOf`, by its width / height): all of somebody (0.5 or less; whole people measure 0.3 to 0.55) looks at most 1.6 times
  further away than they are, head and shoulders over a wall (0.75) up to 4 times, a head alone (1.05 and more) up to 6.9 times, from the
  waist up in between. One factor for all of them would multiply the error of GPS too: with two phones that are ten metres wrong everybody up to
  110 m counted. At least 12 m are allowed for GPS. Measured with real photos, opponents up to 28 m away and the walker further on:
  the wall is open 34, 23 and 12 % of the time with the walker at 60, 80 and 100 m, before all this 75, 51 and 29 %.
  When one of the two phones has no position, nothing tells a stranger from the only opponent, not even the direction, and the camera is believed:
  that finds a friend at 100 m without GPS (92 % instead of 35), and by the same looks a stranger 100 m off in the sights counts as the only opponent,
  wherever that one is, 89 % of the time instead of 32. With both phones +-15 m the walls are open 91 % of the time instead of 72 with a walker at
  60 m, and 49 instead of 52 at 80 m; with both at 3 to 5 m it is 0 to 1 instead of 23. The owner asked for 1 m to 100 m, so finding comes first
  (a hard limit of 75 m without GPS was measured: it takes the same half of the finds from the friend at 100 m).
- The second look (`again`): one of the two looks before showed a box of about the same size (factor 1.6) in the same
  direction of the world (within 0.7 of half its height), at most 3 s ago. By looks, not by the clock, so a slow or
  warm phone has it as well. Twelve finds are remembered (directions and sizes, no picture).
- In the dark a single picture is noise, and nearly all of what the detector sees in it by mistake fills the whole height; the tight cut shows next to
  nothing there (0 to 1 % of its looks at empty places reach 0.16), so it may believe small finds.
  The light of the place is read from the whole height only, or from the whole picture (the renderer's sample) when the last such look is 2.5 s old: a tight cut on a hedge or a dark coat would switch the camera's speed and
  say "too dark" by day. Of the whole picture only the middle half counts (`middle`), which is what the whole height shows, and a sample counts only when
  about a second has gone since the last one, whoever took it: one black picture after coming back is no evening. The tight cut's own brightness counts where the place itself is dim (`DUSK` = 70: a street lamp in a black street).

**What a sighting means between two looks.** It is a direction in the world (`rayOut`, `rayIn`), not a place on the
screen. The box is laid on the picture as the phone points now, although the answer is a few frames old; somebody seen
beside the crosshair counts the moment it comes to them (for 0.4 s); once the phone has been off them for 0.25 s the next
look that finds nobody ends it. Otherwise it takes two looks without them, half a second after the last find.
One look is enough (`gone`) when it shows that same person beside the crosshair, or when half a second has passed and nothing at all is left where the same cut
showed them clearly (score 0.5): a slow phone looks every 0.8 s, and who had stepped behind a wall was tagged there for up to 1.8 s.
- Somebody who was tall in the scope is small when it comes down (a bolt rifle does that after every shot): after one look at the whole height
  without them the tight cut has its turn before anybody says "nobody", if they would fit it.
- A strong scope at arm's length shows nothing but cloth, in which the detector finds nobody. While the person was seen
  a moment ago, the phone has not turned away and they must be 2.5 times as tall as the picture, "nobody" does not count
  for 1.2 s.

**Everybody else in the picture** (`src/client/crowd.js`, `Vision.others`, `G.pose.others`). vision.js follows one person, the one in the sights. Whoever else the looks show is followed too, up to six, each as a
direction in the world with a number of their own (the same numbers as `box.id`), a live `body`, `away`, `at` and `miss`; no name: that is stands.js (13.20). Nothing about shots is decided here.
- The nearest box belongs to the nearest track (0.45 m and 2.2 m/s beside the old place, at most 1.45 times larger or smaller). Where another answer is nearly as good (`DOUBT`, 0.4 m) nobody keeps a number: after
  two people have crossed, neither has the number of the other. Two looks with their place in them and nobody there, or 2.5 s, end a track.
- Whoever is under the dot has the number vision.js gives them, and nothing that is followed beside the dot changes it: whoever comes under it gets a new one, also somebody the looks have followed all the time (a first name may have
  been a guess, and shots do not go by an old one), and when somebody walks past, it stays with whom my dot goes on following. The track is the same one, so a mark stays on them. Only when somebody else who is seen in the same look, a good step
  away (`APART`, 1.5 m), has that number already, they are two and it is another one. (Both other ways were tried and played: giving them back the old number, up to 4 points fewer shots on the right friend where a passer-by stood in the place of the
  one who is out; a new one whenever two had crossed, and somebody who is out lost OUT to the red plate of the friend they walked past.)
- The finder shows only the nearer one of two who stand in line. So when a track has just left the place where somebody stood (`HOME`, 0.45 m, not longer than 2 s ago) and somebody new is seen there, the track has gone off with whoever
  walked past: the number and the mark stay with the one who stands there.
- `late`: no look has confirmed the place for 0.5 s, or on a slow phone for 1.8 times as long as a look takes to come round there (in the square and beside it these are two rhythms, `BEAT`), at most 1.8 s for somebody who stood and 1 s for somebody who walked. After a look that has their
  place and does not show them it is 0.5 s everywhere.
- Whoever carries a mark walks on between two looks for 0.5 s at most (`BRIEF`; anybody else 1.1 s), and on a phone whose looks take more than 150 ms and that is not warm, the pause after a look is as long as the look, not twice as long.
- **A look at the whole picture** (`wide`, `wideGap` in vision.js): the square of a look at the whole height shows 390 of 844 px. Whoever stands beside it is found too: the pause between two looks at the crosshair is used for one of the
  whole width (letterboxed, only on the worker, not on a hot phone, not in the dark), which decides nothing about who is in the sights. A look at the crosshair waits no longer for it: it is only sent when its answer is back
  before the next one is due. How often: every 0.25 s for somebody beside the square who is out and carries a mark (`keep`); every 0.5 s otherwise; every second on a warm phone, and on one whose looks take longer than 120 ms as soon as it follows
  somebody; every 1.8 s while as many people as play (`aim.folk`) stand in the square. It finds people up to about 11 m away; further off only the square does.
  Measured with the game's own code and made-up people (67 and 167 ms a look): a friend who walks up and stops 24 degrees beside the dot was never followed and now is after 0.1 to 0.6 s; of everybody in the picture the finder knows, with two
  friends, 84 and 75 % before, 94 and 85 % now; three 76 and 67, now 92 and 81; five 65 and 58, now 90 and 78. What it costs: the finder is at work 29 to 33 % of the time before, whatever the phone. Now with one friend in front of me 33 % (67 ms) and
  40 to 42 % (167 ms), with three 41 and 47 to 48 %, and a warm phone 26 to 30 % instead of 22 to 23 %. The time between two looks at the crosshair is the same to a frame.

**The aim.** The crosshair may be `SLACK` = 12 px of an 844 px wide screen beside a person: about one degree in the hand,
the same on the glass at 1 m and at 100 m, for both sides alike. A scope magnifies the person, not the slack, so out
there it forgives less the more it magnifies. (Before, the slack was a share of the cut that happened to be looked at.)

**Pictures laid over each other** (`gather`, `layOver` in vision.js). Under `DIM` = 50 the page keeps the last four pictures of the cut (at 30 a second; eight where the camera gives 60, each with half the light),
under `NIGHT` = 22 eight, in small canvases that never leave the page; a look lays them over each other, each moved by what the phone has
turned since and by what the person in the sights has walked. What is there stays, the noise is another one each time, and the sum is as bright as an
evening (`BRIGHT` = 85). Under a street lamp a phone that turns gets one picture instead, or whoever walks would be smeared. Very dark, somebody 1.5 to 7 m away is found
in 91 looks of 100 instead of 58, at under a quarter of the false finds. A lamp that shines into the lens does not count as light (`unlamped`: the median,
when a few bright pixels make the mean), or whoever holds it stays black. Under `VOID` = 2 nothing is laid: what a lifted picture shows then are the steps
of the camera's own numbers, and they look like people (a cat and a dog scored 0.6 there, and at most 0.13 between 6 and 30).

**The body between two looks** (`K`, `keep`, `bodyNow`). One sighting of any part gives the whole standing or crouching body as directions of the world:
where the picture or the cut ends the body goes on (`bodyOf` in crowd.js, one formula for the one in the sights and for everybody else). Once all of somebody was to be seen, how wide they are and how far their hair is
above the phone that looks is known and tells the distance when they come near. Of somebody whom no look has shown whole it is what people measure as a rule (0.57 m wide, hair 0.25 m above the phone), each answer
counted for as much as it can be trusted, together with where they were at the look before. Before, the width alone said it, for 0.5 m of width: a friend in stride (0.6 to 0.9 m wide) 3 m away with their feet below the picture was
taken for one at 2 m, and stripes and outline lay 0.4 m too low. With 20,000 made-up people of 1.55 to 1.9 m each, sensors a degree and the phone's height 8 cm wrong, the distance is right within a metre in stride at 2 to 3 m
in 98 of 100 (before 77), at 3 to 3.5 m in 82 (42); standing in 99 or more (before 97 or more); the middle of the body is 0.25 m off half of the time in stride (0.43), 0.07 m standing (0.10). A child's hair is below the phone, and a phone that has the
horizon six degrees wrong sees it there too: hair on the other side of the horizon than it should be says nothing, and nobody is nearer than their width allows. (Without that a child 2 m away was taken for one at 0.4 m, and
OUT was seen on them for 77 % of the time it should be there, with it for 97 %, as before.) It walks on between looks (at most
1.1 s), and glides to where the next look shows it. A camera's picture is a little older than the direction the phone says it points in (`BEHIND`: up to 0.12 s, nobody knows how much), or a hair newer (`AHEAD`: 0.06 s, where the sensors speak 30 times a second), so
while I swing away somebody who stands seems to run with me: as long as what the phone has turned in that time explains it (`spun`, `lag`) they stand, and stay where the calmer
look had them. Before, the plate, the light and the OUT sign ran on past them (played with made-up people 5 m away, swings of 20 degrees, a camera 0.05 / 0.1 s behind: up to 44 / 78 degrees
beside them; now at most 5 / 8, half of the time 0). Somebody who walks or runs is followed as before. And what lies
between two friends is no walk: when the look after a swing shows somebody where nobody was expected (`leap`), they go on from there only if the phone goes on turning after them just as
fast, or a second look says the same, and faster than 4 m a second (`DASH`) only then. Before, everything that stands on a friend ran up to 50 degrees past the second one until the next look.
What stands on the first friend never goes over to the second: their old place is looked for where a picture taken in a swing may show it (`blur` in `place`); a look that shows only somebody
else, while the place of the one I am on is under the crosshair, is a miss and changes nothing; when it is not under it any more, the sighting ends with that look (`judge`). Of 1,728 made-up
swings from one friend to another (3 to 6 m, 20 to 35 degrees apart, looks of 50 to 300 ms) the second carried the number of the first in 214 at some moment, now in none.
A slow phone looks once a second, and the finder misses many a person whom the edge of the picture cuts. So whoever is under the crosshair after a turn gets a number of their own when they are
more than a stride (0.6 m, or a slow walk since the last look) beside a place that is not in the picture any more, or about a metre (or a run) beside one that is half in it, where nobody was found.
Of 8,640 swings (3 to 9 m, 16 to 40 degrees, looks of 50 to 500 ms, people at the edge never found) 1,027 went wrong before, now 143, nearly all of them where the sensors lag behind the picture.
The crosshair is on them when it is on that body. By day it is never larger than what a look has shown whole, so it
does not reach behind the edge of a wall.

**A shot is judged by the picture of its own moment** (`leaveOpen`, `judgeOpen` in client.js). The detector's answer comes 40 to 250 ms after its picture and a slow phone
looks less than twice a second. A shot that finds nobody while the detector is on therefore stays open for 0.6 s, and it asks for a look at once (`aim.shot`). When a picture taken within
0.3 s of it shows somebody where the shot went (`G.pose.found`, plus a step they may have walked), it counts after all, once, for the pellets it had left: hit
sound, number and damage come that little later (`{t:'late'}`); in the count of shots and hits it stays one shot and at most one hit. If the looks show nobody it was a wall. As long as nothing is known (`seen === null`, detector on) a shot no longer
goes by GPS at once: it did, for the first half a second after every quick turn, and that was most of the tags of somebody who was not there. GPS decides
only when no answer comes within 0.6 s, when the detector does not run, or when it has been pitch black for 20 s (13.13).

**Who gets the tag** (`Client.resolveVictim`). When the camera shows somebody, the best match does (`whoIsIt`, `matchOf` in sights.js): how well do distance by size, compass and
GPS put each opponent there, all errors counted for what they are; whoever got the tag while the camera stayed on the same person (`box.id`) keeps it; a team-mate
gets the shot to themselves only when they fit much better. When the camera is on another person than a moment ago, whoever was just hit is less likely
to be them, unless they stand where they were hit, an arm and a slow walk to either side (`holds` in sights.js; it is forgotten after 4 s): I swung from one friend to
the one beside them. That chooses between opponents only and speaks for no team-mate: without positions a look at my team-mate takes them for the last opponent, and for some seconds the real one,
beside them, got no shot (teams, one opponent left, half a second on my team-mate before, simulated: 0 % of the shots of the next second counted in a room without GPS and 25 % with 15 m, now 100 and 97 %; straight at
them 100 and 96 %). The price: whoever swings from the last opponent to a team-mate and goes on shooting tags that opponent, as before anything was remembered. In a room the phones still cannot say which of two friends who stand together is which, but the two get their own shots. Somebody nobody's phone puts there (`MISFIT`) is a passer-by. In a room GPS says nothing about who is where, and
refusing whoever is not "that way" lost every fifth shot among three players and more. Many a phone says "5 m" and is 15 m wrong: in the Room no phone is believed to be
more exact than 25 m, in the Yard than 8 m (`FLOOR`), and whoever goes on shooting at the same person for a second after a refusal (`meant`: at least the third shot)
gets the best match who is no more than twice as far off as the phones say. Shots at somebody whom everybody's phone puts behind me stay refused. Without the detector, in a duel nearer than GPS can tell,
the compasses decide: they point at me while I point at them (within 45 degrees). `size`: how far away the person in the
sights is by their size in the picture (`G.pose.box.m`, 0 = cannot tell; then `box.away`, a good guess), and `part`: how much of a piece of them the box shows
(`G.pose.box.part`). An opponent who is nearer than somebody of that size can be (`looksTo`, for each opponent by their own
distance and GPS error) cannot be them, not even at point blank: one opponent 70 m away and off to the side must not let a walker open the wall
another one stands behind. `seen === false` is still the first question asked and still means nobody. A shot at somebody who is out is nobody's, however few are left, and one that is judged late as well: `Who` in
stands.js says whether it is them, with these same sums (13.20). The host believes the distance the camera saw as far as
both phones' GPS errors allow it (`claimDist`): a blast across the room is a whole blast.

**Camera only, several opponents** (`set.hit: 'cam'`, every Room; `facing` in sights.js, `aimsAt` in client.js). No phone says where it is there, and before, the opponent with the least health got every shot. Now the same sum is used with what
there is: where their phone points and where mine does. Whoever aims at me points their phone at me; an opponent does so at about every third moment (`AIMS`), nearly always for a second or two after they have hit me, hardly when they have just
hit somebody else (`AIMED` = 3 s, from `dmg` events). Nothing tells them apart (no compass): the one with the least health, as before. The name of a moment ago counts for little (`KEEPS`). With one opponent left the person in the sights is
them, as before. **The plate says no name while two fit about as well** (`q.lead` under `CLEAR`, also the gap to a team-mate; a name that stands goes at half of that, so it does not blink): `Lock.vague` for the plate over them,
`G.self.target.vague` for the line under the dot; the health bar stays, and the shot goes to the more likely one. In a duel, where only one of us can be meant, his name is always said: also while the finder follows him as two for a moment and the other of the two has the name (made-up duels in a Room, his name there while the dot is on him, without this rule -> with it: 96.4 -> 98.4 % with looks of 100 ms, 86.8 -> 96.8 % with 300 ms, 79.6 -> 98.3 % while he runs). Compasses alone do not name a friend for sure: most of the people I look at are not aiming at me.
  That is the rule where the finder gives nobody a number. With one, which is nearly always, `nameOf` says whether there is a name (below, "Who is this?").
Tests: `test/unit/rightname.test.mjs`.

**The clothes** (`src/client/outfit.js`, `src/client/dress.js`; the roll call: 15.3). The phones alone do not tell five friends apart, and whoever turns his back points his phone at nobody. Clothes stay with whoever wears them. When a look of the
finder has found a body, and only then, vision.js (`tops`) draws the chest and the legs (`partsOf`: the chest from 35 to 50 % of the body under the hair, the legs from 56 to 84 %) into the small canvas that reads the brightness, four by six dots each, and reads them
once: the first four looks at somebody, then two a second. Nothing is read of somebody whom the edge of the look cuts through. Never the face: of a piece of somebody over a wall (`part` > 0: wider than half his height) nothing is read at all, for a head alone has the same shape as head and shoulders further away; and where a wall hides less, so that the box looks like all of somebody further
away, the chest begins low enough to be under the chin all the same (painted figures of 1.7 and 1.35 m in `outfit.test.mjs`, a wall at every 2 cm: no dot on a face). Nearer than about 1.3 m the chest is under the foot of the picture, and nothing is read. The legs are read only of somebody narrower than `NARROW` of his height: behind a table his belt would stand where the knees are, and he would be taken for somebody else. `readCloth` makes eleven numbers of the dots: how red, how blue and how light the chest is, how much that varies, whether it is lighter above
than below, the same for the legs, and how much lighter the chest is than the legs. The dots are painted over at once. No face, no shape of a body, no picture; the numbers are never stored and go nowhere, but for a roll call to the phones in the same match.
- **Where the phone also knows how they stand** (11.2.4, "Their clothes") it goes by shoulders and hips instead of these shares of a box, and nothing is read of anybody whose shoulders are not seen.
- **Outfits** (`Outfits.look`). Looks that are alike are one outfit, whoever wears it (`NEW`, `ALIKE`, in units of how much one person differs from sun to shade to lamp light, measured on 98 people in free photographs). At most twelve are kept. An outfit belongs to the
  light it was seen in: once it has become dark (13.13) new ones are learnt.
  **The top speaks for itself** (`TOP` in `apart`). Two friends in the same jeans differ in the top alone, and where that is one plain colour against another only two of the eleven numbers say so: red and blue, or black and white, were 1.66 apart, under the 1.7 of `NEW`, so both went into one outfit, and whoever of them was learnt first lent the other one his name; without a roll call
  the only opponent could pass for a team-mate. Now the distance is the mean of all eleven or 0.6 of what the top alone says, whichever is more: the five numbers of the chest, and how much lighter it is than the legs, which no exposure changes. Two of them far off make 2.16, one alone 1.08. With the numbers of the 98 photographs (two looks; under `NEW`, before -> now): the same person in another light 95.3 -> 94.9 %,
  another top over the same trousers 48.0 -> 35.2 %, anybody else 17.5 -> 16.4 %. Whole matches with them (60 to 80 of 60 s a row, same dice, finder 100 ms a look), tags on the right person. All in the same trousers: no roll call, 2 and 3 friends 86.0 -> 87.1 %, 5 friends 51.6 -> 52.8 (no more than chance), after a roll call 91.4 -> 92.4 and 74.7 -> 76.4; on the phone of a friend, at the one who held the roll call and whom nobody called,
  with three others 69.5 -> 75.2 in a Room and 73.2 -> 78.2 in a Yard; the name over an opponent in teams of two against one, two against two and three against two without a roll call, 2.5 to 7.2 points more often right. Everybody in his own clothes, 2 and 3 friends: 88.8 -> 89.0 without a roll call, 95.4 -> 95.3 after one; 5 friends 57.8 -> 58.5 and 87.7 -> 87.5. Duels, passers-by and white marks on friends: the same. Two dark tops, or a grey and a white one, over the same trousers are still one outfit.
- **What the phones say** (`dress`, `tell`). At every look, for everybody in it, not only for the one under the dot: how well does each of us fit, by compass and by GPS? That is added up for the outfit, not for the number of the track, which is gone when two cross. Two seconds of looking are
  not twice as good as one (`TAU`): a compass that is wrong stays wrong. An outfit looked at a few times counts half (`HEARD`). GPS is wrong in the same way for minutes and says no more than `CAP_GPS`. What compasses said is forgotten in a minute (`FADE`).
- **Names are given out together** (`names`): every way to give one name to each outfit is weighed; an outfit can be nobody's (`NOBODY`), and a name can have a second one (`AGAIN`: his back, another light). So whoever held the roll call, and was not called himself, is known on
  all other phones: he is the one who is left.
- **A roll call says it at once** (`call`, `named`; `TOLD`): this outfit is Ben's. It goes on learning after that: a track that looks different from one moment to the next (he has turned round, the sun has gone) keeps its name for the new outfit, and what was called wrong is
  outweighed by the phones after some time, or put right by a new roll call, whose numbers take the place of the old ones for the same light.
  The wrong one stood under the dot, and two go by each other's names: where the phones say of *both* that they are the other one (`EACH` against each, `SWAP` against both together), the two names of the roll call change round on that phone (`doubt`). Measured (12 matches of 120 s, two friends, the names the wrong way round from the start; names right
  / wrong in 100, in the first 20 s, from 20 to 40 s, after 100 s), before > now: Room 7 / 84, 24 / 61, 45 / 46 > 22 / 71, 59 / 36, 75 / 20; Yard 15 / 77, 40 / 52, 53 / 38 > 29 / 67, 63 / 36, 70 / 25. Of 520 names that had been called right (2, 3 and 5 friends, 120 s) none changed.
- **Two in the same clothes** (two black hoodies). Clothes tell the two from everybody else and never one from the other. After a roll call that is known at once (`same`: their numbers are less than `TWIN` apart): both get the same share of every outfit, a name needs as much of a lead as without a roll call, and "he stands over there in it" is not said of
  either, for it may be the other one. Without one it is noticed when one look shows two people in one outfit, or the same outfit turns up further off than anybody runs in that time (`stands`: 1 m and 4 m a second): twice, then the two likeliest names of that outfit weigh the same (`shared`), and it takes two names out of the list; not where a roll call has shown it and named everybody: then the second one is a stranger in nearly the same clothes. Before that it is learnt like any other.
  Measured (`clothes.test.mjs`, 30 matches of 50 s, same dice), tags on the wrong one in 100, by the phones alone > before this > now, learnt and after a roll call: Room, two friends 13 > 24 and 22 > 16 and 14; Room, three 25 > 31 and 21 > 27 and 15; Yard, two 17 > 27 and 24 > 18 and 18; Yard, three 20 > 27 and 18 > 18 and 9. With different clothes nothing changes.
- **What it does to a name** (`wears`): in the sum of sights.js it is one more weight, from -3.2 to 1.4. The surer the clothes are, the less it matters where a phone says somebody stands (`blur`: up to 60 m of doubt), so that a compass 35 degrees off and a GPS 18 m off
  take no name away that was sure. Nothing read: 0, and all is as it was. stands.js uses the same weight (13.20).
- **Two of us: nothing is asked.** With one opponent left, the person in the sights is him, as before. What the phone learns by itself is one thing: what he wears. **A stranger** costs my friend nothing once he has the white mark of somebody who does not play ("None of us", below), and not before: whoever is red can be tagged, for a
  friend who comes back with his back to me can look more unlike himself than many a stranger does (an open dark jacket over a light shirt: 2.4, where somebody else begins at 2), and a shot at the real friend must never feel refused. Whoever goes on shooting at the same person (at least the third shot and a second, `meant`) means it: it counts, and these clothes are his from then
  on (`admit`). Measured (`clothes.test.mjs`): he was hidden for 3 s and comes out with his back to me and his phone pointing away: 0 of 100 shots refused from the second second on, 57 to 75 in that second when two looks at other clothes were enough. The price: a stranger who stands there alone gets my friend's tags for about two and a half seconds, then half of them, and from one second of shooting on nearly all.
- **Who is this?** One answer, `nameOf(o)` in dress.js, for everybody in the picture (`G.pose.others`), and everything goes by it: the mark round them (13.10), the plate and the name under the dot, the shot, and where a friend is said to stand (`guess` and `known` in
  whereis.js). So nobody has two names and nobody's name stands on two people. At each look it adds up once, for every one of us, whoever is out too: compass, GPS and size, a tie of two phones (13.25), the clothes, how the names fit all who are in the picture (`together`), and whom I have
  had in my sights under a name that was no guess (`before`). A name is said when it fits better than the next one by 0.8 (`LEAD`); by 0.3 more for every friend above two where no phone says its place (`MORE`: a room, before a roll call, where only compasses have said who wears what); by 0.6 after a roll call (`CALLED`).
  It stays with the number of the track until another one fits better by 0.4 (`LET_GO`) or has it clearly; where two claim it whoever had it keeps it, unless the other fits better by 1. Is nobody sure, the shot goes to the likeliest opponent as before, and no name is said. While the dot has left the person of the last look, and no look has shown
  the next one, no name is said either.
  Measured with the matches of the table below (12 of 30 s; before: marks, plate and shots each with sums of their own), at every look at everybody in the picture, in 100: plate and mark of one person said two names 1 to 8 times, now never; wrong names on marks, Room with 2, 3, 5 friends 1.0, 4.4, 14.7 > 1.1, 3.9, 6.3, Yard 3 4.9 > 5.4, Field 3
  8.6 > 6.2, after a roll call 0.1 to 2.2; wrong names on the plate, Yard 3 12.9 > 5.1, Field 3 14.5 > 5.4, after a roll call 1.2 to 5.9 > 0.1 to 2.3. Tags on the right person (12 matches of 40 s): the same in the Room, Yard 3 74 > 79, after a roll call 92 > 95. The price: with five friends in a Room and no roll call a name is said less often (marks 20 > 13, plate 34 > 16).
  Tests: `clothes.test.mjs` ("one answer").
- **None of us** (`none` in dress.js, `odd`): somebody who walks by or watches gets a thin white mark without a name, no shot at him counts, and the words on the screen do not take him for an opponent. In doubt he is an opponent, for a friend without his red mark is worse. Two things say it. *Everybody who is still in is seen somewhere else in
  the same look*, by his clothes (`elsewhere`), and this one looks like none of them: two looks over 0.6 s. The tie of our phones alone does not say it: one that is wrong stands on whoever walks by, and would make a stranger of my real friend. Or *everybody's clothes are known for sure and he wears none of them*, and looks clearly unlike them (`OTHER`, or `NEW` from what a roll call has shown; by the chest alone `CHEST_ONLY` more; and `CLEARLY` on top), since it may be my friend's back: three looks over 1.5 s. Never somebody who stands
  where a tie has a friend, and never somebody who was tagged under a name and has been followed since: he is out, and that is what stands there (and whoever shoots on at him after a roll call does not make him somebody else, as he can where the name was learnt: `Who.refused`). A look that cannot tell (my friend's phone points at me and the look does not show him) changes nothing for 3 s (`DOUBT`); one that says it may be him ends it at once. Shooting on at him makes him my friend only while my friend is not seen somewhere else. What a compass says for a stranger while my friend, known by
  his clothes, stands somewhere else in the same look is not learnt for those clothes.
  Measured (12 made-up matches each, white marks without a name on the stranger, before > now): a duel, both in the picture, three seconds after he came: 0 > 96 in 100; he alone in the picture: 0 > 75, the others kept my friend's name; I go on shooting at him with my friend in the picture: 0 > 100; three friends and a fourth person: 5 > 70, the
  others wear nearly what one of us wears. My friends had their red mark in 100 of 100 looks in all of these, also when they came back in a slightly different outfit. The made-up people look the same from behind: a friend who looks quite different from behind, comes back like that, alone, with his phone pointing away, can have a white mark until he turns or is shot at for a second. Tests: `clothes.test.mjs`, `test/e2e/hud.cjs`.
  What a friend wore at the roll call outranks whatever has been learnt since (`rather` in outfit.js): where the look shows him over there in it, the one under the dot is not him, gets neither his name nor a shot for him, also when I insist (`isBeside` in dress.js),
  and nothing is learnt of it for him. "Over there" is the same look, or, for clothes of a roll call, one up to `BOTH` ago while the looks have been following this one without a doubt (`since` in crowd.js). Clothes that were learnt by themselves refuse no shot like that: in a duel with two passers-by about they had been learnt from the wrong one in one match of four,
  and up to 58 of 100 shots at my friend went for nothing. Now (20 matches of 90 s each, Yard, Room and Field, ties on and off) 99.9 to 100 of 100 count, and never more than 11 in a row do not. Nobody of us is also whoever each of us either stands beside or is ruled out for by his clothes. After a roll call an outfit is his when that has shown it or I have insisted on it (`his` in outfit.js), never by compasses alone: whoever stood beside him for a while got his name that way. Measured (`clothes.test.mjs`): with two friends and somebody else in one picture 6 of 100 shots at him cost a friend something, 65 before; the shots at friends are as good as before.
  **Whoever walks by takes nobody's shots away** (`wearsIt` in dress.js). Somebody who looks a little like my friend wears his clothes too, as far as the looks can tell, and so my friend was "over there" while the dot stood on him. Now he is not when the one under the dot fits the roll call better, or hardly worse (`HARDLY`, 0.4). How far somebody is from the roll call (`off` in
  outfit.js) goes by the numbers the roll call itself has said, not by the outfit as it has gone on since: whoever walks by in nearly the same clothes drew that towards himself. One look is enough for that question; before, somebody of whom there was one look only, in a new light, was "clearly unlike". Measured in whole matches (160 duels of 30 s each after a roll call, 8 m, looks of 67 ms with points, the dot always on my friend;
  shots that count): one who walks by in any clothes 96.9 -> 99.8 of 100, my friend dodges 96.3 -> 99.6, two who walk by 93.3 -> 99.7; one who walks by in clothes 0.6 to 1.2 from my friend's 20.5 -> 98.0. With the dot on the one who walks by, on purpose, 11.5 -> 9.1 of 100 shots cost my friend something, in nearly the same clothes 12.9 -> 18.7. Two and three friends, with somebody else and without: the same as before, within 0.3.
  What is left: the light on my friend changes so much after the roll call (more than about 2.4 away from it) that the one beside him looks more like it. Then his shots count for nobody until the light changes again, up to 71 in a row. To let whoever shoots on for a second have his way there would give 0.1 to 0.4 of 100 shots more, and 76 instead of 11 of 100 shots at the one who walks by would cost my friend something: tried and left out.
- **Cost**: under 0.02 ms for a look and as much for what the phones say, about two a second for each person (desk machine); nothing between looks, nothing allocated once everybody has been seen. Reading the 48 dots back is part of the same look.
- **How good is it?** Whole matches played in numbers by the game's own code (finder 100 ms a look, compass 15 degrees and GPS 6 m wrong, trembling hands, people who walk, turn and hide), with the numbers of real photographs of 98 people in sun and shade
  for the clothes; 24 matches of 60 s. Names right / wrong over the person under the dot, and tags on the right / a wrong person, in 100:

  | place, opponents | names before | tags before | names, learnt by itself | tags | names after a roll call | tags |
  |---|---|---|---|---|---|---|
  | Room, 2 | 62 / 11 | 85 / 13 | 79 / 12 | 90 / 11 | 87 / 9 | 94 / 6 |
  | Room, 3 | 50 / 12 | 75 / 23 | 59 / 18 | 78 / 22 | 84 / 11 | 93 / 8 |
  | Room, 5 | 28 / 22 | 56 / 42 | 19 / 12 | 56 / 44 | 77 / 12 | 85 / 15 |
  | Yard, 2 | 79 / 17 | 83 / 17 | 83 / 8 | 92 / 7 | 90 / 7 | 96 / 3 |
  | Yard, 3 | 61 / 32 | 65 / 35 | 67 / 15 | 78 / 22 | 90 / 6 | 96 / 4 |
  | Yard, 5 | 53 / 39 | 57 / 42 | 46 / 23 | 60 / 39 | 86 / 7 | 92 / 8 |
  | Field, 2 | 88 / 8 | 91 / 6 | 90 / 5 | 95 / 3 | 92 / 4 | 97 / 2 |
  | Field, 3 | 83 / 12 | 88 / 10 | 80 / 9 | 88 / 10 | 92 / 4 | 97 / 2 |
  | Field, 5 | 77 / 18 | 80 / 17 | 69 / 16 | 77 / 21 | 92 / 5 | 96 / 4 |

  (The two columns "before" are older and were played with other dice: a point or two up or down says nothing.) With the same dice, `nameOf` against the separate sums it took the place of: fewer wrong names in all 18 cases (Yard 5 42 > 23, Yard 3 26 > 15, Room 5 27 > 12; after a roll call 7 to 15 > 4 to 12), tags on the right person the same or up to 4 more;
  names said less often where nobody has held a roll call (Room 5 38 > 19 right ones).
  The next three paragraphs were measured before that and not again.
  Learnt by itself from the 20th second on: Room 82 / 10, 69 / 14 and 40 / 26 (names), 94 / 6, 82 / 17 and 59 / 41 (tags). In the first seconds of a match with five opponents it is no better than it was.
  The bad moments in a Room (60 each; names right before, by itself, after a roll call): a friend turns his back 0, 50, 97; two cross 6, 11, 99; my compass 35 degrees off and every GPS 18 m wrong, three opponents 27, 33, 98. In the Yard 89, 85, 100; 59, 59, 99; 31, 37, 94.
  Two against two with the dot on my team-mate: an opponent is hit in the Room in 97, 73, 28 of 100 shots, in the Yard 42, 26, 7, on the Field 11, 12, 2. A duel: name and tag 100, also when the friend puts on other clothes; a stranger in the sights: above, "Two of us". From under the dot to the name nothing takes longer than before (0.1 to 0.8 s, the same in every row).
- **Not known**: no real phone and no real friends have been part of these numbers. The clothes come from photographs, each person read a few times in different light; a phone's own changes of exposure and white balance while it turns are not in them.
Tests: `test/unit/outfit.test.mjs`, `test/unit/clothes.test.mjs` (whole matches, with made-up clothes: `clothmatch.mjs`).

**Two people or more in the picture: named together** (`together` in sights.js, `besideOf` in client.js). My own GPS and my compass are wrong by the same for everybody I see, so who stands left of whom, and who is nearer, says
more about the names than where each phone puts one of them alone. The look that shows whoever is under the dot shows others too (`G.pose.others`, 11.2.1: the two nearest to them, seen within 0.4 s, not missed since). Every way to give
out the names is weighed as a whole: direction by compass, distance by size, everybody's GPS; the error I share (metres east and south, degrees of the compass) is taken out of the sum. Whoever is out still stands there and can be one
of the others, never the one who is hit; so can a team-mate; and one of them may be nobody we know. What is left is how likely it is each opponent under the dot, and from there on all goes as above (`holds`, `MATE`, `MISFIT`). With
nobody beside them, without a position or a compass, it is the same number as before. Up to three people, eight players: 0.06 ms on a desk machine, asked for at most eight times a second and at a shot.
Measured with made-up people in a row, 1.3 to 8 m apart (119 scenes of 100 matches; the real rules, finder errors, no real phone), live against this: shots at somebody who is in that count for them 59 > 63 %, for another one 14.2 > 13.9 %;
in teams 65 > 74 % and 7.7 > 7.0 %; everybody 1.3 m apart, outside, 54 > 60 % (two friends and no teams 55 > 58 %); 8 m apart nothing changes, in a room little. In no scene fewer right shots beyond chance (the ones that looked worse were played 300 to 1200 times more).
What it does not do: with the dot on my team-mate the opponent right beside them is still tagged as often as before (about two shots in five at 1.3 m, outside): I pull the trigger at opponents (`MATE`).

**Two phones that have seen each other** (13.25): as soon as the turn between them is known to 6 degrees, `o.tie` says where he stands from me without compass and GPS, and that is what his name is measured by (`tieOf` in sights.js; here, in `together`, in
`guess` of whereis.js and for who is out, stands.js). It is never the only word: what GPS and compass say stays in it with 3 %, and of the two misfits the smaller one counts, so that a wrong tie alone keeps nobody from being himself. **With the clothes** (11.2.1) it adds up like this: the clothes learn
from compass and GPS alone, never from a tie, and the tie comes in once, where the name is given, so that nothing counts twice. Where the clothes are sure a tie is a place like any other and makes nobody more than 3.2 (a logarithm) likelier than he would be without
it: then what a roll call has said outweighs one wrong tie, a tie outweighs clothes that are only half sure, and where both say the same the name is surer than by either of them.

**Plates, lock, radar.** `REACH` (const.js) is the longest range any weapon has, 160 m. The lock works to there (it
stopped at 40 m); `markScale(d)` draws the plate at full size to 40 m and never under 0.72 of it, so that name, health and
metres can be read; hit numbers use the same scale. A team-mate's plate goes on shrinking to half, or two of them far away cover
each other. The radar of the real world looks 48 m far and grows, up to `REACH`, for an opponent it shows further away
(`radarReach`); it opens at once and closes over many seconds (`radarStep`); a friend the camera has locked is drawn where the camera sees them.
The letters of the compass rose lie under the dots.

**The camera.** 1920 x 1080 as before (1280 x 720 on slow or hot phones). From 1.5x on a scope uses the camera's own lens
where the browser offers it (`track.getCapabilities().zoom`, section 14 "Camera"); that is real detail and is why 100 m is
certain through it. Where it does not, the page magnifies the same pixels, and the tight cut is what finds people. A 4K
stream was not switched on: nobody has tried it on a phone here, it would cost heat all the time, and it helps only as
far as the lens is sharper than 1080 lines.

**Main thread.** A frame without a look: a few sums and no new objects (0.12 to 0.16 microseconds before, 0.21 to 0.25 now, on
this machine). A look: the same single 320 x 320 draw as before; judging the finds took 2 microseconds and takes 7 to 8, in the
browser with the processor slowed four times 0.2 ms before and 1.2 ms now (median; 95 %: 2.4 and 5 ms, on a busy machine).
In the dark the page draws up to nine small pictures a look, one a frame and the last together: 2.5 ms a look in all with the processor slowed four times, as much as by day (3.0),
95 % of the frames under 2 ms.

#### Shots that count (the whole chain: picture, `vision.js`, `client.js`, `host.js`; before -> now, % of the shots fired with the crosshair on the person)
| Two players | | | Two players | |
|---|---|---|---|---|
| 0.8 to 8 m, all light | 75 -> 90 | | a friend's lamp in the lens; in the dark | 65 -> 75; 19 -> 39 |
| day / room by lamp light | 87 -> 97 / 95 -> 97 | | photographs of people at night (200) | 93 -> 96 |
| street lamp / very dark | 78 -> 83 / 45 -> 81 | | the friend holds the phone before the face | 86 -> 96 |
| a look takes 40 / 120 / 250 ms | 81 -> 93 / 72 -> 91 / 74 -> 85 | | no detector (compass and GPS) | 44 -> 83 |
| stands / walks 1 to 2 m/s / runs 3 to 4 | 79 -> 92 / 70 -> 85 / 75 -> 92 | | day 15 / 30 / 60 / 100 m | 84 -> 100 / 88 -> 96 / 38 -> 72 / 38 -> 34 |
| crosshair on head / chest / belly / hip | 75 -> 92 / 84 -> 95 / 82 -> 89 / 74 -> 89 | | street lamp 15 / 30 / 60 / 100 m | 47 -> 70 / 31 -> 72 / 2 -> 27 / 12 -> 0 |
| ... arm / thigh / shin | 66 -> 85 / 75 -> 92 / 75 -> 85 | | | |

| Shots that tag somebody who is not there, % of all shots, before -> now | day and lamp | street lamp | very dark |
|---|---|---|---|
| a friend stands behind a wall, or below its edge | 18 -> 13 | 12 -> 10 | 15 -> 22 |
| nobody in the picture | 15 -> 5 | 15 -> 7 | 15 -> 17 |
| nobody, real pictures of places at night | | 14 -> 8 | |

At 100 m the camera shows as much as before (day: 34 % both times); what counted beyond that were guesses by GPS before the first look, which tagged people behind walls as well.
In the very dark the price is that more dark walls look like somebody. Asking for a second look that agrees before anybody counts there was tried: dark walls 18 -> 16 %, but friends in the sights 80 -> 66 %
in the dark and 87 -> 55 % under a street lamp. So one look goes on being enough.

A friend who walks behind a wall while the trigger is held (216 scenes) is tagged there for another 0.65 s in the middle, before and now: by day 0.66 -> 0.34 s, street lamp 0.74 -> 0.72, very dark 0.55 -> 0.94,
where the shots before the wall count far more often (67 -> 92 %). Of the shots a second and more after they have gone 19 -> 22 % tag them: those are mostly walls that look like somebody themselves.

Several players, a perfect picture, GPS 5 to 30 m and compass 0 to 40 degrees wrong (made-up places):

| % of shots, before -> now | 3 players | 5 | 8 |
|---|---|---|---|
| the one in the sights gets the tag | 69 -> 75 | 33 -> 53 | 23 -> 38 |
| another one does | 13 -> 15 | 38 -> 40 | 55 -> 57 |
| nobody does | 18 -> 10 | 30 -> 7 | 22 -> 5 |
| a team-mate is in the sights, an opponent gets it | 100 -> 60 | 69 -> 66 | 68 -> 75 |
| a passer-by 1.5 to 60 m away is in the sights, an opponent gets it | 72 -> 77 | 52 -> 76 | 66 -> 84 |
| a walker 60 / 80 / 100 m off, everybody within 28 m, both phones +-15 m | 62 / 34 / 16 -> 27 / 8 / 2 | 73 / 44 / 20 -> 34 / 11 / 2 | 82 / 53 / 24 -> 41 / 14 / 3 |

Those are Yard rules. In the Room the one in the sights gets 79 / 56 / 40 %, and a passer-by costs an opponent 83 / 84 / 91 %.
Among five and more who stand close together nothing in the phones says who is who: the picture shows a person, GPS is as wrong as the group is wide.
**This is not safe for passers-by.** With several opponents and ordinary GPS, shots at a stranger in the sights tag an opponent about four times in five, more often than before, and shots at a
team-mate two times in three: that is what it costs that friends in the sights get their tags. Shooting on at the stranger for a second makes it 82 / 85 / 91 %. A stranger is only refused when nobody's phone puts an opponent
there, as with a walker much further off than everybody who plays (last row). Leaving the shot unanswered when two opponents fit about as well was tried: among five friends it lost half of the right tags (35 -> 16 %).

How: 1,300 scenes of 1.5 s, the trigger held, the same ones for both trees. A photo of a person cut out along their outline, or a night photograph, or a place without people, at the
size of the distance, with the blur, noise and compression of a phone in that light (mean brightness 60, 30, 14), a trembling and in part of the scenes a swinging phone, looks of 40 to 250 ms,
GPS 5 to 30 m and compass 0 to 40 degrees wrong; the detector file is the real one, on this machine's processor. No real phone was in it.

#### Measured: how soon a friend is found
| Found within 1.6 s, % of scenes, before -> now | 1 m | 3 m | 10 m | 30 m | 60 m | 100 m | nobody there |
|---|---|---|---|---|---|---|---|
| no scope | 100 -> 100 | 100 -> 100 | 100 -> 100 | 97 -> 100 | 73 -> 100 | 33 -> 93 | 2 -> 2 |
| no scope, no GPS | 95 -> 100 | - | 100 -> 100 | 98 -> 100 | 80 -> 98 | 35 -> 92 | 1 -> 2 |
| 4x scope, the camera's own lens | 68 -> 85 | 95 -> 98 | 100 -> 100 | 100 -> 100 | 100 -> 100 | 100 -> 100 | 9 -> 5 |
| 4x scope, page only | 95 -> 100 | 100 -> 100 | 100 -> 100 | 100 -> 100 | 88 -> 100 | 58 -> 92 | 4 -> 1 |
| no scope, 1280 px camera | 92 -> 98 | - | 100 -> 100 | 95 -> 100 | 75 -> 100 | 32 -> 90 | - |
| no scope, sharp and still | 85 -> 100 | - | 100 -> 100 | - | 95 -> 100 | 55 -> 100 | - |
| no scope, blur and noise ("hard") | 98 -> 100 | - | 100 -> 100 | - | 65 -> 100 | 18 -> 78 | - |
| no scope, phone moving fast | 92 -> 100 | - | 100 -> 100 | - | 70 -> 98 | 38 -> 82 | - |

| Of the time counted as "seen", %, before -> now | 1 m | 3 m | 10 m | 30 m | 60 m | 100 m | nobody there |
|---|---|---|---|---|---|---|---|
| no scope | 99 -> 99 | 100 -> 100 | 99 -> 100 | 95 -> 100 | 68 -> 99 | 25 -> 91 | 1 -> 1 |
| no scope, no GPS | 91 -> 99 | - | 100 -> 100 | 98 -> 100 | 75 -> 96 | 29 -> 86 | 1 -> 2 |
| 4x scope, the camera's own lens | 64 -> 81 | 92 -> 98 | 100 -> 100 | 100 -> 100 | 100 -> 100 | 100 -> 100 | 7 -> 3 |
| 4x scope, page only | 93 -> 100 | 100 -> 100 | 100 -> 100 | 100 -> 99 | 85 -> 98 | 45 -> 88 | 2 -> 1 |

How it was measured. The real detector file (EfficientDet-Lite0, TensorFlow Lite on this machine's processor) and the real
`vision.js` of both trees; only the camera is pretended. Each scene is a photo of somebody standing in their own
surroundings, shrunk until they are as tall as a 1.72 m person is at that distance on a 1920 px camera, then blurred by
the lens (0.8 px), by motion (3 px), given sensor noise and compressed again; "hard" is 1.0 px, 7 px and more than twice the
noise, "moving" 9 px of motion, "sharp and still" 0.5 px and none. The hand trembles by about 0.1 degree, the crosshair is
somewhere on the body, each answer comes 40 ms late, 1.6 s a scene: 11 looks in both trees. 60 scenes a distance in the first
row and 300 places without people, 40 and 150 in the others. 240 photos of people and 300 of places without any
(hedges, signs, shop fronts, lamp posts, playgrounds, trees), all CC0 1.0 or Public Domain Mark, from the PD12M collection
(Wikimedia Commons and others); list with address and licence of each beside the lab, no picture is committed.
- With people cut out of their photo and set into other places (harder: hard edges, wrong light), before -> now:
  | | 30 m | 60 m | 100 m |
  |---|---|---|---|
  | no scope | 97 -> 97 | 47 -> 87 | 5 -> 55 |
  | no scope, no GPS | - | 40 -> 82 | 5 -> 40 |
- Further than 100 m, no scope, GPS known, 40 scenes each: 80 m 62 -> 100 %, 130 m 22 -> 90 %.
- A scope put on somebody already in view (0.8 s without it, then a 4x lens): of the time it is up they count as seen
  72 % before, 90 % now at 1 m, and 93 % before, 98 % now at 3 m.
- Three larger networks on the same tight cuts (EfficientDet-Lite2, SSD MobileNet, Faster R-CNN) found no more at the same
  rate of false finds, the first of them at three times the cost: that is why the model stayed.

What the numbers do not say: no phone and no real field was used. In the 60 m and 100 m scenes the photo is smaller than the
camera's view, so what lies outside it is mirrored; the tight cut lies inside it, the old middle cut often did not, which
may make "before" look a little worse than it was (the pasted people, whose places fill the view, show the same step). About
one in seven of the 1 m scenes is a drawing, a painting or a statue. Of the 100 m finds about one in ten is a larger
person than the one meant (somebody nearer, on the same line).

### 11.2.3 What finds people, and how a phone knows that it does (`src/client/finder.js`, `finder.worker.js`, `vision.js`)

The owner on an iPhone: "It still can't recognise the opponents". The finder was MediaPipe from two other sites: on the graphics chip, or on the processor, but even then the picture goes through the chip (WebGL in a worker). Which of the
two was settled by how quick each was on a black picture. Nobody ever asked whether it finds anybody. A chip that loses its memory or answers wrongly says "nobody" for ever: shots go through people, and friends stand where GPS puts them.

- **Two ways, the same network** (EfficientDet-Lite0): `gl`, MediaPipe as before, and `own`, the network written down anew (`tools/room-people.py`) and run on the processor by the runtime of real cover, without any graphics chip and without any other
  site: `room-find-run-1.bin` 30 KB, `room-find-net-1..12.bin` 6.1 MB, and `room-cpu-ort-*` 3.8 MB, which real cover brings too. Together 9.9 MB, as much as the finder before, at the same moment (the first match with friends, or the phone check); kept in
  `prismfind-1`. Worker to page it speaks as MediaPipe's does. Same picture, same answer: on three photographs (one person, a street, two animals) it finds the same people, as sure to within 0.02.
- **An iPhone or iPad takes `own` first, every other phone `gl`** (`waysOf`); the other one is behind it, and behind both the finder on the page, which now gets a canvas of the page (without one MediaPipe takes an `OffscreenCanvas`, and a browser without WebGL there had
  neither worker nor page).
- **Nobody is believed before he has found the person in a known picture** (`KNOWN`: the legs of one of our own soldiers, 1.8 KB, in the page): through the same canvas and the same hands as every look, 0.4 sure and half of the box right. A way that cannot goes.
- **In a match it is asked again**: when nobody was found for 8 s, or 3 s after a shot at somebody it does not see, one look goes to the known picture (one look in about forty). Wrong twice: this finder goes (`giveUp`), `seen` is null (unknown: GPS decides, as without
  a finder) and not false (nobody: the shot does not count) until the other one is up. A way that is broken or too slow does not come back in this visit; one whose worker was lost once may.
- **When no way is left the phone says so as long as the match lasts**: "This phone can't see people" ("People not seen" on a narrow screen).

Measured: both engines that matter, WebKitGTK 2.52 (what an iPhone's browsers are made of, here on a computer and without a real chip) and Chromium, in the whole game page with a clip for the camera. `own`: a person 0.93 in both, nobody in a picture of two animals. The
worker of `gl` made blind in the middle: the other one was up and saw the person again, 15 s later on a machine under load. Not measured on a real iPhone: which of the faults the owner's phone had is not known.

### 11.2.4 How they stand: the points of the body (`src/client/pose.js`, `finder.worker.js`, `vision.js`)

A box says where somebody is and no more: only half of it is the person, it is wrong by 84 % in distance when a wall hides the legs, and a small one is not believed (of people 60 px tall in the picture 28 looks in 100 found them). A second network looks at the
person in a box and says where twelve points of the body are: shoulders, elbows, wrists, hips, knees, ankles.

- **The network**: RTMPose-t (Apache License 2.0, 3.38 MB packed, `tools/room-pose.py` makes it out of the published file). In goes the person, cut out 192 x 256 px round the box from the same 320 x 320 picture the finder has looked at; out come 36 numbers, x, y and how sure
  for each point. Of the 17 points it was made with, the five of the face are cut off inside the file: no point of a face is ever worked out of it, given out or used.
- **Where it runs**: in the worker of our own finder, by the same runtime: one worker, one runtime, one more network. A phone whose finder is MediaPipe's (`gl`) goes on without it.
- **How it comes** (`standing()`, `learn()`): once our own finder is up, `room-pose-net-1..7.bin` are brought into a cache of their own, `prismpose-1`, by the same hands as all the others (16.4), so only after the player has said yes to play with real people or to the phone
  check. Nothing waits for it, the first match least of all. When the files are here and the worker has nothing to do it learns the network, about half a second in which no look is sent, and has to find the knees and ankles in the known picture (11.2.3) within 0.07.
- **Which looks ask** (`bodies()`; `nextOf()` in `pose.js`): the looks at the crosshair, for the two people nearest to it (a box under the crosshair comes before one beside it; a box that lies for the most part in one at least twice as sure is a piece of the same person and comes after everybody else, unless the surer one has just shown no shoulders and hips: then it may show them). One of them costs a third of a look, and the answer waits for it. Up to 80 ms a look
  nobody sees that; from there to 120 ms (`EACH_MS`, `WIDE_MS`), and on a warm phone, only every other look asks, and above 80 ms for one person; where a look takes longer than 120 ms none does, and the game is as without points: there a friend who comes back from behind a wall would be known 0.1 to 0.2 s
  later, shots at them would be lost (93.9 to 86.0 % counted at 300 ms a look, 6 m away) and names would be wrong more often (2.3 points more, 167 ms a look, three to five friends, 120 matches each). **Open:** between 80 and 120 ms a look the points cost
  a friend who moves a little of his place. Whole matches with 100 ms a look, 4 m away, 20 of 20 s each, without -> with points, frames with the plate within half a metre of him: dodging 80 -> 78 % (with an arm that swings on one side at a time 76 -> 69 %), running 55 -> 45 % (42 -> 42 %), walking 93 -> 91 % (90 -> 87 %); standing with a swinging arm 95 -> 98 %. Most of it is the
  time the points take, for when they took none it was 80 % again for who dodges. Tried and left out, because each gives 1 to 3 points in one way of moving and takes as much in another: the pace by the middle of the box wherever one of two looks has no points, fewer looks that ask, or none, while he walks. How long a look takes on the owner's iPhone decides whether `EACH_MS` should be the end of the points. The looks at the whole picture do not ask. What the points take is told apart (`Vision.poseMs`) and never held
  against the finder; half of it comes out of the pause before the next look. When a look and its points together take longer than the 420 ms a worker may take, in the middle of six to nine looks, the points go for the rest of the visit.
- **Finding people** (`isSomebody()`, `counts()`, `bodied()` in `vision.js`). What the finder is sure of counts as ever. A fainter find, by day down to 0.08 (to the 0.05 from which the finder reports anything, where GPS says that somebody is that far), in the dark down to 0.05, counts when shoulders
  and hips are seen where a body has them (the surer shoulder and the surer hip above 0.45, in the dark above 0.4): by day when a second look shows the same in the same place, which comes at once and at the same cut, in the dark the first time at the whole height and the second time in the tight cut. A look that did
  not ask, or asked for two who stand nearer, believes the one before it in the same place. What GPS says, the edges of the tight cut and a picture with nothing in it have the last word as before; in a Room without GPS somebody faint who looks further away than anybody can be there is on a screen.
  Measured with the packed worker itself and the real `vision.js` on 64 pictures of people set into 8 places, two looks each, a few pixels and new noise apart, found after the first and the second look, without -> with points: by day 45 px tall (in a picture 720 px high) 28 and
  25 % -> 28 and 34 %, 60 px 31 and 38 % -> 31 and 72 %, 90 px 78 and 78 % -> 78 and 94 %, 120 px 97 and 100 % -> the same; in the dark 45 px 0 -> 0 %, 60 px 9 and 9 % -> 9 and 19 %, 90 px 31 and 34 % -> 56 and 59 %, 120 px 63 and 66 % -> 72 and 75 %.
  Those are people cut out cleanly, who stand upright. In photographs as they are (one person who sits, rides, bends or stands, made smaller; 24 to 33 pictures a row) the gain is smaller by day and as large in the dark: after two looks by day 60 px 39 -> 48 %, 90 px 74 -> 84 %, 140 px 92 -> 96 %, in the dark 12 -> 24 %, 32 -> 42 %,
  75 -> 88 %. Another measurement, before the limits of this paragraph were set, found in photographs 50 -> 53 % at 54 to 75 px and 82 -> 84 % at 105 to 140 px by day, and for cut-outs 60 px tall 29 -> 69 % near the dot and 25 -> 51 % beside it. In a whole match, where one look follows the other, whoever stands under the dot is found as
  often without the points (60 px and less: 96 % of the time by day, 84 % in the dark, with them and without); with the dot beside them they are followed 62 instead of 42 % of the time by day, 42 instead of 33 % in the dark. So what the points give most is the distance and the friends beside the dot.
  Things: of 88 photographs without people somebody was followed in 3 by day, with points and without, and in the dark in 6 instead of 5: a motorcycle that fills the picture has shoulders and hips too (0.46 and 0.51), and it has them at every look, so to ask for a second one there would not help, and would cost a quarter to a third of the people 60 px
  tall. With 0.4 by day too it would have been 5: that motorcycle and a dog that sits. In the 48 rendered views of the 8 places 3 by day instead of 2, players on a television: pictures of people are people to both networks. Fainter than 0.08 by day, two more came in, players on a television and figures painted on a wall.
- **One person, one track** (`isPiece()`): the finder often has a second, fainter box on somebody, their trunk or a leg, and shoulders and hips are seen in that one too. Such a box is believed by the finder alone, as if it had no points. Where the points have found a trunk in both, the trunks say whether it is one: less than half a torso apart they are one person,
  wherever the two boxes lie, for asked about a very faint box beside somebody the network finds the shoulders and hips of that somebody. Where one of the two has none, it is a box that lies for the most part in a surer one that counts. Looks in which more people were followed than were there, of pictures shown six times to the real `vision.js`, without points / with them before this rule / now: cut-outs 90 to 120 px tall in the dark 0 / 18 / 0 %, by day 5 / 14 / 7 %.
  A track goes on, too, where one look shows the upper half of somebody and the next one all of them (a phone that swings): when the boxes differ by more than 1.45 times in height, and shoulders and hips have been told of both, their whole heights are compared (`end()` in `crowd.js`). Measured on films of one friend through the packed worker and the real `vision.js` (looks of 67 ms), frames with more than one
  person followed, before -> after both rules: somebody who comes nearer in the dark 26 -> 0 %, with a phone that swings 42 -> 0 %, by day turning to him 54 -> 0 %, a walk through a room 41 -> 31 %, behind a wall 28 -> 24 %; twelve other films as before, and those with a running friend or a fast hand still have a second track in 13 to 87 % of their frames.
- **What the points do not do: take anybody away.** The finder is sure of a dark wall or a car window now and then. But such a find fills the look and has no point surer than 0.3, and that is just how a friend's shirt looks who stands so near that nothing else is to be seen (of 62 looks that were cut out of people's
  trunks by day, six had no point above 0.2). So a sure find stays what it was, whatever the points say.
- **How far away** (`bodyOf()` in `pose.js`, `bodyOf()` and `tallIn()` in `crowd.js`, for the person in my sights and for everybody beside them): from the middle of the shoulders to the middle of the hips is 0.3 of somebody's height. So shoulders and hips tell how tall they are in the
  picture, hair to shoes, also when a wall hides their legs, the edge of the picture cuts them off, they crouch or they sit, and 1.7 m of that are their metres (`away`, and `m`, which is no longer 0 there; `part` is 0 then: this is no guess by a piece of them). Whoever is seen whole is
  measured by box and points together, and their own share is learnt from it for the moment in which a wall hides their legs. A look that asked others, or nobody, goes by what the box showed of them at the look before, for 3 s and as long as the box has about the same size. Nobody is smaller than
  0.8 of their box: who bends towards me has a short back in the picture. A child looks further away than they are, as before; what GPS says counts within its slack, as before (`metres()` in `sights.js`).
  **Who crouches or sits is read too far away**, mostly by 10 to 50 %: they lean towards me, and somebody whose trunk leans by 30 degrees looks 15 % further away, by 45 degrees 41 %. Measured on people who crouch or sit: 31 % off in the middle and 52 % in the worst tenth, by the box alone 38 and 47 %. So this distance alone
  never rules a friend out: it is held against them only beyond the factor of 1.6 that every size in the picture has (`looksTo()` in `sights.js`).
  Measured with the packed worker and the game's own sums on people in photographs who stand upright (133 of them, their height labelled by hand), how far off in the middle / in the worst tenth, by the box alone -> with points: whole 3 / 35 % -> 3 / 14 %, legs behind a wall 36 / 100 % ->
  7 / 20 %, one side behind a wall 16 / 56 % -> 6 / 22 %; in the dark whole 6 / 43 % -> 4 / 15 %, one side hidden 20 / 51 % -> 9 / 31 %.
  These were 420 px tall in a picture 720 px high. Small ones, 90 / 135 / 200 px: whole 10, 4, 4 % -> 6, 4, 3 % in the middle, legs behind a wall 61, 32, 30 % -> 10, 8, 7 %.
- **The middle of them** (`chestAt()` in `crowd.js`; `body.cx`, `body.cy`, stage px, every frame): the middle of their chest, 0.65 of the way up from hips to shoulders. Plate, hit numbers, OUT sign and light hang on that line (13.10), for an arm that reaches out makes a box wider on one side and pulls its middle
  a third of a metre aside. Between looks it goes on with them and glides as the body does; how fast somebody walks is told by it too. A look without points goes on from the last chest, by as much as both sides of the box went the same way. Without points at all it is the middle of the box, as before.
- **Their clothes** (`clothOf()` in `pose.js`, `tops()` in `vision.js`, `hairOf()` in `crowd.js`; what becomes of the numbers: 11.2.1). A look that asked how somebody stands reads their chest in the lower half of the trunk, between shoulders and hips, no wider than the trunk is, and their legs from the thighs to under the knees, where a
  knee is seen. Where a wall hides the hips, or the network has guessed them right under the shoulders, it is what lies between the shoulders and the wall, if both shoulders are surer than 0.35. **No shoulders, nothing**: nothing is read, nothing is learnt and nothing can be sent, also not by the next looks that go by the box (`bare`), until a look shows
  shoulders; so the roll call asks for more of him. But where the edge of the look cuts somebody off, shoulders that are not in it say nothing: looks at the whole picture, where he stands whole beside the dot, go on reading him; and with both shoulders in it his chest is read there too, though the edge cuts his box. Whoever stands so near that the picture ends under his shoulders is not read either, nor are some of those who are seen in the dark (1 in 20 of those who stand whole and near, 1 in 5 at 60 px, 6 in 10 with their legs behind a wall: one look each, and there are more). A look that asked others, or
  nobody, at somebody whose size has been told goes by that size from his hair on, and his hair is as far above his chest as ever: with a wall before his legs and his head above the picture the box alone does not say where he begins. Of somebody whom no look has asked yet (the third one beside the dot) the shares of 11.2.1 go on.
  It is the same place on a body and the same eleven numbers, for phones that go by the box are in the same match. Measured with the packed worker: **faces**, 92 people in photographs (labelled by hand) behind a wall that ends 0.24 to 1.7 m under their hair, 1,060 pictures: some of the face among the dots by the box as it was in every fourth, and in every second at 0.24 to 0.42 m,
  with the shares of 11.2.1 in 2 of them all, with the points in none; of people seen down to 0.7 m one of two is read now, by the box 2 of 92. **Who is who**, 40 people cut out of photographs, learnt whole in the sun and asked once in the shade, the right one of four, box -> points: whole 89 -> 93 of 100, legs behind a wall 82 -> 90 (and read at all 17 -> 74 of 100),
  behind a wall to the belt never read -> 81 of the 58 in 100 that are read now, half behind a corner 66 -> 83 (read 95 -> 73). Learnt by a phone with points and asked by one without, or the other way round: 80 to 84 whole. Painted figures at all these heights, in looks that ask, do not ask, and look at the whole picture: `finder.test.mjs`, `finder.points.test.mjs`, `pose.test.mjs`.
  **What it costs** (whole matches in numbers, four friends in a Yard, looks a second at the dot and at the whole picture, without the points -> with them): at 40 ms a look 6.7 and 1.7 -> 6.6 and 1.6, 79 ms 4.2 and 1.8 -> 3.9 and 1.7, 100 ms 3.5 and 1.6 -> 3.4 and 1.6, above 120 ms the same, for there none asks. The name over whoever is under the dot, looks of 100 ms, right and wrong:
  Room with two friends after a roll call 86.8 and 8.8 -> 85.5 and 9.2 of 100 frames, three 83.3 and 10.9 -> 84.1 and 10.2, Yard three 89.3 and 4.6 -> 89.7 and 5.5, five 83.4 and 8.5 -> 85.1 and 7.3, without a roll call 65.8 and 17.4 -> 68.6 and 14.2, Field 93.0 and 3.8 -> 92.7 and 3.7 (the clothes in these matches are made up, so what the points read better in them is not in this). Only what has to be learnt by
  looking at people beside the dot, without a roll call, comes a little later: a fourth person who is none of us has his white mark in 64 of 100 frames instead of 79. On the page's own thread, four people followed, in node without the reading of the canvas: finder and crowd together 0.005 to 0.007 ms a frame with and without the points, and an answer 0.03 to 0.04 ms without them, 0.05 to 0.06 with them, six times a second; in a headless browser with the reading, half of the answers 0.2 to 0.3 ms without and 0.4 with them. A frame without a look leaves no object behind.
  Tests: `clothes.test.mjs` plays all its matches without the points, `clothes.points.test.mjs` with them.
- **A new number takes nothing with it** (`forget()` in `crowd.js`, `keep()` in `vision.js`). Where somebody in the picture gets a new number because nobody knows any more which of two it is (11.2.1), what the points have told of the one before is not theirs: not the build, not the size in the picture, not the place of the chest, and no shot at them
  is judged by the shoulders of the other one, until a look has asked about them. When the dot swings from one friend to the next, and a look has shown the next one before, their body begins where they are: the plate with their name used to slide over to them from the first one for a third of a second. Tests: `crowd.test.mjs`, `finder.test.mjs`.
- **One person, one place** (`paced()` and `move()` in `crowd.js`, `bodyNow()` in `vision.js`). The plate hangs on whoever is in the sights, the mark on whoever the crowd follows, and for one person under one number that is one place: their body in `others` is the same as `box.body`, as long as no look at the whole picture has shown
  them since, and they walk as fast as the sights say, for these know how much of it was the phone's own turning. Before, the mark of somebody whom the phone turned after stood up to 0.7 m beside the plate, or on the one beside them. How the boxes of the next look are told apart stays the crowd's own affair (with the places of the sights two who cross are mixed up more
  often: tried and left out). Measured in whole matches, looks of 100 ms, 99 of 100 frames: Room 0.66 -> 0.27 m apart, Yard 0.39 -> 0.07; on two people in 0.8 -> 0.1 and 0.1 -> 0 of 100 frames. Whoever is behind me stands on no place of the glass: their plate goes off on the side where they are; it used to stand in the middle until the next look. Tests: `finder.test.mjs`.
- **Does a shot meet them** (`meets()` of a sighting, `vision.js`; `partAt()`, `sticksOut()` in `pose.js`; `there()` in `crowd.js`; `besideThem()` in `client.js`)? Whoever is in the sights is hit, on the whole body. Only where the points say beyond doubt that there is nobody, in the empty corner of a box
  beside the legs, above the shoulders or under an arm that reaches out, the shot goes past: nobody is hit, it whistles by them (13.20), the plate stays, and it is no shot that was refused (`meant`). Beyond doubt is: further than 30 cm (0.6 of the length of a torso) from head, trunk, arms and legs; 10 cm more when an
  arm or a leg is not seen; and by as much more as they may have gone since that look (0.5 m a second, their own pace, and 3 m for every second squared: nobody starts quicker than that) and as a blast is wide; with the dot on the glass and with the phone's own direction, which a kick parts. And only inside their box: outside it the finder has
  the last word, as ever. Whoever walked may have stopped since, so the place where that look had them and the place where they are if they walk on both have to be empty there. And only when the points fill the box: the finder's box ends where somebody ends, so one that reaches further than an eighth of a metre beyond
  the points on any side holds a leg or an arm that they have not found, or somebody else, and counts as a whole. Nothing is refused either where somebody else stands in that corner, whom the looks follow too (two friends nearly in line), nor by a look older than 0.7 s, one without points, or one that does not see shoulders or hips.
  Then it is a shot at that other one. A look puts whoever the dot stands on into the sights, and not somebody in whose box nothing is at that place, however much surer the finder is of them (`isEmpty` in `vision.js`: a hand's width, 15 cm, beside the points, and two trunks, or the smaller box may be a piece of the larger): so the plate, the mark
  and the shot are about the friend under the arm of the one in front. That takes points for both of them, so looks up to 80 ms; on a slower phone the one in front stays in the sights, and in the moment before a look has shown that, whoever is in front is hit if they can be; if they cannot, a team-mate, somebody who is out, or somebody who is none of us (11.2.1), the shot stays open and counts when the next look shows who stands there, and it is no shot that was refused.
  Without this rule the two others together refused it: the points said that somebody is there, the names that it is not them. A shot that stayed open (11.2.1) is judged the same way. Measured against the outlines drawn by hand round people in photographs, 90 to 200 px tall in a picture 720 px high, by day and in the dark, whole and with their legs behind a wall (815 looks): of the places on their bodies 0.013 % would be refused in the moment of the look, 0.002 % a tenth of a
  second later and none from 0.15 s on; of the empty places in the box 0.7 %, 0.3 % and 0.1 % (wide boxes 2.5, 1.4 and 0.9 %). So it is a rule for an arm held out and little else: of the corner under an arm of 0.9 m a look of 67 ms leaves 26 % empty on average, one of 167 ms 3 %. Played in numbers with the dot always on a friend who dodges as
  quickly as people can (looks of 67 to 167 ms, 4 and 9 m, also with an arm of 0.9 m out), who runs 2 or 4 m/s and turns back, or who stands 60 m away before a phone that sways and a camera 0.1 s late: no shot refused. Only with an arm held out and a jump that is at full speed from one frame to the next, which nobody can do, was it up to 1 in 100. The first beat (13.20) says head, body or legs by these points.
- **Without it everything is as it was**: no such files in this version, a wrong answer on the known picture, a worker that does not answer. Then it is not tried again in this visit; only when the line was broken the next match asks again (a phone without room for the files, or a page older than the game beside it, does not: it would load them at every match for nothing). A worker that was given the
  second network and is lost, or answers no more (four looks in a row without a list, or wrong about the known picture), is replaced by one that has the finder alone, and that does not count against the finder. So it is when there is no memory left for two: played with the packed worker in node, a memory
  that cannot grow while the second network is loaded or afterwards breaks the runtime they share, and from then on no look has an answer, while the finder alone goes on working in the same memory. Without this rule MediaPipe's way would have come, for the rest of the visit. Whether an iPhone ever gets there is not known.
- **Tests**: `finder.worker.test.mjs` (the packed worker itself in node, with the networks and the runtime that ship, on the known picture; also when a file is not whole and when there is no memory), `pose.test.mjs` (the sums), `finder.test.mjs` with points and, by `finder.points.test.mjs`, the whole of it once more with them, `crowd`, `sights`, `lock`, `client`. In a browser: `PT_OWN=1 node tools/artest.cjs vision duo friend` makes every page take our own finder first, as an iPhone does;
  without it a browser on a computer takes MediaPipe's, and there are no points.

### 11.3 The real-world view is the main view — quality bar
(With real cover on, what the game draws is hidden behind real things instead of lying over everything: 17.)
- Registration: drones, markers, tracers and effects stay glued to the world while the phone pans, tilts and rolls.
  The camera picture is late (roughly 50-120 ms), sensors are not: `Sensors` keeps a short pose history and publishes
  the pose **the displayed video frame was captured with** (`requestVideoFrameCallback` capture time where the
  browser gives it, else 70 ms; `G.pose.lag` seconds). Aim and overlay both use that pose.
- The virtual camera IS the phone camera. In the real world nothing moves the 3D camera except the phone: no
  recoil on yaw/pitch (`kickYaw/kickPitch` stay 0 — the aim is exactly the middle of the picture; recoil shows in
  the blaster model, the spread and the crosshair; until 2026-12 40 % of every kick was put on the view all the same, and a man
  3 m away hopped 30 dots of a 1688 wide picture at a Scatter shot: now 0, `client.test.mjs`), no explosion shake on the world camera (flash, HUD jolt and
  haptics instead; `applyShake` in engine.js leaves the camera alone while `R.isAR` and only says how strong the shake is
  just now: `R.jolt`, 0 to 1, new each frame, gone within 0.6 s, which the weapon takes as a jolt of its own), no pull-back when downed (a HUD treatment instead).
- Aiming down sights in the real world is a digital zoom of both layers: `#cam` is scaled about its centre by the
  weapon zoom (eased with `G.self.ads`) and the 3D field of view narrows by the same factor, so overlays stay glued.
- Smooth and true: orientation = the smooth relative sensor (gyro + accelerometer) with its yaw slowly corrected
  toward the absolute compass (Android `deviceorientationabsolute`, iOS `webkitCompassHeading`) — never the raw
  magnetometer heading frame by frame. `G.pose.heading` is null when no absolute source exists.
- Standing still is still: GPS noise must not make the world swim. `G.pose.moving` (accelerometer step energy:
  true | false | null) tells `Client` to hold position while standing and follow the GPS smoothly while walking.
  In anchor mode (no GPS, e.g. solo practice) the player is pinned at the origin.
- **A match I host with nobody but bots** (`restGps` in sensors.js): GPS serves one thing there, how far I walk among them. Where it is wrong by more than `ACC_WALK` 12 m (for 5 s, and not before it had 20 s to find itself) it cannot tell, and the watch rests: I stand
  still where I am, as in solo practice. (Made-up noise of +-17 m, as the two filmed matches had it, moved a player who stood still by 20 m within three minutes, and with him all bots as he sees them.) Better GPS, a guest's phone and Hold The Zone keep it. It is back the moment a friend is in the list
  (his own phone needs as long for its first fix) and when the match ends, because the next one is laid out by it. A next match that starts before the first new fix takes the last place from before the rest as its origin (`pose.last`, 30 m rougher; it is told between matches only, never as a place in a match). All else that runs there runs in solo practice too: the finder is loaded in the lobby, so that it is ready for a friend, and takes no look without one; nothing is sent but the line that keeps the code open.
- Field of view: the 3D camera's horizontal fov is `cfg.arFov` corrected for how `#cam` is cropped to the screen
  (`object-fit: cover`; `G.pose.camAspect` = picture width / height as held in landscape).
- Virtual things sit in the picture: scene light follows the camera image (brightness and tint sampled about once
  a second from a 16 x 8 px canvas, 13.20 — never read pixels every frame), a soft shadow under each hovering thing on the
  assumed ground (`EYE` below the phone), a little grain over both layers. No sky, no ground, no fog.
- **Nothing virtual pretends to stand on the real floor.** The floor height is a guess, so in the real world:
  drones are hovering machines (13.21: head, hull and lift pods over a thruster column, floating and bobbing — the
  same hit volumes as on the range), turrets hover, supply drops are glowing pods that hang at chest height, the zone is
  a tall light column with a soft ring. Real people are never drawn as bodies: a friend or foe who is a real person
  is one marker (name, team colour, health, metres) where 13.24 has them.
- Readable over anything: the camera may show a white wall in sunlight or a dark room. HUD text sits on dark plates
  or carries an outline, the crosshair has a dark edge, additive glows get a dark core or outline so tracers and
  hit sparks survive a bright background.
- Turning is the game: threats outside the picture get edge arrows (and their sound is placed in stereo), because
  the player has to turn their body to face them.
- The training range keeps the dusk look (sky, wet asphalt, painted lanes, floodlights, fence, far skyline) but is
  open ground: scenery stands outside the fence and never reads as something to hide behind. Drones hover there exactly as they do in the real world (13.21); the
  people on it (operators) walk.

### 11.4 Play space
- `set.space` = 'room' | 'yard' | 'field' (`C.SPACES`, `C.spaceOf(set)`). It sets how far away drones spawn and
  roam, where zones and supply pods appear, and the distance drones like to fight at. The host validates it like
  the other settings; it only matters in the real world.
- **Room is where a new player starts**: drones a few steps away fill the picture ("drones in your room"), and
  nobody has to walk. Solo practice asks "Where are you?" (`#scSpace`, shown for the real world, remembered with the
  other practice choices, 'room' the first time). A hosted match starts with `cfg.arSpace` (Settings, default
  'room'); the host's lobby shows the choice (`#lbSpace`) and the guests' summary names it (`#lbSpaceNote`) only
  when it matters: drones in the lobby, Hold The Zone or Last Stand, in the real world.
- `Arena.pickSpawn('ar', team, foes, rng, centre, { near, far, facing, arc })`: most drones arrive in the arc the
  player is facing, never closer than `near`.
- **The space is real, not a label** (`C.SPACES[id] = { near, far, radius, fight }`, metres):
  | | near | far | radius | fight | what the player gets |
  |---|---|---|---|---|---|
  | room | 2.5 | 6 | 8 | 4 | drones 3-5 m away, inside the room |
  | yard | 5 | 13 | 18 | 8 | drones 6-12 m away |
  | field | 9 | 24 | 45 | 14 | drones 10-22 m away |
  - **With real cover on it is never bigger than the camera sees** (alone; 17.5): `C.spaceSeen(set, reach, was)`: a field needs 19 m of open ground to stay one, a yard 8 m (`SPACES.open`; 15 % less once it is
    one). The host takes `H.space` for arrivals, waves, drops, zones and upgrades then, bots for the distance they fight at.
  - **Arrival** (`Arena.arrival(sp, people, hub, centre, rng)`, used by the host for lobby drones, respawns and
    waves): on the ring `far .. radius` around one living person, three in four inside the 200 degree arc that
    person faces, never closer than `far` to anyone, inside the play circle. Lobby drones are placed after the
    people, and again at "Go" (the host then knows which way each phone points). Who was tagged comes back at least
    60 degrees from where he fell and from the other bots, as the player sees it (not in Last Stand).
  - **Fighting** (`src/host/bots.js`): a drone keeps `near` clear of every person (personal room `min(3.5, 0.75 x
    near)`), circles at a distance between `near` and `far` (its weapon's favourite band scaled by `far / 25`), makes
    one pass in four at `near`, and never flies further than `far` to shoot. How he moves in a fight: 6.3.1. Wave drones press in to
    `near .. fight`.
  - **Pace**: drones fly at `2.2 m/s x level x clamp(fight / 12, 0.5, 1)`, so a close drone crosses the picture
    about as fast as a far one and the same turn of the phone follows it.
  - **Play circle**: `radius` around the play centre, pushed out to reach a person who has walked off, never past
    `Arena.AR_RADIUS` (45 m). People may stand anywhere inside the big circle; only what the game places is held in.
  - **Zones and supplies**: a zone appears within `0.6 x radius` of the centre (12 m at most) with radius
    `min(zoneR, 0.3 x radius)`; supplies land within `0.7 x radius` (14 m at most).

### 11.5 Permissions (must work on a real iPhone and Android phone)
- One tap on a real button starts everything. iOS only grants motion from inside the tap:
  `DeviceOrientationEvent.requestPermission()` (and `DeviceMotionEvent.requestPermission()`) are called **first and
  synchronously in `Sensors.prep()`**, before any `await`; then the camera; then location (friends only).
- Camera: rear camera, 16:9, `playsinline muted autoplay`. Every refusal has a human explanation and a retry, and
  "Play on the training range" is always offered as the way on.
- `Sensors.support()` reports `camera: false` when the page is not allowed to use it (insecure origin, or an
  embedded viewer whose permissions policy blocks it), so the UI can show the phone link `C.PLAY_URL` + a QR code
  instead of a button that cannot work.
- First real-world start shows a short safety note once (`cfg.arSafety`): look up, mind roads, stairs and people.

### 11.6 Module deltas
- core (done by the orchestrator): `ARENA.boxes = []`, `ARENA.name = 'Training Range'`, `Flow.defaultWorld()`,
  `C.PLAY_URL`, `C.SPACES/spaceOf`, `set.space`, `cfg.arSpace`, `cfg.arSafety`, new `G.pose` fields (`roll, lag,
  moving, vision, camAspect`), `Arena.pickSpawn` ring.
- Engine/Arena3D: delete every cover prop and its textures; open range (11.3); real-world compositing: fov crop
  correction, ADS zoom of `#cam`, light from the camera image (`Engine.camLight = {level, r, g, b}`, also `R.camLight`, for other modules: 13.20), shadow
  catcher, grain; no camera shake/kick/pull-back in the real world.
- Sensors: video-latency pose, compass-corrected relative orientation, `pose.moving`, detector (11.2) + `vision`,
  permission order (11.5), `support()`, `camAspect`.
- Bots: the real world is their main stage — spawn through the ring (11.4), strafe and advance in readable arcs,
  keep the space's fight distance, never stack, never sit inside a human, announce flankers; fair for someone who
  turns their whole body to aim. On the range: open-ground tactics, nothing depends on cover.
- Host/Client: `set.space`; no aim kick in the real world; hold position while standing; tests move to the open
  range. Real-world matches default to `both`.
- Actors: drones hover (in both worlds since 13.21), no bodies for real people, readable over any background.
- Props/Fx: hovering turret, glowing supply pod, zone light column; effects readable on bright backgrounds;
  nothing leaves decals on boxes that no longer exist; no world-camera shake in the real world.
- Viewmodel: lit by the Engine's weapon-layer lamps, which follow `Engine.camLight` in the real world (13.20; there is
  no `R.light` in the engine), and what the blaster mirrors takes the same light (13.19), so the blaster belongs in
  the picture. Held exactly as on the range: no real-world hip offset.
- Screens: Real world first — home copy, practice setup and lobby preselect it; play-space choice; one tap asks
  for camera + motion (+ location with friends); the safety note; where the camera cannot work, the phone link
  with a QR code; How to play explains real cover in three short lines.
- HUD: camera-check chip (`pose.vision`) in matches with people; markers for real
  people; edge arrows for threats outside the picture; a lock cue on the crosshair when the camera sees a person in
  the sights and the game knows who it is (name + metres) — "this trigger pull will count".

## 12. Simple interface, levels, cash and the shop (owner direction) — overrides anything above it

The owner's words: "Keep the interface similar and simple", "Left for scope and right for fire and a reload aside the
fire button, and white dot with blackish shadow as crosshair", "add a system for levels and cash to buy better weapons
and skins and other things like that which will make me money".

### 12.1 The simple play screen (done; keep it this way)
- `cfg.controls` is `'simple'` by default: the play screen has three controls: **Scope** (left thumb),
  **Fire** (right thumb), **Reload** (beside Fire), plus the small
  **grenade** ring of 13.14 above Scope (a setting hides it). The next weapon stands over Fire and is taken by a tap (14.4). Pause is a
  small ring in the top corner. No other gear buttons, radar, compass or status chips unless something needs the
  player's attention. `'pro'` (a setting) brings swap and all the gear buttons back. Where everything stands and how
  it looks: 13.18.
- The crosshair is a white dot with a dark shadow. Nothing else is drawn at the centre (hit markers excepted), and no
  ring lies on the floor under it (6.11).
- In the real world the scope magnifies the camera picture and the 3D view together (`R.camZoom`).
- Home: Create game · Solo practice · Join. Every screen stays as short as that: one clear main action (15).

### 12.2 Economy: the single source of truth is `src/core/economy.js` (read it first; it is short)
- One currency: **Cash** (earned by playing, or bought). Levels come from XP as before (`levelForXp`).
- Profile fields (always present after `loadProfile()`; never write them by hand, use the functions):
  `cash`, `own {itemId: true}`, `marks {weaponId: 2|3}`, `boosts {boostId: count}`, `use [boostId]` (armed, max 2),
  `skin` (finish id), `beam` (beam id), `slots`, `perks {productId: true}`, `daily {day, streak}`, `tasks {day, list, bonus}`,
  `codes`, `log`, `earned`, `spent`.
- Item ids: `b:<weapon>` blaster · `m:<weapon>:<2|3>` upgrade mark · `f:<skin>` finish · `t:<beam>` beam · `x:<boost>` boost.
  Tables: `ITEMS`, `item(id)`, `itemsOf(kind)`; looks live in const.js (`SKINS`, `BEAMS`, `MARKS`, `BOOSTS`, `gunAt(id, mk)`).
- Functions: `owns, equipped, markOf, stock, canBuy, buy, equip, setSlot, arm, takeBoosts, matchCash, levelCash, tasksFor,
  dailyState, claimDaily, applyMatch, grant, deliver, product, packBonus, PRODUCTS, CASH, DAILY`.
- After ANY change to the profile's cash/items/worn things call `commit(G, why)` from core/store.js: it saves and
  emits the bus event `econ { why, cash }`. UI that shows cash or items repaints on `econ`.
- Fairness rule (owner policy): everything that changes a fight (blasters, marks, boosts) can be earned by playing.
  No random paid rewards (no loot boxes). Prices and what you get are always shown before a purchase.

### 12.3 What is sold for cash
- Blasters: Pulse Rifle and Scatter are free; Volt (level 2) and Longshot (level 4) are bought.
- Upgrades: every blaster has Mk II (level 3) and Mk III (level 8): more damage, a bigger magazine, a faster reload
  (`MARKS`, `gunAt`). A blaster shows its mark wherever its name is shown ("Pulse Rifle Mk II").
- Finishes (blaster skins, `SKINS`, with a `style`), beams (shot colour, `BEAMS`), boosts (`BOOSTS`, used up one per
  match while armed, at most two different ones).
- Earning: `matchCash` (played, win, tags, assists, headshots, waves, zone points; +50% "Friends bonus" when another
  person was in the match; x2 with the Double Cash product), level rewards (`levelCash`), the daily reward ladder
  (`DAILY`, 7-day streak) and three daily tasks (`tasksFor`) with a bonus for finishing all three.

### 12.4 Match rules (host, client)
- A PLAYER's blaster numbers always come from `gunAt(weaponId, mark)` (damage, magazine, reload), never `WEAPONS[id]`
  directly. Drones use Mk I. `G.self.marks` holds the marks of the two carried blasters; `gunOf(G.self)` is the blaster
  in hand; `resetSelf(slots, marks)`.
- hello carries the loadout: `slots`, `mk: [m0, m1]` (marks of the two slots), `skin`, `beam`, `use` (armed boosts).
  The host cannot check ownership (there is no server), so it only sanitises: marks are 1-3, ids are known, at most
  two different boosts. A client only sends what its own profile `owns` (so a normal player cannot wear what they
  did not buy).
- Match option `set.fair` (lobby, host only, default false; "Fair play: stock blasters, no boosts"): every blaster is
  Mk I and boosts that touch the fight are neither applied nor used up (`BOOSTS[id].fair` ones still are).
- Boosts: used up exactly once per match that really starts (`takeBoosts`), never for a match that did not start, and
  the host never applies a boost the client did not use up. `armor`: +30 shield at every spawn. `hands`: reload time
  x0.8. `xp2`: the client doubles the XP in `applyMatch`. `G.self.boosts` lists what is in effect.
- Player views (`G.players` records, SPEC 4.2) gain: `beam` (beam id, default 'stock') and `mk` (mark of the blaster
  in hand, default 1) next to the existing `skin`. The rest of the game reads looks from there (and from
  `G.profile` / `G.self` for the local player).
- End of a match: the client calls `applyMatch(profile, { xp: matchXp(...), result, row, outcome, humans, used, now })`,
  then `commit(G, 'match')`. `G.result.xp` keeps its shape `{ gained, before, after, levelBefore, levelAfter, unlocked }`
  (`unlocked` = names of shop items the new level opens) and `G.result.pay` is the value `applyMatch` returned.
  A repeated or replayed end message never pays twice. Spectators (no board row) earn nothing.

### 12.5 Shop and money screens (`src/ui/shop.js` + `src/style/shop.css`, opened from the home screen)
How they look and what stands where: 15.5 and 15.6. What stays true:
- Home shows the cash beside the level, and one **Shop** button. The daily reward is claimed with one tap (a small card on the home screen while
  there is one to take, or the Cash tab), never a blocking pop-up.
- Tabs: **Weapons** · **Finishes** · **Tracers** · **Boosts** · **Cash** (today's tasks and the daily reward; the real-money packs when `Pay.enabled`;
  the code field when `Pay.canRedeem`). Buying asks once ("Buy Volt for 1,200?").
- Results: the cash of `G.result.pay.cash.parts`, level rewards, finished tasks and the new balance. If `Ads.ready()`, one button "Watch an ad:
  double the match cash" (`Ads.rewarded()`, then `grant` the same amount once).
- Fair play: the host has the switch in the Match sheet, everybody reads it in the rules, and the line of what is played says it when it is on.
- Everything fits phone landscape from 640x360 up, with tap targets of at least 44 px, readable over the picture behind it,
  keyboard/gamepad reachable like the other screens, and no layout shift when cash changes.

### 12.6 Real money (`src/client/pay.js`, settings in const.js `PAY`)
- Products are `PRODUCTS` in economy.js (cash packs, a one-time starter pack, Double Cash). `Pay.buy(productId)`:
  provider `'links'` opens the product's hosted checkout page (`PAY.links[productId]`, any payment service) in a new
  tab; the buyer then redeems the code they are sent. Provider `'test'` (only when a test harness sets
  `window.__ptPayTest = true` before the page boots; never by a URL parameter or a setting, which would hand out packs
  for free) delivers at once after the confirm sheet. Provider `'off'` (the shipped default until the owner connects a payment
  account) hides the packs.
- Redeem codes: a code is a signed message (ECDSA P-256, SHA-256) naming a product, checked offline against the public
  keys in `PAY.keys`; one use per profile (`profile.codes`). `tools/codes.cjs` makes key pairs and codes. A code can
  also arrive as `?code=...` on the game link: `Pay.linkCode` holds it, the shop puts it in the code field, and it is
  never redeemed without a tap. The private key never enters the repository or the build.
- `Pay`: `provider, enabled, canRedeem, linkCode, help, ready` (a promise: keys loaded), `products()`, `buy(productId)`,
  `check(code)` (what a code is, without using it), `redeem(code)`. Refusals are `{ ok: false, why, text }` with a ready
  line in `text`; `why` is one of `off, bad, used, expired, owned, full, pending` (checkout opened; + `url`), `blocked`.
- Licence keys from the shop itself (`src/client/licenses.js`, wired into `Pay.redeem`): with
  `PAY.gumroad = { ourProductId: gumroadProductId }` a buyer pastes the licence key Gumroad e-mails them and the game
  asks Gumroad's public verify call what it is for. `Pay.canKeys` / `Pay.canCodes` say which kinds this build takes;
  `Pay.opened(productId)` remembers the checkout that was opened so its product is asked first. Gumroad counts the
  uses, so one key pays out on one device only. A claim that was begun is noted on the device first (Store `claims`),
  so a lost answer never costs a buyer their pack; an owned one-time pack leaves the key unused; guesses are slowed
  down (8 tries per 5 minutes). More refusal reasons: `refunded, net, slow`. In links mode the shop's Checkout button
  is a plain link (works in every viewer). (Checked live on 2026-12-22: the call answers pages on
  other sites. Lemon Squeezy was dropped: it takes no new sellers and closes in March 2027.)
- Honest limits, to be told to the owner: with no server, purchases live on the device and a determined cheater can
  edit their own save; one code can be redeemed once per device, not once in the world. Accounts and a small server
  fix both and are the next step once there is revenue.

### 12.7 Rewarded ads (`src/client/ads.js`, settings in const.js `ADS`)
- `'off'` by default. `'gpt'`: a Google Publisher Tag rewarded slot for the ad unit in `ADS.unit`; the script is only
  loaded when the provider is on. `'test'`: a 3-second stand-in for demos and tests, switched on like the store sandbox
  (`window.__ptAdsTest = true` before boot). A reward is granted only on the provider's "granted" signal. One ad is
  fetched when a match starts and shown only when the player asks; `Ads.ready()`, `Ads.rewarded()` -> `{ ok }`, and the
  bus event `ads {ready}` when an offer comes or goes.

### 12.8 Ownership for this round
| Area | Files | Owner |
|---|---|---|
| Core (economy.js, const.js, store.js, state.js, flow.js, main.js, index.html, build.cjs, engine.js, SPEC.md) | orchestrator | ask in your report |
| Rules | src/host/host.js, src/host/bots.js, src/client/client.js, src/client/input.js, src/net/net.js + their unit tests | rules agent |
| Shop and screens | src/ui/shop.js, src/style/shop.css, src/ui/screens.js, src/style/screens.css, demo/shop.demo.js | shop agent |
| Looks and feedback | src/render/viewmodel.js, src/render/fx.js, src/render/actors.js, src/hud/hud.js, src/style/hud.css, src/audio/audio.js + their tests/demos | looks agent |
| Money | src/client/pay.js, src/client/ads.js, tools/codes.cjs, test/unit/pay.test.mjs, test/unit/economy.test.mjs | money agent |

## 13. Feel round: healing, one-life rounds, boss waves, the win moment (owner direction) — overrides anything above that disagrees
The owner wants the things that make real-world laser tag exciting: short tense rounds with friends, real cover that
matters, drones that build up to a boss, a win that feels like a win. Own names, own rules, own look: never copy
another game's names, characters, art or screens. The simple interface of section 12.1 stays as it is.
All numbers and names live in `src/core/const.js` (already added: `RULES.regenDelay/regenRate/oneLifeDmg`,
`END_MOMENT`, `livesOf`, `oneLife`, `noHeal`, `BOSS_EVERY`, `BOSSES`, `bossOf`, `PERKS`, `PERK_IDS`, `PICK_S`, and the
lines `final_min`, `boss`, `boss_down`, `perk`). Use them; do not re-derive them.

### 13.1 Healing (every mode)
- Out of fire for `RULES.regenDelay` s, a living player's health grows back at `RULES.regenRate` per second up to
  `RULES.hp`. Lobby drones heal like people. Wave drones (bosses, escorts, upgrade targets) never heal. Shields and
  armor are not healed. "Out of fire" = since health or shield was last taken (`hurtAt`, set in `damage()`).
- No healing in the final minute: `noHeal(set, left)` (ffa, team and zone, matches longer than 90 s, 60 s or less on the
  clock). At that moment the host says `final_min` INSTEAD of `one_min`. Last Stand keeps `one_min` and keeps healing.
- Client: `G.self.healing` (bool) — true while my health has grown by healing within the last 0.4 s. A respawn or a
  med kit is not healing (a jump of more than 8 between two snaps is not healing). `G.noHeal` (bool) each frame from
  `noHeal(G.set, G.clock.left)` while playing, else false. `G.endAt`: `G.now` at the moment the result arrived
  (0 outside a finished match); the HUD's end moment and Flow's wait are timed from it.
- Why it matters in the real world: step behind a real wall for five seconds and you are back in the fight.

### 13.2 One-life rounds (`set.lives`)
- `set.lives`: `0` = respawn (default) · `1` = one life each. Host option key `lives` (0 or 1, anything else refused);
  `defaultSet()` has `lives: 0`. It only changes `ffa` and `team`; `zone` ignores it; Last Stand always uses
  `MODES.horde.lives`. `livesOf(set)` and `oneLife(set)` are the only places that decide.
- When `oneLife(set)`:
  - Everyone (lobby drones too) starts the round with `lives: 1`. Tagged out = out for the round: `out = true`, no
    respawn, `outAt = now`. In the snap an out player is `alive: false, lives: 0`.
  - Every point of damage to a PLAYER is multiplied by `RULES.oneLifeDmg` (turrets are not affected), own explosives
    included.
  - The round ends with reason `'last'` once at most one side is still in, in that tick or, when the last guest out may still
    have a shot under way, up to 0.5 s later (6.1.2: if that shot tags the last one in, it is a draw) (ffa: one player; team: one
    team), or no human who is present is still in. Whether the round is a contest (two or more sides) is decided when
    the match starts, at the first count of the countdown: if the only opponent drops during the countdown, the round
    is over as `'last'` at "Go" (with `secs: 0`), not when the clock runs out.
  - Winner, for `'last'` and for `'time'` alike: ffa — the only player still in; several still in: most tags, then most
    health, else a draw. team — the team with more players still in, then more team tags, else a draw. Nobody in: draw.
    A player whose phone has gone quiet (`away`) cannot be tagged, so they do not count as still in for the winner or
    for the board's `out` flag: an away player never wins a round by waiting it out.
  - Board order: players still in first (tags, then health), then the others, the last one out first (an away player
    who was never tagged leads that second group).
  - A draw in free for all names the players who share the top: `winner.ids` (two or more ids; respawn rounds too).
    `matchOutcome` is `'draw'` for them and `'lose'` for everyone below; the results name them ("You and Viper tied
    at the top with 4 tags."). A host that sends no `ids` gives everyone a draw, as before.
  - A player who joins a running one-life round, or comes back to it after his place was given up (Leave, or 20 s without
    a line: 15.9), is out until the next round (a returning player keeps the state their record had).
- Result: `reason` may be `'last'`; board rows gain `out` (bool) and `w` (the blaster in hand at the end; all modes).
  The result gains `secs` (whole seconds of play, 0 when it ended in the countdown; the time a second chance stood on
  offer, 13.16, is not play).
- Economy (short rounds must not be a cash farm): the `played` and `win` parts of cash and XP are multiplied by
  `min(1, secs / 90)`; a result without `secs` counts as full length (old saves, old hosts). Tags, assists and the
  other counts pay as before. The daily tasks that count matches ("Play", "Win", "with a friend") count the same
  share: a run ended the moment it began is no match played, three wins of 30 s are one win. What is left of a share
  stays on the task (`part`, between 0 and 1) for the next match of the day; the task list shows whole matches.
- What a tag pays alone (`tagWorth(q, foes, mates, space, one)` in economy.js). Bots that follow the player (6.3.1) make a match longer and tags fewer, so an hour on Veteran would have paid an eighth to a third less than before, on
  Elite up to half. Therefore the tag of a bot is worth 1 to 2.7 times a tag (one life each: to 3.5; `WORTH_MOST`), by how good he was at that moment (Rookie = 1), how many were against the player and with him, and the space. `kill.worth` says it with the
  tag, `result.worth` is the mean of the match (three decimals; both left out at 1). `matchCash` and `matchXp` multiply the tags with it (`worthOf(result)`; cash the headshots too) and nothing else. It counts only with exactly one
  person and at least one bot on the board; a value from outside is held to 1 .. 3.5. In the real world only: the range pays as ever. Nothing new on the screen: "+N" at a tag and the line "14 tags" show what is paid.
  The one exception: a friend was in that match, however short. Then the whole match is one with friends and every tag pays 1 (the friends bonus comes on top), the ones made alone too, whose "+N" had said more.
  No way to farm it: it needs tags of bots who are good at that moment. Idling pays nothing, losing on purpose makes them mild (0.5 to 0.8 of the honest hour), leaving at the first or third time down 0.2 to 0.8 of it,
  leaving a one-life round after one or two tags 0.5 to 1.1 of it.
  Measured with 1, 3 and 7 bots in all three spaces for the measured player, Veteran and Elite, against before the bots followed him: cash 0.90 to 1.09 with respawn, 0.92 to 1.11 with one life each (XP 0.93 to 1.12 and 0.95 to
  1.17). With respawn an hour on a harder skill pays 0.98 to 1.14 of one on the easier one, with one life 0.94 to 1.13, but for one bot on the field (Elite 0.88 of Veteran, 2,000 cash an hour).
- Board rows carry what is the player's own (13.11): `secs` (seconds they were in the match, at most the result's),
  and in Last Stand `waves` and `bosses` cleared while they were in the squad. Pay, XP and the "waves" record use the
  row's numbers where the host sends them (someone who joins a run late is not paid for the waves before they came),
  and the shorter of the two `secs` for the "played" share.
- Flow (13.6): a hosted game starts as a one-life round of 3 minutes in the real world, and as respawn / 5 minutes on
  the training range. Solo practice keeps respawn unless the player picks one life.

### 13.3 Boss waves (Last Stand)
- Every `BOSS_EVERY`-th wave is a boss wave: `BOSSES[min(n / BOSS_EVERY - 1, last)]`; past the list the last boss
  returns with +25% health for each further round. Its health is `hp x (1 + 0.35 x (humans - 1))`.
- The boss wave is the boss plus `escorts + humans - 1` drones (Veteran or better). When the boss's health first drops
  under 2/3 and under 1/3 it calls two more escorts.
- The boss is a wave drone record (`wave: true`, `bot: 3`) with `boss: '<id>'`, `hpMax`, `hp = hpMax`, and the boss's
  name in capitals as its `name`. Snap players gain `boss` (only on a boss) and `hpMax` (only when it is not
  `RULES.hp`). The head is its weak point (the weapon's `headMul`, as for everyone).
- `ents.wave` gains `boss` (player id of the living boss, or null), `perks` (`{ medic, overclock, plating, siphon }`
  stack counts, always all four keys) and `pick` (seconds left to choose an upgrade, else 0).
- Event `wave {n, count, boss}` carries the boss id on a boss wave. The host says `boss` instead of `wave` when a boss
  wave starts and `boss_down` when the boss falls.
- Result gains `bosses` (number brought down). Economy: `CASH.boss` 100 and `XP.boss` 150 each, capped like the
  other counts.
- Bots: a boss fights like an Elite drone that keeps `spaceOf(set).fight x 1.3` away (sim: 16 m), moves at 60% speed
  and fires longer bursts (6-10 shots) with longer rests (0.8-1.4 s). No new weapons. Client ray tests and the HUD use
  the boss's `size` for its body and head.
- Test hook: `Host.skipToWave(n)` — only when `ctx.G.test` is set (`?test=1`), otherwise it does nothing: the next
  wave that starts is wave `n` (so a test can reach a boss wave at once).

### 13.4 Upgrades (Last Stand) — "tag one to take it"
- When a boss wave has been cleared, the host offers three different upgrades from `PERK_IDS` (never one at its `max`;
  seeded `H.rng`). Each is a target: a wave drone record without a mind — `wave: true`, `bot: 1`, `perk: '<id>'`,
  `hp: 1`, `name` = the upgrade's name in capitals. Never created in Bots, never moves, never shoots, never counted as
  a drone of the wave, immune to turrets, blasts and other drones.
- Placement: on a circle around the first living human, radius `spaceOf(set).near + 1` in the real world and 6 m on the
  range, 24 degrees apart, the middle one straight ahead of where that human looks.
- The first living human whose shot hits one takes it, for the whole squad. It is no tag: no `kill` event, no `dmg`
  event, no score, no streak, no cash. Events: `perk {op: 'offer', ids: [player ids]}`, `perk {op: 'take', id: '<perk
  id>', by, at: [x, y, z]}`, `perk {op: 'gone'}` (time ran out). All three targets leave in the same tick. The host
  says `perk` when they appear.
- `ents.wave.pick` counts down from `PICK_S`; the next wave waits for it. Taken: the next wave starts 3 s later.
- Effects, host only: `medic` — every human back to full health, +1 life (never above `MODES.horde.lives`), anyone out
  comes back; `overclock` — humans' blaster damage on drones x (1 + 0.15 x stacks); `plating` — at the start of every
  wave each human's armor is raised to at least 30 x stacks (the field boosts use); `siphon` — the human who tags a
  drone gains 8 x stacks health (never above `RULES.hp`).
- Snap players gain `perk` (only on upgrade targets). The client needs no new hit code for them: they are players of
  normal size.

### 13.5 HUD (`src/hud/hud.js`, `src/style/hud.css`)
- Healing: the health bar shows it while `G.self.healing` (`.h-vitals.is-heal`: a soft green pulse and a small plus at its end).
  While `G.noHeal`: `#hud.noheal`, and a small "NO HEALING" tag hangs under the clock (pro) or stands as a line under
  the clock and the score (simple, 13.18).
- One-life rounds: the score block shows who is still in instead of the tag target — ffa `#hudIn` ("IN" + number of
  players still in); team: each team's players still in. Tagged out: the screen reads "OUT THIS ROUND", keeps who tagged
  me and with what, and shows "n still in" where the countdown was. No "BACK IN". With friends in the real world: 15.9, "Who is out".
- Boss: `#hudBoss` at the top centre (pro: under the score block; simple: at the very top, 13.18) — the boss's name and a health bar (`hp / hpMax`) while
  `G.ents.wave.boss` is alive; the first time in a match a hint "Aim for the head".
- Upgrades: while `G.ents.wave.pick > 0` a banner "PICK AN UPGRADE" with the seconds left and "Tag one to take it" (simple: on the
  top line, for under it hangs the sign with the name of the upgrade straight ahead; meanwhile the announcer is only heard, a note comes in below it).
  When one is taken: a toast with its name and what it does. Owned upgrades sit as small chips `#hudPerks` (name and
  stack count) for the rest of the run.
- The end moment: when the result arrives (bus `end`) the HUD hides its controls and shows `#hudEnd` over the live view
  for `END_MOMENT` s: "VICTORY" / "DEFEAT" / "DRAW", Last Stand "WAVE n", with one line under it (mode and players).
- Bring `test/e2e/hud.cjs` up to date with the simple interface of 12.1 (it still expects the pro layout by default).

### 13.6 Screens and Flow (`src/ui/screens.js`, `src/style/screens.css`, `src/flow.js`)
- The host has a "Lives" choice in the Match sheet (`#lbLives`: Respawn | One life), shown for ffa and team only. Guests read it in the
  rules (`#lbLivesNote`). Solo: the same choice (`#scLives`), remembered with the other choices of a solo match and
  passed to `Flow.practice` as `lives`. That bots follow the player (6.3.1) is felt, not written.
- `Flow.create()` starts the lobby with `{ lives: 1, mins: 3 }` in the real world and `{ lives: 0, mins: 5 }` on the
  range. `Flow.practice(opts)` passes `lives` on.
- Practice starts a new player (nothing saved) on Last Stand, in a room.
- Results open `END_MOMENT` s after the end message. Headlines for a one-life round: the winner "LAST ONE STANDING"
  (team: "LAST TEAM STANDING"), everyone else "TAGGED OUT", or "DRAW". Last Stand adds the bosses brought down.
- Podium `#scPodium` for ffa results with two or more people (bots alone: none): places 1, 2, 3 from the board order as blocks
  (`.sc-pod[data-place]`: name, the blaster's icon and name, tags), the winner's block the tallest and in the middle.
  It must fit 640x360 together with everything else; nothing may be pushed off screen.
- The numbers on the results screen (cash, XP) count up from zero in about 0.8 s; at once with
  `prefers-reduced-motion` or `?test=1`. While they run (13.15): a soft tick (`ui_cash`) about every 75 ms that climbs
  in pitch, the lines the totals are made of arrive one after another, and "You have" climbs from the balance before
  the match to the new one. A tap anywhere on the results lands every number at once, without a sound.
- Real-world lobby: each phone tells the host whether its camera is on (`cam` in the `in` message, `cam` in the lobby
  row: true / false / null = not said). A player with a location and the camera off reads "No camera" instead of
  "Ready", and the host's foot line says "<name> has no camera on. You can still start." (start is not blocked). The
  location row reads "Searching…" while it is looked for and "Refused" after a refusal.
- Fire rate (8): a blaster with a gap of 0.35 s or more (Scatter, Longshot) holds one shot and 0.2 s of slack in the
  host's bucket, never a second shot, so two pulls cannot land half a second apart; faster blasters keep the 0.35 s
  of bunched packets they had. The client keeps each blaster's own ready time across swaps (a swap away and back
  does not make a slow blaster ready early: ready is the later of the draw and its own gap).
- Names (originality): the rank names are Recruit, Runner, Marksman, Vanguard, Specter, Paragon, Apex. No name a
  player can read may be one of another game's names (`test/unit/names.test.mjs` holds the list and checks every
  `name` in `const.js` and `economy.js` and the phrases in `src/`).
- The tag feed gives a name 11ch (as the target plate does), so a name of two words (`readyName`, 15.9) is read
  whole. On a narrow stage (`#hud.slim`) it is 10ch, which still holds it, and the line gives up some air between its
  parts instead, so that two long names stay clear of the banner in the middle.
- A phone that enters a running real-world match without its lobby (joined by code, back after a reload or a lost
  connection) has camera, motion and location off: after 2.2 s the play screen offers one button, "Switch the camera
  on" (`#btnAimAsk`, the same place as "Switch on motion aim" on the range), which goes through 13.12 and then
  `Flow.prepAR()` with the location only where the match uses it (15.2). Not while the player is down (but a friend who came in while the round runs: 15.9), not in solo practice, and not again after a refusal. While a sheet is
  open over a match the HUD is hidden (stage class `sheet`), so no play button lies on top of it.
- Solo practice in the real world when the camera or the motion sensors cannot be had: a page gives the sensors' own
  reason and two ways on, the range or try again (`askRange`, 15.2). Called without `refused` (tools, tests, a try-out)
  `Flow.practice` goes on to the range by itself and a toast says why.
- The first real-world start (after "Continue" in 13.12): a cover "Starting…" (`#scStarting`) stays over the home screen
  until `Flow.practice` is done, so nothing under it can be tapped in the seconds the phone takes over the camera.
- Tap targets (12.5): choice buttons (`.sc-seg-b`) and the sliders' touch height are 44 px at every size; the sheets
  scroll where that needs room. Labels that carry a message are never cut short.

### 13.7 Render (`src/render/actors.js`, `src/render/fx.js`)
- A boss is the drone rig scaled by its `size`, in its `tint`, with a larger plate (name and a health bar from
  `hp / hpMax`); since 13.21 each boss also wears its own accent. An upgrade target is NOT a drone: a floating canister of our own design (a short hex capsule with a
  glowing band in the upgrade's `tint`, slowly turning and bobbing, centre about 1.1 m up so the normal body hit volume
  fits it) with a two-line plate: the name and what it does (`PERKS[id].text`).
- Fx: a boss going down is a bigger burst than a drone; `perk take` is a ring burst in the upgrade's tint at `at`.
  Fix `writeNumbers`: it allocates every frame (test/e2e/fx.e2e.cjs "Fx.update does not allocate").

### 13.8 Ownership for this round
| Agent | Files |
|---|---|
| rules | src/host/host.js, src/host/bots.js, src/core/economy.js, test/unit/host.test.mjs, test/unit/host.soak.test.mjs, test/unit/bots.test.mjs, test/unit/economy.test.mjs |
| client | src/client/client.js, src/core/state.js, test/unit/client.test.mjs, test/unit/client.integration.test.mjs |
| render | src/render/actors.js, src/render/fx.js, their demos and test/e2e/actors.e2e.cjs, test/e2e/fx.e2e.cjs, test/e2e/fx.eval.cjs |
| hud | src/hud/hud.js, src/style/hud.css, demo/hud.demo.js, test/e2e/hud.cjs, test/e2e/hud.shots.cjs |
| screens | src/ui/screens.js, src/style/screens.css, src/flow.js, demo/screens.demo.js, test/e2e/screens.cjs |
| integrator (after the five) | tools/playtest.cjs, tools/artest.cjs, tools/show.cjs, and any file where two modules disagree |
`src/core/const.js` and this file belong to the orchestrator: ask for changes in your report (`contractNotes`).

### 13.9 Edge pointers (`src/hud/pointers.js`, `src/style/pointers.css`) — orchestrator
- A bot the player cannot see is the commonest reason to feel lost in the real world. `#ptr` (a sibling before
  `#hud`) points at the bots that are outside the picture, **two at most** (`MOST`): the nearest one, with its metres, and
  whoever hit me in the last 4 s, without; when nobody did, a boss. An upgrade to pick is always pointed at (up to three a
  side). One chevron for "turn a little", two for "behind you"; a boss or an upgrade shows its name; colour = hostile red, or
  the boss / upgrade tint. Until 27 December there were three a side, all with metres: six numbers beside the thumbs.
- `pick(list, w, was, mem, out)`: the arrow with the metres stays with its bot until another one is nearer by 1 m and 15 %
  (`NEARER`), so it does not jump from side to side. An arrow moves twice towards the edge when it comes to a new bot, then
  stands still. The first one a phone ever shows says "Turn" for 3 s (`Store` key `turned`), after that never again.
- Places: on the simple screen at the edge, 5 px clear of a camera island, at 43 % of the height, between the read-outs and the thumbs.
- Shown only in play while the player is alive, not paused, not scoped in and the scoreboard is closed. Never over a
  button, the feed, the chips or a plate. Refreshed 10 times a second; with reduced motion nothing moves when one comes.
- `sideOf(x, behind, w, was)`: which edge. A drone straight behind keeps the side it had (no flicker); a drone
  behind is mirrored by the projection, so its side is the opposite of where it lands.
- Tests: `test/unit/pointers.test.mjs`; `peek/ptr-check.cjs` style end-to-end (turning the way a pointer shows
  brings its drone into view).


### 13.10 Lock-on (`src/render/lock.js`, `src/client/vision.js`) — orchestrator
The person the camera sees in my sights is where my friend is: their plate, health bar, armour bar and the hit
numbers hang over the person in the picture, not over the spot their GPS reports.
- `Lock.update(dt, now)` runs before `Actors.update`. The lock is live while: real world, phase `play`, I am in, my
  target (`G.self.target`) is a real person who is in, and `G.pose.seen === true` with a `G.pose.box`. A person who goes out
  keeps it for as long as the camera has them (13.20: who it is that the camera shows), also when they walk away from the dot and stand beside it
  (`G.pose.found` with its live `body`; until two looks with their place in the picture have not shown them, or 1.2 s without a look), never over to somebody at quite another
  distance (`Who.near`: a passer-by, a lamp far down the street). It outlives a
  blink of the detector by 0.3 s, then lets go (eases out; in 18/s, out 7/s). A different person starts a new lock.
- The lock hangs on `box.body`, the whole body, which the finder moves every frame: a point 5 % of its height above it, in the middle (over their chest, `body.cx`, where the points of the body tell it: 11.2.4),
  clamped to 27–80 % of the screen height and 10–90 % of its width, becomes a direction in the world with the camera as it is in that frame, and the plate, the OUT
  sign and the light on the person follow it at 45/s, by day and in the dark. The distance is `box.away`, kept within the GPS distance ± both phones' error when there is a
  live fix. When nobody is seen for a moment it stays put in the world (it does not swim with the phone).
- `Lock.of(id)`: the lock on this player, or their mark beside the dot (`Lock.marks`, 13.20), with the same fields (x, y, z, dist, k, going, body). Light, sign, plate and radar read it, so there is one way to draw both.
- A sighting without a body (a test, an older finder) does as before: one a pass, a box on the edge of the cut (`box.cut`) counts only when there was none of the whole
  person in the last 1.5 s.
- `Lock.anchor(id, x, y, z, known, out)` blends from the place of 13.24 to the lock by `Lock.k` (or jumps to the lock when
  nobody knows that place). Actors draw the plate with its bars there and fade the ground ring and the glow out;
  Fx anchors hit numbers there. A friend with no usable position gets a plate only while locked.
- For whoever draws on the person: `box.body` {x, y, w, h, cx, cy} is the whole body on the stage at this moment (cx, cy: the middle of the chest), hair to shoes, also where the picture cuts it off (then it
  reaches beyond the glass). One object, moved every frame, smooth between looks; `box` itself is still a new object every pass. `box.away`: how far away
  they are, metres, always a number. `box.id`: the same number as long as it is the same person without a break; a new one as well when the phone
  has turned away from where they were by more than they can have walked, or when somebody else in the picture is nearer to that place (`place`). `box.yaw`: the direction they were seen in. `G.pose.found`: the last person a look showed, in the
  sights or beside them, as directions {yaw, pitch, hw, hh, at, m, part, away, id}, with `body` as above (every frame, also beside the crosshair) and `miss`: how many
  looks have had their place in the picture since, and nobody there.
- HUD: while the lock holds, the target tag under the crosshair is hidden (the plate says it) and the scope shows the
  lock's distance. Three trigger pulls in a row, no more than 3 s apart, at nobody the camera sees (`pose.seen ===
  false`, not hitting a drone or a turret, no hostile drone in the picture) while a real opponent is in the match:
  the prompt line says why, for 2.4 s, at most once every 8 s. One line, the first that is true:
  1. the camera has shown somebody in the last 3 s (`G.pose.found`) and they are out (13.20): "NAME is out";
  2. it has shown somebody who is in: "Keep the dot on them"; not somebody who is none of us (11.2.1): three pulls at them count as pulls at nobody, and the ring round the dot stays that of an empty sight;
  3. the picture is black (`pose.blind`), or it is dark (`pose.dark`) and the camera has found nobody for 20 s of play: "Too dark to see players. Play near a lamp.";
  4. else "No player in your sights". Friends found and tagged in the dark never make it say that it is too dark.
  A hit confirmed in the meantime (11.2.1) takes the words back, all four. The ground line of 13.13 goes first: for 4 s no hint comes beside it. Never in GPS-only matches or
  while the camera check is off.
- **"Too close. Step back."** (`tooClose` in sights.js, `Lock.near`). We both look at our phones, so two friends can walk into each other. Whoever is under the dot and fills so much of the picture stands at arm's length: one line under
  the dot, one short buzz, and no plate over the face meanwhile (actors.js) nor a name beside the dot. It goes by how wide the looks see them (`box.span`, metres per metre away), not by the distance, which is a guess for somebody whom the
  picture cuts off (3 m at 0.9 m). Wider than 0.42 in two looks and for 0.6 s; it stays 1.5 s at least and 3 s at most (it stands where Reload stands) and comes again after 5 s at the earliest. It never blocks the trigger, and it is for
  anybody the camera sees, a player or not. Measured with the real finder on 86 people of free photographs, cut as a phone at that distance shows them: wide enough are 95 % at 0.9 m, 93 % at 1 m, 77 % at 1.25 m, 45 % at 1.5 m, 2 % at 2 m and nobody at
  2.5, 3 and 4 m (the widest there: 0.35). Somebody much wider than tall, and not as tall as the picture is, holds the arms out to the sides: that is no measure and says nothing (`spanOf`), also about the looks before it. Otherwise, cut off at the side, they stay as wide as the widest look had them (`spanNext`). Tests: `near.test.mjs`, `finder.test.mjs`. `Lock.near` is true in the countdown as well, but the line itself stands only in play.
- **Everybody the camera sees has a mark** (`src/render/seen.js`, `src/client/named.js`; drawn by actors.js, `drawSeen`). Whoever the finder follows (`G.pose.others`, 11.2.1), in the sights before the lock has them or beside the
  dot, has four thin corners round the body from the first look on, so that I see at a glance whom the phone has found. No bar, no panel, no button, nothing on the person.
  - The look: a line of 1.8 px with a tight dark edge, which is seen on a white wall in the sun, in a room and in a street at night; corners a quarter as long as the mark is wide (6 to 22 px), 4 to 7 px of air round the body, never
    smaller than 20 x 32 px. Opponents have sharp corners, team-mates round ones, both in the colour of their side; whoever nobody can tell is white. The name stands over it in letters alone (the card of a perk without its panel, one of the 28
    places of the plates). A mark is one more quad in the batch that nothing hides (mode 8), so it costs no draw call.
  - A friend two metres away is taller than the picture: the mark goes as far as the glass does, from 18.5 % of its height (under the score) to 8 px over its foot, and when there is no room over it the name stands at its corner, towards the middle.
  - It moves with the body in every frame. At the first sight of somebody it closes in on them from 1.4 times its size (at most 46 px outside) within 0.3 s: that is the sign that the phone has found somebody. Found again within 3 s about there they have it
    without the motion; with reduced motion it only comes up. Nothing blinks: one way in, one way out. There is no sound: the game has none that fits. After one look it has 0.7 of its strength, from the second one on all of it.
  - It is gone 0.8 s after the look that should have shown them and did not, or that should have been and was not (`late`), and the last 0.3 s of them it fades. Meanwhile it stays where they stood in the world. Whoever is followed anew within 0.7 m of it (and 1.5 m for every second)
    has it on. Whoever I have turned away from no look could have shown: when I come back within 1.6 s it is there at once; a look that misses somebody seen last more than 1.2 s ago takes it away. What is left of a mark goes at once when its name is seen somewhere else.
    While the lock has somebody, a mark without a name goes with the first look that does not show anybody there, if the looks have been following that one for less than 0.6 s, or if its name has gone to somebody else (`allowed`): one look takes a friend who runs for somebody new, and then it stood a step behind him for 0.8 s. Whoever has been standing there longer does not blink. Measured (whole matches with points, looks of 67 ms, 20 of 20 s each, one look
    in twenty misses somebody; frames with a mark where nobody stands): a friend who runs to and fro 8 m away with his arms out 27.6 -> 19.9 %, 4 m away 54.2 -> 34.4 %, two who cross 47.0 -> 43.3 %, one who dodges 1.2 -> 0.9 %; three who stand beside each other have a mark or the plate in 98.6 % of the frames as before, two who cross in 82.7 % (83.6). Its price: marks come or go a little more often, 1.7 times a second for who runs 8 m away (1.5), 2.8 for two who cross (2.2).
  - None on somebody who is out (they have their sign, 13.20), on whom the lock's plate hangs (it makes way as the plate comes, `1 - Lock.k`, at the place where the plate hangs, whatever name it says), at arm's length, where a look cannot tell whether it is the one who is
    out (`Lock.maybe`), while I am out, and for nobody at all when no real friend is in the match: whoever walks by is none of us. In the countdown there are marks and no names.
  - The name (`signOf` in named.js, asked once for every look) stands there when the game is sure: it is the one answer of `nameOf` (11.2.1, "Who is this?"), the same that the plate and the shot go by, but nobody has asked for the names beside the dot, so here it has to be `sure` as well. With one friend it always is. Otherwise a roll call has shown
    him (or everybody but him), or the phones alone (GPS, compass, size, a tie of two phones) say the same as all of it together, by more than `LEAD`, and it stays until that is under `LET_GO`. What the clothes have taught the phone without a roll call does not count here, nor whom I have had in my sights, for that came of the clothes too; and in a Room, where
    there are only a compass and a size, there is no name beside the dot before a roll call. One name stands on one mark, and not beside the plate that says it; where a plate or a sign of theirs says it already it is left out. Measured (12 matches of 60 s with the game's own code and made-up people, GPS, compasses and clothes as in `clothmatch.mjs`; of 100 marks beside the dot: with the right name / with a wrong one),
    before > now: Yard with 2, 3 and 5 friends 84 / 6, 60 / 21 and 47 / 11 > 76 / 0.3, 32 / 1.5 and 4 / 0.2; Field 86 / 6, 76 / 9 and 56 / 13 > 84 / 0.5, 71 / 0 and 41 / 4; Room 54 / 18, 34 / 32 and 18 / 12 > none. After a roll call: Room 86 / 4, 92 / 3 and 81 / 3, Yard 95 / 1, 94 / 2 and 93 / 1, Field 94 / 1, 94 / 0 and 92 / 1.
  - The side: with the name, or when everybody it could be is on the same side, so in a free-for-all everybody is an opponent. White: both sides fit, or none (a passer-by where no phone of ours is), or it is none of us (11.2.1, "None of us"). Somebody who is out fits by one in ten (`MAYBE`): white. By one in four (`OUT`): no mark.
  - Measured in the lab with the game's own code and made-up people (friends 3 to 12 m away who walk, GPS 5 m and the compass 10 degrees wrong, I look from one to the next every 2 s; 20 matches of 16 s): of the friends in the picture, a mark or the plate is on
    95, 93 and 92 % of 2, 3 and 5 friends with looks of 67 ms, 89, 86 and 83 % with 167 ms; the plate alone is on 71, 56 and 41 %. A friend 24 degrees beside the dot has it 0.4 s after the phone has come to rest (0.5 s with looks of 250 ms). Of the marks beside the plate 54, 15 and under 1 % say a name, and fewer than one
    in a hundred of those a wrong one; in a Room without GPS none does with two friends or more, for nothing tells them apart until the lock is sure. Where nobody stands any more there is one 1 to 4 % of the time (somebody walks on while I look elsewhere). When one friend is out they carry a mark 1 to 2 % of the time with two friends, 2 to 13 %
    with three, and about 30 % with five, mostly a white one. About 0.02 ms a frame, nothing is made in a frame. Tests: `seen.test.mjs`.
- **One place, one message.** Everything that is said while a match runs stands under the dot (`.h-prompt`), one line at a time. In this order (`promptKind`): a grenade beside me, somebody at arm's length, a gadget without energy, who I got and "back in",
  "NAME is out", RELOAD, the hints above, low ammo, and last of all advice about the room: "Point at the floor and turn slowly" with its ring (17.3; `floorLine` in hud.js, kind `floor`). That one gives way to every other line, for 3 s to somebody in the sights, to every shot of mine and every hit on me (with 1.5 s it came for a blink again and again while somebody fought), for 4 s to a note in the corner, and comes
  back when the place is free; it is not there while I am out and not in a picture too dark for the network. The HUD tells the room in every frame whether its line is on the screen (`Room.read`), so its 7 s only run while somebody can read it.
  Before the match there is no fight: in the 3-2-1 the line stands under the number and nobody's name stands in the sights before "Go", in the lobby in the box with the camera and GPS checks, and "It is dark here ..." waits until it is gone (`careful` in engine.js).

### 13.11 Ending early keeps what you earned (`Host.endNow`, `Flow.endMatch`) — orchestrator
Leaving a run must never throw away what the player did in it.
- The pause menu of whoever runs the match (solo, or the host online) says "End run" / "End match" instead of "Leave
  match" while the match is in play. Two taps (the second within 3.2 s; solo: "Tap again: you keep your cash", host:
  "Tap again: ends it for everyone") call `Flow.endMatch()`: `Host.endNow()` ends the match with reason `'quit'`, the
  pause lifts, and the usual end follows for everyone in it: end moment, results, pay.
- A `'quit'` result has no winner (`winner.draw` outside Last Stand) and `matchOutcome` is `'draw'` in every mode: tags,
  assists, headshots, waves and bosses are paid as always, "match played" by its length (13.2), and nobody gets the win
  bonus or a win on their record. Results: "Match ended" (Last Stand: the wave headline) and a line that says it was
  ended from the menu.
- `Host.endNow()` only works in play and only once; in the countdown, in the lobby and for a guest the button is the
  plain "Leave match" as before (a guest who leaves gives up the match).
- Last Stand headline: "Wave N reached" from the first cleared wave on, "Run over" before that (never "Wave 0").
- Last Stand is a win only when the clock runs out AND at least one wave was cleared (`reason 'time'`, `waves >= 1`):
  sitting the clock out with nothing cleared is not a win, pays no win bonus and moves no "Win" task.
- The host is gone in the middle of play (the guest's page gave the connection up, or the host closed the match):
  `Flow.hostGone` calls `Client.endLocal()`. The match ends on the guest's phone with a result built from the last
  snapshot, `reason 'lost'`, no winner (`matchOutcome` `'draw'`): the guest is paid for what they did, with no win
  bonus, and reads "Match ended · The host is gone, so the match ended here. You keep what you earned" with "Leave" as
  the way on. Outside play (lobby, countdown, results) a lost host is a leave with the reason, as before.
- A host whose own page stood still for 28 s or more (`HOST_STALL`: the phone slept, the tab was in the background)
  is not handed the match by the guests it lost that way: if a player goes within 90 s (`STALL_BLAME`) of such a
  stall and the match then ends because the others are gone, it ends as `reason 'left'` with no winner
  (`winner.draw`), in one-life rounds too (instead of `'last'`). Results: "Match ended" and a line that says so.
- A profile is paid once per match (`profile.paidFor` = match code and number). A guest whose page reloaded during a
  match and who is back while the host still shows its result gets that result once (the host sends it to a
  returning player, `helloAtEnd`): the results open at once, without the end moment, and pay what the board row says.
  The same result sent again, or the host's own end of a match this phone already ended with `'lost'`, pays nothing more.
- One-life results say what happened: "tagged out all of" only when somebody on that side was tagged; a side that
  went away untouched "left the round".

### 13.12 Before you play (`safetyFirst` in `src/ui/screens.js`) — orchestrator
- Once per phone (`cfg.arSafety`), before the phone is first asked for its camera (15.2 says where): a sheet "Before you play" with a drawing and a
  line each for Camera ("Shows what you see. The picture stays on this phone."), Motion ("You aim by moving the phone.") and Look up ("Keep apart. Stay off
  roads and stairs. Never aim at strangers."): why the phone is about to ask, right before it asks ("Next, tap Allow."). True in a room and in a garden. "More" (`#btnSafetyMore`) has the whole
  of it: stop walking before you look at the screen, mind people who are not playing, and (`#scPrivacy`) that the camera picture stays on the phone and is
  never sent or saved; with friends, the position, in which direction and how far away this phone sees others (13.25), which bots this phone can see and a few open spots near the player (18.6) go only to the phones in the match, while it runs. And one sentence on the clothes: "To tell you apart, the phones keep a few numbers about the colours you wear:
  no picture, no face, only the phones in your match, and gone when the lobby closes." (11.2.1: in memory only, `Cloth.clear` when the match or the lobby is left, and at once when the host closes the game, also in the middle of a match, while the results are still up; `wipe` on the host.)
  "Continue" (`#btnSafetyOk`) remembers it and carries straight on (the tap is the gesture the permissions need). Closing the sheet any other way starts nothing.
- It is said here and nowhere a second time: the lobby has no note of its own. How to play keeps the lines for later.
- This is true and must stay true: no camera frame leaves the page (the person detector runs in the page, the depth network in its worker: 16.7), and nothing
  about a match is stored anywhere but the player's own profile on the phone.

**Phone check** (`src/client/check.js`, `src/ui/check.js`; Settings, only from the home screen): 20 seconds of looking with the
game's own parts, then twelve rows in plain words and a code of 24 letters with the numbers (`node tools/phone-code.mjs CODE`).
Nothing is sent. The button says that the camera is used and that up to 14 MB (the finder of people, on an iPhone also the points of the body) load the first time. After a match in the real world a 13th row says how that one ran (16.8).
"Not allowed" and "No sensor" are never mixed up. Closing it lets the camera go at that moment, not later. It does not say
whether the network lets friends through (both ends are on this phone).

### 13.13 Low light (`src/client/vision.js`) — orchestrator
- The person detector cannot see people in a dark room, and then every shot at a friend is refused as "nobody in the
  sights". About once a second the detector's cut is copied down to 8 x 8 px and its mean brightness (0..255) read:
  `Vision.luma`. `Vision.dark` (in the game state: `G.pose.dark`) turns true after two samples in a row under 38 and
  false again with the first one over 52 (`darkStep`); it is false whenever the detector is not running.
- "Too dark to see players. Play near a lamp." is said only when it is so: 13.10 has the order of the hints. The brightness never leaves the phone; that it
  is dark does (`dark`), so that the other phones can tell a night from a hand over one lens.
- In the dark the detector is shown several pictures laid over each other, with rules of their own (11.2.1). That reaches about 6 m, for people who stand or walk: 95 % of the
  shots on them count there (60 made-up scenes). At 10 to 14 m and at friends who crouch four shots of ten are still
  lost (62 and 59 % count; 9 and 26 % before; 16 scenes): do not promise the dark further out.
- `Vision.blind` (`G.pose.blind`): the picture has been under 6 for more than 20 s without a break. There eight pictures show one near person in three (mean 3 to 5), so
  "nobody" is not said: whoever is seen counts, else compass and GPS decide, at once, as without a detector (also through a wall), but only about a friend whose own
  phone says that it is dark too. A hand over the lens for a moment opens nothing, in a dark street neither (the 20 s start again with every picture that is
  not black). By day it opens nothing however long it stays there. What is left: in the dark, with a friend in the dark, 20 s of a covered lens still open a wall.

**The picture at night (`src/render/night.js`, called from `Engine.render`).** Under a mean of 78 (a camera that gives 60 in a dim room: under 95, for each of its pictures has half the light; `liftFor` gives back what `pose.thin` says it lacks, fading out towards daylight) the camera picture is lifted the
way a phone's night mode does it, the more the darker (a mean of 30 is shown as about 67, one of 14 as about 46), easing in and
out over a second or two. By day and on the range nothing of it exists: no canvas, no context, no filter. At dusk it must not come and
go at every turn: the canvas and its textures stay for 10 s after the last look that needed them. Out of the match, also from its
middle, everything is off at once (`nightOff` in the Engine).
- `#night` is a canvas exactly over `#cam` (same `object-fit`, same scope scale) and under everything drawn. It is redrawn once a
  camera picture, not once a frame. (1) The new picture goes to the chip, always with `texImage2D`, the whole of it: Safari copies a
  video on the chip only for that call (read in WebKit's `WebGLRenderingContextBase.cpp`; `texSubImage2D` paints it into memory first), and
  Chrome's shortest way hangs on it too. The last ones, kept as one, are turned to where the phone
  looks now (`Sensors.poseAt`, `turnMat`) and stay for 86 % where nothing moved (at 30 a second; for longer where the camera gives more, `holdFor`: the same time). What moved is told from copies eight pixels coarser,
  in which noise is averaged out; there only the new picture counts, so a running friend has no ghost;
  and the old one may show nothing that the new one does not have within two pixels, so walking past things leaves no double edges. (2) The curve
  `y = t (1 + g) / (1 + g t)` after a toe that keeps a camera's noise floor black; gentler round lamps; colour a little paler and
  taken from a coarser copy in the shadows, where it is noise.
- Steps: `full` (1280 px), `half` (800 px, simpler; weak chips start here), `filter` (CSS `brightness` on the video: no WebGL 2, a
  lost context, black pictures, frames lost in the first 12 s after it came on, the governor's word that it alone makes them late (`other`, 14.13), or a phone
  where the page itself needs more than 5 ms to hand a picture over). Only downwards; a new match starts afresh, also one that was
  running when the phone joined it. When the chip was taken away (a visit to another app) and the game's 3D view has come back, the
  night picture is tried once more in the same match. The filter's strength is `--lift` on `#cam` with the class `lifted`, never an
  inline filter: whoever is tagged out must see the street lose its colour too (`#hud.dead` in hud.css).
  `Engine.night()` says which. `Engine.nightPicture` is the calmed and lifted picture as a canvas or null; copy from it in the
  same task as `Engine.render`, its buffer is not kept. Nobody reads it: the finder lays its own pictures over each other (11.2.1), in the size and cut the
  detector needs, whether or not this canvas runs. What a camera picture costs with both on is under "Both at once" below. For the finder this one would be worth it only calmed: with the phone and the
  friend standing still, people in the very dark (0.02 lux) are found in 79 % of the looks with it, 38 % in the plain picture, 4 % in the
  plain picture lifted.
- The picture is one frame later on the glass than the video: `R.camLate`, which Sensors adds to the camera's delay, so what is drawn
  stays glued. The cut edge of real cover is drawn with the same pose, so it stands on the edge of the real thing in this picture too (18.8). `Engine.camLight` (13.20) is taken from the lifted picture: weapon, hands and bots stand in the light the player sees.
- A shot (not of a quiet weapon) and a blast light up the place for a moment, from the muzzle or the blast outwards; black stays
  black. `makeGlow`: at most one rise in 0.36 s, automatic fire is one steady glow; with "reduce motion" a quarter of it, slowly.
- `body.night` (really dark, not a lamp-lit room): `style/night.css` takes strokes, meters and letters back from white to a warm grey.
  Only what is white: low health stays amber, orange and red, the edge I was hit from and RELOAD red, what a tag paid amber. The lights of 13.20 that cover the
  picture (I go out, I am back) are grey at night and the tape is dimmer: the player looks at a dark street and has to see it again a second later. Out at night the view is as
  grey as by day, but under a much thinner veil (`.h-dim`: 0.1 in the middle instead of 0.5), or the lifted street would be black while the player walks in it. It comes under a mean of about 39 and goes after 4 s over about 56
  (`makeDusk`), so turning round under street lamps does not flip the colours.
  Once a match, after two dark looks: "It is dark here. Play only where you can see the ground." It stands with the notes in the corner; the hint under the dot
  waits until it has been read (13.10).
- **The phone's own lamp is not offered, on purpose.** It shines from beside my lens straight into my friend's. Worked out with the
  real detector on pictures of people at 0.3 and 1 lux, a lamp of 35 cd and two strengths of lens glare: with only his lamp on I find
  him in 0 to 76 % of the looks at 2 m and 0 to 75 % at 5 and 10 m, where it is 85 to 96 % without any lamp; with both on it is no better
  than none at 2 and 5 m (55 and 65 % at 5 m through a greasy lens) and worse at 10 m (10 to 85 %). Mine alone gains 4 to 10 points at
  0.3 lux and between -5 and 4 at 1 lux, at his cost. It would be an arms race that blinds both.
- **All at once.** The person finder (11.2.1), this picture and, with Real cover on, the depth network (16.5) read the same video, each its own way (the network gets a `VideoFrame`: a reference, no copy on the page, and never in the frame of the finder's cut): the chip gets it whole with one `texImage2D` a camera picture; in the
  dark the finder draws its cut of each new picture once into 320 x 320 (by day once a look), and the 16 x 8 px sample stays one a second. Neither can use the other's copy:
  one lies on the chip and may not be read back, the other is a small cut at the camera's own size. Only Sensors sets the camera (size, pictures a second,
  exposure); the finder's `luma` is what the camera then delivers, and the light level it is set by is worked out without the exposure that was added. While the finder comes up
  (`Vision.warming`) lost frames are not blamed on the night picture, or a match that starts in the dark would begin with the plain filter. That ends by itself: 15 s after the
  load began, and 5 s after the finder is there or is first asked for a look (in Last Stand with friends, and with all friends in one team against bots, it is never asked). The
  12 s in which the night picture is judged begin with the first frame that is judged, so a slow line does not use them up.
  Measured with `tools/phones.cjs --finder` beside the version before at the same moment, in Chromium with software GL on a shared machine, never on a real phone. A dark
  street, the night picture held on (`--page 'test=1&q=2'`): per camera picture one `texImage2D` (1.5 ms there, on a phone a copy on the chip) and 0.6 finder cuts (1.3 ms
  each; before 0.16), 6.8 ms of script a frame against 2.5. With the processor four times slower about 11 ms each, and 48 against 30 ms of script. Left to itself that machine goes to the plain filter: 8 to 21 %
  fewer frames than before (462 : 505, 143 : 167, 212 : 269). By day nothing changed: with the finder 722 : 734 frames and 1.6 : 1.5 ms, four times slower without it 237 : 259, 344 : 324, 486 : 460, 531 : 470.
- Tests: `test/unit/night.test.mjs`, `test/e2e/night.cjs` (a drawn place, a camera that turns), `test/e2e/nightmatch.cjs` (the built
  game: chip lost and given back, tagged out, leaving, joining late, a start before all is ready); pictures: `tools/nightlook.cjs`.

### 13.14 The grenade on the simple screen (`src/hud/hud.js`, `src/client/input.js`) — orchestrator
- The simple play screen has one piece of gear: the grenade (`SIMPLE_GADGET`), a small ring directly above Scope
  (13.18; mirrored for left-handed play), key `G` or `3`, right bumper on a pad. The setting "Grenade button" (`cfg.nade`,
  on by default) hides it and switches the key off. Every other piece of gear stays with the pro controls.
- It runs on the energy every player already has (`GADGETS.nade.cost`); the simple screen never says "energy". The
  badge on the button is how many are ready: `floor(energy / cost)`, so one at the start of a match. With none ready
  the button is grey, its ring fills as the next one comes (time alive, tags, assists), and a press shakes it and says
  "No grenade ready yet" on the prompt line. The badge pops when one more is ready.
- A tap throws it at the spot under the crosshair (pulled in to the grenade's range), exactly as the pro button does.
  In the real world a phone held level looks at the horizon, so there a gadget thrown at nobody lands no farther
  than the play space's far ring (`spaceOf(set).far`: Room 6 m, Yard 13 m, Field 24 m). With someone in the sights
  it lands at their feet, up to the gadget's own range. What I see and hear of it is at the feet of the friend in my picture, whatever place the rules have for them (13.24); the message to the host is as it was.
- In the real world nobody can step back from their own blast, so there a blast never hurts the player who caused it
  (grenade, rocket, airstrike), their own flash never blinds them, their own grenade raises no "get clear" warning,
  and the caller of an airstrike hears `strike_out`, never `strike_in`, from their own strike. On the training range a
  player's own blast still does half damage to them, their own flash blinds them for half the time, and `strike_in`
  warns them.
- In the real world, between two **people** of whom at least one has no live position fix (`liveFix`, 12 s), nobody
  knows how far apart they stand: a game for two may start without any fix and then both are held at the origin, and
  a phone that loses its fix stays at its last spot. Like the blaster, area effects between them go by the camera: a
  grenade blast, a flash and an airstrike (all its blasts, judged by its mark) count on the other person only when
  thrown or called within 1 m of the spot the rules hold them at, which is where the client lands a gadget with that
  person in the sights; `strike_in` is said to them only then, and only then does the client say `nade_near` (13.17)
  and the HUD raise its grenade or airstrike alert. The metre is `AT_SPOT` in `core/const.js`, for host, client and
  HUD; a phone reads "not both placed" from `unplaced(view)` in `core/state.js`: the real world, the other a person,
  and no position fix of my own to report or their `acc` is `null`. A rocket's proximity fuse passes such a person; a
  rocket that ends its flight within 1 m of their spot still counts. Drones against people, people against drones,
  and two people with a live fix each go by distance as everywhere else.

### 13.15 Rewards that count up (`src/ui/screens.js`) — orchestrator
- Results outside `?test=1` and without `prefers-reduced-motion` carry the class `sc-count` on `.sc-end`: the parts of
  "XP" and "Cash" (`.sc-paid`, `.sc-xp-parts > span`, index in `--k`) rise in 80 ms apart; `stepEnd` plays `ui_cash`
  with `{ rate: 0.85 .. 1.45, vol: 0.7 }` every `TICK_S` while the totals count; the wallet counter starts at
  `cash - gained` (never below 0) and is set to the profile's cash when the count begins. The wallet has to be in
  view while it climbs: on a phone on its side (`.sc-squat`) the "You have" row stands right under the "Cash earned"
  headline and not under the breakdown, which a long reward pushes below the action bar. Where it still ends under
  the bar (a reason of three lines, as on a `lost` or `left` result, with a level-up), `walletInView` scrolls the
  summary column (`.sc-end-body`) up by just what is missing: every frame from the first one until the count is over,
  and once when it is skipped; never on results that stand still.
- `skipEnd()` (a `pointerdown` anywhere on the results): final numbers, final bar, the level stamp without its
  sound, the wallet at its balance. Buttons under the finger still do what they do.
- Where numbers stand still (test mode, reduced motion) none of this runs: no class, no tick, final values from the
  first frame.

### 13.16 Second chance (`src/host/host.js`, `src/client/client.js`, `src/ui/screens.js`) — orchestrator
A Last Stand run **played alone** (`isSolo()`) may be carried on **once**. Never with friends in the room.
- Host: when every human is out and the run has not used its chance, the run does not end. `wave.chance` is set to
  `CHANCE.secs` (8) and `chance {op: 'offer', secs}` goes out. While `wave.chance > 0` the whole run waits
  exactly as a paused run played alone does: no host time passes (`H.now` stands and `endsAt` is never moved), so no
  drone moves or shoots, no turret fires, no grenade, rocket or airstrike flies or goes off, no drop falls, nothing
  heals, the wave and the upgrade pick stand, and none of it is time played (`result.secs`). Gear left behind scores
  nothing for a player who is out. Only the offer's own seconds run, and the snap still goes out every tick with
  `wave.chance` (seconds left, one decimal). No offer is made when the run clock runs out in the tick the last life
  goes: that run ends `wiped`.
- The player answers with `{t: 'chance', ...}`: `take: true` → back in at once: `out` false, one life, full health,
  `CHANCE.guard` (3) seconds of protection, `chance {op: 'take'}`, the host says `last_life`; the player's fire
  buckets are new (`p.tok`, `p.tokAt`): no host time passed on the card, the phone resets its blasters with the
  respawn, and so the first pull after "Carry on" is a shot, also with Longshot or Scatter. `hold: true` (once) →
  an ad is playing: the offer stands for up to `CHANCE.hold` (240) seconds. `hold: false` → that ad did not pay: the
  offer stands for at most `CHANCE.secs` more. Anything else, or the seconds running out → `chance {op: 'gone'}` and
  the run ends `wiped` without another tick of play: the result is the one of the tick the last life went, whether
  the offer was turned down at once, ran out or was held for an ad. Answers count only while the offer stands and the
  run is not already ending: "Carry on" after "End run" on the pause sheet takes nothing, so nothing is charged.
  After `take` everything goes on from where it stood.
- Client (`G.role === 'solo'` only): `G.chance = {secs, cost, how, adUsed}` while the offer stands (cleared with the
  phase). `Client.secondChance('cash' | 'ad' | 'no')`. Cash: `CHANCE_COST` (150, `core/economy.js`), checked before the
  answer is sent and **charged only when the host's `take` arrives** (`payChance`, profile log `chance`, `commit`), so
  an answer that came too late costs nothing. Ad: only when `Ads.ready()`; one per offer; its reward takes the chance
  for free, no reward hands the offer back for cash. Bus: `chance {op: 'offer', secs, cost}`,
  `chance {op: 'ad', on, ok}`, `chance {op: 'take', how, paid}`, `chance {op: 'gone', how: null, paid: 0}`.
- Screens: the card `.sc-chance` ("Second chance", what it gives, the seconds left, "You have N", **Carry on · 150**,
  **Watch an ad** only when one is ready, **End run**). Money rules that must stay true: the price is on the button;
  nothing is ever spent without a press on that button; the card takes no press in its first `CHANCE_ARM` (0.6)
  seconds and no button holds the focus when it opens, so a thumb on its way to Fire or a held key buys nothing; with
  too little cash the button is off and the card says how much is missing — it never offers to sell cash. A pause
  hides the card and (alone) stops the host, so the seconds wait too.
  - **End run** gives the one chance away for good, so it takes two taps, as on the pause sheet (`twoTap`: "End run",
    then "Tap again to end the run"; the same two presses by keyboard, and Enter held down is one press).
  - "You need N more cash." stands beside "You have N", above the button it switches off; the label of that button
    stays readable (3:1 or better against the button) and still looks switched off.
  - The dialog is described (`aria-describedby`) by its hint and that note; for screen readers the hint ends with the
    limit in words, "8 seconds to decide." (the offer's seconds, `CHANCE.secs`): the seconds bar itself is a picture.
  - On a phone on its side (`.compact`) the card comes up where the thumbs were a moment ago. There it is one narrow
    column in the middle of the screen, between the rings of the two thumbs, the seconds beside the title: no card
    button lies under the middle of a play control of the simple screen (Fire, Reload, the grenade, Scope, the ammo
    read-out, for either hand, on the range and in the real world. Every button is 44 px high or more
    and the tallest card (three buttons and the note) fits without scrolling, inside the safe area.
- Input gives the cursor and the keyboard back while the card stands (as for the pause sheet: Tab, Space and Enter
  work the card, no game key is taken; Esc and P still pause). While it stands the mouse is never captured, also not
  by a pause and a resume under it; mouse look comes back with the press that takes "Carry on". HUD: `#hud.offer`
  hides the whole HUD, as `#hud.paused` does (the card has the screen to itself and no play control can take a press
  meant for it), and goes with the offer: a run that ends at the card shows its end word (13.5) like any other.
  Coming back shows the banner "Second chance"; the "Switch on motion aim" offer of the play screen waits about 2 s
  for it.
- Render: while the offer stands `Props` stands still, as it does in a pause of a run played alone (a grenade or
  rocket in flight, an airstrike's mark, a falling drop, a turret): the host has them waiting, and they go on in
  step with it after "Carry on". Effects that are only pictures (`Fx`) play out.

### 13.17 Announcer moments (`src/client/client.js`, `src/audio/audio.js`, `src/hud/hud.js`, `src/ui/screens.js`) — orchestrator
The host's lines (section 8) are joined by lines the **client says itself**, from what it already knows: nothing new
goes over the wire, and a guest hears them as the host does. Each is a key of `LINES` and goes out as the bus event
`say {line, text}` like any other; a line without a recorded take (6.14) is silent.
- What a sound tells already is not said as well (`TOLD`, `STREAK_NEWS` in audio.js): a tag, the first one, a head, two in a
  row, a payback are told by `tagged` alone; the voice and the second blow come from three in a row on. The countdown
  is the voice, or without it the knock. `low_hp` once a match; the heart says it every time.
- Grenades: `nade_out` / `flash_out` when the host confirms my own throw. `nade_near` when a grenade that is neither
  mine nor a friend's will land within `GADGETS.nade.radius` of me while I stand: priority 3, dropped when 0.7 s late.
  In the real world, thrown by a person while we are not both placed (13.14: my phone has no position fix to report,
  or the thrower's `acc` is `null`), only when it will land within `AT_SPOT` (1 m) of me: the host counts no other
  on me, and nobody is told to move for a grenade that cannot hurt them. (The client cannot see the host's 12 s
  `liveFix` of the thrower, only `acc`, which turns `null` after 45 s: in between it still goes by the radius.)
- Flank: blaster damage (a `src` that is a weapon) on me while I stand, from more than `FLANK_VIEW` (50°) off my view:
  `side_l` / `side_r`; from `FLANK_BACK` (120°) on: `behind`. Only from an attacker whose place is sure: anyone on the
  range, in the real world only a drone (a friend's place there is a GPS guess). At most one call every `FLANK_GAP`
  (8) s, and the same side not again within `FLANK_SAME` (20) s. Priority 2, dropped when 1 s late.
- Health: hurt to below `LOW_HP` (30) and still standing: `low_hp` in rounds against people (cover heals there),
  `low_hp_solo` in Last Stand and once healing is off (`G.noHeal`, the final minute). Once, until health was back at
  `LOW_OK` (60) or a new life began.
- One-life rounds (`oneLife(set)`), each once a round, read from who the roster says is still in, and only for a
  player who was in from the start. `out`: I am out and the round goes on (teams: a mate and a foe are still in;
  free-for-all: more than one other; and one of them is a person at their phone, as the host ends a round that only
  drones are left in). `last_alive`: I am the last of my side and foes remain. `duel`: the other side
  is down to its last one (it had more), or a free-for-all is down to two (it began with more). On a tag that leaves
  the round open and is not mine: `mate_down` / `foe_down` (never where `last_alive` or `duel` is about to be said).
  Won while still standing: `clutch` if I was the last of my side, else `flawless` if nothing ever hit me and I was
  not alone in the round: a foe was on the roster while the round was played (still in or out). An opponent who left
  during the countdown never was, so a round that ends at "Go" for want of one is a plain win. Said before the
  verdict (priority 3, the verdict follows).
- Last Stand: "Next wave incoming" is not said for the first wave: "Wave 1" is on the screen (the line says it from the 3-2-1
  on, with the seconds until it comes). The host's `boss` is said as `boss_<id>` when the `wave` event that named the boss came in the second
  before it; the host's `wave_clear` is followed by `boss_next` when the wave after it is a boss wave
  (`(n + 1) % BOSS_EVERY === 0`); `boss_half`, once for each boss, when a hit leaves it at half its health or less;
  `perk_<id>` for the upgrade I take; `overcharge` when I pick one up.
- Menus: `level_up` with the level-up sound on the results screen (`Sound.say`, no caption there).
- Captions (`#hudSay`): what the screen already shows is only heard: the count, `first`, `low_hp`, streak lines, `perk`, `nade_near`,
  `nade_out`, `flash_out`, `out`, `behind`, `side_l`, `side_r`, `low_hp_solo`, `mate_down`, `foe_down`, `overcharge`,
  `clutch`, `flawless`, every `boss_<id>` and `perk_<id>`. Every other line is written too. In a boss wave the
  simple play screen drops that line under the boss bar (`--drop`); the play screen's offer (`.sc-aimask`: "Switch on
  motion aim", "Enable camera and location") then starts under the line (`#hud.simple.boss ~ #toasts .sc-aimask`),
  so the offer does not lie on what is written.
- No line sells or hurries a purchase: nothing is said on the second chance card, in the shop, or about missing cash.
- `assets/audio-pack.js` carries one take for every key of `LINES`, and no take for a line the game cannot say.

### 13.18 The play screen and the thumb controls: the camera picture is the game (owner direction) — builder A
The owner's goal for this round: graphics and controls in the spirit of the phone AR tag games he plays. On the play
screen that means: nothing opaque on the picture and no panels; thin white strokes and small type with a soft dark
shadow; meters at the screen edges; the centre clear; the bottom centre free for the blaster and the hands. We keep our
own names, icons, wording and art. This section overrides 6.12 and 12.1 where they differ; it is about the simple
screen (`cfg.controls: 'simple'`, the default) unless it says "pro".
- **Every fact once, and gone when it has been read** (27 December, after a walk with photographs on four phone sizes: 14 to 33
  words were on the screen at a time, a tag was told in five places, a bot in the sights had two names and two bars). What
  counts now stays: health, ammo, time, score, the dot, the buttons. Everything else comes when it is new and leaves:
  - a tag: the mark at the dot and `OUT +23` under it, 0.8 s (with the name of a person 1.4 s; several in a breath `OUT x2`). No
    line of the feed, no caption. A run of tags is said from three up, when that word has gone;
  - a bot in the sights: a thin line of health and the metres under the dot, 0.6 s when it is new and 1.1 s after a hit; never
    while the scope comes up or a grenade warning stands there. Nothing hangs over its head meanwhile (below, "The picture's own words"). A person keeps the name under the dot;
  - the feed: only what happens among the others, and only when friends play; two lines at most. Who caught me stands on the
    out screen;
  - a new wave: in the news line for 1.5 s, and only then in the score line (`#hud.waved`);
  - low ammo and low health: number, bar and ring say it with their colour; the words ("Low ammo", "Take cover") once in a match;
  - just back in: number and bar of my health in the colour of armor while nobody can hurt me (`.is-guard`) with a small shield beside the number (`.h-guard`),
    no words, nothing in the middle (How to play says what it means); a note about the camera check or about GPS leaves after 6 s of play (`STATUS_READ`);
  - out: no health and no rounds beside "You are out"; my own tag takes "You lost the lead" away, for it is old then; the card comes in from nine
    tenths of its size and is never larger than where it settles (it came in a quarter too large and lay over what stands beside it for a moment);
  - trying a weapon (14.9): no clock and no score, the name of the weapon (`#hud.trying`).
- **The picture's own words follow the same rule** (28 December, when the real look met this screen: the name and bar over a bot's head said what the
  thin line under the dot says, soft like everything the finishing pass touches; "ECHO" and "BRICK" stood beside the results table; hit numbers hung
  large over the fight). What the renderer writes into the picture now makes way for what the play screen says:
  - a bot in my sights has no plate over its head, from the frame it comes into them until half a second after (`Hud.aims(id)`, which also
    goes by `self.target`, so no frame shows both). Out of the sights its plate is there as before, for 2 s after I hurt it; a team-mate bot
    keeps its name. Through a scope, and while a grenade warning stands at the dot, the play screen shows no thin line, so `Hud.aims` says no
    and the plate keeps its place: the health is told once there too, not never. A person keeps the plate, a boss its card;
  - while the results stand (`G.phase === 'end'`, the win moment included) nothing hangs over anybody: no plate, no boss card, no upgrade card;
  - a bot's name never lies under words: `Hud.written(x0, y0, x1, y1)` (stage px) says whether the news line, a note, a boss's bar, the line of the
    upgrades, the card of the 3-2-1, the board or "You are out" stands on that box, and `drawPlateFor` leaves the plate out there. The boxes are read
    from the layout in the frame the words come or change and four times a second while they stand, never in every frame. A person's plate stays;
  - hit numbers (6.10) jump off whoever I hit on the Pro screen only (`numbersOn` in fx.js). On the simple screen the hit is told once, close to
    the dot: the mark, the thin line of what is left, and OUT with what it paid. Changing the buttons in a pause takes away what hung in the air.
  Tests: test/e2e/actors.e2e.cjs (6b, with a stand-in for the play screen), test/e2e/hud.cjs `--only once` (`Hud.aims`, `Hud.written` against the
  real boxes), test/e2e/fx.e2e.cjs (the simple screen has no number; every other rule of the numbers is checked on Pro).
- **The look** (`src/style/hud.css`): tokens on `#hud` — `--ln` the thin white stroke, `--pill` the see-through shade
  of a short capsule ("pill"), `--rim` the dark edge of all type (`--sh` the same as shadows, for older browsers),
  `--bsh` the soft dark edge of a thin bar. A control is an outlined ring (`box-shadow` with `--ln`, no filled disc):
  transparent at rest; pressed, the whole ring is light (`--hold`) and its word dark in the same frame, and it fades back when let go.
  Scope only takes the accent: it is held while somebody aims, and a light beside the picture would be in the way. No read-out and no control has a
  background of its own.
- **Places** (shares of the stage, so the rotated stage and every size agree; `--vw` / `--vh`):
  - **Scope** lower left, **Fire** lower right: rings of `--rd = max(56px, 17% of the height)` with the word inside
    (`.h-wd`). Centres `max(15% of the width, safe area + 46f + rd/2)` in from their side edge (`--cl`, `--cr`) and 72%
    of the height down (`--cy`).
    Every ring takes the touch some way past its line (`::before`, `--ht --hr --hb --hl`): most outwards and down, where nothing else is
    (Fire 26 and 30 px), 16 px up, for a hot thumb lands high, and the gap to Reload is Fire's; never over a neighbour.
  - **Reload**: a ring of `--dr = max(44px, 70% of rd)` with the reload glyph, beside Fire on its inner side, same
    height. **Grenade** (`cfg.nade`): a ring of `--dr` directly above Scope, with the count badge; grey at 0.
  - **Pause**: a 44 px ring in the top corner on the scope side; the match clock (m:ss, thin) right beside it and the
    mode's score under the clock as plain thin text (you and the runner-up; team names over thin bars; zone owner and
    pips beside the clock; Last Stand lives, wave and drones; one-life rounds who is still in). "NO HEALING" is a line
    under that.
  - **Health**: `#hudHp`, a large number over a short leaning bar (`--meter` 72f wide, `--lean`: our own mark, the same on both
    sides) on the scope-side edge, right under the pause corner. The number starts at the edge. `data-lv` on `#hudVitals` colours number and
    bar by the share of full health: white from 60%, amber from 35%, orange from 18%, red under it. Armor is a thinner second bar
    under it with "+n" beside the number. The bars are driven by `--k` (0..1), `scaleX`. Healing: the bar breathes green and a small plus stands at its end.
  - **Ammo**: `#hudAmmo`, the same picture on the fire-side edge at the same height: the shots left and `#hudTicks`, ten parts (the last
    round still lights one). While reloading they fill. Amber from a fifth down, with the Reload ring; red at 0, and the ring asks. No "/30", no
    name and no sign of how it fires (the pro screen has them): nobody read them in a fight. There is no reserve in the rules, so none is shown.
  - **The other weapons** (14.4): the next one stands over Fire at the edge (16 px of air between them, which are Fire's), large and with its shots; the third one small beside
    it. The one in hand has no picture: its place lies unseen on the ammo number. Its name and family show under that number for about a second when it is taken.
  - **Notes** (far top corner on the fire side): status notes (lost link, camera off, no GPS ...; what is about GPS and
    finding people only while another real person is in the match, `realOthers()`), owned upgrades and
    the newest tags of the others, three lines in all (`NOTE_ROWS`), two of them tags (`TAG_ROWS`), as plain text. With the radar switched on (`cfg.radar`) it sits
    small in that corner and the notes and the ammo read-out make room.
  - **The news line** (`.h-say, .h-banner, .h-toast`, one at a time): a short pill beside the clock (`--nx --ny`), which ends before the
    middle, for there hangs the name of the one I aim at. While a boss's bar or a notice has the top centre, and in Hold The Zone, where the marks
    of the zone stand beside the clock, it is one line lower, right of the health.
  - **Top centre**: a boss's bar (name over a thin bar), the upgrade pick, the "out this round" dock.
  - **Under the centre dot**, one thing at a time: who I tagged, else RELOAD in red (empty magazine, no reload running), else why
    a pull did nothing, else once a match LOW AMMO or "Take cover" — or the amber grenade / airstrike warning, which goes first.
    The plate of a person in the sights (name, thin health line, distance) hangs from the dot towards the scope side and ends
    22 px past the dot's centre line, because the weapon's muzzle points at the dot from the fire side (13.19); left-handed mirrors it.
    It is no wider than 112 f + 18 px. For a bot it is only the line, 40 px under the dot, with the metres beside it (`.is-thin`), ending 14 px past the centre line.
    An upgrade's plate (its name and what it does, no health line) stays centred.
  - **Two sides**: "You 3 : 1 Them" under the clock, the numbers large in the colours of the sides, mine first whichever team I am in
    (`#hud.mine2`). The names of the teams are for the lobby and the results.
  - **Who hits me** (`hud/arcs.js`): a red arc on the rim of the glass, on the side it came from, one for each shooter, two at most; more hits of the same one light the same arc again.
    The arcs stand on a flat ring, 47 % of the height up and down and 30 % of the width to the sides, so the one from the front is at the very top, above the plate of a friend three metres away
    and no weaker than the others; on the side of the weapon and behind me they go out to the rim, outside Fire, and clear of the cut-out of the phone. Through a scope, with a boss's bar and on the
    full screen: a circle (42 and 33 % of the height). **The edge** on that side glows, at most three times a second: a red band 11.5 % of the height deep on the edge it came from (two when it came from between them),
    less than 12 % of the glass. Where a friend's arc points: 13.24; when nobody knows, there is no arc and all four edges glow, half as deep and softer.
  - **The marks of a hit** (`#hudHit`), five that differ in shape and not only in colour: body, head, armor (with a ring in its colour), a tag, a
    tag by the head.
  - **The 3-2-1**: what is played on a strip along the top, the number and "Go" under it at a third of the height; both above the heads. With friends in the real world "Go" stands low and smaller (`#hud.pals`), so that it lies on nobody's name. No score yet.
  - **Edge pointers** (13.9): thin chevrons and type at the two edges at 42% of the height.
  - **The training range** has the very same screen as the real world: no joystick, the same rings in the same places.
  - **Left-handed** (`cfg.lefty`) mirrors all of it. Safe-area insets move the rings and the edge read-outs inwards.
  - The centre dot is unchanged: white, with a blackish shadow.
- **Letters in the sun.** Everything read in a match reaches 4.5 : 1 (letters of 24 px and more, icons, strokes and
  bars 3 : 1) against what is really around it, over a grey-white sky, sand, a washed-out floor, a brick wall and a dark
  room. In this order: a tight dark edge round every letter (below; on the buttons too: a `button` does not inherit it),
  icon, bar (`--bsh`) and stroke (`--rim`); a little more weight; colours lifted towards white
  until they read (`src/hud/ink.js`, `--hostile-ink`, `--ok-ink`, `--bad-ink`); and only where that is not enough a thin
  plate the size of the words (`--pill`): the lock plate, the score lines (how many are still in as well), a boss's bar,
  NO HEALING, RELOAD and the Reload ring while it is asked for. A ring carries no more than a light smoke (`--glass`,
  under 0.3). What is not at its best moment goes grey, never see-through: while reloading the count, the ticks and the
  sign turn #c4c8cb, and the ring round the dot has a dark edge, grey for what is left to do and white for what is done.
  Measured by `test/e2e/sun.cjs`: it takes the pixels of the glyphs and those within 1.25 px around them out of real
  pictures of every step (reloading, the scope and a plain sight up, one life, the floor look too, in the 3-2-1 as well,
  and the line of a download: those two are of `src/ui/realcover.js`, not of the HUD), at 806 x 353 and
  932 x 430, the plates over bots, the hit numbers of the Pro screen and the results page included (its heading and the line under it have
  no panel: the shade over the picture is 80% behind them and 50% elsewhere, `.sc-end`). At the end it names everything
  it did not measure, with the reason.
- **What the edges cost.** One stroke behind the letter: `-webkit-text-stroke: 2.2px` with `paint-order: stroke fill`,
  two drawings of a word. Nine blurred shadows looked the same and were ten, each with a blur of its own, and an icon had
  three filters on top of each other. `paint-order` on text: Safari 11, Firefox 60, Chrome 123; Chrome knew the word from
  35 on without drawing it, so `@supports` asks for `light-dark()` (Chrome 123, Firefox 120, Safari 17.5) or for
  `font: -apple-system-body` (every Safari). Any other browser keeps the shadows (`--sh`). An icon is drawn twice (`ic()`
  in hud.js): `.h-bk`, the same glyph with a wider dark stroke (`--iw`, in the units of its picture), then itself; the
  symbols let that stroke out over their box (`overflow="visible"`). No `filter` on a letter or an icon.
  And nothing is drawn or styled again that does not change: the light of a blinking warning is a layer of its own that
  only fades (`.h-alert::before`), and an edge pointer or the pulse of low health moves only while it is shown.
- **Scope is held**: a thumb on Scope raises it, lifting the thumb lowers it. `cfg.scopeTap` ("Tap to scope", Settings,
  Controls, off by default) brings the switch back: a quick tap (under `ADS_TAP`) puts it up or takes it down; a hold
  still ends with the thumb. Switching the setting off lowers a scope a tap had left up. Mouse (right button), keys
  and gamepad are unchanged. While the scope is held the ring takes the accent colour; while it is
  up (`#hud.aiming`) health, the clock, the ammo read-out, the sights, a boss's bar and the Scope ring stay as they are;
  score, kill lines, chips and radar step back to 75%, still 3 : 1 over a sunlit floor; the buttons, which the thumb
  knows, go to 30%. None of it stands in the glass of a scope: the upgrade banner leaves while one is up.
- **Fire**: held, an automatic blaster keeps firing at its own rate (Pulse 0.15 s, Volt 0.08 s between shots); a tap is
  one shot. The semi-automatic ones (Scatter, Longshot) fire once per press by rule (8). Empty or
  reloading, its ring and word step back (`.is-dry`). Until 27 December a white disc followed the thumb: it lay on the word.
- **Auto reload** was already a rule of the client (`src/client/client.js`, tested in `test/unit/client.test.mjs`):
  an empty magazine reloads by itself a quarter of a second after the last shot. Unchanged; the host stays the judge.
- **A phone that cannot sense its own motion** (`Sensors.support().motion` is false after the sensors were asked and
  stayed silent) has no aim. The play screen says so in one standing line (`.sc-noaim`, `role="status"`, where the
  offer of 13.6 would stand): "This device cannot sense its own motion, so it cannot aim. Prism Tag is aimed by moving
  the phone." Only while the device in use is touch (`G.input.touch`, no pointer lock): never for a mouse or a
  gamepad. Not while down, paused or behind a sheet. The "Switch on motion aim" plate stays for phones whose sensors
  can still be switched on.
- **Notices of the menus during a match** (`#toasts .sc-toasts`, simple screen): thin pills beside the health number,
  under the pause corner; on the range right of the grenade and Scope rings. These rules, `.sc-noaim` and the controls
  picture of "How to play" are styled in `hud.css` (it loads after `screens.css`).
- **Pro** (`cfg.controls: 'pro'`) keeps its places (score block and compass top centre, radar and chips, the dash at
  the bottom centre, the gear arcs, 6.12) in the same thin look: no plates, rings for buttons.
- **Reduced motion**: what pulses to be noticed (the red Reload ring, the healing glow, the warning, the last seconds
  of the clock, a contested zone) stands still; nothing it says goes missing.
- **Holds at** 640x360, 667x375, 844x390, 932x430 (and 1280x720), on the stage rotated by the landscape lock, with
  safe-area insets, left-handed, with the radar on, in a room and on the range: every touch target 44 px or more, no
  two blocks overlap, nothing cut, the middle of the view clear (`test/e2e/hud.cjs`, layout group).
- Tests: `test/unit/input.test.mjs` (the default), `test/e2e/input.cjs` (hold, "Tap to scope", mouse),
  `test/e2e/hud.cjs` (places, colours, the gauge, the fade, reduced motion; `--only once`: every fact in one place; `--only input`: presses
  answer in the same frame, count beside a ring, and none is lost with two thumbs), `test/e2e/screens.cjs` (the
  setting, the standing line, "How to play"), `tools/playtest.cjs` `touch` `aim` `sizes` `heal` `boss`,
  `tools/artest.cjs` `solo`.

### 13.19 The blaster in two gloved hands (`src/render/viewmodel.js`) — builder B

Overrides 6.9 and the viewmodel lines of 11 where they differ. Rules decided by the host (damage, health, ammo,
reload and fire times, scoring) are untouched: everything here is how the blaster is drawn.

**Staging at the hip.** One pose per blaster, the same on the range and in the real world (there is no real-world
offset any more; `Viewmodel._dbg.arHip` stays `[0, 0, 0]` and exists only for tools). `HIP[w] = { p, r }` is the rig's
place in metres and its pitch, yaw, roll in degrees for a 844x390 picture; pictures narrower than 16:9 pull it in (`edgeFor`; from 16:9 to
19.5:9 it is held alike). The packed weapons bring their own `hip`; those with a muzzle more than 26 cm in front of the hand are held 23 mm further right and 18 mm lower than it says (`aside`, handmove.js).

| blaster | p | r |
|---|---|---|
| pulse | 0.150, -0.125, -0.460 | 7, 11, -4 |
| scatter | 0.150, -0.135, -0.490 | 7, 9, -6 |
| longshot | 0.180, -0.122, -0.520 | 2.5, 6, -4 |
| volt | 0.150, -0.115, -0.500 | 7, 10, -8 |

- The blaster alone spans 0.27 to 0.42 of the picture's width at 844x390 (up to 0.47 at 640x360), from just right of
  the bottom-centre towards the right edge; with hands and forearm nothing reaches left of 0.34 of the width.
- Both gloves, the support wrist and a length of forearm are in the picture; the support forearm rises from the
  bottom edge under the hand (`HAND_POSE.hold.arm`), and no arm ends in mid-air.
- The muzzle is below and right of the centre dot and points towards it. Nothing is drawn over the centre dot, and
  nothing in the upper half of the picture.
- `stagePoint(pose, pt, aspect, out)` gives where a point of the blaster lands in the picture (unit tests use it).

**Held feel.** `HELD = { gain: 0.018, gainRoll: 0.012, maxYaw: 4.5, maxPitch: 3.2, maxRoll: 2.5, w: 11, z: 0.8, calm: 0.3 }`.
- The blaster trails a quick turn by `gain` degrees per degree-a-second of turn, capped at `maxYaw` / `maxPitch`,
  and settles through a spring (`trail`, exact for any frame time) that swings 1 to 3 % past: at 100 degrees a second it is 1.8 degrees behind (until
  2026-12 1.1, with no swing), at rest again within 0.6 s. Tipping the phone makes it lag in roll too (`gainRoll`, at most `maxRoll`).
- A slow breath (about 4 s) moves it by a millimetre or two. Reduced motion (the system setting) cuts the lag to
  `calm` of itself, and the breath and the walk bob to 0.4 of themselves.
- Identical in both worlds. It never moves the aim: shots go to the centre dot. At full aim (`heldAim`) half of the roll is left, turned about the line of
  sight and not about the hand, and half a millimetre of breath along that line: 0.45 degrees at 100 degrees a second (before: 0), and the sight stays
  on the dot (under 0.05 degrees; within a pixel in the browser check). Everything else is multiplied by `1 - ads`.
- A blast in the real world moves the weapon, not the view: `joltAt(R.jolt)`, up to 2.8 degrees at full strength (a grenade 5 m away about half a degree). `R.jolt`
  is the square of the engine's shake, 0 to 1, new each frame (11.3); on the range the engine shakes its own camera with the same number. Reduced motion: no shake, so no jolt.

**Scope.** Raising takes the blaster's aim time (`ADS_TIME`, 1.25 times for scoped blasters; the host's `self.ads`
drives it) and puts the sight on the exact centre of the screen (within half a pixel on the first frame at full aim,
within a pixel while turning or walking). Through and over the sight the target stays visible: the glass is nearly
clear (opacity 0.16), at most about a fifth of the centre zone is covered, and no hand is over it. The longshot fades
out for the HUD's scope as before.

**Firing.** `FEEL[w] = { back, rise, climb, roll, yaw, w, z, heat, light }`:

| blaster | back m | rise deg | climb deg | roll | yaw | spring w, z | light |
|---|---|---|---|---|---|---|---|
| pulse | 0.018 | 2.3 | 0.5 | 1.1 | 0.45 | 23, 0.7 | 2.6 |
| scatter | 0.058 | 8.5 | - | 2.4 | 1.4 | 15, 0.62 | 3.8 |
| longshot | 0.062 | 6.5 | - | 1.4 | 0.7 | 12, 0.7 | 3.4 |
| volt | 0.011 | 1.35 | 0.22 | 1.8 | 0.8 | 30, 0.62 | 2.0 |

- A shot is a blow: 45 % of the way is there at once, the rest goes in as speed (`blow`), and it comes back on a softer spring (0.75 of the pace, damped 0.9;
  `stepBlow`). 80 % of the top after 10 to 16 ms (rifles, submachine weapons; Brute 18), Scatter 21, Longshot 26 (before: 19 to 29, 39, 46); from the top to half of it takes 2.4 times as long as
  the way up (before 1.3). Exact as well: the step is cut where the weapon turns round, so it is the same at 20 and 240 frames a second.
- No two shots alike: back and climb are 0.82 to 1.18 of the table, from the shot's own chance, the first of a string 1.15 of that. Over twenty shots the tops
  differ by 6 to 10 % (standard deviation over mean; before 0). In held fire a shot lands on a weapon that is still back, which evens it out: with 0.88 to 1.12 the automatics had 4 to 5 %.
- `climb` is what each shot
  of held fire leaves behind; it eases off at 5 a second. `recoilTrace(w, shots, dt)` replays it for tests.
- The flash is a point light just behind and left of the muzzle (reach 2 m): it lights the blaster and both gloves
  on the frame of the shot and for two to seven frames after. Its strength is `glare^2 * light`.
- Something cycles on every shot: a bolt or pump travels at least 8 mm and returns to rest, the emissive strip
  pulses, and heat builds on the barrel.

**Reload.** One timeline for every blaster, in fractions of that blaster's reload time (`reloadDur`, so Mk 3 and
perks shorten it): `RL = { reach: 0.11, pull: 0.20, away: 0.33, back: 0.46, ready: 0.58, seat: 0.66,
toCharge: 0.76, charge: 0.88 }`. The support hand reaches the cell, pulls it, drops it out of the picture, brings a
fresh one back, seats it, then works the charge (bolt, pump or slap). `reloadCell(t)` names the state. The blaster
tips into a reload stance near the hip (roll -58 pulse, -22 scatter, -26 longshot, -14 volt) so the cell and the
hand are in the picture. `ASIDE` (handmove.js) takes that stance 12 cm to the right and 2 cm down (Trident: not down, its magazine sits far back), and the elbow of the support
arm with it, so loading goes on low on the right. It plays the same however the reload began (button, flick,
empty magazine): it follows the bus event `reload` and `self.reloadUntil / reloadDur`. Swapping blasters ends it.

**The fight stays in sight while the hands are busy.** At rest and in every second frame of a reload, a top-up, a switch and a grenade throw no
dot of weapon or hand is nearer than 46 px to the centre dot, and at least 85 % of a man of 1.8 m four metres away with the dot on his middle is
seen (`test/e2e/viewmodel.cjs --only clear`: 17 weapons, Mk 1, at 844x390 and 667x375, 136 runs: nearest 47.0 px, least 85.1 %; before, reloads came to 1 to 33 px,
the throwing arm crossed the dot, and the long weapons rested at 38 to 46 px). `muzzle.test.mjs`, `gunmotion.test.mjs` and `nadehand.test.mjs` hold the paths in Node.
Not in that measure: the flash grenade, Mk 3 (the same poses in less time) and the left-handed hold (a mirror).

**Detail.** In the existing meshes, no new draw calls: knuckle and finger guards, a seam and tab in the finish's
accent colour on the back of each glove, a hard shell with an accent band on each forearm. Shop finishes colour
them through the same masks as the blaster.

**Light.** Each frame in the real world the viewmodel reads `ctx.mods.Engine.camLight = { level, r, g, b }`
(`stepRoom`, the only place). `roomLight(cam)` turns it into one multiplier per channel: `level` clamped to
0.3..1.7, each tint to 0.8..1.2, and neutral `[1, 1, 1]` when the value is missing, not an object or not a number.
On the range it is always neutral. The value is eased at 4 a second. The engine lights the weapon layer with the
room's light itself (its two lamps there and the exposure, 13.20), so the blaster and the gloves come out at the
room's level without the viewmodel doing anything, and `ROOM_ALL = false` is the shipped setting: the shader's own
multiplier (`uRoom`) stays at 1 and the room counts once. What is the viewmodel's own follows the room here: what the
blaster, the gloves and the scope glass mirror (`envMapIntensity`) and the stand-in lamps it adds when an engine has
none take the lamps' share, `Engine.lampShare(level)`, so that with the exposure they come out at the level too (an
engine without `lampShare` leaves them the whole level). The muzzle light is divided by the exposure's share,
`level / lampShare(level)`, so a flash is as strong in a dark room as in sunlight. `ROOM_ALL = true` (the shader
multiplies all light the blaster reflects by the room's light) is only right over an engine that leaves the weapon
layer's lights and the exposure alone; with this engine it would count the room twice (a dark room at 0.12 instead of
0.35), which `test/e2e/light.cjs` and the `light` part of `test/e2e/viewmodel.cjs` watch for.

**Cost.** The weapon layer alone, any quality tier (the tiers do not change it): pulse 12 draw calls / 11,308
triangles, scatter 10 / 11,934, longshot 11 / 11,418, volt 10 / 9,682 (before: 12 / 10,756, 10 / 11,382, 11 / 10,866,
10 / 9,130); one or two more calls on the frame of a shot. The update takes about 0.02 ms and allocates nothing per frame.

**Checks.** `test/unit/viewmodel.test.mjs` (staging, lag, recoil, reload order, room light) and
`test/e2e/viewmodel.cjs` (`--only stage,held,scope,fire,reload,light,cost,game`): the first seven parts measure the
weapon layer on its demo page at 844x390 and 640x360, the last plays the built game and reloads by button, flick
and empty magazine. `Viewmodel._dbg.probe()` returns the measured state both use.

### 13.20 Effects and light that belong in the room (`src/render/fx.js`, `src/render/engine.js`, `src/client/vision.js`)
What a shot, a hit and a rig going down look like at room distances (3 to 10 m), and the light everything is drawn in.
The art, colours and names are ours; nothing here is taken from another game.

**The room's light: `Engine.camLight = { level, r, g, b }`** (the same object is `R.camLight`; read it, never replace it)
- `level`: 1 = neutral (a picture that averages mid-grey), 0.35 in a dark room, 1.6 in sunlight. `r, g, b`: the tint
  around 1 (each within 0.6..1.5, together of unit brightness). On the range it is always `{1, 1, 1, 1}`.
- Where it comes from: the sample of 13.13, which also gives the picture's mean colour. `Vision.tone(video)`
  returns `{ luma, r, g, b, n }` (means 0..255, `n` counts samples) or null. While the person detector is looking, its own
  once-a-second sample is the answer; when it is not (practice against drones never loads it) the camera picture itself
  is drawn, at most once a second. The canvas is 16 x 8 px and is read once (`getImageData(0, 0, 16, 8)`, the only read): the left
  8 x 8 px are the whole picture made small, the right 8 x 8 px are a spot of the picture pixel for pixel, another spot every
  time. Kept from it: the four numbers, the 64 coarse dots of the whole picture (`Vision.grid()`, for the light of the place
  below) and three numbers on how the camera draws (`Vision.grain()`, below); the pixels are overwritten by
  the next sample. Nothing is stored and nothing leaves the phone. `Vision.luma` and `Vision.dark` are unchanged.
- Mapping (`Engine.lightFor(luma, r, g, b, out)`, pure): `level = clamp(cbrt((luma / 255)^2.2 / 0.18), 0.35, 1.6)`; the
  tint takes 0.85 of the picture's colour cast, clamped, renormalised to unit brightness, and fades out below a mean
  brightness of 45 (a black picture has only colour noise). A sample that is not a number is neutral light. At night `luma`
  is that of the lifted picture (13.13), so a dark street comes out at about 0.65 and not at 0.36.
- Smoothing (`Engine.lightStep(cur, target, dt)`, pure): exponential with a time constant of 0.6 s of real time, so a new
  sample is four fifths reached after one second and never overshot. The first sample after entering the real world,
  and the return to the range, are not faded.
- What the Engine applies, every frame, in the real world: with `e = level^0.4`, the exposure is `e` and the
  four lamps it owns (hemisphere and key lamp of the world, hemisphere and key lamp of the weapon layer) are
  `base * level / e`, shared out between key and fill and coloured by the light of the place (below; while nothing is
  known of the place: as they are, their colours multiplied by the tint). So everything lit by those lamps (rigs, bosses, upgrade
  canisters, turrets, pods, the blaster and the hand) comes out at `level`, with no change to any material. What a lit
  material adds by itself, its emissive colour and its environment-map reflection, and unlit tone-mapped materials
  follow the exposure share `e` only (0.66 in a dark room, 1.21 in sunlight): visors, light strips and plates stay
  readable in the dark.
- `Engine.lampShare(level)` (pure) is the lamps' share, `level / e = level^0.6` (1 for anything that is not a level).
  A module that lights something by itself and wants it at the room's level multiplies it by this, never by `level`
  (the exposure already carries the rest). Actors (what the drones mirror, 13.21) and the Viewmodel (what the blaster
  and its glass mirror, 13.19) do; so reflections come out at `level` as well, and nothing is lit by the room twice.
- What a module has to do itself: nothing, if it draws with lit or basic three.js materials. A material with
  `toneMapped: false` or a `ShaderMaterial` of its own is not touched by any of it and has to read `R.camLight`. Fx
  does: what is not light itself (smoke, dust, debris, scorch) is multiplied by `sqrt(level) * tint`, and additive
  light covers `clamp(0.45 + 0.3 * level, 0.5, 0.95)` of what is behind it (more over a bright picture). The muzzle
  light of the weapon layer (`viewPool`) and Fx's point light are flashes and keep their strength.
- `Engine.pinCamLight(luma, r, g, b)` lights the real world as that picture would (demos and suites without a camera);
  no arguments: follow the camera again. A pinned light is the plain one: the light of the place and the film rest.

**The light of the place: `R.roomLight = { v, dir, key, fill, env, soft, share, view, sky, axis, glare(x, y, z), glareCol }`** (`src/render/roomlight.js`, pure sums and one small shader; the Engine drives it)
- One owner. The Engine makes this object once and nobody else writes to it or puts another in its place, in the real world
  and in the yard alike (the yard hands its facts to the Engine, see "The training yard"). From the yard into a room or back the
  light of the other place is there at once (no easing across the change of world). `view` (1 on the range): below 1 the
  camera looks against the light. The level already goes down for it (weapon, men and effects alike); the men take the soft
  light from where one stands back there (`figureMix(ar, level, against)`, against = (1 - view) / 0.25), or a man before a
  window is a black shape, darker than the dark armchair beside him. In a dim place they keep less of the light's colour
  (`hueLeft`, see "Dim places").
- Checked in the built game by `test/e2e/join.cjs` (a practice match, the room's picture pinned to plain grey): the quality ladder down to its last
  step and up again (`Engine.tier(n)`, tests only, with ?test=1: the step the governor would take), a new place as after a
  respawn, into the training yard and back. After each the light is the same one object with sound numbers and the weapon is
  as bright as before (within 3 %; within a fifth on the lowest quality).
- One picture says how bright and what colour; it does not say where the window is. So each sample's 64 coarse dots are
  laid into a sphere of directions (32 x 16 cells, `lightLook`) with the way the phone points, and after a look round the
  game knows the place. A cell keeps the colour as the camera showed it and its brightness against the rest of the place:
  the camera closes when it looks at the window, so every look is first matched to what the sphere already holds in the
  same cells (the middle of the ratios). A new look counts half; what was seen long ago fades (half after about 90 looks).
  Not through the scope, not while the phone swings round. A few thousand numbers in memory, no picture, nothing leaves the page.
- `lightSolve` (0.2 ms, once a sample): what is brighter than 2.2 times the mean is the key light: its direction, how
  gathered it is, its colour and its share of all light (`share`; 0.25 is the usual room and today's lamps). Key lamp =
  `share / 0.25` (0.45..2.3), fill = `(1 - share) / 0.75` (0.3..1.34): strong against weak in the sun, nearly even under a grey
  sky or in a room lit from all round, and that only once most of the sphere was seen (a place half seen keeps the usual
  key: a figure without form reads worse than one whose lit side is a little out). The rest is fitted with a plane: the
  fill's axis leans to the brighter side (55 degrees at most), and light from above and from below (the floor's bounce)
  each get their colour and weight (0.85..1.15 and 0.55..1.3), so in a room with a yellow floor the legs are warmer than
  the helmet. Colours keep between 0.32 and 1.9 of each channel and take the whole cast: a man in a deep yellow room is
  deep yellow.
- Outside by day (blue above, `clear`): a sun and hard shadows even when the sun itself was never in a picture
  (it burns out to white and the camera hides it): share 0.62, softness 0.03, from the brighter side of the sky (of the sky
  alone: a sunlit wall stands opposite the sun; it counted until now) and at least 38 degrees up; 53 degrees while less than half of the sphere was seen (which side the sun is on is a guess till then, and a
  short shadow that points the wrong way shows less than a long one). Under a grey sky or indoors: `soft` 0.12 to 0.3, the shadow of a window, not of a lamp.
- **The sun stands where it stands** (`keyWant`, `sunDir`, roomlight.js). Under a clear sky by day, if the player has given his
  position (`G.pose.fix`, or the rough or resting `G.pose.last`) and the compass vouches for the heading (`G.pose.heading`, not
  null), bearing and height of the sun come from place and clock (the Astronomical Almanac's short sum, 0.1 degree; asked anew
  every 30 s). The light never asks for a position, none leaves the page for it, and it is not used under cloud, at night or
  in a room. When the compass falls silent later in the match the sun stays where it was. The compass points to magnetic
  north: the shadow is out by the declination of the place (a few degrees in most of the world). Without a position (solo
  practice has none) the side is a guess from the sky; it is made once a fifth of the sphere was seen, made again
  when clearly more was, and otherwise held until another one has pointed more than 60 degrees away for five seconds: a shadow
  that wanders is worse than one that is somewhat out. In the test yard (`tools/realset.cjs`, sun at 177 degrees) the key stood
  at 294 to 331 degrees and now stands at 177 in every photo. The guess without a position was checked on eleven CC0
  photographs of streets, parks and car parks with the sun in the picture: 14 degrees out in the mean after a look round, 12
  of 13 looks within 45. In the test yard it stays wrong (320 degrees, the same in every photo): that place is drawn, its sun
  is behind a house and its sky picture is bright on the other side. **A sun found that way stays** (`makeKeyHold`): how much sky is in the
  picture says whether it is asked for the first time, not whether it still shines. It is let go after 20 seconds on end under a roof (`sky`
  under 0.5). Before, a turn towards the house took it away and the guess came back: on one full turn in the yard the light walked from
  177 to 232 degrees and every shadow with it; now it stays at 177.
- **Glare** (H1): `R.roomLight.glare(x, y, z)` takes a direction from the eye (world, any length) and returns 0 to 1: how far the
  camera picture behind it outshines the place (0 up to 1.2 times the mean of the sphere, 1 from 2.6 times on, white counted as
  brighter than it looks), eased over a second (`glareStep`). 0 where nothing was seen, on the range and under a pinned
  light. `R.roomLight.glareCol` (THREE.Color, linear, unit brightness) is the colour there, of the last call. For the haze and
  the lit edge of somebody who stands before a window. actors.js asks it for every man on qualities 1 and 2 (`veilOf`): the veil over him and his stronger
  outline before a bright window (13.22).
- A bright background (`lightView`): when the part of the sphere now in the picture is brighter than the place as a whole,
  the camera has closed, and what stands in the room is darker by `view^0.7` (0.4..1.2), as in a photo against a window; the
  key lamp then stands behind the figure and lights its edges (never lower than 20 degrees above the horizon).
- Fades, never jumps: every number moves with a time constant of one second, the key lamp walks at 0.5 radians a second
  (`KEYS.ar` is turned in place; read directions from there, never copy them) and stops within five degrees, and
  everything counts only as far as the sphere is filled (`sure`). On the range and under a pinned light all is neutral.
- What others read: `v` goes up when something changed enough to see; `dir` (unit, world, from the scene towards the key
  light), `key` and `fill` (linear colours, 1 = today's key lamp and today's hemisphere), `axis` (unit, where the fill
  comes from), `soft`, `share`, and `env`: a reflection map for `envMap` or null. The scene lamps already carry all of it.
- The reflections (`makeLightEnv`): three.js reads them from one texture of 768 x 768 px, six faces eleven times, sharp to
  dull. Ours has the same layout and is painted straight from the cells by one small shader (no cube camera, no blur
  passes): in twelve steps, one a frame, none more than a twelfth of the texture, every repaint half the way to what is
  wanted, 40 frames of rest between two, and none at all while nothing changed by more than 4 %. Where
  nothing was seen it shows the fixed room picture (roomenv.js) in the colour of the place. Checked against three.js's own
  filter of the same sphere: the sharp levels differ by 4 % of the mean, a mirrored map by 48 %.
  The texture is the same object for a whole session and is repainted in place; only when the phone took the 3D view away
  and gave it back it is a new one (`renew`), so that whoever made things of his own from `R.env` sees it change and
  makes them again, as with three.js's own map (the weapon's room map: `app.cjs` "regained").

**Taken by the same camera** (`src/render/film.js`, `finish.js`; numbers from `Vision.grain()`)
- `Vision.grain()` = `{ noise, sharp, black }` from the 8 x 8 px spot (`grainStep`, pure): the middle one of the second
  differences, which a slope does not move (the camera's noise: little by day, much in a dark room; of the last eight
  spots a low one counts, a spot with a pattern says too much), the steepest step against the whole range where an edge
  runs through (how sharp the lens and the focus draw; a high one counts), and the darkest value of the last eight (the
  black level of the video).
- Every lit and every basic material gets a few lines at the end of its shader (`film.js`, a chunk three.js includes
  anyway: no extra pass, no extra texture, so it reaches the ordinary phone at no cost one can measure): grain in cells as
  large as a camera pixel is on the screen, in brightness and a little in colour, new sixty times a second by the game's
  clock (the same moment drawn twice is the same picture); the black lifted to the video's (`filmBlack`: 0.8 of the darkest value of the
  last eight seconds, for that is told from coarse dots, and 0.18 at most; up by 0.01 a second, for a white wall has no black to show, down within a second and never in one step). Men and weapon take all of it in a room and only up to 0.045 under
  the open sky (`filmLift`): in the sun dark cloth is what a man is seen by, and with the whole of it he was as pale as the grass (15 m off in the
  yard, chest: 116 with it, 97 now, 85 before this look; tier 1). The shade on the floor still ends on all of it. And a softening that mixes each
  pixel with its neighbours in its block of 2 x 2 from the differences the chip has anyway (0.45 at most, or the blocks
  show; a little more while the phone turns quickly). One uniform, `ptCam` = (noise, softness, cell, black), sent only when
  it moved. The softness taken from the camera picture is 0.5 at most (`filmSoft`, `SOFT_MAX`), however soft that picture
  is: beyond it a figure no longer looks out of focus but smeared, and the last pass takes its neighbours from one dot away,
  no further. A shader the driver is still building is not asked for its place for `ptCam` (`filmSlot`: asking waits for the
  build); it is asked again with the next frame. Glass calls the film without grain and black (`ptFilm( c, 0.0 )`): both are
  on what is seen through it already.
  The grain's random numbers are the "hash without sine" of Dave Hoskins (2014, MIT licence; written down in `film.js` and `finish.js`, and as a line inside both shaders, so the notice is in what ships). What these lines cost is taken back in the same chunk: the film's toe is `t^1.25`, two square roots, where it was a
  `pow` of 1.24 (the curve moves by less than a third of one step of a screen).
- The finishing pass of the strong phones (14.13) does the softening properly, with the same numbers: as soft as the
  camera picture is on the screen, the grain on top, and a smear along the turn while the shutter is open (longer in the
  dark). There the chunk only lifts the black.
- The black, measured on the photo set as the darkest 0.5 % of a box round the weapon (0 to 255): the limit was 0.045 until this round, and in
  the sun a phone picture has no real black. yard6: 17 before, 55 now, 59 in the bare picture. yard15: 20, 63 and 53. Living room (sofa): 26, 39 and 47. Street at night: 22 before,
  26 now. Reading room and firelit room unchanged (8 and 5). In the garden with the boss the picture's black is about 20 and everything drawn is up to 9 paler there than before.
  These places are photographs and drawn rooms: a phone in real sun has not confirmed the numbers yet.
- Measured on the photo set (`tools/realset.cjs`): in the yard the picture's edges are 0.30 to 0.36 steep, the drawn man
  was 0.64 to 0.67 and is 0.37; indoors both are 0.5 to 0.6. Nothing is drawn over the camera picture itself.

**Shots**
- Every bolt (Pulse, Scatter, Volt) leaves a line from the muzzle to where it has got to: a thin thread in the shot's
  colour, white-hot in the middle, that fades in 0.15 / 0.12 / 0.13 s (`TRACER[w].after`); Volt's is overlaid with jagged
  arcs that jump every frame. At a few metres the bolt itself is on screen for one frame; the line is what is seen.
  Longshot's beam was already a line; it starts at the muzzle now and hangs 0.6 s.
- A hit on a rig, a boss, or a body drawn on the range: the energy splash as before, plus one ring that opens where
  the shot lands (the pellets of one blast share a ring).
- **A real person in the real world: no mark, no hole, nothing red, nothing dark, nothing like a wound, ever.** Allowed at the dot, for my own shots, is one thing: the dust of the first beat ("The first beat"
  below). Else the line from the muzzle is drawn, the Hud's marks at the dot, the number that counts up (13.10), and light in the shape of the whole person ("Who is hit, who is out"
  below). Other players' shots and turrets draw nothing on a person (a turret's event names a place: a real person within 1.5 m of it counts).
- A shot that lands on nothing ends in a small puff where it runs out (a glow and a wisp), when the bolt gets there;
  it is larger the further away it is, so it can be seen.
- A rig going down: the rings and sparks as before with a white-hot heart, 10 chips of casing that leave glowing, tumble,
  bounce and cool to dull metal (sprite `shard`, ramp `chip`), and 4 puffs of grey smoke that hang for a second or two.
  No camera shake for a rig. A boss going down has the same, more of it. A boss arriving (`spawn` of a player with
  `boss`): a ring closes in on the spot, a column of light a boss wide, and where it lands rings over the ground, a
  flash, sparks and a short shake.
- Grenade: unchanged in shape (fireball, ring, sparks, smoke that hangs 2 to 4 s); its smoke takes the room's light.

**Cost** (pooled as before: two draw calls, no allocation per frame)
- Lowest quality (`R.quality` 0) costs what it did: only my own shots leave a line and a puff; the ring of a hit takes
  the place of the splash's soft glow; a rig going down has 3 chips and 1 puff of smoke in place of its glowing dots
  and one puff of its cloud (29 particles, 30 before). Quality 1 and 2 add the rest.
- Measured in the busy picture (six rigs at 3 to 10 m all firing, my shots, a rig going down, a grenade every 1.5 s;
  `tools/fxbench.cjs`): draw calls unchanged at every tier (2 for Fx); Fx instances at quality 0, mean over the run:
  122 -> 117 in the real world, 113 -> 113 on the range; at quality 2: 194 -> 207 and 241 -> 259 (+7 %, +26 and +40
  triangles of some 86 000 to 101 000 in the frame).

**Tests**: `test/unit/engine.test.mjs` (mapping, tint, smoothing, the lamps' share), `test/unit/vision.test.mjs` (`meanColor`,
`Vision.tone`), `test/e2e/light.cjs` (lamps, exposure and Fx follow; the blaster, the gloves, what they mirror and what
a drone mirrors come out at the room's level once, the shot flash keeps its strength; 16 x 8 px once a second and
nothing else; a room going dark), `test/unit/roomlight.test.mjs` (a window, an even room, a yellow room, sun and grey sky, the sun's place against the almanac, the held guess, glare, the camera's closing, fading, the reflection map after a lost 3D view), `test/unit/floor.test.mjs` (the quad of a shadow holds all of it and no more; its shape against the soldier's own mesh, its darkness, colour and length: the shader itself is worked out in numbers, `test/unit/glsl.mjs`), `test/e2e/fx.e2e.cjs` (the line, the ring, no mark on a real person, the puff, debris and smoke, boss
arrival, budgets). Pictures: `tools/fxlook.cjs` writes `shots/look/<label>-<scene>-<step>.png`.

#### Who is hit, who is out (`src/client/stands.js`, `src/render/bodylight.js`, `lock.js`, `actors.js`, `src/hud/hud.js`, `src/audio/audio.js`)
Said to everybody, in the noise of a real game, at arm's length: by shape and word, never by colour alone.
- **The first beat** (`firstBeat` in client.js, event `maybe`, 5): the host's word needs 11 to 800 ms, so what my own picture knows is said in the frame of the shot. When the last look shows a living opponent under the shot
  (`G.pose.seen`, and somebody is named; never by compass and GPS alone; nor when the shot goes past them through the empty corner of their box, 11.2.4): a soft light round them, 0.4 of that of a hit, standing (`touched` in bodylight.js); at the dot a breath of pale dust (8 cm for every metre, at least 16 cm, at most half a metre: a little wider than the dot), and three to
  five short sparks, gone in 0.15 s (`onMaybe` in fx.js); a short dull thud 20 ms after the bang (the recording `wall_soft`, a round into cloth), 8 dB under the sound of a hit. No mark, no number, no word, no health: those are the host's. When his word comes the light climbs
  on to the whole one: one flash, not two (`upAt`; never more than three climbs a second, whatever the line, also when he refuses all). If none comes it has faded after 0.6 s. Held fire: a light that stays, thin dust that
  hangs over the next two or three rounds, fast weapon or slow (it hides a fifth to two fifths of what is behind it and never goes on and off more than three times a second), sparks at most every 0.36 s. "Reduce motion": weaker, the dust stands still, no sparks. A shot that stays open (11.2.1) has its first beat when the look has come, with the claim.
  From the trigger to the first answer: 0 ms on every line (before: 47 to 814 ms, the host's word). Of 324 such shots the host refused none.
- **I hit them**: the person themselves lights up: white light in the shape of somebody standing, where the camera has them
  (`Lock.body`, from the whole `G.pose.box.body`, every frame). In a burst it is one
  light that stays, never more than three pulses a second. The health bar on their plate is 7 px high; what the hit took
  stays white for 0.35 s, then runs out. Other players' hits show the same, weaker.
- **I got them**: a second shape at the dot (long white ticks with a black edge and a ring), "NAME [OUT] +15" (a bot: "[OUT] +15") right under the dot for
  1.4 s (0.8 s; more in one breath share the line and it says what they paid together; a grenade alert goes first), the sound `tagged` (one dry
  blow on steel, and nothing else of mine with it), a buzz of two knocks and a long one, and my count jumps in the same frame. While a pattern of the buzz plays, short knocks
  (under 100 ms: shots, hits, buttons) are left out: a new one would end it (`Input.rumble`).
- **They are out, for everybody whose phone can tell that it is them**: one light runs down them from head to foot, then a dark cover with light
  stripes from the shoulders down for as long as they are out, and over the head their name, OUT and the seconds until they are
  back (one life: no seconds). Then BACK IN, as long as nobody can hurt them (below). The mark never covers the dot. Two marks that would lie on each other:
  the further one goes above the nearer one. The lock stays on a person who is out while the camera has them (`Lock.out` = their id), in the sights or beside them (13.10).
  When a look says that nobody stands there any more the cover goes at once (`Lock.body.k`, 24/s: no stripes on an empty path) and the mark fades where it is
  (`Lock.going`); it does not slide to where GPS puts them. At the edge of the picture the mark is held in and its arrow points out to them (`is-l`, `is-r`).
  Somebody the camera does not have gets a mark by GPS only where it points better than 20 degrees and at nobody who is still in. A bot that is hit is lit where the round met him and stays a solid man (14.16, "A hit"), and falls as
  before; the line under the dot, the mark at the dot and the sound are the same for bots.
- **Everybody who is out carries it, not only the one under the dot** (`beside` in lock.js): when I aim at the next friend the first one keeps light, stripes and sign, up to three at once with the lock. The looks follow them by number
  (`crowd.js`, 11.2.1), `Who.beside` says who it is, once a look: more strictly than under the dot, where a shot would show the mistake. It has a memory of its own (`side` in stands.js): what the looks see
  beside the dot changes no answer about whoever is under it. And no phone is believed to be more exact there than 20 m (`ASIDE`), for many a phone says 5 m and is 15 to 20 m wrong. A name that was a guess is worth nothing there as long as somebody it could be is still in. When
  everybody else is out as well it may still be a passer-by: the camera has to know them from before, with nobody else about as near to where it had them (`rival`), or the phones really have to tell (together wrong by less than
  half of the distance). If the place is lost (`miss`), nobody knows any more (`late`), or it may be somebody else, the mark goes: none is better than one on somebody who plays on.
  Measured with made-up people (670 scenes of 30 matches, two to five friends in rooms, yards and fields; finder and sensors as wrong as we think they are; no real phone), live against this: whoever is out carries the mark 20 > 32 % of
  the time beside the dot (harder scenes 9 > 23 %) and 73 > 76 % (51 > 56 %) under it. A mark beside the dot lies on somebody who plays on for 2.2 % of its time, 0.02 s a match: 1 to 2 % in a room, 1.5 to 3 % outside, and where a phone
  says 5 m and is 20 m wrong 5 to 16 % (0.04 s a match; before `ASIDE` 37 %, 0.3 s). OUT on somebody who plays, all marks together, is no longer than before (1.05 > 1.04 s a match, 2.11 > 2.05 s); only when somebody walks close past the
  one who is out, it is (2.30 > 2.55 s): the sign stays with the one who is out, and they stand in one place for a moment.
  Back in: it says so there for 1.2 s; they can be hurt at once. Only a page of before, as host, still sends a guard of 2.5 s, and then it stands as long as that lasts. All lights are one draw call.
- **Just back in, and nobody can hurt them yet** (`guard` of a real person in the real world; only with a host whose page is older, this host gives none): BACK IN stays with a small blue shield at its end, the shield of my own health; where no BACK IN stands (the first seconds of a round) the shield is
  on their plate beside the name. Round them in the picture stands a thin quiet blue line that does not move or blink (`edge` in bodylight.js). My shot at them is claimed as ever, but it has no first beat: the shield jumps and one low tick says that it arrived and did not
  count (`soaked`; before, 24 shots in a row said nothing at all). With their own first shot the guard is over: the next snapshot takes the line and the shield away, and BACK IN goes too once it has stood for 0.6 s.
- **Where the signs may lie**: over the red name of the one my lock holds, never on it (above it, or past its end where there is no room above), and on no button: towards the sides of the glass a sign goes no lower than 48 % of the
  height, in the middle 86 % (`tickOuts` in hud.js). When I turn away, the mark of whoever has left the picture leaves the glass with them, on the side they left it on (`inView` in lock.js), and does not wait for a look.
- **No mark on empty air**: when no look has confirmed the place for a while (`late`, 11.2.1: about half a second, longer on a phone with slow looks) light and stripes go 0.15 s later and the sign 0.3 s later, under the dot and beside it: the next look is often only a little
  late, and stripes that blink look broken (`HOLD`, `SIGN` in lock.js).
  `Lock.out` stays: a shot there still says "NAME is out". The next look that shows them brings the mark back. Measured with made-up people who are tagged, walk off at 1.4 m/s for 1.8 s and stop, live against this: of the time the person is out and in
  the picture, a mark stands more than 0.7 m beside them 3.8 > 1.9 % (looks of 110 ms), 20 > 9 % (250 ms), 33 > 20 % (400 ms), 37 > 29 % (500 ms in the dark), and it is on them 60 > 70 % of the time (250 ms), 39 > 45 % (400 ms), but 34 > 32 % (500 ms).
- **Is it them?** The camera shows a person, not a name. One place answers for all: `Who.ask(sighting, yaw, away)` in `src/client/stands.js`. The OUT sign and the
  plate (`lock.js`), the name under the dot and the tag, also of a shot that is judged late (`resolveVictim`, `judgeOpen`), go by it, so they cannot name different
  people. While somebody is out it is asked anew at every look (`box.id`, `box.yaw`, `box.away`), for everybody else in the match, team-mates too: how well do GPS and my
  compass put them there (`matchOf` and `FLOOR` in sights.js, the sums that also choose between two who are in), and how far is it from where the camera last had them, and
  how long ago (0.4 m beside it 0.1 s later: them; 1 m: somebody else; with `box.id` the detector says it itself; worth something for about 10 s after I looked away).
  The host's word that my shot has put somebody out settles it: they are whoever that shot went at, the place and number of that shot (`Lock.landed`, client.js `shotAt`),
  not whoever is in the sights by the time the word arrives. So the sign never stays on the friend I tagged before them.
  - 2, `Who.out`: whoever is out fits five times better (`SURE`) than everybody who is in. Then the sign stands on them, and the shot is nobody's. OUT on somebody who is still
    playing is worse than no mark. Whom GPS puts badly beside the place (`ASTRAY`) carries it only where the camera remembers them: a passer-by is not "out".
  - 1: more likely the one who is out than anybody who is in, but not for sure: no sign, and the shot counts for nobody either, unless the player means it (a second of shots
    at the same person, `meant`).
  - 0: the tag goes to whoever is in and fits best (11.2.1). In between nobody knows (`Who.maybe`: in a room, or without GPS, somebody I have not seen since they were in):
    nobody gets a name or a mark, and the news line, away from them, says "NAME is out", at most every 5 s and every 30 s in a one-life round: white with a dark edge, in the middle under the top, as large as the clock, for 2.5 s (`.h-say.is-loud`).
  - **The first name may be the wrong one** (three phones or more; in a match of two there is nobody else): in a room, without GPS, or where it is 15 m wrong, nothing tells two
    friends apart, so whom my first shot at somebody counts for is a guess (`Who.guess`: GPS, compass and size say `SURE` for nobody). If it was wrong, the host puts the other one out
    and the one in front of me plays on under their OUT. A name that was a guess therefore settles nothing for long: 1.8 s after the tag (`GUESS`; 0.9 s where it could have been two
    others or more, for then it more likely was one of them) the first shot at them counts, and the sign goes with it; after 4 s (`KEPT`) it goes by itself. From then on the hits stay with that person, also when the other one is back. The price: whoever
    really is out, by a name that was a guess, carries the sign no longer either once I shoot at them again after that time, and that shot counts for somebody else who is in.
  - Measured with made-up people who shoot at whom they mean (77 scenes of 40 matches, two to five others in the match, the real rules and host, no real phone): 3.4 tags a match on the friend who was meant
    and 0.9 on another one (2.5 and 1.0 before the rule above; 3.0 and 1.1 with no memory of who is out at all). OUT over somebody who is in does happen: for 21 % of the time the dot is on them (39 % before),
    four fifths of it right after a wrong first name. With five others in one room, where GPS says nothing, a wrong first name is the rule: there fewer shots count than with no memory at all, and fewer tags go to the wrong one.
- **A shot at somebody who is out** says so: "NAME is out" under the dot, one soft sound a burst. It is given to nobody, and nobody else's
  name stands there. When the dot has left their body since the last look (`passed` in sights.js: a swing to the friend beside them, before the next look is back) it says nothing,
  takes back what it was still saying about them, and the shot stays open (11.2.1): the look that shows who stands there decides. The phones can be wrong as well, and in a one-life round
  that would last: four shots within 1.5 s or more at "somebody who is out", 3 s or later after they went out, and this person (`box.id`) is not them any more (`Who.refused`); the last of these shots counts already.
- **A shot on the way from one friend to the next**: with looks of 200 to 350 ms the dot is on the second one before the camera has shown them. As soon as it has left the body of the last look (`passed`), a shot goes where
  the phone points by now (`aimOf`), under nobody's number (`idOf`), so it is not one more hit on the friend I have left, and a tag by it does not put OUT on them; the plate stays with the friend it stands over.
- **I am hit**: what I hold is knocked away from the side it came from (13.24, "Being hit"); the edge on the side it came from turns dark red (a narrow band: 13.18), in three strengths, at most every 0.5 s; the arc is thicker
  for a harder hit; the number of my health jumps.
- **I am out**: one white light (not with "reduce motion"), then until I am back: the picture without colour and dark to its
  edges, black and white tape round the screen, the weapon down, YOU ARE OUT, "Caught by NAME", with what, and the seconds as
  large as they fit, clear of the buttons ("Out this round" and who is still in, in a one-life round; with friends "Step aside and watch", 15.9). The sound `out` is made for the garden, not for my ears:
  three blows on a steel plate, each lower, then gear going down, 1 to 4 kHz, where a phone's speaker is strongest, over a second long. The buzz is three long ones. If we tagged each
  other the last line says "You also got NAME". **Back in**: nothing in the middle (the first bot stands there): the
  colour is back, my health lands, light at the edges, the action worked and two strokes that climb, a buzz; not at the start of a match and not over "Second chance".
- Everything comes from the host's word (`kill`, `spawn`; the players' list when an event is lost), once. One place, one message:
  the line under the dot is as wide as the buttons leave it (`sayRoom`), and while it stands (`#hud.said`) small notes, the
  name plate and the key hints wait. A plate makes way for the mark over its person (`Hud.marked(id)`).
- Tests: `test/unit/who.test.mjs` (who the shot, the name and the sign mean), `stands.test.mjs`, `lock.test.mjs`, `crowd.test.mjs` (everybody in the picture, by number), `bodylight.test.mjs`; `test/e2e/hud.cjs --only tagged`
  (also the colours in the calmer night screen) and `--only behaviour` (one hint at a time, only true ones). All with drawn or photographed people, not with real phones outside.

### 13.21 The drones: hovering machines of our own design (`src/render/actors.js`)
The drone is redrawn and re-animated. The host's rules and hit volumes do not change; only what the player sees does.
- **The machine.** A purpose-built hovering sentinel, ours, not a copy of any other game's craft and not a multi-rotor:
  from the top a faceted **sensor head** (a brow that juts over one wide emissive visor slit, a jaw guard, ear sensors,
  a crest), an **armoured hull** (a split glacis with the lit prism core low on the centreline, flank plates, a yoke,
  waist guards), the **emitter** on a ball gimbal between the glacis plates, two **lift pods** (ducted nacelles on
  shoulder pylons, an intake on top and a lit nozzle underneath), a **power pack** with heat fins, two exhausts and a
  status light on the back (so front and back differ at a glance), a gimballed **thruster column** (a bell with a lit
  throat and rim and four stabilisers) and an **antenna**. Dark metal and composite (`XM`) that take the scene's light;
  the tint is on the visor, the core, the nozzles and a few thin bands only. Fine detail (bolts, seams, vents, cable
  runs, stators) is built into the chamfered model only.
- **It fills the host's hit volumes** (`src/core/const.js`, unchanged): the head (0.35 x 0.31 x 0.34 m, centre 1.645)
  sits inside the head sphere (`HEAD_Y` 1.64, `HEAD_R` 0.23); hull, pods and column lie inside the body cylinder
  (`BODY_R` 0.42) from 0.40 m to 1.50 m, reaching 0.41 m from the axis at the pods and 0.32 m at the stabilisers. The
  machine floats about half a metre up, so the lowest part of the cylinder is air. Only the emitter (up to 0.67 m
  ahead of the axis) and the antenna (to 1.92 m) leave the volumes. A boss is the same model at its `size`, like its
  volumes; its accent is ornament and may stand outside them.
- **One rig, its own skeleton.** Drones use `DRONE_BIND` (hull, head, emitter, two pods, column, antenna; the spare
  bones keep the bone count, so drones and operators still share one shader program). Operators (people on the
  range) keep the walking skeleton and are untouched. Drones hover in **both** worlds: nothing walks any more.
- **Emitters.** One front end per blaster (selectors 1-4 on the emitter bone): pulse a rail in a square shroud, scatter
  a wide block with three bores, longshot a long lance with a lens, volt two prongs around a coil. `Actors.muzzle`
  returns the tip of the emitter (`EMIT[w].muzzle` ahead of the gimbal), which follows the aim in yaw and pitch.
- **Motion.** Hover with a slow two-tone bob; bank into travel and into acceleration, roll into a turn; the head and
  the emitter hold the aim at once while the hull follows a beat behind (rate 5.5 /s, a boss 3.4 /s, never more than
  75 degrees off); at rest the head looks about in steps; the pods vector their thrust into the travel and against
  each other in a turn; the column stays under the machine while the hull leans; the antenna trails every move. A
  shot slides the emitter back on its mount and lights it. **Hit**: a body hit shoves the hull away from the shooter
  and dips it; a head hit throws the head back and barely moves the hull. **Badly hurt** (under half health, a boss
  under 30 %): it lists to one side, sags, one pod stutters, and it drops sparks and trails dark smoke. **Arriving**:
  it comes down about 0.6 m onto its height while it materialises, thrust and floor ring surging, then settles.
  **Tagged**: the lights die within 0.4 s, the joints judder once, the head and the emitter hang loose, it tips over
  (nose first after a body hit, over backwards after a head hit), drops to the floor in about 0.45 s, bounces once and
  lies there smoking while it dissolves. The timings of the life cycle (down 1.3 s, a boss 1.6 times as long; the
  materialise sweep) are unchanged.
- **Sparks and smoke are the module's own** (pooled; the effects module is not called): sparks as before; smoke is a
  pool of 40 dark puffs drawn through the glow batch (`iMisc.y` above 1.5 = a solid puff, so it also shows on the
  range). The overlay batch holds 288 quads.
- **Levels and bosses.** Skill still shows as 1-3 white chevrons (now on the right glacis plate; selectors 11-13 add
  up), level 2 adds tint bands on the flanks, level 3 a dorsal blade and a second antenna. A boss wears the boss model
  (the drone with the boss parts, built when the first boss appears; an ordinary drone never carries them): a heavier
  mantle and a reactor ring for every boss (selector 14) and one accent each (selectors 31-35 in `BOSSES` order, chosen
  by `uSel.z`; an unknown boss id gets the trim without an accent): **Anvil** a broad flat yoke with a horn, **Mauler**
  two claws reaching forward and down, **Lancer** a tall spire and a spear, **Tempest** a ring with four prongs behind
  the head, **Colossus** tower shoulders and a tabard. The boss's name card and health bar are unchanged.
- **Plates.** A drone's plate is thin and light: the name in lighter letters with one fine chevron per level, a fine
  health line under it, a finer marker chevron, every one of them with a tight dark edge (read in full sun, 13.18), and
  nothing behind them but a soft shade that is never a solid panel
  (`drawThinPlate`; `iExt.y` = 1 tells the shader). When a foe's plate shows is unchanged (aimed at, or hurt by me in
  the last 2 s; since the real look met the new play screen a bot in the sights has none: 13.18). People's plates, the AR markers, the boss card and the upgrade card are unchanged.
- **Light.** Once a frame, over the camera only, the module reads `ctx.mods.Engine.camLight = { level, r, g, b }`
  (level 1 neutral, about 0.35 a dark room, about 1.6 sunlight; r, g, b a gentle tint around 1), clamps it (level
  0.25-2, tint 0.6-1.4) and eases it (5 /s). What the module lights itself follows it: reflections one for one
  (`envMapIntensity` = 0.75 x `Engine.lampShare(level)`, which with the engine's exposure comes out at the level,
  13.20; 0.75 x level over an engine that has no `lampShare`), the rim light most of the way and in the tint
  (x (1 + 0.7 (level - 1)), colour x r, g, b), the machine's own glow and its halos a little (x (1 + 0.25 (level - 1)): a visor must stay readable in the
  dark and in the sun), the blob shadow part of the way (x (1 + 0.6 (level - 1)), 0.5-1.3). Plates and cards do not
  follow it. Absent, malformed or on the range, everything is neutral (exactly the values before this section).
- **Cost.** One draw call per drone as before. The drone model is 2 073 triangles plain and about 4 600 chamfered (it
  was 3 523 / 7 122); the boss model about 3 000 / 6 000. Detail levels as before: the lowest tier always draws the
  plain model, the others switch by distance (6 m, 9 m on the top tier, times the boss's size). The lowest tier skips
  the two pod lights and halves the smoke. Nothing is allocated per frame.
- Checks: `test/e2e/actors.e2e.cjs` (fit of both models to the hit volumes, hover in both worlds, emitter and head lead
  the hull, bank, hit, badly hurt, tagged, arrival, one accent per boss, thin plate, light); look checks with
  `tools/droneshots.cjs` over `demo/actors-room.demo.js` (screenshots in `shots/look/`, `zones` shows the volumes).

### 13.22 The four parts together (13.18 to 13.21 in one picture)
What had to be settled where the play screen, the blaster, the light and the drones meet:
- **One light, counted once.** The Engine owns the room's light (13.20): its lamps on both layers take
  `Engine.lampShare(level)` and the exposure the rest. The blaster and gloves are lit by those lamps and add nothing
  in their own shader (`ROOM_ALL = false`, 13.19); what the blaster, its scope glass and the drones mirror takes
  `lampShare(level)` as well (13.19, 13.21), so lit sides and reflections both come out at the room's level: 0.35 of
  neutral in a dark room, 1.6 in sunlight. The shot flash on the blaster is divided by the exposure's share and keeps
  its strength. What glows by itself (visor, core, strips, nozzles) keeps the exposure share and the little the
  drones add (13.21), so it stays readable in the dark.
- **The lock plate and the muzzle.** The plate under the centre dot hangs to the scope side (13.18), clear of the
  muzzle at every size, right- and left-handed.
- **The bottom of the screen.** On the simple screen the middle of the bottom edge is empty and the blaster and both
  gloves stand there; its right end passes under the Reload and Fire rings, which are outlines and stay readable on
  it. On the pro screen the dash (ammo, blaster name, health, energy) keeps its place at the bottom centre and stands
  over the support glove and the handguard; its type and bars stay readable there.
- **Effects on the drones.** Shots land where the host's hit volumes are, which the new model fills (13.21), so the
  ring and sparks of a hit sit on the hull or the head. A drone going down keeps both parts: the burst, chips and
  smoke of 13.20 at hull height where it was tagged, and the machine itself tipping over, dropping and dissolving
  (13.21). A badly hurt drone trails its own dark smoke and sparks (13.21). The line of a drone's shot starts at
  `Actors.muzzle`, the emitter's tip.
- **What the light and the men tell each other** (both do without it: a missing answer is the picture as before). The
  light gives `R.roomLight.glare(x, y, z)` (0..1: how much brighter than the room the picture is in that direction) and
  `glareCol`; a man in front of it gets a veil and a lit edge (14.16, "Before a bright window"). The man that
  `Actors.figure(id)` returns carries `casts`: true while he is in the shadow map, false when he is far, out of the
  picture, gone, or below the best quality; the floor then draws his shadow itself.
- **Checks.** `test/e2e/light.cjs` (the blaster and gloves, what they mirror, the shot flash and what a drone mirrors,
  in a dark room and in sunlight, each at the room's level once), the `light` part of `test/e2e/viewmodel.cjs` (the
  same through the pinned camera light), its `game` part (the lock plate clear of the muzzle at 844x390 and 640x360,
  both hands), `test/unit/engine.test.mjs` (`lampShare`). Pictures of the whole screen: `tools/looks.cjs` plays the
  built game on the fake phone at 640x360, 667x375, 844x390 and 932x430, over the room and on the range, and writes
  `shots/look/merge-<world>-<WxH>-<moment>.png` (near, far, three, scope, fire, reload, hit, boss, pro, lefty).
  `tools/checks/nade-check.cjs` is the grenade walk-through of 13.14 with its left-handed check measured against
  where the button stands since 13.18 (above Scope, on the scope side). The `boss` run of `tools/playtest.cjs` counts
  an escort first seen at exactly two thirds (one third) of the boss's health as called at that mark: the host calls
  under the mark and tells health rounded up.

### 13.23 Personal best (Last Stand)

- `profile.stats.bestWave`: the most waves cleared in one run, counted by the run's own row (who joined late has the
  waves they were there for). Kept however the run ended; it only goes up; other modes never touch it.
- `G.result.best = { waves, before, fresh }` (Last Stand only, when the run was paid): `fresh` = it beat an earlier
  best. The first run sets the mark and beats nothing.
- Results: one line after the reason (`#endBest`): "New personal best, up from wave N." / "That is the mark to beat." /
  "Level with your best." / "Your best is wave N."; nothing while no wave was ever cleared. The practice sheet's Last
  Stand note ends with "Your best: wave N."
- Announcer: `new_best` first; the verdict follows only when the run was held to the end. A record run ends on the
  winning fanfare, never on the sound of a defeat.

#### After the blind comparison of the real look (40 pairs against the live game: 38 won, 1 lost, 1 drawn)
What the judge and the review found, and what was done (`test/unit/reallook.test.mjs` holds the rules):
- **The lost pair (the yard, a man at 15 m).** The camera picture of that yard is very soft (sharpness 0.26), and the film
  followed it all the way: softness 0.94, each dot mixed with dots 1.4 away. Now 0.5 at most (13.20). The man stood near
  black on his shaded side: under the open sky by day (`roomLight.sky`, from the sphere of light) a figure takes 1.6 times the
  light from above and below, a soft light of 0.3 and a third more of its surroundings (`figureMix`, fourth number).
- **The outline** is thinner (0.78 CSS px, it was 1.1) and keeps to the outer edge (14.16). The middle tier stays at one
  draw a figure (12 draws for nine figures, as before); a far figure there still shows some line across the weapon.
- **Dim places** (a room by lamp or fire, a street at night). A camera shows such a place in one colour, that of its lamp, and
  cloth in the whole of that colour sank into the wall behind it: men were harder to find there than in the game before. How
  dim: `dimOf(ar, level)`, 0 from level 0.9 up (a bright room, daylight, the yard: nothing changes there), 1 from 0.75 down.
  Dim, each light by itself (the lamp `uKeyHue`, what comes from all round `uAllHue`, the soft light from where you stand)
  keeps 30 % of its colour on a figure and all of its brightness (`hueLeft`), so folds stay as deep and the lit side stays the
  lit side; the soft light goes up by 0.1 (0.27 in all, not enough to look lit up); the outline goes to 0.9 of its full strength.
  All colours of a light together would not do: what is warm in the lamp is not so in the shade, and grey cloth went pink.
  The lowest step draws the same outline as the others now (it had a soft rim nobody could see at 6 m). Same uniform, same
  moment, against the game before, mean of the four uniforms, at 6 and 10 m in the room and 12 and 25 m in the street:
  the body stands out 1.08 to 1.26 times as much from what is behind it, seen as a blur of 12 dots 0.97 to 1.09 times.
  Navy in the street on the lowest step is the weak one (0.80 as a blur at 25 m): it is darker than the navy of the game before.
  Frame cost against the build before these mends (bright room, a man at 1.6 and 4 m, runs in turns, software GL): lowest step 6 to 9 %
  less, the two others the same within 3 %, which is what two runs of one build differ by.
- **The aim mark** is the one of the live game again: a full heart with a dark shade (the smaller heart with a spill that
  changed with the light was lost on a bright ground), with a thin darker rim at its edge, as the dot at the hip has. **The
  sight glass** takes a fifth of the light through both panes, has no dark ring inside the tube and no grain of its own. It
  also laid the camera's black over the picture behind it, once a pane, and was lighter than the wall beside the sight: the
  mark was paler there than before the new look. What is seen through it is now a shade darker than without it on every
  ground (`test/e2e/viewmodel.cjs --only sight`). Difference of the mark from the glass round it (Lab), in the game before and now,
  phone: white wall, dot 32.4 and 33.1, ring 45.5 and 45.6; bright window 20.1 and 20.5, 29.8 and 30.5; the rim at the
  heart of the dot is 11 to 14 steps of lightness darker than it was.
  Since then the rim takes nearly nine tenths of the light at the edge of the heart (it took two thirds), because a small mark was still
  lost on a white sky: on white and on sky, eight sights, the rim is at its weakest side 93 to 164 steps of 255 darker than the
  field (before 63 to 103); the heart is as large as it was (half its light at 5.75 and 5.78 dots, 4.34 and 4.37, 4.62 and
  4.62), in its old place. Against the glass (Lab) the ring stands at 55 (45). **The heart of the round dot is white** (`aimWhite`), as the dot at the hip is and as
  the player asked; it kept seven tenths of the weapon's colour and was peach (255, 215, 173). So on white it is no longer its colour that shows it (heart against
  glass 33 on a white wall before, 30 now; 30 and 17 on white cloud) but the dark rim: 58 and 69 steps of lightness under the glass, 85 and more under the heart (75 before).
  `viewmodel.cjs --only sight` asks for just that: a white heart, and a rim far from both. The ring keeps the weapon's colour.
- **The weapon.** The gleam of a lamp and what is mirrored use the roughness without the rubbed patches (the mirror half of
  them), and rubbed polymer pales by 0.12, not 0.5: seen at a slant a lit flat stood in pale clouds. No point of a dull coat
  mirrors brighter than a wide patch of the place would (`rgTop`). Weapon and gloves take 65 % of the hue of the place's light
  (`tintShare`, `handHue`), all of its brightness: the mean colour of a picture overstates the light where the things have a
  colour of their own. In a dim place (`dimOf`, above) 30 %, as the figures: the lamps through `handHue`, what comes from all
  round through `PLACE.hue` (`uEnvHue`), and there the tan of the glove goes darker and greyer, or by lamp and street light it
  was a bare hand. Measured in `test/e2e/light.cjs place`: of an orange lamp's colour glove and weapon took 86 and 98 %, now 37 and 37 (32 and 31 while the made-up place had no dark spot in it: the camera's black was taken for grey then and paled both). The leather
  alone (red against blue, as a logarithm, in grey light): 0.37 dim and 0.53 bright, 0.50 dim without that term; the tan glove had 0.44 and 0.91.
- **Review.** The view against the light is eased over a second (`viewStep`; a new look came once a second and every figure
  jumped with it). A packed weapon follows the ladder (`realLevel`: its bumps and its second mirror copy go and come with
  the step, where it kept the material it was made with). The hash's MIT notice is inside the shaders.
- **Not a fault of the look:** men on a chair and the boss on a hedge in the test photos. The photo tool sets figures at fixed
  bearings into panoramas that have no depth; in the game Real cover (17) and the floor keep them off things.
- **Open:** the cloth of a man close up. (The cast shadow that read as a cross is a body's now: 14.16; the glove has its
  stitching again: tools/hands.)

### 13.24 Where a friend is when he acts (`src/client/whereis.js`)
A bot stands where the rules have it. A real person stands where he stands, and his GPS place lies metres beside that: with phones that say 10 m, the red arc was wrong by 52 degrees in the median at 5 m and by 147 in
the worst tenth, and in a room it never moved from the front. So everything that shows or sounds where a friend is goes through one helper: the arc, the edge, the pointer, his flame, light and tracer, his gun,
his reload, a round that goes by, the hand that throws, his coming back in. The rules do not ask it. What the phones tell each other for it is in 13.25.
- **`Where.of(v, now, shot, out)`** -> `{yaw, dist, height, wide, sure}`, from the first of these that knows:
  1. the camera, which has him now or had him less than 1 s ago (`SEEN`, 2). `Where.see` remembers it every frame by the body on the glass: the person under the dot by the name the tag goes to, the others by the number
     they had there, by `who`, or because they fit this friend clearly better than any other (`guess`, with the sums of sights.js);
  2. he has just hit me, or just missed me as his camera saw it (`near`): the way his phone pointed, turned round, weighed with GPS (`turned`; near by GPS says next to nothing), for 2 s (`TOLD`, 1). Not while his phone says `adrift` (no compass, or none yet) or
     mine has no compass; but once our two phones are tied (13.25) that way is known without any compass, to about 5 degrees instead of 11 (`AIM`, `SWAY`), and it counts that much more against GPS;
  3. where he stands by all that is known (`standing`), when that is wrong by less than 0.35 of the distance (`TOLD`): where he was seen last, by my camera or by his own word that he has me (13.25), which gets worse as he and I walk (1.2 m2 a second and more in large places, as far as people in recorded walks got; for whoever's phone says that it stands still next to nothing), and where GPS has him **less the error it
     had when he was seen**. That error stays for a minute or two (`DRIFT`), so it is the movement of GPS that counts, and only as much as the two phones are exact: as they say, or as far off as they had him when he was seen, whichever is more. Never seen: GPS alone, and in a room never;
  4. nobody knows (`sure` 0, `yaw` null). `dist` is always a guess at least.
- **`Where.place(v, now)`** -> `{x, z, yaw, dist, off, sure}`: the same for whatever hangs over him or marks his place: the marker and its plate, hit numbers, the radar. Never seen, he has to stand where GPS is exact enough for the size of the place (`radius`): forty metres away in a yard is the error of GPS. `sure` 0: nothing is shown there (the radar shows a
  cloud `off` metres wide and no dot). The metres on the plate are said only while the camera has him, or where `off` is under 0.15 of the distance. A name that was a guess between two (`target.vague`) is not remembered.
- **How far away** somebody is whom the camera has (`metres`, sights.js): by their size. GPS moves that by 1.3 times at most, for many a phone says 5 m and is 15 m wrong; a piece of somebody, who looks further away than
  he is, it may bring nearer.
  A wide shape is head and shoulders near by, or somebody far away with both arms out: where only the second fits what GPS says, it is that one. GPS chooses between the two and drags nobody to a place neither of them means.
- **Measured** (`standing`; two phones 3 to 20 m apart, each 3 to 18 m wrong, compass 0 to 35 degrees off): a plate hung 10 m and 36 degrees beside the person in the median, 122 in the worst tenth, whenever the camera did
  not have him. Now 0.9 m and 2 degrees 1 s after a look, 1.7 m and 4 after 3 s, 3.4 m and 7 after 10 s, 5.2 m and 10 after 30 s, and then only where that is good enough for the distance (90, 63, 37, 22 %); else none. Never seen: in a room and a yard no plate, in a field in 23 %, 6 m and 19 degrees beside them.
- **Shown**: his flame, the soft light on him and on the ground, and the tracer start at the phone in his hands: 72 % of his height, a quarter of his width beside the middle, never the face, at the distance of his body.
  Three bright flames a second at most from one person (`BRIGHT`); every shot has the tracer the weapon gives it. Worked out only: tracer, no flame while the camera looks and does not show him. Not known: nothing is
  drawn, no arc, all four edges glow softly, the sound is in the middle. A round that his camera saw pass me (`onNear`) goes by on that side of me as seen from where this helper has him.
- **A grenade or flash at the friend I see** flies to half a metre before his feet and goes off there in my picture and in my ears (`seenThrow`, `seenBoom`); the message and the sums of the host are the old ones. Nobody
  seen: where the rules have him, or 2.5 m straight ahead when the rules know no metre.
- **Being hit**: weapon and hands are knocked away from the side it came from (`knock`, `KNOCK` in viewmodel.js): 17 to 22 px from 30 damage up, about 11 below, back within a quarter of a second, a third as far with the
  sight up, 0.3 of it with reduced motion, three a second at most. The dot, the aim and the camera do not move. Bots' hits do it too.
- **Measured** (sums of the game, 3 to 40 m, phones that say 5 to 15 m; before and now): the arc on a friend who hits me is off by 8 to 74 degrees in the median and 20 to 158 in the worst tenth, now 8 to 11 and 19 to 25.
  The flight of my grenade is off by 14 to 59 degrees and 6 to 17 m, now on the friend in the picture. Real near misses that I hear: 6 to 26 % whistled, now 100 % when his camera tells, 83 % at 5 m and 35 % at 20 m when only mine
  has him, none when nobody knows. By my camera alone 3 % whistle at 5 m that passed wider, and 42 % crack (7 % at 10 m, 1 % at 20 m); told by his camera none.
- Tests: `whereis.test.mjs`, `friendplace.test.mjs`, `friendfx.test.mjs`, `viewmodel.test.mjs` (the knock), `client.test.mjs` (the throw), `test/e2e/audio.cjs --only friend`.

### 13.25 Two phones that see each other (`src/client/ties.js`, `src/client/pair.js`, `src/core/told.js`)
My phone knows that it has a friend at 31 degrees, 4 metres away; his knows the same of me, in degrees of its own gyro. Put together that is the turn between the two gyros: my direction to him, turned round, less his direction to me. From then
on every look of his at me says where he stands on my map, also behind my back, without compass, without GPS, and no picture goes anywhere.
- **What is said**: `see: [who, degrees, decimetres, sure, age, born, north?]` in my pose: whom my camera has (a player's id; somebody it cannot name: a whole number under 100, its own number of them), the degrees of my smooth gyro
  (`pose.turn`), how far, `sure` (1: the name is no guess, 2: seen whole), how old the look is (ms), `born` (a number by chance that changes when my gyro starts anew, a page is loaded or a match begins: then the turn is another one), and what
  my compass has more than my gyro, if there is one. Everybody in the picture in turn, only while it is true, never while the phone is swung (120 degrees a second), at most five a second. `still: true` twice a second while the phone stands still.
  `cleanLook` is the one place that reads it, at the host and on every phone: a number out of range, and the whole word is dropped.
- **The host** passes it on and does nothing with it: at most one in 0.15 s, the id has to be somebody else in this match, and the age becomes the time of the match.
- **One filter for each friend** (`makePair`, an extended Kalman filter of five numbers: where he is from me, the turn, how wrong both phones' metres are as a whole). What a look of his says of his place is never better than the turn, and looking at me
  for a minute does not make the turn surer than one look from both sides does. While nobody sees anybody, both may have walked (`stride`). Three looks that contradict it: if my camera has not had him lately he has gone there, else the turn was wrong and is forgotten.
- **A wrong name must not tie two phones.** At once they are tied only where just the two of us play, one person is in my picture, he names me for sure and our compasses do not contradict each other by 60 degrees. Else every pair of one whom I see and one
  whom he sees is tried (`match`): the turn such a pair makes has to stay the same, look after look, while we walk; how much that says, the names, the two sizes and both compasses are added up for each turn that could be (logarithms), and the same turn says more when it
  comes back out of other directions. It has to stand well above the next best, and the more people play the higher (`NEED`, `CLEAR`, `CROWD`). **A tie that is wrong is thrown out by itself**: another turn that has more to say takes its place; somebody who fits him for 3 s while nothing
  confirms the tie, or a friend who has me and should stand at my dot where nobody is, end it. Then nothing is tied, and nothing is shown that comes from it.
- **What it is used for**: 13.24 (whatever shows or sounds where he is: the arc of a hit, his gun, his tracer, his plate and the radar, and nothing of it when it is not sure), and who is who (11.2.1). The camera comes first while it has him. Nobody is pointed at who has not
  hit me: finding people is the game (13.9).
- **Older pages**: whoever does not say it is not tied, and all is as without it.
- **A guest with a hostile page** can say of himself that he is somewhere else, and nothing of anybody else.
- **Measured in numbers** (recorded walks of people with a phone in their hands, made-up looks: 1.3 degrees and 8 % of the distance, both with a steady error, one in 12 missed, 5 % of the messages lost; the game's own modules; median / worst tenth). The turn after the first second of looking at
  each other: 1.6 / 3.9 degrees in a room, 1.0 / 2.9 in a yard. Ten seconds after my camera had him last, while he goes on seeing me: 7 / 28 degrees and 0.4 / 0.8 m in a room (before: 83 / 160, and nothing was shown), 3 / 8 degrees and 1.0 / 2.1 m in a yard
  (before: 33 / 126). He sees me 1.5 s in every 5: in a yard 17 / 61, shown in 73 % of the cases and then 13 / 36. **He does not see me either: as unknown as before** (89 / 157 in a room, 43 / 115 in a yard), and in a room nothing is shown then: for that a phone would have to feel its own steps.
- **Three to six people** (made-up people who walk and look at each other 60 % of the time; share of all pairs tied after 30 s, 1, 2 and 3 minutes): three 63, 88, 100, 100 %; four 23, 54, 92, 88 %; six 6, 18, 47, 61 %. Wrong by more than 15 degrees: 0 to 3 % of the time that pairs are tied, also with every
  tenth name wrong, a fifth of the messages lost and 200 ms of delay, the longest for 21 s; worst with six people and every fifth name wrong: 9 % of the little that is tied in the first minute, the longest for 37 s. Two with a stranger about: 1 %, 5 s at most; with three strangers 3 %, 7 s.
  **In whole matches it is less good than that** (`clothmatch.mjs`: they aim and turn away, and the names come from the game itself; 16 to 30 matches of 90 s; share of the time a friend is tied, and how many of 100 such ties are wrong). Without a roll call: one of two friends 12 to 55 %, 0 to 3;
  of three 2 to 20 %, 0 to 7; of four 1 to 7 %, 0 to 31; of five 0.5 to 2 %, 28 to 72. So with four friends beside me or more nobody is tied before a roll call (`MANY`, `Cloth.calls`): names and tags were as good without, and nothing is shown in a wrong place. After one: of three 2 to 29 %, 0 to 12; of four 1 to 10 %, 0 to 6; of five 1 to 7 %, 0 to 10.
- **What it costs**: under 0.01 ms a frame on a desk machine with five friends in the picture. Over the line with five people, everybody seeing somebody all the time: up 2.8 > 2.9 kB a second, down 4.3 > 5.2, on a mobile line 8.9 > 11.7. The worst case, eight people who all see somebody and a line of 150 ms: a snapshot of 600 bytes instead of 210, of 1100 that fit into a packet.
- Tests: `pair.test.mjs` (the filter), `ties.test.mjs` with `tieworld.mjs` (people who walk, a bad line, late joiners, a gyro that starts anew, a page loaded again, old pages, an old host, a hostile guest), `friendplace.test.mjs` (the live Client), `host.test.mjs` (what is passed on).

## 14. The armoury and the phones (owner direction) — overrides anything above that disagrees
The owner asked for "all CS2 type weapons and the switch animations and the crosshairs and weapons and their damages and
scopes" and "optimize for Android and iOS to get the best possible experience". We take the roles, the structure of the
rules and the quality level. Names, shapes, finishes, icons, pictures and sounds are our own: never a real or CS2 gun's
name or silhouette, never a CS2 skin, map or icon. `test/unit/names.test.mjs` guards the names.

### 14.1 The table
`WEAPONS` in `core/const.js` is the only place with numbers (every field is explained above it). 17 blasters and the
blade: rifles Pulse Rifle, Forge, Trident (3-round burst), Meridian (scoped); SMGs Volt, Wasp (quiet), Cyclone; sidearms
Spark, Hush (quiet), Buzz, Brute; snipers Longshot, Skylark, Cadence; shotguns Scatter, Torrent; heavy Monsoon; blade
Edge. `GUN_IDS` is what a slot can hold. A profile keeps two free slots; the blade is always carried in the third
place. New players own Pulse Rifle, Scatter, Spark and Edge. Everything else is bought with cash earned by playing.

### 14.2 Damage
- Zones by height (`zoneAt`), multipliers by `zoneMul(w, zone)`: head = the blaster's `headMul`, belly 1.25, legs 0.75.
  A claim says 'head' | 'body' | 'belly' | 'legs'; the host accepts only these (anything else = body). A real person hit
  through the camera counts as 'body'.
- A raised shield lets `pen x SHIELD_PEN` of a hit through to health; the rest wears the shield down, and what the
  shield cannot take any more goes to health too.
- Drones: what a drone's shot does to a person is scaled (`BOT_DMG`, by the rules builder) so a person standing in a fight
  goes down as fast as before this section (+-15 %). Health of wave drones and bosses is scaled so a wave with the starter
  blasters lasts as long as before (+-15 %). In matches against drones with 100 health a drone falls faster than before.
- Trident: one pull = `burst` shots `burstGap` apart, each its own `fire` message; letting go does not stop a burst.
  The host's cadence bucket allows exactly that.
- Spray: while the trigger is held the shots walk a repeatable path (`spray`: up = how much climbs, side = how far it
  swings, turn = shots per swing), the same every time, so it can be learned. It is recoil the view shows, not hidden
  spread. `bloom` below zero (Monsoon) = steadier the longer it fires.
- As built. `sprayAt(w, n)` (client.js) is the whole path. On the range the view climbs along it; where the phone is the
  aim nothing pushes the view (nor the dot), and only the later shots of a held trigger land a fifth of it off the dot
  (`G.self.sprayX / sprayY`, degrees). A pause starts it again, and the first shot is always on the dot.
- Drones are priced by the second, not by the shot: `BOT_DMG[family]` is what one who hits all the time does in a second,
  `botDmg(w)` its share per pellet, `botHead(w)` a head hit. Blasters come from the whole table by skill and distance (`ARMS`).
- Last Stand drones have `WAVE_HP` health (snapshots carry `hpMax`), bosses their own `hp` in `BOSSES`. `stand` in a
  `WEAPONS` row = what a hit of that blaster counts for against them, so slow ones are of use there too. Blasts and turrets
  are scaled by `tough(v)` in the host.
- `tools/balance.cjs` prints every blaster's times to down and what changed against the round before (a few seconds;
  `--only table|down|wave|arms`). Run it after touching a number; it exits 1 when something leaves the 15 %. How whole
  matches alone go: `tools/solo.mjs` (6.3.1).
- `VERSION` 2.1: a page from before this section is told to reload, it cannot join.

### 14.3 Drawing and switching
`G.self.weapon` is a slot's blaster or `G.self.blade`. A switch: cancels a reload, drops the scope, sets
`drawDur = WEAPONS[w].draw`, `drawUntil = now + drawDur`; no shot before that. `Client.swap(to?)`: no argument = the last
one used (`lastGun`); 0 | 1 | 2 = that place (2 = blade). Returns false when nothing changes. Bus event
`swap { by, w, from, draw, mine }`; message `{ t: 'swap', w }` (w may be 'edge'). Drones keep their two blasters.
As built: every blaster keeps the gap since its own last shot across a switch; a plain switch within 0.2 s of another is
ignored (a wheel fluttering), one that names a place is not. Coming back (also with a second chance) fills both magazines
and keeps what was in hand. No blaster can go into a slot twice and the blade never goes into one.

### 14.4 Input (`G.input`, one frame each unless said otherwise)
`slot: 0 | 1 | 2 | null`, `swap` (last used), `zoom` (next scope step), `inspect`, `ads` (held), `fire` (held).
Phone: the pictures over Fire are tapped to switch; the one in hand lies unseen on the ammo number, and holding it for 0.45 s inspects it. The
two main buttons stay Scope (left) and Fire (right) with Reload beside Fire; nothing else big is added. Hold to scope as
before; while holding Scope with a blaster that has `zooms`, sliding the thumb up past 28 px picks step 2 and back down
step 1. With "Tap to scope": tap = step 1, tap = step 2 (only with `zooms`), tap = off. Desktop: 1 2 3 = places, Q = last
used, wheel = next place at the hip and next scope step while aiming, F = inspect, the gear is on 4 to 9. Pad: Y = swap.
With the blade in hand Fire = quick swing and Scope = heavy swing (there is no aiming).
Controls are `[data-act="slot:0|1|2"]` on both layouts (the old `swap` control is gone from the HUD; Q, the wheel and the pad
still give `swap`). Pad on the simple controls: d-pad up, right, down = the places, left = inspect, right stick press = `zoom`.
The trigger reads false for one frame between two taps that fall into the same frame gap, so no tap is lost; a palm (a
contact over 110 px, or a second one over 60 px) is not a thumb. Scope with the blade is one frame of `ads` a press.
On the simple screen the next weapon (`.is-next`, the one `swap` would take) stands large over Fire with its shots beside it, the third one small
on its inner side; the pro layout has the switcher as a column over Fire. The name and family of the weapon taken in hand show for about a second.
The ammo read-out: 13.18. Pro only: the magazine small beside the shots, three bars = burst, bars that run on = automatic.

### 14.5 The blade
`{ t: 'swing', heavy, hits: [{ id, zone, dist }] }` with at most one hit. Quick: `dmg`, `gap`. Heavy: `heavy.dmg`,
`heavy.gap`, lands `heavy.wind` s after the press. From behind (the swing's direction within 70 degrees of the way the target
faces) twice the damage. The host checks reach (`range` x 1.15), cadence, foe and sight. Safety: in the real world the
blade hits drones only, never a person; people must not be given a reason to run at each other. Bus event
`swing { by, heavy, hit: null | { kind, id, zone, p }, mine }`.
As built: the event is sent when the arm starts to move, with `wind` = seconds until it lands (0 for a quick one and for
everybody else's); who is hit is looked up again as it lands. The message says `yaw` too, and is sent as it lands. Reach
is to the body's surface. A switch or going down stops a heavy swing. The blade does not hurt turrets.

### 14.6 Scopes
`G.self.zoom` is the magnification of the picture now (1 at the hip, eased); `zoomLv` 0 | 1 | 2; `zoomAt(w, lv)` the
number of a step. The Engine, Sensors, HUD and Client read `G.self.zoom`, never `WEAPONS[].zoom`. `scope: true` blasters
show a full scope picture of our own drawing instead of the blaster; Longshot and Skylark (bolt action) drop the
picture for the time the bolt takes after a shot and raise it again if Scope is still held. The others are aimed over
or through their own sight on the model: 'iron' | 'dot' | 'ring'.
As built: `boltAction(w)` (client.js) says which drop it; the step (1 or 2) is kept while the bolt is worked and forgotten
when Scope is let go. A switch puts `ads`, `zoom` and `zoomLv` back at once.
`src/hud/scopes.js` holds the pictures: Longshot a fine cross with marks, Skylark a thin ring and dot, Cadence heavy posts,
Meridian a lit chevron over a ladder. Lines and tube are two canvases drawn when the blaster is taken in hand and when the
stage changes; later only the tube moves (a transform, at most 5 % of the glass). Two dots by the magnification tell the step.

### 14.7 Crosshair
`core/crosshair.js` (pure): `CROSS_DEFAULT` is the owner's white dot with a blackish shadow and stays the default.
`cfg.cross` holds the player's own; `marks(cross, open)` says what to draw; `crossCode` / `crossFrom` make and read the
share code. HUD draws it, Settings edits it with a live preview over a bright and a dark picture. All free. Scope hides it.
`src/hud/cross.js` draws it on whole device pixels on the exact middle, again only when it changes or opens. A scope hides it,
and so does aiming over a 'dot' or 'ring' sight (the lit mark on the model stands there); over iron sights it stays. Hit
marks: body white, head amber with a bar across each tick, armor in its colour with a ring that opens, a tag white in black (by the head: amber), twice as long and heavy, with a ring.

### 14.8 Pictures of the blasters
`Viewmodel.picture(id, skinId, cb, { w, h, mk })` calls back with a canvas of the real 3D model side-on (transparent
background, cached, one model built per few frames, never while a match is being played) or null without 3D.
`src/hud/gunicons.js`: `GUN_ICON[id] = { d, w, h }` flat side silhouettes for small places, traced from the models by
`tools/gunicons.cjs` (run it again when a model changes).
`Viewmodel.side(id, w, h)` is what such tools read: the shape side-on, muzzle to the left, black on a clear canvas, at once.
Pictures are made only while no match is played; a request made during one waits for the menus.
The HUD builds one symbol a picture (`#hi-<id>`) for the read-out, the switcher and the feed.

### 14.9 Try it
`Client.tryOut(id)` starts the training range alone with three Rookie drones that come back, with that blaster (Mk I) and
the blade, owned or not: no XP, cash, tasks or statistics. Leaving returns to the shop. `G.tryOut` is the id meanwhile.
As built: it is `Flow.practice` with the set key `free` (no tag limit; only `Host.open` takes it), the second slot is Spark
(Pulse Rifle when Spark is tried). Resolves true once the range is open. Bus `tryout { id, on }`: on when it starts, off
when it is over; by then `G.tryOut` is null. Leave with `Flow.leave()`.

### 14.10 Models and motion
`render/guns/*.js` hold the models (contract in `guns/index.js`), `render/gunkit.js` the kit, `render/viewmodel.js` moves
them. Optional parts of a definition: `hands.hold: null` (no support hand: the blade), `moving: [{ group, at, axis, open,
when }]` a hinged or turning part (kit group `group`, pivot `at`, `axis` unit vector, `open` degrees, `when`: 'reload' |
'draw' | 'fire' | 'spin'), `drawStyle: 'lift' | 'rack' | 'snap' | 'flick' | 'heave'`, `inspectStyle: 'roll' | 'tilt' | 'spin'`,
`muzzleStyle: 'open' | 'quiet' | 'wide' | 'long'`. A switch is: old one down (0.15 s, or less when `draw` is short), new one
drawn in its own style, ready exactly at `drawUntil` (`drawClock`, also after a pause). Budget: at most 9 000 triangles a blaster with hands on the lowest
tier's plain model, at most 7 draw calls in hand, under 60 ms to build on this machine.

`render/gunmotion.js` holds the moves as plain numbers (tested in Node): offsets from rest in seven channels, five draw
styles (snap, lift, rack, heave, flick; each settles to the right of the dot, not under it), three inspects, the swings. A move cut short hands its place and speed to the
next one and dies out, so nothing jumps. `render/gunskin.js` holds the finishes, the light cards and the textures.
A blaster is at most four meshes (solid, markings, glass, light); `kit.fuse()` writes the number of its kit group on each
vertex and the shader moves it with that group's row of the `part` uniform, filled from the group nodes before the solid
mesh is drawn. The support hand opens by a second position on its vertices. On the lowest quality `new Kit(seed, true)`
leaves out small chamfers and uses fewer sides; a change of quality is taken up at the next countdown. Models are built
for the loadout one at a time in the menus and the countdown (`warm`: geometry, shaders and textures are drawn once into an
8 x 8 target) and freed when no longer carried.
Reloads: `RL`, or `RL_COVER` with a top cover; the control is worked only when the blaster was empty, in the same time.
`Fx.casing(x, y, z, vx, vy, vz, tint)` throws a spent cell (quality 1 and up), `Fx.wisp(x, y, z, k)` a thread of vapour
(quality 2). `TRACER` in fx.js has a beam for every blaster; the quiet ones have no line, no flash and a third of the light.
To see a move: `node tools/vm-try.cjs <name> --film 8 switch-pulse-scatter inspect-pulse swing-heavy reload-pulse` writes
eight frames of each side by side to shots/look/.

**What the packed weapons are made of** (`render/realgun.js`, program key `real6`; the packs in `assets/guns` are unchanged).
The pictures of a pack say how much metal a point holds; the shader reads four kinds of stuff from it and lets each answer the
light in its own way: moulded polymer and rubber (none: dull, grainy), anodised aluminium (about a third: dark, an even satin
sheen), phosphated steel (more than half: duller and greyer) and steel or brass left bright (all: a mirror in its own colour).
On quality 1 and up one more small picture, drawn in code (`grainTexture` in gunskin.js: R grain to feel, G patches of a
centimetre, B rubbed patches and scratches, A dust), lies on every side of the weapon at 52 mm a tile, and the shader reads how
the surface bends: on edges the coating is thin and, in patches, gone to bright metal (polymer only pales), a scratch goes
through it, dust and old oil lie in corners, which also stay darker. The marks of the stock look are grey, rubbed and a little
sunk. A finish from the shop is paint on the same stuff: its colours are as before, wear and dust lie on top of it.
That picture is read from a second copy of it with the plainest filter (`fineOf`: the nearer size only, none for slanted
faces) and a plain look-up: read as the built models read it, it alone cost a quarter of the weapon's drawing. Of the pack's
own pictures only the paint keeps its full filter for slanted faces; what the surface is made of (orm) is read without it and
its bumps (nrm) with half (`pictures` in gunpack.js): at 200 % no difference shows, and it pays for the wear.
What the weapon mirrors is `R.roomLight.env` (the place itself, from the engine) as soon as that exists; until then, and on
phones where it never does, a plain room drawn in code, tinted with the light of the place. Either way it stays with the room
when the phone turns (`PLACE.rot`, the camera's turn, set by viewmodel.js every frame), so a window slides over black steel as
it would; the pictures of the menus are taken in the plain room, standing still. The map is read 5 times a point where three.js
reads it 12 times: the soft light of the place with one look at its most blurred copy (which of four neighbours: by lot), the
mirror picture from the one copy nearest in sharpness, the fine rubbed patches left out of that sharpness (one copy cannot be
a little sharper here and duller there without hard steps: they showed as blocks in a dark place); on quality 2 the mirror
picture is mixed from two copies as three.js does (9 looks) and the patches show in it.
Cost against the tree before (`bb515ea`), weapon at the hip over the room photo, old and new page in turn in one browser,
software drawing, 12 rounds of 5 frames, the tenth-fastest frame: quality 0 22 % less (21.0 to 16.3 ms), quality 1 22 % less
(24.7 to 19.2 ms), quality 2 12 % less (24.0 to 21.1 ms); three runs a tier differ by about 2 points on a quiet machine and by
10 and more on a loaded one.
Sight glass (`realGlass`): clear to look through and a shade darker, a breath of the coating's colour (blue-green head-on,
amber at a slant), a touch darker to its rim (both panes together take a fifth of the light; it has neither grain nor the camera's black of its own, both are in the picture behind it); it bulges like a lens, so from the side each point of it mirrors another part of the
place, a window brightly and a wall hardly. What it mirrors is held at 1.5 (the engine's picture of a room has windows many
times as bright as the walls: unheld, the glass was a green lamp at the hip and a veil over the sight picture), and it is clear
from 23 degrees off its axis inwards. Looked through, its coating has no colour left from the tube's wall outwards (`gGrey`): the
tube round the window stood there as a green ring. The middle keeps its breath of blue, which sets the lit mark off, and from
the side the glass is as green as it was. Of the colour of a lamp it mirrors the share the weapon takes (`uEnvHue`, 13.22).
Colour of the tube's wall in the aimed view of the lamp-lit room, 0 grey to 1: 0.33 before, 0.12 now (dot by dot, where the
grain of the camera alone makes about 0.2: 0.41 and 0.19; phone 0.42 and 0.22, low 0.21). On the weapon itself the gleam of the key lamp is held at 0.2 on dull faces (roughness
above 0.5; polished ones up to 3): the lamp stands for the window, which is in the mirror picture already, and its gleam on
a dull flat seen at a slant was a white sheet in the middle of the aimed view. Half polished flats still showed it (the anodised
receiver top under the sight, window ahead), so from quality 1 up the limit also falls with the slant, to 0.05 for whatever
is no bare metal (`rgLid`); what faces the eye, bare metal and the metal finishes of the shop keep their gleam. Dots brighter
than 220 of 255 on that flat: 6.7 % before, 1.0 % now (phone 6.5 and 1.0; quality 0, untouched, 1.3). None of three.js's lights are worked out for it. The aim dot is a small lamp: a full
heart, a little light round it, and a dark shade under both (0.42, 0.88 at the edge of the heart) so that it reads on a sunlit wall, on a white sky and in a dim room alike.
**A black coat stays black** (`SHEEN`, qualities 1 and 2): what it mirrors and the gleam on it together are held at 0.11 (linear), with a soft end, wherever the thing is
neither bare metal, nor rubbed bright, nor paint of the shop. Held flat to a window, as in every reload, the whole side of the rifle mirrored it and was silver. Film `reload`,
phone, the side of the receiver (mean and brightest twentieth, 0 to 255): 181 and 252 before, 107 and 153 now; later in the move 155 and 249, now 90 and 141.

Tried and taken back: reading the pictures coarser on the parts nearest to the eye (a phone lens is soft up close) cost a
sixth of the weapon's drawing and softened no outline; choosing the mirror copy by lot showed as a pattern in the night picture;
asking for the wear picture at an even width on slanted faces (`textureGrad`) cost a tenth of the weapon's drawing in software
and showed no difference at 200 %.

Sidearms (`guns/sidearms.js`). Each gun has the body, one moving part, the cell and two hands.
The support hand cups the trigger hand (`CUP_HAND`); Buzz holds its fore-grip. Spark,
Hush and Buzz use `charge: 'bolt'`, Brute `'slap'` and a `moving` group `ratchet` that turns one seventh a shot. A gun held
high in the reload needs its own charging hand (`workHand`), or the end of the forearm shows. The blade has `hands.hold:
null`, `charge: null`, no `cell` and no `glow` bucket (its magazine is 0), so its light does not follow ammo. `def.swing`
gives its own quick, back and heavy strokes in the form of `SWING` in gunmotion.js.

Rifles and SMGs (`guns/autos.js`, 8 100 to 8 900 triangles each with both hands and both upgrade plates): each has one shape of its own to be
known by in a small icon: Forge the slotted shroud and the spring behind the receiver, Trident three barrels and three
rails, Meridian the hooded scope and the quarter-disc cell, Wasp the banded baffle and the stock folded on its left,
Cyclone the wound drum on top. Shared pieces there: `hilt` (grip and guard, same hold as the kit's `gripSet`),
`codePlate` (the code stays readable on every finish because its face takes the finish), `hoop`, `rail`, `studs`.
`moving` in use: Forge `door` (left flank, opens on 'reload' over the lit chamber), Cyclone `fan` (blades in the muzzle
ring, 'spin' = turns while it fires). The light of the lit parts is the magazine: strips and slots empty with it.

Monsoon's cover is the group `cover` in `moving` (turned about `axis` by the right-hand rule, so `open: -64` lifts it).

### 14.11 Sound of the armoury
One report per weapon, `shot_<id>`: crack, body, action and tail of recordings that belong together (`tools/sfx/guns.py`);
Wasp and Hush are soft and carry half as far. `audio/takes.js` says what goes with each: the tail of its calibre in the open, the
case on what is there (`shedId`: stone, floor, cloth, grass), the last round (`lastRound`: the bolt or the slide stays open, and
is heard 45 ms after the blow; the rounds before it have the low click), what a shot meets (`wallId`), and the steps of reload, draw and
looking over at the moments of `RL`, `RL_COVER` (viewmodel.js) and `DRAW` (gunmotion.js): change those and change them here.
The ids: `blade_quick | blade_heavy | blade_hit | blade_miss`, `bolt`, `scope_in | scope_step | scope_out`, `inspect`,
`hit_shield` (it held), `hit_break` (I broke it), and a made draw per family (`HANDS`) for when the recordings are not
there: `swap` (rifles, SMGs), `draw_side`, `draw_sniper`, `draw_shotgun`, `draw_heavy`, `draw_blade`; `reload` and these are
built to the length of the action (`dur`). A weapon that is bought is taken in hand after the till (`econ {why: 'buy'}`).
Driven by `shot {w}`, `swap {w, draw}`, `swing {heavy, hit, wind}` (mine is told at the press, the hit is heard `wind` later),
`reload {w, dur}`, `damage {mine, absorbed}` followed by `hitconfirm`, `G.self.zoomLv`, and `inspect {by, w, mine}`, which
the client tells when I ask for it with both hands free and the weapon up: the model and the sound both follow that one event. My hands have one voice: a swap, a reload or a shot silences what they were doing.
Loudness: at most 20 voices; the more is sounding, the lower the next sound of the world comes in. The tail follows
`set.space` and the measured room (6.14). A made sound is calibrated so that its peak meets its design level (the lab's `suggest`);
a recording by `tools/sfx/make.py`, and `tools/sfx/look.py` measures and draws it (attack, crest, loudness as it is and through a phone's speaker, bands, decay).
Phones: `navigator.audioSession.type = 'playback'` (the ringer switch); a context stopped by a call is resumed once a second
and on the page's return; if it stays stuck, the third tap builds a new one and keeps the rendered sounds.

### 14.12 The shop and Settings
How the shop and Settings look: 15.6 and 15.7. `Shop.open(tab, opener, gun)` opens the page of `gun`. "Try it" shows only on `home`;
back on `home` after a try-out screens.js opens that page again. The numbers come from `ui/gunfacts.js` (pure: `facts`,
`compare`, `downsTable`, `traits`), never from text.
A boost bought with none in stock is switched on at once, and the results have a Shop button (`#btnEndShop`): so one bought
between two matches counts in the rematch. One switched off while in stock stays off.
Pictures (`ui/gunpic.js`): a place asks `Viewmodel.picture` only when it is on screen, at the size it is shown (at most
2 px a point), 40 are kept while the shop is open, all are freed when it closes (with `Viewmodel.dropPictures()`). A null picture leaves the flat drawing: `GUN_ICON`.
Crosshair page (`ui/cross.js`, `#btnCross` in Settings, Controls): the preview and the play screen are painted by the same
`paintCross` (hud/cross.js), at `View.h / 390`. `PRESETS` (the default first), `readCode(text)` finds a code inside a message.
`cfg.cross` is an object: always set a new one, never change the one in use.

### 14.13 The phone: start-up, frame rate, camera, interruptions, home screen
**Start-up.** The first page is up before the 3D is: `main.js` starts Arena3D, Actors, Viewmodel, Fx, Props and Lock one a
frame behind it (all at once under `?test=1`, or as soon as a match starts). `render/warm.js` then hands every material to the
driver a few at a time and draws each thing once into one pixel, about 6 ms a frame: a module only has to put its meshes in
`R.scene` or `R.viewScene` (hidden is fine) before the match to be made ready. A new material, a changed `needsUpdate` or a
lamp more or less in the scene during play is a shader built in the middle of a fight.
**No shader is built at a step of the ladder.** `R.steps` says what `R.quality` may become on this phone. For each of those steps a hidden stand-in wears
what that step will ask for (`userData.spare`, 1 a step down, 2 a step up): a figure whole and one that fades (`stepFigures`), each shader the
weapons in hand and the hand itself need (`stepLooks`, one for all weapons that share it), the ground of the yard. `warm.js` takes them when nothing the
match needs is waiting, the small ones first, steps down before steps up, each with and without the lamp of a shot, and writes `userData.ready`. They are never drawn
in play and stay, so three.js keeps the shader when the last figure of the step before goes. In a match a packed weapon follows a step only if its shader
is ready (`stepReady`), otherwise at the next menu or countdown; a figure whose shader is not ready yet is built as before (a match started within
seconds of opening the page). Nothing is made ready in play, so what is left over when a match begins waits for the next menu; the night picture judges its own frames
all the same (13.13; only in the 3-2-1, while things are being made ready, a late frame is not counted against it). three.js names a shader by its defines in their order, so they are only switched through `setDefines`. First frames after a step in a
room on the build machine: 50 to 67 ms, before 283 to 450 ms on the game before this and over a second on the first real weapons
(`test/e2e/app.cjs --only warm` counts the shaders).
**Frame rate.** The owner's rule, word for word: "Don't and never limit the frames, it should be on the device". It stands above every other one in this file. The game draws in every animation frame the browser hands out, on every phone and in every moment: the menus, the 3-2-1,
a match, hot, slow, dark, on a screen of 60, 90, 120, 144 or more. And it asks the camera for as many pictures as the phone gives (Camera, below). How many there are only the phone and its browser decide. Nothing leaves one out, halves the rate, waits for a turn, or draws a part of the picture every other time; no setting offers it.
`test/unit/freeframes.test.mjs` holds that (random beats, every step, every heat, real cover on and off, a held page, 30 to 144 Hz, a sweep through the source); `test/unit/ladder.test.mjs` holds the ladder to phones that fewer pixels do not help; `test/e2e/app.cjs --only every,beats` counts the pictures of the built game against the browser's frames, in the menu, the whole 3-2-1 and a match, and on a clock of its own at 60, 90, 120 and 144 Hz.
What still happens more rarely is no picture: the host's 15 snapshots a second (friends and bots are moved between them in every frame, `client/playback.js`), the looks of the finder and of the depth network (their boxes and edges are carried along in every frame), the sorting of the pointers, the texts of the HUD, the night picture's canvas
(once a camera picture: in between there is nothing new), and the scene behind a menu that covers the whole glass (`G.still`).
What gives way is the work a picture is. `render/governor.js` (pure) has a ladder: sharpness, then effects, then real cover (Who gives way); its last step is the smallest picture without effects, and from there the frames come as they come. It aims for 60 a second (`AIM`). On a faster screen they run free; there the first two steps (`FREE`), pixels
that hardly show, are taken if a trial has shown that they bring more, and never effects, more sharpness or real cover for anything beyond 60. Quick down, slow up; a step that brought nothing is taken back, a step up that failed is not tried again for a while (No cure, below). Frame work that creeps up over a minute is
heat (`Engine.stats().heat`). An iPhone's clock ticks in whole milliseconds, so the work of a second is the mean without its longest tenth: a middle
value hops from 3 to 4 for nothing (a steady 3.5 ms was called hot after 133 s). `?q=0|1|2` pins it to low, middle or high effects. `Engine.stats()`: `comes` the pictures a second there are, `screen` the screen's own rate as far as it has shown it, `held`, `trial`, `tier`, `heat`.
**A browser that holds the page at 30** (Safari in Low Power Mode, and for a very hot phone where that is switched on) is no slow phone: fewer pixels change nothing there. Its beats have a mean of about 33 ms, even (33, 33, 33) or not (17, 50, 17, 50). A phone that is
too slow can look the same. Before, a frame was left out to tell the two apart; now it is a **trial** (`suspect`, `ask`, `count`, `known`): from the 18th such beat on (0.6 s) the picture is much smaller for about half a second (16 to 26 beats; `ratioOf`), and every one is drawn.
- *No cure*: the pixels have nothing to do with it. All of them are back with the next picture, `held` is known, sharpness and effects stay. Asked again after 45 s, 2 min, 5 and every 10, and then only while nobody shoots or is hit (`quiet`, 3 s), and never in the first two seconds of a phase.
  60 again as soon as 48 beats in a row are 25 ms long or less on average.
- *Faster*: it is the chip. The ladder goes down a step at a time, a third of a second each (`walk`), to the first one that keeps what the trial showed; if none does, the sharpest of those that helped most stays. At night the night picture is drawn in its simplest way during the trial too, and if that alone was the cure it takes a step
  of its own (`other`) and the ladder none.
- A chip that needs more than a sixtieth for the smallest picture as well has 30 a second and is not `held`; nor is a page that had 60 in the menu and 30 within 8 s of a match (`START`): a browser that saves would have done so before.
- *Held, and beats are lost all the same*: a chip a little too slow even for 30 gives 26 uneven pictures, never a really bad second and never a good one. So held pages are judged by what is lost over 8 to 20 s (`loses`, over 3 %), and the same trial tells whether fewer pixels bring them back. Two steps that did not bring back a quarter are taken back.
- With Quality on High nothing is changed for good, but the question is asked all the same where nobody plays, for the phone check. Pinned (`?q=`, tests) nothing is asked.
- The same trial comes before the first step for a phone that is simply late, so that no sharpness goes for a script or a browser that is at fault. Only the first question of a match may be asked in a fight; every other one waits until nobody has shot or been hit for 3 s. Where none comes for 20 s of late beats, one step may be taken unasked, or two.
**No cure.** Half a second can be chance, or the end of a fight. So steps have to prove themselves (`prove`, `pays`): over 8 s of play (4 for one that was not asked about) with not much more than half of the late beats that were there before, or 5 % more pictures, fights held against fights and calm against calm. What brought neither is taken back. A step that brought something and not enough gets the next one, once (`further`).
  After a no the picture is left alone for a minute, then two, four, eight (`vainly`), unless the beats become quite other ones: longer or shorter, or far more of them late, which is a phone that warms up; and if the phone has only got slower meanwhile, the step that was taken back is taken again (`undone`). Where the script alone fills the frame, fewer pixels bring nothing, but whoever
  throws a shadow is drawn a second time for it: once a match the effects go a step down, and stay only if that shows (`lighter`).
- Measured on made-up phones, the version before -> now. No real phone has been tried. (a) 476 of them (chips of 6 to 55 ms a picture, scripts of 3 to 25 ms, 60, 90 and 120 Hz, real cover on and off, held evenly, in turns and raggedly, warming up by 60 and 120 %), six runs with other chance, 90 to 360 s each: 50.1 -> 57.0 pictures a second, late beats 34 -> 22 %, the mean step 1.8 -> 2.6.
  (b) 3800 drawn by chance (scripts of 2 to 25 ms, now and then a long one, 60 to 144 Hz, one or two pictures waiting, fights, 958 that warm up, held from the start, for ten seconds, late): 41.8 -> 46.0 pictures a second; gaps over 55 ms 17.3 -> 8.2 a minute; sharpness (1 = the best step) 0.75 -> 0.71; 60 Hz 47.7 -> 50.5, 90 Hz 49.0 -> 57.5, 120 Hz 53.9 -> 62.1, 144 Hz 50.7 -> 61.7; scripts over 13 ms 30.1 -> 34.2 at the same sharpness.
  Between the best rate any single step gives and the one there is lie 3.0 pictures a second (7.9 before). Four turns or more between sharper and softer in a match: 205 -> 173 phones, but among those that warm up 71 -> 122. A trial takes 0.6 s, the longest 0.8; no match had more than one in a fight.
- *Who gets fewer than before* (308 of the 3800 by more than 0.7, 1918 get more): 151 on 90 to 144 Hz (67 -> 61 on 144 Hz, 78 -> 72 on 90 and 120), by the rule above: for more than 60 only two steps are paid, and real cover, which used to be switched off for it, stays; 119 with fewer than 40 a second (27.4 -> 25.7, sharper by 0.07), most of them where a step seemed to bring nothing; 24 that warm up, 14 others.
  In (a) 57 of 2856 runs by more than 0.9, most of them phones that warm up and stop a step early at 55 to 58, and held pages with real cover on a chip of 42 to 50 ms (27 -> 26).
- *What the phone check says*: of 831 pages held from the start 790 were called held (810 before). 54 of 1912 that nobody held are called it too: all chips too slow for 30 in a browser that keeps one picture waiting. Only the line in the phone check is wrong then; they keep the step that gives the most.
**Less work a picture**, where nobody sees it: while in the real world nobody near the player throws a shadow, the shadow map is emptied once and rests (`makeShadowRest` in floor.js). The floor is never searched for shadows any more: what falls on it is worked out from each figure's joints (14.16), on every tier. The picture is the same to one of 255, which two drawings of the same frame differ by as well;
with software GL at 844 x 390 it takes 48 instead of 62 ms. Radar, compass and far figures are drawn in every frame now, not 30 times a second and every other time; with the processor slowed four times the HUD with its radar takes 0.08 to 0.28 ms a frame and four soldiers at 45 m 0.03 to 0.2, before as after: less than two measurements of the same thing differ by (a shared machine).
**Beats of uneven length** (`U.cutFrame`, `test/unit/beats.test.mjs`). The rules (my movement, reload, recoil) are stepped in equal slices of at most 50 ms; everything that is only drawn (weapon, figures, sparks, grenades) goes through the whole time
between two pictures at once, up to `LONGEST` = 0.1 s. Before, a beat of 67 ms moved the weapon by 50 ms only.
- *The view* turns exactly as far as the phone in every picture: `Sensors.update` comes first in a frame, once, with the time of the picture and not of its first slice (at 90 degrees a second a beat of 67 ms turned the view by 3.0 degrees instead of 6.0, and the next one by 6.0 instead of 3.0).
  On the training range the phone's turn used to come one picture late; it comes with its own now.
- *A shot* goes where the dot was in the picture the player saw, with a phone as the aim (`Client.shown`): the turn since then (1.5 degrees at 60 pictures a second and 90 degrees a second, 6 in a beat of 67 ms) does not count, and neither does it for a shot that a later look of the finder decides. The enemies stand
  where that picture had them. With a mouse it is as before. A grenade flies where the arc in the new picture says.
**Who gives way** is decided in one place, `render/order.js`: finding friends matters most, then the picture, then real cover. The governor, the night picture (13.13) and the network's pace (16.5) each know how to need less; none of them watches the others.
- *Hot*, one thing for each step of the heat, and with the first one the last touch over the camera picture rests (`finish.js`: a copy of the whole picture and four passes in every frame, for the softness and the grain of the camera's own picture (13.20) and the glow of lamps; it comes back when the phone is cool): real cover looks a quarter as often; it rests for this match ("The phone is warm. Real cover rests for now."; in Settings its switch stays on and says that it is back with the next match); the picture loses a tenth of
  its pixels and the night picture goes to `half`; another tenth, and the finder looks half as often (`Vision.calm` 1); the finder a quarter, and then the camera's picture is 1280x720, never rarer. Without real cover: the picture, both, the finder a quarter (the version before did the first two at once). The night picture never goes to its plain filter for heat.
- *Slow*: who makes the frames late gives way. A frame in which the network worked (and the one after it) is judged by the network's own pace alone, every other one by the governor and the night picture. Before those take what one sees at once
  (the last effects, the night picture's canvas) real cover goes, whoever is at fault (`spare`). After a step of the governor real cover measures anew, after a step of the night picture both do (only while real cover is at work).
  Everybody is measured by 60 a second, on a faster screen too (30 on a page that gets no more): what a screen of 120 shows beyond that is never paid for with real cover.
  Neither finds a fault and still over 4 % is missing over 8 s, frames beside the network among them (`over`): it is both together. First the network looks half as often (`less(1)`), which nobody sees. Then the picture gives way, a step and if need be a second one (`press`); if that does not bring back a quarter of what was missing the steps are taken back and real cover looks still less (`less`).
  When it does, or rests for the match, the picture gets back what it gave way for it (`back`), unless the phone is hot or something else went since.
  While the governor tries something out the network begins no look (`hush`), and the night picture judges nothing.
  The night picture's canvas does not come back in a match: it also waits while the governor's first two steps, fewer pixels that hardly show, are being tried (`canvas`).
- "At work" means begun: with the switch on but the camera off nothing waits for real cover to give way.
- Cooler again: back in the other order, but real cover only with the next match, or when the player switches it on again himself after a slow stretch. All on made-up phones in `test/unit/order.test.mjs`; on no real phone.
**Camera.** `client/camera.js` (pure): the main lens on the back, 1920x1080, or 1280x720 on a weak or hot phone, and 60 pictures a second asked for always: by day, in a dim room, on a warm phone, against bots alone as with friends. `lightLevel` (bright, dim, dark, with room between them) decides from the picture's brightness, with the camera's rate and the exposure compensation taken out of it, and
only **in the dark** no number is asked for at all: a request for 60 would make every picture there half as bright, so the phone's own camera decides between bright and many. Before, an iPhone was asked for 30 against bots alone and for 24 in the dark, and everybody for 30 in dim light and on a warm phone.
Safari holds a running camera at the rate it has when the next request names none (read in WebKit's `RealtimeMediaSource`), so on an iPhone the camera is opened anew for that (`afresh`): in a match not in the 3 s after a shot, and only while the night picture's canvas lies over the video, which keeps the last picture until the new one is here (the video itself may go black) (`mayFree`); not again for a minute, then four, sixteen. If the phone refuses the new one, the camera is
opened as at the start, with 60, and stays so for this match (`stay`). A street has lamps: it is the night until 30 s of real light or 60 s of a dim room have gone by without the dark, twice as long each time it was the night after all (`C.night`). Without a number an iPhone gives 30, each picture a tenth darker than at 24, and one of 60 in a dim room a quarter darker than at 30: the night picture lifts by that much more
(`pose.thin`, on every phone), so the room and the street are shown as bright as they were. A camera of 60 has half the light in each picture: in a dim room the finder lays eight over each other instead of four, and what the night picture keeps of the ones before reaches as far back in time (`holdFor`). An Android phone
stretches its exposure by itself and gets one step of `exposureCompensation` more where it offers that. `client/zoom.js`: from 1.5x the lens itself does as much of `G.self.zoom` as it can. `G.pose.lens` is what it has
done in the picture on the glass; `R.camZoom` stays the whole zoom, `#cam` is scaled by `camZoom / lens` and the 3D view by
`camZoom`, so drones stay glued. The stream is not reopened for a scope (that shows a black picture).
**Detector.** In a worker, made from text in the page; the picture stays on the phone. On the page where that is impossible.
**Coming back.** Camera ended, frozen or muted: opened again. Sensors silent: listened to again; `pose.turn` goes on without a
jump. A match alone pauses while the page is hidden. 3D context lost: everything is made ready again. Reflection maps are only made through `reflect` (reflect.js): two in one frame made with three.js alone leave the second one blank. Weapon pictures for the menus wait until the packs are unpacked again.
**Home screen.** `build.cjs` writes `manifest.webmanifest`, the icons (`app/icons.cjs`) and `sw.js` (`app/sw.js`) next to
`index.html`; all of `dist/` is uploaded together. The worker asks the network first and falls back to its copy after 3 s;
it is off with `?test`, in a frame and on `file://`. What the manifest says stands in `app/manifest.json`.
**The whole glass on an iPhone** (`client/app.js`, `client/move.js`, `ui/move.js`). No page in an iPhone's browser can hide the
bars (element full screen exists on the iPad only); opened from the Home Screen the game has all of it. So in a browser tab
of an iPhone or iPad one line stands on the first page once there is progress (never in a match, over a sheet, or in a tab
opened by an invitation): what to tap in this browser (`stepsFor`), and "Hide this", which is for good (Store `full`).
Everywhere else it is the browser's own offer, once, after the first match.
- **Why the progress has to travel.** The app on the Home Screen has a storage of its own and would start from nothing.
  An iPhone opens it at the `start_url` of the manifest, with what stands behind the `#`. WebKit reads the first manifest a
  page names, once in the life of that page: `index.html` therefore names the file of the site everywhere except in such a
  tab, where `Move.offer()` writes one as a `data:` link, with full addresses and `#my=<profile>`. What stands behind a `#`
  is never sent to a server. The page's own address never carries it: shared links and invitations (`#ABCD`) are clean.
  In a tab opened by an invitation or a gift link (`?code=`) the manifest is written even for somebody new, with the
  plain address: without one the icon would open that old invitation, or that gift, for ever.
- **Played on since the page was opened** (`Move.stale()`): the browser has the old state. The line then offers "Show me
  how", which opens the page again with a new manifest and says there what to tap.
- **Arriving** (`arrive()`, first thing in `boot`): out of the address at once; taken only when the game runs from the Home
  Screen and there is no saved profile. `unpack` checks a sum, then the known fields go through `cleanProfile`, the same
  check as a saved profile: a name of one line and 14 characters, XP up to `XP_CAP`, numbers and choices only as Settings
  can make them, a whole crosshair. An honest profile comes through unchanged (`test/unit/move.test.mjs`: a full one of
  every level). Every later start brings the same address and changes nothing.
- **What comes along**: name, XP, cash, weapons, upgrades, finishes, boosts, tasks, settings, what was bought with real
  money (`perks`) and which codes were redeemed (`codes`: none can be redeemed twice). Not: the id (`pid`: two copies must
  not fight for one seat at a host), the log, a licence key whose check is not finished (it is finished where it was
  entered); and Real cover is off until it is asked for again (17.4). The camera's angle comes along as a good start and counts as measured, not as set by hand, so the first floor look here may put it right. There is no server: from then on the two copies are
  separate, and what is bought later stays where it was bought. Whoever gives a code away gives a copy away; that cannot be
  prevented here.
- **By hand**, when the icon came up empty, or for a new phone: Settings, Move my progress (iPhone and iPad): one code to
  copy, one field to paste it into. Beside the code stands that it is for the player alone: it holds everything, licence
  keys that were redeemed too. A code of more than 16,000 characters (some hundred redeemed codes) is too long for an
  address: the icon then carries nothing, and the page says so and shows only the way with the code (`Move.goes()`). `mayTake`: only into a place where nobody has won, played or bought anything, or over an
  older copy that came along itself and was not played with. An empty app on the Home Screen offers it in one line. The
  browser's own profile is never touched by any of this.
- Tests: `test/unit/move.test.mjs`, `node test/e2e/app.cjs --only hint,move,line` (an empty context with `navigator.standalone`
  stands in for the icon), `screens.cjs --only layout` at 806 x 353 and at 932 x 430 with the island on either side. That a
  real iPhone takes the address into the icon can only be seen on a real iPhone.
**Measuring.** `node tools/phones.cjs [--dir tree] [--only 4x|6x]`.

### 14.14 The throw by hand (`src/core/throwing.js`, `src/render/nadehand.js`)

**Rules clock: `src/core/throwing.js`** (pure, no DOM). `G.self.prime = { on, g, at, t, go, out, last }`; `t` counts from the press,
`go` is the `t` at which the arm starts (-1 while the button is down). Seconds: weapon down 0.20, pin clear 0.52, ready 0.65; from `go`:
wind 0.13, lever 0.21, away 0.25; over 0.35 after away. A short tap runs through everything: the grenade leaves the hand 0.90 s after
the press, the weapon starts up at 1.25 s and is ready after its own draw. `BY_HAND = { nade, flash }`; all other gear is used at once.

**Input.** `G.input.gadget` is the one-frame press as before. New: `G.input.gadgetHold` = the gear id for as long as the finger, key or
pad button that pressed it is down, else null. Every button that is down counts: with a grenade in the hand it stays its id while any
of its buttons is held, whatever other gear is pressed meanwhile. Only a lifted finger, key or pad button, or a finger that slides 28 px
off, lets go. What nobody let go of puts the grenade away, by bus `away` (new, no payload): a touch the phone takes (pointercancel, touchcancel,
capture lost), the pad unplugged, page hidden, pause, focus lost.

**Client.** The press starts `prime` if there is energy for it (else `need` / note, as before). `Client.useGadget(g)` runs when it leaves the
hand; protocol, host, bots and friends are unchanged. **My own grenade is in the air at once**: in the same frame the client emits its `gadget`
event itself (`fly`), from the hand (`Viewmodel.thrownFrom`, or the thrower's eye) to the spot it has just sent, and swallows the host's
`gadget` for it when that comes, however late. So everybody who listens to `gadget` with `mine` (props, HUD, sound) is on the clock of the release;
only the blast (`boom`) waits for the line. The host clamps the spot by the same rules as the client, so the target is not moved afterwards.
A throw the host refuses lies there and goes out without a blast.
**Energy** of any gear used stays spent until the host has answered it (its `gadget` event), at most `ANSWER_S` 3 s; a snapshot cannot give it
back before. If the energy is gone when the arm is to set off, or at the release, the grenade is put away: `cancel`, never `throw`. While `prime.on`: Fire, Scope, blade, reload and auto-reload do nothing; walking and
aiming go on; a running reload stops at the press. A weapon switch puts the grenade away (nothing spent), also after a short tap, until the arm is moving
(`stageOf` = 'arm'); from then on it waits for the throw. Tagged out, match end, pause, page hidden: put away, nothing spent. Calling `Client.useGadget('nade')` directly is
still immediate (tests and tools do) and plays the old short flick.

**Bus `prime` { op, g, mine: true }**: `start`, `pin` (0.52 s), `lever`, `throw`, `over`, or `cancel`. For the sound: pin = the ring and pin
come out, lever = it springs off, throw = the arm lets go. `gadget` follows at once from the client itself.
audio.js hears `prime`; `throw` is always said before the client's own `gadget`, so the throw is not heard twice.

**Hands: `src/render/nadehand.js`.** `throwHands(t, go, calm, P)` gives the pose at any moment (tested in Node); key rows are view space, metres
and degrees, through `keyPose` of gunmotion.js. `stepHands` moves a model of its own in `vm-nade` beside `vm-rig`; viewmodel.js lowers and
hides the weapon (`A.stow`), feeds breath, walk and lag (`handFeel`) and plays only the coming-up half of the draw afterwards. Never both.
`Viewmodel.thrownFrom(out, turn)`: the world point where the hand lets go, on the same pixel and as large there, and how the grenade is tilted
(`turn`, a quaternion; it goes into the `gadget` event, and props.js lets it tumble on from there): the depth is worked out from the two
cameras and `THERE`, the size against life at which props.js draws a grenade as it leaves a hand (1). Change that first size in props.js and change
`THERE` with it. The hand's own grenade is gone from the release on. It sets the camera of this frame first, so a turning phone moves nothing. `_dbg.probe().hands` tells all.
Reduced motion: same steps and times, half the turning.
Pin, wind-up and throw pass the dot on its right (before, the hand crossed it to 99 px on the left; nearest dot of glove, sleeve or weapon now 49 px); the arm that pulls the ring hangs down out of the picture's middle (13.19). The arm swings through, down and forward, so the hand is at its fastest when it lets go: the grenade goes on at 1.12 times its speed on the picture.

**Models.** `assets/guns/gun-nade.js`, `gun-flash.js`: packs of the forge (groups body, lever, ring; both hands fitted: right hand round the
body, left forefinger through the ring). `IN_HAND` in gunpack.js lists them; they are asked for with the loadout: nade always (unless
switched off), flash with the professional controls. Where a pack cannot be had, plain shapes stand in.
Rebuild: w-nade/forge/nade.py and flash.py (outside the game folder) with the forge of the weapons, hands from nade.def.json / flash.def.json.

**Trying it out**: demo/viewmodel-engine.demo.js steps `throw-nade-<f>`, `prime-`, `over-`, `hold-nade_scatter-2`, e.g.
`node tools/vm-try.cjs x --film 12 --clip 0,0,1,1 --query "q=2&bg=room&world=ar" throw-nade`. Browser checks: `test/e2e/viewmodel.cjs --only throw`; it steps the page's
clock itself (`ownClock`) and compares place, size and tilt in the frames around the release, with the answer at once and 0.6 s late.

### 14.15 The other hand animations (`src/render/handmove.js`)


**`src/render/handmove.js`** (pure, tested in Node: `test/unit/handmove.test.mjs`) holds what the hands' work does to the weapon. Rows as in
gunmotion.js: `[t, right, up, back, pitch, yaw, roll]`, zero at both ends. viewmodel.js adds them to where the weapon is held.
- `reloadBody(R, charge, lean, seats, light)`: the weapon through a reload, over its reload stance: dragged down with the old magazine, springs up when
  it is out, drifts, tilts its well to the eyes, bumped up when the new one is home, rolled level and hauled back for a bolt, knocked for a slap. Built once
  per weapon (`def.bodies.full / part`), only per reload for a tube. `light`: pistols are held up instead of being dragged down.
- `shellSeats / shellCell / shellTrack`: a weapon with `reload.shells` (Scatter) is loaded shell by shell, nothing is taken out of it. The moments come from
  `RL` and `shellsIn` of **audio/takes.js**: picture and sound share one source. Change the sound's moments and the hand follows; a test holds both together.
- `boltTrack / boltBody`: bolt actions (`def.bolt.auto === 2` with a fitted `hands.pull`: Longshot, Skylark). The support hand leaves the handguard, rides the
  handle (key `onBolt`), is home 0.24 s after it is shut; always inside `gap`. `PUMP_BODY`: the same for the pump, on `A.pumpT`.
- `CARRY`, `carryWant(speed, fast, idle)`: above about 2.1 m/s for 0.35 s, with nothing done for 0.9 s, the weapon is carried lower, muzzle aside (`A.carry`).
  It comes up at a rate of 16/s for a shot, a reload, the scope or a switch. AR tops out at 3.5 m/s, so it is reached there too.
- `firstDraw(draw)`: seconds of the draw during the countdown (1.9 times, 0.9 to 1.7 s). Drawing in play keeps `WEAPONS[w].draw`. const.js is untouched.
- `bendArm`: the wrist. See below.

**Arms.** Two more parts per modelled weapon, `armR` and `armL` (20 parts is still the limit). In the hand mesh `part.z` is how far a point goes with the
forearm (0..255, the weight of bone 16) and `part.w` the row of its arm; the shader (`HAND_MOVE` in realgun.js, program key `real4`) mixes the two.
`poseArms` turns each forearm towards an elbow that stays with the body (0.42 m behind the wrist of the hip pose, going along by a third), at most 62 degrees.
At the hip the turn is nought but for what `armLife` adds (below). No draw call or attribute more. The hands of nadehand.js have no elbow and stay stiff.
The sleeve is as long as an arm now (see below), so nothing draws it out any more.

**The hands** (`assets/guns/gun-hands.js`, `src/render/handpose.js`). One right hand with its forearm, drawn twice (the left is its mirror): 1,799 points,
3,106 triangles (542 more than the hand before; the first-person layer stays under its 14,000), 17 bones, one set of 1024 pictures; the draw calls are as before. A work glove: woven mesh on the back, dark stretch panels between the
fingers, suede palm with two patches of grain leather, moulded guards over the knuckles and the first finger bones, ribs over the joints, a webbing strap
with a rubber tab, a ribbed cuff. A field-jacket sleeve 0.63 m long (`sleeve` in the pack) on an arm of true size (wrist 59 x 43 mm, forearm 91 x 81 mm):
its folds come from a cloth run (the cloth bunches behind the cuff and at the elbow) and from pressed creases painted over it (height and shade),
with hem band, tab, felled seam and elbow patch. No skin, no insignia.
- **Seams.** By daylight the plain tan leather read as a bare hand. Now it is a sewn work glove: a groove 2 mm wide and dark for 1.4 mm along every
  seam, thread about a third lighter than the leather beside it, dark piping along the back panel between the fingers, the thumb set in with a seam
  all round and two rows of thread, three darts on the back of the hand, the edge over the strap and the hem of the sleeve sewn twice. The leather
  is a greyer and darker one: colour strength (max - min) / max on photo `boss` 0.13 (was 0.26), the strap 0.06 (0.21); in the dim room and on the
  night street the leather is 5 % darker than it was, on all three qualities. Across the base of the thumb on `cropgun`, plain before (3 steps of
  lightness), a seam is a step of 22 to 25 within two dots. On the low quality the thread is faint; there the strap, the dark side of the thumb
  and the patch say glove. Only the three pictures changed: mesh, sizes and fits are the same to the byte. 281 KB (was 272).
- `handFit(def, hand pack, weapon pack, id)`, called in `weaponSteps` and in nadehand.js right after `realDef`: `fit[id]` of the hand pack holds, for
  each of the 18 weapons and both grenades, the fingers as they were closed on that weapon's own mesh (`grip`, `hold`, `cell`, `pull`) and `shade`, the
  light every glove point keeps in each of them. They go over the weapon's own `def.poses` and `shade` (those were made for the hand mesh before this
  one). `def.long` becomes almost nought: the sleeve needs no drawing out (before: 2.4 times behind the cuff, 4.5 times for the blade).
  `armEnds` puts `def.arms.*.end` where the sleeve really ends, for the checks that no arm ends in mid-air.
- Trigger finger. `fit[id].grip` has it straight beside the guard, `fit[id].free` on the trigger; `def.free` is that with a little more pull.
  `triggerFinger(seconds since the last shot)` (handmove.js): 1 for 0.09 s, 0.88 (lying on the trigger: more may follow) until 0.6 s, back beside the
  guard by 0.98 s. viewmodel.js follows it at 55 a second into `uPull`, so the finger never jumps. Blade and grenades have no trigger.
- Living arms. `armLife` (handmove.js) moves only the elbows, and by that the forearms: breath (6 mm, a little after the chest), a step (10 mm), a turn
  (5 mm for each degree the weapon trails) and a kick (back by 1.4 times the weapon's own way, down and apart; it follows the weapon's kick at 10 a
  second, so the arms come back after the weapon). A third of it at full aim, 0.4 of it in calm play. The weapon and the white dot do not move by it.
- Paint: `tools/hands` (SOURCES.txt there says the steps; colours, seams and thread are in `surfaces` of hands.py; about a minute, no Blender) and
  `tools/packhands.py`; from the raw bake they make the shipped pack byte for byte. Made outside the game folder with the forge of the weapons: the
  model and raw bake (hands.py), tools/refit.py (close the fingers, open any that still
  goes into the weapon, shade), tools/through.py (how deep any glove point is inside a weapon). Material, all CC0: MakeHuman base
  mesh (MPFB2 asset pack); ambientCG Fabric061, Fabric070, Fabric074, Fabric075, Fabric077, Leather037, Leather039.

**Nothing in hand yet** (match start, respawn, after a throw): `playDraw(..., skip = true)` starts below the picture. Before, the weapon was seen at rest for
some frames, sank, and came up.

**Held fire.** `PRESS`, `pressRun`, `pressWant` and `A.press`: from the second shot without a pause (weapons with a `gap` under 0.25 s) the weapon is pressed back
and leaned over, full after five; let go it swings past rest once and is still in 0.75 s. Nothing of it in the scope. Aim and spread know nothing of it.

**Other.** Modelled pistols and small guns are turned over in the hand (`roll`) instead of
spinning through it; `spin` is left to the blade and coded shapes. The heavy swing's trail is half as strong on modelled blades.
`_dbg.probe().handL.end` and `.arm` follow the wrist now; `.shown` says whether that hand is there.

**Trying it out**: `tools/vm-try.cjs <name> --film-at 0.05,0.1,0.2 <step>` films any step at given times, and waits for the modelled weapons first. Steps with
seconds: `single-`, `burst-`, `last-`, `first-`, `scope-`, `walk-<w>`, `swingt-<quick|back|heavy>`. Checks: `test/e2e/viewmodel.cjs --only reload,arms`.

### 14.16 The yard (a photographed lot), its light, and the effects of shots and blasts — overrides 13.20 where they disagree

#### The yard is open: src/core/arena.js
- No solids in the yard, by the owner's rule: `YARD = []` must stay empty. Only the four outer walls (4 m) stop feet, shots and grenades. In the real world ('ar') there are not even those.
- `makeArena(boxes)` returns {ARENA, blocked, collide, ray, los, canSee, clearWalk, findPath, randomOpen, pickSpawn, arrival, findCover}. The module exports those of the empty yard; tests that need something in the way make their own.
- test/unit/arena.test.mjs holds the rule for the numbers, test/unit/yard.test.mjs for the picture: it reads what `yardShapes()` of src/render/arena3d.js draws and fails when a triangle stands between 3 cm and 2.1 m high further than 0.39 m from an outer wall (players keep 0.38 m). New scenery goes flat on the ground, on the yard's edge, overhead or behind the walls.

#### The place: src/render/arena3d.js
- The yard is a real place, photographed: the empty asphalt lot of a driving school on a day of sun and cloud. One all-round photograph, CC0: polyhaven.com/a/driving_school ("Driving School" by Sergej Majboroda). Nothing else is in the pack. No people, no readable signs.
- It is laid out as the place it shows. The camera of the photograph stood 1.5 m over the ground at x 0, z -6 of the yard (`PLACE`); north is -z.
  - Ground: flat, to where things stand up (42 to 85 m off, `PLACE.far`). On the lot it is the lot's own asphalt seen from above: `macro` (its slow tone, 128 m across, tyres near the yard painted out) times `tile` (12.8 m of the asphalt round the tripod as grain that repeats) times `micro` (1.6 m of the finest grain, quality 1 and up; it holds nothing coarser than 2 cm, so a few metres off it is flat by itself and its 1.6 m never show). Far out (55 m and more from the middle of the yard) it is the photograph's own ground, looked up from where the photograph was taken. So it is beyond the kerb in the north (20.3 m from the tripod, 4.3 m outside the net) and, on quality 1 and up, from 8 to 11 m outside the net on the other sides (there the hedges throw their shadows), but only where the eye is not much nearer to it than the lens was (from 0.5 to 0.8 of the lens's distance on): the photograph was taken low and 20 m off, so seen from close by its verge is all streaks. There the ground is its tone from `macro` and a grain, a rough one north of the kerb.
  - The asphalt is grain everywhere. A photograph taken from 1.5 m up holds the ground 6 m off in dots four times as long as they are wide; laid flat they are streaks that all point at the tripod. So `tile` keeps of the photograph what it holds in every direction alike (cracks, joints, stains, worn places), and the fine grain is laid on it in pieces from the sharp 3 m round the tripod, out of the same kind of lane. The pieces are only moved, never turned or mirrored: every stone of the lot is lit from the south, a turned one would be lit from elsewhere. The lanes' joints run straight through from tile to tile, and no crack comes again within 6 m.
    Streakiness (0 = grain, 1 = lines; tools/range/streak.py) of the most streaky 0.8 m of `tile`: 0.26 (it was 0.81), of `micro` 0.27 (0.48). In the photo `trainlook`, bottom left, 0.23 on the high and 0.18 on the phone tier (0.57 and 0.64); no box of near ground above 0.35 except one that holds the shadow of a pole. The low tier is drawn small and stretched to the screen, so it stays rougher: 0.25 bottom left (0.65), single boxes up to 0.60 (0.69).
  - Far things (trees, houses): drawn on a wall where they stand, so they stay there when you walk. The ring of the picture is cut out along tree tops and roofs (alpha). Where the ring is clear it carries no light of its own: a thing counts as no brighter than 1.25 times what the photograph shows there, or pale bits of cloud would walk with the trees.
  - Sky: behind and above them, looked up by the direction you look in. It is at no distance: it never moves, stretches or swims. The picture has the sky filled in behind the trees and no twig is left in it: thin dark things are closed up, in the filled-in part and in the open sky within 2.5 degrees of a tree. Cloud shapes are borrowed from the open sky further round, only the bright ones (0.9 to 1.6 of the tone), fading in over half a degree from the outline of a tree: a dark shape or one that ends on the outline reads as a stain. One cloud in full sun on the willows in the north-east is named sky by hand (bearing 54 to 64, 4.7 to 8.5 degrees up).
  - The picture `pano` (4096 x 2048, the one picture that may be so big): top half the whole sky from -2 degrees up; bottom half the ring -4.5 to 18.5 degrees in two rows of 180 degrees, 22 dots a degree, 8 dots of margin all round. Light is stored as t = sqrt(L / (L + 1)), the ring times its alpha. The shader hands the slopes over itself (textureGrad): no seam.
- The edge of the yard is a ball net (4 m, 10 cm mesh) on 28 steel poles, built in code (`NET`). It is the only thing that stands, and it stands on the wall line. The net is drawn as twine near and as the share of the view it covers far off. Its poles and the net throw their shadow on the ground in the ground's shader (the sun's way back to the two sides of the fence that can shade a place; where the sun comes in over both, nothing is worked out). Remarks inside a shader ship with the page: they stand above it instead.
- Light. The sun of the photograph is the key light: `PLACE.sun` goes into `Engine.KEYS.sim` at init, so live shadows, the weapon's light and the effects use it. Shadows on the ground are the ground times `PLACE.shade` (what the sky alone leaves). `Arena3D.sunAt()` is 1 everywhere: an open lot.
  - The yard does not own `R.roomLight`: the Engine does, here too. Arena3D hands over what the photograph says with `Engine.setRange({ env, sun, key, fill })` and keeps the same numbers as plain facts (`Arena3D.info().light = { key, fill, sky }`). key: the sun as a share of today's key lamp (0.88, 1.01, 1.09); in the yard the Engine multiplies its key lamp by it, so `R.roomLight.key`, the lamps the men read and the weapon's lamps all show the photograph's sun. fill 0.3: what the hemisphere lamp may add, because env (the photograph as reflections, the Engine's own filter) holds the whole sky; the Engine multiplies its hemisphere by it. sky (2.3, 2.3, 1.9): the sky's light alone as a share of today's hemisphere, for what is lit without env. `R.roomLight.env` is null in the yard: readers fall back to `R.env`, which is the photograph.
  - Numbers of the place (scene light, 1 = white paper): sun on paper facing it 1.64, 1.57, 1.26; sky on flat paper 0.38, 0.49, 0.55; sun 32.4 degrees up, from south-south-west.
- A weak chip ('low') gets pano and tile at half size.

#### Loading
- assets/range-pack.js (2.25 MB at most, yard.test.mjs; four WebP pictures and the numbers of the place) is asked for by Arena3D.update when !R.isAR and G.phase is not 'home'. The menus never load it.
  A screen that knows a yard match is coming may call `Arena3D.load()` early (it only asks once). Until it is there the fence stands on a plain grey ground under the plain sky colour.
- Service worker: names in build.cjs LATER are not fetched ahead; the first use stores them in cache 'prism-packs-1' under their content hash.

#### Rebuilding the yard (tools/range)
- Fetch driving_school_8k.exr from polyhaven.com (CC0). `bake.sh tools/range/exr.py <exr> <work>/pano8k.npy` (Blender's Python reads EXR), then `python tools/range/photo.py <work> <out>` (numpy, scipy, Pillow; 6 minutes): pano, macro, the numbers of the place.
- The asphalt comes from the same photograph at its full size: driving_school_16k.exr (306 MB, CC0, same page). `bake.sh tools/range/exr.py <16k.exr> <work>/ground16k.npy 0.5` (the ground alone), then `python tools/range/grain.py <work> <out>` (2 minutes): tile, micro. It writes v_crack.png to look at: what it took for a crack and kept sharp.
- `python tools/range/pack.py <out>` packs the four (writes assets/range-pack.js, PT_OUT overrides) and measures the asphalt as it does (`m.grain` in the pack: most streaky window of tile and micro, weakest and strongest grain, how alike the two most alike pieces of crack within 6 m are). yard.test.mjs reads these and fails above 0.3, 0.3, 1 to 3, 0.85.
- `python tools/range/streak.py <photo> [boxes]` measures the ground in a photo of the game.
- photo.py holds every choice: where the tripod stood in the yard (CX, CZ), which way is north (PSI), the camera height, which tyres are painted out, how the skyline is cut (it writes v_cut.jpg and v_sky.jpg to look at: the ring over pink, and the sky behind). It prints the numbers of the place; `PLACE` in arena3d.js must repeat them (yard.test.mjs checks).
- `node tools/range/clock.cjs <tree before> <tree after> --q 0|1|2` says what the yard costs: two built trees in a yard match, drawn in turn (A B B A) with the same sweep of the view, on the page's own clock.
- `node tools/range/walk.cjs <tag>` takes the yard's own photos (standing, turned to every side, 10 m further each way, corners, fence, feet, sun): the test for "is it a place". It is tools/realset.cjs with other photos.
- assets/menu-range.webp (1920 x 886) is the yard for the menus: the photo `menu` of walk.cjs on the high tier (no weapon, no dust in the air), scaled, WebP quality 84. It is not in the build itself: tools/look/still.py makes the home screen's still (assets/stage/still.webp) from it. After a new pack: take `menu` again, then still.py and tools/stagepack.cjs.
- fxsheet.py, roomenv.py, roomphoto.py and common.py in that folder belong to the effects and to the room's light, not to the yard.

#### Effects: src/render/fx.js, worldcases.js, physics.js
- Every gun fires bullets. TRACER[w]: speed, length and trail of the streak (never more than 4.5 m), `every` = one shot in so many shows it (a bought colour one in two; the colour tints the streak only), `wake` = seconds of torn air behind a bolt rifle (0.15 at most). There is no beam style; test/unit/rounds.test.mjs keeps it so.
- FLASH[class]: the flash at SOMEBODY ELSE'S muzzle (star, tongue, side jets, grains, smoke, heat for the wisp after a burst), 33 ms, nothing for quiet weapons. My own is the next chapter.
- worldcases.js: spent cases of other shooters' weapons, thrown by Fx itself (12 at most on middle, 20 on high quality, none on low, within 12 / 16 m, never from a real person). The weapon in my hands throws its own; there is no Fx.casing, so nothing can throw two.
- Whatever is shorter than a frame is drawn for one frame at least (particles, muzzle light, tracers), however slow the phone.
- Particle layout: height is size * ASPECT. STRETCH does nothing to a billboard but above 0.5 marks it as glare (iAxis.z), which walls and floor do not cut off.
- `Fx.wisp(x,y,z,k)`: one piece of the thread of smoke off my muzzle, from middle quality up, nothing while a solo match is paused. When and how thick: `threadOf` (muzzle.js): under half a second after one shot, about one second off a hot barrel, none with the sight up, where it would stand before the target. Muzzle light: one PointLight; shots pulse it by themselves, and the yard's stones take it too.
- A burst into one spot makes one cloud, not one a round (`hangs`): half a second and half a metre long the rounds after the first only stir it (one faint jet for three). Eight held rounds made 24 pieces of dust, now 10 at most, and the man behind them stays in sight. Dust and the dirt of holes take 45 % of the hue of the place's light: the mean colour of a picture is half the colour of its things, and grey dust stood orange before a grey wall in a wooden room (red to blue 1.78, now under 1.4).
- Hits: bots = cloth puff and lint, metal = sparks, ground = dust and chips. Arrivals, pickups, upgrades: dust only, and none at all where somebody real comes back in. No rings, beams, columns, blood. Real people: only the breath of pale dust and the few short sparks of the first beat (13.20), the light round them, the quiet blue line of somebody who is just back in, and the number: no mark, nothing red or dark.
- The hole of a round in the real world: 9 to 13 cm on a wall or thing the camera has seen (15 to 35 dots wide on a photo at 3.5 m before, 15 to 24 now), 14 to 20 cm on the floor, 8 to 10 s, the last 30 % of that fading (13 to 19 cm, 22 to 32 cm and 24 to 28 s before: the seen room drifts a little, and a hole that stays slides over the player's wall). Never on a wall the camera does not vouch for, never on a person. The yard keeps its holes. `bulletmark.test.mjs`.
- BOOM[kind]: 60 ms of white, a small dark fire that is out in a fifth of a second, dust running out along the ground, stones, smoke that is gone after about three seconds (over a real person pale and half as thick, `friendBy`), scorch (3.4 m for a grenade in the yard; 1.6 m at most in the real world, where only the spot under the blast is surely floor).
- physics.js: makePhysics(boxes, yard) -> {step, run+io (no boxing), touch}; planThrow/sampleThrow plan a grenade's whole way from hand to the spot the host chose, with bounces off the floor and, in the yard, the outer walls. Pictures only, the host decides.

#### Shadows and light
- floor.js: `makeSoftShadows` (mesh 'soft-shadows', one draw call, every quality; in the real world for bots, on the range for players too) = one quad a figure on the floor; the shader works the shadow out from the figure's joints (head, chest, hips, both feet, muzzle; from the trooper's own bones while it is drawn where it stands, else from a standing figure). Three layers: the cast shadow, a soft pool for the light the body keeps off from all round, and a tight dark shade under each sole (3 to 5 cm soft, gone when the foot lifts; on the two better qualities it goes 45 % under the camera's black, for no light gets in there and a man without it hovers). The same at 2 m and at 40 m.
  - **The cast shadow is a body** (define `BODY`, the two better qualities): seven round parts seen from the key light: two legs, the trunk, neck and helmet, two arms, the weapon. The joint of the head is the face, 11 cm before the helmet, and that of the chest lies under the shoulders: the shader puts both right, or there is a gap under the head. Fitted to the soldiers' own mesh: in 16 cases of pose and light the two shapes share 0.75 of what either covers in the mean, 0.70 at least; the five bars of before 0.54 (`floor.test.mjs`). The lowest quality keeps the five bars and their cost. The shader of the other kind lies ready beside the drawn one (`userData.spare`, 14.13).
  - **How dark** (real world): `castDark`, what the key's share of the floor's light says; outdoors no darker than that (it was 1.3 times as much; indoors it still is, a shadow one cannot see holds nobody on the floor). It ends on the camera's own black (`roomLight` in the Engine hands over `black` and `film`) in the colour of the light from above, so it is a shade and not a hole. Softness: `soft` a metre of height, outdoors 0.06 at least, and more where the camera's picture is soft. Test yard, what is left of the ground's light in the shadow: 0.29 before, 0.63 now; the house's own shade beside it 0.67; blue against red 0.80 in it, 0.74 on the lit ground. A phone in real sun has not confirmed these numbers yet.
  - **How long**: 1.6 times the height at most (a sun 32 degrees up); in a lower sun the shadow stays that long, for further out the floor is seldom flat and free.
  - **The training yard** (`YARD`): as dark and as blue as the shadow map of the best quality draws it: 0.57 of the light left on the middle tier (0.49 before), 0.59 on the best. On the best tier the map draws those near by; whoever is not in it (`Actors.figure(id).casts === false`; where nobody says, as before: nothing) gets this shadow. At 20 m that is a dark shape 27 dots wide beside the boots where there was none, 0.56 of the light left in it. actors.js sets `casts` on every figure, so this shadow is there.
  - One owner for the shade under a figure: the floor reads the joints with `Actors.figure(id)` and tells `Actors.floorShade(id, k)` for every figure it shades (k = 1 near, falling to 0 between 22 and 30 m, where its own shade fades); the figures' own blobs (actors.js, `ownShade`) draw only the rest, so nothing is shaded twice: nothing near, the blob far off and wherever the floor does not run. The shadow map (best tier) only shades the figures themselves in the real world. The quad is no wider than its shadow can reach (each joint's shadow with its part and blur, the pool's 0.75 m round hips and chest, the soles): under 4.6 m2 under a room's light, since every pixel of it is worked out on the slowest phone too (`floor.test.mjs`).
- Real world light: 13.20, "The light of the place". Read directions from KEYS (or `R.roomLight.dir`), never copy them.
- actors.js no longer draws rings on the ground for boss, last stand or guard, nor glows at the muzzles.

#### The flash at my own weapon: src/render/muzzle.js (sums, painting, shader text), gunkit/gunskin/viewmodel (few lines)
- The atlas cells hold density, not colour. The shader joins two of six clouds, tears them with grain and turns density into white, yellow, orange. Six shapes, turned and scaled by chance, never the same twice running. A bought tracer colour tints the rim only.
- The heart is white on every frame. What is left on the second frame is thin and never got past orange, so its heat rises faster (`steep`, one number a shot, in `uGas[3].w`) and it is no longer dimmed (0.96, was 0.83). White dots of the flame on that frame, all channels 235 or more: high 47 %, phone 34 %, low 25 % (before 3 % on high and phone). In a dark place it is less white; for calm players it is as weak as it was and never white.
- **Held fire does not flicker the weapon** (`newFlash(A, r, held, now, calm)`, `stepGlare`): the light of the flash on weapon, sight and glove went on and off with every round, ten times a second. From the second round of a held trigger (weapons that fire again within a third of a second) it stays at 0.55 until the string ends. Largest piece of the picture that goes light and dark more than three times a second (WCAG 2.3.1 allows 21,824 CSS px), phone, film `burst` and `dimburst`: 13,055 and 14,009 before, 2,446 and 2,312 now (11,790 and 15,458 before this look).
- **Every shot has its flame.** The film of held fire shows why: with three flames a second most shots of a fast weapon had none, only a flat brown patch, and the weapon looked as if it did not fire. What goes light and dark more than three times a second at the muzzle is 2,396 (room) and 2,360 CSS px (dark room) on phone, about a tenth of the 21,824 that WCAG 2.3.1 allows.
- **With reduced motion at most three bright flames in any one second** (`mayBlaze`), with a held trigger and with a quick finger, for every weapon; in fast fire evenly apart (Pulse: every fourth shot). A shot between them leaves a very faint glow (`A.dull`): all of it as red as the rim, 0.85 as large, and so weak (`flashNow`: 0.09 in daylight, 0.135 in a room, up to 0.235 in the dark) that it changes the light of what is behind it by less than a tenth, the step WCAG counts as a flash. Where a cloud lies over its plume it can be a little more. Weapons slower than three shots a second are as they were. Dots at the muzzle that go light and dark more than three times a second, films `burst` and `dimburst`, phone, with reduced motion on: none. In the whole picture 2,604 and 4,916 CSS px; without reduced motion 5,596 and 9,024 (15,784 and 20,012 before this look). What is left: bright and dark parts of a weapon that shakes with every shot, the spent cases that fly by, and his weapon: things that move, not light. The flames of others (fx.js) come with each of their shots as before.
- The rim only adds light and is thin; how much the gas covers goes with its colour and thickness, so no part of a flame is darker than the wall behind it (on a white wall, before: 5 to 14 % of it on the first frame, 51 to 82 % on the second; now none). On a white wall the flame is therefore hardly more than a brighter patch, as on a real picture. The glow it throws on a dim room is night.js, once (13.20); there is no second one.
- Two frames: under a third of the area is left on the second. Size at the hip is HIP / HIP_BIG, with the sight up SIGHT.
- `fitGas` (first frame of every shot, from where the muzzle really is): gas leaves in front of the muzzle and is never moved back; where the dot or the middle of somebody at 9 m is closer than CLEAR it gets smaller. A new weapon needs no numbers for this, but one held with its muzzle close to the dot gets a small cloud: give it room in the `hip` of its pack (muzzle.test.mjs asks for it; the numbers in guns/*.js are the stand-in's). The recoil has lifted the muzzle to the height of the dot when the flash is drawn, so the room beside the dot counts. The hole round the dot (AIM_GAP) is there with the sight up only.
- A.calm = the phone's "reduce motion": a core half as large (CALM) and a weak light, no cloud, no jets.
- Calm light (src/core/calm.js): `calmer()` = the phone asks for less motion; there is no switch in the settings. `CALM` = { size .5, light .25, count .4 }. Fx, Props, Viewmodel, Actors and the HUD ask it. A blast does not shake the picture either. `Calm.force = true|false|null` is for tests and tools only.
- A new bright, brief moment must follow it: add it to MOMENTS in test/unit/lightmeter.mjs; calm.test.mjs then demands a third of the light at most, and that dust, smoke and numbers stay.
- The flash grenade's white-out is grey for calm players and takes 0.25 s to come up (`whiteOut`), then hides as much as for anybody: a second one while still blind starts from what is covered, and a pause makes the cover wait (`coverMore`, `coverStep`).
- `takeUp` (gunmotion.js): where the rules let it fire at once (respawn, joining a running match) the weapon is held from the first frame and settles; otherwise it is drawn. A shot that breaks into a draw or a turret put down calls the support hand back at HAND_SHOT (handmove.js) and ends the gesture.
- My own tracer is drawn in terms of the glass (`ownStreak`, 67 ms), because seen from behind it would hide under the dot. It gets finer on its way (its least width in dots falls to half by 3 m), so that it is a streak and no bar. Through a scope the heavy rounds show their wake only.
- `Viewmodel._dbg.probe().gas` = {gap, width, ahead, muzzle, size}: gap below 0 = touches dot or target, ahead below 0 = behind the muzzle. `probe().away` = metres between the support hand and its hold, `late` = the way left to where it should be (bolt rifles). `probe().real` = the real model is in the hands, not the stand-in.
- Pictures: tools/flashlook.cjs holds the game at 0, 16, 33 ms after a shot (options in its head; --calm 1, --respawn 1).

#### Props: src/render/props.js
- 11 solid batches (leg body gun barrel crate med chute post nade flash rocket) and 2 quad batches (decals, sprites). Health drops are 'med', the others 'crate'.
- Zone = worn painted ring, inner lane = progress, 8 pennants in the holder's colour (16 while it moves). Drops and strikes are marked with coloured smoke.
- A live grenade that can hurt you gets a small sign over it; nothing glows.
- Grenades: `makeGrenade('nade'|'flash')` (export of props.js) gives a THREE.Group for the hands with the meshes 'body', 'lever', 'pin': life size (6 and 4 cm across), metres, origin in the middle of the body, +y to the fuse, lever on +x, ring of the pin on -x. Standard material, needs your envMap. The one that flies is the same body without lever and pin, 1.55 times as large. `geoNade(part, lod)` / `geoFlash(part, lod)` give the bare geometries ('body' | 'lever' | 'pin', nothing = all; lod 0 hands, 1 near, 2 far).

#### Soldiers: src/render/trooper.js, troopmove.js, actors.js (drawTrooper), assets/trooper-pack.js, tools/trooper
- Pack v2 as before (one set of vertices, `sets[name][level] = [first index, count]`, four levels, two WebP pictures of 1024), plus lists for kit that not everybody wears: `k:wrap, k:pack, k:ears, k:hol, k:radio, k:knee, k:mags, k:belt` (cut out of `std` and `base` by part name in tools/trooper/lod.mjs). `geometry(level, shape, leader, kit)` joins the lists once and keeps the result. `KITS` = the four ways a man is fitted out; a leader wears all body kit and his own.
- Why cloth was smeared: colour was a mix of two tints by a soft mask of 4 mm dots, weave only on the top tier and finer than a screen shows, one roughness for nearly everything. Now the pictures hold smooth FIELDS and the shader cuts them, so an edge is sharp at any distance: a = (tone: 0.5 is the colour as dyed; faded edges, rubbed knees and elbows, grime, dark seams), second pattern, occlusion; b = relief x, relief y, first pattern. Cloth: b.b above .5 = large shapes (40 % of the cloth), a.g above .62 = small dark shapes (20 %), below .30 = pale flecks (13 %). Hard things: b.b = dirt and dullness, a.g above .5 = paint chipped (scuffed lighter on a man, bare steel on a leader). Leather: dust and scuffs. An edge is never finer than a dot of the screen (fwidth on the top tier; on the lower tiers one number a man from his distance, `uCut.x`), so nothing glitters at 8 to 30 m; the small copies of the pictures do the rest.
- `LOOKS` olive, sand, grey, navy: a (ground), b, c, d (the three cuts), gear, gearB, shell, skin, knit, cut (how much pattern shows). `BOSS_LOOKS` keep their colours; `bare` = steel under the paint: metal where chipped, and their paint is glossier (roughness -0.12).
- What a slot is made of is a table in the vertex shader (no picture for it): roughness cloth .94, webbing .78, knit .96, shell .50, polymer .40, leather .62, lens .05, gun metal .36 (metal .66), gun furniture .46; dirt, chips and dust change it a pixel.
- Weave. Top tier: a 256 x 256 tile drawn at start (no download), 72 times over the pictures = 58 mm: ripstop threads of 2.4 mm with a stronger one every 7 mm (a little coarser than life, a phone shows no finer), ribs for webbing and knit; mip-mapped, so it is gone before it could flicker. Middle tier: no threads (a phone shows them only within a step and a half), but the edges of the print are bent a little (`trW` in the light shader: two sines, themselves bent by the first pattern; `uCut.y`: whole up to 2 m, gone by 5 m). A dot of the pictures is 4 mm on the man, so an edge between two of them was a stair of straight pieces. The same sines in the tone and the relief of plain cloth were tried and taken out: at 1.6 m the scarf showed a check. What still runs dead straight is where two pieces of the picture meet (the sleeve's tan patch): only a new bake can change that. Lowest tier: neither.
- Lens: dark glass (three tints, `GLASS`: black, amber, blue-green; roughness .05, mirrors about 8.5 % in its own tint, 2.6 times the place's picture) of `R.roomLight.env`, or `R.env` if the engine has none; the lower tiers read one copy of that picture (`bilinearCubeUV`), not two mixed. The key's direction is `R.roomLight.dir` if there; key and fill COLOURS are read from the scene's lamps as before (`figureLight`).
- Team colour: the patches are dyed cloth (the colour, 30 % greyed, x 0.40), lit by the place. No glow in play. Only below light level .62 or beyond 8 m patch and lamp glow a little (`uFx.w`, `uFx.z`).
- The outline, and what it may cost. The clean way is to draw the figure once more (`rig.hull`: same vertices and bones, back faces, one colour), pushed out by 1.1 CSS px in the picture and laid on a plane 0.5 m behind the figure's axis: an even line round the whole figure and none inside it; real cover in front cuts it like the figure. But it draws every triangle again: measured on the build machine (no graphics chip) it cost about as much as the figure itself (three men 2 to 5 m away, tier 1: 102 ms a picture with it, 75 ms without, 45 ms with no men). So: tier 2 draws it only for a far figure, from a little beyond where the third level of detail begins (`hullShare`: from 6.5 m, whole at 7.2 m), where a figure is 800 to 2000 triangles and needs the line most. On tier 1 the last level alone has that line round it, without a call of its own (`geometry(.., ring)`: the corners once more at the end of the list, marked in `aTan.w`, laid flat and pushed out by the figure's own shader, `uRing`; from 11.3 m, whole at 12.6 m of the same metres): there the shader's line broke into red crumbs on chest and weapon. Tier 0 has none of it (no new line in its shader). Everywhere else the figure stays ONE call and the line is drawn in its own shader (`lineVert`, `LINE_FRAG`): where the smoothed normal (`aHull`) turns away from the eye, 0.78 of a CSS px wide (`lineDots`, never under 1.2 dots; the second figure is pushed out as far), soft-edged, and only where that normal points away from the body's middle line in the picture (neck to feet; from the neck alone for the head), so it follows the outer edge and not the underside of an arm, the top of a pouch or a sole. On the trunk nothing within 9 cm of the middle line is an outer edge, and only from 17 cm on it is one in full (a leg may stand on that line), so the belt buckle and the folds between the legs carry no red. On a hard edged part (weapon, pouch) the smoothed normal can point away from the eye over a whole face: the line is drawn only where it passes zero (`abs`), so such a face gets a thin line and is never filled with the colour. Tier 0 draws the same line (it had a soft rim, which nobody saw in a dim room). How strong it is and how much of it may fall inside him is one sum, `lineOf(tier, off, line, dark, level, out)` in actors.js: 0.42 x near (0.3 at arm's length in the real world), up to 0.9 far off or in the dark, and twice as strong before a bright window, where his edge is lit (`veilOf` says how bright). (0.6 near by before the parts were joined: on the darker patterned uniforms in the room's own light the line read as a red sticker edge). From three to five steps away on it is stronger: 0.56 instead of 0.42 on the two lower tiers (`off` 2.2 to 3.9, metres as they look in a picture 90 degrees wide: a man 3.4 to 6 m off on a phone), and in the dark up to 0.14 more on all three (`off` 2.2 to 3.2): there it no longer lies in his folds, and that alone had been up to a third less of his side's colour than in the version before. **On the two lower tiers, short of that ring, a dot covers a hand of the man: there the line rings him and does not fill him** (`LINE_LOW`): it leaves out folds (the picture of the folds says where they are; on tier 2 as well), faces that look at the camera and two thirds of the weapon. Only where he is so small that nobody sees a fold any more, sooner in the dark, all of it may fall on him, because then it helps to find him (`uWear.w`, from 19 to 35 m by day, from 8 to 18 m in the dark; metres as they look in a picture 90 degrees wide, `off` in actors.js: 15 m in the yard photo look like 9.7). **Where it is nearly black** (light level under 0.66, in full from 0.54 down: a dim room and a street with lamps are above that) it falls on him at 0.8 from `off` 3.2 to 5.2 on already (5 to 8 m on a phone): his weapon before his chest is what one sees of him first there. Red dots on the chest and weapon at 15 m in the yard: tier 1 from 16.4 to 9.7 %, tier 0 from 22.4 to 13.4 % (tier 2: 3.9 %); at 20 m tier 1 15.4 % as before, tier 0 from 22.3 to 19 % (tier 2: 15.8 %). How easily he is found against the version before (`body`: how far all his dots stand off what is behind him) is between 0.97 and 1.01 in nine scenes on tiers 1 and 0 (5, 12, 25 m at night, 2.7, 6, 10 m in a dim room, 6, 20, 30 m in sun); at 92 to 100 % of his edge some dot within two of it is 25 or more of 255 off the background. The coarse rings of tier 0 at 30 m are the weakest (0.95). Counted in test/e2e/actors-figures.e2e.cjs (eight bots and a leader): tier 2 24 calls and 65 233 triangles (limit 31 and 70 100), tier 1 12 and 25 481 (limit 12 and 30 100), tier 0 12 and 16 407. Time a picture takes against the version before (build machine, no graphics chip, the two in turn, three turns, the fastest picture of each, all scenes added up): tier 0 +0.2 %, tier 1 -2 %, tier 2 +0.2 %; single scenes swing up to 11 % either way from turn to turn. The new shader beside the old one in the same page: tier 1 -1.4 to +1.1 %, tier 0 -1.6 to +0.4 %.
- A hit (`mark`, `HIT_LIGHT`, `markOf`): the man stays solid. The place that was hit is lit (gone 0.18 m from it) and keeps a smudge of pale dust, a hand wide, for two seconds; a thin light runs along his edge, and he flinches at half strength at the least. **Pale dust, never a dark or a red spot, which would read as a wound.** The place is found on the man as he was modelled (`bindPlace` in troopmove.js: the nearest limb), so it moves with him. Before, all of him went pale and see-through. Where he is small (more and more from 7 to 13 of the same metres) all of him still lights up, or nobody would see it (on tiers 1 and 2 by seven tenths of what it was, with a finer edge: at 15 m he was a white ghost for that moment). Hits that follow each other keep the light on at 40 % (`lightNow(.., drawn)`: at most three rises a second; the light on a real friend is as it was). The lowest tier has no spot and no dust, only the light. Measured in the photo `hit` on tier 1, the hip beside the spot: brightness 117 to 80 (not hit: 64), strength of colour 0.10 to 0.26; `hitleg`: the knee pad 43 brighter than the chest (before 7 darker: all of him was pale).
- Before a bright window (`veilOf`, tiers 1 and 2; needs `R.roomLight.glare`, 13.22): the lens lays a thin veil over his dark head and shoulders, falling off to nothing at the legs, and light gets round his outer edge when the key light stands behind him. Both stay inside his shape: nothing glows round a soldier. **Near by there is next to no veil** (a twentieth of it up to 2.4 m, a fifth at 3 m, half at 4 m, all of it from 6 m on): he fills the glass himself and is dark in every photo; only the lit edge stays. A third stronger, reaching further in from his edge and the same at every distance, it made a ghost of him at arm's length, and three of 68 pairs were lost to the version before for that alone. It is asked for where his head is, so it goes when he falls. The number counts from 0.6 on, in full at 1: a head before a pane gives 0.96 to 1, one before the wall beside the window 0.8 (half a veil), and one that is only near the bright sky of the coarse picture (the boss before the dark arch: 0.5) stays as dark as the stone beside it. Photo `hip`, the helmet at about 4 m, its darkest hundredth and its mean: 39 and 77 before this look, 77 and 112 with the strong veil, 62 and 90 now (tier 1); 36 and 78, 79 and 110, 64 and 87 (tier 2).
- Parts of the body shade each other (`KEY_SEEN`, tiers 1 and 2): how open a dot is (the picture of the folds) is read as a cone round its normal, and the key light counts only as far as it stands in that cone; four fifths of it, the rest as before. A dot half open with the light at 0.3 gets 0.18 of it, before 0.78. Tier 0 keeps the plain dimming.
- Who is who: `kinOf(id)` (a hash, 0..1) gives uniform (`lookOf`), kit (`kitOf`; both picked so that the bots b1, b2, ... are well mixed: the first is olive, the first four wear four uniforms), wear (dust .15 to .9, how much pattern is left, how faded), the tint of his goggles, the cloth of his mask and of his helmet cover (`tintsOf`, three each; among the first four bots any two differ in at least two of the three) and, in troopmove.js `ownOf`, build (`BUILD.man0..7`: girth .95 to 1.08, height 0.972 to 1.028 by legs and back, shoulders .95 to 1.05 wide, so everybody fills the volumes shots are counted in) and stance (how far the feet are staggered and apart, the leg the weight is on and a slow shift to the other, head turn up to 0.2 rad, tilt, how low the weapon is carried, lean, breathing rate). All set once a man; feet stay planted in the world. No id = the plain figure (tests).
- Steps: a man takes as many a second as a person does at that speed (`stride` in troopmove.js): 1.94, 2.33, 2.61 and 2.94 at 1.4, 2.2, 3 and 4.4 m/s (before 2.37, 2.84, 3.21, 3.65: a hurried patter). So his steps are longer; the foot stays down for less of each (`dutyAt`) and reaches further, and his hips rise and fall by 3.1, 2.9, 2.2 and 6.9 cm (at a run both feet leave the ground, as before). A foot that is down does not slide. **Whoever sets off** lifts a foot at once, and that step is as long as the step he is in needs, also while his speed comes up; his hips are never thrown up faster than 1.3 m/s, and a leg that comes down or leaves has its say little by little. Start to 4.4 m/s: both boots off the floor for at most 4 pictures and 62 mm (before 18 and 197: he sailed off; before this look 9 and 151), the hips dip 73 mm (172; 137).
- Made by: `tools/trooper/compose.py to=<bakes> size=1024` (numpy, scipy; bakes `b_*.npy` and `raw.json` of the earlier Blender run) -> a.png, b.png; WebP 80 / 84; `node tools/trooper/lod.mjs <folder> assets/trooper-pack.js`. Nothing new was downloaded: base mesh MakeHuman (CC0), relief and detail of the ambientCG scans named in tools/trooper/mats.py (Fabric063, Fabric066, Leather032, Plastic018; CC0; the pack says so itself, `src`); camouflage, wear, seams and weave are our own noise and drawing.
- Tests: test/unit/trooper.test.mjs (pack and its sources, kits, colours, patch and lens, who is who, the place of a hit, the key light in folds), test/unit/troopmove.test.mjs (every build and stance in the hit volumes, feet on the floor, steps a second, the rise of the hips), test/unit/bodylight.test.mjs (the light of hits that follow each other), test/unit/reallook.test.mjs (the veil), test/e2e/actors-figures.e2e.cjs (calls, triangles, `casts`). Photos: `node tools/realset.cjs`.

#### The realism round of 2026-12, all parts in one picture (against the version before it)
The first list is what stood when the parts were joined; the second is what was mended after two judges and a reviewer had looked at it.
- **In the photos** (tier 1 / tier 2, before -> now; brightness 0 to 255): the hip beside a hit 117 -> 84 / 114 -> 82; red dots on the chest and weapon of the man 15 m off in the yard 16.4 -> 4.0 % / 3.9 -> 0.8 % (tier 0: 22.4 -> 6.1), his chest 85 -> 120 / 74 -> 118 (the sunlit yard round him no longer swallows him); a man 3 m away at a Scatter shot 30 dots down -> 0; the man 20 m off in the training yard has his shadow on tier 2 too (none before, now 0.57 of the ground beside it).
- **How easily he is found** (`body`, 27 views, 2.7 to 30 m, dim room, night street, yard; 1.00 = as before): tier 2 0.99 to 1.02, tier 1 0.97 to 1.03, tier 0 0.95 to 1.01. The lowest is the yard at 6 m, where his shadow is counted with him and is no longer near black.
- **Time a picture takes** (build machine, no graphics chip, the two in turn, three turns each, the fastest picture, six scenes added up): tier 0 205 -> 197 ms, tier 1 432 -> 413 ms, tier 2 1235 -> 1237 ms. Worst single scene: tier 0 +1.8 % (through the sight; its turns differ by 10 %), tier 1 +0.4 %, tier 2 +3.3 %. The weapon covers less of the picture at the hip, which pays for the rest.
- **Bytes**: index.html 1,743,904 -> 1,750,533 (+6.6 KB); hands 272 -> 281 KB, soldiers 938 -> 938 KB, yard 2,146 -> 2,249 KB.

After the mends (blind pairs of the joined version against the one before: 53 won, 12 even, 3 lost, all three to the veil on a near man):
- **Mended**, each told where it belongs above: the veil near by, the silver rifle in the reload, the weapon that flickered in held fire, the peach dot, the sun that walked, the start of a run, orange dust in heaps, red crumbs on far men (tier 1) and in folds (tier 2), the white flash of a far man who is hit, the pale man in the yard. The 15 m man there, brightness of his chest, before this look / joined / now: tier 1 85 / 116 / 97, tier 2 76 / 115 / 95.
- **How easily he is found** against the version before this look, 9 views a tier (`body` = all his dots, `edge` = his rim, `coarse` = as a blur; 1.00 = as before). Tier 1 at 20 and 30 m in the yard and at 25 m at night: edge 1.56, 1.75 and 1.65, coarse 1.36, 2.47 and 1.17, body 0.99, 1.25 and 0.93; its six other views 0.97 to 1.05 in all three. Tier 2: 0.98 to 1.04, but coarse 0.95 at 6 m and 0.93 at 20 m in the yard. Tier 0: 0.95 to 1.09. The red of the rim alone was weaker than before in some near views; mended in actors.js (`lineOf`) and counted again, how far the outermost three dots of him stand off towards his side's colour, and the same dots with the mend before: at 5 m on a street at night tier 1 0.76 -> 0.91, tier 0 0.89 -> 0.97, tier 2 0.86 -> 1.01; at 5 m in a bright room 0.85 -> 1.07 and 0.89 -> 1.06; 6 m in a dim room 0.77 -> 0.95, 0.89 -> 0.97, 0.77 -> 1.24; 6 m in the training yard 0.67 -> 0.95, 0.69 -> 0.94, tier 2 1.02 as it was; the man in tan at 8 m there 0.77 -> 0.96 and 0.83 -> 1.01, and at 5 m before a bright window 1.33 as it was and 0.92 -> 1.09.
- **In a nearly black room** (a lit photograph at 0.12, a man at 8 m) the red on the weapon before his chest was gone. All the red of him, how he stands off the room seen as a blur of 8 px, and the colour of that blur, against the version before this look: tier 1 0.75 -> 1.01, 0.76 -> 0.99, 0.60 -> 0.95; tier 0 0.78 -> 1.05, 0.76 -> 1.01, 0.59 -> 0.96; tier 2 0.82 -> 1.06, 0.87 -> 1.03, 0.78 -> 1.02. At 2.7 m there nothing changed.
- **Before a sunny camera picture** (two CC0 photographs, 4 to 25 m) `body` against the look before the real one, tiers 1 and 2: joined 0.74 to 0.98, now 0.84 to 1.10; the lowest is a man 4 m off.
- **Time a picture takes** (as above, against the version before this look): tier 0 206.9 -> 191.1 ms, tier 1 427.7 -> 421.6 ms, tier 2 1302.1 -> 1293.0 ms. Worst single scene: tier 1 +3.9 % (through the sight), tier 2 +2.6 % (the same), tier 0 none above.
- **Bytes**: index.html 1,742,437, 1.5 KB under the version before this look: remarks inside shader texts are no longer sent (`unremark` in build.cjs, for the game page; notices of licences stay). `unremark.test.mjs`.
- **Known and left**: a black gap between vest and chest seen from the front (the soldiers' pack), the ring of far men on tier 0, V-shaped sparks of pellets, no weapon in hand for 5 to 7 pictures of a switch.
- **Not yet known**: how it looks on a real phone in the sun, and what it costs on a real graphics chip.

## 15. The menus and the way into the game — overrides 12.1 (Home), 12.5, 13.6, 13.12, 13.15, 14.12 and 17.4 where they disagree

The owner's words: "I want prism tag to get realistic", "Specially the sounds, hands, guns, graphics, UI,UX". So: the real weapon in the
real light large on the first screen, few words, strong type, pictures of the game in the place of grey boxes, and one clear next step on every
page. The look (colours, type, lines, motion) is in `src/style/tokens.css` and nowhere else.

### 15.1 What every page keeps to
- **One gold button a page** (`.sc-primary`, in the shop `.sh-gold`): the next step. Everything else is glass. When the step is done, the gold moves on to
  the next one (Send link, then Start match; Buy, then Take it).
- Same thing, same word: Create game, Join, Solo practice, Range, Tags, Out, bots, weapons, tracers. Short sentences. A page says what is to be done, not how the game works.
- On a phone on its side the lobby, the practice sheet, Settings and a weapon's page fit without scrolling at 932x430, 844x390, 667x375 and 640x360, inside the
  safe areas. What is seldom wanted lies one step deeper ("More", "All numbers", a fold), never below the edge.
- Letters 12 px and more, buttons 44 px and more, 17:1 on the glass. Nothing moves when a picture or a number arrives: its place is there before.
- **One type scale for all menus**: ten steps in `tokens.css` (`--t1` 13 px to `--t10` 44 px) and three weights: 500 is read, 600 is named or pressed, 700 is a head. Only the title, the code, the headline of the results and the podium stand
  above it. Corners are cut (`--r`, 2 px), what is chosen has the gold line under it, whatever it is.
- A press is answered at once: by `:active`, by a sound (`pressed`: the gold button `ui_go`, a switch or a choice `ui_switch`, Close and Back `ui_back`, everything else `ui_tap`; `data-snd` names another one or "off") and, where the phone can and
  Settings allow it, by a knock (`Input.rumble`: 14 ms gold, 8 ms switch). A friend who comes in or gets ready is felt too. Pages and sheets come in within `--m2` (180 ms), by opacity and transform alone, and not at all with reduced motion or `?test=1`.
- Every way that can fail names the way on: no camera or a refused one → the range, or try again; nobody behind a link → Try again, or Create game; no line → "Solo practice works without it."

### 15.2 The way in
- **First screen** (`buildHome`): title, `Create game` (gold), `Solo practice` with what it will be ("Last Stand · Room") and `Change` beside it, a code and Join. Right: name, level, cash, and the daily reward as long as
  there is one to take. Below: Shop, Settings, How to play. The version stands in Settings, More.
- **Solo practice starts at once** (`startSolo`, with what was played last; the first time Last Stand, room, 5 minutes): two taps from the link to the 3-2-1 the first time ("Continue" on the note is the second), then one. `Change` (`#btnPracticeSet`) opens the sheet: four pictures of the modes, "Where do you play?", and behind
  "More" (`#btnPracticeMore`) match length, lives, bots and their skill.
- **The camera is refused** (`Flow.practice({ refused })`): the reason and two ways on, `Play on the range` (`#btnRange`) and `Try again` (`#btnCamAgain`). No match opens by itself in a world nobody chose. The heading names what was refused: "The camera is off", "Motion is off".
- **The link** is `PLAY_URL?by=Name#CODE` (`inviteUrl`, `hashName`), and plain `PLAY_URL#CODE` from a host who gave himself no name. Behind the `#` stand the four letters alone: a phone that still shows the page from before the names (its stored copy answers
  when the network takes more than 3 s, and a tab left open keeps it) reads `/^#([A-Za-z]{4})$/` there and nothing else. With the name behind the code (`#CODE-Name`, as this was first built) that page opened its plain first page and said nothing of an invitation; with the name in front
  it fills in the code as ever, and the service worker answers a page load whatever its query. What it costs: the name stands in the part of an address a server is asked for, so the site's host sees the call sign of whoever invites when a phone without a stored page opens the link; the code,
  and everything about the match, it does not see. The code counts whatever hangs on the link: a long name in another script, a full stop from a chat, a space written as `+`; `#CODE-Name` is read too. Both ways round with the live page: `tools/artest.cjs ages` (the link of each, opened on the other).
  Where the link is shown to copy by hand (the clipboard is blocked) its letters get smaller down to 10 px; one that is still too long for its field, as with a name in another script (150 signs), ends in three dots there. What is selected and copied is the whole link.
  Behind the link stands a page of its own (`buildInvite`): "Mia wants to play", my name, `Join`, `Not now`. What happens while nobody answers, and who has no name yet: 15.9.
- **Before you play** (`safetyFirst`, once a phone, `cfg.arSafety`): 13.12. It comes with Solo practice, Join, by itself in the host's lobby (15.9), Start match, the motion offer of the play screen and the phone check, always in front of the phone's own questions: "Your phone asks next. Tap Allow." The sheet that comes by itself in the lobby can open under a finger: a tap beside it does not close it (`m.stay`; X does), and if that tap was meant for Start the match starts after `Continue`. In the roll call a tap beside the two buttons does nothing either.
- An iPhone answers the motion question only inside a tap: `Flow.join`, `Flow.create` and `Flow.practice` ask it there (`wantAim`); the camera may be asked later.
- The location is asked for only where it decides something (`needsPlace`: the tag check uses it, or Hold The Zone). A room uses the camera alone: choosing Room sets the tag check to `cam`, Yard and Field to `both`, unless the host picked it himself (`S.hitPicked`). `Flow.create` starts a room that way.

### 15.3 The lobby
- One screen, no scrolling. **Host**: the code large, the square to scan (a tap shows it over the whole screen, `.sc-qr-big`), `Send link` (the phone's own share sheet; `Copy link` where there is none, and beside it), who is in, what is played, `Start match`.
  Heard: `link_sent` when the link is away, `friend_in` (from the list of players, 6.14), `friend_ready` when a friend's phone is ready. The gold stands on Send link until somebody is in, then on Start match. An open seat says "Your friend: Send the link", then "Waiting for your friend…"; `Add bot` is the seat beside it, in the smaller team's column. Under four rows they are tall (`.sc-few`), over four low (`.sc-many`): eight players and all buttons are in view on 640x360. A name too wide for its row is written smaller before it is cut.
- **Friend**: one plate "Get ready" with `I am ready` (`#btnPrepAR`), then "You are ready. Waiting for Mia to start."; while what finds people is still loading the headline is "Getting ready", white, as his own row says, and both turn together. Who came by the link and has seen the note is asked by the phone without another tap (`autoReady`). While he waits three lines with small pictures teach the game (`.sc-tips`): "Put the dot on a friend.", "Keep Fire pressed.", "Hide behind real things." Where his phone said no, the headline says what is missing ("Your camera is off", "Your phone cannot aim yet", "Your location is off"), one line what helps on this phone, and the button tries again.
- Rows: `Ready` · `Host` · `Getting ready` · `No camera` · `Cannot aim yet` · `No location` (never `Ready` while his phone says its camera is off or its finder of people is still loading; the host is just `Host` until he has been asked); on the range the level. My own row begins with `You`, but for the host who is ready it is `Host · Ready`: three words are cut at 667x375 and 640x360. Tapping my own row changes my name (`.sc-m-name`), the arrow in it my team.
- **What is played** is one line with the picture of the mode (`#btnMatch`). The host opens the sheet "Match": four pictures, "Where do you play?", and behind "More" lives, length, bot skill, Fair play, tag check (`#lbMode #lbWorld`, `#lbLives #lbMins #lbSkill #lbFair #lbHit`). A friend opens "Rules": the same as a list
  (`#lbLivesNote`, `#lbSpaceNote`, `#lbFairNote`). `#lbWorld` is one question for place and world: Room, Yard, Field, Range.
- While Start cannot be pressed the line beside it says why ("Waiting for a friend, or add a bot.").
- **Three real people or more, in the real world: the roll call** (`src/ui/roll.js`). Who taps Start points the phone at each of the others once. The camera fills the screen, "Point at Ben" stands at the top, a white ring lies round whoever is under the dot and fills in about a second and a half
  while the finder reads what he wears; then a sound, a short buzz and the next name. It begins two seconds after the first name came up (`READ`): whoever happens to stand in front of the phone when Start is tapped is not named before the name could be read. While the phone still points at somebody who has a name already the line says whose, "This is Mika now. Wrong? Tap Back.", or, when Back is gone, "This is Mika now. Point at Ben." The wrong one stood there: `Back` (`#btnRollBack`), on the right, takes the last name back (`RollCall.back`, `uncall` in outfit.js) and asks for it again. It stands there until the next ring is full; while somebody else could be asked for instead, after 5 s (`BACK`) `Not here` is there again. The other phones hear a name only when it can no longer
  be taken back: the next ring is full, or the sheet is closed. When only his head or head and shoulders are to be seen nothing is read and nothing is sent: the ring waits, and the line says "Show more of Ben." Somebody who looks nearly like one who has just been called takes three seconds and a half, and whoever has just been named is not taken again. `Skip` (`#btnRollSkip`) ends it and the match starts;
  `Not here` (`#btnRollLater`) puts a name behind the others. When all are named the sheet stays for another 2.5 s (`STAYS`), with `Back` for the last one: "Everyone is known", and "Ben and Lina look alike. A jacket or a cap helps." if the phones can hardly tell two of them apart. Where the last name is one of the two and no look has shown both side by side, it may have been one person, whom the finder had lost and found again under a new number; the phone cannot know that, so it asks for 5 s (`ASKS`): "Ben and Lina look alike. The same person twice? Tap Back." Then the match starts.
  One phone's roll call serves everybody: it sends the numbers to all phones of the match (`wear`, 7). Nobody is asked a second time: only who came in since is called before the next match, also before `Next round`, which does not go through the lobby; and whoever was skipped is not asked for again until the lobby is left. Without a camera, without a finder that runs, or with two people there is none, and none in Last Stand, where all of us are on one side (`rollMatters`).
  It never stands in the way. One tap on `Skip` starts the match. Whoever leaves the lobby meanwhile is not asked for any more, whoever comes in is, also somebody whose line was only gone for a moment (`RollCall.keep`, four times a second); when only one friend is left for 5 s (`ALONE`) the match starts, when nobody is left for so long the lobby is there again and nothing starts. A finder that gives up, or is not ready after 20 seconds (`WAIT`), ends it
  and the match starts. Where the match starts on another phone, or the game is closed, it goes away and starts nothing. A phone with an older page in the match skips the message `wear` and plays as before. The words have no plates: big, with the dark edge of the words on the play screen. Held upright the sentence has a line of its own over the buttons, and the ring is no wider than the glass less 12 px on either side and ends over the sentence.
  `Roll call` (`#btnRoll`) in the lobby, on every phone, holds a new one, whenever somebody has put on a jacket or a name was wrong; it stands in the head of the list of players. Under Start one short line says how things are, when there is nothing of more weight to say: "The phones know who is who.", "A short roll call comes first.", "Mia may point the phone at you first. Stand where it can see you." (the phone of a friend, as long as somebody is not known and Mia's phone has a camera and a finder), "The phones do not know everybody yet.", "This phone cannot find people. Let a friend hold the roll call.", or who looks alike (`knownLine`); it changes by itself when the names of a roll call arrive. What it is for: 11.2.1.
- The host gets ready in the lobby (15.9); what his phone still needs when he taps Start is asked there. What is refused is said on a card (`askRefused`, the same as for Solo practice) with `Try again` and `Start without it` (`#btnGoWithout`); nothing starts by itself. Only where his place decides something (15.2) does the host have a plate of his own ("Your location is needed here.", `.sc-asking`). A friend without a camera: "Mia has no camera on. You can still start."

### 15.4 The stage and the pictures (`src/ui/stage.js`, `assets/stage-pack.js`)
- Home and invite: the weapon in my first slot, large, on a table in the sun with our yard behind it: a still (`assets/stage/still.webp`), a cut-out of the weapon and the shadow this very cut-out casts. Nothing 3D runs for it.
- The four modes are pictures taken in the game itself: `tools/look/modes.cjs` (plays and photographs) → `tools/look/modes.py` (cuts) → `assets/stage/mode-<id>.webp` → `node tools/stagepack.cjs` (packs all of it). Each mode looks another way across the range, so the four are told apart before a word is read. `TAKES=6` takes six of each: the bots move, the best one is kept. Run them again when the look of the game changes. They stand on the mode
  cards, in the lobby's line and in How to play (with the thumbs' rings drawn over them).
- The crosshair page aims at a picture taken in the game itself too: one figure in the yard, seen two ways across it, no weapon in the picture: `tools/look/aim.cjs` (photographs, on a large stage so the figure is sharp, and writes where its chest is) → `tools/look/aim.py` (cuts the two halves, noon as it is and the other one graded down to the light of a street lamp) → `assets/stage/aim.webp` → `node tools/stagepack.cjs`. Run them again when the range or the soldiers change their look (28 December: the page still showed the painted yard and the old soldier).
- `stage-pack.js` is a file beside index.html; until it is in, a card has its colour and its words.

### 15.5 Results
Order: won or lost (gold, `#endTitle`) with one line why · my four numbers (`.sc-stats`) · XP and cash earned with the bar, the level and the balance · the table (Player, Tags, Out; more columns where there is room) · what every XP and cash was for (`.sc-paid`). `Play again` stands at the right of the bar at the bottom, always; `Shop` beside
it. Alone in Last Stand there is no table (one row says nothing), against bots alone no podium, and where nothing was earned no list of it. The podium and the whole board stand together where both fit the screen (measured, `.sc-pod-swap`); where they do not, the podium stands in for the first three rows. With friends in the real world the two sums are enough and what each XP and cash was for stays away. After the first match in the real world with a bot in it a card under the table asks about real cover (17.4). A phone shows four columns of fixed width, so Tags and Out are whole beside any name; my own row is scrolled into view when it stands far down.

The numbers count up with a soft tick and close with one note (`ui_done`); a tap lands them at once and nothing ticks any more.

### 15.6 The shop
- Tabs as before (`#shopTab-*`). **Weapons**: a bar of kinds, at most four large pictures with the price and "From level 8" together, all in one view without scrolling: two or three side by side, four in two rows and one alone with the words beside the picture (`data-n`). **A weapon's page** (`gunPage`): the picture, `Try it` on it, one gold button (`Buy 1,200`, then `Take it · Instead of Pulse Rifle`, then "In your hand"), and on the right four bars
  in plain words (Power, Speed, Range, Steady) with a mark where the weapon in my hand stands, and an arrow only where the bars differ by enough to be seen (3 of 100; in the numbers every difference counts). "All numbers" (`#shopNums`) turns them into the exact ones of `gunfacts.js` with the shots to down. The upgrade says what it adds.
- **Finishes and tracers**: the picture of what is looked at on the left with the one button (`#shopTake`), all of them on the right. Natural finishes first, bright ones after them; nothing anybody owns goes away.
- A weapon taken in hand is heard being drawn (`econ` with `why: 'slot'` in audio.js).
- Buying asks once, says what will be left, then shows the thing new in its place with the next step in gold.
- **Nothing speaks of missing cash**: a button that costs more than there is keeps its word and price and is dim; a press shakes it and a screen reader hears why. No dot, no pop-up, no voice.

### 15.7 Settings, How to play, pause
- Settings: five tabs, `#cfgTab-` / `#cfgPane-` `controls sound picture place more`, the last one open is remembered while the page is. A control is there only where the device has the thing: vibration where the browser can, mouse settings where a mouse or a gamepad is. Sound has "You listen with: Phone / Headphones" (`cfg.ears`, 6.14). A key added to `DEFAULT_CFG` gets a control under More by itself.
- How to play: Aim, Fire, Scope, Reload, a picture and a line each. Everything else is folded away under its heading (`.sc-fold`).
- Pause: how the match stands in one line ("Wave 3 · 2 bots left · 3:12 left"), `Resume`, the volume, Settings, End run or Leave match (two taps).

### 15.8 How it was measured (`tools/walk.cjs`)
A new player's way in photos, with taps, seconds, words on the screen, how much of a page fits and the smallest letters: `node tools/walk.cjs --only first|friends|sheets|match|end|shop|buy|words|trouble|still --size 932|844|667|640 --tag name`. Photos go to `shots/walk/`, never into the repo.

### 15.9 With friends in the real world: into the match, out of it and back
Overrides 13.5, 13.6, 13.12, 13.16, 15.2, 15.3 and 15.5 where they disagree. Walked and photographed with `tools/irlway.cjs` (two to six phones, a scene for the camera, a stand-in for the finder); host rules in `test/unit/way.test.mjs`.
- **Time to walk apart.** Friends stand beside each other when the host taps Start. In the real world with two or more real people in, the countdown is `WALK_APART` (const.js) from Start to "Go": Room 10 s, Yard 15 s, Field 20 s (`startSeconds`; the host sends it as `phase.countdown`, an older page counts it
  down like any other). Solo, practice, the range and a host alone with bots keep `RULES.countdown`. Until three seconds are left `G.clock.walk` is true: the picture is clear (no plate, no shield and no ring at a friend either), the weapon is down, nothing of the HUD shows but the pause button, one large line "Walk apart" with the seconds and one small line
  ("Look up. Three big steps or more." in a Room, "Look up. Spread out." in a Yard and a Field). The phone buzzes once at the start and once at three; a friend's phone gives the sound of the start too. Then the 3-2-1 as ever, with the card of the match, its sounds and its voice. The line of the floor look waits until the 3-2-1.
- **Everybody gets ready in the lobby.** The host is asked what a friend is asked, as soon as his link is on its way (1.2 s later, so that "Link copied" can be read) or the first friend is in, whatever comes first (`autoReady`): the note "Before you play" once a phone, and its tap asks for camera, motion and, where the place counts, location.
  Who knows the note is asked in the tap on Copy link itself; an iPhone, which answers only inside a tap, shows the note in between. A refusal is said once, on a card with `Try again`. A note that was closed does not come back: Start asks then. After Start nothing is asked any more.
- **A phone that is still loading.** What finds people in the picture is about 9 MB the first time. Every phone says how far it is (`find`), and its row reads "Getting ready" meanwhile. Start is never refused for it: everybody walks apart, and if it is still not there `PHONE_HOLD` (3.9 s) before "Go" the clock stands (`holdForPhones`), and "Go" is never more than `PHONE_WAIT` (10 s) later for it, however often a phone says it is loading; the small line says for whom
  ("Getting Mia's phone ready"). A phone that failed, said no, lost its line or says nothing (an older page) holds nobody; nor does any where the places alone decide (`hit: 'gps'`). An older page is told the same countdown twice a second and stands at 4. In play, a pull while my own phone still loads and there is nobody but people to hit uses no round (`notYet`, client.js),
  and one line under the dot says "One moment, your phone learns to see people." With a bot in the match, or a person known by place, the weapon fires as ever.
- **Names.** In one garden "who is that" has to have an answer, so nobody is "Player 9747". Create game asks once a phone, before the first code is made, "What should friends call you?" (`openName(opener, then)`, `cfg.named`): one field and one button beside each other in the upper half, above the keyboard; Enter goes on. Who has typed a name before is not asked. On the page of an invite
  the field stands there anyway; the first Join with an empty field puts the cursor into it ("Type your name, or tap Join again."), the next one goes on. Who gives no name gets two short words, a colour and an animal (`readyName`, const.js: 104 of them, none of a bot, a weapon or a team). A stored name of the old kind is replaced when the page loads (`cleanProfile`), one that was typed never is;
  a phone with an older page that still calls itself so gets such a name from the host (`cleanName`, host.js). The link carries only a name somebody typed.
- **The friend is faster than the host.** Right after a link was sent the host's phone shows the chat, and a phone lets a page sleep then. So the page of an invite waits: 4 s without an answer, or a code nobody knows yet, and it reads "Waiting for Mia" ("Waiting for your friend" without a name), "It goes on by itself.", with my name and `Home` (`waitForHost`). It knocks again every 3 s, after
  a minute every 8 s, for ten minutes (`nextTry`, net.js), only while the page is in front, and goes straight into the lobby; nothing is asked of the phone on the way, there is no tap (`Flow.join(code, { again: true })`). After a minute the line says "Ask Mia to open the game.". While one try is open the guest calls again every 4 s as long as the other phone has sent nothing back (`UNHEARD`).
  A host who says that the game is over ends this at once ("This game has ended"). In the host's lobby the line beside Start says after the link is sent "Stay on this page. Your friends come in here."
- **A lost line.** A reload, a call or a dead spot is not leaving. Whoever's line goes away in a match without `bye` keeps place, health and score for `LINE_KEEP` (20 s, `loseLine`, host.js; `p.lostAt`), and the round goes on with him in it. The others read "Sam lost the line. 20", and the number runs (`toast {text, who, left}`, `lineToast`; an older page reads the words alone), then "Sam is back." or "Sam left the match.".
  Back with the same `pid` or on the same wire he goes on as he was; after the 20 s it is as when somebody leaves. The real person still stands there, so his friends can tag him all the same: his row in the snapshot is not `away`, for older pages too, and a reload is no way out of a fight. Bots leave him alone and his health does not grow. In the lobby and after the match nothing is kept. Leave says `bye` and is gone at once. A friend with an older page who taps Leave does not say it, and nobody can tell him from a reload: he is waited for like one; so is whoever closes the page.
  The page that was loaded again goes back by itself, without the card and without a tap ("Going back in…", `backIn`; `Flow.seat()` keeps the code for five minutes in the storage of this one tab; Leave and the end of the game forget it). Until that page has a fix of its own it says 0, 0: the host leaves him where he was last known to stand, and tells his page (`spawn`). Who is out of a round without having been tagged reads "Round over", not "Tagged out" (`fell`).
- **The next round.** With friends the gold button of the results reads "Next round": one tap of the host and every phone is in the countdown, with its time to walk apart and no lobby in between (`Host.next`, `Flow.again`). Where it cannot start (nobody left, a place missing that the match needs) the lobby opens and says what is missing. To change the match or to wait for somebody there is the quiet
  button "Lobby" (`#btnLobby`, `Flow.toLobby`, `Host.rematch`). His friends read "Mia starts the next round." Their phones say a `hello` when the result is in and whenever something is bought or put on over it, and the host takes that for the next round (`onHello` in phase `end`); a friend with an older page plays on with what he had until the lobby opens again. Alone it stays "Play again".
- **Two friends are a duel** (`src/core/duel.js`, `rival`: I, one more real person and no bot, in any mode but Last Stand). Inside it is the same match; in words there is no team: the lobby has no team columns (not for one alone either), its match line and the card of the 3-2-1 read "You against Mia", "One life each.", the score reads "You 1 : 1 Mia", and the end says what happened in one line (`duelEnd`): "You got Sam", "Mia got you",
  "You got each other", "Sam left". A win by number or time keeps Victory and Defeat with "You 40, Sam 31.". The results show one table without Ember and Frost. As soon as a bot or a third friend is in, everything reads as before. With three and more friends the small line of the end names the last tag: "Mia got Omar" (`lastTag`). With friends in the real world the band of the end stands at the top of the
  picture (`.h-end.is-high`), off the friend and the OUT over him, in the place of the score.
- **A phone without a location.** Outdoors with three and more the place helps to tell people apart (`hit: 'both'`); no phone can hold the others up with it. Who has none is waited for `FIX_WAIT` (10 s) from the moment he came or the game was moved outdoors (`needFix`, host.js); then the host reads "No location from Sam. You can still start.", and that row reads "No location". On his own page a no to the location is no mistake there:
  "You are ready", nothing red. Only Hold The Zone and the tag check by location alone (`placeOnly`) still need every place.
- **A phone that cannot aim.** Every phone tells the host whether it feels its own motion (`aim`, 4.2). Its row reads "Cannot aim yet" on every phone and the host "Sam's phone cannot aim yet. You can still start.": nobody is called ready who would stand there with a dot that does not move.
- **Who is out, who comes late** (one-life rounds with friends in the real world, `tickRespawn`, `.h-respawn.is-pals`). Out: "You are out", "Caught by Mia", "Step aside and watch", and who is still in by name ("Still in: Noah, Lina", four names and "+ 2"); after 3.5 s it docks at the top and the round can be watched. Somebody who joins while a round runs has a page of his own
  (`#hud.late`): "You are in the next round", how long this one lasts at most, who plays, and the gold button "Get ready" (`#btnAimAsk`), which asks for camera and motion now, in his tap, so that the next round finds him ready. No weapon, no buttons, no score (it is not his), no tape round the screen, and no black picture while his camera is off (`#hud.blank`: the page of the lobby). It goes by itself when the next round starts. Who is out of a one-life round, or not in it yet, does not hear "Supply drop inbound" (`say` in client.js).
- **When joining fails** every reason has its own sentence on the page of the invite, within 5 s, and one way on:

  | What | What he reads | What helps |
  |---|---|---|
  | nobody answers (his phone shows the chat) | "Waiting for Mia", "It goes on by itself.", after a minute "Ask Mia to open the game." | nothing to do; `Home` |
  | both phones answer, no line comes up (`walled`, net.js) | "Your two phones cannot reach each other yet. Join the same Wi-Fi." | goes on trying |
  | no internet | "You are offline. Connect to the internet and try again." | goes on trying |
  | the match server | "Could not reach the match server. Check your internet and try again." | goes on trying |
  | opened inside another app, no camera there (`elsewhere`) | "Open this link in Safari to play." (Chrome on Android) | `Copy link` |
  | the host closed the game | "This game has ended", "Ask your friend for a new link." | `Create game` |
  | camera, motion or location refused | the headline of his lobby, see 15.2 | `Try again` |
  | his line is lost in the match | "Reconnecting…" beside the health, once (no second one in the corner) | goes back in by itself |

## 16. The room: running the depth network, and the phone check (`src/room/`, `src/client/check.js`)

`fit.js` and `memory.js` are chapter 19, what the game does with it all is 17 and 18. Here is everything that carries a camera picture to them and their answer to the game.

### 16.1 The parts

| file | what it does | runs in |
|---|---|---|
| `route.js` | which way can this phone run the network; the words for every reason why not | page |
| `files.js` | the files: brought in pieces, checked, mended, kept, forgotten | page and worker |
| `depth.js` | the page's side: **the only file `room.js` has to import, with `swapMemory` of see.js** | page |
| `pace.js` | when to look, when to look less, when to step down | page |
| `worker.js` | runs the network, reads the small picture, calls see.js | worker |
| `see.js` | picture in, metres with sharp edges out; the floor look; the memory's arrays | worker (`swapMemory`: page) |
| `delay.js` | how old the camera's pictures are, from how far they move while the phone turns | worker |
| `known.js` | the picture the phone is tried out with, and the answer it has to give | worker |

### 16.2 The interface

`mods.Depth` (made in main.js by `depthHere(Store)`):

```
await Depth.can()            { route: 'gpu' | 'cpu' | '', why }   asked of the browser; nothing is loaded. About 12 ms once, only where the processor is in question
await Depth.has()            are the files on this phone
      Depth.size()           { wire, disk } bytes for this phone's route (after can()): 22 MB (gpu) or 25.6 MB (cpu) over the wire
await Depth.get(say)         only after the player said yes. say({ part: 0..1, done, total }) -> { ok, why }. Loads, checks, tries the phone out
      Depth.halt()           stop the download (what has come stays; get() goes on from there)
      Depth.away(v)          the page goes out of sight (true) or is back (false): depthHere() calls it on visibilitychange, pagehide, pageshow
      Depth.notice           address of the licences beside the game, or ''
await Depth.forget()         files and the note about this phone go
await Depth.start({ video, poseAt, onAnswer, onMemory, onState, onLag, turned }) -> true when it looks
      Depth.update(now, { moving, calm, cut, rate, hush })     once a frame while a match runs. No call, no look: menus and pauses cost nothing
      Depth.floor(true) -> bool,  await Depth.floor(false) -> { ok, sure, why, looks, tilt: { x, z }, hfov, lensSure }
      Depth.stop()           the worker stays 45 s for the next round, then it goes
      Depth.state            'none' | 'absent' | 'rest' | 'start' | 'on' | 'off';  Depth.why, Depth.words() (one short line for the player, or '')
      Depth.ms, .heap, .looks, .lag, .route, .step, .w, .h, .ways        for the phone check and tests;  .force = 'cpu', .slowMs: tests only
```

- `now` = `performance.now() / 1000`. `calm` = `Room.calm`. `cut` = `Vision.cutAt === now`: the person finder cuts out its picture in this frame. `moving`:
  the player walks (turning is seen from the pose).
- `poseAt(t, out)` -> true, or false while there is no pose. `out = { yaw, pitch, roll, hfov, eye, x?, z? }`: degrees as `Engine.poseAR` uses them, the angle
  across the WHOLE camera picture, metres over the floor, and where the player stands (x east, z south, in the same axes as that yaw). `Sensors.poseAt(t, out)` gives `turn`, `yaw`, `pitch` and `roll` for any moment of the
  last second, counting on past 360. **Give Depth `out.yaw = out.turn`**: `yaw` follows the compass and wanders by a degree or more, `turn` does not. The memory's directions are
  then those of `G.pose.turn`: turn a point of the game by `pose.turn - pose.yaw` about the phone before asking. With x and z the memory walks along with the player; leave them out and it stays where it is.
- `onAnswer({ d, cut, rgba, w, h, view, fit, light, against, floor, ms, all, at })`. `view`: the pose at the moment `at`, when the picture was TAKEN. `d`: Float32, 1/metres along the
  viewing axis, edges sharpened along the edges of the picture; **null = no metres this time**, `fit` is null too. `rgba`: the picture the network saw, its raw
  answer (0 far, 255 near) in the fourth byte. `w` x `h` is 322 x 182, one step down 280 x 154. `cut`: from where on somebody is hidden, for the chip (17.2); without metres only what the floor proves, or null: hide nobody. `light`: how bright the picture is, 0..255.
  `against`: it contradicts what is remembered. `floor`: nothing is known yet and this look saw too little of the floor to begin with (19.1).
- `onMemory(m)`: `if (swapMemory(M, m)) ...` with one `M = new Memory()` on the page. Arrays change places, nothing is copied or looped over (`Memory.pack()` and
  `load()` of memory.js do the same with a loop: 0.7 ms on the page at full speed, 3 ms four times slower; Depth does not use them). Call `M.tick(now)` so that it forgets.
- `floor(true)` when the player is asked to turn with the phone at the bare floor: looks come at the quick rate. `floor(false)` about 3 s later. The answer
  takes about a second. Afterwards every look knows the lean of the floor, and the memory holds all looks of the turn. `hfov` with `lensSure` over 0.5 is the
  camera's real angle: the worker uses it from then on by itself; the page should take it over for what it draws (`Engine`), and may keep it.
- Without a floor look everything works too, only the first metres wait for a look that shows enough floor: an eighth of the picture where it runs out nine metres (out of doors), else a quarter of it, the phone tilted some 25 degrees down. Until then every
  answer has `d: null` and `floor: true`, only what the floor proves hides (`cutFloor`, 17.2), and the game asks for that look (17.3).
- Every answer and every memory belongs to the game until the next one of its kind has come. Do not keep them longer: their arrays go back to the worker.

### 16.3 Which way a phone takes

Asked before anything is downloaded, from what the browser says about itself:

1. **'gpu'**: WebGPU with `shader-f16`, and JSPI. onnxruntime-web 1.31.1, its jspi build, `net-gpu.onnx.gz` (4-bit numbers). Not on a software chip.
2. **'cpu'**: WebAssembly SIMD, one thread, `net-cpu.onnx.gz` (int8), only with 4 cores and 4 GB (where it says so), and only where a 12 ms try of the
   processor (`predict()`, 95 bytes of WebAssembly) guesses under 900 ms a pass. After the download the real pass decides: the middle of ten over 600 ms = no.
3. **''**: nothing. The game plays as it always did; `words()` says why in one line.

Where the graphics route comes up but gives the known picture WRONG distances, the note says `nogpu`, and `can()` answers with the processor route from then on (another
download, so `room.js` says so in one line and the card asks once more before the next match). `nogpu` stays when he switches it on again in Settings: before, that forgot it, and the chip was tried, and wrong, again. Too slow or an error on the chip is the end of it for this version: the processor would be slower still.

Who has what (read at the source on 24 December 2026):

| | WebGPU + shader-f16 | JSPI | route |
|---|---|---|---|
| Chrome on Android 137 and later, on a chip that has half floats | 121 | 137 | gpu |
| Safari on iPhone with iOS 27, and Chrome, Edge, Firefox there: they all run what iOS brings | 26 | 27 | gpu |
| the same with iOS 26 | 26 | no | cpu, if the phone is quick enough |
| the same with iOS 16.4 to 18 | no | no | cpu, if the phone is quick enough |
| Firefox on Android, older phones | no | 153 | cpu, if quick enough, else none |

- JSPI in Safari 27: https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes, https://webkit.org/?p=17967; all browsers:
  https://raw.githubusercontent.com/mdn/browser-compat-data/main/webassembly/jspi.json
- WebGPU and shader-f16: api/GPU.json and api/GPUSupportedFeatures.json in the same collection.
- **An iPhone 14 Pro Max** (six cores, 6 GB) says 4 cores (WebKit says 4 or 8 and nothing between, and 27.3 tells some scripts one and some the other), says nothing about its memory, and has the
  worker's canvas, the unpacking (`DecompressionStream`) and `requestVideoFrameCallback` since iOS 16.4: nothing in the list refuses it. iOS 27: gpu; before: cpu, when the try says so.
  Safari 27.3 mended WebGPU programs that were translated wrongly without a word (its release notes): an iPhone with 27.0 to 27.2 may get the known picture wrong.
- **What the browser calls itself** (`agentOf`) is part of the verdict's key: the name and version of Chrome, Edge or Firefox for iPhone, or Safari's number with its small step (27.2, 27.3), and the
  iOS it says. Before, Chrome for iPhone (`CriOS/143`) had no name at all, so a "no" stood for ever, through every update.
- Why the third build ("asyncify", which needs no JSPI) is not offered to iOS 26: https://github.com/microsoft/onnxruntime/issues/26827 (memory up to about
  5 GB on iPadOS 26, then the page dies; the plain WebAssembly build is stable), https://bugs.webkit.org/show_bug.cgi?id=304810, https://bugs.webkit.org/show_bug.cgi?id=311598.

**Is the processor route worth it?** Measured (node, wasm, one thread) on one core of a 2.3 GHz server: 482 ms a pass (int8, 322 x 182), 264 ms at 252 x 140. A new iPhone or a top
Android core is quicker than that core; how much, only the phones say. One look every 1.2 to 1.5 s (40 % of the time) is enough for a room that stands still,
because the memory holds what was seen; it is not enough for a player who runs. So it is offered, but only where the phone itself proves it, and it steps down like
the other. 252 x 140 is never used: it hid 64 to 109 of 1254 open soldiers, 322 x 182 hid 6 or 7.

### 16.4 The files

- `assets/room/`: `net-gpu.onnx.gz` 17.6 MB, `net-cpu.onnx.gz` 21.8 MB, `ort-gpu.wasm.gz` 4.4 MB, `ort-cpu.wasm.gz` 3.8 MB, `net-find.onnx.gz` 6.1 MB (the finder of people, 11.2.3), `net-pose.onnx.gz` 3.4 MB (the points of the body, 11.2.4), `ort-*.mjs`, `NOTICE.txt` (page, commit,
  sums, what was changed, both licences), `LICENSE-Apache-2.0.txt`. Largest file 21.8 MB, all together 57.1 MB in the repository.
- **The two networks of real cover are not the published files as they come**: `tools/room-net.py` makes them out of those (17.10). Whoever takes a newer file runs it again, puts the sums into `NOTICE.txt`, makes the answer
  under Python for `test/e2e/room.cjs` anew and looks whether the known picture (16.6) still gives over 0.99. A phone that has the older network brings the new one before its next match in the real world.
- `build.cjs` (`buildRoom`) bundles the worker twice (once with each runtime), packs it, and cuts everything into pieces of half a MB:
  `dist/room-<route>-<run|ort|net>-<n>.bin`, already gzipped. The table of pieces (length, SHA-256) goes into the game as `__ROOM__`. The page only learns that a piece has come (it may not use `fetch`), so the pieces are
  what the progress is made of: on a slow line 2 MB pieces stood at 0 % for a minute.
- On the phone they lie in a cache of their own, `prismroom-1`. `app/sw.js` clears only what starts with `prism-`, so a new version of the game leaves them.
  A piece is asked for as `...bin?v=<its sum>`: the same model is never loaded twice, and a changed worker costs 41 to 55 KB. They are not part of what installing the game stores,
  and the service worker does not touch their requests.
- **A download that was cut short goes on.** The switch stays on (`cfg.cover`), and at the start of the next match in the real world `room.js` brings the pieces that are missing, once a visit, quietly behind the
  game, if the yes was for these very files (17.4: a new network is asked for anew); pieces that are here are not loaded again. A line that broke for good says so, turns the switch off and lets the card ask once more.
- **Licences.** `dist/room-notice.txt` (352 KB, loaded only when somebody opens it: How to play, Real cover, "Open-source licences"; it is kept in `prismroom-1` with the pieces, and in `prismfind-1` with those of the finder of people, and comes anew whenever a piece does, for it may name more than the old one; `app/sw.js` answers with it when there is no network, with the finder's first) = `NOTICE.txt`, the Apache licence of the network, and
  `ORT-NOTICES.txt`: ThirdPartyNotices.txt of onnxruntime v1.31.1, word for word, for what is built into the runtime (protobuf, Eigen, FlatBuffers, Abseil and more). A unit test holds the names.
- **Asked for past the browser's own cache** (`cache: 'no-store'`), or the same 22 MB would lie on the phone twice (Chromium, files on disk after 21 MB: 21 MB in its own cache before, 1 MB now).
- **Switched off while it comes** (`stop()`): the requests are cut off at once, what has come stays; switched on again it waits for that and goes on.
- **Too slow is said only after four tries.** On the processor way a short try (12 ms) foretells how long a pass takes. In a busy moment it says too much, so a phone that seems too slow is tried again after 0.5, 2 and 5 s, and the best try counts (`AGAIN`, route.js).
- **What can go wrong has its own words** (`WHY` in route.js): `space` (a full phone: what did fit is deleted again, but never a network that was here before), `store` (a browser window that keeps nothing),
  `stale` (the page was left open over a new version of the game: only the small worker, straight from the server, is another one than this page wants: "Reload the page to get the new version."), `net`, `files`.
- Every piece is checked when it comes and again when it is read. A cut or damaged one is thrown out and brought again (4 tries: 0.6, 1.8, 4.5 s apart), three at a time.
- The worker is started from the kept bytes, the runtime gets its `.wasm` as bytes: after `get()` nothing is loaded from anywhere, and it works without a network.

### 16.5 Looks

- 2 a second standing, 4 while walking or turning to a side not seen for 8 s. `Room.calm` 1: half, 2: a quarter; only `render/order.js` sets it (14.13). Too dark to see anything (17.3): one every 3 to 6 s, only to find out that there is light again, and at once when the game's own measure of the picture (`Vision.tone`) says so. The network works at most 40 % of the time.
  In the floor look (about 3 s) it may work without a break, up to 4 a second, so that a phone with passes of half a second still brings six looks of it. The same moment that forgets what was seen (he walked, the sensors slept) ends that pace too: before, whoever walked off as the 3-2-1 ended had 4 looks a second all match.
  One look at a time, never in the frame of the person finder's cut.
- The whole camera picture, upright (when the page is locked upright `turned()` says so). It leaves the page as a `VideoFrame`: a reference, no drawing. Because
  a browser might give such a frame black or on its side, the first look goes both ways, drawn by the page and as a frame, and the worker compares them
  (`sameWay`); again after the phone was turned round or the camera changed. Where they differ the page draws as before.
- **The age of a picture.** `requestVideoFrameCallback` says when it was shown, sometimes when it was taken. The rest is measured: while the phone turns, up to 120
  pictures of 24 rows go to the worker with the yaw of the 250 ms before; `delay.js` finds the delay at which picture shift and turn fit best. Until then 80 ms.
  The result is kept (`note.lag`), reported (`onLag`), and `Sensors.cameraDelay(s)` takes it over for the picture under the game as well.
- **Steps**, never up again in the same match: 322 x 182; the same half as often; 280 x 154 half as often; off. A step comes when the middle of five passes is over
  400 ms (gpu) or 600 ms (cpu), or when the game's own frames are a quarter longer, and over 1.14 times what the game's rate allows (19 ms: 60 a second is what counts, on a faster screen too), while the network works than while it rests; or by a little, when too few pictures come and the network has a part in it (`less`, 14.13: the first one at once, the others only when a smaller picture was no cure) (it measures anew after a step of the governor or the night picture: `Depth.settle`). Three failures in a
  row, more than 1000 MB, or no answer for 8 s twice: off for this match. The match itself never waits for any of it.

- **What it costs the page.** Measured with a stand-in for the network that answers after 90 ms (on a phone the network runs on the graphics chip), by the thread's own clock.
  Processor slowed four times, 1920 x 1080 camera: 1.5 to 1.8 ms of script a look, 2.7 while the age of the picture is measured (quiet machine; 2.3 to 4.4 on a full one).
  In a match, blocks with and without looks in turns, slowed four times: frames of 50.0 ms in the middle and 99.9 at the 95th of 100 both ways, script 9.6 ms a frame without and 9.2 with
  (1150 frames each, 156 looks): no difference to be seen. At full speed 4.39 and 4.58 ms of main thread a frame. Drawing the picture small on the page instead cost 77 to
  126 ms a look here (software graphics; a phone's chip does it much faster, not measured). Without the files nothing runs: `tools/phones.cjs` before and after, side by side, the same within noise.

### 16.6 What is kept about a phone

`Store` key `room`: `{ v, ok, why, ms, like, step, tries, died, live, lag, nogpu }`. `v` = route, model and browser version: another one is tried out again. `ok`, `why`: the verdict.
`ms`: the middle of ten passes. `like`: how much the answer to the known picture was like the right one (0.97 is asked for; 0.997 is normal). `step`: 0, or 2 where only
the smaller picture is quick enough. `tries` counts starts that never came up: after two (the page died, or it threw) this phone is left alone. A page the player closed or left while the network
came up is not one of them (`Depth.away`). `live` is the same for the match itself: a mark that stands while the network runs and is taken away when the match ends, whatever the end, and when the page is hidden
or closed. A page the phone killed leaves it there. Two such matches (one that ends well halves the number) and it rests: "The page closed twice while it ran."; the switch in Settings is the new try. No real phone that does this is known. `lag`: the camera's delay in seconds.
No picture, no distance.

### 16.7 Privacy

`getImageData` in `worker.js` is the one place where the camera picture becomes numbers for the network of real cover; the test that watches the source knows it by name. The picture stays in the
worker's memory until the next look. The finder's worker has one of its own (11.2.3): the cut round a person (11.2.4) is made from the same picture, in the same memory, and is gone with the next look; what comes out are numbers about shoulders, arms, hips and legs, never about a face, which stay in the page too. Nothing about the room leaves the phone, nothing is stored.
The light outdoors reads the position too, if the player has already given it, to know where the sun stands (13.20): a sum in the page, nothing is asked for and nothing sent.

### 16.8 The phone check (Settings, Real world, Phone check; only from the home screen)

`src/client/check.js` measures, `src/ui/check.js` shows, 12 rows on one landscape screen: phone, browser, graphics chip, frame rate and worst frame, sound, line to
friends, camera size and rate, turning, compass, steps, finding people, real cover. About 20 s. "Turn slowly from left to right." The line to friends is opened between two
ends on the same phone (the quick second line too): it says that this browser can, not that two networks can. Real cover runs only if its files are here; else it says "Can do it, not downloaded yet" or why not.
**The last real-world match** (`src/client/lastmatch.js`, counted in `main.js`): pictures a second in its first ten seconds and in its last ten, held at 30 by the browser or not (0 never, 1 for a while, 2 at the end; the governor's trial tells, 14.13), the ladder's step and the warmth at the end,
the camera's size and how many pictures a second it really gave, milliseconds a look of real cover and of the finder took (0: it did not look), seconds played. Pauses and time away do not count; a match under 5 s is not kept. Written when the match ends or the page is
hidden, into `profile.last` on this phone and nowhere else. It is the 13th row, "Last match: 60 a second at first, 30 at the end". If the browser held the page at 30, in that match or now on the home screen (`held`: nine of ten gaps
between 28 and 39 ms), the line below says so: "Your browser held the game at 30 pictures a second. What helps: Low Power Mode off, and let the phone cool down." (other phones: "battery saving off"). No page can switch that off itself.
Below: 24 letters, `PC-22B6-PKE7-...`: the same facts packed; 32 when a match or `held` is in it. `node tools/phone-code.mjs <code>` prints them, old ones too. Any single wrong letter, and two letters that
changed places, are noticed. "Nothing was sent. A picture of this screen is enough to show it to somebody."

Fields in order: `FIELDS` in check.js (version 0, 24 letters), then `LATER` (version 1, 32 letters). Both are nearly full: what comes next needs a new version with more letters. Never change the order of what is there.

### 16.9 Threads (cross-origin isolation): looked into, not switched on

A service worker could add the two headers that allow threads; the processor route would get two to three times quicker. What it would meet:
- the person finder: script and wasm from jsDelivr answer with `cross-origin-resource-policy: cross-origin`, the model from storage.googleapis.com allows CORS: could go on.
- PeerJS: WebSocket and WebRTC are not covered by these headers. Reasoned, not tried.
- **rewarded ads (`src/client/ads.js`, Google Publisher Tag) do not support such pages**: https://developers.google.com/publisher-tag/guides/cross-origin-embedder-policy.
- `credentialless`, the mild form, exists in Chrome only, not in Safari and not in Firefox on Android.

So: not while ads are planned.

### 16.10 The whole chain, measured

`test/e2e/room-real.cjs`: Chromium, the game's own sensors, camera practice running, the real network on the processor (int8, 322 x 182, 0.8 to 4 s a pass here, so the player turns
slowly), told a camera angle of 60 degrees where 66 is true. Rendered rooms with known distances. A soldier's points at 0.5, 1 and 1.5 m height, 2 to 5.5 m away:

| room | angle found | metres off (middle / 90 of 100) | behind something: found | in the open: wrongly gone |
|---|---|---|---|---|
| living | 66 | 5.4 % / 17 % | 127 of 137 | 4 of 142 |
| kitchen | 66 | 5.2 % / 11 % | 192 of 195 | 1 of 99 |
| yard | 66 | 2.5 % / 11 % | 21 of 23 | 0 of 282 |

Measured again after the reviews (17.9). After the floor look every look had metres, in the kitchen and the living room none before it (19.1).

The age of the camera picture came out as 83 and 61 ms in two runs where the test room drew pictures 80 ms old; on the other runs too few pictures came between passes of seconds, and it
stayed at the 80 ms a phone starts with. The test phone's clock itself shakes by some 10 ms on a full machine. In pure tests (60 made-up turns) the middle error is 1.3 ms, the worst 7.6.
One flaw seen in the living room: the far strip of the table top was read as floor behind it, so it does not cover there; a soldier is shown, as decided.

### 16.11 Tests

- `node --test test/unit/room*.test.mjs test/unit/check.test.mjs`
- `node test/e2e/room.cjs`: real download, damage and repair, the REAL network on the processor against the Python answer, the phone check (it asks first), a visit without a network.
- `node test/e2e/room-real.cjs [living|kitchen|yard] [--only look|age]`: the whole chain in a rendered room (`tools/realroom.cjs`), judged by true distances. Skips where the rooms are missing.
  Looks with metres are counted after the floor look: before it no look has to have them (19.1), and it says which have none.
- `node test/e2e/screens.cjs --only check`: the screen on five sizes. `test/e2e/app.cjs`: the installed game leaves `prismroom-1` alone and never stores it by itself.
- `tools/room-known.py`, `tools/room-known.mjs`: how the known answer and the Python answer were made. `tools/room-net.py`: how the two networks were made.

## 17. Real cover in the game (`src/room/room.js`, `src/render/cover.js`, `src/room/cut.js`, `src/ui/realcover.js`)

Real walls, doors, sofas, people and hedges that the camera sees hide what the game draws behind them: a bot behind the sofa shows its head and
chest, a bot behind the door frame shows half of itself, a bot behind a wall is not there to be seen. How the network runs is in 16, how its answer
becomes metres is in 19. This chapter is about what the game does with it, 18 about the rules. Comments in the code call it "SPEC, the real room".

Said earlier and no longer true with Real cover on: in 11.3 "drones, markers, tracers and effects" lie over everything. With Real cover off, or on a phone that cannot do it, it still
holds, word for word: bots are drawn over the picture and real things do not stop them.

Rules that stand above everything here:
- When unsure the soldier is SHOWN. A soldier wrongly cut in the open is a new fault; a soldier wrongly shown is the game as it was.
- Each phone judges its own view of its own room. No picture, no depth and no memory of the room leaves the phone or is stored. What goes over the wire is in 18.6: the names of the bots a
  phone cannot see, up to three places where one would be in its player's reach, one height, one distance.
- Off costs nothing: in the training yard, in menus, with the switch off, `Room.update` returns after a few comparisons and no worker runs.
- No cover of any kind is built by the game. Real things are the only cover.

### 17.1 The one door: `Room` (`ctx.mods.Room`)

Everything else in the game asks here and nowhere else. Points and directions are the game's own (as `G.players`, `G.self`).

| | |
|---|---|
| `state` | `'off'`, `'wait'` (coming up), `'look'` (floor look), `'on'`, `'lost'` (`why`: `'dark'`, `'moved'`, `'blind'`) |
| `ready`, `sure` | do real things hide now; how firmly, 0..1, fades in 0.33 s both ways |
| `mapped` | is it also known where things stand? Not while only the floor's proof hides (17.2): `ray`, `touch`, `between`, `stand`, `along`, `beyond`, `way` then answer as if nothing were known, and the host places no bot by the room |
| `hides(x, y, z)` | is something real before this point, seen from this phone? The same numbers the chip cuts with, so picture and rules agree |
| `share(p, size)` | 0..1 of a figure at `p.x, p.z` that can be seen (nine points of a 1.8 m man) |
| `mapped`, `aside(x, z)` | for the bots: is it known where things stand (17.5); something was seen on that side whose metres nobody has, and the spot may be behind it: radians round the player to where that is not so, 0: nothing speaks against the spot |
| `ray(from, dir, max)` | metres to the first real thing, or `null` when nothing is known there |
| `normal(dir, out)`, `floor` | which way a real surface looks; `{ ok, sure, tilt }` of the floor look |
| `stand(x, z, out)` | where a bot meant for `(x, z)` can stand; `false`: nothing known there, spot unchanged |
| `free(x, z)`, `way(ax, az, bx, bz)` | may a bot stand there; may it walk there in a straight line |
| `wall`, `meets`, `between`, `touch`, `along`, `beyond`, `plan`, `hideFrom` | for the rules: chapter 18 |
| `notice` | address of the licences, for How to play |
| `onChange(f)`, `forget()` | state changes; everything seen and the files go |
| `calm`, `works`, `busy`, `give(why)`, `settle()`, `less(most)`, `alone`, `wish`, `rate`, `hush` | for `render/order.js` (14.13): look less, is it at work, does the network work right now, rest for this match, measure anew, the player asked for it again |
| `read(on)` | the HUD: the line of `ask` is on the screen, or another one is (13.10) |
| `ask`, `hold`, `load`, `offer()`, `answered(yes)`, `turnOn()`, `turnOff()`, `about()`, `cannot()` | for the screens and for the 3-2-1 |

Without an answer each question says what the game was like before: `hides` false, `share` 1, `ray` null, `stand` false, `way` true.

A guest whose host runs an older page (its `welcome` has no `hid`, 18.6) plays without: that host would not know whom he cannot see, and bots would shoot him through his walls.

The looks and the memory turn with `G.pose.turn` (sensors only, no compass, no jumps). The game's directions follow `G.pose.yaw`, which the compass and
re-centring move. Their difference is taken every frame; when it jumps nothing in the room moves.

### 17.2 Hiding (`cut.js` in the worker, `cover.js` on the chip)

- The worker makes two small pictures once per look: `cutLook` (322 x 182, for the last camera picture, with edges sharpened along the picture's own edges)
  and `cutMemory` (720 x 200, by direction, for everything outside it). Each point holds "from this distance on somebody is hidden", 0 = nobody. All care is
  in these numbers: a thing hides only what stands clearly behind it (`Memory.needs`: 5 % where the metres are good, 35 % far away, up to 6 % more in a dim picture), the floor hides
  nobody, edges come from the picture and metres from the memory, and what one look says against the memory counts only when the next one says it too.
- **Without metres the floor still proves something** (`cutFloor`). A wall two steps ahead that fills the picture shows no floor, so nobody can say how far it is; and a look that contradicts the memory has none to go by. But nothing lies under the
  floor: what is seen in a direction that goes down is at least as near as the floor would be there; and of two things in one picture the network says which is nearer, and about by how much. So everything in the picture gets a "nearer than this". 4 % of the picture have to
  say it, and half of it counts, because the ground may lie lower than the phone thinks (up to 1.6 m) and the network may err. It hides late (level phone, a wall at 1.5 m: from about 9 m on; pointed 12 degrees down: from 5 m) and never what is near. It asks no memory and
  puts nothing into it. On the page a look with metres counts for 1.5 s first, unless two looks in a row contradicted it or the phone has turned away from it (`ASIDE`, 30 degrees: whoever turns to a house wall has nothing of the yard he saw before); then the newest picture alone hides, and the memory is asked
  nothing until a look has metres again (`bare`). At the sky or a ceiling it says nothing. Who was behind the wall when the player looked at it is behind it still when he has turned away: for the rules (seen or not, may a bot shoot, is somebody sent to a friend who sees nobody) that side stays as it was seen, for a
  minute, until a look has metres or he walks (`turned`); where the memory has metres it decides, so a hand before the camera is no wall. Before, he counted as seen the moment the wall left the picture: a bot shot through the wall at his back, and a friend who saw nobody was not visited.
- **A wall one or two steps ahead, the soldier three to eight metres off** was what a player saw most: half of "nearer than this" is late there. Which of two things is nearer the network says far more surely than by how much. So whatever is as near as the thing the limit was read from, or nearly (`LIKE` 0.6), has the whole limit,
  and more than half of it counts where the limit itself is near (`CLOSE` 0.9 up to 4.8 m, half from 9 m on: there a lean of the phone or lower ground changes little of it). And what one look proved so counts for the next ones for `LASTS` 8 s, by direction, as long as they show nothing farther there (`makeNear`): a phone
  tipped down for a moment saw more of the wall. Level phone, a wall at 1.9 m: hidden from 5.4 m on; pointed 8 degrees down: from 3.8 m. Nearer than that nothing proves where he is, and he is drawn (18.3: bots do not go there). Made-up house wall behind a veranda, the network's own answers, share of what is behind
  the wall and still drawn, before / now: 4 m 82 / 81 %, 5.5 m 82 / 32 %, 8 m 74 / 18 %, 12 m 31 / 15 %; a plaster wall 80 / 65, 79 / 21, 65 / 12, 27 / 12 %. In the open 0.5 and 0.3 % are cut, as before; in a yard, an open field, uphill and under the sky nothing changed; in very fast turns 1.9 instead of 1.3 %.
- On the screen one triangle over the whole picture is drawn first and writes DEPTH only. Everything drawn later into the world, bots, their weapons, plates,
  health bars, turrets, drops, grenades, smoke, flashes, tracers, spent cases, shadows and contact spots, is cut by the chip's own depth test without any
  change to it. The own weapon and hands are drawn after the depth is cleared; the HUD is not on this canvas.
- What real things never hide: the marker over a real friend (he is a real thing himself) and the upgrades on offer. They are drawn into the nearest sliver
  of the depth range (`onTop` in actors.js).
- The mask is glued to the VIDEO: sensors' turn, pitch and roll without the kick of a shot, and the angle the picture has now, so the scope
  (`R.camZoom`) and the phone's own lens are followed exactly.
- A soft edge of about two pixels comes from the samples of the canvas (`SAMPLE_COVERAGE`, four draws moved by a quarter pixel, the three extra ones only
  where figures are). Without samples (quality "low"): one draw and a 2 x 2 pattern. The same four parts take turns when a new look comes in (0.12 s) and when
  cover fades, so nothing blinks. WebGL 2 is needed; without it the phone counts as one that cannot.
- A bot of which less than a fifth can be seen has no plate, no name, no red dot in the sights and no damage number.
- After lost graphics (`webglcontextrestored`) the two pictures are sent to the chip again with the next look.

### 17.3 The floor look

During the 3-2-1 (alone) or in the lobby (friends, as soon as the player turns the phone at the floor) one line and a small ring: "Point at the floor and
turn slowly". It wants 5 looks with floor in them and 50 degrees of turning, about 3 s on a phone with a graphics route. Alone the 3-2-1 waits for it 5 s at
most (`Room.hold`). Not done: the match starts all the same, and ordinary looks with floor in them do the work later. Done: a wave of fine dots runs once
over the real things for half a second, then nothing more. If the motion sensors slept or the player walked in the middle of it, what was seen is gone and
the floor look begins again by itself.

**In the match.** Before one look has seen enough of the floor (19.1) nothing has metres, and only who stands far behind something close by is hidden (17.2). Many players hold the phone up all through the 3-2-1, so the game asks once more when it is needed: from the 4th second of play on,
when for a second no look could say what a metre is, the same line and ring come right under the dot (where the name of somebody in the sights stands otherwise), as the last of the HUD's lines (13.10), for 7 s at most (`late` in room.js, step `ask`). One look down is enough; the ring is full after four.
Nothing waits for it, nothing is lost by ignoring it: soldiers are drawn whole as before. Again after 40 s at the earliest, three times a match at most, not while the player is out, not in the dark, and never with cover known.

When the metres are lost (too dark: mean brightness under 34 of 255, back at 42: in a rendered room at 29 whole heads were cut wrongly; two looks in a row that contradict the memory; sensors that slept; steady
steps without good GPS; no answer for 6 s) what is remembered hides nobody any more. The picture itself still does as far as the floor proves it (17.2), so a wall right in front of the player stays one; where it proves nothing, and in the dark, cover fades out in a third of a second and the game looks as it did before. It comes back by itself. That holds for up to three minutes of dark or of
the phone in a pocket (19.3, two ages); after longer the floor is asked for again.

**Looking elsewhere is not losing it.** Whoever looks at a house wall or into the sky gets no metres from there, but he has not moved, and the yard behind him is as it was. So where things stand (`Room.mapped`: the bots' plan, what a grenade or a blast meets) holds for 180 s after the last good look, unless the sensors slept or
two looks contradicted it. What the picture hides (`Room.ready`) is a question of its own. Before, six seconds of house wall and the bots forgot the yard: the only one walked out through its wall and shot from behind it.
**Nor is a step.** More than 1.2 s of steps that GPS cannot measure (none, or worse than 12 m), and nobody can say how far things are from him now. The picture hides nobody by them any more (`why` 'moved') and the floor is asked for. But he is still in the same room, a metre or two
beside where he was: until one good look tells it anew, where things stood goes on for the bots, as `mapped`. Before, a few steps wiped it, and for up to 40 s bots stood behind the walls and shot through them: hits from behind something real a match, before -> after, 16 simulated matches
each: living room with one bot 45 -> 18 (nobody in sight 27 -> 15 % of the time), court with three 49 -> 20 (20 -> 7 %), hall 42 -> 20 (28 -> 16 %).

### 17.4 The question and the switch

Once, with the results of the first match in the real world that had a bot in it, on a phone that can: a card "Real cover", "Bots hide behind your real sofa and walls.", the size
of the download (22 or 26 MB), that the picture stays on the phone, "Get it" and "Not now" (`coverCard`, `makeCoverCard`). There the player knows what it is for, Play again stands beside it, and nothing waits for the answer: before the first match every question
too many is one between him and the first shot. Playing on over the open question was no answer: it comes with the next results. After a match on the range nothing is asked. Never asked again, but for three cases: a line that broke for good; a graphics chip that got the known picture wrong (16.3); and a better
network in a new version of the game than the one on the phone: "Real cover got better. It needs one new download of 22 MB.", with the megabytes that are missing. "Not now" turns the switch off then, and what only the old network needed (up to 26 MB) goes from the phone (`Depth.tidy`). The note keeps which files the yes was for (`files`, `Depth.key`), so no other ones are ever loaded on it. The download never starts by itself; it runs behind the game with a thin
line ("Real cover 80 %" at the lower edge, with the dark edge of the HUD, 13.18; in the lobby in the action bar beside the reason for the wait, because free over the page it lay across a line of the cards), and goes on where it stopped when the page was closed in the middle of it (16.4). A phone that cannot says so once in one short line, after its first match in the real world with a bot in it (on the results, or at home), never over a match. What the phone can do is a question to its graphics chip (`Room.learn`): asked once on the first screen of a phone that can play in the real world and in the lobby of a real-world match, and
after a "Not now" or a phone that cannot only by the Settings. Settings has one switch "Real cover" with one line: what it does, how far the download is, or why
this phone cannot. A phone that was judged too slow (at the try, by the pace, or by `order.js`), one that is out of memory and one whose page died twice (16.6): the switch goes off with it (`cfg.cover` false, the reason in the note), no later match begins it again,
the line under the switch says why, and turning it on again is the new try; one that was too warm keeps its switch on and has real cover back with the next match. The night picture has no switch and no row in the
phone check: it needs no download and comes and goes by itself. Kept on the phone: `cover` in the settings and a small
note (asked, for which files, told why, why it is off, the camera's angle found by the floor look).

### 17.5 Bots do not stand inside things

Alone, the host asks the room (`api.room()` in `src/host`, null in all other cases) where a bot, a drop, a turret or an upgrade can stand:
- before a wall: at 0.85 of the way to it or nearer, by the memory's own ray in that direction, never at metres of our own;
- before or behind low things: 0.45 m before the front, or behind the back edge: 0.4 m past the last of it that is seen over its top (`depth()`: up the picture the metres grow evenly along a seat and jump
  behind the edge), 1.15 m behind the front at least, better 1.5. When the wall leaves no room there he stays in front;
- a low thing above which nobody has looked yet counts as a wall: a first look at a wall often knows only its lower half, and somebody behind it was a chest without legs;
- behind a person or a pillar with free room on both sides: as behind a sofa;
- never nearer to the player than 1 m, in any direction, known or not.

**Nobody comes through a wall.** Bots are set down before the camera has seen the room, so some stand where a wall turns out to be. Such a bot (his place is more than 0.6 m wrong) is not pushed out through
it. Can the player see him just now (inside the picture, and not hidden) and is the right place less than 4 m away, he walks there, at his own pace; before, the soldier the player was looking at was gone in one step and stood 1 to 10 m farther on in the same picture (once a minute
with one bot in a garden, 0 to 5 times in 25 minutes now). Any other is out of the game that moment (`p.away`: not drawn, not shot at, does not shoot, holds no zone, still counts as standing in a one-life round) and is set down whole at a place of the room
near where he was (`api.set`, faded in like every arrival), at once when there is one, but for 1.5 s not inside the picture if the player saw him go. The same at "Go" for all of them. When the room becomes known only after "Go" (a slow phone), the floor plan is made whole in that moment, before anybody is set down; and nobody is set down on the player's side of a bed or a table at his feet: a bot without a place there asks a quarter turn round the player the next time. A step that would be thrown back by more than a hand's width is not taken: he stops as
at a wall. At the edge of a thing, where it is open straight in front of or behind him as far as that step would have ended, he goes that way first, at his own pace, and so gets round the corner
(`round()` in `src/host/bots.js`; `test/unit/room.bots.test.mjs`: the real `Room` and real bots). The other phones never see any of it (this is for a player alone; with friends: 18.3); the client keeps such a bot as `v.outside`.

**How near.** Where the room lets them, bots keep the metres the sheet names (`SPACES.near`: 2.5 m in Room, never more than 3.5 asked here), and every way of the plan goes round the player.
`plan.seats(near)`: when at least ten of the sixty directions are known and hardly any of them (under 40 %, and under fifteen) leaves so much room, the room is small. Then one or two bots are in it at a time (two when eight
directions have 1.8 m), down to 1 m from the player; the others wait outside, and one comes in 0.8 to 1.6 s after a place gets free: the boss first, then somebody against the player when nobody there is, then who
waited longest. More in it than it holds: one the player does not look at goes. No page says these metres any more: the practice sheet and the sheet "Match" of the lobby (15.2, 15.3) name the place and nothing else, so the line "Bots come as close as 2.5 m, closer in a small room." of the older menus went with them. The rule stands, alone and with friends: bots come nearer to somebody whose phone knows no other place (18.3).
Measured with `homes.mjs` of the builder (real host, bots and Room, made-up looks at five homes, 90 s each, before -> after): nearest 0.22 -> 1.00 m in a kitchen of 2.9 by 4.7 m, bots in sight there 3.3 -> 1.6;
cut in pieces at a closed wall 4.4 -> 0.0 s (kitchen), 2.2 -> 0.1 s (living room); nearer than 2.4 m in a room with a door 83 -> 37 % of the time (the corridor behind the door leaves less).
With teams the player's own side never holds every place: one stays for somebody to play against (before, two of his own could fill a small room and he had nobody to shoot at for up to two thirds of the match).

**How far.** What was seen decides, not the sheet: a player in a farm yard who had picked Field got bots 9 to 26 m away behind a wall at 15 m, for up to 40 s at a time, and heard them. The causes and what is done now:
- `beside()` looked 12 m far, so whatever stood farther had "nothing beside it" and counted as a pillar with a field behind it: `stand()` and `along()` let bots stand behind every wall from about 11 m on. It looks as far as
  the question goes now.
- `plan.reach`: the metres one can stand from the player at most in three quarters of the directions seen (at least ten of the sixty); Infinity in open country. `C.spaceSeen` makes the play space of it (11.4).
- In directions nobody has looked in, nobody is set down farther than `reach`, and who walks there (sent off before the room was known) goes out and comes in nearer while the player looks elsewhere (`plan.lost`).
- What the camera never saw may be a house. A bot stays there `RC.back` = 6 s, then he comes round to where it has looked (`plan.side`: which way is shorter), and not straight back. When something is in his way there, or after
  12 s, he goes out and comes in where it was seen. Nobody waits for a bot who can never come out. The time runs whatever he does there
  (it once stood still while he shifted because he was stuck, and ran back at the edge of the seen part: one stayed 36 s in the house behind the player).
- The only bot there is (a match against one, or the others are out) comes in where the camera has looked, and that time runs `LONE` = 2.5 times faster for him: nobody else is there to play with. Before, he was set down in the house
  behind the player like any other, and the yard was empty for up to 14 s.
- With friends nobody is moved by these rules: no phone knows the other one's yard. Each phone says instead where a bot would be in reach of its own player (18.3).
Measured with `test/unit/yardmatch.mjs` (real host, bots and Room; made-up looks at a yard with a wall at 15 to 17 m, two pillars at 1.3 m, a house 2.2 m behind a player who never turns to it; 40 s each, on the ground and 0.35 m
above it), share of the bots' time wholly behind something real, longest time one of them was, before -> after: Field against bots 69 / 44 -> 19 / 16 %, 40 -> 12 s; Field, Last Stand 53 / 16 -> 10 / 8 %, 34 -> 2 s; Yard 12 / 10 -> 9 / 9 %;
Room 55 / 62 -> 28 / 19 %, 40 -> 11 s (five other matches of 60 s: 9 to 13 s). What is left is mostly the house behind the player and bots who hide on purpose. `test/unit/room.yard.test.mjs`.
One bot only, as in the recordings (45 s each; four matches before this chapter, six now): Field 83 -> 5 % of his time behind something, the yard empty for up to 45 -> 2.9 s; Room 40 -> 7 %, 27 -> 5.5 s; Yard 4 -> 5 %, 1.5 -> 1.6 s.
A bot who is set down where the camera looks is faded in like every arrival; that happens as often as before (about once in 75 s, four of five times in the first three).

Shots, sight, hiding, grenades and the way round a sofa: chapter 18.

### 17.6 Changes to the metres (`fit.js`, `memory.js`, `see.js`) made while it ran in the game

- The network's answer is not a straight line of 1/distance: near things read up to 1.36 times too far. `curved()` bends the line in ten parts by what memory
  and floor know, `straighten()` applies it before edges and memory.
- What looks like floor behind a thing the memory knows to stand well before it is no floor (`BEFORE`).
- A flat answer agrees with the floor along one line of the picture, whatever is there: only floor that runs from near to far counts.
- What the memory holds beyond the reach of the floor counts a quarter when a look is fitted.
- With slow passes a look counts longer (`old()`: 3 passes), or a slow phone would never have one.
- A look without an answer is a dead worker after 8 s or ten passes, whichever is longer, and seconds in which the page itself stood still (a call, a locked
  phone) do not count (`AWAY` in depth.js). Before, one long call in the middle of a look could switch Real cover off for the match.
- A known surface that all at once reads somewhat nearer (up to 1.5 times) has to do so from two directions at least 2 degrees apart (`TURNED`, `NUDGE` in
  memory.js). A phone held still sends one picture and its one mistake again and again: a wall at 4.9 m was moved to 3.1 m that way. Somebody who steps in
  reads far nearer and is believed after two looks as before.

### 17.7 Measured

These are the numbers of this chapter's builder; 17.9 has what was measured after the reviews.

Machine: 4 shared cores, no graphics chip, the network on the processor (0.4 to 2 s a pass). No real phone and no
graphics chip was measured. "Wrongly cut": points of a soldier that are gone though nothing real is before them. "Wrongly shown": drawn though something is.

**The running game in the rendered rooms** (real network, the phone turning 8 degrees a second for 90 s, points within 6 m):

| | soldiers | bots where the game puts them (`stand`): cut / shown | whole heads, chests cut | bots at fixed metres (as before): cut / shown | heads, chests |
|---|---|---|---|---|---|
| living room | 11865 | 0.3 % / 47.0 % | 0, 0 | 3.2 % / 22.2 % | 82, 27 |
| living room, other place | 11830 | 0.1 % / 35.3 % | 0, 0 | 0.3 % / 35.7 % | 3, 1 |
| kitchen | 11655 | 0.0 % / 70.7 % | 0, 0 | 8.0 % / 12.8 % | 128, 16 |
| yard | 12075 | 0.2 % / 3.1 % | 0, 0 | 1.0 % / 3.2 % | 0, 0 |

Counting only spots a real person could stand on, the shown share is 30, 27, 61 and 4 %. On a machine so full that a pass took 4 s one run cut 0.6 % and one
head in 9730, at such an impossible spot.
The right half is why bots are never placed at metres of our own.

Wrongly shown has two halves: small gaps (a soldier less than about a metre behind a thing is drawn whole, by the margin) and low tables just before the
phone that read as floor. Both are the game as it was before. The share looks large in the kitchen because there `stand` puts nearly everybody before the
furniture, so few points are really hidden.

**The same with recorded looks** (`living`, `kitchen`, `yard`, to 6 m): turning 0.8 % cut, 11.0 % shown; standing 0.4 % cut, 17.6 % shown.

**Darkness** (living room, noise of 8 steps): mean brightness 29: 0.9 % cut, 22 whole heads, so it is off there; at 52: 0.2 % cut, no head, no chest.

**Stillness.** Phone held still, 12 looks: 0 to 0.6 % of a soldier's points change from look to look at a sofa's or hedge's edge, 0 % in the open.

**Main thread, one look and one memory** (80 of them, processor slowed 4 times): 4.0 ms the sum of the means, 0.7 ms the sum of the medians; not slowed 2.3
and 0.5 ms. Of it grabbing the picture 1.1, sending the two pictures to the chip 0.7. The worker's own part after the network takes 17 to 38 ms (Node, this machine).

**With Real cover off** (`tools/phones.cjs`, 4 times slowed, both trees at the same time, three rounds, without / with this chapter): median frame 117, 150, 100
/ 100, 150, 117 ms; work in a frame 16.9, 27.4, 18.3 / 17.1, 27.1, 17.6 ms; draws 12, 14, 12 / 11, 12, 12. No difference beyond the noise of the machine.

**A real photograph** (a street with a row of people and cars): bots behind the people and behind a car are cut along shoulders and roof. A photograph of a
living room without any floor in it: no metres, the bot is drawn as before.

### 17.8 Tests

- `test/unit/order.test.mjs` (who gives way, 14.13), `test/unit/ladder.test.mjs` (no cure, 14.13), `node test/e2e/glass.cjs [day|night]` (18.9), `node tools/artest.cjs friend` and `ages` (18.9; the older page may have real cover or not, it looks). Parts of the long ones run alone: `PT_PART=a|b` with `node test/e2e/hud.cjs --only layout --sizes WxH`, `PT_PART=figures|edges|back|new` with `cover`, `shots|nades|bot` with `rules`,
  `ffa|team|zone|horde` with `modes`, `PT_FRIEND=day|dim` (with `PT_PART=looks|shots` for half of it), and in `tools/playtest.cjs` `PT_PART=android|iphone|boss` with `aim`, `1/3`… with `sizes`, `short` with `boss` (the fight skips the health where nothing is checked), `PT_AGES=host|guest`.
- `test/unit/room.bots.test.mjs` (a real host and real bots in the real `Room`), `test/unit/room.room.test.mjs` (the door: a whole match in numbers), `room.cut.test.mjs` (the two pictures against the truth of a made-up room), additions in
  `room.see.test.mjs`, `room.depth.test.mjs`, `host.test.mjs`, `bots.test.mjs`.
- `node tools/artest.cjs cover`: the built game with a made-up room (`tools/coverscene.cjs`) whose true distances are known: every point of a figure on the
  screen is compared with the truth, in the open, behind the sofa, behind and half behind a wardrobe, after turning without a new look, in the scope, too dark,
  far behind and right before a wall that fills the picture with nothing known, after lost graphics, switched off, the question, a phone that cannot. No network runs there.
- `node test/e2e/room-real.cjs`: the real network in a rendered room. In the open 1 of 142 points is wrongly gone in the living room, 0 of 99 in the kitchen, 0 of 282 in the yard (limit 5 %), behind
  real things 131 of 137, 191 of 195 and 21 of 23 are found; how many depends on how many passes the machine finished.
- `test/unit/friends.seats.test.mjs` (bots in reach of every friend, 18.3): two people with a real `Room` each, a line between them that takes its time, a real host and real bots (`friendmatch.mjs`); in one yard, in homes far apart, on a sofa with Yard picked, before a friend who stares across the street, two at one spot, a Room as the lobby opens it (the camera as the tag check, nobody says where he is: one living room, and a kitchen next door), Last Stand and its boss, an older page, junk on the
  wire; the search with a room of numbers, the host's choice with people and bots of numbers (each rule was taken out once to see that a test notices). That without places all is to the tick as before is one of them. `node tools/artest.cjs seats`: two phones, the friend with real things of his own: his places arrive in the host's game as he said them, and a bot stands where his own phone sees him.
- `test/unit/realcover.test.mjs`: the rules of chapter 18 in whole matches; each rule was taken out once to see that a test notices.
- Expectations changed on purpose: the list of the host's functions has `room` and `posts`; the settings screen has the switch `cover`; a bot in the real world may be moved
  out of real things.

### 17.9 After the two reviews

What two reviewers found with the whole feature running, and what became of it. Numbers of the network's part are in 19.4.
- Soldiers in the open were cut in a match without a floor look: the first look has to see the floor now (19.1), and the match asks for it (17.3).
- Real cover never came back after half a minute without a look: 19.3, two ages.
- A download that was cut short, or a page closed while the network came up, ended real cover for good on that phone: 16.4, 16.6.
- A hedge was gone after looking up at the sky: 19.3. A dim room cut a little too much: 19.3 (`dim`).
- The line "This phone cannot ..." stood over the 3-2-1 and the name of the match: 17.4.
- A guest whose host has an older page: 17.1. A long rolling grenade and a rocket's fuse: 18.4. Licences: 16.4.
- Tried and taken out again: letting the top edge of a thing rise by one line of the picture after a quick tilt, so that no strip of a soldier shows over the back of a sofa. It made grenades fall off the sofa and called places on
  it a wall. The strip (about one line of the network's picture, for one look) stays.

**A soldier close behind a thing.** Less than about half a metre behind a sofa's back he is drawn partly before it: the margins of 17.2 ask for more than that. With the rule "when unsure, show" that is chosen, not solved.
The game's own bots are seldom there: of all looks at a bot in 24 simulated matches with real brains (made-up rooms, two minutes each) he stood nearer than 0.5 m to the back of what hid him in 2.7 % (living room), 1.8 % (full room),
0.4 % (yard) and 0.0 % (shelf).

**Films of the running game** (built page, 844 x 390, rendered rooms, the real int8 network on the processor; the page runs on a clock of its own on which a pass takes 120 ms, so the pictures show what a phone of that
speed shows, however slow the machine is). Every point of the soldier compared with the truth, all pictures of a film together. The soldier is put at fixed metres, not where `Room.stand` would put him.

| film | open points cut, % | hidden points drawn, % |
|---|---|---|
| five places in the open and behind: living room / kitchen / yard / loft | 0.0 / 0.5 / 0.1 / 0.7 | 70 (few are hidden) / 31 / 1.7 / 6.4 |
| he walks along behind the sofa | 0.1 | 13 |
| the player turns past him slowly, he stands 0.2 m behind the sofa's back | 0.0 | 50 |
| the phone tilted down, up over the horizon and back in 2.8 s: living room / yard | 0.4 / 3.7 | 24 / 19 |
| the player steps half a metre aside | 0.2 | 8.5 |
| grenade over the sofa, onto the sofa | 0.0 | 40 |
| the scope over the hedge, in and out | 0.8 | 2.7 |
| a slow phone (550 ms a pass) in the yard: turning past him / he walks behind the hedge and past a person | 1.4 / 0.9 | 2.2 / 8.1 |
| no floor look, the line in the match, one look down: living room / kitchen | 0.0 / 2.3 | 79 / 77 (nothing is known in the first half) |

No soldier in the open was gone in any picture. The 3.7 % are a strip over the hedge while the phone turns 48 degrees in 0.9 s; the 2.3 % a strip while
the player turns back from the floor (worst single picture 38 % of what was open). Kitchen and loft: the
rifle against the wall behind it, less than the margin away.

**What a phone does in the middle of a match** (the same clock): the graphics chip taken away and given back, the worker dead, silent, or answering nonsense, the sensors asleep for 4 s while the phone is turned, the screen
turned: no point of a soldier in the open was cut in any of them, and at most one line said that real cover is off.

**Speed.** `tools/phones.cjs`, 4 times slowed, the newest game without this and this tree side by side at the same time, three rounds, without / with (real cover not switched on): middle frame 67, 100, 133 / 67, 100, 133 ms;
work in a frame 11.9, 14.7, 22.6 / 11.4, 17.1, 23.0 ms; loaded 2977 / 3004 KB. First picture of the page, eight starts each in turns: 3.0 / 2.8 s. From the page's first byte to ready, and
from the tap on Start to the first second of play (eight pairs in turns, 4 times slowed, on a quiet machine): 3.06 / 3.08 s and 5.97 / 5.90 s; work of the main thread for the second 4.90 / 5.08 s. Real cover running (the network on the processor, 0.5 s a pass) against
switched off, in turns in the same match: work in a frame 7.5 against 6.8 ms in the middle, 20.1 against 18.3 at the 95th of 100; taking in an answer 0.4 ms in the middle, 4.3 at worst; `Room.update` 0.1, 10.5 once.

### 17.10 In a player's yard

Two recordings of a player's screen (iPhone 14 Pro Max, a raised veranda with pillars 1 to 2 m away, a yard in the sun, its wall 15 to 20 m off, sky above) went through the whole chain, two looks a second, the way the phone pointed worked out
from the pictures themselves. Nothing of them is in the repository. The HUD and the weapon were painted out and filled from the pictures before and after (a fifth to a quarter of each picture is such filler, and drawn soldiers are still in it), so the numbers here are rather too bad than
too good. Judged by the same network at 924 x 518, unrounded, with the floor of each look alone (no memory). In about ten looks of clip one that floor is really a ledge 0.7 m high, so there some of what counts as "open, but gone" is right.

| all looks, worker and page together | clip one: open, but gone / behind, but shown / looks without any cover | clip two |
|---|---|---|
| processor route, as it was | 14.4 % / 20 % / 10 of 150 | **62.3 %** / 13 % / 7 of 259 |
| chip route, as it was | 0.3 % / **94 %** / **137 of 150** | **20.6 %** / **58 %** / **147 of 259** |
| processor route, now | 4.1 % / 24 % / 0 | 1.9 % / 26 % / 0 |
| chip route, now | 3.6 % / 24 % / 0 | 3.0 % / 21 % / 0 |
| the big network's answers through today's code | 2.0 % / 24 % / 0 | 0.5 % / 14 % / 0 |

What is behind something real and still shown is so by the margin (a thing has to stand clearly before somebody).

**1. Blur.** At 322 x 182 the answer turned to blur in every sixth to third picture of that yard. It is the network's own fault, not the HUD, the weapon, the scope or the squeezed film: the unrounded network at 924 x 518 sees the same pictures well, and
the size alone brings it back (the int8 file against that, 52 pictures, how many agree less than 0.7: 13 at 322, 5 at 364, 3 at 392, 1 at 448). The network learned one row of numbers for each of 37 x 37 places in a picture, and its graph shrinks that table to our
23 x 13 by taking single points of it, without a filter. `tools/room-net.py` smooths the table before, by a triangle as wide as the step. Same size, same speed. Nearly all of the loss at this size was that:

| agrees with 924 x 518, 104 pictures | middle | mean | under 0.7 |
|---|---|---|---|
| int8 / 4-bit as published (54 of them) | - | 0.74 / 0.64 | 12 / 16 |
| the same 54 now | - | 0.89 / 0.86 | 5 / 6 |
| all, int8 now | 0.960 | 0.877 | 10 |
| all, 4-bit, table smoothed / and rounded anew | 0.936 / 0.960 | 0.850 / 0.871 | 17 / 12 |
| all, unrounded, table smoothed: the best there is at this size | 0.964 | 0.887 | 8 |

One thing at a time, ten pictures of the yard, every network against the full one at 924 wide on the SAME spoiled picture (mean agreement; how many of the ten under 0.7). No way of spoiling makes the old files bad, they are bad already; none brings the blur back with the new ones:

| | int8 before | int8 now | 4-bit before | 4-bit now |
|---|---|---|---|---|
| painted clean | 0.68, 5 | 0.85, 0 | 0.19, 7 | 0.85, 1 |
| as filmed: HUD, weapon, soldiers (a phone's camera never sees them) | 0.34, 7 | 0.83, 2 | 0.17, 9 | 0.85, 2 |
| squeezed hard (JPEG 15) | 0.70, 3 | 0.89, 1 | 0.13, 7 | 0.90, 1 |
| smeared by a turn of 2.3 degrees | 0.85, 1 | 0.93, 0 | 0.72, 4 | 0.93, 0 |
| rolled by 15 degrees | 0.57, 3 | 0.90, 1 | 0.19, 9 | 0.92, 0 |
| the scope's picture, 2.5 x | 0.67, 2 | 0.95, 0 | 0.62, 3 | 0.94, 1 |

The 4-bit file was also the worse rounded one. It is rounded anew from the full file (GPTQ, weighted by 61 free pictures, none of the player's): what a layer says was off by 0.54 % of its power, now 0.17 %. Rendered rooms with true distances, same looks, soldiers in the open wrongly
gone, chip route before / now: living room 2.4 / 0.6 %, kitchen 5.1 / 1.8, yard 0.5 / 0.3; processor route now 0.3, 0.6, 0.3. A finer size for the chip (448 x 252) was tried: nothing gained in the rooms, twice the work. No other size step.

**2. A memory that proved itself right.** For 20 seconds the yard was remembered 3.5 m deep, and every bot beyond that was gone. And less far off, but as stubborn: on the processor route the yard's wall, 15 to 17 m away, was remembered at 10 for a quarter of a minute, while the floor of nearly every single look said 14 to 17. A soldier
in the open at 12 m was gone in 18.1 % of all points of clip two; now in 2.1 %. See `denied` in 19.2.

**3. Cover that went off for seconds.** Turned to a wall or a curtain one or two metres away the picture shows no floor, the looks contradict what is remembered or share nothing with it, and after two of them everybody was shown: with the new files still up to 6.5 s at a time (42 and 40 of the 259 looks of clip
two, 6 and 6 of the 150 of clip one). Now the floor's proof takes over there (17.2): 51 and 43, 15 and 15 looks. In them it hides 59 to 64 % of what is behind something and wrongly 2.1 and 0.5 % of the open points of clip two, 2.8 and 6.0 % of clip one (few: 318 and 267). In the rendered rooms, every look as if nothing
else were known, against true distances: 0 of 1166 in the kitchen, 0 of 2897 in the living room, 0.06 and 0.08 % of 13080 in the yard. It stands on the order of near and far being right: with the files as they were it would have cut 15 to 40 %. With 0.65 instead of the
half it finds 74 instead of 59 % in the looks without metres and wrongly cuts 5.3 instead of 1.9 % (all four together): not done.

**4. Bots behind the yard's wall**, because a field had been picked: 17.5, "How far."

**What a soldier would do now** at nine moments where he was seen on a wall or a pillar, by either route: hidden in six (walls 2 to 4 m away, a curtain at 1.5 m by the floor's proof alone, pillars, the top of the yard's wall with trees behind; at one of them from the third look on); in the dark doorway he stands in, 12 to 14 m off, the chip
route hides him and the processor route shows all or half of him, in some looks not: **the big network would show him** (what stands there it reads at 17.7 m, the chip route at 11.7), so the chip route is wrong here; 36 m off "behind" the yard's wall hidden in six of the eight looks around that moment and shown in two, whose picture read that wall as open; **still shown in one**: 9 m off, on the wall and door of the house 1 to 2 m ahead, where nothing is known of that side (the recording begins in the middle
of a match, without a floor look) and the floor's proof begins only at 10 to 13 m. When unsure, show. One look at the floor on that side ends it. Bots 33 to 38 m away do not come about any more in such a yard (17.5).

**How far cover can be trusted.** To about 5 m well, on a wall that is seen down to its foot to 15 or 20 m; what is beyond mostly reads 0.6 to 1.0 of its true distance. Both clips, both routes, a soldier in the open wrongly gone: at 3 to 8 m in 0.7 to 6.8 % (the most on clip one, where the reference stands on a ledge), at 12 m in 1.9 to 3.2 %, at 17 m in
1.3 to 2 % of clip one and in 12 to 15 % of the few open points clip two has there (76, right before the yard's wall); in most of these the thing really stands less than half as far again as he does. Behind something and still shown: 13 to 46 %, most right behind the thing (3 m) and close behind the far wall (17 m). Sky is far, never a wall. The eye stands 1.62 m over what the player stands on: a yard one to three steps lower reads
as much too near as the step is high (a tenth to a quarter), never nearer than that; bots from 0.2 to 0.5 m of veranda, uneven ground and a wall under the open sky are in `test/unit/room.yard.test.mjs`.

**Not known.** Both networks were run on processors only (the int8 one in the very runtime the phone uses: it says there what it says under Python, 0.994 to 0.999). What a phone's chip makes of the 4-bit file no test here can say; the known picture (16.6) is asked on the phone itself.

## 18. Real things in the rules (`src/room/plan.js`, `Room.wall/meets/touch/between/stand/along`, `src/host/bots.js`, `src/render/physics.js`)

Chapter 17 cuts the picture. This chapter is about what the game does with the same knowledge: where shots end, whom bots see, where they hide, where a grenade
comes to rest and whom it reaches. Comments in the code call it "SPEC, real things in the rules".

Rules that stand above everything here:
- **One mask decides both.** What the picture hides cannot be hit, what it shows can be. Every question goes through `Room`, and `Room` answers from the same memory.
- **Not known is open.** Where the camera has not looked, or is not sure, nothing stands: the game is as it was.
- **Nothing virtual.** `ARENA.boxes` stays empty in both worlds. The yard is open ground and never asks (`theRoom()`, `host room()`, `realRoom()` are null there).
- **Each phone knows its own room only.** Over the wire go: names of hidden bots, up to three places near the player where a bot would be in reach (that it is open so far, in steps of a metre; no distance to a wall, 18.6), one height, one distance. No picture, no depth, no plan of the room.

Said earlier and true only with Real cover off: 11.3 "lie over everything".

### 18.1 Shots
`client.js` asks `Room.wall(dir, max, out)` for the way of every pellet: metres, the normal, hard or soft. A target farther than what hides it (`veiled`) is no target:
no tag, no name, no red dot, no help with aiming, no blade through a wall. It is left out before anything is compared, so a bot hidden behind a friend takes neither name nor red dot from them. The shot ends on the real thing: `hit { kind: 'world', real: true, soft }`, with a puff, chips and
a mark at its distance and with its normal (`fx.js impactWorld`). Sounds by what was met (`wallId`, 14.11): `wall_hard` plaster indoors, `wall_stone` render outside, `wall_wood` a table or a floor, `wall_soft` a sofa, a bed, grass; heard where it was hit, left or right.
Somebody else's shot that misses ends on my wall in my picture. A friend is a real thing too, and a shot that ends on him leaves nothing: 18.2. A turret can be hidden like a bot; an upgrade never is.

The normal (`Memory.normal`) takes its points from the side that goes on evenly, or the top of a sofa 1.5 degrees before its back edge reads as the wall behind it.

### 18.2 Who sees whom (host)
`apart(a, b)` in `host.js`, asked by `canSee` and by every bot's shot:
- this phone's own player and a bot: `Room.meets` (head, shoulders or chest not hidden). Both ways alike: a bot behind something neither sees nor hits him. Alone also `Room.between` at chest and at eye height, but not for whom the camera is looking at (25 degrees from the middle):
  there the picture decides, and who can be seen in it plays;
- a guest and a bot: the guest's own word, `hid` in his pose (18.6);
- bot and bot, alone only: `Room.between` at chest and at eye height;
- person and person: never. The person finder decides, as before.

**A real friend is no cover for himself.** The network sees his body like any other real thing. So:
- What is drawn on him (the light, the stripes, the OUT sign, the plate, the outline) is never cut (`onTop`, 17.2), and a shot at a friend whom the finder sees counts, however near the network says something stands.
- A bot behind a friend is hidden by him, as by a door.
- **A friend behind a real wall.** Whom the finder does not see is not hit: it says "nobody" and that is that (11.2.1). Where it has no word (still loading, failed, switched off, or black for 20 s: 13.13) GPS and compass decide, as in the version without real cover, also through a wall.
  Real cover adds nothing there on purpose: at 5 m of GPS error nobody can tell the wall before him from his own body, and a friend who cannot be tagged in the open would be worse.
- **A miss near friends.** A shot that meets nobody is always heard where it ends (`hit` of `shot` is the real wall; the ground of the real world too). Its hole, dust and chips are drawn too, unless somebody may stand there: then `hit.bare` is true and nothing at all is drawn
  (`towardsFriend`, `pictured` in client.js). Nothing on a person ever looks like a hit in a wall. Who decides:
  - *The picture*, whoever they are (a friend, a stranger, somebody who is out), when the last look (`G.pose.look`) is under 0.4 s old and had that direction in it, and it is not too dark: nothing within 0.3 m of a body it showed, or within 1 m where the wall is not at least 1 m behind them; else the mark is drawn, whatever GPS says.
    Everybody it has shown in the last 2 s counts (`FOLK`), with 1.5 m/s for what they may have walked: a look that misses somebody never frees their place, also when crowd.js has let them go.
  - *GPS and compass*, as ever, where the picture cannot tell (no finder, no fresh look, dark): within 4 degrees of where the camera last had somebody, for 2 s; or within 12 degrees, and up to 25 more as GPS and compass know it, of where his phone says he is; with one friend only, whom the camera had in the last 5 s, the
    camera's place alone. They also keep their word about whoever is certainly more than 30 m away, where the finder misses people, if the wall is not well before them.
  - A miss nobody could vouch for waits 0.25 s for the next look (the trigger asks for one at once): when that shows nobody there, the hole and the dust come then, 0.7 as large (event `mark {w, d, p, n, soft}`), else never.
  Measured with looks every 0.1 s that find somebody 9 times of 10 and friends who walk (1, 2, 3, 5 of them, GPS 5 to 15 m), shots 8 degrees or more beside everybody: without a hole 0.3 to 4.3 % (before: 13 to 77 %), without a sound none (before: the same 13 to 77 %). Of 13,000 marks none lay on a body; with a finder that misses 4 looks of 10, or a phone that looks every 0.5 s, about one of a thousand.

### 18.3 Bots (hiding, coming round and walking by the furniture: only when one plays alone)
Alone means one person in the match, whoever made it (`alone()`, 6.3.1): a match "for friends" nobody has come to yet is one. With friends the host gives his bots no room (`room()` in `host.js`): real things still stop sight and shots, for the host by his own room and for a guest by his `hid`, but no bot hides behind them or walks round them. Where they stand then: "Friends: where a bot is in reach", at the end of this section.

`Room.plan` is a floor plan round the player: 60 directions, 18 steps, refreshed six directions a tick (all of it in 0.7 s). `Room.stand` has the last word at every step:
nobody walks into a sofa or stands in a wall. What stands in a direction (a dozen rays through the memory) is found out once for each half degree and kept (`toward` in `room.js`) until a look has shown that part again, the player has moved 3 cm or
4 s are over; every bot asks for it at every step and the plan all the time. A host step in the living room of the simulator went from 0.57 to 0.32 ms on this machine (99th of 100: 1.94 to 0.86), in the kitchen from 0.35 to 0.21; what bots do stayed as it was. A tall thing with an edge can be stood behind: beside it the room is all at once much farther off than a flat wall would be (`edge` in `room.js`, which looks at how
1/metres changes from one 1.5 degree step to the next). A wall that runs away from us changes evenly and has no edge: nobody is put beyond the wall of a corridor.
What one sees right beside an edge goes on behind the thing as evenly as it begins (`behind` in `room.js`: how 1/metres grows over the first two degrees past the edge). So where a corridor begins at a door frame there is no place beside the frame: its side wall is there.
Where the side wall itself is out of sight (a corridor much wider than its door) nobody can know, and a bot may stand in it, unseen by the player.
- **A way he can walk.** The plan knows 60 directions and the room has more: a door frame may stand between two of them. So every way is gone through once in thought with `Room.stand` (every 10 cm);
  where it would put him back toward the player by more than half a metre, that spot is barred and another way is looked for. Bots ask for one try at a time (`one`): `null` with `plan.more` set means ask again on the next tick, so no tick searches more than one way for a question. What was barred stays for all bots until the plan has gone round once (0.7 s), eight tries at most. If the camera sees a wall there only once he is on his way, he is thrown back (`THROWN`, 0.8 m nearer to the player), gives the walk up at once and fights on. Being moved on, farther behind a thing, is no throwing back.
- **Lost him:** he looks where he last saw the player and comes round the thing. Two seconds without sight and he comes nearer (`RC.alone`).
- **Hurt** (below 50, 65, 80 health by level, not in the first 6 s): he steps behind a real thing 0.6 to 8 m away, waits 0.9 to 1.8 s, leans out, shoots 1 to 1.7 s, goes back, 2 or 3 times, then rests from it 7 to 12 s. For each walk he has 5 s and one more for every metre; if he is not there by then he gives up and fights on. Behind something low (a sofa) up to two thirds of him still show: he waits there 1.6 to 2.4 s and then fights on. He goes behind the sofa when nothing taller is within 3 m more of walking.
  A place counts only if the camera has seen what stands above and behind it (`Room.beyond`): the foot of a wall alone looks like a low thing with open ground behind it.
- **Fair:** at most half of the living bots hide at a time (the last one may). Bosses and all of Last Stand never hide: the waves keep coming.
- **Friends in different rooms** (`visits` in `bots.js`): with friends no room places the bots, and all of them may be after one person, behind the other one's walls. Whoever has not seen
  one living bot for 2 s is visited: the nearest free bot walks straight to him (he has 6 s and one more for every metre), and stays 5 s after he is seen. Free is who visits nobody, or visits somebody who has another bot to look at; those
  who hold the zone come last. Nobody is sent in a match where every phone sees everybody, so without real things all bots walk to the tick as before.
- Bots stand upright. A sofa hides the lower half, a wardrobe all of him.
- **Not where the player has no chance.** While he looks at a wall one step ahead nobody can say how far it is, and a soldier 3 to 5 m off is drawn on it (17.2). So alone nobody goes there: every direction in which such a look says "nearer than that", and 45 degrees beside it when the thing is near (`WALLED` 7 m; not where a good look
  was newer), is no place for a bot for a minute, or until a look has metres or the player moves (`vague()`, `Room.aside`). Whoever stands there leaves the shorter way round the player and does not come back; nobody is set down there (`UNSEEN` in `arSpawn` counts such a spot and one behind the plan's own walls as 180 degrees worse).
  Whoever has not been in the player's reach for `HID` 7 s on end (a pocket behind a door post, the house) steps out: unseen, he is set down where the player can see him, beside or outside the picture (`stepOut`). All of this only for bots, never for the picture: "when unsure, show him" stays.
  A made-up yard with a house wall at the player's back, one bot, 100 s, share of the time nobody can be reached, before / now: he stands still two steps before the wall 91 / 2 %; at one step, looking ahead 90 / 24 %; he looks at yard and house in turns of 20 s 32 / 16 %; of 8 s 13 / 2 %. Three bots, he looks about: hits on him from wholly
  behind real things 107 of 361 / 3 of 315.

**Friends: where a bot is in reach** (`src/room/seats.js` on every phone, `src/host/posts.js` on the host, `settle` and `orbitStep` in `bots.js`). With one friend in the match no room places the bots, and the ring they come in on knows no walls: they stood behind the house, or in
the neighbour's kitchen, for whole matches. No phone can know the other one's surroundings, so each says where a bot would do.
- **The phone** looks round its own player, one of 24 directions at a time, not more than one in 0.06 s (all of them in about two seconds; 0.04 ms each in the middle, 0.13 the worst of 8,500, the least of five equal runs), from the countdown on. A place is where `Room.stand` lets one stand, `Room.meets` says that he is seen, at least 45 % of him, the camera has looked,
  and no look says "nearer than that" (`aside`): on open ground, or half behind something low. **It never stands as near to a wall as there is room:** places lie on fixed steps, a metre apart, the first one 0.15 m farther out than bots may come (2.0, 3.0, 4.0 m … in a room), and how far out one is wanted (between the nearest and the fighting distance of the space) is drawn for each direction by the phone, told to
  nobody and drawn anew only when he has walked 1.5 m. Before, a place stood 0.35 m before the wall, and whoever read the message had the wall to 0.1 m. The phone of the host does the same: guests see where bots are set down.
  Where the camera sees that the walls are nearer than the space that was picked, it counts as a smaller one, as for a player alone (`spaceSeen`): asked twice a second of what is known by then, on whatever side it is, and asked afresh when he has seen a good deal more (the first look at a yard may be at its shed).
  Of these it keeps up to six, at least 25 degrees apart, those beside the picture first; each for 4 s after it was looked at. A guest says three of them a second, in turn (`seats`, 18.6), the host asks his own room. Whoever has walked on by more than a step looks anew. A guest whose look at the floor did not succeed in the 3-2-1 says no places until he has looked down in the match.
- **Coming in** (`arSpawn`; a start, a new life, a wave, a boss): at a free place of the person he is for, that is who has the fewest bots in reach. Not where somebody looks: not in the picture of anybody in the match (48 degrees from its middle), unless something hides that spot from him. Are all places in the picture, he comes in 8 degrees outside it, as far off as they are (not where a wall is known), and
  walks round. Never nearer to any person than bots may come. Two never at one place (1.5 m). Of several the one farthest round from the other bots, not where he fell, and one that is not hidden from the other friends when there is a choice. The boss takes one that is farther off.
  **When nothing is left** because somebody else has it all before his eyes, those who are farther from that spot than the far ring of the space (6, 13, 24 m: where bots have always come in before people's eyes) do not count: a friend across the street without real cover, who holds his phone this way, sees through every wall of mine, and would keep all bots away. They may see him appear there, as they see
  one come in on the ring. A bot who is about already goes there so only when the person has nobody at all in reach; he never goes from before somebody's eyes.
- **There he fights:** round the player only on the sides the places speak for (between two of them that are not more than 80 degrees apart, or up to 14 degrees past one), and not farther out than they are: there may be a wall. He is not pushed out through it by the others either. The way out of a spot where he hung about leads to another place.
- **Out of reach:** whom nobody he is after has had in reach for 2.5 s (hidden, too far, or on a side a phone says nothing of), and whoever is sent to a friend who sees no bot at all (`visits`, below), is set down at a place, whole and at once (`api.set`). Only when nobody has him before his eyes: hidden from everybody whose picture he is in, for 1.2 s or well behind the thing, and he stands still for the last
  0.45 s of it, for what a guest says is up to 0.4 s old. Until then he walks. He does not shoot for 0.8 s after it, by then every phone has said whether it sees him. Whoever holds a zone stays there.
- **What `hid` teaches:** where a guest did not see a bot, there is something as tall as a man, and nobody is set down before his eyes, or for him, farther off on that side (36 directions, 20 s, until he has walked 2 m). Nobody comes in on the ring there either.
- **How near:** the nearest metres of the space (3.5 in Yard and Field, 1.9 in Room); 1.9 round a person whose phone says places that near: there is no more room where he is. No step ends nearer than that to any person in the match.
- **Two at one spot:** phones that never had a GPS fix are held at one point of the frame (`AT_SPOT`, 1 m). Is one of them in the garden and the other one indoors, the places of the one with less room count for both, and how near bots may come to him: nobody knows where they really are, and what fits him fits both.
  This is how every Room with friends plays since the lobby opens it with the camera as its tag check (15.2): no phone is asked where it is. In a Room nobody counts as the one with less room (every place there is as near as a room allows), so each keeps his own places, and the next rule shares the bots out.
- **Two and more at one spot, each in a room of his own** (`posts.js`: `spot`, `shared`, `join`, `hidden`; `bots.js`: `visits`, `orbitStep`, `settle`): a bot at a place is at that place for all of them, and a place that is open in one room may lie inside a wall of the other. Left to themselves the bots cannot tell these people apart: they keep to the places of whoever comes first in their list, and the one in the small room next door has a bot only while one is sent to him, for five seconds
  (measured on the version before: while he had none, 88 to 95 % of the living bots kept to the other one's places, behind his wall, and the host knew it 70 to 77 % of that time). That nobody counts as the one with less room is the smaller half of it: making the places of the one with the least reach count for both helped him in Free For All and harmed a host in the kitchen in Team Battle, where each has bots of his own.
  So the host keeps what each of them has said in the last 20 s, as long as he stands where he stood (`known`, at most 24 places a person: what a phone holds are six of its places, and other ones a moment later). A spot is somebody's ground when his places speak for that side, it is no farther out than they are there, and nothing is known to hide it from him.
  Sides and distances do not tell whether a bot can stand there: the end of the host's shelf, or half in his wall, may be open floor in the friend's room a step beside him. The host's room is at hand, so a place somebody else has said is the host's ground only when his own room lets a bot stand there and shows as much of him as of one at a place of his own (`firm`; `seats.js`: `shows`); a guest's room nobody here can ask. Of all these places those count that are ground of the most of them, of two at least (`shared`; for a bot in Team Battle: of the people he fights;
  looked at anew every third step of the host): a place all of them can stand to see is the best there is.
  Up to two of the bots a person can fight are sent there and stay (`rc.to`, `rc.kept`): they go round on the sides and no farther out than these places, leave a spot only for another of them, and one who is off them walks straight to the nearest (nobody is set down while he walks in). A bot who is kept for somebody else at my spot, at a place that is my ground too, counts for me. They stay until they are tagged, until the person they stay with is out for good, or until somebody who has had no bot for 2 s takes one, as `visits` always did;
  the other bots go about as before. Where no place counts for two (one small room open to the north and one to the south), each keeps bots at his own places, and with fewer bots than people they take turns.
  Coming in, for somebody at such a spot who has fewer than two bots in reach (`join`): at a place that counts for all and that nobody has in his picture, whoever of them it is that looks elsewhere; else just outside a picture; else a few steps behind such a place (0.9 to 2.4 m) where something known hides him from that person and nobody else looks (`hidden`: the host's own walls as his room knows them, a guest's only as far as `hid` has taught, and never inside a guest's picture: `hid` tells the direction in which a bot was hidden, and half a metre beside him it may be open), and he walks in from there; else at the place of his own
  from which it is the shortest way to them; else on the ring as ever. Never in anybody's picture. A kept bot, like a sent one, holds no zone and fetches no drop, and nobody is kept while a zone is up. Nothing new is sent for any of this (18.6 is as it was), and people who have a fix and stand apart, or one person alone, play step for step as before.
- **How far apart:** the match is a circle of 45 m round its middle (`AR_RADIUS`). Two friends more than about 90 m apart are both outside it: their places are not taken, and the bots do what they always did.
- **Who says nothing is played with as before:** a phone without real cover, one that has not seen its room, an older page. When nobody in the match says any, bots do to the tick what they did (56 matches of 45 s against the version before, alone too: every number of everybody the same). Such a friend among others who do say some: bots about him are left alone, and new ones come in on the ring round him.
  Real things still hide nobody on purpose with friends, and nobody walks round them.

Measured with `test/unit/friendmatch.mjs` (real host and bots, a real `Room` for each of two people who look about, a line of 0.13 s between them; six matches of 100 s each, whoever is 7 s in a picture is tagged): share of the time a person has no living bot in reach, and the longest such time, before -> now, the worse off of the two:
| who is where | 1 bot | 3 bots | 5 bots |
|---|---|---|---|
| one yard, the house behind them | 54 -> 10 %, 60 -> 7.1 s | 19 -> 2 %, 46 -> 2.3 s | 8 -> 0 %, 12 -> 0 s |
| one yard, each on his side of a corner of the house | 58 -> 16 %, 45 -> 6.3 s | 22 -> 4 %, 21 -> 3.9 s | 16 -> 0 %, 40 -> 1.5 s |
| the same yard, Field picked | 70 -> 22 %, 70 -> 4.9 s | 42 -> 8 %, 25 -> 2.9 s | 21 -> 1 %, 15 -> 1.7 s |
| living room / kitchen 25 m off | 100 -> 54 %, 100 -> 12 s | 97 -> 8 %, 63 -> 3.4 s | 94 -> 4 %, 61 -> 2.3 s |
| kitchen / living room 13 m off | 98 -> 54 %, 100 -> 12 s | 94 -> 9 %, 73 -> 3.0 s | 96 -> 5 %, 54 -> 2.6 s |
| living room / a yard 28 m off, Yard picked | 93 -> 56 %, 97 -> 12 s | 75 -> 14 %, 56 -> 3.9 s | 72 -> 4 %, 100 -> 2.1 s |
| one with real cover, one without (three scenes; the one with) | 60 -> 16 %, 61 -> 5.9 s | 40 -> 5 %, 26 -> 3.9 s | 26 -> 2 %, 23 -> 2.0 s |

Homes that are harder, three bots, four matches of 60 s each, the same way, the one it is about:
| who is where | before -> now |
|---|---|
| Yard picked; the friend sits indoors 25 m off and looks over half of his room | 95 -> 20 %, 60 -> 8.6 s |
| the same, and it is the host who sits indoors | 93 -> 24 %, 60 -> 3.7 s |
| a friend 25 m off without real cover holds his phone toward my home all the time: me | 37 -> 8 %, 30 -> 3.9 s |
| the same, 21 m off on another side | 70 -> 16 %, 40 -> 2.9 s |
| the same with real cover: he looks at his own wall all the time, and does without bots himself for 82 % (before 74) | 46 -> 9 %, 21 -> 4.7 s |
| two held at one spot, one in a yard, one in a kitchen: the one in the kitchen | 100 -> 5 %, 60 -> 2.0 s |

A Room as the lobby opens it (the camera as the tag check, no fix, everybody held at one spot; `test/unit/friendmatch.mjs` with `hit: 'cam'` and `nofix`, six matches of 60 s a cell, seeds d1 to d6, whoever is 7 s in a picture is tagged, in Last Stand 2.5 s): share of the time a person has no living bot in reach, from the best match to the worst, and the longest such time; the version before -> now ("Two and more at one spot", above).
| who is where: of whom | Free For All, 1 bot | 2 bots | 3 bots | 5 bots | Last Stand |
|---|---|---|---|---|---|
| both in one living room, two steps apart: the host | 0 to 9 %, 2.7 s -> 0 to 5 %, 3.0 s | 0 to 5 %, 2.5 s -> 0 to 5 %, 3.1 s | 0 % -> 0 % | 0 % -> 0 % | 0 to 9 %, 5.1 s -> 0 % |
| the same: the friend | 11 to 21 %, 3.1 s -> 0 to 11 %, 4.5 s | 4 to 16 %, 3.5 s -> 0 to 3 %, 1.5 s | 2 to 4 %, 2.3 s -> 0 % | 0 to 1 % -> 0 % | 2 to 13 %, 3.6 s -> 0 to 1 % |
| the host in the living room, the friend in the kitchen next door (2.9 m by 4.7 m): the host | 0 to 5 %, 2.2 s -> 0 to 3 %, 1.1 s | 0 to 1 % -> 0 % | 0 to 2 %, 1.1 s -> 0 % | 0 % -> 0 % | 0 % -> 0 % |
| the same: the friend | 31 to 52 %, 7.2 s -> 5 to 15 %, 3.9 s | 30 to 44 %, 7.1 s -> 1 to 5 %, 1.3 s | 27 to 52 %, 5.6 s -> 1 to 5 %, 1.9 s | 22 to 38 %, 7.2 s -> 0 to 5 %, 2.4 s | 31 to 42 %, 5.8 s -> 3 to 12 %, 2.4 s |
| the host in the kitchen, the friend in the living room: the host | 18 to 52 %, 7.1 s -> 5 to 12 %, 4.5 s | 17 to 37 %, 8.0 s -> 2 to 7 %, 3.1 s | 12 to 24 %, 6.1 s -> 0 to 6 %, 3.3 s | 3 to 9 %, 2.0 s -> 1 to 2 %, 1.2 s | 30 to 40 %, 7.3 s -> 2 to 9 %, 1.5 s |
| the same: the friend | 0 to 9 %, 2.3 s -> 0 to 3 %, 1.6 s | 0 to 3 %, 1.8 s -> 0 % | 0 to 1 % -> 0 to 1 % | 0 % -> 0 % | 0 to 1 % -> 0 % |

Three and four at one spot, the same way: the share of the one who is worst off (somebody in the kitchen where there is one) and the longest time of anybody:
| who is where | Free For All, 1 bot | 2 bots | 3 bots | 5 bots | Last Stand |
|---|---|---|---|---|---|
| three in one living room | 10 to 50 %, 7.3 s -> 11 to 14 %, 5.3 s | 8 to 16 %, 3.9 s -> 1 to 8 %, 4.1 s | 3 to 11 %, 3.1 s -> 0 to 4 %, 1.9 s | 0 to 2 %, 0.9 s -> 0 to 1 % | 8 to 32 %, 4.3 s -> 0 to 2 %, 0.7 s |
| three, one of them in the kitchen | 28 to 52 %, 6.7 s -> 16 to 35 %, 5.5 s | 28 to 42 %, 6.3 s -> 10 to 17 %, 4.2 s | 30 to 45 %, 7.1 s -> 7 to 14 %, 4.0 s | 26 to 36 %, 4.3 s -> 3 to 5 %, 2.1 s | 39 to 55 %, 9.2 s -> 6 to 17 %, 2.6 s |
| three, the host in the kitchen | 38 to 65 %, 8.8 s -> 15 to 25 %, 6.1 s | 19 to 34 %, 7.2 s -> 8 to 18 %, 4.2 s | 14 to 27 %, 3.9 s -> 6 to 11 %, 4.1 s | 4 to 9 %, 2.5 s -> 2 to 5 %, 2.5 s | 34 to 61 %, 10.7 s -> 0 to 8 %, 1.8 s |
| four in one living room | 15 to 60 %, 7.8 s -> 9 to 33 %, 10.3 s | 8 to 33 %, 5.3 s -> 4 to 9 %, 4.3 s | 5 to 21 %, 3.8 s -> 0 to 4 %, 2.5 s | 0 to 9 %, 3.1 s -> 0 to 3 %, 1.9 s | 7 to 22 %, 5.8 s -> 0 to 5 %, 0.9 s |
| four, two of them in the kitchen | 35 to 56 %, 9.9 s -> 32 to 51 %, 8.2 s | 35 to 49 %, 5.8 s -> 20 to 32 %, 5.0 s | 22 to 46 %, 4.9 s -> 7 to 14 %, 4.0 s | 28 to 36 %, 5.2 s -> 3 to 12 %, 2.2 s | 38 to 51 %, 7.9 s -> 4 to 15 %, 4.5 s |
| four, the host and one more in the kitchen | 27 to 58 %, 19.5 s -> 12 to 39 %, 6.1 s | 29 to 44 %, 7.8 s -> 17 to 28 %, 5.0 s | 13 to 34 %, 6.7 s -> 4 to 14 %, 3.9 s | 9 to 26 %, 4.3 s -> 3 to 10 %, 3.0 s | 36 to 50 %, 8.3 s -> 9 to 27 %, 6.3 s |

Team Battle, the same matches, counted while a bot the person can fight is up (bots take sides in turn, so with two or three bots somebody has a single one against him, and that one is out for 4 s by the rules whenever he is tagged; with one bot one side has none at all):
| who is where: of whom | 2 bots | 3 bots | 5 bots |
|---|---|---|---|
| both in one living room: the host / the friend | 0 to 12 %, 4.0 s -> 0 to 6 %, 3.1 s / 1 to 4 %, 2.2 s -> 0 to 3 %, 1.5 s | 0 to 15 %, 2.9 s -> 0 to 6 %, 3.3 s / 0 to 3 %, 1.5 s -> 0 to 2 %, 0.7 s | 0 to 2 %, 0.6 s -> 0 % / 0 % -> 0 % |
| the friend in the kitchen: the friend | 7 to 28 %, 5.5 s -> 8 to 21 %, 4.7 s | 6 to 22 %, 5.9 s -> 1 to 9 %, 3.9 s | 3 to 11 %, 4.3 s -> 1 to 3 %, 2.1 s |
| the host in the kitchen: the host | 5 to 23 %, 5.5 s -> 1 to 14 %, 5.5 s | 10 to 31 %, 9.9 s -> 2 to 12 %, 5.0 s | 3 to 14 %, 5.1 s -> 0 to 3 %, 1.3 s |
| three in one living room: the host | 0 to 20 %, 3.8 s -> 1 to 6 %, 2.1 s | 0 to 6 %, 2.1 s -> 0 to 2 %, 0.8 s | 0 to 8 %, 2.9 s -> 0 to 4 %, 2.6 s |
| four in one living room: the host | 0 to 20 %, 6.9 s -> 3 to 11 %, 3.0 s | 2 to 9 %, 2.8 s -> 5 to 9 %, 2.8 s | 0 to 7 %, 3.9 s -> 0 to 9 %, 2.5 s |
| three, one of them in the kitchen: he | 9 to 25 %, 7.7 s -> 13 to 22 %, 6.9 s | 16 to 37 %, 7.5 s -> 7 to 26 %, 5.0 s | 4 to 20 %, 6.6 s -> 3 to 12 %, 4.7 s |
| four, the host and one more in the kitchen: the host | 24 to 53 %, 9.3 s -> 14 to 26 %, 6.7 s | 31 to 58 %, 9.8 s -> 23 to 35 %, 8.8 s | 15 to 26 %, 6.1 s -> 5 to 18 %, 4.7 s |

In all 594 matches of the version now nobody was seen to jump (a bot gone or set down before somebody's eyes), nobody was seen to move more than 0.2 m in one step, and nobody came nearer than he may; 35 hits came from a bot wholly behind something the phone knows, as before a moment after he stepped behind it. Nor was anybody seen to jump in 295 more matches in rooms that nobody tuned for (three people in three rooms, a hall, a study, a bedroom, a loft; seeds w1 to w16), where 84 of 139 people are better off by more than 1 % of the match than before and none worse beyond chance.
What is reached: with a bot for each of them, two friends in any of these rooms are without a bot at most 12 % of a match and 3.3 s on end in Free For All and Last Stand (before up to 52 % and 8.0 s), with one bot for both at most 15 % and 4.5 s (before 52 % and 7.2 s). Both in one living room: the share is no worse than before in any cell; the longest time is longer in three of them, by up to 1.4 s (one bot, the friend: 3.1 -> 4.5 s). What is not: (1) Last Stand with three or four people and somebody in the kitchen comes to 17 % in the worst match (the bar was 15), 15 % and 27 % (6.3 s): its first
waves have fewer bots than people. With fewer bots than people the one in the kitchen is still several times as badly off as the one in the living room (one bot for three: 16 to 35 % against 0 to 5 % for the host; two bots: 10 to 17 % against 0 to 1 %), because a new bot mostly comes in on the ring, six metres off, and walks for about five seconds: with three or four pictures at one spot every place that counts for all is in somebody's picture, and of a guest's walls the host knows only what `hid` has taught. (2) Team Battle with a single bot against somebody:
the friend in the kitchen with two bots 8 to 21 %, three with one in the kitchen 13 to 22 % (three bots: 7 to 26 %). One cell is worse in its worst match than before, two small rooms with no place in common and a living room, three bots, the second: 1 to 13 %, 4.7 s -> 1 to 21 %, 10.9 s; over sixteen other matches he is better off (6.1 -> 4.0 % in the middle). The host in one living room with two or three friends was twice as badly off in the first version of this rule, while the ends of his shelf counted as his ground;
now, sixteen matches each, in the middle: three people, one bot 8.4 -> 5.7 %, two bots 6.8 -> 6.4 %; four people, three bots 8.1 -> 6.3 %. A friend's own shelf the host cannot know: the third in that room 8.8 -> 9.4 %. (3) Two small rooms with no place in common (a kitchen open to the north, one open to the south; before -> now): one bot is with each of them about half the time, as it must be (without him 45 to 51 % and 43 to 56 % -> 30 to 49 % and 42 to 45 %); two bots: 8 to 16 % and 19 to 27 % -> 8 to 12 % and 7 to 17 %, 3.9 s; three: the second 19 to 26 % -> 3 to 12 %; Last Stand: 3 to 20 % and 14 to 22 % -> 2 to 24 % and 3 to 14 %.
(4) A very small room: where a phone hardly finds a place there is none to share, and whoever plays there has no bot in reach, as before (a bedroom of 3.4 m by 3.7 m: 92 % of the time; a room of 2.4 m by 2.7 m: all of it). (5) Hold The Zone does not start in such a room: it needs a place of every phone (15.2). `test/unit/friends.seats.test.mjs` holds nineteen of these matches to bars of their own and the desk to four more tests, and `node tools/artest.cjs spot` plays it in the browser with the lobby's own buttons: neither phone is asked where it is, the host holds both at one spot, and the friend's places arrive.
Cost of a host step with friends at one spot (Node, five bots, a made-up room each, 900 steps, the least of three runs in turn on a machine with nothing else to do; before -> now): two people 0.22 -> 0.31 ms, four 0.24 -> 0.35 ms, four in Team Battle 0.24 -> 0.31 ms; processor time a step 0.30 -> 0.46, 0.38 -> 0.57 and 0.39 -> 0.51 ms, fifteen steps a second.
One person alone and friends who stand apart pay nothing: 128 matches (alone in eight rooms, four modes, two seeds; sixteen scenes of friends with a fix, four modes) have the same hash step for step as the version before, and so have 15 at one spot where only one phone says places, or none.

No bot was gone before somebody's eyes or set down there nearer than the ring of the space in any of these matches, and nobody came nearer than he may; beyond that ring one was set down before the eyes of a friend who stares, one to three times a minute. Hits from bots wholly behind something the phone knows: at most 1.3 in 100 s (1.0 before; in Team Battle and Hold The Zone 3.5, before 1.0), of nine looked at one by one each within 0.5 s of his stepping behind it: a guest says it four times a second, and the line. Last Stand, each at home, two matches a scene: 33 to 95 -> 0 to 33 %, the longest 88 -> 7.9 s. The boss, whom in 7 of 10 waves nobody saw for a whole minute, is seen by one of them 62 to 100 % of it. Team Battle, two matches a scene: 22 to 99 -> 0 to 23 %; Hold The Zone 48 to 100 -> 4 to 40 %.
Three friends in three living rooms, three bots: 56 to 70 -> 10 to 12 %, 61 -> 4.5 s. A friend with an older page far from one who knows places, the friend with the older page himself: three bots 51 -> 30 %, longest 24 -> 17 s; five 38 -> 19 %, 27 -> 6.9 s. What none of this helps: somebody in a hall 1.6 m wide who never turns round (54 before, 61 now). One bot cannot be with two people in different homes: there each has to do without him half the time.
Cost, the least of five equal runs (so without what else the machine does): a host step with five bots 0.02 -> 0.06 ms in the middle, 0.16 -> 0.30 the 99th of 100, 0.5 -> 0.75 the worst.

Cost, one tick of the host with 5 bots (Node, not slowed, made-up room): 0.33 to 0.53 ms with the room, 0.07 to 0.13 ms without; the floor plan is about 0.16 ms of it. Fifteen ticks a second.
In the browser at a processor slowed four times: about 1.5 to 2.5 ms more per tick with the room than without (software graphics, few frames, so only roughly).
A question for a way (processor time in Node, real network's memory, 5 bots hurt all the time): half of them under 0.35 ms, one in ten over 1.2 to 4.8 ms, the worst 7 to 18 ms (the first calls, before the code is warm, are the slow ones); two to five ticks in a hundred ask one at all, 0.04 ms a tick on average.

### 18.4 Grenades
The thrower's phone flies the grenade once, when it leaves the hand (`flyReal`, `throwAt` in `physics.js`): off the wall, onto the sofa, over it and down behind it. It sends the place where
it came to rest: `x`, `z` and `y` (only above 5 cm). The host holds it to its own rules (range as ever, `y` 0 to 2.2 m, only in the real world, only from persons), and the blast goes off there. Every phone gets the
same place and height. On the thrower's phone the picture is that very flight (`gadget` event, bus only: `plan`, `knocks`); other phones draw an ordinary way to the same place.
14.14 holds: one grenade from the hand to the ground.
- **At a friend in the sights** the room is not asked (`aimsAtPerson`): the grenade or flash flies to their place in the rules, as without real cover (13.14), in the picture and on the wire. That place is GPS's and lies 5 to 20 m from where the camera
  shows them, so the thrower's phone shows and sounds the flight and the blast at the friend it sees (13.24) and sends the place of the rules; the host measures the blast to it. Flown through the room the grenade stopped at the wall behind them, metres from it, and missed: in a made-up living room, 400 throws a case, GPS 15 m off hit 65 of 100 instead of 91.
- One that rolls on past the reach of the throw (26 m) or the edge of the field stops there on the thrower's phone too: every point of the flight is held to the host's limits before it is drawn and sent. Before, the
  picture could show it lying at 37 m while the blast went off at 26.
- Aimed at the top of a thing it is thrown so that it stays there. When the first tries come off the edge, twelve more places and heights are looked at. Whether something can lie at the point is asked of the room (`Room.wall`, `flat`): the surface looks up, or 20 cm above the point one sees past it; a wall goes on upwards. In the made-up room, from the crosshair to where it lies, 1,132 of 1,152 throws at a sofa's top stay there. At a wall inside the play space it meets the wall where one aims; past the play space it lands on the far ring, on the floor.
- `Memory.touch` is the contact of a small ball. A wall goes on straight down behind the sofa that hides its foot (`behind`; what stops a ball behind a cell is kept until the memory changes, for a second at most: brass that lies there asks in every frame), and behind a wardrobe as the wall beside it. Where the camera has seen
  the floor itself nothing is guessed: a ball rolls under a table and past a car.
- What goes off on a sofa or a table (the host tells it higher than 0.7 m) leaves no black mark on the floor under it and throws up no floor (`onThing` in `fx.js`).
- The blast, the flash and a turret's sight are stopped by a real thing between it and a bot, or this phone's own player, when the doer is a bot or this phone's own player (`shelter`). While nobody knows a metre (17.3) the picture says it: hidden at one end and not at the other means there is something between, and the player's own end is never hidden, so no blast behind the wall before him reaches him. Both ends hidden, or neither, and it goes off as ever: he may have thrown it over something low.
  A guest's grenade goes off as it always did: the host does not know his room.
- A rocket sends `far`, the metres to the real wall: it can only shorten the flight. It goes off beside a bot only when nothing real stands between them (`shelter`, as for the blast itself); it used to go off, without harm, beside
  one behind a wall. A turret is set before a thing, never in it.

### 18.5 Small things
Spent cases, the grenade's lever and the old magazine land on what the camera saw (`cases.js moveCase`, kinds `mag` and `lever`). `magOut` decides when the magazine is let go; it also does when one picture takes long.
Smoke and dust need no rule: the picture of chapter 17 cuts them by depth. A mark on a wall is as dim as the wall: it takes the whole of the room's light (13.20), not the root of it as smoke does (`impactWorld`), or it would shine in a dim room.

### 18.6 The wire (VERSION stays 2.1; an older build ignores all of it)
| where | field | what |
|---|---|---|
| pose, guest to host | `hid: 'b1 b4'` | bots my phone cannot see. At most 16 names, 4 times a second, `''` once when it is over; nothing without the room |
| pose, guest to host | `seats: [x, z, x, z, x, z]` | up to three places where a bot would be in my player's reach (18.3), in the match's frame, to 0.1 m. Once a second while there are any, already in the countdown; `[]` once when it is over; nothing without the room |
| `use`, thrower to host | `y` | metres above the floor where the grenade lies. Left out at 5 cm and below |
| `use`, thrower to host | `far` | rocket: metres to the wall |
| `gadget` event | `to[1]` | may be above 0 |
| `welcome`, host to guest | `hid: 1` | this host understands `hid`. `G.hostHid` on the guest; without it the guest's phone leaves real cover off for that match (17.1) |

`dark` (13.13) and `hid` go in the same message and know nothing of each other. Tried in the browser with the version before (`tools/artest.cjs ages`, PT_OLD = the older page's folder), as host and as guest: both play, each tags the other, a grenade that came back from the new page's wall goes off in the old one, no errors.
The host keeps `hid` for one second, for that guest only. A bot he hit in the last 2 s, or one within 1.5 m, sees him whatever he says.
Of `seats` the host takes a plain list of two, four or six finite numbers, and of its places those inside the play circle, not nearer to that player than bots may come (1.875 m) and not farther than the far ring and 2 m; everything else is as if nothing had been said. It keeps eight of one player at most, each for 3.5 s after it was said (a message may be lost).
Beside these it remembers up to 24 places of a player, each for 20 s after it was said, and goes by them only while he is held at one spot with others (18.3, `known`): one phone holds six of its places at a time, and what is open for all of them shows only over some seconds. They are forgotten when he has moved a metre and when his phone says it knows none, the next match begins without them, and they are sent to nobody.
The field is about 50 characters in the short form, never over 70, once a second. **What it tells:** that one can stand at these points and be seen. So whoever reads it learns that it is open so far on that side, in steps of a metre, and not where the wall is: it may be right behind the point or many metres on, for a nearer point than need be says nothing (18.3). No wall, no distance to one, no outline is in it.
Measured: ten times 45 s in each of two homes, the farthest place said on each side, and somebody who knows these rules and guesses the wall with the best offset there is for that home: he is off by 0.24 m in the middle in the living room (0.14 before the steps) and by 0.25 m in the kitchen (0.09); who reads nothing and guesses the average distance is off by 0.58 and by 0.24.
So of a small kitchen the places tell nothing one could not guess, of a bigger room at best which metre the wall is in, on some sides. A guest who walks about for a whole match tells more points, never a finer one.
An older host does not read it; from an older guest it does not come (18.3).
**Known hole:** a changed game could name every bot and be left alone by those he does not shoot. It gains nothing against people. The same with `seats`: bots would come where he likes them, never nearer than they may. And who names all of them hidden and says places can have a bot set down at him again and again (each at most once in 1.5 s): he only draws them to himself.

### 18.7 What is known to be rough
- Only what the camera has seen counts, and not for long: what it knew loses weight from the 6th second on, and about 24 s after a thing was last in the picture the rules leave it out (they ask for a quarter of the full trust; after 30 s nothing is left). Then it stops no shot and no blast until the player looks there again (one look is enough: 19.3).
- No answer from the network for 6 s (a very busy phone), or the phone turned while the page stood still for more than 1.2 s: the room is off, as chapter 17 says. Then the rules are those of before: nothing real stops a shot, nobody hides, until the player has looked round again.
- With friends bots do not hide behind real things and know no way round them: from one place to the next, or to another friend, one can walk through a sofa or a wall. Only the places are open ground (18.3).
- One bot for two friends in homes of their own is with one of them at a time: each is without him about half of the time. The boss of a wave is the same: one of them has him, the other one his escorts.
- Friends whose phones say no places (no real cover, an older page) and who are in rooms of their own share the bots as before: two of them, 8 m apart, wait at most 7 s for one to be seen with three bots and 12 s with a single one (simulated); three friends with two or three bots up to 21 s. One slow bot between two rooms 16 m apart: up to 31 s.
- In a furnished room hiding places are rare. A hurt bot only looks where the camera has looked; in the rendered living room (sofa at the wall, table before the player, who turned 40 degrees to each side) he found one in 15 of 173 tries, always behind something low. In the kitchen (a doorway into a corridor as wide as the door) there was none in the simulated matches, 0 of 196 tries; in the running game a hurt bot found one in one of four runs of the final code (18.8).
- A bot who walks or steps aside while he fights can still be moved back from a table or a wall the plan did not foresee, by more than 0.8 m, two to three times a minute in those two rooms. He is moved at the speed he runs with, so it looks like walking to and fro.
- The network's own faults stay: far walls out of doors read too near, low tables read as floor, people and chairs too far. A table and chairs right before the player are the worst of it (18.8): then a shot goes through them.

### 18.8 Measured with the real network
Two rendered rooms of `tools/realroom.cjs` (they stay on the test machine), the network on the processor, judged by the true distance in every direction. The first table is the memory the network left after one look round, asked in Node; the second is the running game.
| from one look round | living room | kitchen |
|---|---|---|
| shots: off by, middle / nine of ten | 5 % / 19 % | 5 % / 17 % |
| ends more than a quarter too early / too late | 15 / 79 of 1,490 | 5 / 98 of 1,489 |
| a man wholly in the open is wrongly gone | 1 of 35 | 5 of 58 |
| a man wholly behind something is still shown | 0 of 84 | 0 of 128 |
| grenades at a truly level top 0.6 to 1 m high that stay there | 153 of 169 | 11 of 11 |
| grenades aimed at the front of a thing that end beyond the room | 2 of 895 | 33 of 1,061 |

In the game (`node test/e2e/rules-real.cjs living|kitchen [--only room|hurt]`, needs `dist/`; says SKIP where the rooms are missing): shots off by 6 to 11 % in the middle; nine of ten directions within 12 to 19 % in the kitchen (seven runs, 12, 14, 15, 16, 17, 18 and 19), in the living room within 18, 23, 87, 89, 107 and 107 % (six runs, several builds of the same day). The far ones there are the dining table and its chairs right before the player, 1.3 to 2.7 m away: in the two runs where the directions were listed (`--worst`) the network put them at 2.5 to 4 m, sure of it in most (trust 0.7 to 1), so shots went through them. Looked at more directly the same chairs do hide a bot's legs. Three bots in each room shown as the truth says, to 0.22; a hurt bot rarely hides here: in the kitchen in one of four runs of the final code. He walked 6.5 m in 7 s to a place behind something low, where at the end of the wait the game still showed two thirds of him, stood there 1.9 s and fought on. In the living room none did in the five runs whose log was kept; with an older build one did.

### 18.9 Together with whole-body hits, the night picture and the OUT signs
- **The cut in the night picture.** `node test/e2e/glass.cjs` films the glass itself: a camera picture whose colour says where it was taken, the game's own directions beside it, while the phone turns 40 degrees a second. How far the game's world runs ahead of the picture: by day 20 ms, 0.4 degrees off; with the
  night picture (17 ms later on the glass, `camLate`) -12 to 13 ms, 1.5 degrees off, where one frame of this slow machine turns 0.8 and 1.8. So by night it stands as well as by day; on no real phone measured. With the real network in the rendered living room at a mean of 50 to 55 (night picture on, `half`) a bot behind the sofa is cut
  along its back as by day (looked at, three places).
- **Too dark for the network** (mean under 34, back at 42): real things hide nobody, stop no shot, and no floor line is shown. The finder and the night picture go on; they reach much further down (13.13). So in a lamp-lit room there is real cover, in a dark street there is none: that is chosen (17, "when unsure").
- **A friend.** `node tools/artest.cjs friend`: a filmed person under a depth picture that has his body in it. By day and in a dim picture: the hit counts, the plate, the light, the stripes and the OUT sign are whole, a bot behind him is hidden by him, no mark lands on him, and nobody is hit when the finder says "nobody".
- **I am out**: camera, night picture and the game's own canvas lose their colour together, so a bot behind a sofa is as grey and as cut as before.

## 19. The real room: metres (`src/room/fit.js`, `src/room/memory.js`) and the test room (`tools/realroom.cjs`)

Comments in the code call this chapter "The room".

The network (Depth Anything V2 Small, q4f16) says for every point of a camera picture how near it is, but in a measure that is new
with every picture: `1/z = a * d + b`, a and b unknown. `fit.js` finds a and b from the one thing that is known in every room, the floor.
`memory.js` keeps the metres by direction and answers the game. Both are pure: no page, no picture, no import, nothing sent or stored.
They run in the worker, on the page and in Node. **Not sure = no**: a soldier wrongly shown is the game as it always was.

**Scale.** All metres are the game's: the eye is `C.EYE` (1.62) above the floor. Somebody whose phone is really 1.45 m up sees a
room that is 12 % larger in game metres; the soldiers in it are too, so cover stays right.

### 19.1 What the caller has to do

`see.js` (chapter 16) is that caller.

1. **Floor look.** Collect about 9 looks in 3 s while the player turns (some 90 degrees) with the phone pointed at bare floor, 25 to 35 degrees
   down. `floorLook(looks)` -> `{ ok, sure, fits, tilt, why }`. `ok` is `sure >= 0.35`. Not ok: say one short line ("Point at the floor and
   turn slowly") and look again; after a few tries play as today. Three looks are not enough where a table is near.
   A floor look that failed is not thrown away: each of its looks that is good enough by itself (the next point) is remembered.
2. Put **only the good ones** in: `fits[i].good && M.put(d, w, h, view, fits[i], now)`; `last` = the last good fit. Give every later view `view.tilt = Q.tilt`.
3. **The first look of all has to see the floor.** A look that nothing is known for says by itself what a metre is, and it may do so only when a quarter of its
   picture is floor and the fit is sure of it: `good && floor >= 0.25 && sure >= 0.5` (`enough` in see.js). The same goes for a look that shares nothing with what is known (memory in less
   than 4 % of the picture). Before this rule a phone held level all through the 3-2-1, which sees a strip of floor at most, read a small room up to 1.7 times too near and cut soldiers
   in the open away (19.4). A look that is refused for this says `floor: true`, and the game asks for one look down (17.3); meanwhile only the floor's proof hides (`cutFloor`, 17.2).
   Out of doors less will do: `floor >= 0.12` where the floor in it runs out 9 m or more (`reach`). In a yard full of things a level phone sees no more than a tenth to a fifth of floor. Level looks all round in the rendered rooms, three
   standing points each: in the yard all that this lets in read 0.87 to 1.02 of the true distance in the middle; living room and kitchen get none in. With 0.08 one did, down the kitchen's hallway, and read everything a fifth too near.
4. **Every later look**: `g = fitLook(d, w, h, view, M, last)`; `if (g && g.good) { M.put(...); last = g; }`. `view` is where the phone pointed
   **when the picture was taken**, not when the answer came. Take its yaw from **`pose.turn`, never from `pose.yaw`**: `pose.yaw` carries the compass correction, which wandered up to 1.2 degrees with perfect sensors in the test room while `pose.turn` stayed exact. The memory's
   directions are then those of `turn`: a point of the world is turned by `pose.turn - pose.yaw` about the phone before it is asked for. When the sensors were asleep (`woke()` in sensors.js) `turn` goes on where it was though the phone may have moved: `M.clear()`. The looks have to hang together: a look that shares nothing with what is known is
   refused (`good: false`), because a worktop alone in a picture cannot be told from a floor. So the ring closes while the player turns; nobody has to be sent round.
5. `g.against` says that a look contradicts the memory. One or two: people move, ignore it. Several in a row (see.js: 5): the memory is wrong (the player
   has been carried elsewhere): `M.clear()`, and the next look that sees enough floor begins anew.
6. `M.walk(dx, dz)` when the game moves the player. Small steps are only noted; from 0.12 m on all cells move, about 10 ms: in the worker.
7. For the page: `M.pack()` in the worker (two arrays, 288000 and 288000 bytes, transferable), `M.load(p)` on the page. Ask there with `hides`, `ray`, `normal`.
8. **Place bots and grenades by the room's own metres.** Far walls read up to a tenth too near (below). A bot put at true or fixed metres close to
   a wall can stand "behind" it. Ask `M.ray` from the phone and keep the bot at 0.85 of the answer or nearer; only then the wall cannot swallow it.

### 19.2 fit.js

| export | |
|---|---|
| `lens(hfov, ratio)`, `upOf(pitch, roll)`, `floorInv(x, y, up, eye)`, `toWorld(x, y, yaw, pitch, roll, out)` | what a camera looks at; yaw clockwise, pitch up, roll as `Engine.poseAR`; `hfov` is across the WHOLE picture (`cfg.arFov`) |
| `floorLook(looks, opt)` | all looks of the sweep together: one a, b each, one floor for all |
| `fitLook(d, w, h, view, memory, last)` | a later look: the floor in it and what the memory knows |
| `invOf(fit, d)` | 1/z of one answer |
| `cameraAngle(looks)` | the camera's real angle; the looks need `grey` (Uint8Array gw x gh, about 196 x 112) -> `{ hfov, sure, match, arm, look }` or null; `look` is the floorLook with that angle |
| `lensOfTurn(looks, fits, arm)` | the part of it that compares the pictures |

*A table is not the floor.* For a fixed b every floor point asks for the same a. Things over the floor ask for a smaller one, so the floor is the
LAST heap of answers and a table top a heap before it. A fit that leaves much under its floor is wrong (`under`). Over several looks the a, b of a table do not
agree about one floor; looks that read farther than their neighbours (a table filled the picture) are left out. `sure` falls with what lies
under the floor, with a second heap just before it (`lead`), with looks that disagree and with a short view of the floor. In 240 made-up rooms 237 right floors were
accepted, 1 wrong one (sure 0.36), 2 wrong ones refused. On the network's answers: with the check's table 0.75 m high filling three looks, sure 0.22, refused; the same table from
1 m farther back 0.69 and right; all others 0.61 to 1.00, but for one refusal of a good floor (living room, arm 40 cm, 78 degrees).

*b.* b is about 1/z of the farthest thing: 0 to 0.05 outdoors, 0.09 to 0.17 in rooms, 0.17 to 0.30 looking down in small ones. The tighter limit the check
proposed (0.10) would be wrong in every room; it stays at 0.30 with a price above 0.2, and up to 0.50 for a look that the memory already backs.

*Tilt.* A sensor error in pitch is almost swallowed by b; what can be seen from the sweep is the lean across. `tilt` (degrees) holds what several directions agree on, otherwise 0.

*Later looks* hold on to the memory only loosely (weight 0.08): held tightly, small errors crept round the circle until the room behind the player was 1.6 times too
large. Where the loose fit contradicts the memory a tight one (0.6) is tried and taken only when the memory then agrees.

*A memory that proves itself right* (`denied`). Where the memory and a new look share only a few near things, a nearly flat line (small a, b about 0.3) suits those as well as the right one and puts everything else at three to four
metres. Once that is remembered, the next look finds it confirmed, and because the memory "knows" things before the floor, no point of the picture counts as floor any more (`BEFORE`). So where a fit leaves almost no floor (4 % of the
look) the floor is asked by itself, without the memory. If it finds a sure floor (0.5, that is about 9 % of the picture: a strip between two things, 7 % of a living room's, once threw away a memory that was right), and that floor would be neither floor nor level under the memory's line but would rise away from the eye, the look is `against`: no metres, nobody hidden,
nothing remembered, and after five in a row the memory goes.
Less far off the same thing happens with some floor left: a yard's wall 15 m away remembered at 10, the pillar at 2 m at 2.8. The tight fit (0.6) then agrees better with the memory than the loose one, the wall is most of the picture, and the memory wins. So every fit is asked this way: where some floor is left and the rest of it would rise away
from the eye, the look keeps the line of its own floor, unbent, and the memory learns from it. In the rendered rooms nothing gets worse by it (living room 0.3 and 0.6 % of the open gone, kitchen 0.5 and 1.2, yard 0.3 and 0.3).
A worktop or a ledge that fills the picture stays level under the memory's line (everywhere the same share nearer than the floor), so there the memory keeps the last word. (17.10)

*Camera angle.* From how far the picture shifts for the turn the sensors tell, with the length of the arm (the phone goes round the player) found at the same time. 54 cases (three
rooms, 56, 66 and 78 degrees, arm 0 and 0.4 m): clean sensors within 0.8 degree; 0.4 degree of noise within 3.7; 1 degree of noise up to 11.5 off, but within 5
wherever `sure` is 0.5 or more. **Use it from sure 0.5 on, else keep cfg.arFov.** The other way, the angle at which the floor fits best, is off by 10 degrees in the middle and is not used. It
costs 0.3 to 1.4 s once: in the worker, after the floor look. What it is worth: soldiers in front wrongly cut 2.1 -> 1.0 % (living room, phone of 56 degrees), points behind things wrongly shown 59 -> 22 % (yard, 78 degrees).

*Left out:* correcting standing things by where they touch the floor. On all scenes together it changed nothing or made it worse (mean error of ln z:
nearer than 3 m 0.154 as read, 0.165 corrected; to 4.5 m 0.077 and 0.075; to 7 m 0.070 and 0.069). The foot is used for one thing only, see `stands` below.

### 19.3 memory.js

`new Memory({ W: 720, low: -60, high: 40 })`: half a degree a cell, 144000 cells, about 6.5 MB with the spare copy for walking.

| | |
|---|---|
| `put(d, w, h, view, fit, now)` | one look; now in seconds |
| `at(yaw, pitch)` -> `{ m, trust }` | straight metres to the first real thing; one object, used again |
| `hides(x, y, z, eye)` -> 0..1 | is something real before this point? x east, z south from the phone, y above the floor. **0.5 and more = yes** |
| `ray(x, y, z, dx, dy, dz, max, eye)` | metres to the first real thing, not the floor, or Infinity |
| `normal(yaw, pitch, out)` | which way the surface looks |
| `walk(dx, dz)`, `settle()`, `tick(now)`, `clear()`, `pack()`, `load(p)` | |
| `open` | 0 a room, 1 out of doors (many far things at eye height) |

*Steady.* The same answer again is averaged in; a different one must come twice before it is believed, so an edge that jumps from look to look
stands still. Out of doors a FARTHER answer counts at once, if the look sees the ground (a tenth of its picture): one into the trees and the sky holds on to a few near things alone and
reads them up to twice too far; the hedge was gone after the phone had been tilted up and back.

*Two ages.* Not seen for 30 s (`FORGET`): it hides nobody any more, somebody may have moved it. But rooms stay as they are, and what was seen up to 180 s ago (`HELD`) still says what a metre is:
new looks may hold on to it (`grip`, beside `trust`, in `know`). Before, both were 30 s: after 40 s of darkness or of the phone at the ceiling nothing could be held on to and nothing was
clean enough to begin anew, so real cover never came back in that match. After 180 s without one good look everything is forgotten and the first look rule holds again.

*Trust by distance.* A thing hides a point only if it reads nearer by a margin: 6 to 12 % where numbers are good; growing to 30 to 40 % out of
doors from 3.5 to 6 m, anywhere from 5 to 8 m, and beyond what the floor backs. Where the surface is seen to go down to the floor and the floor begins there at the same distance
(`stands`) only a quarter of that is asked: a car, a wall with its foot in sight. The wall over a hedge gets the full margin. Why: outdoors nine tenths of what
reads under 4.5 m is within 1.18 of the truth, but what reads 6 to 8 m can be 1.2 to 2.3 times as far.
The picture is cut with narrower margins (`needs`, 17.2): 5 % where the numbers are good, 35 % far away. In a dim picture they grow by up to 6 % more (`dim`, set by see.js: from mean brightness 56 down to 36
of 255; under 34 real cover is off, 17.3), because there the network sees less.

### 19.4 Measured

**By the builder of these files**, before chapters 17 and 18 existed (the last part of this section has the whole chain as it is now).

The shipped weights (q4f16) on the processor, 392 x 224 and 322 x 182, answers of the network on rendered rooms with true distances: living room, kitchen with hallway and yard (three standing
points each), the check's door, table and hedge scenes, the lab's 48 pictures. A 1.80 m soldier is stood at every place where one can stand. *cut* = points in the open wrongly cut away,
*shown* = points behind something real wrongly shown. *Before* = the lab's geo.js. Rules were tuned on these same rooms, and the lab's pictures led to two late changes: no scene here is unseen.

| standing | before cut | before shown | after cut | after shown |
|---|---|---|---|---|
| 1.5 m | 0.2 | - | 0.6 | - |
| 2 m | 0.2 | (few) | 0.1 | (few) |
| 3 m | 0.2 | 28.6 | 0.2 | 21.9 |
| 4 m | 0.6 | 25.3 | 0.3 | 23.0 |
| 6 m | 6.7 | 6.8 | 2.5 | 10.3 |
| 8 m | 11.8 | 7.3 | 1.1 | 14.6 |
| 11 m | 60.9 | 1.4 | 12.0 | 16.8 |
| all | 4.0 | 9.9 | **1.0** | 14.7 |
| lab's 48 pictures, all | 6.0 | 5.9 | 3.4 | 17.0 |

| turning 70 degrees in 3 s (322 x 182) | before cut | shown | after cut | shown |
|---|---|---|---|---|
| a look each 0.4 s, answer 0.25 s late | 4.1 | 13.1 | 2.3 | 19.1 |
| 60 ms wrong time stamp | 5.4 | 15.8 | 3.3 | 22.3 |
| 1 degree of sensor noise | 5.1 | 17.5 | 2.9 | 24.3 |
| a look each 0.6 s, answer 0.4 s late | 3.8 | 16.3 | 1.9 | 23.4 |

By distance while turning, after: 4 m 0.6 % cut, 6 m 3.6, 8 m 8.5, 11 m 22.2.

| walked about 1 m to the next standing point | before cut | shown | after cut | shown |
|---|---|---|---|---|
| nothing new seen yet | 1.6 | 93.1 (it forgets) | 1.2 | 18.9 |
| with new looks there | 3.7 | 17.9 | **0.5** | 17.5 |
| the game does NOT know of the step, nothing new seen | - | - | 4.0 | 35.3 |
| the same, with new looks | - | - | 1.5 | 26.1 |

A look each 10 cm along 1 m, judged one look behind (six paths, pictures warped from the all-round ones): before 2.9 cut, 13.0 shown; after 0.7 and 18.4; the game not knowing of the steps 0.8 and 25.5.

A phone that does not notice a step costs mostly cover, not trust, except in a kitchen with 1 m of room round the player (21 % cut there until a new floor look).

Sensor's pitch 3 degrees wrong upwards: 0.4 % cut, 32.9 shown (before 0.8, 26.6); downwards: 4.1 cut, 9.3 shown (before 10.6, 5.3).
Standing still, points that change from look to look: 0.25 to 0.47 % (before 0.67 to 1.86); with 1 degree of noise 0.45 to 2.5 % (before 1.0 to 6.2).
Metres read against true, middle: 0.89 to 1.16 up to 6 m, 0.77 to 0.96 beyond (far things read too near). Surface direction: middle 12 to 19 degrees off, one in ten more than 45.
Speed in Node on the busy build machine, processor time: floorLook of 9 looks 86 ms, fitLook 5, put 0.9, 10000 `hides` 3.0, 1000 `ray` 3.3, 1000 `normal` 1.4, pack 2.1, load 1.5, a walk step 9. Phones were not measured.

**Known limits.** A soldier close before a wall in a small room can lose a part (kitchen point B: 10.3 % cut, before 4.4: the only standing scene that got worse by much, the floor
is right there but the network puts everything on that dark stone floor 10 to 25 % too near, which the floor alone cannot tell; a margin of 0.10 instead of 0.06 brings it to 6.3 and shows 3 % more elsewhere). People and thin things read into what is behind them, so a soldier behind a real person often shows. Glass and mirrors are walls or holes as the network
sees them. The far side of cover is unknown: `ray` stops at what the phone can see. Nothing here was tried on a real room with a real phone.

**The whole chain as it is now** (see.js, cut.js, memory.js after both reviews), offline: the real network's recorded answers (int8, and q4f16 where the second number stands) for four rendered rooms with true distances,
three of the test room's and a loft made by a reviewer that nobody tuned on. A floor look of eight pictures, then 25 looks round, the phone held 4 to 20 degrees down. Soldiers of 1.8 x 0.45 m at 13 distances from 1.3 to 10 m.
*Cut*: soldiers wholly in the open who lose more than a tenth. *Shown*: points of soldiers wholly behind something that are drawn all the same; *close*: the same for those less than 0.6 m behind it.

| | cut, % | shown, % | close, % |
|---|---|---|---|
| a good phone | 0.1 / 0.1 | 1.0 / 1.0 | 5 / 5 |
| camera of 58 degrees, told 66 | 0.1 | 1.9 | 12 |
| camera of 76 degrees, told 66 | 0.1 | 0.6 | 5 |
| pitch 3 degrees wrong, upwards | 0.0 | 6.2 | 27 |
| pitch 3 degrees wrong, downwards | 1.0 | 0.7 | 1 |
| lean 3 degrees wrong | 0.2 | 1.8 | 7 |
| a table fills the floor look | 0.1 | 2.9 | 12 |
| a third of the light, grain | 0.4 | 2.6 | 18 |
| phone tilted up to the sky or ceiling and back | 0.0 / 0.1 | 2.3 / 1.7 | 5 / 3 |
| **no floor look at all**: before the rule of the first look | 1.1 / 8.6 | 18 / 7.5 | |
| the same, now | 0.0 / 0.0 | 41 / 16 | |
| the same, pitch 3 degrees wrong downwards: before / now | 6.1 / 0.9 | 2.1 / 8.7 | |

Without a floor look 112 of 250 looks have metres now (237 before) and 7 of 100 with the other file (97 before): the rest hides nobody, that is what the line in the match is for (17.3).
Soldiers half behind something: 17 to 27 % of their hidden points are drawn, 1 % of their open ones are gone. By how far a hidden point is behind the thing before it, drawn all the same: 0.3 to 0.5 m 25 %, 0.5 to 0.8 m 12 %,
0.8 to 1.2 m 6 %, to 2 m 3 %, farther 1 %.
After a blind time of 40 s (dark, the phone at a wall or a ceiling, no answers) hiding was back in 96 to 99 % of the next 20 s with the phone at the floor (before: never again in that match).

### 19.5 The test room: `tools/realroom.cjs`

`roomPage(browser, url, { room, point })` is `phonePage` of `tools/artest.cjs` in a rendered room: `getUserMedia` gives a canvas stream cut from an all-round picture for the yaw, pitch, roll and
camera angle of that moment, and `deviceorientation` events go with it. `p.room.look / turn / stand / set`, `p.room.dist(yaw, pitch)` = TRUE metres. Options: camera delay, sensor
delay, noise, constant errors, camera angle, light, grain. The rooms (living, kitchen, yard; A, B, C; all CC0) are not in this folder:
`PT_ROOMS`, default `depth/rig/out` on the build machine, with a README there; without them `test/e2e/realroom.cjs` says so and passes. Never measure speed with it: the picture is drawn by software.

**Tests.** `test/unit/roomfit.test.mjs`, `roommemory.test.mjs` (on made-up rooms of `roomscene.mjs`), `test/e2e/realroom.cjs` (the camera picture lies within half a degree of where the game says it is).
