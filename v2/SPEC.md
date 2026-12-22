# Prism Tag v2 — build contract

Prism Tag is a first-person laser-tag game for phones (landscape, touch) and desktop. v1 was a 2D canvas overlay
(`vendor/v1-reference.html`, working, reviewed: use it as the reference for networking, host rules, GPS/compass/camera
code). v2 is a ground-up upgrade: real 3D, proper gunplay, drones that fight back, four modes, pro HUD and sound.
The owner's verdict on v1 was "make it way better" and earlier "realistic things, a pro max version". Aim for the
feel of a polished mobile shooter, not a tech demo. It is an ORIGINAL game: do not copy any existing game's name,
characters, art, UI layout, sounds or maps.

Two worlds, one engine:
- `sim` — the Foundry Yard, a virtual 64 x 44 m training yard at dusk. Move with a stick / WASD. Works everywhere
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
(toggle state), one-frame pulses `reload, swap, pause`, `gadget` (id or null, one frame), `board` (held, scoreboard),
`touch` (last input was touch), `locked` (pointer lock active).

4.6 `G.pose` (written by Sensors): `ok, yaw, pitch, roll (degrees, camera pose), heading (raw compass or null),
fix {lat, lon, acc, t}|null, acc, camera (stream live), seen (true/false = person in the sights, null = unknown),
anchor (true = no usable GPS, player is pinned at the arena origin), err (readable)`.

## 5. Bus events
Emitted by Client unless noted. `mine` = I did it, `me` = it happened to me. Positions are `[x, y, z]` arrays.
- `phase {from, to}` (core) · `resize {w, h, rot}` (View) · `cfg {key, value}` (store) · `pause {on}` (Flow) ·
  `net {status, detail}` (main) · `quality {level}` (Engine) · `toast {text, kind}` (anyone; Screens shows it)
- `shot {by, w, o, d, len, pellet, mine, hit: null | {kind: 'player'|'turret'|'world', id, zone, p, n}}` — one per
  tracer. For my own shots Client emits immediately from the local raycast; for others when the host event arrives.
- `hitconfirm {to, zone, dmg, kill, head}` — my shot or gadget hurt someone (host-confirmed).
- `damage {to, by, amt, src, zone, hp, absorbed, me, mine, fromYaw}` — anyone hurt. `src` = weapon id or
  `nade|rocket|turret|strike`.
- `kill {by, to, src, head, streak, assists, first, mine, me, byName, toName}`
- `streak {n, label, line}` — my streak milestone (from `STREAKS`).
- `spawn {id, x, z, yaw, me}` · `reload {by, w, dur, mine}` · `swap {by, w, mine}` · `dry {}` (I pulled the trigger, empty)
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
frozen, do not count that time). Host: `onPeer(id,'close')` when a guest drops; a `{t:'hostbye'}` from the host makes
guests report `hostbye`. PeerJS is loaded lazily with the same URL + SRI as v1; if it cannot load or WebRTC is
blocked, reject with "Online play is not available in this viewer. Open the game in a browser.".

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
frame, then clears its private buffers), `setMode('menu'|'play')`, `rumble(ms)` (vibrate when `cfg.haptics`).
Touch: HUD elements carry `data-act` = `fire | ads | reload | swap | pause | board | g:<gadgetId>`; use event
delegation on `#stage` (`closest('[data-act]')`). `fire` is held and its pointer also looks while dragging; `ads`
toggles; the rest pulse. `#stickZone` (HUD element) is the move area: a floating stick appears where the thumb
lands (draw `#stick` inside it; radius ~52 px, dead zone 0.12). Any other touch on the stage is look-drag
(~0.20 deg/px x `cfg.sens`; multi-touch safe; pointer capture). Call `ctx.Flow.pause(!G.paused)` for pause.
Desktop: click the canvas -> pointer lock (try/catch; when refused fall back to hold-drag look), mouse look
(~0.08 deg/px x sens), LMB fire, RMB hold ADS, WASD/arrows, R reload, Q or wheel swap, 1-6 gadgets, Tab board,
Esc/P pause. Gamepad if present (sticks, RT fire, LT ADS, X reload, Y swap). Optional gyro aim in sim when
`cfg.gyro && G.pose.ok`. In 'menu' mode Input must not swallow clicks, typing or scrolling.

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
Draw every `G.players` entry except me. Drones (bot > 0): articulated combat androids (head with glowing visor,
torso, arms holding a blaster, legs) with a procedural walk cycle driven by `speed`, torso/arms following `rpitch`,
recoil on their `shot`, flinch on `damage`, collapse + sparks on `kill`, materialise on `spawn`, skill shown by
subtle trim (1-3 chevrons). Remote humans in `sim`: an operator figure of the same proportions in team colours.
Real humans in `ar`: NO body (the camera shows them) — only a floating marker at their GPS position: name, hp bar,
distance, team colour, softened by `acc`. Actor attachments: shield bubble (`shield > 0`), spawn-guard shimmer,
overcharge glow, blob shadow. Nameplates as sprites: friends always; foes only while they are my `self.target` or
were hurt by me in the last 2 s. Share geometries/materials; <= 14 meshes per actor; 12 actors on screen.

### 6.9 `Viewmodel` (src/render/viewmodel.js) — `init(ctx, R)`, `update(dt, now)`; sets `R.muzzle`
Four distinct, believable blasters in `R.viewScene` (receiver, barrel, handguard, stock, grip, energy cell, sights or
scope, glowing strip in the weapon `tint`, finish from `SKINS[G.profile.skin]`), with gloved hands. Animation: idle
breathing, look sway, walk bob, per-weapon recoil, muzzle flash, reload sequence fitted to `reloadDur`, swap
lower/raise, ADS travel to the sight line (scope weapons hide the model near full ADS — the HUD draws the scope),
gadget throw flick. Hidden outside countdown/play and when downed.

### 6.10 `Fx` (src/render/fx.js) — `init(ctx, R)`, `update(dt, now)`; listens to bus events
Tracers (from `R.muzzle` for my shots, from the shooter's gun otherwise), muzzle flashes of other actors, impact
sparks + small decals on boxes/ground (use hit normal `n`), energy bursts on player hits (bigger for head), kill
bursts, explosions (flash, shockwave ring, sparks, smoke, scorch, `R.shake` by distance), flash burst, floating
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
`#hudBoard`, `#stickZone`; controls with `data-act` (6.5) — `fire`, `ads`, `reload`, `swap`, `pause`, `board`, and one
`g:<id>` per gadget showing its cost and whether it is affordable. Shows: crosshair that opens with `self.spread`,
hit marker (kill and head variants), damage direction arcs, low-health vignette, blind white-out, scope overlay
(scope weapon at full ADS), reload ring, vitals (hp, shield, energy cells), ammo + weapon name + the other slot,
radar (friends, foes only when they fired recently or are in view, turrets, drops, zone), compass tape, clock,
mode score (FFA rank and leader; team bars; zone owner/progress; wave + lives), kill feed, streak banner, announcer
line, danger alerts (grenade/strike near me with metres), target name, respawn panel (who tagged me, countdown),
3-2-1-GO, scoreboard overlay, small "aim assist/real world" status chips, pickup toasts. Layout for thumbs in
landscape: move stick area bottom-left (sim only), Fire bottom-right with ADS/Reload/Swap around it, six gadgets
reachable without stretching; mirror when `cfg.lefty`. No overlaps at 640x360, 667x375, 844x390, 932x430, 1280x720.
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
`mus_menu, mus_match`. Mixer: master/sfx/voice/music from `cfg`, limiter, distance + pan for world sounds relative to
`G.self`, music ducks under the announcer. Subscribes to bus events itself; `opts = {x, z, vol, rate}`.

## 7. Protocol (JSON objects with `t`)
Guest/own client -> host:
- `{t:'hello', pid, name, ver, slots, skin, level}` -> host answers `welcome` then `lobby` (or `phase`+`snap` when
  rejoining a running match; restore the record by `pid` as v1).
- `{t:'in', x, z, yaw, pitch, w, ads, fix (bool), acc, seen}` — my pose. In AR `x,z` come from GPS via `G.origin`;
  before an origin exists (lobby) send `{t:'in', lat, lon, acc, fix}` instead.
- `{t:'fire', w, yaw, pitch, hits: [{id, zone, dist} | {turret: id, dist}]}` — one trigger pull (all pellets).
- `{t:'reload', w}` · `{t:'swap', w}` · `{t:'use', g, x, z, yaw, pitch}` · `{t:'team', team}` · `{t:'bye'}`
Host -> guests:
- `{t:'welcome', id, ver, set, phase}` · `{t:'kick', why}` · `{t:'hostbye'}`
- `{t:'lobby', set, players: [{id, name, team, bot, host, fix, level, skin}], canStart, why}`
- `{t:'phase', phase: 'countdown'|'play'|'lobby', set, countdown, origin}`
- `{t:'snap', left, players: [4.2 fields without the derived ones], ents (4.4), score: {1, 2}}` every tick
- `{t:'ev', e: [...]}` batched per tick, in order. Event kinds (`k`):
  `shot {by, w, o, d, len, n (pellets), hits: [{id | turret, zone, p}]}` (client ignores its own),
  `dmg {to, by, amt, src, zone, hp, absorbed}`, `kill {by, to, src, head, streak, assists, first}`,
  `spawn {id, x, z, yaw}`, `reload {by, w}`, `swap {by, w}`, `gadget {by, g, from, to, dur, d, speed, maxT}`,
  `boom {kind, p, r}`, `blind {id, dur}`, `turret {op, id, to, hit}`, `drop {op, id, kind, x, z, eta, by}`,
  `zone {op, team, x, z}`, `wave {n, count}`, `say {line, to}` (`to`: null = all, a player id, or 't1'/'t2'),
  `energy {id, amt, why}`, `toast {text, to}`.
- `{t:'end', result: {mode, reason: 'time'|'limit'|'wiped'|'left', winner: {team, id, draw}, teamScore, waves,
  board: [{id, name, team, bot, k, d, a, score, heads, shots, hits, dmg, best (streak), awards: []}]}}`
  awards: `mvp, sharpshooter, headhunter, survivor, support` (humans and bots both eligible; at most one each).
Numbers on the wire: positions 2 decimals, angles 1 decimal.

## 8. Rules (host)
- Lobby: up to `RULES.maxPlayers` including bots. Team modes: players pick a team, host can add bots to either;
  `start()` auto-balances an empty team. Solo practice (`role 'solo'`): `start()` adds `set.botCount` bots at
  `set.botLevel` — FFA: all hostile; team/zone: split so teams are even with the human on Ember; horde: no fill.
  `ar` world: start needs a fresh GPS fix from every human (v1 `needFix`), except solo practice where a missing
  fix just pins the player at the origin. `canStart/why` explain what is missing. Origin = centroid of human fixes.
- Countdown `RULES.countdown` s (players are placed on spawns in sim, cannot fire), then play for `set.mins`.
- Fire: token bucket per player from the weapon `gap` (v1 `p.tok`). Validate each claimed hit: victim alive, a foe,
  not spawn-guarded, distance (from host positions) within weapon range x 1.15 (+ GPS accuracy in ar), claimed
  distance roughly consistent, line of sight in sim (`canSee`), at most `pellets` hits. Damage = `dmg` x falloff x
  (head ? weapon `headMul` : 1) x (overcharge ? 1.6 : 1), shield absorbs first. Firing ends your spawn guard.
- Down: victim `alive = false`, respawns after `RULES.respawn` at `pickSpawn` (sim) or where they stand (ar humans);
  killer +1 tag, streak +1 (victim streak 0), energy +2; assists for anyone who hurt the victim in the last
  `assistWindow` s (+1 energy). No friendly fire. Self-damage from your own explosives: 50%.
- Energy: +1 every `energyEvery` s alive, max `energyMax`; gadgets spend it (`GADGETS[g].cost`).
- Gadgets: `shield` (absorbs `absorb` for `dur`), `flash` and `nade` (arc to the spot within `range`, `flight` then
  `fuse`, then `boom`; flash blinds everyone within `radius` with line of sight for `blind` s — friends half), `rocket`
  (flies `speed` m/s along the aim; host ray-casts the wall impact at launch and checks proximity 1.4 m to foes each
  tick; `boom` on impact or `maxT`), `turret` (spot within `range`; shoots the nearest visible foe within `reach`;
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
  `strike_in` to players inside the radius, `turret_up` to the owner, `last_life` in horde. `win/lose/draw` are said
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
