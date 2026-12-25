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
src/host/host.js           authoritative match rules                   (host agent)
src/host/bots.js           drone AI                                    (bots agent)
src/client/client.js       local player sim, snapshots, hit claims     (client agent)
src/client/input.js        touch / mouse / keyboard / gamepad          (input agent)
src/render/engine.js, src/render/arena3d.js   renderer, camera, sky, yard   (engine agent)
src/render/actors.js       drones, remote players, nameplates          (actors agent)
src/render/viewmodel.js    first-person blasters                       (viewmodel agent)
src/render/fx.js           tracers, impacts, explosions, particles     (fx agent)
src/render/props.js        turrets, drops, zone, thrown gadgets        (props agent)
src/hud/hud.js, src/style/hud.css            in-match HUD + touch controls (hud agent)
src/ui/screens.js, src/style/screens.css     menus, lobby, end, settings   (screens agent)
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
Every frame: `Input.update, Sensors.update, Net.update(now), Client.update, Host.update(now) (if hosting),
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
4.1 Top level: `phase, world ('sim'|'ar'), role (null|'solo'|'host'|'guest'), meId, now, dt, set, clock {left, countdown},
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
correction in it: arbitrary zero, never nudged; what the training range aims by), heading (raw compass or null),
fix {lat, lon, acc, t}|null, acc, camera (stream live), seen (true/false = person in the sights, null = unknown),
box and found (that person on the stage, and as directions: 13.10), dark, blind (13.13), anchor (true = no usable GPS, player is pinned at the arena origin), err (readable)`.

## 5. Bus events
Emitted by Client unless noted. `mine` = I did it, `me` = it happened to me. Positions are `[x, y, z]` arrays.
- `phase {from, to}` (core) · `resize {w, h, rot}` (View) · `cfg {key, value}` (store) · `pause {on}` (Flow) ·
  `net {status, detail}` (main) · `quality {level}` (Engine) · `toast {text, kind}` (anyone; Screens shows it) ·
  `econ {why, cash}` (store.js `commit`: cash, items or worn things changed) · `ads {ready}` (Ads: an offer came or went) ·
  `result {result}` (Client: the match ended and was paid; `G.result` is set)
- `shot {by, w, o, d, len, pellet, mine, hit: null | {kind: 'player'|'turret'|'world', id, zone, p, n}}` — one per
  tracer. For my own shots Client emits immediately from the local raycast; for others when the host event arrives.
- `hitconfirm {to, zone, dmg, kill, head}` — my shot or gadget hurt someone (host-confirmed).
- `flick {}` — the phone was snapped towards the ground (Sensors); Input reloads on it.
- `damage {to, by, amt, src, zone, hp, absorbed, me, mine, fromYaw}` — anyone hurt. `src` = weapon id or
  `nade|rocket|turret|strike`.
- `kill {by, to, src, head, streak, assists, first, mine, me, byName, toName}`
- `streak {n, label, line}` — my streak milestone (from `STREAKS`).
- `spawn {id, x, z, yaw, me}` · `reload {by, w, dur, mine}` · `swap {by, w, mine}` · `dry {}` (I pulled the trigger, empty)
- `need {g}` — simple controls only: I asked for the grenade and none is ready (13.14); the HUD answers on its prompt line.
- `chance {op, ...}` — the second chance of a run played alone (13.16): offered, an ad started or ended, taken, gone.
- `gadget {by, g, from, to, dur, d, speed, maxT, mine}` — shield: dur; flash/nade: arc from->to over dur (boom follows);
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
blocked, reject with "Online play is not available in this viewer. Open the game in a browser.".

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
### 6.1.3 Drawing other people (`src/client/playback.js`, one per player in client.js)
- Poses are played by when they were true, not by when they came. The delay covers 85 % of the waits of the last 4 s, 0.03 to
  0.35 s behind the quickest news, and moves by at most 0.1 s per second. Gaps: up to 0.25 s of fading last movement, then the
  figure stands still; a wrong guess is mended at up to 8 m/s, never by a jump. A respawn is a jump on purpose (`reset`).
- News 0.4 s fresher than ever: my own phone slept, the line is learned anew at once.
- Hosts without `at`: the old fixed 0.12 s; two snapshots less than 20 ms apart count as one.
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
`onPeer(id, what)`, `setOption(key, value)`, `addBot(level, team?)`, `removeBot(id?)`, `start()`, `rematch()`,
`update(now)` (fixed steps of 1/TICK_HZ with an accumulator; forgive sleeps > 3 s like v1; skip while
`G.paused && role === 'solo'`, shifting timers so nothing expires during a pause). Sends with
`ctx.mods.Net.toAll / to`. `Host.init` calls `ctx.mods.Bots.init(ctx, api)`; `addBot` creates the player record then
`Bots.create(p)`; every fixed step during play calls `Bots.tick(dt, now)`. All randomness through one seeded rng
(`U.makeRng`; seed from `ctx.query.get('seed')` when present) so tests are repeatable.
Full rules in section 8 and protocol in section 7. Port lobby/reconnect/away/GPS-fix gating logic from v1
(`hostHandle, hostDrop, hostStart, needFix, pub, hostTick`).

### 6.3 `Bots` (src/host/bots.js) — drone AI, host side. Pure logic, runs in Node.
`init(ctx, api)`, `create(p)` (attach AI state to a bot player record), `remove(p)`, `tick(dt, now)`, `reset()`.
Host player record `p` (shared with Host): `id, name, team, bot, w, slots, x, z, yaw, pitch, ads, hp, alive, guardUntil,
shield, energy, k, d, ...` and `p.ai` (yours). Bots move by writing `p.x, p.z, p.yaw, p.pitch` (always through
`Arena.collide`), and act only through `api`:
- `api.H` — host state: `{ players: Map, set, world, phase, now, centre {x,z} (AR play centre), ents, rng }`
- `api.foes(p)` -> alive, connected enemies of p · `api.canSee(a, b)` -> line of sight (always true in 'ar')
- `api.fire(bot, { w, yaw, pitch, hit: null | { id, zone: 'head'|'body' } })` — one trigger pull (host applies
  fire-rate, damage, events). You decide hit or miss (see BOT_LEVELS: reaction, aim error, distance, target motion).
- `api.use(bot, g, { x, z, yaw, pitch })` -> bool (same validation as humans) · `api.reload(bot)` · `api.swap(bot, w)`
Behaviour: sim — navigate with `findPath`, hold angles, strafe, use cover (`findCover`) when hurt, push objectives
(zone, drops), never walk through boxes, never jitter in place; ar — no geometry: orbit and approach real players at
6-25 m around `H.centre`, keep moving so they are fun to track with a phone. Three clearly different skill levels;
Rookie must be beatable by a first-time player on a touchscreen, Elite should feel sharp but fair (never instant
head-snaps; always a visible reaction delay). Burst fire with pauses, reload when empty, drones lose track when
flashed (`p.blindUntil`).

### 6.4 `Client` (src/client/client.js)
`init(ctx)`, `hello()`, `onMessage(msg)`, `update(dt, now)`, `fire()`, `reload()`, `swap()`, `useGadget(id)`,
`setTeam(team)` — the action methods return true when accepted and are also driven from `G.input` every frame.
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
Real humans in `ar`: NO body (the camera shows them) — only a floating marker at their GPS position: name, hp bar,
distance, team colour, softened by `acc`. Actor attachments: armour (`shield > 0`: a steel bar under the health on the plate, a steel outline, sparks where it stops a round; never a glowing ball), spawn-guard shimmer,
overcharge glow, blob shadow. Nameplates as sprites: friends always; foes only while they are my `self.target` or
were hurt by me in the last 2 s. Share geometries/materials; <= 14 meshes per actor; 12 actors on screen.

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
damage numbers for my hits (white body, yellow head, red kill), respawn beam, pickup sparkle, ambient dust.
All pooled, scaled by `R.quality`, additive glow done with sprites (no post-processing).

### 6.11 `Props` (src/render/props.js) — `init(ctx, R)`, `update(dt, now)`; reads `G.ents` + bus events
Turrets (tripod, rotating head following `yaw`, team light, firing flash, wreck on `die`), supply drops (crate under
a parachute for `eta` seconds, beacon light column and kind colour once landed), zone (ground ring of radius `r`,
soft light column in the owner colour, capture progress arc, contested flicker), thrown grenade/flash (arc, spin,
blinking light), rocket (body, flame, smoke trail until its `boom`), airstrike (pulsing ground designator during the
warning, then streaks from the sky for each `boom`), my own gadget aim marker on the ground at `G.self.aim` while a
spot gadget is affordable (subtle).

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
WebAudio. Every sound has a synthesized version (layered noise/oscillators, good enough to ship). Optional recorded
takes arrive as `window.PT_AUDIO = { id: base64 mp3 }` from `audio-pack.js` (load it with a `<script>` tag after
unlock; ignore failure); when present they replace the synth for that id. Ids: `shot_pulse, shot_scatter,
shot_longshot, shot_volt, dry, reload, swap, hit, hit_head, kill, hurt, shield_on, shield_break, throw, flash, boom,
rocket, turret_place, turret_fire, strike_siren, strike_fall, drop, pickup, zone_cap, zone_lost, beep, go, ui_tap,
ui_back, level_up, step, whiz, heartbeat, respawn, win, lose`, voice `vo_<line>` for each `LINES` key, music
`mus_menu, mus_match`; the armoury's own ids are in 14.11. Mixer: master/sfx/voice/music from `cfg`, limiter, distance + pan for world sounds relative to
`G.self`, music ducks under the announcer. Subscribes to bus events itself; `opts = {x, z, vol, rate}`.

## 7. Protocol (JSON objects with `t`)
Guest/own client -> host:
- `{t:'hello', pid, name, ver, slots, mk: [m0, m1], skin, beam, use: [boost ids], level}` -> host answers `welcome`
  then `lobby` (or `phase`+`snap` when rejoining a running match; restore the record by `pid` as v1). The client sends
  only what its profile owns. The host sanitises every field: unknown or repeated blasters fall back to the defaults,
  marks outside 1-3 become 1, an unknown finish or beam becomes 'stock', `use` is cut to known boost ids, each once.
  The loadout is taken in the lobby; mid-match a hello only refreshes `use`, and only while the host holds no receipt.
- `{t:'boost', use: [boost ids]}` — the receipt for the boosts the client used up, sent when play begins (an empty
  list too) and again on a repeated play message. The host takes one per player per match, only in countdown or
  play, only ids armed in that player's hello, and only `fair` boosts when `set.fair`.
- `{t:'in', x, z, yaw, pitch, w, ads, fix (bool), acc, seen, dark?}` — my pose. In AR `x,z` come from GPS via `G.origin`;
  `dark: true` is said only while this phone's camera picture is too dark (13.13);
  before an origin exists (lobby) send `{t:'in', lat, lon, acc, fix}` instead.
- `{t:'fire', w, yaw, pitch, hits: [{id, zone, dist} | {turret: id, dist}], n?}` — one trigger pull (all pellets). `n` (real world only): this
  shot has found nobody yet and stays open, its running number.
- `{t:'late', n, hits: [{id, zone, dist}]}` — whom the open shot `n` has hit after all (11.2.1). Judged as the shot itself would have been, once, no
  more pellets than it had left, at most 1.2 s after it. Not loose (`net/lane.js`): it must not overtake its own shot.
  **An older page at the other end** (somebody has the game of before open; `VERSION` is the same, both ways were played: hit, tagged, back in, the end of the round).
  A new guest with an older host: `n`, `late` and `dark` mean nothing there and are skipped, so a shot that was fired before the camera had looked does not count after
  all; everything else does. An older guest with a new host plays as it did before. In the short form of a pose `dark` stands where the older page keeps "the rest" and is
  a plain number there, which it skips (`lean.test.mjs`): a next field needs the same thought.
- `{t:'reload', w}` · `{t:'swap', w}` · `{t:'use', g, x, z, yaw, pitch}` · `{t:'team', team}` · `{t:'bye'}`
Host -> guests:
- `{t:'welcome', id, ver, set, phase}` · `{t:'kick', why}` · `{t:'hostbye'}`
- `{t:'lobby', set, players: [{id, name, team, bot, host, fix, level, skin, beam, mk}], canStart, why}`; `set` also
  carries `space` and `fair`.
- `{t:'phase', phase: 'countdown'|'play'|'lobby', n, set, countdown, origin}` — `n` is the match number, counted up at
  every start. Only the copy that answers a hello may also carry `boosts: [ids]`: the receipt the host already holds
  for that player, so a reloaded page does not use its boosts up again.
- `{t:'snap', left, players: [4.2 fields without the derived ones], ents (4.4), score: {1, 2}}` every tick. Players
  carry `beam` and `mk` (the mark of the blaster in hand; 1 for drones and in fair matches), and `dark: true` while their own
  phone says that its picture is too dark (13.13).
- `{t:'ev', e: [...]}` batched per tick, in order. Event kinds (`k`):
  `shot {by, w, o, d, len, n (pellets), hits: [{id | turret, zone, p}]}` (client ignores its own),
  `dmg {to, by, amt, src, zone, hp, absorbed}`, `kill {by, to, src, head, streak, assists, first}`,
  `spawn {id, x, z, yaw}`, `reload {by, w, dur}` (the real time: mark and Fast Hands included), `swap {by, w}`, `gadget {by, g, from, to, dur, d, speed, maxT}`,
  `boom {kind, p, r}`, `blind {id, dur}`, `turret {op, id, to, hit}`, `drop {op, id, kind, x, z, eta, by}`,
  `zone {op, team, x, z}`, `wave {n, count}`, `say {line, to}` (`to`: null = all, a player id, or 't1'/'t2'),
  `energy {id, amt, why}`, `toast {text, to}`.
- `{t:'end', n, result: {mode, reason: 'time'|'limit'|'wiped'|'left'|'last'|'quit', winner: {team, id, draw}, teamScore, waves,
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
- Countdown `RULES.countdown` s (players are placed on spawns in sim, cannot fire), then play for `set.mins`.
  The countdown is seen and heard in full: alone, a countdown frame that stalled (the range being built and first drawn)
  counts as a quarter second on the host, the most the page's own clocks step for one frame; with friends the host keeps
  real time and every client's countdown follows real time too, so after a stalled frame the numbers skip ahead and GO
  never cuts the last one short.
- Fire: token bucket per player from the weapon `gap` (v1 `p.tok`). Validate each claimed hit: victim alive, a foe,
  not spawn-guarded, distance (from host positions) within weapon range x 1.15 (+ GPS accuracy in ar), claimed
  distance roughly consistent, line of sight in sim (`canSee`), at most `pellets` hits. Damage = `dmg` x falloff x
  (head ? weapon `headMul` : 1) x (overcharge ? 1.6 : 1), shield absorbs first. Firing ends your spawn guard.
- Down: victim `alive = false`, respawns after `RULES.respawn` at `pickSpawn` (sim) or where they stand (ar humans);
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
- Connection: v1 behaviour — `away` after 15 s without `in`, dropped at 75 s, record kept for rejoin by `pid`;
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
- People: the default hit mode `both` = compass + GPS choose which player, and the camera must see a person in the
  sights (`G.pose.seen === true`). `seen === false` = no tag: that is how a real wall protects you. The person
  detector starts automatically (in the lobby, so it is ready at "Go") for every real-world match with more than one
  human. Its state is `G.pose.vision`: 'off' | 'loading' | 'on' | 'failed'. When it cannot run, the lobby and the HUD
  say plainly that tags fall back to compass + GPS and real cover will not block.
- The detector looks where the player aims, at two cuts of the picture: 11.2.1.
- Drones are holograms. A camera overlay has no depth, so real things cannot block them. How to play says so in
  one line. You beat drones by moving, shielding and out-shooting them, not by hiding.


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
  every fourth look, because GPS may be wrong; with nothing known, both in turn. The hand-over is at about 30 m: there a
  person is a tenth of the whole height and half of the tight cut, so nobody falls between the two.
- The size of the detector's input and the model are what they were, and so is the number of looks a second in nearly every place. Only
  where one look asks for the next (below) a slow or hot phone looks more often: 1.6 instead of 1.3 times a second with 250 ms a look and a
  friend at 24 m, 1.1 instead of 0.8 when it is hot. Along a hedge (`lately`) that is over after the first answer.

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

**The aim.** The crosshair may be `SLACK` = 12 px of an 844 px wide screen beside a person: about one degree in the hand,
the same on the glass at 1 m and at 100 m, for both sides alike. A scope magnifies the person, not the slack, so out
there it forgives less the more it magnifies. (Before, the slack was a share of the cut that happened to be looked at.)

**Pictures laid over each other** (`gather`, `layOver` in vision.js). Under `DIM` = 50 the page keeps the last four pictures of the cut (30 a second),
under `NIGHT` = 22 eight, in small canvases that never leave the page; a look lays them over each other, each moved by what the phone has
turned since and by what the person in the sights has walked. What is there stays, the noise is another one each time, and the sum is as bright as an
evening (`BRIGHT` = 85). Under a street lamp a phone that turns gets one picture instead, or whoever walks would be smeared. Very dark, somebody 1.5 to 7 m away is found
in 91 looks of 100 instead of 58, at under a quarter of the false finds. A lamp that shines into the lens does not count as light (`unlamped`: the median,
when a few bright pixels make the mean), or whoever holds it stays black. Under `VOID` = 2 nothing is laid: what a lifted picture shows then are the steps
of the camera's own numbers, and they look like people (a cat and a dog scored 0.6 there, and at most 0.13 between 6 and 30).

**The body between two looks** (`K`, `keep`, `bodyNow`). One sighting of any part gives the whole standing or crouching body as directions of the world:
where the picture or the cut ends the body goes on as it was a moment ago, or as wide and tall as somebody at that distance is. It walks on between looks (at most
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
them 100 and 96 %). The price: whoever swings from the last opponent to a team-mate and goes on shooting tags that opponent, as before anything was remembered. Among friends who stand together the phones still cannot say which of the two is which, but the two get their own shots. Somebody nobody's phone puts there (`MISFIT`) is a passer-by. In a room GPS says nothing about who is where, and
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

### 11.3 The real-world view is the main view — quality bar
- Registration: drones, markers, tracers and effects stay glued to the world while the phone pans, tilts and rolls.
  The camera picture is late (roughly 50-120 ms), sensors are not: `Sensors` keeps a short pose history and publishes
  the pose **the displayed video frame was captured with** (`requestVideoFrameCallback` capture time where the
  browser gives it, else 70 ms; `G.pose.lag` seconds). Aim and overlay both use that pose.
- The virtual camera IS the phone camera. In the real world nothing moves the 3D camera except the phone: no
  recoil on yaw/pitch (`kickYaw/kickPitch` stay 0 — the aim is exactly the middle of the picture; recoil shows in
  the blaster model, the spread and the crosshair), no explosion shake on the world camera (flash, HUD jolt and
  haptics instead), no pull-back when downed (a HUD treatment instead).
- Aiming down sights in the real world is a digital zoom of both layers: `#cam` is scaled about its centre by the
  weapon zoom (eased with `G.self.ads`) and the 3D field of view narrows by the same factor, so overlays stay glued.
- Smooth and true: orientation = the smooth relative sensor (gyro + accelerometer) with its yaw slowly corrected
  toward the absolute compass (Android `deviceorientationabsolute`, iOS `webkitCompassHeading`) — never the raw
  magnetometer heading frame by frame. `G.pose.heading` is null when no absolute source exists.
- Standing still is still: GPS noise must not make the world swim. `G.pose.moving` (accelerometer step energy:
  true | false | null) tells `Client` to hold position while standing and follow the GPS smoothly while walking.
  In anchor mode (no GPS, e.g. solo practice) the player is pinned at the origin.
- Field of view: the 3D camera's horizontal fov is `cfg.arFov` corrected for how `#cam` is cropped to the screen
  (`object-fit: cover`; `G.pose.camAspect` = picture width / height as held in landscape).
- Virtual things sit in the picture: scene light follows the camera image (brightness and tint sampled about once
  a second from an 8 x 8 px canvas, 13.20 — never read pixels every frame), a soft shadow under each hovering thing on the
  assumed ground (`EYE` below the phone), a little grain over both layers. No sky, no ground, no fog.
- **Nothing virtual pretends to stand on the real floor.** The floor height is a guess, so in the real world:
  drones are hovering machines (13.21: head, hull and lift pods over a thruster column, floating and bobbing — the
  same hit volumes as on the range), turrets hover, supply drops are glowing pods that hang at chest height, the zone is
  a tall light column with a soft ring. Real people are never drawn as bodies: a friend or foe who is a real person
  is one HUD marker (name, team colour, health, metres) at their GPS position, drawn by `Hud`.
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
  - **Arrival** (`Arena.arrival(sp, people, hub, centre, rng)`, used by the host for lobby drones, respawns and
    waves): on the ring `far .. radius` around one living person, three in four inside the 200 degree arc that
    person faces, never closer than `far` to anyone, inside the play circle. Lobby drones are placed after the
    people, and again at "Go" (the host then knows which way each phone points).
  - **Fighting** (`src/host/bots.js`): a drone keeps `near` clear of every person (personal room `min(3.5, 0.75 x
    near)`), circles at a distance between `near` and `far` (its weapon's favourite band scaled by `far / 25`), makes
    one pass in four at `near`, and never flies further than `far` to shoot. Wave drones press in to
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
  **grenade** ring of 13.14 above Scope (a setting hides it). The places under the ammo read-out switch blasters (14.4). Pause is a
  small ring in the top corner. No other gear buttons, radar, compass or status chips unless something needs the
  player's attention. `'pro'` (a setting) brings swap and all the gear buttons back. Where everything stands and how
  it looks: 13.18.
- The crosshair is a white dot with a dark shadow. Nothing else is drawn at the centre (hit markers excepted).
- In the real world the scope magnifies the camera picture and the 3D view together (`R.camZoom`).
- Home: Create game · Join game · Solo practice. Every screen stays as short as that: one clear main action.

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
- Home shows the wallet (cash) beside the level, and one **Shop** button that replaces "Loadout" (a dot on it when the
  daily reward is waiting). The daily reward is claimed with one tap (a small card on the home screen or first thing in
  the shop), never a blocking pop-up.
- Shop tabs: **Blasters** (buy, upgrade, and choose the two slots: this is the old loadout) · **Finishes** · **Beams** ·
  **Boosts** · **Cash** (today's tasks and daily reward; the real-money packs when `Pay.enabled`; the code field when
  `Pay.canRedeem`). One card per item: what it is, price or "Owned"/"Equipped", one button (Buy / Equip / Upgrade).
  A locked item says exactly what is missing ("Level 4", "240 more cash"). Buying asks once ("Buy Volt for 1,200?").
- End screen: after the XP bar, a cash line with the same breakdown style (`G.result.pay.cash.parts`), level rewards,
  finished tasks and the new balance. If `Ads.ready()`, one button "Watch an ad: double the match cash" (`Ads.rewarded()`
  then `grant` the same amount once).
- Lobby: the host sees the "Fair play" switch; everyone sees whether it is on. Players' levels stay visible.
- Everything fits phone landscape from 640x360 up, with tap targets of at least 44 px, readable over the 3D backdrop,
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
  - A player who joins or rejoins a running one-life round is out until the next round (a returning player keeps the
    state their record had).
- Result: `reason` may be `'last'`; board rows gain `out` (bool) and `w` (the blaster in hand at the end; all modes).
  The result gains `secs` (whole seconds of play, 0 when it ended in the countdown; the time a second chance stood on
  offer, 13.16, is not play).
- Economy (short rounds must not be a cash farm): the `played` and `win` parts of cash and XP are multiplied by
  `min(1, secs / 90)`; a result without `secs` counts as full length (old saves, old hosts). Tags, assists and the
  other counts pay as before. The daily tasks that count matches ("Play", "Win", "with a friend") count the same
  share: a run ended the moment it began is no match played, three wins of 30 s are one win. What is left of a share
  stays on the task (`part`, between 0 and 1) for the next match of the day; the task list shows whole matches.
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
- Healing: the health bar shows it while `G.self.healing` (`.h-vitals.is-heal`: a soft green pulse and a small plus).
  While `G.noHeal`: `#hud.noheal`, and a small "NO HEALING" tag hangs under the clock (pro) or stands as a line under
  the clock and the score (simple, 13.18).
- One-life rounds: the score block shows who is still in instead of the tag target — ffa `#hudIn` ("IN" + number of
  players still in); team: each team's players still in. Tagged out: the screen reads "OUT THIS ROUND", keeps who tagged
  me and with what, and shows "n still in" where the countdown was. No "BACK IN".
- Boss: `#hudBoss` at the top centre (pro: under the score block; simple: at the very top, 13.18) — the boss's name and a health bar (`hp / hpMax`) while
  `G.ents.wave.boss` is alive; the first time in a match a hint "Aim for the head".
- Upgrades: while `G.ents.wave.pick > 0` a banner "PICK AN UPGRADE" with the seconds left and "Tag one to take it".
  When one is taken: a toast with its name and what it does. Owned upgrades sit as small chips `#hudPerks` (name and
  stack count) for the rest of the run.
- The end moment: when the result arrives (bus `end`) the HUD hides its controls and shows `#hudEnd` over the live view
  for `END_MOMENT` s: "VICTORY" / "DEFEAT" / "DRAW", Last Stand "WAVE n", with one line under it (mode and players).
- Bring `test/e2e/hud.cjs` up to date with the simple interface of 12.1 (it still expects the pro layout by default).

### 13.6 Screens and Flow (`src/ui/screens.js`, `src/style/screens.css`, `src/flow.js`)
- Lobby: the host has a "Lives" choice (`#lbLives`: Respawn | One life), shown for ffa and team only. Guests read it as a
  summary row (`#lbLivesNote`). Practice: the same choice (`#scLives`), remembered with the other practice choices and
  passed to `Flow.practice` as `lives`.
- `Flow.create()` starts the lobby with `{ lives: 1, mins: 3 }` in the real world and `{ lives: 0, mins: 5 }` on the
  range. `Flow.practice(opts)` passes `lives` on.
- Practice starts a new player (nothing saved) on Last Stand. Its note says there is a boss every fifth wave and that
  tagging an upgrade takes it.
- Results open `END_MOMENT` s after the end message. Headlines for a one-life round: the winner "LAST ONE STANDING"
  (team: "LAST TEAM STANDING"), everyone else "TAGGED OUT", or "DRAW". Last Stand adds the bosses brought down.
- Podium `#scPodium` for ffa results with two or more players: places 1, 2, 3 from the board order as blocks
  (`.sc-pod[data-place]`: name, the blaster's icon and name, tags), the winner's block the tallest and in the middle.
  It must fit 640x360 together with everything else; nothing may be pushed off screen.
- The numbers on the results screen (cash, XP) count up from zero in about 0.8 s; at once with
  `prefers-reduced-motion` or `?test=1`. While they run (13.15): a soft tick (`ui_cash`) about every 75 ms that climbs
  in pitch, the lines the totals are made of arrive one after another, and "You have" climbs from the balance before
  the match to the new one. A tap anywhere on the results lands every number at once, without a sound.
- How to play gains short lines on healing and real cover, one-life rounds, bosses and upgrades.
- Real-world lobby: each phone tells the host whether its camera is on (`cam` in the `in` message, `cam` in the lobby
  row: true / false / null = not said). A player with a location and the camera off reads "No camera" instead of
  "Ready", and the host's foot line says "<name> has no camera on. You can still start." (start is not blocked). The
  location row reads "Refused" after a refusal, never "Looking for satellites…".
- Fire rate (8): a blaster with a gap of 0.35 s or more (Scatter, Longshot) holds one shot and 0.2 s of slack in the
  host's bucket, never a second shot, so two pulls cannot land half a second apart; faster blasters keep the 0.35 s
  of bunched packets they had. The client keeps each blaster's own ready time across swaps (a swap away and back
  does not make a slow blaster ready early: ready is the later of the draw and its own gap).
- Names (originality): the rank names are Recruit, Runner, Marksman, Vanguard, Specter, Paragon, Apex. No name a
  player can read may be one of another game's names (`test/unit/names.test.mjs` holds the list and checks every
  `name` in `const.js` and `economy.js` and the phrases in `src/`).
- The tag feed gives a name 11ch (as the target plate does), so a default call sign, "Player " and four digits, is read
  whole. On a narrow stage (`#hud.slim`) it is 10ch, which still holds it, and the line gives up some air between its
  parts instead, so that two long names stay clear of the banner in the middle.
- A phone that enters a running real-world match without its lobby (joined by code, back after a reload or a lost
  connection) has camera, motion and location off: after 2.2 s the play screen offers one button, "Enable camera and
  location" (`#btnAimAsk`, the same place as "Switch on motion aim" on the range), which goes through 13.12 and then
  `Flow.prepAR()`. Not while the player is down, not in solo practice, and not again after a refusal. While a sheet is
  open over a match the HUD is hidden (stage class `sheet`), so no play button lies on top of it.
- Solo practice in the real world when the camera or the motion sensors cannot be had: the match runs on the range
  and the toast gives the sensors' own reason when there is one ("Camera access was refused. Allow the camera for
  this site, then try again. Until then this match runs on the training range."); "Open the game on your phone" is
  only said where the device has neither.
- The first real-world start (after "Got it" in 13.12): a cover "Starting…" (`#scStarting`) stays over the home screen
  until `Flow.practice` is done, so nothing under it can be tapped in the seconds the phone takes over the camera.
- Tap targets (12.5): choice buttons (`.sc-seg-b`) and the sliders' touch height are 44 px at every size; the sheets
  scroll where that needs room. Labels that carry a message are never cut short: at 667x375 the home buttons stack
  label over sub-line, and the armed "Tap again: …" button in the pause box wraps to two lines.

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
- A drone the player cannot see is the commonest reason to feel lost in the real world. `#ptr` (a sibling before
  `#hud`) shows up to three pointers on the left edge and three on the right (thin chevrons and type, no plate; on the
  simple screen between the health / ammo read-out and the Scope / Fire ring, the third under the ring, 13.18), one
  per hostile drone that is outside the picture: one chevron for "turn a little", two for "behind you", the distance in metres (a boss or an upgrade
  shows its name). Nearest first; colour = hostile red, or the boss / upgrade tint.
- Shown only in play while the player is alive, not paused, not scoped in and the scoreboard is closed. Never over a
  button, the feed, the chips or a plate. Refreshed 10 times a second; reduced motion stops the nudge.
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
- The lock hangs on `box.body`, the whole body, which the finder moves every frame: a point 5 % of its height above it, in the middle,
  clamped to 27–80 % of the screen height and 10–90 % of its width, becomes a direction in the world with the camera as it is in that frame, and the plate, the OUT
  sign and the light on the person follow it at 45/s, by day and in the dark. The distance is `box.away`, kept within the GPS distance ± both phones' error when there is a
  live fix. When nobody is seen for a moment it stays put in the world (it does not swim with the phone).
- A sighting without a body (a test, an older finder) does as before: one a pass, a box on the edge of the cut (`box.cut`) counts only when there was none of the whole
  person in the last 1.5 s.
- `Lock.anchor(id, x, y, z, known, out)` blends from the GPS spot to the lock by `Lock.k` (or jumps to the lock when
  the GPS spot is unknown). Actors draw the plate with its bars there and fade the ground ring and the glow out;
  Fx anchors hit numbers there. A friend with no usable position gets a plate only while locked.
- For whoever draws on the person: `box.body` {x, y, w, h} is the whole body on the stage at this moment, hair to shoes, also where the picture cuts it off (then it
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
  2. it has shown somebody who is in: "Keep the dot on them";
  3. the picture is black (`pose.blind`), or it is dark (`pose.dark`) and the camera has found nobody for 20 s of play: "Too dark to see players. Play near a lamp.";
  4. else "No player in your sights". Friends found and tagged in the dark never make it say that it is too dark.
  A hit confirmed in the meantime (11.2.1) takes the words back, all four. The ground line of 13.13 goes first: for 4 s no hint comes beside it. Never in GPS-only matches or
  while the camera check is off.

### 13.11 Ending early keeps what you earned (`Host.endNow`, `Flow.endMatch`) — orchestrator
Leaving a run must never throw away what the player did in it.
- The pause menu of whoever runs the match (solo, or the host online) says "End run" / "End match" instead of "Leave
  match" while the match is in play. Two taps (the second within 3.2 s; solo: "Tap again: you keep your Cash", host:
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
- Once per phone (`cfg.arSafety`), before the camera is first asked for in the real world (the practice sheet's start
  with a real place picked, the lobby's "Enable camera and location" in a real-world match, and the phone check in
  Settings): a sheet "Before you
  play" with three safety lines (look around, clear the floor, keep away from stairs, roads, water and roofs; stop
  walking before looking at the screen; mind people who are not playing) and what the camera and the position are
  used for: the camera picture stays on the phone and is never sent or saved; with friends, the position goes only to
  the phones in the match, while it runs. "Got it" remembers it and carries straight on (the tap is the gesture the
  permissions need). Closing the sheet any other way starts nothing.
- This is true and must stay true: no camera frame leaves the page (the person detector runs in the page), and nothing
  about a match is stored anywhere but the player's own profile on the phone.

**Phone check** (`src/client/check.js`, `src/ui/check.js`; Settings, only from the home screen): 20 seconds of looking with the
game's own parts, then twelve rows in plain words and a code of 24 letters with the numbers (`node tools/phone-code.mjs CODE`).
Nothing is sent. The button says that the camera is used and that about 9 MB (the finder of people) load the first time.
"Not allowed" and "No sensor" are never mixed up. Closing it lets the camera go at that moment, not later. It does not say how
a match runs (the home screen draws no 3D) nor whether the network lets friends through (both ends are on this phone).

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

**The picture at night (`src/render/night.js`, called from `Engine.render`).** Under a mean of 78 the camera picture is lifted the
way a phone's night mode does it, the more the darker (a mean of 30 is shown as about 67, one of 14 as about 46), easing in and
out over a second or two. By day and on the range nothing of it exists: no canvas, no context, no filter. At dusk it must not come and
go at every turn: the canvas and its textures stay for 10 s after the last look that needed them. Out of the match, also from its
middle, everything is off at once (`nightOff` in the Engine).
- `#night` is a canvas exactly over `#cam` (same `object-fit`, same scope scale) and under everything drawn. It is redrawn once a
  camera picture, not once a frame. (1) The new picture goes to the chip, always with `texImage2D`, the whole of it: Safari copies a
  video on the chip only for that call (read in WebKit's `WebGLRenderingContextBase.cpp`; `texSubImage2D` paints it into memory first), and
  Chrome's shortest way hangs on it too. The last ones, kept as one, are turned to where the phone
  looks now (`Sensors.poseAt`, `turnMat`) and stay for 86 % where nothing moved. What moved is told from copies eight pixels coarser,
  in which noise is averaged out; there only the new picture counts, so a running friend has no ghost;
  and the old one may show nothing that the new one does not have within two pixels, so walking past things leaves no double edges. (2) The curve
  `y = t (1 + g) / (1 + g t)` after a toe that keeps a camera's noise floor black; gentler round lamps; colour a little paler and
  taken from a coarser copy in the shadows, where it is noise.
- Steps: `full` (1280 px), `half` (800 px, simpler; weak chips start here), `filter` (CSS `brightness` on the video: no WebGL 2, a
  lost context, black pictures, frames lost in the first 12 s after it came on, or a phone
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
  stays glued. `Engine.camLight` (13.20) is taken from the lifted picture: weapon, hands and bots stand in the light the player sees.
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
- **Both at once.** The person finder (11.2.1) and this picture read the same video, each its own way: the chip gets it whole with one `texImage2D` a camera picture; in the
  dark the finder draws its cut of each new picture once into 320 x 320 (by day once a look), and the 8 x 8 px sample stays one a second. Neither can use the other's copy:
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
  game: chip lost and given back, tagged out, leaving, joining late); pictures: `tools/nightlook.cjs`.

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
  it lands at their feet, up to the gadget's own range.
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
  "XP earned" and "Cash earned" (`.sc-xp-parts > span`, index in `--k`) rise in 80 ms apart; `stepEnd` plays `ui_cash`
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
- Last Stand: the host's `boss` is said as `boss_<id>` when the `wave` event that named the boss came in the second
  before it; the host's `wave_clear` is followed by `boss_next` when the wave after it is a boss wave
  (`(n + 1) % BOSS_EVERY === 0`); `boss_half`, once for each boss, when a hit leaves it at half its health or less;
  `perk_<id>` for the upgrade I take; `overcharge` when I pick one up.
- Menus: `level_up` with the level-up sound on the results screen (`Sound.say`, no caption there).
- Captions (`#hudSay`): what the screen already shows is only heard: the count, streak lines, `perk`, `nade_near`,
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
- **The look** (`src/style/hud.css`): tokens on `#hud` — `--ln` the thin white stroke, `--pill` the see-through shade
  of a short capsule ("pill"), `--sh` the shadow under all type, `--bsh` the soft dark edge of a thin bar. A control is
  an outlined ring (`box-shadow` with `--ln`, no filled disc): transparent at rest, a soft fill (white at about a
  quarter) while pressed. No read-out and no control has a background of its own.
- **Places** (shares of the stage, so the rotated stage and every size agree; `--vw` / `--vh`):
  - **Scope** lower left, **Fire** lower right: rings of `--rd = max(56px, 17% of the height)` with the word inside
    (`.h-wd`). Centres `max(15% of the width, safe area + 46f + rd/2)` in from their side edge (`--cl`, `--cr`) and 72%
    of the height down (`--cy`).
  - **Reload**: a ring of `--dr = max(44px, 70% of rd)` with the reload glyph, beside Fire on its inner side, same
    height. **Grenade** (`cfg.nade`): a ring of `--dr` directly above Scope, with the count badge; grey at 0.
  - **Pause**: a 44 px ring in the top corner on the scope side; the match clock (m:ss, thin) right beside it and the
    mode's score under the clock as plain thin text (you and the runner-up; team names over thin bars; zone owner and
    pips beside the clock; Last Stand lives, wave and drones; one-life rounds who is still in). "NO HEALING" is a line
    under that.
  - **Health**: `#hudHp` above a slim standing bar on the scope-side edge, from under the pause corner to just above
    the middle of the height. `data-lv` on `#hudVitals` colours number and bar by the share of full health: white from
    60%, amber from 35%, orange from 18%, red under it. Armor is a thinner second bar beside it with "+n". The bars
    are driven by `--k` (0..1): `scaleY` on the simple screen, `scaleX` on pro. Healing: the bar breathes green and a
    small plus stands at its foot.
  - **Ammo**: `#hudAmmo` on the fire-side edge, same band as health: "current/magazine" above `#hudTicks`, a slim
    gauge of ticks (one per round up to 30; a bigger magazine shares the 30, the last round still shows one), the
    other slot small beneath. Ticks turn amber when low (a quarter of the magazine or less), the number red at 0. The
    whole read-out was the swap control; since chapter 14 the places under it are (14.4). There is no reserve in the rules, so none is shown.
  - **Notes** (far top corner on the fire side): status notes (lost link, camera off, no GPS ...), owned upgrades and
    the newest tags, three lines in all (`NOTE_ROWS`), as plain text. With the radar switched on (`cfg.radar`) it sits
    small in that corner and the notes and the ammo read-out make room.
  - **Top centre**, one under the other: a boss's bar (name over a thin bar), the announcer's line (a pill), then a
    banner (streak, wave, boss wave, upgrade pick, "out this round" dock) as a short pill. `--drop` moves the lower
    ones down while a boss's bar is up.
  - **Under the centre dot**: the lock plate, who I tagged (13.20), then one word — RELOAD in red (empty magazine, no reload
    running; the Reload ring turns red too), else why a pull did nothing, else LOW AMMO in white — or the amber
    grenade / airstrike warning; under that the pill for what was picked up or earned. The blaster's name is not on
    screen all the time: it shows as such a pill when the blaster in hand changes. The lock plate (name, thin health
    line, distance) is the one block here that is not centred: it hangs from the dot towards the scope side and ends
    22 px past the dot's centre line, because the blaster's muzzle points at the dot from the fire side (13.19);
    left-handed mirrors it. On both layouts. It is no wider than 112 f + 18 px (a long name is cut short), so it stays
    out of the thumb's side. An upgrade's plate (its name and what it does, no health line) stays centred.
  - **Edge pointers** (13.9): thin chevrons and type at the two edges at 53% and 59% of the height, the third at 86%.
  - **The training range** has the very same screen as the real world: no joystick, the same rings in the same places.
  - **Left-handed** (`cfg.lefty`) mirrors all of it. Safe-area insets move the rings and the edge read-outs inwards.
  - The centre dot is unchanged: white, with a blackish shadow.
- **Scope is held**: a thumb on Scope raises it, lifting the thumb lowers it. `cfg.scopeTap` ("Tap to scope", Settings,
  Controls, off by default) brings the switch back: a quick tap (under `ADS_TAP`) puts it up or takes it down; a hold
  still ends with the thumb. Switching the setting off lowers a scope a tap had left up. Mouse (right button), keys
  and gamepad are unchanged. While the scope is held the ring takes the accent colour and its word hides; while it is
  up (`#hud.aiming`) the rest of the screen fades to 30% — except the ammo read-out, the sights, a boss's bar and the
  Scope ring itself.
- **Fire**: held, an automatic blaster keeps firing at its own rate (Pulse 0.15 s, Volt 0.08 s between shots); a tap is
  one shot. The semi-automatic ones (Scatter, Longshot) fire once per press by rule (8). Under the thumb a small disc
  (`.h-tp`) follows the touch inside the ring: one `transform` write when the thumb moves a pixel, nothing per frame.
- **Auto reload** was already a rule of the client (`src/client/client.js`, tested in `test/unit/client.test.mjs`):
  an empty magazine reloads by itself a quarter of a second after the last shot. Unchanged; the host stays the judge.
- **A phone that cannot sense its own motion** (`Sensors.support().motion` is false after the sensors were asked and
  stayed silent) has no aim. The play screen says so in one standing line (`.sc-noaim`, `role="status"`, where the
  offer of 13.6 would stand): "This device cannot sense its own motion, so it cannot aim. Prism Tag is aimed by moving
  the phone." Only while the device in use is touch (`G.input.touch`, no pointer lock): never for a mouse or a
  gamepad. Not while down, paused or behind a sheet. The "Switch on motion aim" plate stays for phones whose sensors
  can still be switched on.
- **Notices of the menus during a match** (`#toasts .sc-toasts`, simple screen): thin pills beside the health bar,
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
  `test/e2e/hud.cjs` (places, colours, the gauge, the fade, the disc, reduced motion), `test/e2e/screens.cjs` (the
  setting, the standing line, "How to play"), `tools/playtest.cjs` `touch` `aim` `sizes` `heal` `boss`,
  `tools/artest.cjs` `solo`.

### 13.19 The blaster in two gloved hands (`src/render/viewmodel.js`) — builder B

Overrides 6.9 and the viewmodel lines of 11 where they differ. Rules decided by the host (damage, health, ammo,
reload and fire times, scoring) are untouched: everything here is how the blaster is drawn.

**Staging at the hip.** One pose per blaster, the same on the range and in the real world (there is no real-world
offset any more; `Viewmodel._dbg.arHip` stays `[0, 0, 0]` and exists only for tools). `HIP[w] = { p, r }` is the rig's
place in metres and its pitch, yaw, roll in degrees for a 844x390 picture; narrower pictures pull it in (`edgeFor`).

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

**Held feel.** `HELD = { gain: 0.011, maxYaw: 3.2, maxPitch: 2.4, w: 13, calm: 0.3 }`.
- The blaster trails a quick turn by `gain` degrees per degree-a-second of turn, capped at `maxYaw` / `maxPitch`,
  and settles through a critically damped follower (`critStep`, exact for any frame time): no overshoot, at rest
  within half a second.
- A slow breath (about 4 s) moves it by a millimetre or two. Reduced motion (the system setting) cuts the lag to
  `calm` of itself, and the breath and the walk bob to 0.4 of themselves.
- Identical in both worlds. It never moves the aim: shots go to the centre dot, and every one of these motions is
  multiplied by `1 - ads`, so at full aim the sight does not move at all.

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

- The kick is an exact underdamped spring step (the same at 20 and 240 frames a second). `climb` is what each shot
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
hand are in the picture and the centre dot stays clear. It plays the same however the reload began (button, flick,
empty magazine): it follows the bus event `reload` and `self.reloadUntil / reloadDur`. Swapping blasters ends it.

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
- `level`: 1 = neutral (a picture that averages mid-grey), 0.35 in a dark room, 1.6 in sunlight. `r, g, b`: a gentle tint
  around 1 (each within 0.8..1.2, together of unit brightness). On the range it is always `{1, 1, 1, 1}`.
- Where it comes from: the 8 x 8 px sample of 13.13, which now also gives the picture's mean colour. `Vision.tone(video)`
  returns `{ luma, r, g, b, n }` (means 0..255, `n` counts samples) or null. While the person detector is looking, its own
  once-a-second sample is the answer; when it is not (practice against drones never loads it) the camera picture itself
  is drawn into the same 8 x 8 px canvas, at most once a second. Four numbers are kept; the 64 pixels are overwritten by
  the next sample. Nothing is stored and nothing leaves the phone. `Vision.luma` and `Vision.dark` are unchanged.
- Mapping (`Engine.lightFor(luma, r, g, b, out)`, pure): `level = clamp(cbrt((luma / 255)^2.2 / 0.18), 0.35, 1.6)`; the
  tint takes half of the picture's colour cast, clamped, renormalised to unit brightness, and fades out below a mean
  brightness of 45 (a black picture has only colour noise). A sample that is not a number is neutral light. At night `luma`
  is that of the lifted picture (13.13), so a dark street comes out at about 0.65 and not at 0.36.
- Smoothing (`Engine.lightStep(cur, target, dt)`, pure): exponential with a time constant of 0.6 s of real time, so a new
  sample is four fifths reached after one second and never overshot. The first sample after entering the real world,
  and the return to the range, are not faded.
- What the Engine applies, every frame, in the real world: with `e = level^0.4`, the exposure is `1.05 * e` and the
  four lamps it owns (hemisphere and key lamp of the world, hemisphere and key lamp of the weapon layer) are
  `base * level / e`, their colours multiplied by the tint. So everything lit by those lamps (rigs, bosses, upgrade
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
  no arguments: follow the camera again.

**Shots**
- Every bolt (Pulse, Scatter, Volt) leaves a line from the muzzle to where it has got to: a thin thread in the shot's
  colour, white-hot in the middle, that fades in 0.15 / 0.12 / 0.13 s (`TRACER[w].after`); Volt's is overlaid with jagged
  arcs that jump every frame. At a few metres the bolt itself is on screen for one frame; the line is what is seen.
  Longshot's beam was already a line; it starts at the muzzle now and hangs 0.6 s.
- A hit on a rig, a boss, or a body drawn on the range: the energy splash as before, plus one ring that opens where
  the shot lands (the pellets of one blast share a ring).
- **A real person in the real world: nothing is drawn where the shot lands: no spark, no hole, nothing like a wound.** The
  line from the muzzle is drawn, the Hud's marks at the dot, the number that counts up (13.10), and light in the shape of the
  whole person ("Who is hit, who is out" below). This holds for my shots, other players' shots and turrets (a turret's event
  names a place: a real person within 1.5 m of it counts).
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
a drone mirrors come out at the room's level once, the shot flash keeps its strength; 8 x 8 px once a second and
nothing else; a room going dark), `test/e2e/fx.e2e.cjs` (the line, the ring, no mark on a real person, the puff, debris and smoke, boss
arrival, budgets). Pictures: `tools/fxlook.cjs` writes `shots/look/<label>-<scene>-<step>.png`.

#### Who is hit, who is out (`src/client/stands.js`, `src/render/bodylight.js`, `lock.js`, `actors.js`, `src/hud/hud.js`, `src/audio/audio.js`)
Said to everybody, in the noise of a real game, at arm's length: by shape and word, never by colour alone.
- **I hit them**: the person themselves lights up: white light in the shape of somebody standing, where the camera has them
  (`Lock.body`, from the whole `G.pose.box.body`, every frame). In a burst it is one
  light that stays, never more than three pulses a second. The health bar on their plate is 7 px high; what the hit took
  stays white for 0.35 s, then runs out. Other players' hits show the same, weaker.
- **I got them**: a second shape at the dot (long white ticks with a black edge and a ring), "NAME [OUT]" right under the dot for
  1.5 s (two in one breath share the line and it says what both paid; a grenade alert goes first), the sound `tagged` (three notes that
  climb), a buzz of two knocks and a long one, and my count jumps in the same frame. While a pattern of the buzz plays, short knocks
  (under 100 ms: shots, hits, buttons) are left out: a new one would end it (`Input.rumble`).
- **They are out, for everybody whose phone can tell that it is them**: one light runs down them from head to foot, then a dark cover with light
  stripes from the shoulders down for as long as they are out, and over the head their name, OUT and the seconds until they are
  back (one life: no seconds). Then BACK IN for 1.2 s. The mark never covers the dot. Two marks that would lie on each other:
  the further one goes above the nearer one. The lock stays on a person who is out while the camera has them (`Lock.out` = their id), in the sights or beside them (13.10).
  When a look says that nobody stands there any more the cover goes at once (`Lock.body.k`, 24/s: no stripes on an empty path) and the mark fades where it is
  (`Lock.going`); it does not slide to where GPS puts them. At the edge of the picture the mark is held in and its arrow points out to them (`is-l`, `is-r`).
  Somebody the camera does not have gets a mark by GPS only where it points better than 20 degrees and at nobody who is still in. A bot that is hit lights up itself (the same light, `uFx.x`) and falls as
  before; the line under the dot, the mark at the dot and the sound are the same for bots.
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
    nobody gets a name or a mark, and the news line, away from them, says "NAME is out", at most every 5 s and every 30 s in a one-life round.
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
- **I am hit**: the edge on the side it came from turns dark red, in three strengths, at most every 0.5 s; the arc is thicker
  for a harder hit; the number of my health jumps.
- **I am out**: one white light (not with "reduce motion"), then until I am back: the picture without colour and dark to its
  edges, black and white tape round the screen, the weapon down, YOU ARE OUT, "Caught by NAME", with what, and the seconds as
  large as they fit, clear of the buttons ("Out this round" and who is still in, in a one-life round). The sound `out` is made for the garden, not for my ears:
  1 to 4 kHz, where a phone's speaker is strongest, over a second long. The buzz is three long ones. If we tagged each
  other the last line says "You also got NAME". **Back in**: the words under the dot, light at the edges, a sound that climbs,
  a buzz; not at the start of a match and not over "Second chance".
- Everything comes from the host's word (`kill`, `spawn`; the players' list when an event is lost), once. One place, one message:
  the line under the dot is as wide as the buttons leave it (`sayRoom`), and while it stands (`#hud.said`) small notes, the
  name plate and the key hints wait. A plate makes way for the mark over its person (`Hud.marked(id)`).
- Tests: `test/unit/who.test.mjs` (who the shot, the name and the sign mean), `stands.test.mjs`, `lock.test.mjs`, `bodylight.test.mjs`; `test/e2e/hud.cjs --only tagged`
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
  health line under it, a finer marker chevron, and nothing behind them but a soft shade that is never a solid panel
  (`drawThinPlate`; `iExt.y` = 1 tells the shader). When a foe's plate shows is unchanged (aimed at, or hurt by me in
  the last 2 s). People's plates, the AR markers, the boss card and the upgrade card are unchanged.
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
  `--only table|down|wave|arms`). Run it after touching a number; it exits 1 when something leaves the 15 %.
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
Phone: the slot icons under the ammo read-out are tapped to switch; holding the one in hand for 0.45 s inspects it. The
two main buttons stay Scope (left) and Fire (right) with Reload beside Fire; nothing else big is added. Hold to scope as
before; while holding Scope with a blaster that has `zooms`, sliding the thumb up past 28 px picks step 2 and back down
step 1. With "Tap to scope": tap = step 1, tap = step 2 (only with `zooms`), tap = off. Desktop: 1 2 3 = places, Q = last
used, wheel = next place at the hip and next scope step while aiming, F = inspect, the gear is on 4 to 9. Pad: Y = swap.
With the blade in hand Fire = quick swing and Scope = heavy swing (there is no aiming).
Controls are `[data-act="slot:0|1|2"]` on both layouts (the old `swap` control is gone from the HUD; Q, the wheel and the pad
still give `swap`). Pad on the simple controls: d-pad up, right, down = the places, left = inspect, right stick press = `zoom`.
The trigger reads false for one frame between two taps that fall into the same frame gap, so no tap is lost; a palm (a
contact over 110 px, or a second one over 60 px) is not a thumb. Scope with the blade is one frame of `ads` a press.
The switcher sits right under the ammo read-out, at least 24 px in from the side edge; the pro layout has it as a column over
Fire. The name and family of the blaster taken in hand show beside it for about a second. The ammo read-out: shots big,
magazine small, amber from a quarter down, three bars = burst, bars that run on = automatic.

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
marks: body white, head amber with a bar across each tick, a tag white in black, twice as long and heavy, with a ring.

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
styles (snap, lift, rack, heave, flick), three inspects, the swings. A move cut short hands its place and speed to the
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
All synthesised in `audio/audio.js`. One report per blaster, `shot_<id>`; Wasp and Hush are soft and carry half as far. Around
them: `blade_quick | blade_heavy | blade_hit | blade_miss`, `bolt`, `scope_in | scope_step | scope_out`, `inspect`,
`hit_shield` (it held), `hit_break` (I broke it), and a draw per family (`HANDS`): `swap` (rifles, SMGs), `draw_side`,
`draw_sniper`, `draw_shotgun`, `draw_heavy`, `draw_blade`. `reload` and the draws are built to the length of the action
(`dur`), with their clicks at the moments of `RL` and `RL_COVER` (viewmodel.js) and `DRAW` (gunmotion.js): change those and change them here.
Driven by `shot {w}`, `swap {w, draw}`, `swing {heavy, hit, wind}` (mine is told at the press, the hit is heard `wind` later),
`reload {w, dur}`, `damage {mine, absorbed}` followed by `hitconfirm`, `G.self.zoomLv`, and `inspect {by, w, mine}`, which
the client tells when I ask for it with both hands free and the weapon up: the model and the sound both follow that one event. My hands have one voice: a swap, a reload or a shot silences what they were doing.
Loudness: at most 20 voices; the more is sounding, the lower the next sound of the world comes in. The tail follows
`set.space` (room, yard, field). A new sound is calibrated so that its peak meets its design level (the lab's `suggest`).
Phones: `navigator.audioSession.type = 'playback'` (the ringer switch); a context stopped by a call is resumed once a second
and on the page's return; if it stays stuck, the third tap builds a new one and keeps the rendered sounds.

### 14.12 The shop and Settings
Armoury (`ui/shop.js`): the loadout on top (`#shopLo1..3`), a bar of kinds (`FAMS`, `#shopFams`), at most four cards. A card
is one button and opens the blaster's page; with a place waiting (`#shopLo1` or `2` tapped) an owned card goes there instead.
`Shop.open(tab, opener, gun)` opens the page of `gun`. "Try it" shows only on `home`;
back on `home` after a try-out screens.js opens that page again. The numbers come from `ui/gunfacts.js` (pure: `facts`,
`compare`, `downsTable`, `traits`), never from text. The note goes to the top when it would lie on the control just used.
A boost bought with none in stock is switched on at once, and the results have a Shop button (`#btnEndShop`): so one bought
between two matches counts in the rematch. One switched off while in stock stays off.
Pictures (`ui/gunpic.js`): a place asks `Viewmodel.picture` only when it is on screen, at the size it is shown (at most
2 px a point), 40 are kept while the shop is open, all are freed when it closes (with `Viewmodel.dropPictures()`). A null picture leaves the flat drawing: `GUN_ICON`.
Crosshair page (`ui/cross.js`, `#btnCross` in Settings): the preview and the play screen are painted by the same
`paintCross` (hud/cross.js), at `View.h / 390`. `PRESETS` (the default first), `readCode(text)` finds a code inside a message.
`cfg.cross` is an object: always set a new one, never change the one in use.

### 14.13 The phone: start-up, frame rate, camera, interruptions, home screen
**Start-up.** The first page is up before the 3D is: `main.js` starts Arena3D, Actors, Viewmodel, Fx, Props and Lock one a
frame behind it (all at once under `?test=1`, or as soon as a match starts). `render/warm.js` then hands every material to the
driver a few at a time and draws each thing once into one pixel, about 6 ms a frame: a module only has to put its meshes in
`R.scene` or `R.viewScene` (hidden is fine) before the match to be made ready. A new material, a changed `needsUpdate` or a
lamp more or less in the scene during play is a shader built in the middle of a fight.
**Frame rate.** `render/governor.js` (pure): the screen's own rate, else 60, else a steady 30; sharpness goes first, then
effects; quick down, slow up, and a step that failed is not tried again for a while. Frame work that creeps up over a minute is
heat: `Engine.stats().heat` 1 or 2 also slows the detector (`Vision.calm`) and the camera. `?q=high|mid|low` pins it.
**Camera.** `client/camera.js` (pure): the main lens on the back, 1920x1080 or 1280x720, 60 pictures a second only on a strong, cool
phone in good light. `lightLevel` (bright, dim, dark, with room between them) decides from the picture's brightness: in the dark an
iPhone, which holds exactly the rate it is given, is asked for 24 a second, so each may take a quarter longer; an Android phone
stretches its exposure by itself and gets one step of `exposureCompensation` more where it offers that. `client/zoom.js`: from 1.5x the lens itself does as much of `G.self.zoom` as it can. `G.pose.lens` is what it has
done in the picture on the glass; `R.camZoom` stays the whole zoom, `#cam` is scaled by `camZoom / lens` and the 3D view by
`camZoom`, so drones stay glued. The stream is not reopened for a scope (that shows a black picture).
**Detector.** In a worker, made from text in the page; the picture stays on the phone. On the page where that is impossible.
**Coming back.** Camera ended, frozen or muted: opened again. Sensors silent: listened to again; `pose.turn` goes on without a
jump. A match alone pauses while the page is hidden. 3D context lost: everything is made ready again. Reflection maps are only made through `reflect` (reflect.js): two in one frame made with three.js alone leave the second one blank. Weapon pictures for the menus wait until the packs are unpacked again.
**Home screen.** `build.cjs` writes `manifest.webmanifest`, the icons (`app/icons.cjs`) and `sw.js` (`app/sw.js`) next to
`index.html`; all of `dist/` is uploaded together. The worker asks the network first and falls back to its copy after 3 s;
it is off with `?test`, in a frame and on `file://`. `client/app.js` shows its one hint once, on the first page after a match.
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
forearm (0..255, the weight of bone 16) and `part.w` the row of its arm; the shader (`HAND_MOVE` in realgun.js, program key `real3`) mixes the two.
`poseArms` turns each forearm towards an elbow that stays with the body (0.42 m behind the wrist of the hip pose, going along by a third), at most 62 degrees.
At the hip the turn is nought, so rest pictures are as before. No draw call, triangle or attribute more. The hands of nadehand.js have no elbow and stay stiff.
The left sleeve is drawn out 1.4 times behind the cuff (`SUPPORT`) so that its end is never in the picture.

**Nothing in hand yet** (match start, respawn, after a throw): `playDraw(..., skip = true)` starts below the picture. Before, the weapon was seen at rest for
some frames, sank, and came up.

**Held fire.** `PRESS`, `pressRun`, `pressWant` and `A.press`: from the second shot without a pause (weapons with a `gap` under 0.25 s) the weapon is pressed back
and leaned over, full after five; let go it swings past rest once and is still in 0.75 s. Nothing of it in the scope. Aim and spread know nothing of it.

**Other.** Modelled pistols and small guns are turned over in the hand (`roll`) instead of
spinning through it; `spin` is left to the blade and coded shapes. The heavy swing's trail is half as strong on modelled blades.
`_dbg.probe().handL.end` and `.arm` follow the wrist now; `.shown` says whether that hand is there.

**Trying it out**: `tools/vm-try.cjs <name> --film-at 0.05,0.1,0.2 <step>` films any step at given times, and waits for the modelled weapons first. Steps with
seconds: `single-`, `burst-`, `last-`, `first-`, `scope-`, `walk-<w>`, `swingt-<quick|back|heavy>`. Checks: `test/e2e/viewmodel.cjs --only reload,arms`.

### 14.16 The yard Salt Quay, its light, and the effects of shots and blasts — overrides 13.20 where they disagree

#### The yard is open: src/core/arena.js
- No solids in the yard, by the owner's rule: `YARD = []` must stay empty. Only the four outer walls (4 m) stop feet, shots and grenades. In the real world ('ar') there are not even those.
- `makeArena(boxes)` returns {ARENA, blocked, collide, ray, los, canSee, clearWalk, findPath, randomOpen, pickSpawn, arrival, findCover}. The module exports those of the empty yard; tests that need something in the way make their own.
- test/unit/arena.test.mjs holds the rule for the numbers, test/unit/yard.test.mjs for the picture: it reads assets/range-pack.js and fails when a triangle stands between 3 cm and 2.1 m high further than 0.39 m from an outer wall (players keep 0.38 m). New scenery goes flat on the floor, flat on a wall, overhead or behind the walls.

#### Loading
- assets/range-pack.js (2.56 MB, 1.45 MB gzip) is asked for by Arena3D.update when !R.isAR and G.phase is not 'home'. The menus never load it.
  A screen that knows a yard match is coming may call `Arena3D.load()` early (it only asks once). Until it is there buildPlain() stands in: floor and walls.
- Service worker: names in build.cjs LATER are not fetched ahead; the first use stores them in cache 'prism-packs-1' under their content hash.

#### Rebuilding the yard (tools/range)
- PT_WORK=<work folder with dl/ and build/>. sheet_b.py (atlas) -> light.py 64 -> sky.py -> pack.py (writes assets/range-pack.js, PT_OUT overrides).
- light.py + light.c trace the light on one core without Blender (needs cc). `bake.sh bake.py 2048 32 both` (Cycles) writes the same files and stays the reference: light.py is 0.3 % darker in the sun and 3 % brighter in the soft light.
- Tints are data of the faces: changing one needs pack.py only. Changing geometry or the order of random numbers in place.py needs the light again.

#### Effects: src/render/fx.js, worldcases.js, physics.js
- Every gun fires bullets. TRACER[w]: speed, length and trail of the streak (never more than 4.5 m), `every` = one shot in so many shows it (a bought colour one in two; the colour tints the streak only), `wake` = seconds of torn air behind a bolt rifle (0.15 at most). There is no beam style; test/unit/rounds.test.mjs keeps it so.
- FLASH[class]: the flash at SOMEBODY ELSE'S muzzle (star, tongue, side jets, grains, smoke, heat for the wisp after a burst), 33 ms, nothing for quiet weapons. My own is the next chapter.
- worldcases.js: spent cases of other shooters' weapons, thrown by Fx itself (12 at most on middle, 20 on high quality, none on low, within 12 / 16 m, never from a real person). The weapon in my hands throws its own; there is no Fx.casing, so nothing can throw two.
- Whatever is shorter than a frame is drawn for one frame at least (particles, muzzle light, tracers), however slow the phone.
- Particle layout: height is size * ASPECT. STRETCH does nothing to a billboard but above 0.5 marks it as glare (iAxis.z), which walls and floor do not cut off.
- `Fx.wisp(x,y,z,k)`: one piece of the thread of smoke off my muzzle, from middle quality up, nothing while a solo match is paused. When and how thick: `threadOf` (muzzle.js): under half a second after one shot, about one second off a hot barrel, none with the sight up, where it would stand before the target. Muzzle light: one PointLight; shots pulse it by themselves, and the yard's stones take it too.
- Hits: bots = cloth puff and lint, metal = sparks, ground = dust and chips. Arrivals, pickups, upgrades: dust only. No rings, beams, columns, blood. Real people: only the number.
- BOOM[kind]: 60 ms of white, a small dark fire that is out in a fifth of a second, dust running out along the ground, stones, smoke that is gone after about three seconds, scorch (3.4 m for a grenade in the yard; 1.6 m at most in the real world, where only the spot under the blast is surely floor).
- physics.js: makePhysics(boxes, yard) -> {step, run+io (no boxing), touch}; planThrow/sampleThrow plan a grenade's whole way from hand to the spot the host chose, with bounces off the floor and, in the yard, the outer walls. Pictures only, the host decides.

#### Shadows and light
- floor.js: top tier contact shadow without grain; `makeSoftShadows` (mesh 'soft-shadows', one draw call, quality < 2) = figure shaped shadow under players, bots only in 'ar'.
- Real world light side: Vision.sides() gives 8 column means of the same 8 x 8 px read as before; roomLook/roomSide in engine.js gather them by yaw; when sure >= .5 KEYS.ar is turned in place, 0.35 rad/s. Read directions from KEYS, never copy them.
- actors.js no longer draws rings on the ground for boss, last stand or guard, nor glows at the muzzles.

#### The flash at my own weapon: src/render/muzzle.js (sums, painting, shader text), gunkit/gunskin/viewmodel (few lines)
- The atlas cells hold density, not colour. The shader joins two of six clouds, tears them with grain and turns density into white, yellow, orange. Six shapes, turned and scaled by chance, never the same twice running. A bought tracer colour tints the rim only.
- Two frames: under a third of the area is left on the second. Size at the hip is HIP / HIP_BIG, with the sight up SIGHT.
- `fitGas` (first frame of every shot, from where the muzzle really is): gas leaves in front of the muzzle and is never moved back; where the dot or the middle of somebody at 9 m is closer than CLEAR it gets smaller. A new weapon needs no numbers for this, but one held with its muzzle close to the dot gets a small cloud: give it room in the `hip` of its pack (muzzle.test.mjs asks for it; the numbers in guns/*.js are the stand-in's). The recoil has lifted the muzzle to the height of the dot when the flash is drawn, so the room beside the dot counts. The hole round the dot (AIM_GAP) is there with the sight up only.
- A.calm = the phone's "reduce motion": a core half as large (CALM) and a weak light, no cloud, no jets.
- Calm light (src/core/calm.js): `calmer()` = the phone asks for less motion; there is no switch in the settings. `CALM` = { size .5, light .25, count .4 }. Fx, Props, Viewmodel, Actors and the HUD ask it. A blast does not shake the picture either. `Calm.force = true|false|null` is for tests and tools only.
- A new bright, brief moment must follow it: add it to MOMENTS in test/unit/lightmeter.mjs; calm.test.mjs then demands a third of the light at most, and that dust, smoke and numbers stay.
- The flash grenade's white-out is grey for calm players and takes 0.25 s to come up (`whiteOut`), then hides as much as for anybody: a second one while still blind starts from what is covered, and a pause makes the cover wait (`coverMore`, `coverStep`).
- `takeUp` (gunmotion.js): where the rules let it fire at once (respawn, joining a running match) the weapon is held from the first frame and settles; otherwise it is drawn. A shot that breaks into a draw or a turret put down calls the support hand back at HAND_SHOT (handmove.js) and ends the gesture.
- My own tracer is drawn in terms of the glass (`ownStreak`, 67 ms), because seen from behind it would hide under the dot. Through a scope the heavy rounds show their wake only.
- `Viewmodel._dbg.probe().gas` = {gap, width, ahead, muzzle, size}: gap below 0 = touches dot or target, ahead below 0 = behind the muzzle. `probe().away` = metres between the support hand and its hold, `late` = the way left to where it should be (bolt rifles). `probe().real` = the real model is in the hands, not the stand-in.
- Pictures: tools/flashlook.cjs holds the game at 0, 16, 33 ms after a shot (options in its head; --calm 1, --respawn 1).

#### Props: src/render/props.js
- 11 solid batches (leg body gun barrel crate med chute post nade flash rocket) and 2 quad batches (decals, sprites). Health drops are 'med', the others 'crate'.
- Zone = worn painted ring, inner lane = progress, 8 pennants in the holder's colour (16 while it moves). Drops and strikes are marked with coloured smoke.
- A live grenade that can hurt you gets a small sign over it; nothing glows.
- Grenades: `makeGrenade('nade'|'flash')` (export of props.js) gives a THREE.Group for the hands with the meshes 'body', 'lever', 'pin': life size (6 and 4 cm across), metres, origin in the middle of the body, +y to the fuse, lever on +x, ring of the pin on -x. Standard material, needs your envMap. The one that flies is the same body without lever and pin, 1.55 times as large. `geoNade(part, lod)` / `geoFlash(part, lod)` give the bare geometries ('body' | 'lever' | 'pin', nothing = all; lod 0 hands, 1 near, 2 far).
