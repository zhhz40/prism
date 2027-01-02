// Client: pure maths, then scripted fake-host sessions (no DOM, no network). node --test test/unit/client.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { View } from '../../src/core/view.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile, Store } from '../../src/core/store.js';
import * as Econ from '../../src/core/economy.js';
import { THROW } from '../../src/core/throwing.js';
import { fakeRoom, SOFA, ROBE, WALLS } from './fakeroom.mjs';
import { Client, raySphere, rayCylinder, rayBody, spreadDir, pelletDir, resolveVictim, matchOutcome, matchXp, sprayAt, boltAction } from '../../src/client/client.js';
import { holds, matchOf, together } from '../../src/client/sights.js';

const { EYE, WEAPONS, GADGETS, RULES, BOOSTS, gunAt } = C;
const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b} +/- ${eps}, got ${a}`);

// ------------------------------------------------------------------------------------------------ harness
const EVENT_NAMES = ['econ', 'phase', 'shot', 'maybe', 'mark', 'near', 'soaked', 'hitconfirm', 'damage', 'kill', 'streak', 'spawn', 'reload', 'swap', 'inspect', 'dry', 'notyet', 'gadget', 'boom',
  'blind', 'turret', 'drop', 'zone', 'wave', 'perk', 'say', 'energy', 'result', 'toast', 'need', 'chance', 'swing', 'tryout', 'prime'];
const log = [];
for (const name of EVENT_NAMES) bus.on(name, (data) => log.push({ name, data }));
const got = (name) => log.filter((e) => e.name === name).map((e) => e.data);
const sent = [], left = [], rumbles = [];
const out = (t) => sent.filter((m) => m.t === t);
const ctx = {
  G, bus, C, Arena, U, Flow: { leave: (why) => left.push(why) },
  mods: { Net: { send: (m) => sent.push(JSON.parse(JSON.stringify(m))) }, Input: { rumble: (ms) => rumbles.push(ms) } },
  query: new URLSearchParams('seed=7'),
  wall: () => DAY,                           // the wall clock the client stamps boosts and match pay with
};
const DAY = Date.UTC(2026, 5, 15, 12);
let T = 100;

/** Test-only blockers. The range is open for good (ARENA.boxes stays empty: real things are the cover), but the rules
 *  still respect solid things, and the client takes its geometry from ctx.Arena. So a test can stand a wall on the range:
 *  the real arena with these boxes {x, z (centre), w, d, h} added to rays, sight lines and collisions. */
function walled(boxes) {
  const slab = (b, ox, oy, oz, dx, dy, dz, max) => {
    let t0 = 0, t1 = max, axis = -1, sign = 0;
    const axes = [[ox, dx, b.x - b.w / 2, b.x + b.w / 2], [oy, dy, 0, b.h], [oz, dz, b.z - b.d / 2, b.z + b.d / 2]];
    for (let i = 0; i < 3; i++) {
      const [o, d, lo, hi] = axes[i];
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
      let a = (lo - o) / d, c = (hi - o) / d, sg = -1;
      if (a > c) { const q = a; a = c; c = q; sg = 1; }
      if (a > t0) { t0 = a; axis = i; sign = sg; }
      if (c < t1) t1 = c;
      if (t0 > t1) return null;
    }
    return { t: t0, axis, sign };
  };
  const ray = (world, ox, oy, oz, dx, dy, dz, max = 200) => {
    const out = Arena.ray(world, ox, oy, oz, dx, dy, dz, max);
    if (world !== 'sim') return out;
    for (const b of boxes) {
      const h = slab(b, ox, oy, oz, dx, dy, dz, out.t);
      if (!h || h.t >= out.t) continue;
      out.t = h.t; out.kind = 'box'; out.box = b;
      out.nx = h.axis === 0 ? h.sign : 0; out.ny = h.axis === 1 ? h.sign : h.axis === -1 ? 1 : 0; out.nz = h.axis === 2 ? h.sign : 0;
    }
    return out;
  };
  const los = (world, ax, ay, az, bx, by, bz) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    return world !== 'sim' || len < 0.05 || ray(world, ax, ay, az, dx / len, dy / len, dz / len, len).kind !== 'box';
  };
  const canSee = (world, ax, az, bx, bz) => los(world, ax, EYE, az, bx, 1.1, bz) || los(world, ax, EYE, az, bx, EYE, bz);
  const inside = (b, x, z, r) => { const cx = U.clamp(x, b.x - b.w / 2, b.x + b.w / 2), cz = U.clamp(z, b.z - b.d / 2, b.z + b.d / 2); return (x - cx) ** 2 + (z - cz) ** 2 < r * r; };
  const blocked = (world, x, z, r = C.MOVE_R) => Arena.blocked(world, x, z, r) || (world === 'sim' && boxes.some((b) => inside(b, x, z, r)));
  const collide = (world, x, z, r = C.MOVE_R) => {
    if (world !== 'sim') return { x, z };
    for (let it = 0; it < 3; it++) {
      for (const b of boxes) {
        if (!inside(b, x, z, r)) continue;
        const hx = b.w / 2, hz = b.d / 2, cx = U.clamp(x, b.x - hx, b.x + hx), cz = U.clamp(z, b.z - hz, b.z + hz), d = Math.hypot(x - cx, z - cz);
        if (d > 1e-6) { x += (x - cx) * (r - d) / d; z += (z - cz) * (r - d) / d; continue; }
        if (hx - Math.abs(x - b.x) < hz - Math.abs(z - b.z)) x = b.x + (x >= b.x ? 1 : -1) * (hx + r); else z = b.z + (z >= b.z ? 1 : -1) * (hz + r);
      }
      const c = Arena.collide(world, x, z, r); x = c.x; z = c.z;
    }
    return { x, z };
  };
  return { ...Arena, ray, los, canSee, blocked, collide };
}
/** The wall the cover tests stand on the range: 12.2 m long, 2.5 m thick, 2.6 m high, its south face 3.95 m north of the middle. */
const WALL = { x: 0, z: -5.2, w: 12.2, d: 2.5, h: 2.6 };
const WALLED = walled([WALL]);
/** A low block to look down on: 1.6 m square, 1.2 m high, its south face 2.8 m north of the middle line. */
const BLOCK = { x: -8.5, z: -3.6, w: 1.6, d: 1.6, h: 1.2 };

function boot(o = {}) {
  if (G.phase !== 'home') setPhase('home');
  resetMatch();
  G.role = o.role === undefined ? 'guest' : o.role; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  G.set = { mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', space: 'yard', fair: false, lives: 0 };
  G.lobby = { players: [], canStart: false, why: '' };
  G.cfg = { ...DEFAULT_CFG, aimAssist: false, ...o.cfg };
  G.profile = { ...newProfile(), name: 'Ada', ...o.profile }; G.profile.cfg = G.cfg;
  // a test that equips blasters owns them, unless it says what the profile owns (o.profile.own)
  if (!(o.profile && o.profile.own)) { G.profile.own = { ...G.profile.own }; for (const w of G.profile.slots || []) if (typeof w === 'string' && Object.hasOwn(WEAPONS, w)) G.profile.own['b:' + w] = true; }
  ctx.Arena = o.wall === true ? WALLED : o.wall || Arena;       // wall: true = the test wall; or any geometry made with walled()
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false };
  G.pose = { ok: false, yaw: 0, pitch: 0, roll: 0, heading: null, fix: null, acc: 999, camera: false, seen: null, anchor: true, err: '' };
  resetSelf();
  T = 100; G.now = T; G.dt = 0;
  sent.length = 0; left.length = 0; rumbles.length = 0; log.length = 0;
  Client.init(ctx);
}

/** Run frames like main.js does: clock, (optional per-frame hook), Client.update, then Input's one-frame values expire. */
function step(sec, dt = 1 / 60, each = null) {
  const n = Math.round(sec / dt);
  for (let i = 0; i < n; i++) {
    T += dt; G.now = T; G.dt = dt;
    if (each) each(i);
    Client.update(dt, T);
    const inp = G.input; inp.lookX = 0; inp.lookY = 0; inp.aimX = 0; inp.reload = false; inp.swap = false; inp.gadget = null;
  }
}

const P = (id, o = {}) => ({
  id, name: id.toUpperCase(), team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true,
  guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0, ...o,
});
const NO_ENTS = () => ({ turrets: [], drops: [], zone: null, wave: null });
const host = {
  welcome(set = {}, phase = 'lobby') { Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set, ...set }, phase, hid: 1 }); },
  lobby(players = [{ id: 'me', name: 'Ada', team: 1, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }], o = {}) {
    Client.onMessage({ t: 'lobby', set: { ...G.set, ...o.set }, players, canStart: !!o.canStart, why: o.why || '' });
  },
  phase(phase, o = {}) {
    const m = { t: 'phase', phase, n: o.n === undefined ? 1 : o.n, set: { ...G.set, ...o.set }, countdown: o.countdown, origin: o.origin === undefined ? null : o.origin };
    if (o.boosts) m.boosts = o.boosts;
    if (o.wait) m.wait = o.wait;
    Client.onMessage(m);
  },
  snap(players, o = {}) { Client.onMessage({ t: 'snap', left: o.left === undefined ? 200 : o.left, players, ents: o.ents || NO_ENTS(), score: o.score || { 1: 0, 2: 0 } }); },
  ev(...e) { Client.onMessage({ t: 'ev', e }); },
  end(result, n = 1) { Client.onMessage({ t: 'end', n, result }); },
};

/** Straight into a running match. Default spot: the open lane along the south wall, looking east (52 m clear).
 *  o.set = more match settings (lives, mins). */
function play(o = {}) {
  boot(o);
  host.welcome({ mode: o.mode || 'ffa', world: o.world || 'sim', hit: o.hit || 'both', fair: o.fair === true, ...o.set });
  host.phase('countdown', { countdown: 4, origin: o.origin });
  const mine = P('me', { name: 'Ada', x: o.x === undefined ? -20 : o.x, z: o.z === undefined ? 21.3 : o.z, yaw: o.yaw === undefined ? 90 : o.yaw, team: o.team || 0,
    energy: o.energy === undefined ? 3 : o.energy, lives: C.livesOf(G.set), ...o.me });
  const roster = [mine, ...(o.others || [])];
  host.snap(roster, { ents: o.ents });
  host.ev({ k: 'spawn', id: 'me', x: mine.x, z: mine.z, yaw: mine.yaw });
  host.phase('play');
  step(1 / 60);
  sent.length = 0; log.length = 0; rumbles.length = 0;
  return roster;
}
/** Hold the trigger for a while, then let go. */
function hold(sec, dt = 1 / 60) { G.input.fire = true; step(sec, dt); G.input.fire = false; step(dt, dt); }
function tap(dt = 1 / 120) { G.input.fire = true; step(dt, dt); G.input.fire = false; step(dt, dt); }
/** Aim my eye at a point. */
function aimAt(x, y, z) { const s = G.self, a = U.anglesFrom(x - s.x, y - EYE, z - s.z); s.yaw = a.yaw; s.pitch = a.pitch; }
function scoped() { G.input.ads = true; step(0.3); }

// ------------------------------------------------------------------------------------------------ maths
test('raySphere: front hit, chord, tangent, inside, behind, miss', () => {
  near(raySphere(0, 0, 0, 1, 0, 0, 10, 0, 0, 2), 8);
  near(raySphere(0, 0, 0, 0.6, 0.8, 0, 6, 8, 0, 1), 9, 1e-9, 'oblique');
  near(raySphere(0.6, 0, 0, 0, 0, 1, 0, 0, 5, 1), 4.2, 1e-9, 'off-centre chord');
  near(raySphere(0, 0, 0, 1, 0, 0, 10, 2, 0, 2), 10, 1e-9, 'tangent grazes at the closest point');
  assert.equal(raySphere(0, 0, 0, 1, 0, 0, 10, 2.001, 0, 2), Infinity, 'just outside the tangent');
  assert.equal(raySphere(9, 0, 0, 1, 0, 0, 10, 0, 0, 2), 0, 'origin inside');
  assert.equal(raySphere(0, 0, 0, -1, 0, 0, 10, 0, 0, 2), Infinity, 'pointing away');
  assert.equal(raySphere(13, 0, 0, 1, 0, 0, 10, 0, 0, 2), Infinity, 'already past it');
  assert.equal(raySphere(0, 0, 0, 0, 1, 0, 10, 0, 0, 2), Infinity, 'perpendicular');
});

test('rayCylinder: wall, lids, rims, inside, vertical and steep rays', () => {
  const R = 0.5, H = 2, D = Math.SQRT1_2;
  near(rayCylinder(-5, 1, 0, 1, 0, 0, 0, 0, R, H), 4.5);
  near(rayCylinder(-5, 1, 0.3, 1, 0, 0, 0, 0, R, H), 4.6, 1e-9, 'chord off the axis');
  near(rayCylinder(-5, 2, 0, 1, 0, 0, 0, 0, R, H), 4.5, 1e-9, 'the rim itself counts');
  assert.equal(rayCylinder(-5, 2.01, 0, 1, 0, 0, 0, 0, R, H), Infinity, 'over the top');
  assert.equal(rayCylinder(-5, -0.01, 0, 1, 0, 0, 0, 0, R, H), Infinity, 'under the floor');
  assert.equal(rayCylinder(-5, 1, 0.51, 1, 0, 0, 0, 0, R, H), Infinity, 'passes beside');
  assert.equal(rayCylinder(5, 1, 0, 1, 0, 0, 0, 0, R, H), Infinity, 'pointing away');
  assert.equal(rayCylinder(0.2, 1, 0.1, 1, 0, 0, 0, 0, R, H), 0, 'origin inside');
  near(rayCylinder(0.2, 5, 0.1, 0, -1, 0, 0, 0, R, H), 3, 1e-9, 'straight down onto the lid');
  assert.equal(rayCylinder(0.6, 5, 0, 0, -1, 0, 0, 0, R, H), Infinity, 'straight down beside it');
  assert.equal(rayCylinder(0.2, 5, 0.1, 0, 1, 0, 0, 0, R, H), Infinity, 'above it, pointing up');
  near(rayCylinder(0, -3, 0, 0, 1, 0, 0, 0, R, H), 3, 1e-9, 'up through the base');
  near(rayCylinder(-1, 3, 0, D, -D, 0, 0, 0, R, H), Math.SQRT2, 1e-9, 'diagonal through the lid');
  near(rayCylinder(-3, 3, 0, D, -D, 0, 0, 0, R, H), 2.5 * Math.SQRT2, 1e-9, 'diagonal into the wall');
  assert.equal(rayCylinder(-3, 1, 0, D, -D, 0, 0, 0, R, H), Infinity, 'dives into the ground before reaching it');
  near(rayCylinder(3, 1, 4, -0.6, 0, -0.8, 0, 0, R, H), 5 - R, 1e-9, 'any horizontal bearing, offset axis');
  near(rayCylinder(13, 1, -4, -1, 0, 0, 10, -4, R, H), 2.5, 1e-9, 'axis away from the origin');
});

test('rayBody: head at eye level, body at the chest, nearest volume wins, grow widens', () => {
  let h = rayBody(0, EYE, 0, 0, 0, -1, 0, -10);
  assert.equal(h.zone, 'head'); near(h.t, 10 - Math.sqrt(C.HEAD_R ** 2 - (C.HEAD_Y - EYE) ** 2), 1e-9);
  const chest = U.dirFrom(0, Math.atan2(1.0 - EYE, 10) / U.DEG);
  h = rayBody(0, EYE, 0, chest[0], chest[1], chest[2], 0, -10);
  assert.equal(h.zone, 'body'); near(h.t, (10 - C.BODY_R) / Math.cos(Math.atan2(EYE - 1.0, 10)), 1e-9);
  h = rayBody(0, 1.43, 0, 0, 0, -1, 0, -10);
  assert.equal(h.zone, 'body', 'neck height: the shoulders are nearer than the chin'); near(h.t, 10 - C.BODY_R, 1e-9);
  assert.equal(rayBody(0, 1.9, 0, 0, 0, -1, 0, -10), null, 'over the head');
  assert.equal(rayBody(0.3, EYE, 0, 0, 0, -1, 0, -10), null, 'beside the head, above the shoulders');
  assert.equal(rayBody(0.5, 1.0, 0, 0, 0, -1, 0, -10), null, 'beside the body');
  assert.equal(rayBody(0.5, 1.0, 0, 0, 0, -1, 0, -10, 0.1).zone, 'body', 'grown by 10 cm it is hit');
  assert.equal(rayBody(0.3, EYE, 0, 0, 0, -1, 0, -10, 0.2).zone, 'head', 'the head grows by half');
  assert.equal(rayBody(0, EYE, 0, 0, 0, 1, 0, -10), null, 'behind me');
  const feet = U.dirFrom(0, Math.atan2(0.1 - EYE, 4.6) / U.DEG);
  assert.equal(rayBody(0, EYE, 0, feet[0], feet[1], feet[2], 0, -5).zone, 'legs', 'shins');
  const down = U.dirFrom(0, -70);
  assert.equal(rayBody(0, EYE, 0, down[0], down[1], down[2], 0, -5), null, 'into the ground in front of the feet');
  assert.equal(rayBody(0.1, 1, 0.1, 0, 0, -1, 0, 0).t, 0, 'standing inside someone');
});

/** Offset angle (deg) and roll (rad) of a direction relative to an aim. */
function offOf(d, yaw, pitch) {
  const y = yaw * U.DEG, p = pitch * U.DEG, f = U.dirFrom(yaw, pitch);
  const r = [Math.cos(y), 0, Math.sin(y)], u = [-Math.sin(y) * Math.sin(p), Math.cos(p), Math.cos(y) * Math.sin(p)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const a = dot(d, r) / dot(d, f), b = dot(d, u) / dot(d, f);
  return { off: Math.atan(Math.hypot(a, b)) / U.DEG, roll: (Math.atan2(b, a) + 2 * Math.PI) % (2 * Math.PI) };
}

test('spreadDir: exact offset, unit length, right and up are where the camera has them', () => {
  for (const [yaw, pitch] of [[0, 0], [90, 0], [217, 33], [301, -64], [45, 79]]) {
    const f = U.dirFrom(yaw, pitch), z = spreadDir(yaw, pitch, 0, 1.234);
    for (let k = 0; k < 3; k++) near(z[k], f[k], 1e-12, 'no spread = dirFrom');
    for (const roll of [0, 1, 2.5, 4, 6]) {
      const d = spreadDir(yaw, pitch, 3, roll), o = offOf(d, yaw, pitch);
      near(Math.hypot(d[0], d[1], d[2]), 1, 1e-12, 'unit'); near(o.off, 3, 1e-9, 'offset'); near(Math.cos(o.roll - roll), 1, 1e-12, 'roll');
    }
  }
  const right = U.anglesFrom(...spreadDir(40, 0, 2, 0)), up = U.anglesFrom(...spreadDir(40, 0, 2, Math.PI / 2));
  near(right.yaw, 42, 1e-9); near(right.pitch, 0, 1e-9); near(up.yaw, 40, 1e-9); near(up.pitch, 2, 1e-9);
  const buf = [9, 9, 9];
  assert.equal(spreadDir(10, 5, 1, 0, buf), buf, 'writes into the given array');
});

test('pelletDir: single pellets are uniform over the cone', () => {
  const rng = U.makeRng(11), N = 20000, spread = 2;
  let sum = 0, inner = 0, max = 0; const quad = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) {
    const o = offOf(pelletDir(123, -17, spread, 0, 1, rng), 123, -17);
    sum += o.off; max = Math.max(max, o.off); if (o.off < spread / 2) inner++; quad[Math.floor(o.roll / (Math.PI / 2)) % 4]++;
  }
  assert.ok(max <= spread + 1e-9, 'never outside the cone');
  near(sum / N, spread * 2 / 3, 0.02, 'mean radius of a uniform disc');
  near(inner / N, 0.25, 0.012, 'a quarter of the shots land in the inner half radius');
  for (const q of quad) near(q / N, 0.25, 0.012, 'no directional bias');
});

test('pelletDir: a blast puts one pellet in the middle and an even ring around it', () => {
  const rng = U.makeRng(5), n = 8, spread = WEAPONS.scatter.spreadHip;
  for (let blast = 0; blast < 300; blast++) {
    for (let i = 0; i < n; i++) {
      const o = offOf(pelletDir(10, 4, spread, i, n, rng), 10, 4);
      if (i === 0) { assert.ok(o.off <= spread * 0.3 + 1e-9, 'centre pellet'); continue; }
      assert.ok(o.off >= spread * Math.sqrt(0.2) - 1e-9 && o.off <= spread + 1e-9, 'ring pellet radius');
      const sector = o.roll / (2 * Math.PI) * (n - 1);
      assert.ok(sector >= i - 1 - 1e-6 && sector <= i + 1e-6, `pellet ${i} stays in its own slice (${sector})`);
    }
  }
});

test('falloff: damage multiplier by distance for every blaster', () => {
  const f = (id, d) => U.falloffMul(d, WEAPONS[id].falloff, WEAPONS[id].range);
  assert.equal(f('pulse', 0), 1); assert.equal(f('pulse', 28), 1); near(f('pulse', 59), 0.875); near(f('pulse', 90), 0.75); assert.equal(f('pulse', 120), 0.75);
  assert.equal(f('scatter', 7), 1); near(f('scatter', 15.5), 0.625); near(f('scatter', 24), 0.25);
  assert.equal(f('longshot', 5), 1); assert.equal(f('longshot', 95), 1);
  near(f('volt', 27.5), 0.75); near(f('volt', 45), 0.5);
  for (const id of C.WEAPON_IDS) {
    let last = 1;
    for (let d = 0; d <= WEAPONS[id].range + 5; d += 0.5) { const m = f(id, d); assert.ok(m <= last + 1e-12 && m >= WEAPONS[id].falloff[1] - 1e-12, id + ' never rises, never below its floor'); last = m; }
  }
});

// ------------------------------------------------------------------------------------------------ AR victim (pure)
const Q = (o) => ({ me: { x: 0, z: 0, acc: 5 }, heading: 0, foes: [], range: 48, cone: 1, mode: 'gps', seen: null, ...o });
const F = (id, x, z, o = {}) => ({ id, x, z, acc: 5, hp: 100, ...o });

test('resolveVictim: compass cone picks who I point at', () => {
  const north = F('n', 0, -20), east = F('e', 20, 0), south = F('s', 0, 20);
  assert.equal(resolveVictim(Q({ foes: [north, east, south] })), north);
  assert.equal(resolveVictim(Q({ foes: [north, east, south], heading: 90 })), east);
  assert.equal(resolveVictim(Q({ foes: [north, east, south], heading: 185 })), south);
  assert.equal(resolveVictim(Q({ foes: [north, east, south], heading: 45 })), null, 'between two players: nobody');
  assert.equal(resolveVictim(Q({ foes: [north, east, south], heading: 350 })), north, 'wraps through north');
  assert.equal(resolveVictim(Q({ foes: [] })), null);
  // far away the cone has a floor of 20 degrees: at 40 m, atan(8 / 40) would only be 11
  const far = F('f', 0, -40);
  assert.equal(resolveVictim(Q({ foes: [far], heading: 19 })), far);
  assert.equal(resolveVictim(Q({ foes: [far], heading: 21 })), null);
  assert.equal(resolveVictim(Q({ foes: [far], heading: 341 })), far);
  assert.equal(resolveVictim(Q({ foes: [far], heading: 339 })), null);
});

/** A foe `dist` metres away, `deg` degrees clockwise of north. */
const AT = (deg, dist, o) => F('o', dist * Math.sin(deg * U.DEG), -dist * Math.cos(deg * U.DEG), o);

test('resolveVictim: nearer player on one line, range and accuracy slack', () => {
  const a = F('a', 0, -12), b = F('b', 0.5, -30);
  assert.equal(resolveVictim(Q({ foes: [b, a] })), a, 'prefers the nearer of two on a line');
  assert.equal(resolveVictim(Q({ foes: [a, b] })), a, 'whatever the order');
  assert.equal(resolveVictim(Q({ foes: [b] })), b, 'the far one alone is fine');
  assert.equal(resolveVictim(Q({ foes: [F('far', 0, -59)] })), null, 'beyond range + both accuracies (48 + 5 + 5)');
  assert.equal(resolveVictim(Q({ foes: [F('edge', 0, -57)] })).id, 'edge', 'inside range + accuracies');
  assert.equal(resolveVictim(Q({ foes: [F('edge', 0, -57)], range: 20 })), null, 'a short blaster does not reach');
  assert.equal(resolveVictim(Q({ foes: [F('edge', 0, -57, { acc: 35 })], range: 20 })).id, 'edge', 'unless their fix is that vague');
  // unknown accuracies count as 20 m each
  assert.equal(resolveVictim(Q({ me: { x: 0, z: 0, acc: 0 }, foes: [F('x', 0, -85, { acc: 0 })] })).id, 'x');
  assert.equal(resolveVictim(Q({ me: { x: 0, z: 0, acc: 0 }, foes: [F('x', 0, -89, { acc: 0 })] })), null);
});

test('resolveVictim: tolerance follows distance, GPS accuracy and the weapon cone', () => {
  const pick = (foe, o) => resolveVictim(Q({ foes: [foe], ...o }));
  // tol = clamp(atan((sumAcc * 0.6 + 2) / dist), 20, 55) * cone. 10 m, fixes 5 m + 5 m: atan(8 / 10) = 38.7 degrees
  assert.ok(pick(AT(37, 10)), '37 degrees off at 10 m is inside 38.7');
  assert.equal(pick(AT(40, 10)), null, '40 is outside');
  // vague fixes open the cone, up to 55 degrees: 12 m + 12 m at 10 m would be 58.6
  assert.ok(pick(AT(54, 10, { acc: 12 }), { me: { x: 0, z: 0, acc: 12 } }));
  assert.equal(pick(AT(56, 10, { acc: 12 }), { me: { x: 0, z: 0, acc: 12 } }), null);
  // the weapon scales it: longshot 0.6 -> 23.2, scatter 1.5 -> 58
  assert.ok(pick(AT(22, 10), { cone: 0.6 }));
  assert.equal(pick(AT(25, 10), { cone: 0.6 }), null);
  assert.ok(pick(AT(57, 10), { cone: 1.5, range: 20 }));
  assert.equal(pick(AT(59, 10), { cone: 1.5, range: 20 }), null);
  // never wider than 70 or narrower than 10 degrees
  assert.ok(pick(AT(69, 10, { acc: 12 }), { me: { x: 0, z: 0, acc: 12 }, cone: 1.5 }));
  assert.equal(pick(AT(71, 10, { acc: 12 }), { me: { x: 0, z: 0, acc: 12 }, cone: 1.5 }), null);
  assert.ok(pick(AT(9, 40), { cone: 0.3 }));
  assert.equal(pick(AT(11, 40), { cone: 0.3 }), null);
  // two candidates inside the cone: the better aimed one wins when they are equally far
  const left = AT(350, 20), right = AT(4, 20);
  assert.equal(resolveVictim(Q({ foes: [left, right] })), right);
  assert.equal(resolveVictim(Q({ foes: [left, right], heading: 352 })), left);
});

test('resolveVictim: camera rules, hit modes, point blank, missing fixes', () => {
  const one = [F('a', 0, -20)], two = [F('a', 0, -20, { hp: 80 }), F('b', 20, 0, { hp: 30 })];
  assert.equal(resolveVictim(Q({ mode: 'both', seen: false, foes: one })), null, 'camera sees nobody: no hit even when the compass agrees');
  assert.equal(resolveVictim(Q({ mode: 'gps', seen: false, foes: one })).id, 'a', 'gps mode ignores the camera');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: null, foes: one })).id, 'a', 'camera unknown: location decides');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: two, heading: 90 })).id, 'b', 'camera + compass');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: one, heading: 180 })).id, 'a', 'duel: the person in the sights can only be one player');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: two, heading: 200 })), null, 'two opponents, compass disagrees: nobody');
  assert.equal(resolveVictim(Q({ mode: 'cam', seen: true, foes: two })).id, 'b', 'camera only: the weakest opponent');
  assert.equal(resolveVictim(Q({ mode: 'cam', seen: null, foes: two })), null, 'camera only needs the camera');
  assert.equal(resolveVictim(Q({ mode: 'gps', me: null, foes: one })), null, 'no fix of my own');
  assert.equal(resolveVictim(Q({ mode: 'both', me: null, seen: true, foes: one })).id, 'a', 'no fix: the duel rule still works');
  assert.equal(resolveVictim(Q({ mode: 'gps', heading: null, foes: one })), null, 'no compass');
  assert.equal(resolveVictim(Q({ mode: 'gps', foes: [F('a', 0, -20, { acc: null })] })), null, 'opponent without a position');
  assert.equal(resolveVictim(Q({ mode: 'gps', foes: [F('a', 0, -20, { acc: 999 })] })), null, 'opponent with a useless fix');
  // the only one left is not that way, somebody who is out is: the camera shows them, and nobody is hit
  const gone = F('x', 0, -7), left = [F('a', 21.6, 12.5)];
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: left, mates: [gone] })), null);
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: left, mates: [gone], heading: 180 })).id, 'a', 'nor is the one who is out that way: the rule stands');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: [F('a', 3, -20)], mates: [gone] })).id, 'a', 'both could be: the one who is in');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: [F('a', null, null)], mates: [gone] })).id, 'a', 'they have no fix: nothing speaks against them');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: left, mates: [gone], me: null })).id, 'a', 'no fix of my own');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, foes: left, mates: [gone], heading: null })).id, 'a', 'no compass');
  assert.equal(resolveVictim(Q({ mode: 'cam', seen: true, foes: left, mates: [gone] })).id, 'a', 'camera only');
  // point blank: 3 m away, bearings are noise, the camera decides when exactly one player is that close
  const close = F('c', 3, 0), other = F('d', 0, -30);
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [close, other] })).id, 'c');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [close, F('c2', -3, 0), other] })), null, 'two at point blank: undecidable');
  assert.equal(resolveVictim(Q({ mode: 'gps', seen: true, heading: 180, foes: [close, other] })), null, 'gps mode has no camera fallback');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: null, heading: 180, foes: [close, other] })), null, 'nor does an unknown camera');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [F('c', 13, 0), other] })), null, '13 m is not point blank');
});

test('resolveVictim: how large the person in the sights is says which of two friends on one line they are', () => {
  const close = F('close', 1, -4), away = F('away', 4, -95), q = { mode: 'both', seen: true, range: 110, foes: [close, away] };
  assert.equal(resolveVictim(Q({ ...q })).id, 'close', 'size not known: the nearer one, as ever');
  assert.equal(resolveVictim(Q({ ...q, size: 80 })).id, 'away', 'a person as small as eighty metres makes them is not the one beside me');
  assert.equal(resolveVictim(Q({ ...q, size: 3 })).id, 'close'); assert.equal(resolveVictim(Q({ ...q, size: 14 })).id, 'close', 'GPS cannot tell four metres from fourteen');
  assert.equal(resolveVictim(Q({ ...q, foes: [close], size: 80 })).id, 'close', 'with one opponent size changes nothing');
  assert.equal(resolveVictim(Q({ ...q, mode: 'gps', size: 80 })).id, 'close', 'gps mode never asks the camera');
});

test('resolveVictim: somebody who is no opponent stands in the sights: nobody off to the side is tagged for them', () => {
  // a passer-by or a team-mate five metres away; the opponents are beside and behind me
  for (const off of [25, 30, 40, 44]) for (const cone of [1, 0.6]) for (const size of [0, 5.5]) {
    const side = F('side', 50 * Math.sin(off * U.DEG), -50 * Math.cos(off * U.DEG)), back = F('back', 0, 30);
    assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, cone, size, foes: [side, back] })), null, off + ' degrees beside them, cone ' + cone);
  }
});

test('resolveVictim: a friend who shows only head and shoulders is meant, not the one far behind', () => {
  // half a metre of a person looks like a whole one 3.4 times as far away
  const pair = (d1, d2, off) => [F('peek', 0, -d1, { acc: 5 }), F('far', d2 * Math.sin(off * U.DEG), -d2 * Math.cos(off * U.DEG), { acc: 5 })], me = { x: 0, z: 0, acc: 5 };
  for (const [d1, d2, off] of [[15, 60, 3], [20, 70, 3], [20, 70, 5], [30, 100, 5]]) for (const cone of [1, 0.6])
    assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, cone, me, foes: pair(d1, d2, off), size: 3.4 * d1, part: 1 })).id, 'peek', `${d1} m and ${d2} m, ${off} degrees beside`);
  // phones at their best, and hardly more than a head to see
  const best = (d1, d2, off) => pair(d1, d2, off).map((o) => ({ ...o, acc: 3 }));
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, me: { x: 0, z: 0, acc: 3 }, foes: best(14, 60, 3), size: 66, part: 1 })).id, 'peek');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, me, foes: pair(20, 60, 3), size: 94, part: 1 })).id, 'peek');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, me: { x: 0, z: 0, acc: 3 }, foes: best(14, 60, 3), size: 85, part: 2 })).id, 'peek', 'only the head over a sofa');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, me: { x: 0, z: 0, acc: 3 }, foes: best(20, 60, 3), size: 60, part: 0 })).id, 'far', 'all of somebody, as small as sixty metres make them: not the one at twenty');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 160, me, foes: pair(10, 100, 1), size: 100 })).id, 'far', 'ten times too small: that is the far one');
  // nobody looks larger than they are
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 160, me, foes: [F('near', 3, -20, { acc: 5 }), F('far', 0, -100, { acc: 5 })], size: 20 })).id, 'near');
});

test('resolveVictim: three friends in one room, GPS says nothing about who is where: somebody I see is tagged, and it is the one who fits best', () => {
  // two phones that are 15 m wrong put a friend three metres away anywhere; before, "none of them that way" lost every third shot
  const me = { x: 0, z: 0, acc: 15 }, at = (id, deg, d, o) => F(id, d * Math.sin(deg * U.DEG), -d * Math.cos(deg * U.DEG), { acc: 15, ...o });
  const cam = (o) => Q({ mode: 'both', seen: true, me, range: 90, size: 3, part: 0, ...o });
  for (const off of [70, 100, 140, 180]) assert.ok(resolveVictim(cam({ foes: [at('a', off, 6), at('b', -off, 9)] })), off + ' degrees off: still one of the two');
  assert.equal(resolveVictim(cam({ foes: [at('a', 100, 8), at('b', 20, 5)] })).id, 'b', 'the one whose phone is nearer to the place');
  assert.equal(resolveVictim(cam({ foes: [at('a', 0, 40), at('b', 0, 12)] })).id, 'b', 'as large as somebody 3 m away: the nearer one');
  assert.equal(resolveVictim(cam({ size: 30, foes: [at('a', 0, 40), at('b', 0, 4)] })).id, 'a', 'as small as somebody 30 m away: the further one');
  assert.equal(resolveVictim(cam({ foes: [at('a', 90, 5, { yaw: 20 }), at('b', -90, 5, { yaw: 185 })] })).id, 'b', 'all the same: the one who points a phone at me');
  assert.equal(resolveVictim(cam({ size: 0, near: 1.4, foes: [at('a', 150, 6), at('b', -100, 9)] })).id, 'a', 'cut off by the edge of the picture: they are right in front of me');
});
test('resolveVictim: one phone has no position: the others are still told apart, and the one without is taken when nobody else fits', () => {
  const me = { x: 0, z: 0, acc: 5 }, cam = (o) => Q({ mode: 'both', seen: true, me, range: 90, size: 20, part: 0, ...o });
  const lost = F('lost', 0, 0, { acc: null }), near20 = F('here', 0, -20), aside = F('aside', 40, 0);
  assert.equal(resolveVictim(cam({ foes: [lost, near20] })).id, 'here'); assert.equal(resolveVictim(cam({ foes: [lost, aside] })).id, 'lost');
  assert.ok(resolveVictim(cam({ me: null, foes: [near20, aside] })), 'mine is missing: one of the two all the same');
});
test('resolveVictim: whoever got the tag a moment ago keeps it while the camera stays on them', () => {
  const me = { x: 0, z: 0, acc: 15 }, q = (o) => Q({ mode: 'both', seen: true, me, range: 90, size: 4, part: 0, foes: [F('a', 2, -5, { acc: 15 }), F('b', -2.2, -5, { acc: 15 })], ...o });
  const held = holds(true, 0.2, 0), other = holds(false, 0.4, 1.2);
  assert.equal(resolveVictim(q({})).id, 'a'); assert.equal(resolveVictim(q({ foes: [F('a', 2, -5, { acc: 15 }), F('b', -2.2, -5, { acc: 15, held })] })).id, 'b', 'a step of GPS does not hand the tag on');
  assert.equal(resolveVictim(q({ foes: [F('a', 0, -4, { acc: 3 }), F('b', 30, 0, { acc: 3, held })] })).id, 'a', 'but not against all reason');
  assert.equal(resolveVictim(q({ foes: [F('a', 2, -5, { acc: 15, held: other }), F('b', -2.2, -5, { acc: 15 })] })).id, 'b', 'I swung to the one beside them'); assert.equal(resolveVictim(q({ foes: [F('a', 0, -4, { acc: 3, held: other }), F('b', 30, 0, { acc: 3 })] })).id, 'a', 'unless GPS knows better');
});
test('resolveVictim: no detector, a duel nearer than GPS can tell: who points at me while I point at them is hit', () => {
  const me = { x: 0, z: 0, acc: 15 }, q = (o) => Q({ mode: 'both', seen: null, me, range: 90, heading: 0, ...o }), foe = (yaw, o) => F('a', 3, 5, { acc: 15, yaw, ...o });      // GPS has them behind me
  assert.equal(resolveVictim(q({ foes: [foe(180)] })).id, 'a'); assert.equal(resolveVictim(q({ foes: [foe(215)] })).id, 'a', 'two compasses, each a little wrong');
  assert.equal(resolveVictim(q({ foes: [foe(20)] })), null, 'they look where I look: nothing says that they are in front of me'); assert.equal(resolveVictim(q({ foes: [F('a', 0, 60, { acc: 15, yaw: 180 })] })), null, '60 m behind me GPS knows');
  assert.equal(resolveVictim(q({ me: null, foes: [foe(180)] })).id, 'a', 'no position'); assert.equal(resolveVictim(q({ seen: false, foes: [foe(180)] })), null, 'the camera works and shows nobody: a wall');
  assert.equal(resolveVictim(q({ heading: null, foes: [foe(180)] })), null, 'no compass'); assert.equal(resolveVictim(q({ foes: [foe(180), foe(180, { id: 'b' })] })), null, 'two of them: undecidable');
  assert.equal(resolveVictim(q({ foes: [foe(undefined)] })), null);
});
test('resolveVictim: a team-mate in the sights is not my opponent on the other side of the yard', () => {
  const me = { x: 0, z: 0, acc: 5 }, mate = F('mate', 0, -8), foe = F('foe', 25, 10), cam = (o) => Q({ mode: 'both', seen: true, me, range: 90, size: 8, part: 0, ...o });
  assert.equal(resolveVictim(cam({ foes: [foe], mates: [mate] })), null, 'one opponent only: before, every team-mate I looked at tagged them');
  assert.equal(resolveVictim(cam({ foes: [foe], mates: [mate], heading: 112, size: 27 })).id, 'foe');
  assert.equal(resolveVictim(cam({ foes: [F('foe', 1, -8)], mates: [mate] })).id, 'foe', 'side by side: I pull the trigger at opponents');
  assert.equal(resolveVictim(cam({ foes: [foe] })).id, 'foe', 'a duel: whoever is seen is them, whatever GPS says');
});
test('resolveVictim: two people in the picture: the names go to them together, as they fit best as a whole', () => {
  // my compass is 20 degrees off and all phones a few metres: alone, whoever stands left looks like the one who stands right. Both of them in the picture tell who is left and who is right
  const me = { x: 0, z: 0, acc: 5 }, at = (id, deg, d, o) => F(id, d * Math.sin(deg * U.DEG), -d * Math.cos(deg * U.DEG), o), left = at('left', -10, 20), right = at('right', 10, 20);
  const cam = (deg, next, o) => Q({ mode: 'both', seen: true, me, range: 90, heading: deg, size: 20, part: 0, foes: [left, right], ...(next ? { beside: next } : {}), ...o }), body = (yaw, m = 20) => ({ yaw, m, part: 0, away: m });
  assert.equal(resolveVictim(cam(10)).id, 'right', 'alone: the one whose phone is nearer to the place');
  assert.equal(resolveVictim(cam(10, [body(30)])).id, 'left', 'somebody stands to the right of them'); assert.equal(resolveVictim(cam(-10, [body(-30)])).id, 'right', 'somebody stands to the left of them');
  assert.equal(resolveVictim(cam(30, [body(10)])).id, 'right'); assert.equal(resolveVictim(cam(10, [])).id, 'right', 'nobody else: as before');
  // near and far: behind each other, both phones a little to one side
  const near = at('near', 6, 9), far = at('far', 0, 24); assert.equal(resolveVictim(cam(3, null, { foes: [near, far], size: 15 })).id, 'near'); assert.equal(resolveVictim(cam(3, [body(6, 8)], { foes: [near, far], size: 15 })).id, 'far', 'the nearer one stands beside them');
  // the one beside is a team-mate: they take their own place, and leave the other one to me
  const foe = at('foe', -15, 20), mate = at('mate', 15, 20); assert.equal(resolveVictim(cam(16, null, { foes: [foe], mates: [mate] })), null, 'alone: my team-mate, so nobody is hit');
  assert.equal(resolveVictim(cam(16, [body(46)], { foes: [foe], mates: [mate] })).id, 'foe', 'my team-mate is the other one'); assert.equal(resolveVictim(cam(46, [body(16)], { foes: [foe], mates: [mate] })), null, '... and when I aim at my team-mate nobody is hit');
  const c = at('c', 15, 22); assert.equal(resolveVictim(cam(16, [body(46)], { foes: [foe, c] })).id, 'foe'); assert.equal(resolveVictim(cam(16, null, { foes: [foe, at('c', 40, 40)] })).id, 'foe');
  // somebody who is out still stands there: else the names of those who play move over by one
  const here = at('here', 10, 20), next = at('next', 40, 20), out = at('out', -10, 20); assert.equal(resolveVictim(cam(10, [body(-10)], { foes: [here, next], gone: [out] })).id, 'here', 'who is out stands beside them'); assert.notEqual(resolveVictim(cam(-10, [body(10)], { foes: [here, next], gone: [out] }))?.id, 'out', 'and is nobody I can hit');
  // a passer-by beside my friend takes nothing away
  assert.equal(resolveVictim(cam(0, [body(9)], { foes: [at('a', 1, 20), at('b', 80, 40)] })).id, 'a'); assert.equal(resolveVictim(cam(0, [body(9), body(-12)], { foes: [at('a', 1, 20), at('b', 80, 40)] })).id, 'a');
  // no position, no compass: nothing to go by
  assert.equal(resolveVictim(cam(10, [body(30)], { me: null })).id, resolveVictim(cam(10, null, { me: null })).id); assert.ok(resolveVictim(cam(null, [body(30)]))); assert.equal(resolveVictim(cam(10, [body(30)], { foes: [F('x', 0, 0, { acc: null }), right] })).id, 'right');
});
test('... and somebody alone in the picture is judged exactly as before', () => {
  const me = { x: 0, z: 0, acc: 7 }, F2 = [0, 0]; let n = 0; const r = () => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 200; i++) { const list = [0, 1, 2].map((k) => F('p' + k, 40 * r() - 20, 40 * r() - 20, { acc: 3 + 12 * r(), yaw: 360 * r() })), h = 360 * r(), size = 3 + 20 * r(), part = r() < 0.7 ? 0 : r(); together(me, h, size, part, [], [list], 4); for (const o of list) { matchOf(me, h, o, size, part, F2, 4); near(o.all, F2[0], 1e-9); } }
});
test('resolveVictim: a walker far behind the wall is not the friend who stands behind it', () => {
  // two opponents, neither in the picture: one eight metres away, one seventy metres away and well to the side
  const me = { x: 0, z: 0, acc: 5 }, at = (off) => F('side', 70 * Math.sin(off * U.DEG), -70 * Math.cos(off * U.DEG), { acc: 5 }), wall = F('wall', 0, -8, { acc: 5 });
  for (const size of [60, 80, 100]) for (const off of [35, 90, 180]) for (const cone of [1, 0.6]) assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, cone, me, foes: [wall, at(off)], size, part: 0 })), null, `a walker who looks ${size} m away`);
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, me, foes: [wall, at(35)], size: 9, part: 0 })).id, 'wall', 'somebody of the right size is them');
  assert.equal(resolveVictim(Q({ mode: 'cam', seen: true, range: 110, me, foes: [wall, at(35)], size: 80, part: 0 })).id, 'wall', 'camera only never asks GPS');
});

test('matchOutcome and matchXp follow the XP table', () => {
  const row = { id: 'me', team: 1, k: 7, a: 3, heads: 2, d: 4 };
  assert.equal(matchOutcome({ mode: 'ffa', winner: { team: 0, id: 'me', draw: false } }, 'me', 0), 'win');
  assert.equal(matchOutcome({ mode: 'ffa', winner: { team: 0, id: 'b1', draw: false } }, 'me', 0), 'lose');
  assert.equal(matchOutcome({ mode: 'ffa', winner: { team: 0, id: null, draw: true } }, 'me', 0), 'draw');
  assert.equal(matchOutcome({ mode: 'team', winner: { team: 1, id: null, draw: false } }, 'me', 1), 'win');
  assert.equal(matchOutcome({ mode: 'team', winner: { team: 2, id: 'x', draw: false } }, 'me', 1), 'lose');
  assert.equal(matchOutcome({ mode: 'team', winner: { team: 1, id: 'mate', draw: false } }, 'me', 1), 'win', 'my team won, someone else is named');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false } }, 'me', 0), 'lose');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'time', waves: 3, winner: { team: 0, id: null, draw: false } }, 'me', 0), 'win', 'survived to the end');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'time', waves: 3, winner: { team: 0, id: null, draw: true } }, 'me', 0), 'win', 'Last Stand is decided by the reason and the waves, not by a winner');
  assert.equal(matchOutcome({ mode: 'ffa' }, 'me', 0), 'lose', 'no winner named: the same verdict as the results screen');
  assert.equal(matchOutcome({ mode: 'ffa', reason: 'quit', winner: { team: 0, id: 'me', draw: false } }, 'me', 0), 'draw', 'ended from the menu: nobody wins');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'quit', winner: { team: 0, id: null, draw: false } }, 'me', 0), 'draw', 'a run ended from the menu is not a defeat');
  assert.equal(matchOutcome({ mode: 'team', winner: { team: 0, id: 'me', draw: false } }, 'me', 0), 'lose', 'a team match is won by a team');
  assert.equal(matchOutcome({ mode: 'toString', winner: { id: 'me' } }, 'me', 0), 'win', 'an unknown mode is scored like free for all');
  assert.equal(matchXp({ mode: 'ffa' }, row, 'win'), 100 + 300 + 700 + 150 + 50);
  assert.equal(matchXp({ mode: 'ffa' }, row, 'lose'), 100 + 700 + 150 + 50);
  assert.equal(matchXp({ mode: 'horde', waves: 6 }, row, 'lose'), 1000 + 6 * 120);
  assert.equal(matchXp({ mode: 'zone', teamScore: { 1: 100, 2: 64 } }, row, 'win'), 1300 + 200);
  assert.equal(matchXp({ mode: 'zone', teamScore: { 1: 100, 2: 64 } }, { ...row, team: 2 }, 'lose'), 1000 + 128);
  assert.equal(matchXp({ mode: 'team', teamScore: { 1: 40, 2: 12 }, waves: 9 }, row, 'draw'), 1000, 'zone and wave bonuses only in their modes');
  assert.equal(matchXp({ mode: 'ffa' }, null, 'win'), 0, 'spectators earn nothing');
  assert.equal(matchXp({ mode: 'ffa' }, { id: 'me' }, 'lose'), 100, 'a row without numbers still pays for playing');
});

// ------------------------------------------------------------------------------------------------ session: joining
test('hello carries the profile and its loadout: only what the profile owns', () => {
  boot({ profile: { name: '  Ada   Lovelace the First ', xp: 1200, pid: 'pid1234567', slots: ['volt', 'longshot'], skin: 'frost', beam: 'ice',
    own: { 'b:pulse': true, 'b:scatter': true, 'b:volt': true, 'b:longshot': true, 'f:stock': true, 'f:frost': true, 't:stock': true, 't:ice': true },
    marks: { volt: 3, longshot: 2, pulse: 2 }, boosts: { armor: 2, xp2: 1 }, use: ['armor', 'xp2'] } });
  assert.deepEqual(Client.hello(), { t: 'hello', pid: 'pid1234567', name: 'Ada Lovelace t', ver: C.VERSION, slots: ['volt', 'longshot'], mk: [3, 2],
    skin: 'frost', beam: 'ice', use: ['armor', 'xp2'], level: 3 });
  assert.deepEqual(JSON.parse(JSON.stringify(Client.hello())), Client.hello(), 'wire-clean');
  // a new player: the two starters, stock looks, nothing armed
  boot({ profile: { name: '', xp: 0 } });
  const h = Client.hello();
  assert.ok(C.isReadyName(h.name), 'an unnamed player gets one of the ready names, the same one every time: ' + h.name);
  assert.equal(Client.hello().name, h.name);
  assert.deepEqual([h.slots, h.mk, h.skin, h.beam, h.use, h.level], [['pulse', 'scatter'], [1, 1], 'stock', 'stock', [], 1]);
  // a finish is worn because it is owned, whatever the level
  boot({ profile: { xp: 0, skin: 'prism', own: { 'b:pulse': true, 'b:scatter': true, 'f:prism': true } } });
  assert.equal(Client.hello().skin, 'prism', 'bought is bought: no level gate on finishes');
});

test('hello never announces what the profile does not own, however the save was edited', () => {
  const base = { 'b:pulse': true, 'b:scatter': true, 'f:stock': true, 't:stock': true };
  const hello = (profile) => { boot({ profile: { own: base, ...profile } }); return Client.hello(); };
  // blasters: both slots must be owned and different, else the two starters
  assert.deepEqual(hello({ slots: ['volt', 'longshot'] }).slots, ['pulse', 'scatter'], 'neither is owned');
  assert.deepEqual(hello({ slots: ['pulse', 'longshot'] }).slots, ['pulse', 'scatter'], 'one is not owned');
  assert.deepEqual(hello({ slots: ['scatter', 'pulse'] }).slots, ['scatter', 'pulse'], 'owned ones keep their order');
  for (const slots of [['scatter', 'scatter'], ['bogus', 'pulse'], ['constructor', 'toString'], ['__proto__', 'pulse'], ['pulse'], 'pulse,scatter', null, [1, 2], [['pulse'], ['scatter']]]) {
    assert.deepEqual(hello({ slots }).slots, ['pulse', 'scatter'], 'slots ' + JSON.stringify(slots));
  }
  // marks: the mark the profile holds for each carried blaster, 1 for anything else
  assert.deepEqual(hello({ marks: { pulse: 3, scatter: 2 } }).mk, [3, 2]);
  assert.deepEqual(hello({ slots: ['scatter', 'pulse'], marks: { pulse: 3 } }).mk, [1, 3], 'marks follow their blaster, not the slot');
  assert.deepEqual(hello({ slots: ['volt', 'longshot'], marks: { volt: 3, longshot: 3 } }).mk, [1, 1], 'marks of blasters that are not carried are not sent');
  for (const marks of [{ pulse: 4, scatter: 0 }, { pulse: '3', scatter: 2.5 }, { pulse: NaN, scatter: Infinity }, { pulse: [3], scatter: { mk: 3 } }, null, 'x', [3, 3]]) {
    assert.deepEqual(hello({ marks }).mk, [1, 1], 'marks ' + JSON.stringify(marks));
  }
  // finish and beam: owned, or stock
  assert.deepEqual([hello({ skin: 'gold', beam: 'prism' }).skin, hello({ skin: 'gold', beam: 'prism' }).beam], ['stock', 'stock'], 'worn but never bought');
  assert.deepEqual([hello({ skin: 'gold', beam: 'prism', own: { ...base, 'f:gold': true, 't:prism': true } }).skin, hello({ skin: 'gold', beam: 'prism', own: { ...base, 'f:gold': true, 't:prism': true } }).beam], ['gold', 'prism']);
  for (const bad of ['nope', '', 7, null, {}, ['ice'], '__proto__', 'constructor', 'toString']) {
    const got = hello({ skin: bad, beam: bad });
    assert.deepEqual([got.skin, got.beam], ['stock', 'stock'], 'finish and beam ' + JSON.stringify(bad));
  }
  assert.equal(hello({ skin: 'gold', own: { ...base, 'f:gold': 1 } }).skin, 'stock', 'owned means exactly true');
  // boosts: armed and in stock, known, each once, two at most
  assert.deepEqual(hello({ use: ['armor', 'hands'] }).use, [], 'armed without stock');
  assert.deepEqual(hello({ use: ['armor', 'hands'], boosts: { hands: 1 } }).use, ['hands']);
  assert.deepEqual(hello({ use: ['armor', 'hands', 'xp2'], boosts: { armor: 5, hands: 5, xp2: 5 } }).use, ['armor', 'hands'], 'two at most');
  assert.deepEqual(hello({ use: ['xp2', 'xp2', 'armor'], boosts: { armor: 1, xp2: 1 } }).use, ['xp2', 'armor'], 'each once');
  assert.deepEqual(hello({ use: ['armor'], boosts: { armor: 0 } }).use, []);
  assert.deepEqual(hello({ use: ['armor'], boosts: { armor: -3 } }).use, []);
  assert.deepEqual(hello({ use: ['armor'], boosts: { armor: 'lots' } }).use, []);
  assert.deepEqual(hello({ use: ['shield', 'constructor', '__proto__', null, {}, 4], boosts: { shield: 9, constructor: 9 } }).use, [], 'unknown boosts');
  for (const use of ['armor', 3, null, { 0: 'armor', length: 1 }]) assert.deepEqual(hello({ use, boosts: { armor: 3 } }).use, [], 'use ' + JSON.stringify(use));
  // and a client without a profile still says hello
  boot(); G.profile = null;
  const bare = Client.hello();
  assert.deepEqual([bare.slots, bare.mk, bare.skin, bare.beam, bare.use, bare.level], [['pulse', 'scatter'], [1, 1], 'stock', 'stock', [], 1]);
});

test('welcome + lobby put a guest in the lobby; G.set, G.world and G.lobby follow the host', () => {
  boot({ role: 'guest' });
  host.welcome({ mode: 'team', mins: 8 });
  assert.equal(G.meId, 'me'); assert.equal(G.set.mode, 'team'); assert.equal(G.set.mins, 8); assert.equal(G.phase, 'home');
  const players = [{ id: 'host', name: 'Bo', team: 1, bot: 0, host: true }, { id: 'me', name: 'Ada', team: 2, bot: 0 }];
  host.lobby(players, { why: 'Waiting for the host.' });
  assert.equal(G.phase, 'lobby'); assert.deepEqual(got('phase'), [{ from: 'home', to: 'lobby' }]);
  assert.deepEqual(G.lobby, { players, canStart: false, why: 'Waiting for the host.' });
  host.lobby(players, { set: { world: 'ar', hit: 'gps' }, canStart: true });
  assert.equal(G.world, 'ar'); assert.equal(G.set.hit, 'gps'); assert.equal(G.lobby.canStart, true);
  assert.equal(got('phase').length, 1, 'no second phase event');
  assert.equal(Client.setTeam(1), true); assert.deepEqual(out('team'), [{ t: 'team', team: 1 }]);
  assert.equal(Client.setTeam(5), false); assert.equal(out('team').length, 1);
});

test('practice skips the lobby; the countdown runs locally and is announced', () => {
  boot({ role: 'solo' });
  host.welcome({ mode: 'ffa', mins: 3 });
  host.lobby();
  assert.equal(G.phase, 'home', 'a solo lobby message does not change the screen');
  host.phase('countdown', { countdown: 4 });
  assert.equal(G.phase, 'countdown'); assert.equal(G.clock.countdown, 4); assert.equal(G.clock.left, 180);
  step(0.5); near(G.clock.countdown, 3.5, 1e-6); assert.deepEqual(got('say'), []);
  step(0.6); assert.deepEqual(got('say').map((s) => s.line), ['three']); assert.equal(got('say')[0].text, 'Three');
  step(2.5); assert.deepEqual(got('say').map((s) => s.line), ['three', 'two', 'one']);
  step(1); assert.equal(G.clock.countdown, 0, 'stops at zero');
  host.phase('play');
  assert.equal(G.phase, 'play'); assert.deepEqual(got('say').map((s) => s.line), ['three', 'two', 'one', 'go']);
  assert.deepEqual(got('phase').map((p) => p.to), ['countdown', 'play']);
  host.phase('play'); assert.equal(got('say').length, 4, 'a repeated phase message is harmless');
  host.snap([P('me')], { left: 170 }); step(1); near(G.clock.left, 169, 1e-6, 'the match clock runs between snapshots');
});

test('time to walk apart: a countdown longer than the 3-2-1 says so until three seconds are left, buzzes at its start and at 3, and counts as ever', () => {
  boot({ role: 'guest' }); host.welcome({ mode: 'team', world: 'ar', space: 'room' }); host.phase('countdown', { countdown: 10, set: { world: 'ar' } });
  assert.equal(G.clock.walk, true); assert.equal(rumbles.length, 1, 'it has begun'); step(6.9); assert.equal(G.clock.walk, true); assert.deepEqual(got('say'), []); assert.equal(rumbles.length, 1);
  step(0.2); assert.equal(G.clock.walk, false); assert.equal(rumbles.length, 2, 'three, two, one'); assert.deepEqual(got('say').map((s) => s.line), ['three']);
  boot({ role: 'guest' }); host.welcome({ mode: 'team', world: 'ar' }); host.phase('countdown', { countdown: 4, set: { world: 'ar' } }); assert.equal(!!G.clock.walk, false, 'an older host: the 3-2-1 alone'); assert.equal(rumbles.length, 0);
  boot({ role: 'guest' }); host.welcome({ mode: 'team', world: 'ar' }); host.phase('countdown', { countdown: 15, set: { world: 'ar' } }); host.phase('countdown', { countdown: 3.4, set: { world: 'ar' } }); assert.equal(!!G.clock.walk, false, 'back on the line late: straight to the numbers'); host.phase('play'); assert.equal(!!G.clock.walk, false);
});

test('a friend\'s phone is still loading: my clock stands with the host\'s, nobody counts, the line says for whom, and then the 3-2-1 comes as ever', () => {
  boot({ role: 'guest' }); host.welcome({ mode: 'team', world: 'ar', space: 'room' }); host.phase('countdown', { n: 4, countdown: 10, set: { world: 'ar' } }); host.snap([P('me'), P('p2', { name: 'Mia' })]); step(6.2); rumbles.length = 0;
  for (let i = 0; i < 8; i++) { host.phase('countdown', { n: 4, countdown: 3.9, wait: ['p2'], set: { world: 'ar' } }); step(0.5); }
  assert.deepEqual(G.clock.wait, ['p2']); near(G.clock.countdown, 3.9, 1e-6, 'it stands'); assert.equal(G.clock.walk, true); assert.deepEqual(got('say'), []); assert.equal(rumbles.length, 0); assert.equal(G.players.get('p2').name, 'Mia', 'nobody is forgotten meanwhile');
  host.phase('countdown', { n: 4, countdown: 3.9, wait: [], set: { world: 'ar' } }); assert.equal(G.clock.wait, null); step(1); assert.equal(G.clock.walk, false); step(2.2); assert.deepEqual(got('say').map((s) => s.line), ['three', 'two', 'one']);
});
/** One frame that took `gap` seconds, stepped as main.js steps it: slices of 50 ms, a quarter second at most. */
function stall(gap) {
  T += gap; const real = Math.min(0.25, gap), n = Math.ceil(real / 0.05 - 1e-9), d = real / n;
  for (let i = 1; i <= n; i++) { const at = T - real + d * i; G.now = at; G.dt = d; Client.update(d, at); }
  G.now = T;
}
test('a stalled frame in the countdown: with friends my clock keeps real time, alone it waits for the page', () => {
  for (const role of ['guest', 'host']) {
    boot({ role }); host.welcome({ mode: 'ffa', mins: 3 }); host.phase('countdown', { countdown: 3 });
    stall(0.9);                                              // the range is built and first drawn in one long frame
    near(G.clock.countdown, 2.1, 1e-6, role + ': the host counted those 0.9 s, so do I');
    assert.deepEqual(got('say').map((s) => s.line), ['three'], role + ': the number on show is called');
    step(1.2); assert.deepEqual(got('say').map((s) => s.line), ['three', 'two', 'one'], role + ': and the rest follow on time');
    near(G.clock.countdown, 0.9, 1e-6, role + ': GO is not early');
  }
  boot({ role: 'solo' }); host.welcome({ mode: 'ffa', mins: 3 }); host.phase('countdown', { countdown: 3 });
  stall(0.9);
  near(G.clock.countdown, 2.75, 1e-6, 'alone: a quarter second, as my own host counts it (Host.update)');
  step(0.5); near(G.clock.countdown, 2.25, 1e-6, 'alone: frame time from there on');
});
test('the numbers wait while the player shows the phone his floor, as the host does: in practice and in a match of his own nobody else is in', () => {
  const mods = ctx.mods;
  try {
    for (const [role, alone, waits] of [['solo', true, true], ['host', true, true], ['host', false, false], ['guest', false, false]]) {
      ctx.mods = { ...mods, Room: { hold: true }, ...(role === 'guest' ? {} : { Host: { active: true, alone: () => alone, H: { set: {} } } }) };
      boot({ role }); host.welcome({ mode: 'ffa', mins: 3 }); host.phase('countdown', { countdown: RULES.countdown }); step(2); near(G.clock.countdown, waits ? RULES.countdown - 0.5 : RULES.countdown - 2, 0.06, role + (alone ? ' alone' : ' with friends'));
    }
  } finally { ctx.mods = mods; }
});

test('a late joiner goes straight into the running match', () => {
  boot({ role: 'guest' });
  host.welcome({ mode: 'team' }, 'play');
  host.phase('play');
  assert.equal(G.phase, 'play'); assert.equal(G.clock.countdown, 0); assert.deepEqual(got('say'), [], 'no GO for a late joiner');
  host.snap([P('me', { x: 5, z: 21, yaw: 270, team: 2, hp: 60 }), P('a', { team: 1 })], { left: 99 });
  assert.equal(G.self.x, 5); assert.equal(G.self.z, 21); assert.equal(G.self.yaw, 270); assert.equal(G.self.hp, 60); assert.equal(G.clock.left, 99);
});

test('roster news never pulls me out of a match; after the results the lobby opens again', () => {
  const END = { mode: 'ffa', reason: 'time', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: [] };
  for (const role of ['guest', 'host']) {
    play({ role });
    host.lobby([{ id: 'me', name: 'Ada', team: 0, bot: 0, host: role === 'host', fix: false, level: 1, skin: 'stock' }, { id: 'late', name: 'Late', team: 0, bot: 0, host: false, fix: false, level: 3, skin: 'stock' }]);
    assert.equal(G.phase, 'play', 'roster news mid-match'); assert.equal(G.lobby.players.length, 2, 'the roster itself is kept up to date');
    host.end(END); assert.equal(G.phase, 'end');
    Client.onMessage({ t: 'ev', e: [] }); step(2); assert.equal(G.phase, 'end', 'the results stay up while the host keeps in touch');
    host.phase('lobby'); assert.equal(G.phase, 'lobby', 'the host reopened the lobby');
    assert.deepEqual(got('phase'), [{ from: 'play', to: 'end' }, { from: 'end', to: 'lobby' }]);
    // a lobby message alone does the same (the host only sends it while its lobby is open)
    play({ role }); host.end(END); host.lobby(); assert.equal(G.phase, 'lobby');
    // the host can call a running match off
    play({ role }); host.phase('lobby'); assert.equal(G.phase, 'lobby'); assert.equal(G.result, null, 'nothing is paid out for a match without a result');
  }
  // an AR match leaves no arena frame behind for the next lobby
  play({ role: 'guest', world: 'ar', origin: { lat: 52, lon: 13 } }); assert.deepEqual(G.origin, { lat: 52, lon: 13 });
  host.end(END); assert.deepEqual(G.origin, { lat: 52, lon: 13 }, 'still there behind the results');
  host.phase('lobby'); assert.equal(G.origin, null);
});

test('kick leaves with a readable reason; junk messages are ignored', () => {
  boot();
  Client.onMessage({ t: 'kick', why: 'That match is full (12 players).' }); Client.onMessage({ t: 'kick', why: '  ' }); Client.onMessage({ t: 'kick' });
  Client.onMessage({ t: 'kick', why: 'toString' }); Client.onMessage({ t: 'kick', why: { text: 'x' } }); Client.onMessage({ t: 'kick', why: 'x'.repeat(5000) });
  assert.deepEqual(left.slice(0, 5), ['That match is full (12 players).', 'You were removed from the match.', 'You were removed from the match.', 'toString', 'You were removed from the match.'], 'the host words the reason');
  assert.equal(left[5].length, 200, 'a runaway reason is cut to toast size'); left.length = 3;
  for (const junk of [null, undefined, 7, 'snap', [], {}, { t: 'nope' }, { t: 'constructor' }, { t: '__proto__' }, { t: 'ev' }, { t: 'ev', e: 'x' }, { t: 'ev', e: [null, 5, {}, { k: 'toString' }, { k: 'zzz' }] },
    { t: 'snap' }, { t: 'snap', players: 'x' }, { t: 'end' }, { t: 'phase' }, { t: 'lobby' }, { t: 'hostbye' }]) assert.doesNotThrow(() => Client.onMessage(junk));
  assert.equal(left.length, 3);
});

// ------------------------------------------------------------------------------------------------ snapshots
test('snapshots build G.players, G.ents, scores and the clock', () => {
  boot({ role: 'guest' }); host.welcome({ mode: 'team' }); host.phase('countdown', { countdown: 4 });
  const ents = { turrets: [{ id: 't1', owner: 'a', team: 2, x: 1, z: 2, yaw: 0, hp: 90 }], drops: [{ id: 'd1', kind: 'energy', x: 0, z: 12, state: 'ground' }], zone: { x: 0, z: 0, r: 5, owner: 1, cap: 0, prog: 0.5, contested: false }, wave: null };
  host.snap([P('me', { team: 1, x: -29.5, z: 0, yaw: 90 }), P('a', { team: 2, bot: 2, x: 10, z: 3, yaw: 200, pitch: -4, w: 'volt', hp: 77, k: 3, d: 1, a: 2, score: 350, streak: 2, shield: 40, guard: true, over: true, skin: 'frost', acc: 6 }), P('m', { team: 1, x: -20, z: 5 })],
    { left: 123.5, score: { 1: 7, 2: 9 }, ents });
  assert.equal(G.players.size, 3); assert.deepEqual(G.teamScore, { 1: 7, 2: 9 }); assert.equal(G.clock.left, 123.5); assert.deepEqual(G.ents, ents);
  const a = G.players.get('a'), m = G.players.get('m'), mine = G.players.get('me');
  for (const [k, v] of Object.entries({ id: 'a', name: 'A', team: 2, bot: 2, skin: 'frost', w: 'volt', x: 10, z: 3, yaw: 200, pitch: -4, ads: false, hp: 77, alive: true, guard: true, shield: 40, over: true, energy: 3, k: 3, d: 1, a: 2, score: 350, streak: 2, lives: 0, away: false, acc: 6 })) assert.equal(a[k], v, 'field ' + k);
  for (const [k, v] of Object.entries({ rx: 10, rz: 3, ryaw: 200, rpitch: -4, speed: 0, isMe: false, foe: true, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9 })) assert.equal(a[k], v, 'derived ' + k);
  assert.equal(m.foe, false, 'team mate'); assert.equal(mine.isMe, true); assert.equal(mine.foe, false);
  step(1 / 60);
  assert.equal(mine.rx, G.self.x); assert.equal(mine.rz, G.self.z); assert.equal(mine.ryaw, G.self.yaw); assert.equal(mine.x, -29.5);
  host.snap([P('me', { team: 1, x: -29.5, z: 0 }), P('m', { team: 1, x: -20, z: 5 })]);
  assert.equal(G.players.has('a'), false, 'a player missing from the snapshot has left'); assert.equal(G.players.size, 2);
  host.snap([P('me', { team: 1 })], { ents: {} });
  assert.deepEqual(G.ents, NO_ENTS(), 'missing lists become empty');
});

test('snapshots: values of the wrong kind are ignored one by one, and the frame goes on', () => {
  play({ others: [P('b1', { bot: 2, name: 'Jinx', x: 5, z: 5, yaw: 90, hp: 80, w: 'volt', skin: 'frost', acc: 4 })] });
  const me = () => P('me', { name: 'Ada', x: -20, z: 21.3, yaw: 90 });
  host.snap([me(), P('b1', { bot: 2, name: 'Jinx', x: 5, z: 5, yaw: 90, hp: 80, w: 'volt', skin: 'frost', acc: 4 })], { score: { 1: 4, 2: 6 } });
  host.snap([me(), { id: 'b1', name: 7, team: 'red', bot: null, skin: {}, w: 'banana', x: NaN, z: 'far', yaw: null, pitch: [], hp: '12', alive: 1, guard: 0, shield: Infinity, acc: 'bad' },
    null, 'x', 7, { x: 1, z: 1 }, { id: 7, x: 1, z: 1 }, { id: ['b9'], x: 1, z: 1 }],
  { ents: { turrets: [null, { id: 't1', owner: 'b1', team: 0, x: 1, z: 2, yaw: 0, hp: 50 }, { id: 't2', x: NaN, z: 0 }, { id: 9, x: 0, z: 0 }, 't3'], drops: 'none', zone: { x: 'a', z: 0, r: 4 }, wave: 7 }, left: 'soon', score: 'x' });
  const v = G.players.get('b1');
  assert.equal(G.players.size, 2, 'entries without a usable id are not players');
  assert.deepEqual({ name: v.name, team: v.team, bot: v.bot, skin: v.skin, w: v.w, x: v.x, z: v.z, yaw: v.yaw, pitch: v.pitch, hp: v.hp, shield: v.shield }, { name: 'Jinx', team: 0, bot: 2, skin: 'frost', w: 'volt', x: 5, z: 5, yaw: 90, pitch: 0, hp: 80, shield: 0 }, 'what was known stays');
  assert.equal(v.alive, true); assert.equal(v.guard, false); assert.equal(v.acc, null, 'an unreadable accuracy means: position unknown');
  assert.deepEqual(G.ents, { turrets: [{ id: 't1', owner: 'b1', team: 0, x: 1, z: 2, yaw: 0, hp: 50 }], drops: [], zone: null, wave: null });
  near(G.clock.left, 200, 0.02, 'my own clock runs on'); assert.deepEqual(G.teamScore, { 1: 4, 2: 6 }, 'the score stands');
  aimAt(5, 1.1, 5); G.input.fire = true;
  assert.doesNotThrow(() => { step(0.5); host.ev({ k: 'dmg', to: 'me', by: 'b1', amt: 5, src: 'turret', zone: 'body', hp: 95, absorbed: 0 }, { k: 'shot', by: 'b1', w: 'pulse', o: [5, EYE, 5], d: [-1, 0, 0], n: 1, hits: [{ turret: 't1' }] }); });
  for (const k of ['rx', 'rz', 'ryaw', 'rpitch', 'speed']) assert.ok(Number.isFinite(v[k]), k);
  assert.ok(out('fire').length >= 3 && out('fire').every((f) => f.hits.every((h) => h.id === 'b1')), 'and I can still shoot them');
  // the lobby list only keeps entries a screen can show
  boot(); host.welcome();
  Client.onMessage({ t: 'lobby', set: G.set, players: [null, 'x', { id: 'me', name: 'Ada', team: 0, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }, 4], canStart: 'yes', why: 5 });
  assert.deepEqual(G.lobby, { players: [{ id: 'me', name: 'Ada', team: 0, bot: 0, host: false, fix: true, level: 1, skin: 'stock', beam: 'stock', mk: 1 }], canStart: true, why: '' }, 'a row gets the stock beam and Mk I when the host says nothing'); assert.equal(G.phase, 'lobby');
});

test('friend or foe follows the mode', () => {
  play({ mode: 'ffa', others: [P('x'), P('b', { bot: 1 })] });
  assert.equal(G.players.get('x').foe, true); assert.equal(G.players.get('b').foe, true);
  play({ mode: 'horde', others: [P('x'), P('b', { bot: 1 })] });
  assert.equal(G.players.get('x').foe, false, 'humans stand together in Last Stand'); assert.equal(G.players.get('b').foe, true);
  assert.equal(G.self.lives, 3);
  play({ mode: 'zone', team: 2, others: [P('x', { team: 2 }), P('y', { team: 1 })] });
  assert.equal(G.players.get('x').foe, false); assert.equal(G.players.get('y').foe, true);
});

test('my own state follows the snapshot: vitals, energy, lives, overcharge, death and revival', () => {
  play({ mode: 'horde' });
  host.snap([P('me', { x: -20, z: 21.3, hp: 64, shield: 30, energy: 7, lives: 2, guard: true, over: true })]);
  const s = G.self;
  assert.equal(s.hp, 64); assert.equal(s.shield, 30); assert.equal(s.energy, 7); assert.equal(s.lives, 2); assert.equal(s.guard, true);
  assert.equal(s.overcharge, C.DROPS.overcharge.dur);
  step(1); near(s.overcharge, C.DROPS.overcharge.dur - 1, 1e-6, 'counts down locally');
  host.snap([P('me', { x: -20, z: 21.3, over: false })]); assert.equal(s.overcharge, 0);
  host.snap([P('me', { x: -20, z: 21.3, over: true })]); step(20); assert.ok(s.overcharge > 0, 'stays on until the host says it ended');
  // the snapshot can arrive before the kill event, or the event can be lost
  host.snap([P('me', { x: -20, z: 21.3, alive: false, hp: 0, lives: 1 })]);
  assert.equal(s.alive, false); assert.equal(s.hp, 0); assert.equal(s.lives, 1); near(s.respawnAt, T + RULES.respawn, 1e-9); assert.equal(s.killedBy, null);
  host.ev({ k: 'kill', by: 'zz', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  assert.equal(s.lives, 1, 'the late kill event does not cost a second life'); assert.equal(s.killedBy, 'Someone');
  host.snap([P('me', { x: 12, z: 21.3, yaw: 270, alive: true, hp: 100, lives: 1 })]);
  assert.equal(s.alive, true); assert.equal(s.x, 12); assert.equal(s.yaw, 270); assert.equal(s.respawnAt, 0);
  host.snap([P('me', { x: 12, z: 21.3, alive: false, hp: 0, lives: 0 })]);
  assert.equal(s.alive, false); assert.equal(s.respawnAt, 0, 'out of lives: no respawn countdown');
});

test('the host owns positions: a lasting disagreement moves me, lag does not', () => {
  play();
  for (let i = 0; i < 7; i++) host.snap([P('me', { x: 0, z: 21.3 })]);
  assert.equal(G.self.x, -20, 'not yet');
  host.snap([P('me', { x: -18.5, z: 21.3 })]);
  for (let i = 0; i < 7; i++) host.snap([P('me', { x: 0, z: 21.3 })]);
  assert.equal(G.self.x, -20, 'an agreeing snapshot resets the count');
  host.snap([P('me', { x: 0, z: 21.3 })]);
  assert.equal(G.self.x, 0); assert.equal(G.self.yaw, 90, 'my view direction is kept');
  for (let i = 0; i < 20; i++) host.snap([P('me', { x: 3, z: 21.3 })]);
  assert.equal(G.self.x, 0, 'a few metres of lag is normal');
});

// ------------------------------------------------------------------------------------------------ movement and look
test('movement: acceleration, top speed, friction, strafing relative to the view', () => {
  play();
  const s = G.self;
  G.input.mz = 1; step(0.05);
  assert.ok(s.speed > 1 && s.speed < 2.2, `still accelerating after 50 ms (${s.speed})`);
  step(0.95);
  near(s.speed, RULES.walk, 1e-9); near(s.vx, RULES.walk, 1e-9); near(s.vz, 0, 1e-9);
  near(s.x, -20 + 4.4 - 0.5 * 4.4 * (4.4 / 34), 0.04, 'distance after one second'); near(s.z, 21.3, 1e-9);
  G.input.mz = 0; const x0 = s.x; step(0.1);
  assert.ok(s.speed > 0.5 && s.speed < 2.5, `slowing down (${s.speed})`);
  step(0.2); assert.equal(s.speed, 0); near(s.x - x0, 0.5 * 4.4 * (4.4 / 26), 0.05, 'stopping distance');
  play({ x: 0, z: 0, yaw: 0 });
  G.input.mx = 1; step(0.5); assert.ok(G.self.x > 1.5 && Math.abs(G.self.z) < 1e-9, 'strafe right while facing north goes east');
  G.input.mx = 0; G.input.mz = -1; step(0.5); assert.ok(G.self.z > 1, 'backwards goes south');
  play({ x: 0, z: 0, yaw: 0 });
  G.input.mx = 1; G.input.mz = 1; step(0.4);
  near(G.self.speed, RULES.walk, 1e-9, 'diagonal input is not faster'); near(G.self.vx, -G.self.vz, 1e-9);
  play({ x: 0, z: 0, yaw: 0 });
  G.input.mx = 0.5; step(0.5); near(G.self.speed, RULES.walk / 2, 1e-9, 'analog stick');
});

test('movement: aiming and the blaster in hand change the pace', () => {
  play({ profile: { slots: ['volt', 'longshot'] } });
  G.input.mz = 1; step(0.6); near(G.self.speed, RULES.walk * WEAPONS.volt.move, 1e-9);
  G.input.ads = true; step(0.6); near(G.self.speed, RULES.adsWalk * WEAPONS.volt.move, 1e-9);
  G.input.ads = false; G.input.swap = true; step(1);
  assert.equal(G.self.weapon, 'longshot'); near(G.self.speed, RULES.walk * WEAPONS.longshot.move, 1e-9);
});

test('collision: the range is open up to the fence; solid things stop me, I slide along them and never end up inside one', () => {
  play({ x: 0, z: 0, yaw: 0 });
  G.input.mz = 1; step(3);
  near(G.self.z, -RULES.walk * 3, 0.3, 'nothing stands on the open range: three seconds north is three seconds of walking');
  play({ wall: true, x: 0, z: 0, yaw: 0 });
  const s = G.self;
  G.input.mz = 1; step(2);
  near(s.z, -3.95 + C.MOVE_R, 1e-6, 'stopped at the face of the test wall'); near(s.x, 0, 1e-9); assert.ok(s.speed < 0.01, 'no speed against a wall');
  s.yaw = 45; step(1);
  near(s.z, -3.95 + C.MOVE_R, 1e-6, 'still on the wall'); assert.ok(s.x > 2.5, 'slid east'); near(s.speed, RULES.walk * Math.SQRT1_2, 0.05, 'at the sideways share of the speed');
  play({ x: 31, z: 21, yaw: 135 });
  G.input.mz = 1; step(2);
  near(G.self.x, Arena.ARENA.maxX - C.MOVE_R, 1e-6); near(G.self.z, Arena.ARENA.maxZ - C.MOVE_R, 1e-6);
  // a long random walk with a slow frame rate now and then
  play({ wall: true, x: 0, z: 0, yaw: 0 });
  const rng = U.makeRng(99);
  for (let i = 0; i < 400; i++) {
    G.input.mx = rng() * 2 - 1; G.input.mz = rng() * 2 - 1; G.self.yaw = rng() * 360;
    step(0.25, rng() < 0.2 ? 0.05 : 1 / 60);
    assert.equal(WALLED.blocked('sim', G.self.x, G.self.z, C.MOVE_R - 0.01), false, `free at ${G.self.x}, ${G.self.z}`);
    assert.ok(G.self.speed <= RULES.walk + 1e-6);
  }
  assert.ok(Math.hypot(G.self.x, G.self.z) > 3, 'actually went somewhere');
});

test('no walking during the countdown, while down or while paused', () => {
  boot({ role: 'solo' }); host.welcome(); host.phase('countdown', { countdown: 4 }); host.snap([P('me', { x: 0, z: 0 })]);
  G.input.mz = 1; G.input.lookX = 30; step(1 / 60); G.input.mz = 1; step(0.5);
  assert.equal(G.self.z, 0, 'feet are planted in the countdown'); assert.equal(G.self.yaw, 30, 'but I can look around');
  host.phase('play'); step(0.5); assert.ok(Math.hypot(G.self.x, G.self.z) > 1);
  const x = G.self.x, z = G.self.z;
  G.paused = true; G.input.lookX = 20; step(0.5);
  assert.equal(G.self.x, x); assert.equal(G.self.z, z); assert.equal(G.self.yaw, 30, 'no look either'); assert.equal(G.self.speed, 0);
  G.paused = false; step(0.3); assert.ok(Math.hypot(G.self.x - x, G.self.z - z) > 0.5);
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  const dx = G.self.x, dz = G.self.z; step(0.5);
  assert.equal(G.self.x, dx); assert.equal(G.self.z, dz); assert.equal(G.self.speed, 0);
});

test('look: input turns the view, pitch is clamped, sights slow the turn by adsSens / zoom', () => {
  play();
  const s = G.self;
  G.input.lookX = 10; G.input.lookY = -4; step(1 / 60);
  near(s.yaw, 100, 1e-9); near(s.pitch, -4, 1e-9);
  G.input.lookX = 275; step(1 / 60); near(s.yaw, 15, 1e-9, 'wraps');
  G.input.lookY = 200; step(1 / 60); assert.equal(s.pitch, 80);
  G.input.lookY = -500; step(1 / 60); assert.equal(s.pitch, -80);
  s.pitch = 0; G.input.ads = true; step(0.3); assert.equal(s.ads, 1);
  G.input.lookX = 10; step(1 / 60);
  near(s.yaw, 15 + 10 * G.cfg.adsSens / WEAPONS.pulse.zoom, 1e-9);
  play({ profile: { slots: ['longshot', 'pulse'] }, cfg: { adsSens: 1 } });
  scoped(); G.input.lookX = 34; step(1 / 60);
  near(G.self.yaw, 90 + 34 / WEAPONS.longshot.zoom, 1e-9, 'a scope scales the turn with its zoom');
});

test('the training range on a phone: the phone is the aim. Its turn turns the view 1:1 and its tilt is the view tilt', () => {
  play({ profile: { slots: ['longshot', 'pulse'] }, cfg: { sens: 2.5, adsSens: 0.3, invertY: true } });
  const s = G.self;
  Object.assign(G.pose, { ok: true, yaw: 200, pitch: 7 });
  step(1 / 60);
  near(s.yaw, 90, 1e-9, 'the range has no north: the view keeps its heading'); near(s.pitch, 7, 1e-9, 'a level phone is a level view');
  G.input.aimX = 12; G.pose.pitch = -3; step(1 / 60);
  near(s.yaw, 102, 1e-9); near(s.pitch, -3, 1e-9);
  G.input.lookX = 40; G.input.lookY = 25; step(1 / 60);              // a stray drag does not move the view while the phone aims
  near(s.yaw, 102, 1e-9); near(s.pitch, -3, 1e-9);
  scoped(); G.input.aimX = 5; step(1 / 60);
  near(s.yaw, 107, 1e-9, 'scoped in: still one degree for one degree');
  G.pose.pitch = 120; step(1 / 60); assert.equal(s.pitch, 80);
  G.pose.pitch = -120; step(1 / 60); assert.equal(s.pitch, -80);
  // firing does not move the view here either: the kick is in the weapon, and the hand holds the aim
  G.input.ads = false; G.pose.pitch = 2; step(0.4);
  G.input.swap = true; step(1 / 60); step(1);                         // the automatic blaster
  G.input.fire = true; let off = 0; step(0.6, 1 / 60, () => { off = Math.max(off, Math.abs(s.pitch - 2), Math.abs(U.angDiff(s.yaw, 107))); }); G.input.fire = false;
  assert.ok(out('fire').length > 4, 'it fired'); near(off, 0, 1e-9, 'the view stays where the phone points, on every frame'); assert.equal(s.kickPitch, 0);
  step(1.5); assert.equal(s.pitch, 2); near(s.yaw, 107, 1e-6);
  // the sensors stop: a drag aims again, from where the view is
  G.pose.ok = false; G.input.lookX = 10; G.input.lookY = -1; step(1 / 60);
  near(s.yaw, 117, 1e-6); near(s.pitch, 1, 1e-6);
});

test('sights: blend takes about 0.16 s (a scope a little longer) and drops for reloads', () => {
  play();
  const s = G.self;
  G.input.ads = true; step(0.08, 1 / 100); near(s.ads, 0.5, 1e-9); assert.equal(s.adsOn, true);
  step(0.08, 1 / 100); near(s.ads, 1, 1e-9); step(0.1); assert.equal(s.ads, 1);
  G.input.ads = false; step(0.08, 1 / 100); near(s.ads, 0.5, 1e-9); assert.equal(s.adsOn, false); step(0.1); assert.equal(s.ads, 0);
  G.input.ads = true; step(0.3); s.ammo.pulse = 5; assert.equal(Client.reload(), true); step(0.3);
  assert.equal(s.adsOn, false, 'not aiming while reloading'); assert.equal(s.ads, 0);
  step(WEAPONS.pulse.reload); assert.equal(s.ads, 1, 'back on the sights when the reload is done');
  play({ profile: { slots: ['longshot', 'pulse'] } });
  G.input.ads = true; step(0.16, 1 / 100); near(G.self.ads, 0.8, 1e-9); step(0.04, 1 / 100); near(G.self.ads, 1, 1e-9);
});

// ------------------------------------------------------------------------------------------------ gunplay
test('automatic fire keeps the exact cadence of the blaster', () => {
  play();
  hold(1.45);
  assert.equal(got('shot').length, 16, 'pulse: shots at 0, 0.095 ... 1.425 s'); assert.equal(out('fire').length, 16); assert.equal(G.self.ammo.pulse, 14);
  assert.equal(G.self.stats.shots, 16);
  for (const f of out('fire')) { assert.equal(f.w, 'pulse'); assert.ok(Array.isArray(f.hits)); assert.equal(typeof f.yaw, 'number'); assert.equal(typeof f.pitch, 'number'); }
  for (const e of got('shot')) { assert.equal(e.by, 'me'); assert.equal(e.mine, true); assert.equal(e.pellet, 0); assert.equal(e.w, 'pulse'); assert.deepEqual(e.o, [-20, EYE, 21.3]); near(Math.hypot(...e.d), 1, 1e-9); }
  play({ profile: { slots: ['volt', 'pulse'] } });
  hold(1.53);
  assert.equal(out('fire').length, 25, 'volt: 16 shots a second even though frames are 16.7 ms apart'); assert.equal(G.self.ammo.volt, 7);
  play({ profile: { slots: ['volt', 'pulse'] } });
  hold(1.53, 1 / 30);
  assert.equal(out('fire').length, 25, 'and at 30 fps');
  assert.deepEqual(rumbles.length, 25, 'a haptic tick per shot');
});

test('a shot is answered in the same frame as the trigger', () => {
  play();
  G.input.fire = true; T += 1 / 60; G.now = T; Client.update(1 / 60, T);
  assert.equal(got('shot').length, 1); assert.equal(out('fire').length, 1); assert.equal(G.self.ammo.pulse, 29); assert.equal(G.self.lastShot, T);
  assert.equal(G.players.get('me').lastShot, T); assert.ok(G.self.spread > WEAPONS.pulse.spreadHip, 'the crosshair opens at once');
  assert.equal(G.self.guard, false, 'firing ends my spawn guard');
});

test('semi-automatic: one shot per press, with a 0.12 s buffer for early presses', () => {
  play({ profile: { slots: ['scatter', 'pulse'] } });
  hold(2);
  assert.equal(out('fire').length, 1, 'holding does not repeat'); assert.equal(got('shot').length, 8, 'eight pellets, one message');
  assert.deepEqual(got('shot').map((e) => e.pellet), [0, 1, 2, 3, 4, 5, 6, 7]); assert.equal(G.self.ammo.scatter, 5);
  tap(); assert.equal(out('fire').length, 2, 'a new press fires');
  const t0 = G.self.lastShot, gap = WEAPONS.scatter.gap, dt = 1 / 120;
  step(gap - 0.3 - (T - t0), dt); tap(dt);                    // far too early: forgotten
  step(gap + 0.1 - (T - t0), dt); assert.equal(out('fire').length, 2);
  tap(dt); assert.equal(out('fire').length, 3);
  const t1 = G.self.lastShot;
  step(gap - 0.1 - (T - t1), dt); tap(dt);                    // 100 ms early: remembered
  assert.equal(out('fire').length, 3, 'not yet');
  step(0.12, dt); assert.equal(out('fire').length, 4, 'fires the moment the blaster is ready');
  near(G.self.lastShot - t1, gap, 2 * dt, 'exactly one gap after the previous shot');
  step(1, dt); assert.equal(out('fire').length, 4, 'and only once');
});

test('Client.fire() is one trigger pull and reports whether a shot left', () => {
  play();
  assert.equal(Client.fire(), true); assert.equal(Client.fire(), false, 'too soon');
  step(0.16); assert.equal(out('fire').length, 2, 'but remembered'); step(0.05); assert.equal(Client.fire(), true); assert.equal(out('fire').length, 3);
  G.paused = true; step(0.3); assert.equal(Client.fire(), false, 'paused'); G.paused = false;
  step(0.3); host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  assert.equal(Client.fire(), false, 'down');
  boot({ role: 'solo' }); host.welcome(); host.phase('countdown', { countdown: 4 }); host.snap([P('me')]);
  G.input.fire = true; step(0.5); assert.equal(Client.fire(), false, 'no firing in the countdown'); assert.equal(out('fire').length, 0);
  host.phase('play'); step(1 / 60); assert.equal(out('fire').length, 1, 'a trigger held through GO fires an automatic');
});

test('empty magazine: dry click on a fresh press, automatic reload, reload timing', () => {
  play();
  const s = G.self; s.ammo.pulse = 2;
  G.input.fire = true; step(0.4);
  assert.equal(out('fire').length, 2); assert.equal(s.ammo.pulse, 0); assert.deepEqual(got('dry'), [], 'no click while the trigger is simply held');
  assert.deepEqual(got('reload'), [{ by: 'me', w: 'pulse', dur: WEAPONS.pulse.reload, mine: true }]); assert.deepEqual(out('reload'), [{ t: 'reload', w: 'pulse' }]);
  assert.equal(s.reloadDur, WEAPONS.pulse.reload); near(s.reloadUntil - s.lastShot, WEAPONS.pulse.gap + WEAPONS.pulse.reload, 0.02, 'the reload starts when the next shot was due');
  step(s.reloadUntil - T - 0.05); assert.equal(s.ammo.pulse, 0); assert.equal(out('fire').length, 2, 'cannot fire while reloading');
  step(0.1); assert.equal(s.reloadUntil, 0); assert.ok(s.ammo.pulse >= 28, 'full again (and already firing: the trigger is still held)'); assert.equal(out('fire').length, 3);
  G.input.fire = false; step(0.5);
  // a fresh press on an empty magazine clicks once and reloads
  play({ profile: { slots: ['scatter', 'pulse'] } });
  G.self.ammo.scatter = 0; G.self.lastShot = T;                 // just emptied
  tap(); tap();
  assert.equal(got('dry').length, 1, 'one click'); assert.equal(got('reload').length, 1); assert.equal(out('fire').length, 0);
  step(WEAPONS.scatter.reload + 0.05); assert.equal(G.self.ammo.scatter, WEAPONS.scatter.mag);
  // left alone, an empty blaster reloads by itself
  play(); G.self.ammo.pulse = 1; tap(1 / 60); step(0.2); assert.equal(got('reload').length, 0, 'a moment to see the last shot'); step(0.2); assert.equal(got('reload').length, 1);
});

test('manual reload and weapon swap', () => {
  play();
  const s = G.self;
  assert.equal(Client.reload(), false, 'magazine is full');
  hold(0.5); const leftIn = s.ammo.pulse; assert.equal(leftIn, 24);
  G.input.reload = true; step(1 / 60);
  assert.equal(got('reload').length, 1); assert.equal(Client.reload(), false, 'already reloading'); assert.equal(Client.fire(), false);
  // swapping cancels the reload, takes the draw time of what comes up, keeps a magazine per blaster
  const draw = WEAPONS.scatter.draw;
  step(0.5); const before = out('fire').length; assert.equal(Client.swap(), true);
  assert.equal(s.weapon, 'scatter'); assert.equal(s.reloadUntil, 0); assert.deepEqual(got('swap'), [{ by: 'me', w: 'scatter', from: 'pulse', draw, mine: true }]); assert.deepEqual(out('swap'), [{ t: 'swap', w: 'scatter' }]);
  assert.equal(s.drawDur, draw); near(s.drawUntil - T, draw, 1e-9);
  assert.equal(Client.swap(), false, 'wheel flutter is ignored'); assert.equal(Client.fire(), false, 'still drawing');
  step(0.3); assert.equal(Client.fire(), false, 'not half way'); step(draw - 0.32); assert.equal(out('fire').length, before, 'nor just before the end');
  assert.equal(Client.fire(), false, 'a press 20 ms early is remembered'); step(0.04);
  assert.equal(out('fire').length, before + 1, 'and fires the moment the blaster is up');
  assert.equal(s.ammo.scatter, 5); assert.equal(s.ammo.pulse, leftIn, 'the cancelled reload did not fill the magazine');
  step(0.3); G.input.swap = true; step(1 / 60); assert.equal(s.weapon, 'pulse'); assert.equal(got('swap').length, 2);
  assert.equal(Client.reload(), false, 'no reload with a blaster that is not up yet');
  step(0.65); assert.equal(Client.reload(), true); step(WEAPONS.pulse.reload + 0.02); assert.equal(s.ammo.pulse, 30); assert.equal(s.ammo.scatter, 5);
  // swapping to an empty blaster reloads it once it is up
  s.ammo.scatter = 0; Client.swap(); step(draw - 0.05); assert.equal(s.reloadUntil, 0); step(0.4); assert.ok(s.reloadUntil > 0); assert.equal(got('reload').pop().w, 'scatter');
});

test('looking the weapon over: told once, to the picture and the sound alike, and only when the hands are free', () => {
  play(); const s = G.self, look = () => { log.length = 0; G.input.inspect = true; step(1 / 60); G.input.inspect = false; step(1 / 60); return got('inspect'); };
  step(1); assert.deepEqual(look(), [{ by: 'me', w: 'pulse', mine: true }]);
  Client.swap(1); assert.deepEqual(look(), [], 'not while a weapon is coming up'); step(1.5); assert.equal(look()[0].w, s.weapon);
  Client.swap(0); step(1.5); hold(0.3); step(0.5); assert.equal(Client.reload(), true); assert.deepEqual(look(), [], 'not while reloading'); step(4);
  scoped(); assert.deepEqual(look(), [], 'not while aiming'); G.input.ads = false; step(0.5); assert.equal(look().length, 1);
  let free = false; ctx.mods.Viewmodel = { handsFree: () => free };
  try { assert.deepEqual(look(), [], 'not while the model still draws it, at the start of a match for one: the sound would play to a weapon that does not turn'); free = true; assert.equal(look().length, 1); } finally { delete ctx.mods.Viewmodel; }
  G.paused = true; assert.deepEqual(look(), []); G.paused = false;
  s.alive = false; assert.deepEqual(look(), []);
});

test('recoil: the view climbs per shot, settles back part of the way, and the offsets are exposed', () => {
  play();
  const s = G.self; let peak = 0, last = 0, rises = 0;
  G.input.fire = true;
  step(0.8, 1 / 60, () => { if (s.pitch > last + 0.05) rises++; last = s.pitch; peak = Math.max(peak, s.kickPitch); });
  G.input.fire = false;
  const shots = out('fire').length, top = s.pitch;
  assert.equal(shots, 9); assert.ok(rises >= 9, 'every shot lifts the view');
  assert.ok(top > 1.2 && top < 0.9 * shots, `climbed while firing (${top})`); assert.ok(peak > 0.5 && peak < 2, `visible bounce (${peak})`);
  assert.ok(s.kickPitch > 0.2, 'part of the climb is a recoverable offset');
  const pitches = out('fire').map((f) => f.pitch); for (let i = 1; i < pitches.length; i++) assert.ok(pitches[i] >= pitches[i - 1], 'no shot leaves lower than the last');
  assert.ok(pitches[4] > pitches[2] + 0.2, 'it climbs first and levels off later'); assert.ok(pitches[8] - pitches[6] < pitches[2] - pitches[0]);
  step(1.5);
  assert.equal(s.kickPitch, 0); assert.equal(s.kickYaw, 0);
  assert.ok(s.pitch < top - 0.3, 'the view came back down'); assert.ok(s.pitch > 0.15 * 0.9 * shots, `but not all the way (${s.pitch})`);
  assert.ok(Math.abs(U.angDiff(s.yaw, 90)) < 1.2, 'sideways kick stays small');
  // single heavy shot: 70% of the kick recovers
  play({ profile: { slots: ['longshot', 'pulse'] } });
  tap(1 / 60); step(0.06); const up = G.self.pitch; assert.ok(up > 3.5 && up < 6.2, `a heavy kick (${up})`);
  step(0.9); assert.ok(G.self.kickPitch < 0.25, `nearly settled before the next shot is possible (${G.self.kickPitch})`);
  step(1.6); near(G.self.pitch / up, 0.19, 0.05, 'a single shot comes back most of the way: about 18% of the kick stays'); assert.equal(G.self.kickPitch, 0);
  // sights tame it
  play(); scoped(); hold(0.8); const adsTop = G.self.pitch;
  assert.ok(adsTop < top * 0.85 && adsTop > top * 0.5, `aimed fire kicks less (${adsTop} vs ${top})`);
});

test('recoil: pulling down against the kick uses it up, so the view does not dip afterwards', () => {
  play();
  const s = G.self;
  G.input.fire = true;
  step(1.2, 1 / 60, () => { G.input.lookY = -(s.pitch); });         // a perfect player: holds the view level
  G.input.fire = false;
  assert.ok(Math.abs(s.pitch) < 0.7, `held on target while firing (${s.pitch})`);
  step(1.5);
  assert.ok(s.pitch > -0.35, `no dive below the target once the kick settles (${s.pitch})`); assert.equal(s.kickPitch, 0);
});

test('spread: blooms per shot, recovers, grows on the move, tightens in the sights', () => {
  play();
  const s = G.self, w = WEAPONS.pulse;
  near(s.spread, w.spreadHip, 1e-9);
  G.input.fire = true; step(0.35); G.input.fire = false;
  near(s.spread, w.spreadHip + 4 * w.bloom, 1e-9, 'four shots of bloom');
  step(1.2); near(s.spread, w.spreadHip, 1e-9, 'recovered');
  hold(2); step(0.01); assert.ok(s.spread <= w.spreadHip + 5 * w.bloom + 1e-9 && s.spread > w.spreadHip + 3 * w.bloom, 'bloom is capped');
  step(1.5);
  G.input.mz = 1; step(0.6); near(s.spread, w.spreadHip * 1.6, 1e-9, 'running'); G.input.mz = 0; step(0.5);
  G.input.ads = true; step(0.3); near(s.spread, w.spreadAds, 1e-9, 'sights, standing');
  G.input.mz = 1; step(0.6); near(s.spread, w.spreadAds * 1.6 + 0.25, 1e-9, 'sights, walking'); G.input.mz = 0; step(0.5);
  G.input.fire = true; step(0.35); G.input.fire = false;
  near(s.spread, w.spreadAds + 4 * w.bloom * 0.4, 1e-9, 'aimed bursts bloom less');
  play({ profile: { slots: ['longshot', 'scatter'] } });
  near(G.self.spread, WEAPONS.longshot.spreadHip, 1e-9, 'no-scope is a gamble'); scoped(); near(G.self.spread, WEAPONS.longshot.spreadAds, 1e-9);
  Client.swap(); near(G.self.spread, lerpSpread('scatter', G.self.ads), 1e-9, 'the new blaster shows its own spread at once');
});
function lerpSpread(id, ads) { return U.lerp(WEAPONS[id].spreadHip, WEAPONS[id].spreadAds, ads); }

test('pellets stay inside the current spread cone', () => {
  play({ profile: { slots: ['scatter', 'pulse'] } });
  tap();
  for (const e of got('shot')) assert.ok(offOf(e.d, 90, 0).off <= WEAPONS.scatter.spreadHip + 1e-6);
  const offs = got('shot').map((e) => offOf(e.d, 90, 0).off);
  assert.ok(Math.max(...offs) > WEAPONS.scatter.spreadHip * 0.5, 'and use it');
});

// ------------------------------------------------------------------------------------------------ hits
const SNIPER = { profile: { slots: ['longshot', 'pulse'] } };

test('hit claims: head and body by aim, distance along the ray, one message per pull', () => {
  play({ ...SNIPER, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  scoped();
  tap();
  let f = out('fire')[0];
  assert.equal(f.hits.length, 1); assert.equal(f.hits[0].id, 'b1'); assert.equal(f.hits[0].zone, 'head'); near(f.hits[0].dist, 15 - 0.229, 0.011);
  assert.deepEqual(Object.keys(f).sort(), ['hits', 'pitch', 't', 'w', 'yaw']); assert.equal(f.yaw, 90); assert.equal(f.pitch, 0);
  let e = got('shot')[0];
  assert.equal(e.hit.kind, 'player'); assert.equal(e.hit.id, 'b1'); assert.equal(e.hit.zone, 'head'); near(e.len, f.hits[0].dist, 0.006); near(e.hit.p[0], -20 + e.len, 0.01);
  for (let k = 0; k < 3; k++) near(e.hit.n[k], -e.d[k], 1e-12, 'the burst faces the shooter');
  assert.equal(G.self.stats.hits, 1); assert.equal(G.self.stats.heads, 1); assert.deepEqual(got('hitconfirm'), [], 'the marker waits for the host');
  step(1.45); sent.length = 0; log.length = 0;
  aimAt(-5, 1.2, 21.3); tap();
  f = out('fire')[0];
  assert.equal(f.hits[0].zone, 'body'); near(f.hits[0].dist, (15 - C.BODY_R) / Math.cos(Math.atan2(EYE - 1.2, 15)), 0.011);
  assert.equal(G.self.stats.hits, 2); assert.equal(G.self.stats.heads, 1); assert.equal(G.self.stats.shots, 2);
});

test('hit claims: a solid thing blocks, friends do not, the nearest foe wins, the dead are ignored', () => {
  play({ ...SNIPER, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['b1'], 'on the open range nothing is in the way');
  play({ ...SNIPER, wall: true, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'the test wall is in the way');
  let e = got('shot')[0];
  assert.equal(e.hit.kind, 'world'); assert.equal(e.hit.id, null); assert.equal(e.hit.zone, null); near(e.hit.p[2], -3.95, 0.01); near(e.len, 3.95, 0.01);
  for (const [k, v] of [0, 0, 1].entries()) near(e.hit.n[k], v, 1e-12, 'normal of the wall face');
  play({ ...SNIPER, mode: 'team', team: 1, others: [P('mate', { team: 1, x: -10, z: 21.3 }), P('foe', { team: 2, x: 0, z: 21.3 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['foe'], 'the shot passes my team mate');
  play({ ...SNIPER, others: [P('far', { x: 5, z: 21.3 }), P('near', { x: -8, z: 21.3 }), P('mid', { x: -2, z: 21.3 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['near']);
  play({ ...SNIPER, others: [P('down', { x: -8, z: 21.3, alive: false, hp: 0 }), P('up', { x: 5, z: 21.3 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['up']);
  play({ ...SNIPER, others: [P('guarded', { x: -8, z: 21.3, guard: true })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['guarded'], 'a guarded foe still stops the shot; the host refuses the damage');
});

test('hit claims: ground shots and shots into the sky', () => {
  play();
  G.self.pitch = -30; G.input.ads = true; step(0.3); tap();
  let e = got('shot')[0];
  assert.equal(e.hit.kind, 'world'); assert.deepEqual(e.hit.n, [0, 1, 0]); near(e.hit.p[1], 0, 1e-9); assert.ok(e.len > 2.5 && e.len < 4);
  play(); G.self.pitch = 30; tap();
  e = got('shot')[0];
  assert.equal(e.hit, null); assert.equal(e.len, WEAPONS.pulse.range, 'the tracer runs to the end of the range');
  play({ profile: { slots: ['volt', 'pulse'] }, others: [P('b1', { bot: 1, x: 30, z: 21.3 })] });
  G.input.ads = true; step(0.3); tap();
  assert.deepEqual(out('fire')[0].hits, [], '50 m is beyond the Volt');
});

test('hit claims: turrets are spheres at 0.7 m; my own turret is not a target', () => {
  const ents = { turrets: [{ id: 't1', owner: 'me', team: 0, x: -14, z: 21.3, yaw: 0, hp: 90 }, { id: 't2', owner: 'b1', team: 0, x: -10, z: 21.3, yaw: 0, hp: 90 }], drops: [], zone: null, wave: null };
  play({ ...SNIPER, ents, others: [P('b1', { bot: 2, x: 20, z: 10 })] });
  scoped(); aimAt(-10, 0.7, 21.3); tap();
  const f = out('fire')[0];
  assert.equal(f.hits.length, 1); assert.equal(f.hits[0].turret, 't2'); assert.equal(f.hits[0].id, undefined); near(f.hits[0].dist, Math.hypot(10, EYE - 0.7) - 0.5, 0.011);
  const e = got('shot')[0]; assert.equal(e.hit.kind, 'turret'); assert.equal(e.hit.id, 't2'); assert.equal(e.hit.zone, null);
  assert.equal(G.self.stats.hits, 1);
});

test('turret hits: the host echo of my shot lights the hit marker, and says when the turret is gone', () => {
  const ents = () => ({ turrets: [{ id: 't2', owner: 'b1', team: 0, x: -10, z: 21.3, yaw: 0, hp: 90 }], drops: [], zone: null, wave: null });
  const roster = play({ ents: ents(), others: [P('b1', { bot: 2, x: 20, z: 10 })] });
  aimAt(-10, 0.7, 21.3); tap();
  assert.equal(out('fire')[0].hits[0].turret, 't2'); assert.equal(got('hitconfirm').length, 0, 'nothing is confirmed before the host has spoken');
  const echo = (w, n, hits) => ({ k: 'shot', by: 'me', w, o: [-20, EYE, 21.3], d: [1, 0, 0], len: 9.5, n, hits });
  const hit = { turret: 't2', zone: 'body', p: [-10, 0.7, 21.3] };
  log.length = 0; host.ev(echo('pulse', 1, [hit]));
  assert.deepEqual(log.map((e) => e.name), ['hitconfirm'], 'the echo draws no second tracer');
  assert.deepEqual(got('hitconfirm'), [{ to: 't2', zone: 'body', dmg: WEAPONS.pulse.dmg, kill: false, head: false }]);
  // a blast: three pellets on the turret are one marker with their damage added up (10 m: past the scatter gun's full-damage range)
  const each = WEAPONS.scatter.dmg * U.falloffMul(10, WEAPONS.scatter.falloff, WEAPONS.scatter.range);
  log.length = 0; host.ev(echo('scatter', 8, [hit, hit, { turret: 't2', zone: 'body' }]));
  assert.deepEqual(got('hitconfirm'), [{ to: 't2', zone: 'body', dmg: Math.round(each * 3), kill: false, head: false }]); assert.ok(each < WEAPONS.scatter.dmg);
  // overcharged shots hit harder, as on the host
  host.snap([{ ...roster[0], over: true }, roster[1]], { ents: ents() });
  log.length = 0; host.ev(echo('pulse', 1, [hit]));
  assert.equal(got('hitconfirm')[0].dmg, Math.round(WEAPONS.pulse.dmg * C.DROPS.overcharge.mul));
  host.snap(roster, { ents: ents() });
  // the shot that finishes it: the turret is already gone from the snapshot, the batch names it
  host.snap(roster);
  log.length = 0; host.ev(echo('pulse', 1, [hit]), { k: 'turret', op: 'die', id: 't2' }, { k: 'boom', kind: 'turret', p: [-10, 0.7, 21.3], r: 2 }, { k: 'energy', id: 'me', amt: 1, why: 'turret' });
  assert.deepEqual(log.map((e) => e.name), ['turret', 'boom', 'energy', 'hitconfirm']);
  assert.deepEqual(got('hitconfirm'), [{ to: 't2', zone: 'body', dmg: WEAPONS.pulse.dmg, kill: true, head: false }]);
  // people are confirmed by their dmg event, never by the echo; a turret that dies without my shot is not my marker
  log.length = 0; host.ev(echo('pulse', 1, [{ id: 'b1', zone: 'head', p: [20, 1.64, 10] }]), { k: 'turret', op: 'die', id: 't7' }, { k: 'shot', by: 'me', w: 'banana', hits: [hit] }, { k: 'shot', by: 'me', w: 'pulse', hits: 'x' });
  assert.equal(got('hitconfirm').length, 0);
  log.length = 0; host.ev(); host.ev({ k: 'turret', op: 'die', id: 't2' });
  assert.equal(got('hitconfirm').length, 0, 'nothing is carried over into later batches');
});

test('a blast lands several pellets at close range and fewer further out', () => {
  const count = (dist) => {
    play({ profile: { slots: ['scatter', 'pulse'] }, others: [P('b1', { bot: 1, x: -20 + dist, z: 21.3 })] });
    const N = 80; let hits = 0;
    for (let i = 0; i < N; i++) {
      G.self.ammo.scatter = WEAPONS.scatter.mag; step(1); aimAt(-20 + dist, 1.0, 21.3); step(1 / 60); sent.length = 0; tap();
      const f = out('fire')[0];
      assert.ok(f.hits.length <= WEAPONS.scatter.pellets);
      for (const h of f.hits) { assert.equal(h.id, 'b1'); near(h.dist, dist, 0.75); }
      hits += f.hits.length;
    }
    return hits / N;
  };
  const close = count(4), mid = count(10), far = count(17);
  assert.ok(close >= 7.8, `nearly every pellet at 4 m (${close})`);
  assert.ok(mid < close - 1 && mid > 3.5, `most of them at 10 m (${mid})`);
  assert.ok(far < mid - 1 && far > 1.2 && far < 3.6, `a few at 17 m (${far})`);
});

// ------------------------------------------------------------------------------------------------ crosshair, aim assist
test('G.self.target: the foe under the crosshair, with a small tolerance and no wall hacks', () => {
  play({ others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  const s = G.self;
  step(1 / 60); assert.equal(s.target.id, 'b1'); assert.equal(s.target.zone, 'head'); near(s.target.dist, 15 - 0.229, 0.001);
  aimAt(-5, 1.0, 21.3); step(1 / 60); assert.equal(s.target.zone, 'body');
  const edge = Math.atan2(C.BODY_R, 15) / U.DEG;
  s.yaw = 90 + edge + 0.5; step(1 / 60); assert.equal(s.target && s.target.id, 'b1', 'half a degree off the shoulder still counts'); assert.equal(s.target.zone, 'body');
  s.yaw = 90 + edge + 1.2; step(1 / 60); assert.equal(s.target, null, 'more than that does not');
  s.yaw = 270; step(1 / 60); assert.equal(s.target, null);
  aimAt(-5, 1.0, 21.3); step(1 / 60); assert.ok(s.target);
  host.ev({ k: 'blind', id: 'me', dur: 2 }); step(1 / 60); assert.equal(s.target, null, 'blinded: no target read-out');
  play({ x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  step(1 / 60); assert.equal(G.self.target.id, 'b1', 'the open range hides nobody');
  play({ wall: true, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  step(1 / 60); assert.equal(G.self.target, null, 'behind the test wall');
  play({ mode: 'team', team: 1, others: [P('mate', { team: 1, x: -5, z: 21.3 })] });
  step(1 / 60); assert.equal(G.self.target, null, 'friends are not targets');
});

test('G.self.aim: ground, fence and wall points under the crosshair for gadgets', () => {
  play({ wall: true, x: 0, z: 0, yaw: 90 });
  const s = G.self;
  s.pitch = -30; step(1 / 60);
  near(s.aim.dist, EYE / Math.tan(30 * U.DEG), 1e-6); near(s.aim.x, s.aim.dist, 1e-6); near(s.aim.z, 0, 1e-6); assert.equal(s.aim.ok, true);
  s.yaw = 0; s.pitch = 0; step(1 / 60);
  near(s.aim.z, -3.95 + 0.35, 1e-6, 'just in front of the test wall'); near(s.aim.x, 0, 1e-9); assert.equal(s.aim.ok, true);
  s.pitch = 50; step(1 / 60); assert.equal(s.aim.ok, false, 'the sky is not a spot');
  play({ others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  step(1 / 60); assert.equal(G.self.aim.x, -5); assert.equal(G.self.aim.z, 21.3); near(G.self.aim.dist, 15, 1e-9, 'aiming at a foe marks their feet');
  G.self.yaw = 270; G.self.pitch = 0; step(1 / 60);
  assert.equal(G.self.aim.ok, true); near(G.self.aim.x, -32 + 0.35, 1e-6, 'the fence');
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false }); step(1 / 60);
  assert.equal(G.self.aim.ok, false, 'no gadget aim while down');
});

test('aim assist (touch only): near misses bend into the body, never without it', () => {
  const miss = Math.atan2(0.5, 15) / U.DEG;                     // passes 8 cm outside the body at 15 m
  const fire = (o) => {
    play({ ...SNIPER, others: [P('b1', { bot: 2, x: -5, z: 21.3 })], ...o });
    scoped(); aimAt(-5, 1.0, 21.3); G.self.yaw += miss; step(1 / 60); tap();
    return { f: out('fire')[0], e: got('shot')[0] };
  };
  let r = fire({ cfg: { aimAssist: false } });
  assert.deepEqual(r.f.hits, [], 'no assist: a miss');
  r = fire({ cfg: { aimAssist: true } });
  assert.deepEqual(r.f.hits, [], 'mouse and keyboard get no assist');
  play({ ...SNIPER, cfg: { aimAssist: true }, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  G.input.touch = true; scoped(); aimAt(-5, 1.0, 21.3); G.self.yaw += miss; step(1 / 60); tap();
  const f = out('fire')[0], e = got('shot')[0];
  assert.equal(f.hits.length, 1); assert.equal(f.hits[0].id, 'b1'); assert.equal(f.hits[0].zone, 'body', 'a bent shot is never a headshot');
  assert.equal(e.hit.kind, 'player'); near(Math.hypot(e.hit.p[0] + 5, e.hit.p[2] - 21.3), C.BODY_R, 1e-6, 'the tracer ends on the body');
  near(e.o[0] + e.d[0] * e.len, e.hit.p[0], 1e-9, 'and points there');
  // a clear miss stays a miss
  play({ ...SNIPER, cfg: { aimAssist: true }, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  G.input.touch = true; scoped(); aimAt(-5, 1.0, 21.3); G.self.yaw += Math.atan2(0.8, 15) / U.DEG; step(1 / 60); tap();
  assert.deepEqual(out('fire')[0].hits, []);
  // a solid thing still protects
  play({ ...SNIPER, wall: true, cfg: { aimAssist: true }, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  G.input.touch = true; scoped(); G.self.pitch = 12; G.self.yaw = 2.6; step(1 / 60); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'no bending over a wall');
});

test('aim assist: the look slows down on a target, only on touch', () => {
  const turn = (touch, assist, yaw) => {
    play({ cfg: { aimAssist: assist }, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
    G.input.touch = touch; aimAt(-5, 1.0, 21.3); G.self.yaw += yaw; step(2 / 60);
    const before = G.self.yaw; G.input.lookX = 1; step(1 / 60);
    return U.angDiff(G.self.yaw, before);
  };
  near(turn(true, true, 0), 0.6, 1e-9, 'on target');
  const edge = Math.atan2(C.BODY_R, 15) / U.DEG;
  const nearby = turn(true, true, edge + 1.3); assert.ok(nearby > 0.6 && nearby < 1, `fades out around the target (${nearby})`);
  near(turn(true, true, 8), 1, 1e-9, 'away from any target');
  near(turn(false, true, 0), 1, 1e-9, 'not with a mouse');
  near(turn(true, false, 0), 1, 1e-9, 'not when switched off');
});

// ------------------------------------------------------------------------------------------------ gadgets
test('gadgets: energy, aim kind, range clamp, cooldown, optimistic energy', () => {
  play({ x: 0, z: 0, yaw: 90, energy: 3 });
  const s = G.self;
  assert.equal(Client.useGadget('strike'), false); assert.deepEqual(got('toast'), [{ text: 'Airstrike needs 7 energy.', kind: 'warn' }]); assert.equal(out('use').length, 0);
  assert.equal(Client.useGadget('laser'), false); assert.equal(Client.useGadget('constructor'), false);
  s.yaw = 77.77; s.pitch = -3.33;
  assert.equal(Client.useGadget('shield'), true);
  assert.deepEqual(out('use'), [{ t: 'use', g: 'shield', x: 0, z: 0, yaw: 77.8, pitch: -3.3 }]); assert.equal(s.energy, 1, 'spent at once');
  assert.equal(Client.useGadget('shield'), false, 'not twice in the same breath'); assert.equal(s.energy, 1);
  host.snap([P('me', { x: 0, z: 0, energy: 3 })]); assert.equal(s.energy, 1, 'a snapshot from before the spend does not give it back');
  step(0.6); host.snap([P('me', { x: 0, z: 0, energy: 3 })]); assert.equal(s.energy, 1, 'nor half a second later on a slow line');
  host.ev({ k: 'gadget', by: 'me', g: 'shield', dur: 6 }); step(0.3); host.snap([P('me', { x: 0, z: 0, energy: 1 })]); host.snap([P('me', { x: 0, z: 0, energy: 2 })]); assert.equal(s.energy, 2, 'once it has answered the host is believed');
});

test('simple screen: a grenade asked for with none ready tells the HUD, with no note about energy (SPEC 13.14)', () => {
  play({ x: 0, z: 0, yaw: 90, energy: 2 });
  assert.equal(Client.useGadget('nade'), false);
  assert.deepEqual(got('need'), [{ g: 'nade' }]); assert.equal(got('toast').length, 0); assert.equal(out('use').length, 0); assert.equal(G.self.energy, 2);
  G.cfg.controls = 'pro'; step(1.5);
  assert.equal(Client.useGadget('nade'), false);
  assert.deepEqual(got('toast').map((t) => t.text), ['Grenade needs 3 energy.'], 'the pro screen talks about energy'); assert.equal(got('need').length, 1);
});

test('gadgets: spots follow the aim and stop at the gadget range', () => {
  play({ energy: 10 });
  const s = G.self;
  s.pitch = -Math.atan2(EYE, 40) / U.DEG; step(1 / 60); near(s.aim.dist, 40, 1e-6);
  assert.equal(Client.useGadget('nade'), true);
  let u = out('use').pop(); assert.equal(u.g, 'nade'); near(u.x, -20 + GADGETS.nade.range, 0.011, 'clamped to 26 m along the aim'); near(u.z, 21.3, 0.011);
  step(0.5); s.pitch = -Math.atan2(EYE, 12) / U.DEG; step(1 / 60);
  assert.equal(Client.useGadget('flash'), true); u = out('use').pop(); near(u.x, -8, 0.011, 'inside the range: exactly where I aim');
  assert.equal(s.energy, 10 - 3 - 3);
  step(0.5); s.pitch = -Math.atan2(EYE, 40) / U.DEG; G.input.gadget = 'turret'; step(1 / 60);
  assert.equal(out('use').length, 2, 'a turret costs 5 and I have 4'); assert.equal(got('toast').pop().text, 'Turret needs 5 energy.');
  for (const g of ['nade', 'flash']) host.ev({ k: 'gadget', by: 'me', g, from: [-20, 1.4, 21.3], to: [-8, 0, 21.3], dur: 0.8 });
  step(0.3); host.snap([P('me', { x: -20, z: 21.3, energy: 9 })]); step(0.2); G.input.gadget = 'turret'; step(1 / 60);
  u = out('use').pop(); assert.equal(u.g, 'turret'); near(u.x, -20 + GADGETS.turret.range, 0.011, 'driven from G.input.gadget');
  assert.equal(s.energy, 4);
  // the sky is not a spot: throw straight ahead to full range
  play({ energy: 10 }); G.self.pitch = 40; step(1 / 60); assert.equal(G.self.aim.ok, false);
  assert.equal(Client.useGadget('nade'), true); u = out('use').pop(); near(u.x, -20 + 26, 0.011); near(u.z, 21.3, 0.011);
  // a rocket needs no spot
  step(0.5); G.self.yaw = 123.44; G.self.pitch = 7.06; step(1 / 60);
  assert.equal(Client.useGadget('rocket'), true); assert.deepEqual(out('use').pop(), { t: 'use', g: 'rocket', x: -20, z: 21.3, yaw: 123.4, pitch: 7.1 });
  // aiming at a foe drops the spot at their feet
  play({ energy: 10, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] }); step(1 / 60);
  Client.useGadget('nade'); u = out('use').pop(); assert.equal(u.x, -5); assert.equal(u.z, 21.3);
  // spots stay on the range, turrets stand clear of solid things
  play({ wall: true, energy: 10, x: 0, z: 0, yaw: 0 }); step(1 / 60);
  Client.useGadget('turret'); u = out('use').pop(); assert.equal(WALLED.blocked('sim', u.x, u.z, 0.5), false); near(u.z, -3.95 + 0.6, 0.011);
  play({ energy: 10, x: 28, z: 21.3, yaw: 90 }); G.self.pitch = 40; step(1 / 60);
  Client.useGadget('strike'); u = out('use').pop(); near(u.x, 31.65, 0.011, 'kept inside the fence');
  // the top of a low block is not a landing spot: the aim marker and the throw go to the ground beside it
  const LOW = walled([BLOCK]);
  play({ wall: LOW, energy: 10, x: -8.5, z: 0, yaw: 0 }); G.self.pitch = -Math.atan2(EYE - 1.2, 3.4) / U.DEG; step(1 / 60);
  assert.equal(G.self.aim.ok, true); near(G.self.aim.x, -8.5, 1e-6); near(G.self.aim.z, -2.8 + 0.35, 1e-6, 'in front of the block I am looking down on');
  Client.useGadget('nade'); u = out('use').pop(); assert.equal(LOW.blocked('sim', u.x, u.z, 0.3), false); near(u.z, -2.45, 0.011);
});

test('gadgets: not while down, paused or before GO', () => {
  boot({ role: 'solo' }); host.welcome(); host.phase('countdown', { countdown: 4 }); host.snap([P('me', { energy: 10 })]); step(1 / 60);
  assert.equal(Client.useGadget('shield'), false, 'countdown');
  host.phase('play'); G.paused = true; step(1 / 60); assert.equal(Client.useGadget('shield'), false, 'paused'); G.paused = false;
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  assert.equal(Client.useGadget('shield'), false, 'down'); assert.equal(out('use').length, 0); assert.equal(G.self.energy, 10);
});

// ------------------------------------------------------------------------------------------------ the throw by hand
/** Press the grenade button for `sec` and let go (0 = a tap inside one frame), the way Input publishes it. */
function press(g = 'nade', sec = 0) { G.input.gadget = g; G.input.gadgetHold = sec ? g : null; step(sec || 1 / 60); G.input.gadgetHold = null; }
const ops = () => got('prime').map((e) => e.op);
const S_READY = THROW.ready, S_AWAY = THROW.ready + THROW.away, S_OVER = S_AWAY + THROW.after;

test('the grenade button: nothing is thrown at the press; it leaves the hand at the end of the throw, then the blaster comes up', () => {
  play({ energy: 5 });
  const s = G.self, w = gunAt(s.weapon, 1);
  press();
  assert.equal(s.prime.on, true); assert.equal(s.prime.g, 'nade'); assert.equal(out('use').length, 0); assert.equal(s.energy, 5, 'nothing spent yet');
  step(S_AWAY - 0.05); assert.equal(out('use').length, 0);
  step(0.07); assert.equal(out('use').length, 1); assert.equal(out('use')[0].g, 'nade'); assert.equal(s.energy, 2);
  assert.deepEqual(ops(), ['start', 'pin', 'lever', 'throw']); assert.ok(got('prime').every((e) => e.g === 'nade' && e.mine === true));
  G.input.fire = true; step(THROW.after - 0.04); assert.equal(got('shot').length, 0, 'the hand is still empty');
  step(0.08); assert.equal(s.prime.on, false); near(s.drawUntil - T, w.draw, 0.06, 'its own draw'); assert.equal(s.drawDur, w.draw); assert.equal(ops().pop(), 'over');
  step(w.draw - 0.1); assert.equal(got('shot').length, 0); step(0.15); assert.ok(got('shot').length > 0, 'and it fires'); G.input.fire = false;
  assert.equal(out('swap').length, 0, 'the host hears of no swap'); assert.equal(got('swap').length, 0);
});

test('held: it waits, I can walk and look, and Scope, Fire, Reload and Inspect do nothing', () => {
  play({ energy: 5, x: -10, z: 0 });
  const s = G.self; s.ammo[s.weapon] = 5;
  G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(1);
  const x = s.x, z = s.z, yaw = s.yaw;
  Object.assign(G.input, { mz: 1, fire: true, ads: true }); step(1, 1 / 60, () => { G.input.lookX = 0.5; G.input.reload = true; });
  assert.ok(Math.hypot(s.x - x, s.z - z) > 1, 'walks'); assert.ok(Math.abs(U.angDiff(s.yaw, yaw)) > 10, 'looks');
  assert.equal(got('shot').length, 0); assert.equal(got('dry').length, 0); assert.equal(s.ads, 0); assert.equal(s.reloadUntil, 0); assert.equal(out('reload').length, 0);
  assert.equal(Client.fire(), false); assert.equal(Client.reload(), false);
  assert.equal(out('use').length, 0, 'still in the hand'); assert.equal(s.energy, 5);
  Object.assign(G.input, { mz: 0, fire: false, ads: false, gadgetHold: null }); s.pitch = -Math.atan2(EYE, 12) / U.DEG;
  step(THROW.away + 0.03); assert.equal(out('use').length, 1); near(Math.hypot(out('use')[0].x - s.x, out('use')[0].z - s.z), 12, 0.6, 'where I aim as it leaves, not where I aimed at the press');
});

test('none ready: today\'s hint and nothing else, the blaster stays up', () => {
  play({ energy: 2 });
  press('nade', 0.5);
  assert.deepEqual(got('need'), [{ g: 'nade' }]); assert.equal(G.self.prime.on, false); assert.deepEqual(ops(), []); assert.equal(got('toast').length, 0);
  G.cfg.controls = 'pro'; step(1.5); press('flash', 0.1);
  assert.deepEqual(got('toast').map((t) => t.text), ['Flash needs 3 energy.']); assert.equal(G.self.prime.on, false);
  G.input.fire = true; step(0.1); G.input.fire = false; assert.ok(got('shot').length > 0, 'the blaster never left the hand');
});

test('tagged out, match over, paused, page left with a grenade in the hand: not thrown, not spent, hands as before', () => {
  const kill = () => host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  const cases = {
    out: () => { kill(); },
    over: () => { setPhase('end'); G.endAt = T; },
    paused: () => { G.paused = true; },
    away: () => { G.input.gadgetHold = null; bus.emit('away'); },
  };
  for (const role of ['solo', 'guest']) for (const [name, act] of Object.entries(cases)) for (const at of [0.1, 0.4, 2, 'arm']) {
    play({ role, energy: 5 });
    const s = G.self, tag = `${role} ${name} ${at}`;
    G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(at === 'arm' ? 1 : at);
    if (at === 'arm') { G.input.gadgetHold = null; step(0.1); }
    assert.equal(s.prime.on, true, tag);
    act(); G.input.gadgetHold = null;
    step(3); G.paused = false; step(0.5);
    assert.equal(out('use').length, 0, tag + ': nothing thrown'); assert.equal(s.energy, 5, tag + ': nothing spent'); assert.equal(s.prime.on, false, tag);
    assert.deepEqual(ops().filter((o) => o === 'cancel' || o === 'throw'), ['cancel'], tag);
    if (name === 'paused' || name === 'away') { step(1); G.input.fire = true; step(0.2); G.input.fire = false; assert.ok(got('shot').length > 0, tag + ': the blaster is up again'); }
  }
});

test('nothing is left over after a respawn or in the next match', () => {
  play({ energy: 5 });
  const s = G.self;
  G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(0.6);
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false }); step(1);
  host.ev({ k: 'spawn', id: 'me', x: -20, z: 21.3, yaw: 90 }); step(0.5);
  assert.equal(s.prime.on, false, 'a button held all the while primes nothing by itself'); assert.equal(out('use').length, 0);
  G.input.gadgetHold = null; s.energy = 5; press(); step(S_OVER + 0.1); assert.equal(out('use').length, 1, 'the next press works as ever');
  press('nade', 0.4); host.phase('countdown', { countdown: 4, n: 2 }); step(0.1); assert.equal(G.self.prime.on, false);
});

test('a reload that is running stops, as a swap stops it, and the magazine stays as it was', () => {
  play({ energy: 5 });
  const s = G.self; s.ammo[s.weapon] = 5;
  assert.equal(Client.reload(), true); step(0.2); assert.ok(s.reloadUntil > 0);
  press(); assert.equal(s.reloadUntil, 0); assert.equal(s.reloadDur, 0);
  step(S_OVER + 0.5); assert.equal(s.ammo[s.weapon], 5);
  s.ammo[s.weapon] = 0; s.energy = 5; step(0.02); s.reloadUntil = 0; press(); step(0.6); assert.equal(s.reloadUntil, 0, 'an empty magazine does not reload under the grenade');
  step(3); assert.ok(s.ammo[s.weapon] > 0 || s.reloadUntil > 0, 'but once the blaster is up');
});

test('another weapon asked for with the button held: the grenade is put away and that weapon comes up', () => {
  play({ energy: 5 });
  const s = G.self;
  G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(0.9);
  G.input.slot = 1; step(1 / 60); G.input.slot = null;
  assert.equal(s.prime.on, false); assert.equal(s.weapon, s.slots[1]); assert.equal(out('swap').length, 1); assert.equal(ops().pop(), 'cancel');
  G.input.gadgetHold = null; step(2); assert.equal(out('use').length, 0); assert.equal(s.energy, 5);
  // the one that was in hand before: just put the grenade away
  G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(0.9);
  G.input.slot = 1; step(1 / 60); G.input.slot = null; G.input.gadgetHold = null;
  assert.equal(s.prime.on, false); assert.equal(s.weapon, s.slots[1]); assert.equal(out('swap').length, 1, 'no second swap'); near(s.drawUntil, T + s.drawDur, 0.02); step(2); assert.equal(out('use').length, 0);
});

test('another weapon asked for after a short tap: put away until the arm sets off; from then on the throw goes through first', () => {
  play({ energy: 5 });
  let s = G.self, first = s.weapon;
  press(); step(0.2); G.input.swap = true; step(1 / 60); G.input.swap = false;                       // the ring is still on
  assert.equal(s.prime.on, false); assert.equal(s.weapon, s.slots[1]); assert.equal(ops().pop(), 'cancel'); step(2); assert.equal(out('use').length, 0); assert.equal(s.energy, 5);
  play({ energy: 5 }); s = G.self; first = s.weapon;
  press(); step(S_READY + 0.05); G.input.swap = true; step(1 / 60); G.input.swap = false;
  assert.equal(s.weapon, first); assert.equal(s.prime.on, true);
  step(THROW.away); assert.equal(out('use').length, 1); assert.equal(s.weapon, s.slots[1]); assert.equal(s.prime.on, false);
  // and with the grenade already gone the empty hand makes way at once
  play({ energy: 5 }); press(); step(S_AWAY + 0.05); assert.equal(G.self.prime.out, true);
  G.input.slot = 2; step(1 / 60); G.input.slot = null; assert.equal(G.self.weapon, G.self.blade); assert.equal(G.self.prime.on, false);
});

test('two quick taps are one grenade; pressed again once it is away, the next one follows', () => {
  play({ energy: 10 });
  press(); step(0.1); press(); step(S_AWAY - 0.05); assert.equal(out('use').length, 1);
  assert.equal(G.self.prime.out, true); press(); assert.equal(G.self.prime.out, false); assert.equal(G.self.prime.on, true);
  step(S_OVER + 0.2); assert.equal(out('use').length, 2);
});

test('the blade in hand: its heavy swing stays down while a grenade is up, and a swing on its way is dropped', () => {
  play({ energy: 5, x: 0, z: 0, others: [P('b1', { bot: 1, x: 1, z: 0 })] });
  Client.swap(2); step(1);
  G.input.ads = true; step(0.05); assert.equal(got('swing').length, 1); G.input.ads = false;
  press('nade', 1); assert.equal(out('swing').length, 0, 'the heavy swing never lands');
  G.input.gadgetHold = 'nade'; G.input.ads = true; G.input.fire = true; step(0.5); G.input.ads = false; G.input.fire = false; step(0.2); assert.equal(got('swing').length, 1);
  assert.equal(G.self.prime.on, true); G.input.gadgetHold = null; step(3); assert.equal(out('use').length, 1);
  G.input.fire = true; step(0.1); G.input.fire = false; assert.ok(got('swing').length > 1, 'the blade cuts again');
});

test('a flash goes by the same hands; gear that is placed or called is there at the press, as before', () => {
  play({ energy: 10, cfg: { controls: 'pro' } });
  press('flash'); assert.equal(out('use').length, 0); assert.equal(G.self.prime.g, 'flash');
  G.input.gadget = 'shield'; step(1 / 60); assert.equal(out('use').length, 0, 'both hands are busy');
  step(S_AWAY + 0.05); assert.deepEqual(out('use').map((m) => m.g), ['flash']); step(2);
  press('shield'); assert.equal(out('use').length, 2); assert.equal(G.self.prime.on, false);
});

test('my own grenade is in the air the moment it leaves the hand, and the host\'s word for it starts no second one', () => {
  const ev = (by) => ({ k: 'gadget', by, g: 'nade', from: [-20, 1.4, 21.3], to: [-8, 0, 21.3], dur: 0.8 });
  play({ role: 'guest', energy: 10, others: [P('b1', { bot: 1, x: 10, z: 0 })] });
  press(); step(S_AWAY + 0.01); let u = out('use')[0], g = got('gadget');
  assert.equal(g.length, 1, 'nobody was asked first'); assert.equal(g[0].mine, true); assert.equal(g[0].by, 'me'); assert.equal(g[0].g, 'nade'); assert.equal(g[0].dur, GADGETS.nade.flight);
  assert.deepEqual(g[0].to, [u.x, 0, u.z], 'where I aimed, as it was sent'); near(g[0].from[1], EYE - 0.2, 0.01, 'nobody draws the hand: from the thrower'); near(g[0].from[0], G.self.x, 1e-6);
  assert.deepEqual(got('say').map((e) => e.line).filter((l) => l === 'nade_out').length, 1);
  step(0.6); host.ev(ev('me')); assert.equal(got('gadget').length, 1, 'late or not, it is the same grenade'); assert.equal(got('say').filter((e) => e.line === 'nade_out').length, 1);
  host.ev(ev('me')); assert.equal(got('gadget').length, 2, 'one I did not see leave my hand is drawn as the host says'); assert.deepEqual(got('gadget')[1].from, [-20, 1.4, 21.3]);
  // the hand is drawn: it starts there
  let asked = 0; ctx.mods.Viewmodel = { thrownFrom: (o, turn) => { asked++; o[0] = -19.5; o[1] = 1.9; o[2] = 21.0; turn[0] = 0.6; turn[3] = 0.8; return true; } };
  try {
    step(2); log.length = 0; press(); step(S_AWAY + 0.05); host.ev(ev('b1'), ev('me'));
    assert.deepEqual(got('gadget').map((e) => e.from), [[-19.5, 1.9, 21.0], [-20, 1.4, 21.3]]); assert.equal(asked, 1, 'asked once, as it leaves');
    assert.deepEqual(got('gadget').map((e) => e.turn), [[0.6, 0, 0, 0.8], undefined], 'tilted as the hand had it');
    step(2); log.length = 0; Client.useGadget('nade'); assert.equal(got('gadget').length, 0); host.ev(ev('me')); assert.deepEqual(got('gadget')[0].from, [-20, 1.4, 21.3], 'one that no hand threw'); assert.equal(asked, 1);
  } finally { delete ctx.mods.Viewmodel; }
});

test('a slow line: what a throw cost stays spent until the host has answered, so no hand throws a grenade there is not', () => {
  const ev = { k: 'gadget', by: 'me', g: 'nade', from: [-20, 1.4, 21.3], to: [-8, 0, 21.3], dur: 0.8 }, old = () => host.snap([P('me', { x: -20, z: 21.3, energy: 3 })]);
  play({ role: 'guest', energy: 3 });
  const s = G.self;
  press(); step(S_AWAY + 0.02); assert.equal(s.energy, 0);
  step(1.6, 1 / 60, old); assert.equal(s.energy, 0, 'the host has not heard of it yet');
  press(); step(S_OVER); assert.equal(out('use').length, 1); assert.equal(ops().filter((o) => o === 'start').length, 1, 'no second one is taken up'); assert.deepEqual(got('need').pop(), { g: 'nade' });
  host.ev(ev); step(0.4); host.snap([P('me', { x: -20, z: 21.3, energy: 1 })]); assert.equal(s.energy, 1, 'answered: the host counts again');
  // refused, or lost: it comes back by itself
  s.energy = 3; press(); step(S_AWAY + 0.02); assert.equal(out('use').length, 2); step(3.2); old(); assert.equal(s.energy, 3);
});

test('the energy is gone by the time the button is let go: the grenade is put away, nothing leaves the hand', () => {
  play({ energy: 3 });
  const s = G.self;
  G.input.gadget = 'nade'; G.input.gadgetHold = 'nade'; step(1); s.energy = 1; G.input.gadgetHold = null; step(1);
  assert.deepEqual(ops(), ['start', 'pin', 'cancel']); assert.equal(out('use').length, 0); assert.equal(got('gadget').length, 0); assert.equal(s.prime.on, false); assert.equal(s.energy, 1);
  play({ energy: 3 }); press(); step(S_AWAY - 0.05); G.self.energy = 1; step(0.1);              // in the last moment
  assert.equal(ops().pop(), 'cancel'); assert.equal(ops().includes('throw'), false); assert.equal(got('gadget').length, 0);
});

// ------------------------------------------------------------------------------------------------ host events -> bus
test('damage: vitals, direction, hit marker for my shots', () => {
  play({ x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, name: 'Viper', x: 3, z: 0 }), P('b2', { bot: 1, x: 0, z: 3, hp: 40, shield: 20 })] });
  const s = G.self;
  host.ev({ k: 'dmg', to: 'me', by: 'b1', amt: 11, src: 'pulse', zone: 'body', hp: 89, absorbed: 0 });
  assert.equal(s.hp, 89); assert.equal(s.lastDamageAt, T); near(s.lastDamageYaw, 90, 1e-9, 'the attacker stands to the east');
  assert.deepEqual(got('damage'), [{ to: 'me', by: 'b1', amt: 11, src: 'pulse', zone: 'body', hp: 89, absorbed: 0, me: true, mine: false, fromYaw: 90 }]);
  assert.deepEqual(got('hitconfirm'), []); assert.deepEqual(rumbles, [45]);
  log.length = 0;
  host.ev({ k: 'dmg', to: 'b2', by: 'me', amt: 18, src: 'longshot', zone: 'head', hp: 22, absorbed: 20 });
  const b2 = G.players.get('b2');
  assert.equal(b2.hp, 22); assert.equal(b2.shield, 0); assert.equal(b2.lastHurt, T);
  assert.deepEqual(got('damage'), [{ to: 'b2', by: 'me', amt: 18, src: 'longshot', zone: 'head', hp: 22, absorbed: 20, me: false, mine: true, fromYaw: 0 }]);
  assert.deepEqual(got('hitconfirm'), [{ to: 'b2', zone: 'head', dmg: 20, kill: false, head: true }]);
  log.length = 0;
  host.ev({ k: 'dmg', to: 'b2', by: 'me', amt: 22, src: 'turret', zone: 'body', hp: 0, absorbed: 0 });
  assert.deepEqual(got('hitconfirm'), [{ to: 'b2', zone: 'body', dmg: 22, kill: true, head: false }], 'gadget hits confirm too');
  log.length = 0;
  host.ev({ k: 'dmg', to: 'b1', by: 'b2', amt: 5, src: 'volt', zone: 'body', hp: 95, absorbed: 0 });
  assert.equal(got('damage')[0].me, false); assert.equal(got('damage')[0].mine, false); near(got('damage')[0].fromYaw, U.bearing(3, 0, 0, 3), 1e-9); assert.deepEqual(got('hitconfirm'), []);
});

test('damage direction points at the blast or the turret, not at its owner', () => {
  const ents = { turrets: [{ id: 't1', owner: 'b1', team: 0, x: 0, z: -3, yaw: 0, hp: 90 }], drops: [], zone: null, wave: null };
  play({ x: 0, z: 0, yaw: 0, ents, others: [P('b1', { bot: 2, x: 3, z: 0 })] });
  host.ev({ k: 'dmg', to: 'me', by: 'b1', amt: 6, src: 'turret', zone: 'body', hp: 94, absorbed: 0 });
  near(G.self.lastDamageYaw, 0, 1e-9, 'the turret is north of me');
  host.ev({ k: 'boom', kind: 'nade', p: [0, 0, 4], r: 6.5 }, { k: 'dmg', to: 'me', by: 'b1', amt: 40, src: 'nade', zone: 'body', hp: 54, absorbed: 0 });
  near(G.self.lastDamageYaw, 180, 1e-9, 'the grenade went off to the south');
  assert.deepEqual(got('boom'), [{ kind: 'nade', p: [0, 0, 4], r: 6.5 }]); assert.deepEqual(rumbles, [45, 90]);
  host.ev({ k: 'boom', kind: 'nade', p: [-2, 0, 0], r: 6.5 }, { k: 'dmg', to: 'me', by: 'me', amt: 20, src: 'nade', zone: 'body', hp: 34, absorbed: 0 });
  near(G.self.lastDamageYaw, 270, 1e-9); const d = got('damage').pop(); assert.equal(d.me, true); assert.equal(d.mine, true); assert.equal(got('hitconfirm').length, 0, 'hurting myself is no hit marker');
});

test('kill: I go down, the feed gets names, respawn is timed', () => {
  play({ others: [P('b1', { bot: 2, name: 'Viper', x: -5, z: 21.3 })] });
  const s = G.self;
  G.input.ads = true; step(0.3); s.ammo.pulse = 9; Client.reload(); log.length = 0;
  host.ev({ k: 'dmg', to: 'me', by: 'b1', amt: 100, src: 'longshot', zone: 'head', hp: 0, absorbed: 0 }, { k: 'kill', by: 'b1', to: 'me', src: 'longshot', head: true, streak: 3, assists: ['b2'], first: true });
  assert.equal(s.alive, false); assert.equal(s.hp, 0); assert.equal(s.killedBy, 'Viper'); near(s.respawnAt, T + RULES.respawn, 1e-9); assert.equal(s.reloadUntil, 0);
  assert.deepEqual(got('kill'), [{ by: 'b1', to: 'me', src: 'longshot', head: true, streak: 3, assists: ['b2'], first: true, mine: false, me: true, byName: 'Viper', toName: 'Ada' }]);
  assert.deepEqual(got('streak'), [], 'not my streak'); assert.deepEqual(got('hitconfirm'), []);
  const mine = G.players.get('me'); step(1 / 60); assert.equal(mine.alive, false); assert.equal(mine.hp, 0); assert.equal(mine.diedAt, T - 1 / 60);
  assert.equal(s.adsOn, false); G.input.fire = true; step(0.5); assert.equal(out('fire').length, 0, 'no shooting while down');
  // own grenade
  play();
  host.ev({ k: 'kill', by: 'me', to: 'me', src: 'nade', head: false, streak: 0, assists: [], first: false });
  assert.equal(G.self.killedBy, 'your own grenade'); assert.deepEqual(got('hitconfirm'), []); assert.equal(got('kill')[0].mine, true); assert.equal(got('kill')[0].me, true);
  // a turret whose owner is gone
  play();
  host.ev({ k: 'kill', by: null, to: 'me', src: 'turret', head: false, streak: 0, assists: [], first: false });
  assert.equal(G.self.killedBy, 'Turret'); assert.equal(got('kill')[0].by, null); assert.equal(got('kill')[0].byName, 'Turret');
});

test('kill: my tags confirm, streak milestones show, a headshot is called', () => {
  play({ others: [P('b1', { bot: 2, name: 'Viper', x: -5, z: 21.3 }), P('b2', { bot: 1, name: 'Mako', x: 5, z: 21.3 })] });
  host.ev({ k: 'dmg', to: 'b1', by: 'me', amt: 11, src: 'pulse', zone: 'body', hp: 0, absorbed: 0 }, { k: 'kill', by: 'me', to: 'b1', src: 'pulse', head: false, streak: 1, assists: [], first: true });
  assert.deepEqual(got('hitconfirm'), [{ to: 'b1', zone: 'body', dmg: 11, kill: true, head: false }], 'one marker for the final hit');
  const k = got('kill')[0]; assert.equal(k.mine, true); assert.equal(k.me, false); assert.equal(k.byName, 'Ada'); assert.equal(k.toName, 'Viper'); assert.equal(k.first, true);
  const b1 = G.players.get('b1'); assert.equal(b1.alive, false); assert.equal(b1.hp, 0); assert.equal(b1.diedAt, T);
  assert.deepEqual(got('streak'), []); assert.deepEqual(got('say'), []);
  log.length = 0;
  host.ev({ k: 'kill', by: 'me', to: 'b2', src: 'longshot', head: true, streak: 2, assists: [], first: false });
  assert.deepEqual(got('hitconfirm'), [{ to: 'b2', zone: 'head', dmg: 0, kill: true, head: true }], 'a kill without its damage event still confirms');
  assert.deepEqual(got('streak'), [{ n: 2, label: 'Double Tag', line: 'double' }]); assert.deepEqual(got('say'), [], 'the streak line is the host\'s to call');
  log.length = 0;
  host.ev({ k: 'kill', by: 'me', to: 'b2', src: 'longshot', head: true, streak: 4, assists: [], first: false });
  assert.deepEqual(got('say'), [{ line: 'headshot', text: 'Headshot!' }]); assert.deepEqual(got('streak'), []);
  log.length = 0; step(2);
  host.ev({ k: 'kill', by: 'me', to: 'b2', src: 'longshot', head: true, streak: 6, assists: [], first: false }, { k: 'say', line: 'payback', to: 'me' });
  assert.deepEqual(got('say').map((x) => x.line), ['payback'], 'the host line wins over the headshot call');
  log.length = 0;
  host.ev({ k: 'kill', by: 'b2', to: 'b1', src: 'volt', head: true, streak: 5, assists: [], first: false });
  assert.deepEqual(got('streak'), []); assert.deepEqual(got('hitconfirm'), []); assert.deepEqual(got('say'), [], 'other players\' streaks are not mine');
});

test('spawn: I am placed, healed and reloaded; others appear where they spawn', () => {
  play({ wall: true, others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  const s = G.self;
  hold(0.5); host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  step(1); log.length = 0;
  host.ev({ k: 'spawn', id: 'me', x: 29.5, z: 15, yaw: 270 });
  assert.equal(s.alive, true); assert.equal(s.hp, 100); assert.equal(s.x, 29.5); assert.equal(s.z, 15); assert.equal(s.yaw, 270); assert.equal(s.pitch, 0);
  assert.equal(s.ammo.pulse, 30); assert.equal(s.ammo.scatter, 6); assert.equal(s.guard, false); assert.equal(s.killedBy, null); assert.equal(s.respawnAt, 0);
  assert.equal(s.kickPitch, 0); assert.equal(s.reloadUntil, 0);
  assert.deepEqual(got('spawn'), [{ id: 'me', x: 29.5, z: 15, yaw: 270, me: true }]);
  host.ev({ k: 'spawn', id: 'b1', x: 0, z: 20.5, yaw: 0 });
  const b1 = G.players.get('b1');
  assert.equal(b1.rx, 0); assert.equal(b1.rz, 20.5); assert.equal(b1.spawnedAt, T); assert.equal(b1.alive, true); assert.deepEqual(got('spawn')[1], { id: 'b1', x: 0, z: 20.5, yaw: 0, me: false });
  step(0.3); assert.equal(b1.rx, 0, 'no slide from the old position');
  host.ev({ k: 'spawn', id: 'me', x: 0, z: -5.2, yaw: 0 });
  assert.equal(WALLED.blocked('sim', s.x, s.z, C.MOVE_R - 0.01), false, 'a spawn inside something solid is pushed out');
});

test('other players: shots, reloads and swaps become bus events; my own echoes are ignored', () => {
  // on the open range a miss ends in the air: a tracer of the host's length with no impact
  play({ x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 3, z: 0 })] });
  host.ev({ k: 'shot', by: 'b1', w: 'pulse', o: [3, EYE, 0], d: [0, 0, -1], len: 3.95, n: 1, hits: [] });
  assert.deepEqual([got('shot')[0].hit, got('shot')[0].len], [null, 3.95]);
  play({ wall: true, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 3, z: 0 }), P('b2', { bot: 1, x: -3, z: 2 })] });
  host.ev({ k: 'shot', by: 'me', w: 'pulse', o: [0, EYE, 0], d: [0, 0, -1], len: 3.95, n: 1, hits: [] }, { k: 'reload', by: 'me', w: 'pulse' }, { k: 'swap', by: 'me', w: 'scatter' });
  assert.equal(log.length, 0, 'my own shot, reload and swap were shown when I did them'); assert.equal(G.players.get('me').lastShot, T);
  // a miss into the test wall north of the centre
  host.ev({ k: 'shot', by: 'b1', w: 'pulse', o: [3, EYE, 0], d: [0, 0, -1], len: 3.95, n: 1, hits: [] });
  let e = got('shot')[0];
  assert.deepEqual({ by: e.by, w: e.w, pellet: e.pellet, mine: e.mine }, { by: 'b1', w: 'pulse', pellet: 0, mine: false }); assert.deepEqual(e.o, [3, EYE, 0]);
  near(e.len, 3.95, 1e-9); assert.equal(e.hit.kind, 'world'); assert.deepEqual(e.hit.n, [0, 0, 1]); near(e.hit.p[2], -3.95, 1e-9); assert.equal(G.players.get('b1').lastShot, T);
  log.length = 0;
  // a hit on me, with the impact point from the host
  host.ev({ k: 'shot', by: 'b1', w: 'longshot', o: [3, EYE, 0], d: [-1, 0, 0], len: 3, n: 1, hits: [{ id: 'me', zone: 'head', p: [0.2, 1.6, 0] }] });
  e = got('shot')[0];
  assert.equal(e.hit.kind, 'player'); assert.equal(e.hit.id, 'me'); assert.equal(e.hit.zone, 'head'); assert.deepEqual(e.hit.p, [0.2, 1.6, 0]); near(e.len, Math.hypot(2.8, EYE - 1.6), 1e-9);
  near(e.o[0] + e.d[0] * e.len, 0.2, 1e-9, 'the tracer ends on the impact');
  log.length = 0;
  // a blast: two pellets hit, six scatter into the world
  host.ev({ k: 'shot', by: 'b2', w: 'scatter', o: [-3, EYE, 2], d: [1, 0, 0], len: 20, n: 8, hits: [{ id: 'me', zone: 'body', p: [-0.4, 1.2, 0.1] }, { turret: 't9', zone: null, p: [1, 0.7, 2] }] });
  const blast = got('shot');
  assert.equal(blast.length, 8); assert.deepEqual(blast.map((x) => x.pellet), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(blast[0].hit.kind, 'player'); assert.equal(blast[1].hit.kind, 'turret'); assert.equal(blast[1].hit.id, 't9'); assert.equal(blast[1].hit.zone, null);
  for (const x of blast.slice(2)) { assert.ok(offOf(x.d, 90, 0).off <= WEAPONS.scatter.spreadHip + 1e-6); assert.ok(x.len <= WEAPONS.scatter.range + 1e-9); near(Math.hypot(...x.d), 1, 1e-9); }
  log.length = 0;
  host.ev({ k: 'reload', by: 'b1', w: 'volt' }, { k: 'swap', by: 'b1', w: 'scatter' }, { k: 'swap', by: 'b1', w: 'banana' }, { k: 'shot', by: 'b1', w: 'banana', o: [0, 0, 0], d: [1, 0, 0] }, { k: 'shot', by: 'b1', w: 'pulse', o: 'x', d: [1, 0, 0] });
  assert.deepEqual(got('reload'), [{ by: 'b1', w: 'volt', dur: WEAPONS.volt.reload, mine: false }]); assert.deepEqual(got('swap'), [{ by: 'b1', w: 'scatter', from: 'pulse', draw: WEAPONS.scatter.draw, mine: false }]);
  assert.equal(G.players.get('b1').w, 'scatter'); assert.equal(got('shot').length, 0, 'malformed shots are dropped');
});

test('gadgets, blasts, turrets, drops, zones, waves pass through with my flags', () => {
  play({ mode: 'zone', team: 2, others: [P('a', { team: 1, x: 5, z: 21.3 })] });
  const s = G.self;
  host.ev({ k: 'gadget', by: 'me', g: 'nade', from: [0, 1.4, 0], to: [10, 0, 0], dur: 0.8 }, { k: 'gadget', by: 'a', g: 'rocket', from: [0, 1.4, 0], d: [1, 0, 0], speed: 30, maxT: 2.3 }, { k: 'gadget', by: 'a', g: 'nuke' });
  assert.deepEqual(got('gadget'), [{ by: 'me', g: 'nade', from: [0, 1.4, 0], to: [10, 0, 0], dur: 0.8, d: null, speed: null, maxT: null, mine: true },
    { by: 'a', g: 'rocket', from: [0, 1.4, 0], to: null, dur: null, d: [1, 0, 0], speed: 30, maxT: 2.3, mine: false }]);
  host.ev({ k: 'boom', kind: 'rocket', p: [1, 2, 3], r: 4.5 }, { k: 'boom', kind: 'flash' });
  assert.deepEqual(got('boom'), [{ kind: 'rocket', p: [1, 2, 3], r: 4.5 }]);
  host.ev({ k: 'blind', id: 'me', dur: 2.8 }, { k: 'blind', id: 'a', dur: 1.4 });
  near(s.blindUntil, T + 2.8, 1e-9); assert.deepEqual(got('blind'), [{ id: 'me', dur: 2.8, me: true }, { id: 'a', dur: 1.4, me: false }]);
  host.ev({ k: 'turret', op: 'fire', id: 't1', to: [1, 1, 1], hit: 'a' }, { k: 'turret', op: 'expire', id: 't1' });
  assert.deepEqual(got('turret'), [{ op: 'fire', id: 't1', to: [1, 1, 1], hit: 'a' }, { op: 'expire', id: 't1', to: null, hit: null }]);
  host.ev({ k: 'drop', op: 'call', id: 'd1', kind: 'overcharge', x: 0, z: 12, eta: 6 }, { k: 'drop', op: 'pick', id: 'd1', kind: 'overcharge', x: 0, z: 12, by: 'me' }, { k: 'drop', op: 'pick', id: 'd2', kind: 'health', x: 0, z: -12, by: 'a' });
  assert.deepEqual(got('drop'), [{ op: 'call', id: 'd1', kind: 'overcharge', x: 0, z: 12, eta: 6, by: null, me: false }, { op: 'pick', id: 'd1', kind: 'overcharge', x: 0, z: 12, eta: 0, by: 'me', me: true }, { op: 'pick', id: 'd2', kind: 'health', x: 0, z: -12, eta: 0, by: 'a', me: false }]);
  assert.equal(s.overcharge, C.DROPS.overcharge.dur, 'my overcharge starts with the pickup');
  host.ev({ k: 'zone', op: 'cap', team: 2, x: 0, z: 0 }, { k: 'zone', op: 'lost', team: 1, x: 0, z: 0 }, { k: 'zone', op: 'move', team: 0, x: 11.5, z: 11.5 });
  assert.deepEqual(got('zone'), [{ op: 'cap', team: 2, x: 0, z: 0, mine: true }, { op: 'lost', team: 1, x: 0, z: 0, mine: false }, { op: 'move', team: 0, x: 11.5, z: 11.5, mine: false }]);
  host.ev({ k: 'wave', n: 3, count: 7 }); assert.deepEqual(got('wave'), [{ n: 3, count: 7, boss: null }]);
  host.ev({ k: 'energy', id: 'me', amt: 2, why: 'tag' }, { k: 'energy', id: 'a', amt: 2, why: 'tag' }, { k: 'energy', id: 'me', amt: 50, why: 'drop' });
  assert.deepEqual(got('energy'), [{ amt: 2, why: 'tag' }, { amt: 50, why: 'drop' }]);
  assert.equal(s.energy, 3, 'the event is the news; the count comes with the snapshot');
  host.snap([P('me', { x: -20, z: 21.3, team: 2, energy: 9 }), P('a', { team: 1, x: 5, z: 21.3 })]); assert.equal(s.energy, 9);
});

test('announcer and toasts reach the right ears', () => {
  play({ mode: 'team', team: 2, others: [P('a', { team: 1 })] });
  host.ev({ k: 'say', line: 'first', to: null }, { k: 'say', line: 'lead_taken', to: 't2' }, { k: 'say', line: 'lead_lost', to: 't1' }, { k: 'say', line: 'double', to: 'a' }, { k: 'say', line: 'triple', to: 'me' }, { k: 'say', line: 'gibberish', to: null }, { k: 'say', line: 'toString' });
  assert.deepEqual(got('say'), [{ line: 'first', text: 'First tag!' }, { line: 'lead_taken', text: 'You have the lead.' }, { line: 'triple', text: 'Triple tag!' }]);
  host.ev({ k: 'say', line: 'first', to: null }); assert.equal(got('say').length, 3, 'the same line twice in a second is said once');
  step(1.1); host.ev({ k: 'say', line: 'first' }); assert.equal(got('say').length, 4);
  host.ev({ k: 'toast', text: 'Supply drop landed.', to: null }, { k: 'toast', text: 'For Ember only', to: 't1' }, { k: 'toast', text: 'Frost only', to: 't2' }, { k: 'toast', text: 'Just you', to: 'me' }, { k: 'toast', text: 7 });
  assert.deepEqual(got('toast').map((x) => x.text), ['Supply drop landed.', 'Frost only', 'Just you']); assert.equal(got('toast')[0].kind, 'info');
});

test('"Supply drop inbound" is for those who play: nobody hears it who is out of a one-life round, or waits for the next one', () => {
  const said = (lives, alive) => { play({ mode: 'team', lives, team: 2, others: [P('a', { team: 1 })] }); G.set.lives = lives; G.self.alive = alive; host.ev({ k: 'say', line: 'drop', to: null }); return got('say').length; };
  assert.equal(said(1, true), 1); assert.equal(said(1, false), 0); assert.equal(said(0, false), 1, 'with respawn he is back in a moment');
});

test('match events are ignored outside a match, announcer lines are not', () => {
  boot({ role: 'guest' }); host.welcome(); host.lobby();
  host.ev({ k: 'kill', by: 'x', to: 'me', src: 'pulse' }, { k: 'spawn', id: 'me', x: 5, z: 5, yaw: 0 }, { k: 'dmg', to: 'me', by: 'x', amt: 50, hp: 50 }, { k: 'say', line: 'drop', to: null }, { k: 'toast', text: 'Bo joined.', to: null });
  assert.equal(G.self.alive, true); assert.equal(G.self.hp, 100); assert.equal(G.self.x, 0);
  assert.deepEqual(log.filter((e) => e.name !== 'phase').map((e) => e.name), ['say', 'toast']);
  host.snap([P('me', { x: 9 })]); assert.equal(G.players.size, 0, 'snapshots outside a match are ignored');
});

// ------------------------------------------------------------------------------------------------ interpolation
/** A bot walking east at `speed`; snapshots every fourth frame like a 15 Hz host on a 60 fps loop. */
function walk(sec, speed, o = {}) {
  let hostT = 0; const trace = [], x0 = o.x0 === undefined ? -10 : o.x0;
  step(sec, 1 / 60, (i) => {
    hostT += 1 / 60;
    if (i % 4 === 0 && !(o.stall && hostT > o.stall[0] && hostT < o.stall[1])) host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: x0 + speed * hostT, z: 5, yaw: (350 + 20 * hostT) % 360, pitch: -10 + 5 * hostT })]);
    const v = G.players.get('b1'); if (v) trace.push({ t: hostT, rx: v.rx, ryaw: v.ryaw, rpitch: v.rpitch, speed: v.speed });
  });
  return trace;
}

test('interpolation: remote players are drawn about 120 ms in the past, smoothly', () => {
  play();
  const trace = walk(3, 3);
  const steady = trace.filter((p) => p.t > 1);
  for (let i = 1; i < steady.length; i++) {
    const a = steady[i - 1], b = steady[i], dx = b.rx - a.rx;
    assert.ok(dx > 0.03 && dx < 0.07, `even steps of about 5 cm per frame (${dx})`);
    const lag = (-10 + 3 * (b.t - 1 / 60) - b.rx) / 3;      // b.rx was computed before this frame's host time advanced the sample
    assert.ok(lag > 0.09 && lag < 0.16, `drawn about 120 ms behind (${lag})`);
  }
  near(steady[steady.length - 1].speed, 3, 0.15, 'speed estimate');
  const pitchLag = steady.map((p) => (-10 + 5 * (p.t - 1 / 60) - p.rpitch) / 5); assert.ok(pitchLag.every((l) => l > 0.09 && l < 0.16), 'pitch too');
});

test('interpolation: yaw takes the short way round, a stall holds instead of running away', () => {
  play();
  const trace = walk(2, 3);
  for (const p of trace) assert.ok(p.ryaw >= 349.9 || p.ryaw <= 30.1, `yaw stays on the short arc through north (${p.ryaw})`);
  assert.ok(trace.some((p) => p.ryaw > 350) && trace.some((p) => p.ryaw < 20), 'and really crossed north');
  play();
  const stalled = walk(3, 3, { stall: [1, 2] });
  const during = stalled.filter((p) => p.t > 1.4 && p.t < 1.95);
  const frozen = during[0].rx;
  for (const p of during) near(p.rx, frozen, 1e-9, 'held while no snapshots arrive');
  assert.ok(frozen < -10 + 3 * 1.0 + 0.31, `at most 100 ms of carry-on (${frozen})`); assert.ok(during[during.length - 1].speed < 0.1, 'and the walk cycle stops');
  const after = stalled.filter((p) => p.t > 2.5); near(after[after.length - 1].speed, 3, 0.2, 'recovers when they resume');
});

test('interpolation: teleports and respawns snap instead of sliding across the range', () => {
  play();
  walk(1, 3);
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 25, z: -15 })]);
  const v = G.players.get('b1');
  assert.equal(v.rx, 25); assert.equal(v.rz, -15); step(0.2); assert.equal(v.rx, 25, 'stays there');
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 25, z: -15, alive: false, hp: 0 })]);
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 20, z: -15, alive: true })]);
  assert.equal(v.rx, 20, 'revived somewhere else: no slide'); step(0.1); assert.equal(v.speed, 0);
});

// ------------------------------------------------------------------------------------------------ hosts that say when (SPEC 6.1)
/** One snapshot from a host that says what time it is in the match (at, ms) and when everybody stood where they stood. */
function stamped(at, others, o = {}) {
  Client.onMessage({ t: 'snap', at, left: 200, players: [P('me', { x: -20, z: 21.3, ...o.me }), ...others], ents: NO_ENTS(), score: { 1: 0, 2: 0 } });
}
/** What a newer snapshot has overtaken on a bad line (net/lane.js marks it). */
const lateEv = (...e) => { const m = { t: 'ev', e }; Object.defineProperty(m, 'old', { value: true }); Client.onMessage(m); };

test('stamped poses: played back by when they were true, not by when they came; the delay follows the line', () => {
  play();
  const jitter = [0, 0.03, 0.012, 0.028, 0.004, 0.02], due = [], seen = []; let t = 0, n = 0;
  step(6, 1 / 60, (i) => {
    t += 1 / 60;
    if (i % 4 === 0) { const hostT = Math.round(t * 1000); due.push({ at: t + jitter[n++ % jitter.length], hostT, x: -10 + 2 * hostT / 1000 }); }
    while (due.length && due[0].at <= t) { const d = due.shift(); stamped(d.hostT + 5000, [P('b1', { bot: 2, x: d.x, z: 5, at: d.hostT + 5000 })]); }
    const v = G.players.get('b1'); if (v && t > 3) seen.push(v.rx);
  });
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1] - 2 / 60) < 0.004, `even steps however the news comes in (${seen[i] - seen[i - 1]})`);
  const lag = t - (seen[seen.length - 1] + 10) / 2;
  assert.ok(lag > 0.05 && lag < 0.14, `no later than this line needs (${lag})`);
});

test('a claim says which moment it was aimed at: the one the target is drawn at', () => {
  play({ x: 0, z: 10, yaw: 0 });
  let t = 5;
  step(1, 1 / 60, (i) => { t += 1 / 60; if (i % 4 === 0) stamped(Math.round(t * 1000), [P('b1', { bot: 2, x: 0, z: 0, at: Math.round(t * 1000) })], { me: { x: 0, z: 10 } }); });
  aimAt(0, 1.1, 0); sent.length = 0; tap();
  const c = out('fire')[0].hits[0];
  assert.equal(c.id, 'b1'); assert.ok(Number.isInteger(c.at), 'whole milliseconds of the match');
  assert.ok(t * 1000 - c.at > 40 && t * 1000 - c.at < 200, `a little in the past (${t * 1000 - c.at} ms)`);
  play({ x: 0, z: 10, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: 0 })] });
  step(0.3); aimAt(0, 1.1, 0); sent.length = 0; tap();
  assert.deepEqual(Object.keys(out('fire')[0].hits[0]).sort(), ['dist', 'id', 'zone'], 'a host that does not say the time is not told one');
});

test('a paused practice match: people go on from where they stood, as evenly as before', () => {
  play({ role: 'solo' }); let t = 5, x = null, most = 0, worst = 0;
  const walk = (secs) => step(secs, 1 / 60, (i) => {
    t += 1 / 60; if (i % 4 === 0) { const at = Math.round(t * 1000); stamped(at, [P('b1', { bot: 2, x: 2 * (t - 5), z: 5, at })]); }
    const v = G.players.get('b1'); if (v && t > 7) { if (x !== null) most = Math.max(most, Math.abs(v.rx - x)); x = v.rx; worst = Math.max(worst, 2 * (t - 5) - v.rx); }
  });
  walk(4); const [step0, behind] = [most, worst]; most = 0; worst = 0;
  const there = G.players.get('b1').rx; G.paused = true; step(2); assert.equal(G.players.get('b1').rx, there, 'nobody walks in a pause'); G.paused = false;
  walk(2); assert.ok(most < step0 + 0.01, `steps of ${most.toFixed(3)} m after it, ${step0.toFixed(3)} before`); assert.ok(worst < behind + 0.05, `${worst.toFixed(2)} m behind after it, ${behind.toFixed(2)} before`);
});

test('a swing of the blade says which moment it saw, as a shot does', () => {
  play({ profile: { slots: ['pulse', 'scatter'] } }); let t = 5; Client.swap(2);
  step(1, 1 / 60, (i) => { t += 1 / 60; if (i % 4 === 0) stamped(Math.round(t * 1000), [P('b1', { bot: 2, x: -18, z: 21.3, at: Math.round(t * 1000) })]); });
  sent.length = 0; tap(); const c = out('swing')[0].hits[0];
  assert.equal(c.id, 'b1'); assert.ok(Number.isInteger(c.at) && t * 1000 - c.at > 40 && t * 1000 - c.at < 200, `a little in the past (${t * 1000 - c.at} ms)`);
});

test('a real person the camera has confirmed is claimed as they stand, without a word about a drawn moment; a drone beside them with one', () => {
  const p2 = (at) => P('p2', { name: 'Bo', x: 0, z: -15, acc: 6, at }), b1 = (at) => P('b1', { bot: 2, x: 0, z: -8, at });
  for (const [others, id, says] of [[[p2], 'p2', false], [[p2, b1], 'b1', true]]) {
    playAR({ hit: 'both', others: others.map((f) => f(5000)), pose: { seen: true } }); let t = 5;
    step(1, 1 / 60, (i) => { t += 1 / 60; if (i % 4 === 0) { const at = Math.round(t * 1000); stamped(at, others.map((f) => f(at)), { me: { x: 0, z: 0, acc: 5 } }); } });
    assert.ok(G.players.get('p2')._play.poses.length > 5, 'they are drawn by time as everybody is'); sent.length = 0; tap(); const c = out('fire')[0].hits[0];
    assert.equal(c.id, id); assert.equal('at' in c, says, id + (says ? ' is where I see it drawn' : ' is where I see them stand: the host takes the moment of the shot'));
  }
});

test('a host of an older version on an uneven line: snapshots that come in twos and threes do not fling anybody about', () => {
  play(); const rng = U.makeRng(4), due = [], way = (t) => [6 * Math.sin(t * 0.65), 5 + 6 * Math.cos(t * 0.65)]; let t = 0, last = 0, px = null, pz = 0, most = 0;      // round and round at 3.9 m/s
  step(60, 1 / 60, (i) => {
    t += 1 / 60;
    if (i % 4 === 0) { last = Math.max(last, t + 0.05 + 0.06 * rng() + (rng() < 0.04 ? 0.25 : 0)); due.push({ at: last, p: way(t) }); }
    while (due.length && due[0].at <= t) { const [x, z] = due.shift().p; G.now = t + 100; host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x, z })]); }
    const v = G.players.get('b1'); if (v && t > 2) { if (px !== null) most = Math.max(most, Math.hypot(v.rx - px, v.rz - pz)); px = v.rx; pz = v.rz; }
  });
  assert.ok(most < 3.9 * 0.31, 'never further at once than they walk while the line is stuck (0.31 s): ' + most.toFixed(2) + ' m');
});

test('events a newer snapshot has overtaken: they are shown, but they do not undo what the snapshot says', () => {
  play({ others: [P('b1', { bot: 2, x: 0, z: 5 })] });
  stamped(9000, [P('b1', { bot: 2, x: 4, z: 5, hp: 40, at: 9000 })]); log.length = 0;
  lateEv({ k: 'dmg', to: 'b1', by: 'me', amt: 30, src: 'pulse', zone: 'body', hp: 70 });
  const v = G.players.get('b1');
  assert.equal(v.hp, 40, 'the newer number stays'); assert.equal(got('damage')[0].hp, 70); assert.equal(got('hitconfirm').length, 1, 'and my hit marker shows');
  lateEv({ k: 'kill', to: 'b1', by: 'me', src: 'pulse', streak: 1 });
  assert.equal(v.alive, true, 'back on their feet since'); assert.equal(got('kill').length, 1, 'the tag still counts for the feed');
  const x = v.rx;
  lateEv({ k: 'spawn', id: 'b1', x: 20, z: -9, yaw: 0 });
  assert.equal(v.rx, x, 'no jump back to where they came in'); assert.equal(got('spawn').length, 1);
  lateEv({ k: 'dmg', to: 'me', by: 'b1', amt: 30, src: 'pulse', zone: 'body', hp: 20 });
  assert.equal(G.self.hp, 100, 'my own health too'); assert.equal(got('damage')[1].me, true);
  lateEv({ k: 'kill', to: 'me', by: 'b1', src: 'pulse', streak: 1 }); assert.equal(G.self.alive, true);
  host.ev({ k: 'dmg', to: 'b1', by: 'me', amt: 30, src: 'pulse', zone: 'body', hp: 10 });
  assert.equal(v.hp, 10, 'in the usual order the event is the newest word');
});

test('my own way back into the match comes by the snapshot or by the event, whichever is first, and only once', () => {
  play();
  stamped(9000, [], { me: { alive: false, hp: 0 } }); assert.equal(G.self.alive, false);
  stamped(12000, [], { me: { x: 3, z: 4, yaw: 10 } }); assert.equal(G.self.alive, true); assert.deepEqual([G.self.x, G.self.z], [3, 4]);
  G.self.ammo.pulse = 5; G.self.x = 5;
  lateEv({ k: 'spawn', id: 'me', x: 3, z: 4, yaw: 10 });
  assert.deepEqual([G.self.x, G.self.ammo.pulse], [5, 5], 'I walked on and fired since'); assert.equal(got('spawn').at(-1).me, true);
});

test('a friend 1 m away and one 100 m away: drawn as evenly, and found by camera and compass alike', () => {
  const lags = [];
  for (const far of [1, 3, 10, 30, 60, 100]) {
    play({ x: 0, z: 0, yaw: 0 });
    const seen = []; let t = 5;
    step(4, 1 / 60, (i) => {
      t += 1 / 60;
      if (i % 4 === 0) { const at = Math.round(t * 1000); stamped(at, [P('b1', { bot: 2, x: Math.round(130 * (t - 7)) / 100, z: -far, at })], { me: { x: 0, z: 0 } }); }
      const v = G.players.get('b1'); if (v && t > 7) seen.push(v.rx);
    });
    for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1] - 1.3 / 60) < 0.012, `${far} m: even steps (${seen[i] - seen[i - 1]})`);
    lags.push(t - 7 - seen.at(-1) / 1.3);
    assert.equal(resolveVictim(Q({ mode: 'both', seen: true, range: 110, foes: [F('friend', 0, -far)], heading: 15 })).id, 'friend', far + ' m: the cone still has them');
  }
  assert.ok(Math.max(...lags) - Math.min(...lags) < 0.005, `and as late at any distance (${lags})`);
});

test('over a fast lane my pose goes out twice as often', () => {
  play({ x: 0, z: 0, yaw: 0 });
  const net = ctx.mods.Net; net.line = () => ({ on: true, fast: true });
  try { sent.length = 0; G.input.mx = 0.2; step(2); assert.ok(out('in').length >= 58 && out('in').length <= 61, `30 a second (${out('in').length})`); } finally { delete net.line; }
  sent.length = 0; step(2); assert.ok(out('in').length >= 29 && out('in').length <= 31, 'and as before without one');
});

// ------------------------------------------------------------------------------------------------ reporting to the host
test('my pose goes to the host at TICK_HZ in a match and at 2 Hz in the lobby', () => {
  boot({ role: 'guest' }); step(1); assert.equal(sent.length, 0, 'nothing at home');
  host.welcome(); host.lobby(); step(3);
  assert.ok(out('in').length >= 6 && out('in').length <= 7, `2 Hz heartbeat in the lobby (${out('in').length})`);
  assert.deepEqual(out('in')[0], { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', ads: false, fix: true, acc: 0, seen: null });
  play({ x: 0, z: 0, yaw: 0 });
  G.input.lookY = 12.345; step(1 / 60); sent.length = 0;
  G.input.mx = 1; G.input.ads = true; step(2);
  const ins = out('in');
  assert.ok(ins.length >= 29 && ins.length <= 31, `15 Hz in play (${ins.length})`);
  const m = ins[ins.length - 1];
  assert.deepEqual(Object.keys(m), ['t', 'x', 'z', 'yaw', 'pitch', 'w', 'ads', 'fix', 'acc', 'seen']);
  near(m.x, G.self.x, 0.2); assert.equal(m.x, Math.round(m.x * 100) / 100, 'positions with 2 decimals'); assert.equal(m.pitch, 12.3, 'angles with 1 decimal'); assert.equal(m.ads, true); assert.equal(m.w, 'pulse');
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'x', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: [] });
  sent.length = 0; step(3); assert.ok(out('in').length >= 6 && out('in').length <= 7, 'the heartbeat continues on the results screen');
});

// ------------------------------------------------------------------------------------------------ match end
const BOARD = (mineRow, others = []) => [{ id: 'me', name: 'Ada', team: 0, bot: 0, k: 12, d: 5, a: 4, score: 1400, heads: 3, shots: 180, hits: 71, dmg: 1310, best: 5, awards: ['mvp'], ...mineRow }, ...others];

const VIPER = { id: 'b1', name: 'Viper', team: 0, bot: 2, k: 9, d: 8, a: 0, score: 900, heads: 1, shots: 200, hits: 50, dmg: 990, best: 3, awards: [] };
const FFA_WIN = () => ({ mode: 'ffa', reason: 'limit', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD({}, [VIPER]) });
const copy = (o) => JSON.parse(JSON.stringify(o));

test('match end: XP, cash, level, unlocks, profile stats, announcer, result event', () => {
  play({ profile: { xp: 300, pid: 'pid-match-1' } });
  const saved = G.profile; hold(0.5); const fired = out('fire').length;
  const result = FFA_WIN(), twin = copy(saved), cash0 = saved.cash;
  log.length = 0;
  host.end(result);
  const gained = 100 + 300 + 12 * 100 + 4 * 50 + 3 * 25;
  assert.equal(G.phase, 'end'); assert.equal(gained, 1875);
  assert.deepEqual(G.result.xp, { gained, before: 300, after: 2175, levelBefore: 1, levelAfter: 4, unlocked: ['Volt', 'Trident', 'Buzz', 'Wasp', 'Brute', 'Skylark', 'Mk II upgrades', 'Longshot', 'Forge', 'Torrent'] },
    'the shape the end screen reads; unlocked = what the new levels open in the shop, lowest level first, upgrades named once');
  assert.equal(G.result.mode, 'ffa'); assert.deepEqual(G.result.board, result.board.map((r) => ({ ...r, out: false, w: 'pulse' })), 'every row says whether it is out and which blaster it held');
  assert.equal(result.xp, undefined, 'the host message is not modified'); assert.equal(result.pay, undefined); assert.equal('out' in result.board[0], false);
  // the pay is exactly what the economy says for this match: applyMatch on a twin of the profile as it was
  const want = Econ.applyMatch(twin, { xp: matchXp(result, result.board[0], 'win'), result, row: result.board[0], outcome: 'win', humans: 1, used: [], now: DAY });
  assert.deepEqual(G.result.pay, want);
  assert.deepEqual(G.result.pay.cash.parts, [{ label: 'Match played', cash: 60 }, { label: 'Win', cash: 100 }, { label: '12 tags', cash: 180 }, { label: '4 assists', cash: 32 }, { label: '3 headshots', cash: 15 }]);
  assert.deepEqual(G.result.pay.levels, [{ level: 2, cash: 250 }, { level: 3, cash: 300 }, { level: 4, cash: 350 }], 'a reward for every level gained');
  assert.deepEqual([saved.xp, saved.cash, saved.tasks, saved.log[0]], [2175, cash0 + G.result.pay.cash.gained, twin.tasks, twin.log[0]], 'XP, cash, daily tasks and the log moved on the profile');
  assert.ok(G.result.pay.cash.gained >= 387 + 900 && G.result.pay.cash.after === saved.cash);
  assert.deepEqual(saved.stats, { matches: 1, wins: 1, tags: 12, downs: 5, assists: 4, heads: 3, bestStreak: 5, shots: 180, hits: 71, waves: 0, bestWave: 0 });
  assert.deepEqual([Store.get('profile', null).xp, Store.get('profile', null).cash], [2175, saved.cash], 'saved');
  assert.deepEqual(log.map((e) => e.name), ['econ', 'phase', 'result', 'say'], 'the profile is paid and saved (econ), then the result is set before the screen changes');
  assert.deepEqual(got('econ'), [{ why: 'match', cash: saved.cash }]);
  assert.equal(got('result')[0].result, G.result); assert.deepEqual(got('say'), [{ line: 'win', text: 'Victory!' }]); assert.deepEqual(got('phase'), [{ from: 'play', to: 'end' }]);
  const paid = copy(saved), shown = G.result;
  host.end(result); host.end(result, 2); host.end(FFA_WIN());
  assert.deepEqual(copy(saved), paid, 'a repeated end message does not pay twice: XP, cash, tasks and stats stand');
  assert.equal(G.result, shown); assert.equal(got('econ').length, 1); assert.equal(got('result').length, 1);
  assert.ok(fired >= 3); G.input.fire = true; step(0.5); assert.equal(out('fire').length, fired, 'no firing on the results screen');
});

test('Last Stand keeps a personal best: the most waves cleared in one run', () => {
  const run = (waves, prof, row = {}, more = {}) => {
    play({ mode: 'horde', ...(prof ? { profile: { ...prof, stats: { ...prof.stats } } } : {}) });
    host.end({ mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves, board: BOARD({ k: 4, a: 0, heads: 0, best: 2, ...row }), ...more });
    return G.profile;
  };
  let p = run(4); assert.equal(p.stats.bestWave, 4); assert.deepEqual(G.result.best, { waves: 4, before: 0, fresh: false }, 'the first run sets the mark, it does not beat one');
  assert.deepEqual(got('say').map((x) => x.line), ['lose']);
  p = run(6, p); assert.equal(p.stats.bestWave, 6); assert.deepEqual(G.result.best, { waves: 6, before: 4, fresh: true });
  assert.deepEqual(got('say').map((x) => x.line), ['new_best'], 'a record is not announced as a defeat');
  p = run(6, p); assert.deepEqual(G.result.best, { waves: 6, before: 6, fresh: false }, 'the same again is no record');
  p = run(3, p); assert.equal(p.stats.bestWave, 6, 'it only goes up'); assert.deepEqual(G.result.best, { waves: 6, before: 6, fresh: false });
  p = run(6, p, {}, {}); p = run(7, { ...p, stats: { ...p.stats, bestWave: 5 } }, {}, { reason: 'time' }); assert.deepEqual(got('say').map((x) => x.line), ['new_best', 'win'], 'held to the end with a record: both');
  p = run(1, { ...p, stats: { ...p.stats, bestWave: 6 } });
  p = run(9, p, { waves: 2 }); assert.equal(p.stats.bestWave, 6, 'who joined late has the waves they were there for');
  play({ mode: 'ffa', profile: { ...p, stats: { ...p.stats } } });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: null, draw: true }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD({ k: 0, a: 0, heads: 0 }) });
  assert.equal(G.result.best, undefined, 'other modes have none'); assert.equal(G.profile.stats.bestWave, 6);
});
test('match end: defeat, draw, team and horde results add up over several matches', () => {
  play({ mode: 'team', team: 1, profile: { xp: 5000 } });
  const prof = G.profile; prof.stats.bestStreak = 9; prof.stats.matches = 10;
  host.end({ mode: 'team', reason: 'time', winner: { team: 2, id: null, draw: false }, teamScore: { 1: 20, 2: 31 }, waves: 0, board: BOARD({ team: 1, k: 2, a: 0, heads: 0, best: 2 }) });
  assert.deepEqual(got('say'), [{ line: 'lose', text: 'Defeat.' }]); assert.equal(G.result.xp.gained, 300); assert.deepEqual(G.result.xp.unlocked, []);
  assert.deepEqual(G.result.pay.cash.parts, [{ label: 'Match played', cash: 60 }, { label: '2 tags', cash: 30 }], 'no win, no bonus'); assert.deepEqual(G.result.pay.levels, []);
  assert.equal(prof.stats.wins, 0); assert.equal(prof.stats.matches, 11); assert.equal(prof.stats.bestStreak, 9, 'best streak only goes up'); assert.deepEqual(G.teamScore, { 1: 20, 2: 31 });
  // same profile, next match: a draw in horde mode with waves
  const keep = { ...prof, stats: { ...prof.stats } };
  play({ mode: 'horde', profile: keep });
  host.end({ mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 7, board: BOARD({ k: 40, a: 0, heads: 10, best: 12 }) });
  assert.deepEqual(got('say'), [{ line: 'lose', text: 'Defeat.' }]); assert.equal(G.result.xp.gained, 100 + 4000 + 250 + 7 * 120);
  assert.equal(G.profile.stats.waves, 7); assert.equal(G.profile.stats.bestStreak, 12); assert.equal(G.profile.stats.matches, 12); assert.equal(G.profile.stats.tags, 42);
  assert.deepEqual([G.result.xp.levelBefore, G.result.xp.levelAfter, G.result.xp.unlocked], [6, 9, ['Monsoon', 'Cadence', 'Mk III upgrades']], 'level 8 opens the Mk III upgrades: said once, not once per blaster');
  assert.deepEqual(G.result.pay.cash.parts.find((x) => x.label === '7 waves'), { label: '7 waves', cash: 7 * Econ.CASH.wave });
  play({ mode: 'ffa' });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: null, draw: true }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD({ k: 0, a: 0, heads: 0 }) });
  assert.deepEqual(got('say'), [{ line: 'draw', text: 'Draw.' }]); assert.equal(G.result.xp.gained, 100); assert.equal(G.result.outcome, 'draw');
  // not on the board (joined as the match ended): results show, nothing is earned
  play({ profile: { xp: 50 } });
  const cash = G.profile.cash; log.length = 0;
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'b1', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: [VIPER, null, 'x'] });
  assert.deepEqual(G.result.xp, { gained: 0, before: 50, after: 50, levelBefore: 1, levelAfter: 1, unlocked: [] });
  assert.equal(G.result.pay, null, 'a spectator is paid nothing');
  assert.deepEqual([G.profile.xp, G.profile.cash, G.profile.stats.matches, G.phase, got('econ').length], [50, cash, 0, 'end', 0]);
});

test('match end: people on the board bring the friends bonus; Double XP doubles the XP; the end of another match is not mine', () => {
  const friend = { id: 'g2', name: 'Bo', team: 0, bot: 0, k: 3, d: 9, a: 1, score: 350, heads: 0, shots: 90, hits: 20, dmg: 400, best: 1, awards: [] };
  play({ profile: { xp: 0, boosts: { xp2: 1, armor: 1 }, use: ['xp2', 'armor'] } });
  assert.deepEqual(G.self.boosts, ['xp2', 'armor']);
  const result = { ...FFA_WIN(), board: BOARD({}, [VIPER, friend]) };
  host.end(result, 7);
  assert.equal(G.phase, 'play', 'this client plays match 1: the end of match 7 is a stray message');
  assert.equal(G.result, null); assert.equal(G.profile.xp, 0);
  host.end(result);
  assert.deepEqual([G.result.xp.gained, G.result.pay.xp.boosted], [2 * 1875, true], 'the Double XP boost I used up counts twice');
  const parts = G.result.pay.cash.parts, bonus = parts.find((x) => x.label === 'Friends bonus');
  assert.deepEqual(bonus, { label: 'Friends bonus', cash: Math.round(387 * Econ.CASH.friends), bonus: true }, 'two people on the board: drones do not count');
  // the same match alone with drones, without the boost
  play({ profile: { xp: 0 } });
  host.end(FFA_WIN());
  assert.deepEqual([G.result.xp.gained, G.result.pay.xp.boosted, G.result.pay.cash.parts.some((x) => x.label === 'Friends bonus')], [1875, false, false]);
  // an end message without a match number (an older host) still ends my match, once
  play({ profile: { xp: 0 } });
  Client.onMessage({ t: 'end', result: FFA_WIN() }); Client.onMessage({ t: 'end', result: FFA_WIN() });
  assert.deepEqual([G.phase, G.profile.xp, G.profile.stats.matches], ['end', 1875, 1]);
  // junk never pays
  play({ profile: { xp: 0 } });
  for (const m of [{ t: 'end' }, { t: 'end', n: 1, result: null }, { t: 'end', n: 1, result: 'won' }, { t: 'end', n: 1, result: 7 }]) Client.onMessage(m);
  assert.deepEqual([G.phase, G.profile.xp], ['play', 0]);
  Client.onMessage({ t: 'end', n: 1, result: { board: 'me' } });
  assert.deepEqual([G.phase, G.result.pay, G.profile.xp], ['end', null, 0], 'a result without a board ends the match and pays nobody');
});

// ------------------------------------------------------------------------------------------------ loadout, upgrades, boosts, fair play (SPEC 12.4)
const ALL_OWN = { 'b:pulse': true, 'b:scatter': true, 'b:volt': true, 'b:longshot': true, 'f:stock': true, 't:stock': true };
const stockOf = (id) => Econ.stock(G.profile, id);

test('upgrades: my blaster numbers are gunAt(weapon, mark): magazines, reloads, G.self.marks, my view', () => {
  play({ profile: { own: ALL_OWN, slots: ['pulse', 'scatter'], marks: { pulse: 3, scatter: 2, volt: 3 } } });
  const s = G.self, mk3 = gunAt('pulse', 3), mk2 = gunAt('scatter', 2);
  assert.deepEqual([s.marks, s.ammo], [{ pulse: 3, scatter: 2 }, { pulse: mk3.mag, scatter: mk2.mag }], 'marks of the two carried blasters; upgraded magazines');
  assert.ok(mk3.mag > WEAPONS.pulse.mag && mk3.reload < WEAPONS.pulse.reload && mk2.mag > WEAPONS.scatter.mag);
  host.snap([P('me', { name: 'Ada', x: -20, z: 21.3, yaw: 90, mk: 1 })]); step(1 / 60);
  assert.equal(G.players.get('me').mk, 3, 'my own view shows the mark in my hand');
  // the whole upgraded magazine can be fired, and not one shot more
  hold(mk3.mag * WEAPONS.pulse.gap + 1);
  assert.equal(out('fire').length, mk3.mag); assert.equal(s.ammo.pulse, 0);
  // an empty magazine reloads by itself: the shorter Mk III reload fills the bigger Mk III magazine
  step(0.5); log.length = 0; s.reloadUntil = 0; s.ammo.pulse = 5;
  assert.equal(Client.reload(), true);
  assert.deepEqual(got('reload'), [{ by: 'me', w: 'pulse', dur: mk3.reload, mine: true }]);
  near(s.reloadUntil - T, mk3.reload, 1e-9); assert.equal(s.reloadDur, mk3.reload);
  step(mk3.reload - 0.05); assert.equal(s.ammo.pulse, 5, 'not yet');
  step(0.1); assert.equal(s.ammo.pulse, mk3.mag);
  assert.equal(Client.reload(), false, 'a full Mk III magazine needs no reload');
  // the other blaster has its own mark
  Client.swap(); step(mk2.draw + 0.05);
  assert.equal(G.players.get('me').mk, 2);
  s.ammo.scatter = 1; log.length = 0; Client.reload();
  assert.equal(got('reload')[0].dur, mk2.reload);
  step(mk2.reload + 0.1); assert.equal(s.ammo.scatter, mk2.mag);
  // down and back up: full upgraded magazines again
  s.ammo.pulse = 1; s.ammo.scatter = 0;
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false }, { k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 });
  assert.deepEqual(s.ammo, { pulse: mk3.mag, scatter: mk2.mag });
});

test('upgrades: a blaster that is not owned plays stock; a fair match is Mk I for everyone', () => {
  play({ profile: { own: { 'b:pulse': true, 'b:scatter': true }, slots: ['volt', 'longshot'], marks: { volt: 3, longshot: 3, pulse: 2 } } });
  assert.deepEqual([G.self.slots, G.self.marks], [['pulse', 'scatter'], { pulse: 2, scatter: 1 }], 'the starters, with the marks the profile really holds');
  play({ fair: true, profile: { own: ALL_OWN, slots: ['pulse', 'volt'], marks: { pulse: 3, volt: 3 } } });
  const s = G.self;
  assert.equal(G.set.fair, true);
  assert.deepEqual([s.marks, s.ammo], [{ pulse: 1, volt: 1 }, { pulse: WEAPONS.pulse.mag, volt: WEAPONS.volt.mag }], 'fair play: stock magazines');
  s.ammo.pulse = 2; Client.reload();
  assert.equal(got('reload')[0].dur, WEAPONS.pulse.reload, 'and stock reloads');
  assert.equal(Client.hello().mk[0], 3, 'the hello still says what I own: the host levels it');
});

test('boosts: used up once when play begins, the host gets the receipt, G.self.boosts says what is in effect', () => {
  boot({ profile: { boosts: { armor: 2, hands: 1 }, use: ['armor', 'hands'] } });
  host.welcome(); host.lobby();
  assert.deepEqual(Client.hello().use, ['armor', 'hands']);
  step(3);
  assert.deepEqual([stockOf('armor'), stockOf('hands'), out('boost').length], [2, 1, 0], 'waiting in a lobby costs nothing');
  host.phase('countdown', { countdown: 4 }); host.snap([P('me', { name: 'Ada' })]); step(3.9);
  assert.deepEqual([stockOf('armor'), stockOf('hands'), out('boost').length, G.self.boosts, got('econ').length], [2, 1, 0, [], 0], 'nor does the countdown: the match has not started');
  host.phase('play');
  assert.deepEqual([stockOf('armor'), stockOf('hands'), G.self.boosts], [1, 0, ['armor', 'hands']], 'one of each armed boost is gone');
  assert.deepEqual(out('boost'), [{ t: 'boost', use: ['armor', 'hands'] }], 'the receipt');
  assert.deepEqual(got('econ'), [{ why: 'boost', cash: G.profile.cash }], 'the profile was saved and the wallet told');
  assert.deepEqual(Store.get('profile', null).boosts, { armor: 1 }, 'saved');
  assert.deepEqual(G.profile.use, ['armor'], 'a boost that ran out is no longer armed');
  assert.deepEqual(G.profile.log.slice(0, 2).map((x) => [x.k, x.id, x.t]), [['use', 'x:hands', DAY], ['use', 'x:armor', DAY]], 'stamped with the wall clock');
  // fast hands: my reloads are 20 % shorter
  step(0.1); G.self.ammo.pulse = 3; log.length = 0; Client.reload();
  const dur = WEAPONS.pulse.reload * BOOSTS.hands.reload;
  near(got('reload')[0].dur, dur, 1e-9); near(G.self.reloadUntil - T, dur, 1e-9);
  step(dur - 0.05); assert.equal(G.self.ammo.pulse, 3); step(0.1); assert.equal(G.self.ammo.pulse, WEAPONS.pulse.mag);
  // the host says play again (a reconnect): the receipt goes out again, nothing more is used up
  sent.length = 0; log.length = 0;
  host.phase('play'); host.phase('play');
  assert.deepEqual([stockOf('armor'), stockOf('hands'), G.self.boosts, got('econ').length], [1, 0, ['armor', 'hands'], 0]);
  assert.deepEqual(out('boost'), [{ t: 'boost', use: ['armor', 'hands'] }, { t: 'boost', use: ['armor', 'hands'] }], 'in case the first one was lost');
  assert.deepEqual(Client.hello().use, ['armor', 'hands'], 'and a hello during this match names the boosts I used up for it, though Fast Hands is out of stock now');
  // the host confirms it holds my receipt: nothing to send
  sent.length = 0;
  host.phase('play', { boosts: ['armor', 'hands'] });
  assert.deepEqual([out('boost').length, stockOf('armor'), G.self.boosts], [0, 1, ['armor', 'hands']]);
});

test('boosts: a lobby that was left, a match that never started and a kick cost nothing', () => {
  const armed = { boosts: { armor: 1, xp2: 1 }, use: ['armor', 'xp2'] };
  boot({ profile: armed }); host.welcome(); host.lobby(); step(2);
  Client.onMessage({ t: 'hostbye' }); Client.onMessage({ t: 'kick', why: 'Full.' });
  assert.deepEqual([stockOf('armor'), stockOf('xp2'), got('econ').length, out('boost').length], [1, 1, 0, 0]);
  boot({ profile: armed }); host.welcome(); host.lobby();
  host.phase('countdown', { countdown: 4 }); step(2);
  host.phase('lobby');                                              // the host called it off
  assert.deepEqual([G.phase, stockOf('armor'), stockOf('xp2'), got('econ').length, out('boost').length], ['lobby', 1, 1, 0, 0]);
  // a match that ends before GO (everyone else left during the countdown) used nothing either
  host.phase('countdown', { countdown: 4, n: 2 }); host.snap([P('me', { name: 'Ada' })]);
  host.end({ ...FFA_WIN(), reason: 'left' }, 2);
  assert.deepEqual([G.phase, stockOf('armor'), stockOf('xp2'), G.result.pay.xp.boosted], ['end', 1, 1, false], 'Double XP was not used up, so the XP is not doubled');
});

test('boosts: a rematch uses them up again, and runs without them when the stock is out', () => {
  play({ role: 'guest', profile: { boosts: { armor: 2, hands: 1 }, use: ['armor', 'hands'] } });
  assert.deepEqual([G.self.boosts, stockOf('armor'), stockOf('hands')], [['armor', 'hands'], 1, 0]);
  host.end(FFA_WIN());
  sent.length = 0;
  host.phase('lobby');
  assert.equal(out('hello').length, 1, 'back in the lobby I tell the host what I bring to the next match');
  assert.deepEqual(out('hello')[0].use, ['armor'], 'Fast Hands is out of stock');
  host.lobby(); host.lobby();
  assert.equal(out('hello').length, 1, 'once');
  host.phase('countdown', { countdown: 4, n: 2 });
  assert.deepEqual(G.self.boosts, [], 'a new match starts with nothing in effect');
  host.snap([P('me', { name: 'Ada' })]); host.phase('play', { n: 2 });
  assert.deepEqual([G.self.boosts, stockOf('armor'), out('boost').pop()], [['armor'], 0, { t: 'boost', use: ['armor'] }]);
  step(0.1); G.self.ammo.pulse = 3; log.length = 0; Client.reload();
  assert.equal(got('reload')[0].dur, WEAPONS.pulse.reload, 'no Fast Hands this time');
  host.end(FFA_WIN(), 2);
  host.phase('lobby');
  assert.deepEqual(out('hello').pop().use, []);
  host.phase('countdown', { countdown: 4, n: 3 }); host.snap([P('me', { name: 'Ada' })]); log.length = 0; host.phase('play', { n: 3 });
  assert.deepEqual([G.self.boosts, out('boost').pop(), got('econ').length], [[], { t: 'boost', use: [] }, 0], 'the third match runs without boosts; the empty receipt tells the host so');
  // practice has no lobby: the next countdown follows the result at once, and the boosts are used up again all the same
  play({ role: 'solo', profile: { boosts: { armor: 2 }, use: ['armor'] } });
  assert.equal(stockOf('armor'), 1);
  host.end(FFA_WIN());
  host.phase('lobby'); assert.equal(G.phase, 'end', 'practice shows no lobby');
  host.phase('countdown', { countdown: 4, n: 2 }); host.snap([P('me', { name: 'Ada' })]); host.phase('play', { n: 2 });
  assert.deepEqual([G.self.boosts, stockOf('armor')], [['armor'], 0]);
});

test('boosts: the host already holds my receipt (the page was reloaded mid-match): in effect, not used up again', () => {
  boot({ profile: { boosts: { armor: 3, xp2: 2 }, use: ['armor', 'xp2'] } });
  host.welcome({}, 'play');
  host.phase('play', { boosts: ['xp2', 'armor'] });
  host.snap([P('me', { name: 'Ada' })]);
  assert.deepEqual([G.phase, G.self.boosts, stockOf('armor'), stockOf('xp2'), out('boost').length, got('econ').length], ['play', ['xp2', 'armor'], 3, 2, 0, 0]);
  host.end(FFA_WIN());
  assert.equal(G.result.xp.gained, 2 * 1875, 'the Double XP I paid for before the reload still counts');
  // whatever the host claims is made safe: known boosts, each once, two at most
  boot({ profile: {} }); host.welcome({}, 'play');
  host.phase('play', { boosts: ['hands', 'hands', 'shield', null, 'constructor', 'armor', 'xp2'] });
  assert.deepEqual(G.self.boosts, ['hands', 'armor']);
  // joining a running match for the first time: my boosts are used up now
  boot({ profile: { boosts: { hands: 1 }, use: ['hands'] } }); host.welcome({}, 'play');
  host.phase('play');
  assert.deepEqual([G.self.boosts, stockOf('hands'), out('boost')], [['hands'], 0, [{ t: 'boost', use: ['hands'] }]]);
});

test('boosts in a fair match: only those that do not touch the fight are used up', () => {
  play({ fair: true, profile: { boosts: { armor: 2, xp2: 2 }, use: ['armor', 'xp2'] } });
  assert.deepEqual([G.self.boosts, stockOf('armor'), stockOf('xp2')], [['xp2'], 2, 1], 'Armor stays in the bag');
  assert.deepEqual(G.profile.use, ['armor', 'xp2'], 'and stays armed for the next match');
  play({ fair: true, profile: { boosts: { armor: 1, hands: 1 }, use: ['armor', 'hands'] } });
  assert.deepEqual([G.self.boosts, stockOf('armor'), stockOf('hands'), got('econ').length], [[], 1, 1, 0]);
  G.self.ammo.pulse = 3; Client.reload();
  assert.equal(got('reload')[0].dur, WEAPONS.pulse.reload, 'no Fast Hands');
  // a host that claims fight boosts for me in a fair match is not believed
  boot({ profile: {} }); host.welcome({ fair: true }, 'play');
  host.phase('play', { boosts: ['armor', 'xp2', 'hands'] });
  assert.deepEqual(G.self.boosts, ['xp2']);
});

test('fair play follows the host: welcome, lobby and phase all carry it; anything but true is off', () => {
  boot(); host.welcome({ fair: true });
  assert.equal(G.set.fair, true);
  host.lobby(undefined, { set: { fair: false } }); assert.equal(G.set.fair, false);
  host.lobby(undefined, { set: { fair: true } }); assert.equal(G.set.fair, true);
  for (const fair of [1, 'true', 'yes', {}, [], null, undefined, 0]) { host.lobby(undefined, { set: { fair } }); assert.equal(G.set.fair, false, 'fair ' + JSON.stringify(fair)); }
  host.phase('countdown', { set: { fair: true }, countdown: 4 }); assert.equal(G.set.fair, true);
  Client.onMessage({ t: 'phase', phase: 'play', n: 1, countdown: 0, origin: null });
  assert.equal(G.set.fair, true, 'a message without settings changes nothing');
});

test('views: every player carries a beam and the mark of the blaster in hand, next to the finish', () => {
  play({ others: [P('g2', { name: 'Bo', skin: 'tiger', beam: 'gold', mk: 3, w: 'volt', x: 5, z: 5 }), P('b1', { bot: 2, name: 'Jinx', x: 6, z: 6 })] });
  const v = (id) => G.players.get(id);
  assert.deepEqual([v('g2').skin, v('g2').beam, v('g2').mk], ['tiger', 'gold', 3]);
  assert.deepEqual([v('b1').skin, v('b1').beam, v('b1').mk], ['stock', 'stock', 1], 'a host that says nothing: the stock beam, Mk I');
  host.snap([P('me', { name: 'Ada' }), P('g2', { beam: 'ice', mk: 2 }), P('b1', { bot: 2, beam: 'laser', mk: 9 })]);
  assert.deepEqual([v('g2').beam, v('g2').mk], ['ice', 2], 'they follow the snapshots (a swap changes the mark)');
  assert.deepEqual([v('b1').beam, v('b1').mk], ['stock', 1], 'an unknown beam is ignored, a mark that is not 1-3 is Mk I');
  for (const junk of [{ beam: 7, mk: '3' }, { beam: null, mk: null }, { beam: ['ice'], mk: [2] }, { beam: '__proto__', mk: NaN }, { beam: 'constructor', mk: 2.5 }]) {
    host.snap([P('me', { name: 'Ada' }), P('g2', { beam: 'ice', mk: 2 }), P('b1', { bot: 2, ...junk })]);
    assert.deepEqual([v('b1').beam, v('b1').mk], ['stock', 1], JSON.stringify(junk));
  }
  // lobby rows too
  boot(); host.welcome();
  host.lobby([{ id: 'me', name: 'Ada', team: 0, bot: 0, host: false, fix: true, level: 4, skin: 'neon', beam: 'rose', mk: 2 }, { id: 'g2', name: 'Bo', team: 0, bot: 0, host: true, fix: true, level: 1, skin: 'stock', beam: 'x', mk: 0 }]);
  assert.deepEqual(G.lobby.players.map((r) => [r.skin, r.beam, r.mk]), [['neon', 'rose', 2], ['stock', 'stock', 1]]);
});

test('the reload of another player lasts as long as the host says (upgrades, Fast Hands); without a time, their mark decides', () => {
  play({ others: [P('g2', { name: 'Bo', mk: 3, w: 'pulse', x: 5, z: 5 })] });
  host.ev({ k: 'reload', by: 'g2', w: 'pulse', dur: 1.17 }, { k: 'reload', by: 'g2', w: 'pulse' }, { k: 'reload', by: 'g2', w: 'pulse', dur: -1 }, { k: 'reload', by: 'g2', w: 'pulse', dur: 'long' }, { k: 'reload', by: 'g2', w: 'pulse', dur: 1e9 });
  assert.deepEqual(got('reload').map((e) => e.dur), [1.17, gunAt('pulse', 3).reload, gunAt('pulse', 3).reload, gunAt('pulse', 3).reload, 10], 'a silly time is capped');
});

test('my profile changes while I wait in a lobby: the host hears what I bring now', () => {
  boot({ role: 'guest', profile: { own: ALL_OWN, cash: 99999, xp: 9999 } });
  host.welcome(); host.lobby(); sent.length = 0;
  assert.equal(Econ.buy(G.profile, 'm:pulse:2', DAY).ok, true);
  bus.emit('econ', { why: 'buy', cash: G.profile.cash });
  assert.deepEqual(out('hello').map((h) => h.mk), [[2, 1]], 'the upgrade I just bought is announced');
  Econ.buy(G.profile, 'x:armor', DAY); Econ.arm(G.profile, 'armor', true);
  bus.emit('econ', { why: 'arm', cash: G.profile.cash });
  assert.deepEqual(out('hello').pop().use, ['armor']);
  // not from the home screen, not in a match (the loadout of a running match is fixed), not in practice
  sent.length = 0;
  host.phase('countdown', { countdown: 4 }); bus.emit('econ', { why: 'x', cash: 0 });
  host.phase('play'); bus.emit('econ', { why: 'x', cash: 0 });
  assert.equal(out('hello').length, 0);
  boot({ role: 'guest' }); bus.emit('econ', { why: 'x', cash: 0 });
  assert.equal(out('hello').length, 0, 'nobody to tell before I have joined');
  boot({ role: 'solo' }); host.welcome(); host.lobby(); bus.emit('econ', { why: 'x', cash: 0 });
  assert.equal(out('hello').length, 0);
});

test('rematch: a new countdown starts from a clean slate', () => {
  play({ role: 'guest', others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  hold(0.5); Client.swap(); host.ev({ k: 'blind', id: 'me', dur: 9 });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD() });
  host.phase('lobby'); assert.equal(G.phase, 'lobby');
  host.phase('countdown', { countdown: 4 });
  const s = G.self;
  assert.equal(G.phase, 'countdown'); assert.equal(G.result, null); assert.equal(G.players.size, 0); assert.equal(s.weapon, 'pulse'); assert.equal(s.ammo.pulse, 30);
  assert.equal(s.blindUntil, 0); assert.deepEqual(s.stats, { shots: 0, hits: 0, heads: 0 }); assert.equal(s.hp, 100); assert.equal(s.pitch, 0);
  host.snap([P('me', { x: 29.5, z: 0, yaw: 270 })]); assert.equal(s.x, 29.5); assert.equal(s.yaw, 270);
});

// ------------------------------------------------------------------------------------------------ pause
test('a paused practice match stands still; an online match only parks me', () => {
  play({ role: 'solo', others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  const s = G.self;
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false }, { k: 'blind', id: 'me', dur: 3 });
  host.snap([P('me', { x: -20, z: 21.3, alive: false, hp: 0 }), P('b1', { bot: 2, x: -5, z: 21.3 })], { left: 100 });
  step(1); const due = s.respawnAt - T, blind = s.blindUntil - T, since = T - G.players.get('me').diedAt;
  G.paused = true; step(5);
  near(s.respawnAt - T, due, 1e-9, 'the respawn countdown waits'); near(s.blindUntil - T, blind, 1e-9); near(T - G.players.get('me').diedAt, since, 1e-9); near(G.clock.left, 99, 1e-6, 'so does the clock');
  G.paused = false; step(1); near(s.respawnAt - T, due - 1, 1e-9); near(G.clock.left, 98, 1e-6);
  play({ role: 'guest' });
  host.snap([P('me', { x: -20, z: 21.3 })], { left: 100 }); G.self.ammo.pulse = 3; Client.reload();
  G.paused = true; G.input.fire = true; G.input.mz = 1; step(2);
  near(G.clock.left, 98, 1e-6, 'the world goes on'); assert.equal(G.self.ammo.pulse, 3, 'but my hands are off: even the reload waits for me'); assert.equal(G.self.x, -20); assert.equal(out('fire').length, 0);
  assert.ok(out('in').length >= 29, 'I keep reporting, so the host does not mark me away');
  G.paused = false; step(1 / 60); assert.equal(out('fire').length, 0, 'the trigger held through the pause menu does not fire on resume');
});

// ------------------------------------------------------------------------------------------------ AR
const ORIGIN = { lat: 52.0, lon: 13.0 };
const fixAt = (x, z, acc = 5) => { const g = U.fromArena(x, z, ORIGIN); return { lat: g.lat, lon: g.lon, acc, t: 0 }; };
function playAR(o = {}) {
  const roster = play({ world: 'ar', origin: ORIGIN, x: 0, z: 0, yaw: 0, ...o });
  Object.assign(G.pose, { ok: true, yaw: 0, pitch: 0, heading: 0, anchor: false, fix: fixAt(0, 0), acc: 5, seen: null, camera: true }, o.pose);
  step(1 / 60); sent.length = 0; log.length = 0;
  return roster;
}

test('AR: I stand where GPS says (smoothed) and stay there when the fix drops; the phone is the view', () => {
  playAR({ pose: { fix: fixAt(20, -8) } });
  const s = G.self;
  near(s.x, 20, 1e-6, 'the first fix places me'); near(s.z, -8, 1e-6); assert.deepEqual(G.origin, ORIGIN);
  G.pose.fix = fixAt(23, -8); step(0.1);
  assert.ok(s.x > 20.3 && s.x < 22, `gliding towards the new fix (${s.x})`); assert.ok(s.speed > 0.5 && s.speed <= 3.5);
  step(3); near(s.x, 23, 0.01); assert.ok(s.speed < 0.2);
  G.input.mz = 1; G.input.lookX = 40; step(0.5); near(s.x, 23, 0.01, 'the stick does nothing in the real world'); assert.equal(s.yaw, 0, 'neither does dragging');
  G.pose.yaw = 123; G.pose.pitch = -5; step(1 / 60); assert.equal(s.yaw, 123); assert.equal(s.pitch, -5);
  // the fix drops out: I stay where I was last known to be, and the host hears that the position is getting old
  G.pose.anchor = true; G.pose.seen = true; sent.length = 0; step(0.5); near(s.x, 23, 0.01, 'no jump to the origin'); near(s.z, -8, 0.01); assert.equal(s.speed, 0);
  let m = out('in').pop(); assert.deepEqual({ fix: m.fix, acc: m.acc, seen: m.seen }, { fix: false, acc: null, seen: true }); near(m.x, 23, 0.02);
  G.pose.fix = null; step(0.5); near(s.x, 23, 0.01, 'the same with no fix object at all');
  G.pose.anchor = false; G.pose.fix = fixAt(26, -8); step(1 / 60); near(s.x, 26, 1e-6, 'the fix is back: be there');
  G.pose.fix = fixAt(200, 0); step(1 / 60); near(s.x, 200, 1e-6, 'a big jump is taken at once');
  m = out('in').pop(); assert.equal(m.fix, true); assert.equal(m.acc, 5); near(m.x, 200, 0.011);
  // a match without any fix (practice): pinned at the arena origin, which is where the host puts me
  playAR({ pose: { anchor: true, fix: null } }); step(1);
  assert.equal(G.self.x, 0); assert.equal(G.self.z, 0); m = out('in').pop(); assert.deepEqual({ x: m.x, z: m.z, fix: m.fix, acc: m.acc }, { x: 0, z: 0, fix: false, acc: null });
  playAR({ origin: null }); step(1); assert.equal(G.self.x, 0, 'a fix without an arena frame cannot place me either'); assert.equal(G.self.z, 0);
  // no motion sensors: fall back to dragging so the match is still playable
  playAR({ pose: { ok: false } });
  G.input.lookX = 15; step(1 / 60); assert.equal(G.self.yaw, 15);
});

test('AR: only the phone moves the view: no weapon pushes it, held or a single shot, and the first round lands under the dot', () => {
  for (const w of ['pulse', 'scatter', 'longshot', 'monsoon', 'volt']) {
    playAR({ pose: { yaw: 50, pitch: 2 }, profile: { slots: [w, w === 'pulse' ? 'volt' : 'pulse'] } });
    const s = G.self; let off = 0, n = 0;
    const watch = () => { n++; off = Math.max(off, Math.abs(s.pitch - G.pose.pitch), Math.abs(U.angDiff(s.yaw, G.pose.yaw)), Math.abs(s.kickPitch), Math.abs(s.kickYaw)); };
    G.input.fire = true; step(0.6, 1 / 60, watch); G.input.fire = false; step(0.4, 1 / 60, watch);
    const shots = out('fire'); assert.ok(shots.length >= 1 && n >= 59, w + ': it fired, and every frame was looked at');
    near(off, 0, 1e-9, `${w}: the drawn world stays on the real one while it fires`);
    near(shots[0].yaw, 50, 0.051, w); near(shots[0].pitch, 2, 0.051, `${w}: the first round leaves where the phone points`);
    // and when the phone turns while it fires, the view turns by exactly that
    G.input.fire = true; step(0.5, 1 / 60, () => { watch(); G.pose.yaw += 0.7; G.pose.pitch -= 0.2; }); G.input.fire = false; near(off, 0, 1e-9, w + ': turned while firing');
  }
});

test('AR: real opponents are claimed by compass + GPS, one per pull, zone body', () => {
  const others = [P('p2', { name: 'Bo', x: 0, z: -15, acc: 6 }), P('p3', { name: 'Cy', x: 15, z: 0, acc: 6 })];
  playAR({ hit: 'gps', others });
  tap();
  let f = out('fire')[0];
  assert.deepEqual(f.hits, [{ id: 'p2', zone: 'body', dist: 15 }]);
  let e = got('shot')[0]; assert.equal(e.hit.kind, 'player'); assert.equal(e.hit.id, 'p2'); assert.equal(e.hit.zone, 'body'); near(e.len, 15, 1e-9);
  assert.equal(G.self.target.id, 'p2'); near(G.self.target.dist, 15, 1e-9); assert.equal(G.self.aim.x, 0); assert.equal(G.self.aim.z, -15);
  step(0.3); sent.length = 0; G.pose.yaw = 92; step(0.2); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p3'], 'turn the phone, tag someone else');
  step(0.3); sent.length = 0; G.pose.yaw = 200; step(0.2); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'pointing at nobody'); assert.equal(G.self.target, null);
  // exactly in line with the body, yet never ray-tested: without compass there is no hit
  step(0.3); sent.length = 0; G.pose.yaw = 0; G.pose.heading = null; step(0.2); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'no absolute compass: location cannot decide');
});

test('AR: a grenade thrown at nobody stays inside the play space; thrown at someone it goes to them (SPEC 13.14)', () => {
  const spot = () => { const u = out('use').pop(); return [u.g, Math.round(Math.hypot(u.x, u.z) * 10) / 10]; };
  for (const [space, far] of [['room', 6], ['yard', 13], ['field', 24]]) {
    playAR({ energy: 10, set: { space } });                       // the phone held level: the crosshair is on the horizon
    assert.equal(G.self.target, null);
    assert.equal(Client.useGadget('nade'), true); assert.deepEqual(spot(), ['nade', far], space + ': a level phone throws to the far ring, not 26 m');
  }
  playAR({ energy: 10, set: { space: 'room' }, pose: { pitch: -28 } });     // looking down at the floor about 3 m ahead
  assert.equal(Client.useGadget('nade'), true); const near3 = spot()[1];
  assert.ok(Math.abs(near3 - EYE / Math.tan(28 * U.DEG)) < 0.25, 'the floor under the crosshair, when it is nearer than the ring: ' + near3);
  playAR({ energy: 10, hit: 'gps', set: { space: 'room' }, others: [P('p2', { name: 'Bo', x: 0, z: -15, acc: 6 })] });
  step(0.3); sent.length = 0;
  assert.equal(G.self.target && G.self.target.id, 'p2');
  assert.equal(Client.useGadget('nade'), true); assert.deepEqual(spot(), ['nade', 15], 'a friend in the sights 15 m away: at their feet, whatever the space');
});

test('AR: hit modes use the camera as v1 did', () => {
  const others = [P('p2', { x: 0, z: -15, acc: 6 }), P('p3', { x: 15, z: 0, acc: 6, hp: 30 })];
  const pull = (hit, pose) => { playAR({ hit, others, pose }); tap(); return out('fire')[0].hits.map((h) => h.id); };
  assert.deepEqual(pull('both', { seen: false }), [], 'the camera sees nobody');
  assert.deepEqual(pull('both', { seen: true }), ['p2']);
  assert.deepEqual(pull('both', { seen: null }), ['p2'], 'detector not running: location decides');
  assert.deepEqual(pull('gps', { seen: false }), ['p2']);
  assert.deepEqual(pull('cam', { seen: true, yaw: 250 }), ['p3'], 'camera only: the weakest opponent');
  assert.deepEqual(pull('cam', { seen: null }), []);
  assert.deepEqual(pull('both', { seen: true, anchor: true, fix: null }), [], 'no fix and two opponents: undecidable');
  playAR({ hit: 'both', others: [others[0]], pose: { seen: true, anchor: true, fix: null, yaw: 77 } }); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p2'], 'no fix, one opponent: the camera is enough');
  playAR({ hit: 'gps', others: [P('p2', { x: 0, z: -15, acc: 6, away: true })] }); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'players who lost their connection are not targets');
  playAR({ hit: 'gps', mode: 'team', team: 1, others: [P('p2', { x: 0, z: -15, acc: 6, team: 1 })] }); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'nor are team mates');
});

test('AR: a shot at somebody who is out counts for nobody, and for nobody somewhere else either (SPEC 13.20)', () => {
  const others = [P('p2', { x: 0, z: -7, acc: 6, alive: false }), P('p3', { x: 21.6, z: 12.5, acc: 6 })];           // p2 is out 7 m ahead, p3 is in, 25 m away and 120 degrees to the side
  playAR({ hit: 'both', others, pose: { seen: true } }); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'GPS says that the one who is out stands there, and the last one left does not');
  assert.equal(G.self.target, null, 'nor does their name stand under the dot');
  step(0.3); sent.length = 0; G.pose.yaw = 120; step(0.2); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p3'], 'turned to the one who is in: they are hit');
  // no GPS: the lock has kept the one I tagged (render/lock.js)
  const Lock = ctx.mods.Lock = { out: null, refused: (t) => vain.push(t) }, vain = [];
  try {
    for (const hit of ['both', 'cam']) {
      playAR({ hit, others: others.map((p) => ({ ...p, x: null, z: null, acc: null })), pose: { seen: true, fix: null, heading: null } }); step(0.3); sent.length = 0; vain.length = 0;
      assert.equal(G.self.target.id, 'p3', 'nobody knows better: the last one left');
      Lock.out = 'p2'; step(0.2); assert.equal(G.self.target, null); assert.equal(vain.length, 0, 'looking alone is no shot');
      tap(); assert.deepEqual(out('fire')[0].hits, [], hit); assert.equal(vain.length, 1, 'the lock hears that a shot was refused');
      step(0.3); sent.length = 0; Lock.out = null; step(0.2); tap();
      assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p3']);
    }
    // the lock stays on somebody who is out and stands beside the dot: that says nothing about where the dot is
    playAR({ hit: 'gps', others, pose: { seen: false } }); step(0.3); G.pose.yaw = 120; Lock.out = 'p2'; step(0.2); sent.length = 0; vain.length = 0; tap();
    assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p3'], 'GPS decides here, and the one it points at is in'); assert.equal(vain.length, 0);
  } finally { delete ctx.mods.Lock; }
});

test('AR: the weapon cone and range apply; a blast claims pellets by distance', () => {
  const at = (deg, dist) => [P('p2', { x: dist * Math.sin(deg * U.DEG), z: -dist * Math.cos(deg * U.DEG), acc: 5 })];
  const pull = (slots, others) => { playAR({ hit: 'gps', others, profile: { slots } }); tap(); return out('fire')[0].hits; };
  // 15 m, both fixes 5 m: base cone atan(8/15) = 28 degrees
  assert.equal(pull(['pulse', 'scatter'], at(25, 15)).length, 1, 'pulse: inside 28 degrees');
  assert.equal(pull(['longshot', 'scatter'], at(25, 15)).length, 0, 'longshot: cone x0.6 = 17 degrees');
  assert.equal(pull(['longshot', 'scatter'], at(15, 15)).length, 1);
  assert.equal(pull(['scatter', 'pulse'], at(38, 15)).length > 0, true, 'scatter: cone x1.5 = 42 degrees');
  assert.equal(pull(['pulse', 'scatter'], at(38, 15)).length, 0);
  assert.equal(pull(['scatter', 'pulse'], at(0, 35)).length, 0, 'beyond scatter range + both accuracies');
  assert.equal(pull(['pulse', 'scatter'], at(0, 35)).length, 1);
  const close = pull(['scatter', 'pulse'], at(0, 3)), mid = pull(['scatter', 'pulse'], at(0, 10)), far = pull(['scatter', 'pulse'], at(0, 18));
  assert.equal(close.length, 8); assert.equal(mid.length, 5); assert.equal(far.length, 1);
  for (const h of close) assert.deepEqual(h, { id: 'p2', zone: 'body', dist: 3 });
});

// ---- a shot is judged by the picture of its own moment (SPEC 11.2.1): the detector's answer comes a little later
const lateAR = (o = {}) => { playAR({ hit: 'both', others: [P('p2', { x: 0, z: -4 }), P('p3', { x: 9, z: 9 })], ...o, pose: { seen: false, vision: 'on', found: null, box: null, ...o.pose } }); };
const found = (o = {}) => ({ yaw: 0, pitch: -5, hw: 4, hh: 11, at: T, m: 4, part: 0, away: 4, id: 7, ...o });
test('AR: nobody was seen when the trigger was pulled, but the picture of that moment shows them: the shot counts after all, once', () => {
  lateAR(); tap(); const f = out('fire')[0]; assert.deepEqual(f.hits, []); assert.ok(f.n > 0, 'the shot stays open'); assert.equal(G.self.stats.hits, 0);
  step(0.1); assert.equal(out('late').length, 0); G.pose.found = found({ at: T - 0.09 }); step(1 / 60);
  assert.deepEqual(out('late'), [{ t: 'late', n: f.n, hits: [{ id: 'p2', zone: 'body', dist: 4 }] }]); assert.equal(G.self.stats.hits, 1);
  G.pose.found = found(); step(0.5); assert.equal(out('late').length, 1, 'once');
  for (const [name, x, wait] of [['beside the shot', { yaw: 7 }, 0.1], ['over their head', { pitch: -13.5 }, 0.1], ['a picture from long before', { at: -9 }, 0.1], ['too late', {}, 0.9]]) {
    lateAR(); tap(); step(wait); G.pose.found = found({ at: T - 0.05, ...x }); step(0.3); assert.equal(out('late').length, 0, name);
  }
  lateAR({ pose: { yaw: 7, heading: 7 } }); tap(); G.pose.yaw = 60; G.pose.heading = 60; step(0.1); G.pose.found = found({ yaw: 7, at: T - 0.09 }); step(1 / 60); assert.equal(out('late').length, 1, 'the direction of the shot counts, not where I look by now');
  lateAR({ pose: { seen: true, box: { x: 1, y: 1, w: 9, h: 90, m: 4, part: 0, away: 4, id: 1, cut: false } } }); tap(); assert.equal(out('fire')[0].hits.length, 1); assert.equal(out('fire')[0].n, undefined, 'somebody was hit: nothing is left open');
  lateAR({ others: [] }); tap(); assert.equal(out('fire')[0].n, undefined, 'nobody to tag');
});
test('AR: swung from somebody who is out to the friend beside them before the next look: the shots stay open, and count when it shows who stands there', () => {
  const others = [P('p2', { x: 0, z: -4, acc: 5, alive: false }), P('p3', { x: 10.4, z: -6, acc: 5 })], body = { x: 384, y: 100, w: 76, h: 220 }, box = { x: 390, y: 110, w: 60, h: 180, m: 4, part: 0, away: 4, id: 7, yaw: 0, cut: false, body }; View.w = 844;
  try { for (const beside of [true, false]) {
    lateAR({ others, pose: { seen: true, box: { ...box, body: { ...body } }, found: found() } }); step(0.1); tap(); assert.deepEqual(out('fire')[0].hits, []); assert.equal(out('fire')[0].n, undefined, 'the dot is on them: nobody is hit, and that is final');
    step(0.3); sent.length = 0; if (beside) { G.pose.yaw = G.pose.heading = 60; G.pose.box.body.x = -700; } step(0.05); tap(); const f = out('fire')[0]; assert.deepEqual(f.hits, []); assert.equal(f.n > 0, beside, 'beside them by now: who knows who that is');
    step(0.15); if (beside) G.pose.box = { ...box, m: 12, away: 12, id: 8, yaw: G.pose.yaw, body }; G.pose.found = beside ? found({ yaw: 60, at: T - 0.12, id: 8, m: 12, away: 12 }) : found({ at: T - 0.12 }); step(1 / 60);
    assert.deepEqual(out('late').map((m) => m.hits[0].id), beside ? ['p3'] : []);
  } } finally { View.w = 0; }
});
test('AR: two nearly in line, and the dot has just gone over from my team-mate, or from somebody who is out, to the opponent behind them, under their arm: that shot stays open, and counts when the next look shows who stands there', () => {
  const box = { x: 390, y: 110, w: 60, h: 180, m: 4, part: 0, away: 4, id: 7, yaw: 0, cut: false, body: { x: 384, y: 100, w: 76, h: 220 } }, by = (o) => () => ({ part: 'arms', off: 1, beside: false, other: false, ...o }); View.w = 844;
  try { for (const [who, mate] of [['my team-mate', { team: 1 }], ['somebody who is out', { team: 0, alive: false }]]) for (const other of [true, false]) {
    const say = `${who}, ${other ? 'and somebody stands there' : 'the dot is on them'}: `, others = [P('p2', { x: 0, z: -4, acc: 3, ...mate }), P('p3', { x: 2.5, z: -20, acc: 3 })], a = { id: 7, yaw: 0, pitch: -5, side: 0.1, up: 0.2, down: 0.2, away: 4, m: 4, part: 0, at: T, miss: 0 }, b = { ...a, id: 8, yaw: 7, away: 20, m: 20 };
    lateAR({ mode: 'team', team: 1, others, pose: { seen: true, box: { ...box, meets: by({ other }) }, others: [a, b], found: found() } }); if (other) G.pose.yaw = G.pose.heading = 6; step(0.05); for (const o of G.pose.others) o.at = T; tap(); const f = out('fire')[0]; assert.deepEqual(f.hits, [], say); assert.equal(f.n > 0, other, say + 'open'); assert.equal(f.near, undefined, say + 'no round whistles past somebody it may have hit');
    step(0.1); for (const o of G.pose.others) o.at = T - 0.06; if (other) G.pose.box = { ...box, m: 20, away: 20, id: 8, yaw: 7, meets: by() }; G.pose.found = other ? found({ yaw: 7, at: T - 0.06, id: 8, m: 20, away: 20, hw: 4, meets: by() }) : found({ at: T - 0.06, meets: by() }); step(1 / 60);
    assert.deepEqual(out('late').flatMap((m) => m.hits.map((h) => h.id)), other ? ['p3'] : [], say);
  }
  lateAR({ pose: { seen: true, box: { ...box, meets: by({ other: true }) }, found: found() } }); tap(); assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p2'], 'an opponent in front of an opponent: one shot, one hit, at once'); assert.equal(out('fire')[0].n, undefined);
  } finally { View.w = 0; }
});
test('AR: every open shot of a burst and every pellet of a blast counts, and only those that were on them', () => {
  lateAR({ profile: { slots: ['scatter', 'pulse'] } }); tap(); step(0.1); G.pose.found = found({ away: 2, m: 2, at: T - 0.05 }); G.players.get('p2').rz = -2; step(1 / 60);
  const n = out('late')[0].hits.length; assert.ok(n >= 7, 'a blast from 2 m: ' + n);
  lateAR(); G.input.fire = true; step(0.35); G.input.fire = false; const shots = out('fire'); assert.ok(shots.length >= 3); assert.equal(new Set(shots.map((m) => m.n)).size, shots.length);
  G.pose.found = found({ at: T - 0.15 }); step(1 / 60); assert.equal(out('late').length, shots.length);
});
test('AR: before the first look is back a shot waits for it: GPS decides only when no answer comes', () => {
  lateAR({ pose: { seen: null } }); tap(); assert.deepEqual(out('fire')[0].hits, [], 'it may be a wall'); step(0.2); G.pose.seen = false; step(0.8); assert.equal(out('late').length, 0, 'a wall it was');
  lateAR({ pose: { seen: null } }); tap(); step(1); assert.deepEqual(out('late').map((m) => m.hits[0].id), ['p2'], 'no answer: compass and GPS');
  for (const vision of ['off', 'loading', 'failed', undefined]) { lateAR({ pose: { seen: null, vision } }); tap(); assert.equal(out('fire')[0].hits.length, 1, vision + ': no detector, no waiting'); assert.equal(out('fire')[0].n, undefined); }
});

test('AR: too black to see anybody for a long while: compass and GPS decide, and at once, about those whose own phone says that it is dark', () => {
  const dark = (o) => ({ others: [P('p2', { x: 0, z: -4, dark: true }), P('p3', { x: 9, z: 9, dark: true })], ...o });
  lateAR(dark({ pose: { seen: null, blind: true } })); tap(); assert.equal(out('fire')[0].hits[0].id, 'p2'); assert.equal(G.self.stats.hits, 1); step(1); assert.equal(out('late').length, 0);
  lateAR(dark({ pose: { seen: null, blind: true, yaw: 240, heading: 240 } })); tap(); step(1); assert.equal(out('fire')[0].hits.length + out('late').length, 0, 'nobody is there');
  lateAR(dark({ hit: 'cam', pose: { seen: null, blind: true } })); tap(); step(1); assert.equal(out('fire')[0].hits.length + out('late').length, 0, 'the host said: only what the camera sees');
  lateAR({ pose: { seen: null, blind: true } }); tap(); step(1); assert.equal(out('fire')[0].hits.length + out('late').length, 0, 'their cameras see daylight: it is my hand that is black, and a wall stays a wall');
  lateAR({ others: [P('p2', { x: 0, z: -4 })], pose: { seen: null, blind: true } }); tap(); step(1); assert.equal(out('fire')[0].hits.length + out('late').length, 0, 'in a duel as well');
  lateAR({ pose: { seen: null, vision: 'failed' } }); tap(); assert.equal(out('fire')[0].hits.length, 1, 'no detector at all: as ever');
});
test('AR: my phone tells the others when its picture is dark', () => {
  lateAR({ pose: { dark: true } }); step(0.2); assert.equal(out('in').pop().dark, true); G.pose.dark = false; step(0.2); assert.equal(out('in').pop().dark, undefined);
  host.snap([P('me'), P('p2', { dark: true })]); assert.equal(G.players.get('p2').dark, true); host.snap([P('me'), P('p2')]); assert.equal(G.players.get('p2').dark, false, 'not said: it is not');
});

test('AR: after a swing from the friend I hit to the one beside them the next shot is not theirs again; one who comes back after a while may be anybody', () => {
  // three metres away, a metre apart, and both phones say "15 m": GPS has them somewhere, a little nearer to p2
  const box = (id) => ({ x: 380, y: 100, w: 80, h: 250, score: 0.8, cut: false, m: 3, part: 0, away: 3, id });
  const start = () => { playAR({ hit: 'both', others: [P('p2', { x: 1, z: -4, acc: 15 }), P('p3', { x: -3, z: -5, acc: 15 })], pose: { seen: true, box: box(1), fix: fixAt(0, 0, 15), acc: 15 } }); tap(); return out('fire').pop().hits[0].id; };
  const next = (yaw, id) => { G.pose.yaw = yaw; G.pose.heading = yaw; G.pose.box = box(id); step(0.3); tap(); const h = out('fire').pop().hits; return h.length ? h[0].id : null; };
  assert.equal(start(), 'p2'); assert.equal(next(0, 1), 'p2', 'still the same one'); assert.equal(next(18, 2), 'p3', 'the phone swung to the one beside them'); assert.equal(next(18, 2), 'p3', 'and stays there'); assert.equal(next(0, 3), 'p2', 'and back');
  start(); G.pose.seen = false; G.pose.box = null; step(6); G.pose.seen = true; assert.equal(next(10, 2), 'p2', 'long after it whoever fits best');
});

test('AR: two friends in the picture: whoever stands beside the one in my sights helps to tell who that is', () => {
  // twenty metres away, twenty degrees apart, my compass twenty degrees off: the left one stands where the phones have the right one
  const at = (deg) => ({ x: 20 * Math.sin(deg * U.DEG), z: -20 * Math.cos(deg * U.DEG), acc: 5 }), box = (id, yaw) => ({ x: 400, y: 150, w: 25, h: 70, score: 0.8, cut: false, m: 20, part: 0, away: 20, id, yaw });
  const pull = (yaw, others) => { playAR({ hit: 'both', set: { space: 'field' }, others: [P('p2', at(-10)), P('p3', at(10))], pose: { seen: true, yaw, heading: yaw, box: box(1, yaw), others, fix: fixAt(0, 0, 5), acc: 5 } }); tap(); const h = out('fire').pop().hits; return h.length ? h[0].id : null; };
  const body = (id, yaw, o = {}) => ({ id, yaw, m: 20, away: 20, part: 0, miss: 0, at: T, ...o });
  assert.equal(pull(10, [body(1, 10)]), 'p3', 'alone in the picture'); assert.equal(pull(10, [body(1, 10), body(2, 30)]), 'p2', 'the other one stands to the right'); assert.equal(pull(30, [body(2, 10), body(1, 30)]), 'p3');
  assert.equal(pull(10, [body(1, 10), body(2, 30, { at: T - 2 })]), 'p3', 'seen two seconds ago: they may be anywhere'); assert.equal(pull(10, [body(1, 10), body(2, 30, { miss: 1 })]), 'p3', 'the last look no longer shows them'); assert.equal(pull(10, null), 'p3', 'no detector that tells');
  // p4 is out and stands to the left of p2: they are still one of the people in the picture
  playAR({ hit: 'both', set: { space: 'field' }, others: [P('p2', at(10)), P('p3', at(40)), P('p4', { ...at(-10), alive: false })], pose: { seen: true, yaw: 10, heading: 10, box: box(1, 10), others: [body(1, 10), body(2, -10)], fix: fixAt(0, 0, 5), acc: 5 } }); tap(); assert.equal(out('fire').pop().hits[0]?.id, 'p2', 'the one who is out stands beside them');
});
test('AR: phones that are more wrong than they say: in a room whoever the camera shows is one of us; outside a second of shots at the same person is enough', () => {
  // three metres away, both phones say "10 m" (a room) or "5 m" (a yard), and GPS has everybody somewhere else
  const box = (id, m = 3) => ({ x: 380, y: 100, w: 80, h: 250, score: 0.8, cut: false, m, part: 0, away: m, id, yaw: 0 });
  const start = (space, others, acc, m, id = 1) => { playAR({ hit: 'both', set: { space }, others, pose: { seen: true, box: box(id, m), fix: fixAt(0, 0, acc), acc } }); };
  const pull = () => { step(0.15); sent.length = 0; tap(); const h = out('fire').pop().hits; return h.length ? h[0].id : null; };
  const room = [P('p2', { x: 38, z: -4, acc: 10 }), P('p3', { x: -52, z: 9, acc: 10 })];
  start('room', room, 10); assert.equal(pull(), 'p2', 'in a room the first shot counts');
  start('field', room, 10); assert.equal(pull(), null, 'in a field nobody of us stands there');
  // a yard: 13 m wrong and "5 m" on both phones
  const yard = [P('p2', { x: 19, z: -8, acc: 5 }), P('p3', { x: -26, z: 9, acc: 5 })];
  start('field', yard, 5, 8); assert.equal(pull(), null, 'not at once'); step(0.4); assert.equal(pull(), null); step(0.4); assert.equal(pull(), 'p2', 'the third shot, a second later, at the same person'); assert.equal(pull(), 'p2', 'and from then on');
  G.pose.box = box(2, 8); assert.equal(pull(), null, 'somebody else: from the start again');
  start('field', yard, 5, 8); step(3); assert.equal(pull(), null, 'only looking at them says nothing');
  const wrong = [P('p2', { x: 5, z: 60, acc: 5 }), P('p3', { x: 60, z: 30, acc: 5 })]; start('field', wrong, 5, 60); for (let i = 0; i < 8; i++) { assert.equal(pull(), null, 'a walker, and everybody is behind me'); step(0.4); }
  const near = [P('p2', { x: 0, z: -6, acc: 5 }), P('p3', { x: 9, z: 9, acc: 5 })]; start('field', near, 5, 70); for (let i = 0; i < 8; i++) { assert.equal(pull(), null, 'a walker far behind the wall they stand behind'); step(0.4); }
});
test('AR: a shot that hits a drone and, a moment later, a friend is one hit of one shot', () => {
  lateAR({ profile: { slots: ['scatter', 'pulse'] }, others: [P('p2', { x: 0, z: -4 }), P('p3', { x: 9, z: 9 }), P('b1', { bot: 2, x: 0, z: -7 })] }); tap();
  assert.ok(out('fire')[0].hits.length > 0 && out('fire')[0].hits.length < 8, 'some pellets reach the drone'); const f = out('fire')[0]; assert.ok(f.n > 0); assert.equal(G.self.stats.hits, 1);
  step(0.1); G.pose.found = found({ at: T - 0.09 }); step(1 / 60); assert.equal(out('late').length, 1); assert.equal(G.self.stats.shots, 1); assert.equal(G.self.stats.hits, 1, 'no more hits than shots');
});

test('AR: my page was loaded again and my phone has no place yet: the host says where I stood, and there I am', () => {
  playAR({ hit: 'both', others: [P('p2', { x: 0, z: -17, acc: 5 })], pose: { fix: null, anchor: true } }); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 4, z: -6, yaw: 0 }] }); step(0.2); near(G.self.x, 4, 1e-6); near(G.self.z, -6, 1e-6);
  G.pose.fix = fixAt(5, -7, 5); G.pose.anchor = false; step(0.2); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 20, z: 20, yaw: 0 }] }); step(0.1); near(G.self.x, 5, 1e-6, 'with a fix of my own nobody tells me where I am');
});

test('AR: how far away somebody is, the camera knows better than two phones that are 15 m wrong: a blast across the room is a whole blast', () => {
  const box = (m, o) => ({ x: 300, y: 40, w: 200, h: 300, score: 0.8, cut: false, m, part: 0, id: 1, ...o });
  const pull = (b, others = [P('p2', { x: 0, z: -17, acc: 15 })], pose = {}) => { playAR({ hit: 'both', others, profile: { slots: ['scatter', 'pulse'] }, pose: { seen: true, box: b, fix: fixAt(0, 0, 15), acc: 15, ...pose } }); tap(); return out('fire')[0].hits; };
  const near2 = pull(box(2.2)); assert.equal(near2.length, 8, 'the phones say 17 m, the picture 2.2 m'); for (const h of near2) assert.deepEqual(h, { id: 'p2', zone: 'body', dist: 2.2 });
  assert.equal(pull(box(0, { cut: true, away: 1.3 })).length, 8, 'cut off by the edge of the picture: right in front of me');
  assert.equal(pull(box(17)).length, 2, 'as far as the phones say');
  assert.equal(pull(box(2.2), [P('p2', { x: 0, z: -17, acc: 4 })], { fix: fixAt(0, 0, 4), acc: 4 })[0].dist, 2.86, 'phones that say 4 m and are 15 m wrong: what is seen whole is believed (the host still takes no more than both phones can be wrong)');
  assert.equal(pull(box(2.2), undefined, { fix: null, anchor: true }).length, 8, 'no position of mine: the camera alone');
  const blind = pull(null, [P('p2', { x: 0, z: -12, yaw: 180, acc: 15 })], { seen: null, vision: 'failed', box: null }); assert.ok(blind.length && Math.abs(blind[0].dist - 12) < 0.01, 'no camera: as far as the two phones say');
});

test('AR: a shot into the empty corner beside them, where the camera knows how they stand: nobody is hit, it whistles by, and it is no shot that was refused', () => {
  const box = (meets, o) => ({ x: 300, y: 40, w: 200, h: 300, score: 0.8, cut: false, m: 6, away: 6, part: 0, id: 1, yaw: 0, meets, ...o }), other = { id: 1, yaw: 0, pitch: 0, side: 0.1, up: 0.15, down: 0.15, away: 6, m: 6, part: 0, at: T, miss: 0 };
  const pull = (meets, slots = ['pulse', 'scatter'], n = 1) => { playAR({ hit: 'both', profile: { slots }, others: [P('p2', { x: 0, z: -6, acc: 5 })], pose: { seen: true, box: box(meets), others: [{ ...other, at: T + 0.3 }], fix: fixAt(0, 0, 5), acc: 5 } }); for (let i = 0; i < n; i++) { G.pose.others[0].at = T; tap(); step(0.5); } return out('fire'); };
  const asked = []; let f = pull((yaw, pitch, t, more) => { asked.push([yaw, pitch, t, more]); return { part: 'legs', off: 2, beside: true }; }); assert.deepEqual(f[0].hits, []); assert.deepEqual(f[0].near[0], 'p2'); assert.equal(f[0].n, undefined, 'no look will tell more than this one'); assert.equal(G.self.target.id, 'p2', 'the plate stays'); assert.ok(asked.length >= 1);
  f = pull(() => ({ part: 'legs', off: 2, beside: true }), undefined, 6); assert.ok(f.every((m) => !m.hits.length), 'whoever goes on like that hits nobody either');
  for (const m of [() => null, () => ({ part: 'legs', off: 0.2, beside: false }), undefined]) assert.equal(pull(m)[0].hits.length, 1, 'on them, or nobody knows: it counts');
  f = pull((yaw, pitch, t, more) => ({ part: 'legs', off: 2, beside: !(more > 0) }), ['scatter', 'pulse']); assert.ok(f[0].hits.length, 'a blast is wider');
});

test('AR: drones are ray-tested like on the range, and the nearer target wins', () => {
  playAR({ hit: 'gps', profile: { slots: ['longshot', 'pulse'] }, others: [P('b1', { bot: 2, x: 0, z: -12 })] });
  G.input.ads = true; step(0.3); tap();
  let f = out('fire')[0];
  assert.equal(f.hits.length, 1); assert.equal(f.hits[0].id, 'b1'); assert.equal(f.hits[0].zone, 'head'); near(f.hits[0].dist, 12 - 0.229, 0.011);
  step(1.3); sent.length = 0; G.pose.yaw = 20; step(0.2); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'a drone needs real aim: 20 degrees off is a miss');
  playAR({ hit: 'gps', profile: { slots: ['longshot', 'pulse'] }, others: [P('b1', { bot: 2, x: 0, z: -12 }), P('p2', { x: 0, z: -6, acc: 5 })] });
  G.input.ads = true; step(0.3); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['p2'], 'the person in front of the drone takes it');
  playAR({ hit: 'gps', profile: { slots: ['longshot', 'pulse'] }, others: [P('b1', { bot: 2, x: 0, z: -12 }), P('p2', { x: 0, z: -30, acc: 5 })] });
  G.input.ads = true; step(0.3); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.id), ['b1'], 'the drone in front of the person takes it');
  // touch aim assist bends shots into drones but never into people
  playAR({ hit: 'gps', cfg: { aimAssist: true }, profile: { slots: ['longshot', 'pulse'] }, others: [P('b1', { bot: 2, x: 0, z: -15 })] });
  G.input.touch = true; G.input.ads = true; step(0.3); G.pose.pitch = Math.atan2(1 - EYE, 15) / U.DEG; G.pose.yaw = Math.atan2(0.5, 15) / U.DEG; step(1 / 60); tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => h.zone), ['body']);
});

test('AR lobby: raw GPS goes to the host until the match has an origin', () => {
  boot({ role: 'guest' }); host.welcome({ world: 'ar' }); host.lobby(undefined, { set: { world: 'ar' } });
  step(1.1);
  assert.deepEqual(out('in')[0], { t: 'in', lat: null, lon: null, acc: null, fix: false, cam: false, find: 'off' }, 'no fix yet');
  Object.assign(G.pose, { anchor: false, fix: { lat: 52.00012345, lon: 13.00054321, acc: 7.26, t: 0 }, acc: 7.26 }); sent.length = 0; step(1.1);
  assert.deepEqual(out('in')[0], { t: 'in', lat: 52.00012345, lon: 13.00054321, acc: 7.3, fix: true, cam: false, find: 'off' });
  // a phone that does not feel its own motion says so, 2 s after its camera came on; before that it is not said
  G.pose.ok = false; G.pose.camera = true; sent.length = 0; step(1.1); assert.ok(!('aim' in out('in').pop())); step(1.6); assert.equal(out('in').pop().aim, false); G.pose.ok = true; step(0.6); assert.equal(out('in').pop().aim, true); G.pose.ok = G.pose.camera = false; step(0.6); assert.ok(!('aim' in out('in').pop()), 'no camera: that is said already');
  host.phase('countdown', { countdown: 4, origin: { lat: 52.0001, lon: 13.0005 } }); sent.length = 0; step(0.2);
  const m = out('in')[0]; assert.ok('x' in m && !('lat' in m), 'arena metres once the origin exists'); near(m.z, -(52.00012345 - 52.0001) * 110540, 0.011);
});

// ------------------------------------------------------------------------------------------------ the feel round (SPEC 13)
const ME = (o = {}) => P('me', { name: 'Ada', x: -20, z: 21.3, yaw: 90, ...o });
const BOSS = (o = {}) => P('boss', { bot: 3, name: 'ANVIL', boss: 'anvil', hp: 600, hpMax: 600, x: -5, z: 21.3, ...o });
const UP = (id, o = {}) => P('u-' + id, { bot: 1, name: C.PERKS[id].name.toUpperCase(), perk: id, hp: 1, x: -5, z: 21.3, ...o });
const DRONE = (o = {}) => P('d1', { bot: 2, name: 'Mako', x: -5, z: 21.3, ...o });
const TAGGED = (by, to = 'me') => ({ k: 'kill', by, to, src: 'pulse', head: false, streak: 1, assists: [], first: false });

test('healing: G.self.healing while my health grows back, off 0.4 s after the last growth', () => {
  play({ role: 'guest' });
  const s = G.self, hp = (n, o) => { host.snap([ME({ hp: n, ...o })]); step(1 / 60); return G.self.healing; };
  assert.equal(s.healing, false);
  assert.equal(hp(60), false, 'losing health is not healing'); assert.equal(hp(60), false, 'neither is keeping it');
  assert.equal(hp(61), true, 'it grows');
  step(0.3); assert.equal(s.healing, true, 'snapshots that bring no new point do not switch it off');
  assert.equal(hp(62), true); step(0.33); assert.equal(s.healing, true, 'every growth keeps it on');
  step(0.1); assert.equal(s.healing, false, 'off 0.4 s after the last growth');
  assert.equal(hp(70), true, 'a step of 8 can be healing');
  assert.equal(hp(79), false, 'a jump of more than 8 is a med kit: off at once');
  assert.equal(hp(80), true);
  host.ev({ k: 'dmg', to: 'me', by: 'zz', amt: 10, src: 'pulse', zone: 'body', hp: 70, absorbed: 0 }); step(1 / 60);
  assert.equal(s.healing, false, 'under fire again');
  assert.equal(hp(71), true);
  assert.equal(hp(0, { alive: false }), false, 'down');
  assert.equal(hp(100, { alive: true }), false, 'a respawn is not healing'); assert.equal(s.alive, true);
  assert.equal(hp(100), false);
  host.ev({ k: 'dmg', to: 'me', by: 'zz', amt: 99, src: 'pulse', zone: 'body', hp: 1, absorbed: 0 }, TAGGED('zz'));
  host.ev({ k: 'spawn', id: 'me', x: -20, z: 21.3, yaw: 90 }); assert.equal(hp(100), false, 'nor is the spawn event with its full health');
  hp(50); assert.equal(hp(51), true);
  host.end(FFA_WIN()); assert.equal(s.healing, false, 'nothing heals on the results screen');
  // a paused practice match stands still, the healing with it
  play({ role: 'solo' });
  hp(60); assert.equal(hp(61), true); step(0.2);
  G.paused = true; step(3); assert.equal(G.self.healing, true);
  G.paused = false; step(0.1); assert.equal(G.self.healing, true); step(0.15); assert.equal(G.self.healing, false);
});

test('G.noHeal: the final minute of a match against people, only while it is played', () => {
  const at = (mode, mins, left) => { play({ role: 'guest', mode, team: mode === 'ffa' || mode === 'horde' ? 0 : 1, set: { mins } }); host.snap([ME({ team: G.players.get('me').team })], { left }); step(1 / 60); return G.noHeal; };
  assert.equal(at('ffa', 3, 61), false); assert.equal(at('ffa', 3, 60), true); assert.equal(at('ffa', 3, 0.5), true);
  assert.equal(at('team', 5, 30), true); assert.equal(at('zone', 10, 30), true);
  assert.equal(at('ffa', 1.5, 30), false, 'a match of 90 seconds or less heals to the end');
  assert.equal(at('horde', 5, 30), false, 'Last Stand keeps healing');
  // the clock runs into the final minute between two snapshots
  play({ role: 'guest', set: { mins: 3 } }); host.snap([ME()], { left: 60.1 });
  step(1 / 60); assert.equal(G.noHeal, false); step(0.05); assert.equal(G.noHeal, false); step(0.05); assert.ok(G.clock.left < 60); assert.equal(G.noHeal, true);
  assert.equal(G.noHeal, C.noHeal(G.set, G.clock.left));
  host.end(FFA_WIN()); assert.equal(G.noHeal, false, 'over: off with the result'); step(0.5); assert.equal(G.noHeal, false);
  // not before GO, not in the lobby
  boot({ role: 'guest' }); host.welcome({ mins: 3 }); host.phase('countdown', { countdown: 4 }); G.clock.left = 30; step(0.1); assert.equal(G.noHeal, false, 'the countdown');
  host.phase('play'); G.clock.left = 30; step(1 / 60); assert.equal(G.noHeal, true);
  host.phase('lobby'); assert.equal(G.noHeal, false); step(0.1); assert.equal(G.noHeal, false);
});

test('G.endAt: the moment the result arrived, 0 outside a finished match', () => {
  play({ role: 'guest' }); assert.equal(G.endAt, 0);
  step(0.5); const t = T;
  host.end(FFA_WIN()); assert.equal(G.endAt, t); assert.equal(G.endAt, G.now);
  step(2); host.end(FFA_WIN()); assert.equal(G.endAt, t, 'it stands while the results are up, whatever is repeated');
  host.phase('lobby'); assert.equal(G.endAt, 0, 'back in the lobby');
  play({ role: 'solo' }); step(1); host.end(FFA_WIN()); assert.equal(G.endAt, T);
  host.phase('countdown', { countdown: 4, n: 2 }); assert.equal(G.endAt, 0, 'play again: the next countdown');
  play({ role: 'guest' }); host.end(FFA_WIN()); assert.equal(G.endAt, T);
  setPhase('home'); assert.equal(G.endAt, 0, 'left for the home screen');
  play({ role: 'guest' }); host.phase('lobby'); assert.equal(G.endAt, 0, 'a match that was called off has no end moment');
});

test('one-life rounds: tagged out is out for the round - no life left, no respawn countdown', () => {
  const ONE = { mode: 'ffa', set: { lives: 1, mins: 3 } };
  play({ ...ONE, role: 'guest', others: [DRONE({ name: 'Viper', lives: 1 })] });
  const s = G.self;
  assert.equal(G.set.lives, 1); assert.equal(s.lives, 1); assert.equal(G.players.get('d1').lives, 1);
  host.ev({ k: 'dmg', to: 'me', by: 'd1', amt: 40, src: 'pulse', zone: 'body', hp: 0, absorbed: 0 }, TAGGED('d1'));
  assert.equal(s.alive, false); assert.equal(s.lives, 0); assert.equal(s.respawnAt, 0, 'no countdown'); assert.equal(s.killedBy, 'Viper');
  host.snap([ME({ alive: false, hp: 0, lives: 0 }), DRONE({ name: 'Viper', lives: 1 })]);
  G.input.fire = true; G.input.mz = 1; step(RULES.respawn + 2);
  assert.equal(s.alive, false, 'nothing brings me back by itself'); assert.equal(s.respawnAt, 0); assert.equal(s.lives, 0); assert.equal(out('fire').length, 0); assert.equal(s.x, -20);
  assert.equal(got('kill').length, 1); assert.equal(got('kill')[0].me, true);
  // the snapshot can be first, the kill event can be late or lost
  play({ ...ONE, others: [DRONE({ name: 'Viper', lives: 1 })] });
  host.snap([ME({ alive: false, hp: 0, lives: 0 }), DRONE({ name: 'Viper', lives: 1 })]);
  assert.equal(G.self.alive, false); assert.equal(G.self.lives, 0); assert.equal(G.self.respawnAt, 0);
  host.ev(TAGGED('d1')); assert.equal(G.self.lives, 0); assert.equal(G.self.respawnAt, 0); assert.equal(G.self.killedBy, 'Viper');
  // joining a round that is running: out until the next one, then in again with one life
  boot({ role: 'guest' }); host.welcome({ mode: 'team', lives: 1, mins: 3 }, 'play'); host.phase('play');
  host.snap([P('me', { team: 1, alive: false, hp: 0, lives: 0 }), P('a', { team: 2, lives: 1 })]); step(1 / 60);
  assert.equal(G.self.alive, false); assert.equal(G.self.lives, 0); assert.equal(G.self.respawnAt, 0);
  host.phase('lobby'); host.phase('countdown', { countdown: 4, n: 2 });
  assert.equal(G.self.alive, true); assert.equal(G.self.lives, 1);
  // respawn rounds, and the modes the switch does not reach, are as they were
  for (const o of [{ mode: 'ffa' }, { mode: 'team', team: 1 }, { mode: 'zone', team: 1, set: { lives: 1 } }]) {
    play(o); assert.equal(G.self.lives, 0, o.mode);
    host.ev(TAGGED('zz')); near(G.self.respawnAt, T + RULES.respawn, 1e-9, o.mode + ': back after the usual wait');
  }
  play({ mode: 'horde', set: { lives: 1 } }); assert.equal(G.self.lives, C.MODES.horde.lives, 'Last Stand always has its own lives');
  host.ev(TAGGED('zz')); assert.equal(G.self.lives, 2); near(G.self.respawnAt, T + RULES.respawn, 1e-9);
});

test('the lives switch follows the host as 0 or 1: welcome, lobby and phase all carry it', () => {
  boot({ role: 'guest' }); assert.equal(G.set.lives, 0);
  host.welcome({ lives: 1 }); assert.equal(G.set.lives, 1);
  host.lobby(undefined, { set: { lives: 0 } }); assert.equal(G.set.lives, 0);
  for (const junk of ['1', true, 2, -1, null, NaN, {}, [1]]) { host.lobby(undefined, { set: { lives: 1 } }); host.lobby(undefined, { set: { lives: junk } }); assert.equal(G.set.lives, 0, String(junk)); }
  host.phase('countdown', { countdown: 4, set: { lives: 1 } }); assert.equal(G.set.lives, 1); assert.equal(G.self.lives, 1);
  const { lives, ...old } = G.set;                                 // a host that says nothing about lives plays with respawns
  Client.onMessage({ t: 'lobby', set: old, players: [], canStart: false, why: '' }); assert.equal(lives, 1); assert.equal(G.set.lives, 0);
});

test('snapshots: boss, hpMax and perk reach the views checked', () => {
  play({ mode: 'horde', others: [BOSS(), UP('medic', { x: 3 }), DRONE({ x: 9 })] });
  const v = (id) => { const q = G.players.get(id); return [q.boss, q.hpMax, q.perk]; };
  assert.deepEqual(v('boss'), ['anvil', 600, null]); assert.equal(G.players.get('boss').hp, 600); assert.equal(G.players.get('boss').name, 'ANVIL');
  assert.deepEqual(v('u-medic'), [null, RULES.hp, 'medic']); assert.deepEqual(v('d1'), [null, RULES.hp, null]); assert.deepEqual(v('me'), [null, RULES.hp, null]);
  assert.equal(G.players.get('boss').foe, true); assert.equal(G.players.get('u-medic').foe, true, 'my shots reach an upgrade target');
  host.snap([ME(), BOSS({ boss: 'godzilla', hpMax: -5 }), UP('medic', { perk: 'toString' }), DRONE({ boss: 7, hpMax: 'lots', perk: {} })]);
  for (const id of ['boss', 'u-medic', 'd1']) assert.deepEqual(v(id), [null, RULES.hp, null], id + ': unknown ids and unusable numbers are dropped');
  for (const junk of [0, -1, NaN, Infinity, '600', null, [600]]) { host.snap([ME(), BOSS({ hpMax: junk })]); assert.deepEqual(v('boss'), ['anvil', RULES.hp, null], 'hpMax ' + String(junk)); }
  host.snap([ME(), BOSS({ hpMax: 810.5, hp: 400 }), DRONE({ hp: 30 })]); assert.deepEqual(v('boss'), ['anvil', 810.5, null]);
  host.ev({ k: 'spawn', id: 'boss', x: 4, z: 4, yaw: 0 }, { k: 'spawn', id: 'd1', x: 4, z: 8, yaw: 0 }); assert.equal(G.players.get('boss').hp, 810.5, 'a boss arrives with its own full health'); assert.equal(G.players.get('d1').hp, RULES.hp);
  host.snap([ME(), P('boss', { bot: 3 }), DRONE()]); assert.deepEqual(v('boss'), [null, RULES.hp, null], 'no longer said: no longer so');
});

test('G.ents.wave: boss, perks and pick are always there and always sane', () => {
  play({ mode: 'horde', others: [BOSS()] });
  const wave = (w, roster = [ME(), BOSS()]) => { host.snap(roster, { ents: { ...NO_ENTS(), wave: w } }); return G.ents.wave; };
  const NONE = { medic: 0, overclock: 0, plating: 0, siphon: 0 }, W = { n: 5, left: 3, next: 0 };
  const full = { ...W, boss: 'boss', perks: { medic: 1, overclock: 2, plating: 0, siphon: 3 }, pick: 0, chance: 0 };
  assert.deepEqual(wave(full), full); assert.notEqual(G.ents.wave, full, 'my own copy');
  assert.deepEqual(wave({ n: 2, left: 4, next: 6.5 }), { n: 2, left: 4, next: 6.5, boss: null, perks: NONE, pick: 0, chance: 0 }, 'a host that knows no bosses, upgrades or second chances');
  assert.deepEqual(wave({ ...W, boss: null, perks: NONE, pick: 11.4, chance: 7.3 }), { ...W, boss: null, perks: NONE, pick: 11.4, chance: 7.3 });
  for (const junk of [-3, 'soon', NaN, Infinity, null, {}]) assert.equal(wave({ ...full, chance: junk }).chance, 0, 'chance ' + String(junk));
  assert.equal(wave({ ...full, chance: 1e9 }).chance, C.CHANCE.hold, 'never longer than an ad may take');
  for (const junk of ['nobody', 7, {}, ['boss'], true, 'toString']) assert.equal(wave({ ...full, boss: junk }).boss, null, 'boss ' + String(junk));
  assert.equal(wave(full, [ME()]).boss, null, 'a boss that is not in the match');
  for (const junk of ['x', 7, null, [1, 2, 3, 4], true]) assert.deepEqual(wave({ ...full, perks: junk }).perks, NONE, 'perks ' + String(junk));
  assert.deepEqual(wave({ ...full, perks: { medic: -1, overclock: 2.7, plating: '3', siphon: NaN, extra: 9, toString: 4 } }).perks, { ...NONE, overclock: 2 }, 'whole counts of the four upgrades, nothing else');
  assert.deepEqual(wave({ ...full, perks: { medic: 1e9, overclock: 50, plating: Infinity, siphon: 3 } }).perks, { medic: C.PERKS.medic.max, overclock: C.PERKS.overclock.max, plating: 0, siphon: 3 }, 'never more than an upgrade can be taken');
  for (const junk of [-3, 'soon', NaN, Infinity, null, {}]) assert.equal(wave({ ...full, pick: junk }).pick, 0, 'pick ' + String(junk));
  assert.equal(wave({ ...full, pick: 1e9 }).pick, C.PICK_S);
  assert.deepEqual(wave({ n: 'x', left: null, next: -2, boss: 'boss' }), { n: 0, left: 0, next: 0, boss: 'boss', perks: NONE, pick: 0, chance: 0 });
  for (const junk of [7, 'x', [], [W], true, null]) assert.equal(wave(junk), null, 'wave ' + JSON.stringify(junk));
});

test('a boss is as big as its size says in every ray test; an upgrade target is a normal body', () => {
  const k = C.bossOf('anvil').size, R = C.BODY_R * k;
  assert.ok(k > 1.5);
  const fire = (other, x, y, z, o) => {
    play({ ...SNIPER, mode: 'horde', others: [other], ...o });
    if (o && o.cfg) G.input.touch = true;
    scoped(); aimAt(x, y, z); step(1 / 60);
    const target = G.self.target ? { ...G.self.target } : null;
    tap();
    return { hits: out('fire')[0].hits, e: got('shot')[0], target };
  };
  // over the head of a drone, in the chest of the boss
  assert.deepEqual(fire(DRONE(), -5, 2.2, 21.3).hits, [], 'a drone ends at ' + (C.HEAD_Y + C.HEAD_R).toFixed(2) + ' m');
  let r = fire(BOSS(), -5, 2.2, 21.3);
  assert.equal(r.hits.length, 1); assert.equal(r.hits[0].id, 'boss'); assert.equal(r.hits[0].zone, 'body'); near(r.hits[0].dist, (15 - R) / Math.cos(Math.atan2(2.2 - EYE, 15)), 0.011);
  assert.equal(r.e.hit.kind, 'player'); near(Math.hypot(r.e.hit.p[0] + 5, r.e.hit.p[2] - 21.3), R, 0.01, 'the tracer ends on the big body');
  assert.deepEqual([r.target.id, r.target.zone], ['boss', 'body'], 'and the crosshair reads it');
  r = fire(BOSS(), -5, C.HEAD_Y * k, 21.3);
  assert.equal(r.hits[0].zone, 'head', 'its head is up there too'); near(r.hits[0].dist, Math.hypot(15, C.HEAD_Y * k - EYE) - C.HEAD_R * k, 0.011);
  assert.deepEqual(fire(BOSS(), -5, (C.HEAD_Y + C.HEAD_R) * k + 0.15, 21.3).hits, [], 'over the head of the boss');
  // past the shoulder of a drone, in the side of the boss (on the north side: the fence runs 0.7 m south of this lane)
  assert.deepEqual(fire(DRONE(), -5, 1.0, 20.7).hits, []);
  assert.deepEqual(fire(BOSS(), -5, 1.0, 20.7).hits.map((h) => [h.id, h.zone]), [['boss', 'legs']], 'as high as the chest of a drone, it is still legs');
  assert.deepEqual(fire(BOSS(), -5, 1.0, 21.3 - R - 0.15).hits, [], 'past the boss');
  // an upgrade target is hit where a drone is hit, and nowhere else
  r = fire(UP('medic'), -5, 1.0, 21.3);
  assert.deepEqual(r.hits.map((h) => [h.id, h.zone]), [['u-medic', 'body']]); near(r.hits[0].dist, (15 - C.BODY_R) / Math.cos(Math.atan2(EYE - 1, 15)), 0.011);
  assert.deepEqual(fire(UP('medic'), -5, 2.2, 21.3).hits, [], 'not above it'); assert.deepEqual(fire(UP('medic'), -5, 1.0, 20.7).hits, [], 'not beside it');
  assert.equal(fire(UP('medic'), -5, 2.2, 21.3).target, null);
  // the crosshair tolerance starts at the boss's own outline
  const edge = Math.atan2(R, 15) / U.DEG, off = (other, deg) => { play({ mode: 'horde', others: [other] }); aimAt(-5, 1.0, 21.3); G.self.yaw += deg; step(1 / 60); return G.self.target && G.self.target.id; };
  assert.equal(off(BOSS(), edge + 0.5), 'boss'); assert.equal(off(BOSS(), edge + 1.2), null); assert.equal(off(DRONE(), edge + 0.5), null); assert.equal(off(UP('medic'), edge + 0.5), null);
  // touch aim assist: a near miss bends into the big body at the height it was aimed at, and the look slows down on it
  const ASSIST = { cfg: { aimAssist: true } };
  r = fire(BOSS(), -5, 2.3, 21.3 - R - 0.1, ASSIST);
  assert.deepEqual(r.hits.map((h) => [h.id, h.zone]), [['boss', 'body']]); near(Math.hypot(r.e.hit.p[0] + 5, r.e.hit.p[2] - 21.3), R, 1e-6); near(r.e.hit.p[1], 2.3, 0.08, 'not pulled down to drone height');
  assert.deepEqual(fire(DRONE(), -5, 1.0, 21.3 - R - 0.1, ASSIST).hits, [], 'the same shot past a drone is a miss');
  assert.deepEqual(fire(UP('medic'), -5, 1.0, 21.3 - R - 0.1, ASSIST).hits, []);
  play({ mode: 'horde', cfg: { aimAssist: true }, others: [BOSS()] }); G.input.touch = true; aimAt(-5, 2.2, 21.3); step(2 / 60);
  let before = G.self.yaw; G.input.lookX = 1; step(1 / 60); near(U.angDiff(G.self.yaw, before), 0.6, 1e-9, 'slow on the boss');
  play({ mode: 'horde', cfg: { aimAssist: true }, others: [UP('medic')] }); G.input.touch = true; aimAt(-5, 2.2, 21.3); step(2 / 60);
  before = G.self.yaw; G.input.lookX = 1; step(1 / 60); assert.ok(U.angDiff(G.self.yaw, before) > 0.6, 'not above an upgrade target');
  // the real world: drones of any size are ray-tested there too
  const real = (other) => { playAR({ hit: 'gps', mode: 'horde', ...SNIPER, others: [other] }); G.pose.pitch = Math.atan2(2.2 - EYE, 12) / U.DEG; G.input.ads = true; step(0.3); tap(); return out('fire')[0].hits.map((h) => [h.id, h.zone]); };
  assert.deepEqual(real(BOSS({ x: 0, z: -12 })), [['boss', 'body']]); assert.deepEqual(real(DRONE({ x: 0, z: -12 })), []); assert.deepEqual(real(UP('medic', { x: 0, z: -12 })), []);
  // somebody else's shot at the boss's head, drawn without a hit point from the host
  play({ mode: 'horde', others: [BOSS(), P('p2', { x: -5, z: 10 })] });
  host.ev({ k: 'shot', by: 'p2', w: 'pulse', o: [-5, EYE, 10], d: [0, 0, 1], n: 1, hits: [{ id: 'boss', zone: 'head' }] });
  near(got('shot')[0].hit.p[1], C.HEAD_Y * k, 1e-9);
  // the exported maths
  assert.equal(rayBody(0, EYE, 0, 0, Math.sin(Math.atan2(2.2 - EYE, 10)), -Math.cos(Math.atan2(2.2 - EYE, 10)), 0, -10), null);
  assert.equal(rayBody(0, EYE, 0, 0, Math.sin(Math.atan2(2.2 - EYE, 10)), -Math.cos(Math.atan2(2.2 - EYE, 10)), 0, -10, 0, k).zone, 'body');
  near(rayBody(0, 1, 0, 0, 0, -1, 0, -10, 0, k).t, 10 - R, 1e-9); near(rayBody(0, 1, 0, 0, 0, -1, 0, -10, 0.1, k).t, 10 - R - 0.1, 1e-9, 'grow comes on top of the size');
});

test('wave and perk events go on the bus checked: unknown ops, bosses and upgrades are dropped', () => {
  play({ mode: 'horde', others: [UP('medic'), UP('siphon', { x: -4, z: 19 })] });
  host.ev({ k: 'wave', n: 5, count: 4, boss: 'anvil' }, { k: 'wave', n: 6, count: 9 }, { k: 'wave', n: 10, count: 5, boss: 'godzilla' }, { k: 'wave', n: 'x', count: null, boss: {} });
  assert.deepEqual(got('wave'), [{ n: 5, count: 4, boss: 'anvil' }, { n: 6, count: 9, boss: null }, { n: 10, count: 5, boss: null }, { n: 0, count: 0, boss: null }]);
  const NO = { ids: [], id: null, by: null, at: null, mine: false };
  host.ev({ k: 'perk', op: 'offer', ids: ['u-medic', 'u-siphon', 'u-plating'] });
  host.ev({ k: 'perk', op: 'take', id: 'siphon', by: 'me', at: [-4, 1.1, 19] });
  host.ev({ k: 'perk', op: 'take', id: 'plating', by: 'p2', at: [1, 1.1, 2] }, { k: 'perk', op: 'gone', id: 'medic', by: 'me' });
  assert.deepEqual(got('perk'), [{ ...NO, op: 'offer', ids: ['u-medic', 'u-siphon', 'u-plating'] }, { ...NO, op: 'take', id: 'siphon', by: 'me', at: [-4, 1.1, 19], mine: true },
    { ...NO, op: 'take', id: 'plating', by: 'p2', at: [1, 1.1, 2] }, { ...NO, op: 'gone' }], 'one shape for all three');
  log.length = 0;
  host.ev({ k: 'perk', op: 'steal', id: 'medic' }, { k: 'perk' }, { k: 'perk', op: 'toString' }, { k: 'perk', op: ['take'], id: 'medic' }, { k: 'perk', op: 'take', id: 'toString', by: 'me', at: [0, 1, 0] },
    { k: 'perk', op: 'take', id: 7 }, { k: 'perk', op: 'take' }, { k: 'perk', op: 'offer', ids: 'u-medic' }, { k: 'perk', op: 'offer', ids: [] }, { k: 'perk', op: 'offer', ids: [7, null, {}, ''] }, { k: 'perk', op: 'offer' });
  assert.deepEqual(got('perk'), [], 'nothing of that is news');
  host.ev({ k: 'perk', op: 'offer', ids: ['a', 7, 'a', null, 'b', 'c', 'd', 'e', 'f'] });
  assert.deepEqual(got('perk')[0].ids, ['a', 'b', 'c', 'd'], 'ids: each once, no more than there are upgrades');
  host.ev({ k: 'perk', op: 'take', id: 'medic', by: 7, at: 'there' }, { k: 'perk', op: 'take', id: 'overclock', by: 'me', at: [0, NaN, 0] });
  const s = G.self;
  assert.deepEqual(got('perk').slice(1), [{ ...NO, op: 'take', id: 'medic', at: [-5, 1.1, 21.3] }, { ...NO, op: 'take', id: 'overclock', by: 'me', at: [s.x, 1.1, s.z], mine: true }],
    'a take always has a place: where that target hangs, or where I stand');
  host.end({ mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 5, board: [] }); log.length = 0;
  host.ev({ k: 'perk', op: 'gone' }, { k: 'wave', n: 6, count: 3 }); assert.equal(log.length, 0, 'not after the match');
});

test('an upgrade target never looks like a tag: no feed line, no streak, no hit marker, nothing predicted', () => {
  play({ ...SNIPER, mode: 'horde', others: [UP('medic')] });
  const s = G.self, wave = { n: 5, left: 0, next: 0, boss: null, perks: { medic: 0, overclock: 0, plating: 0, siphon: 0 }, pick: 9, chance: 0 };
  host.snap([ME({ hp: 40, lives: 2 }), UP('medic')], { ents: { ...NO_ENTS(), wave } });
  scoped(); aimAt(-5, C.HEAD_Y, 21.3); step(1 / 60);
  assert.deepEqual([s.target.id, s.target.zone], ['u-medic', 'body'], 'it has no head to go for, wherever it is hit');
  tap();
  assert.deepEqual(out('fire')[0].hits.map((h) => [h.id, h.zone]), [['u-medic', 'body']], 'my shot claims it like any drone: the host decides');
  assert.equal(got('shot')[0].hit.id, 'u-medic'); assert.equal(got('shot')[0].hit.zone, 'body'); assert.equal(s.stats.heads, 0);
  log.length = 0;
  // a host that words it as a tag all the same
  host.ev({ k: 'dmg', to: 'u-medic', by: 'me', amt: 1, src: 'longshot', zone: 'head', hp: 0, absorbed: 0 }, { k: 'kill', by: 'me', to: 'u-medic', src: 'longshot', head: true, streak: 2, assists: [], first: true });
  assert.deepEqual(log, [], 'no damage number, no hit marker, no feed line, no streak, no headshot call');
  const v = G.players.get('u-medic'); assert.equal(v.alive, true); assert.equal(v.hp, 1); assert.equal(v.diedAt, -9);
  host.ev({ k: 'perk', op: 'take', id: 'medic', by: 'me', at: [-5, 1.1, 21.3] });
  assert.deepEqual(log.map((e) => e.name), ['perk', 'say']); assert.equal(got('say')[0].line, 'perk_medic', 'the announcer names what I took');
  assert.equal(G.players.has('u-medic'), true, 'it leaves when the host takes it off the roster'); assert.equal(s.hp, 40); assert.equal(s.lives, 2); assert.deepEqual(G.ents.wave, wave, 'and what it gives comes with the snapshot');
  host.snap([ME({ hp: 100, lives: 3 })], { ents: { ...NO_ENTS(), wave: { ...wave, perks: { ...wave.perks, medic: 1 }, pick: 0 } } }); step(1 / 60);
  assert.equal(G.players.has('u-medic'), false); assert.equal(s.hp, 100); assert.equal(s.lives, 3); assert.equal(G.ents.wave.perks.medic, 1); assert.equal(s.healing, false, 'the Medic is no slow healing');
  // a drone that falls is still a tag
  play({ mode: 'horde', others: [DRONE()] });
  host.ev(TAGGED('me', 'd1')); assert.equal(got('kill').length, 1); assert.equal(got('hitconfirm').length, 1);
});

test('results: reason last, rows with out and the blaster, bosses and secs as whole numbers', () => {
  play({ mode: 'ffa', set: { lives: 1, mins: 3 }, profile: { xp: 0 } });
  const result = { mode: 'ffa', reason: 'last', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, secs: 74,
    board: BOARD({ k: 2, a: 0, heads: 0, out: false, w: 'longshot' }, [{ ...VIPER, out: true, w: 'volt' }]) };
  host.end(result);
  assert.equal(G.phase, 'end'); assert.equal(G.result.reason, 'last'); assert.equal(G.result.secs, 74); assert.equal(G.result.bosses, 0);
  assert.equal(G.result.outcome, 'win', 'my verdict rides on the result: win | lose | draw');
  assert.deepEqual(G.result.board.map((r) => [r.id, r.out, r.w]), [['me', false, 'longshot'], ['b1', true, 'volt']]);
  assert.deepEqual(got('say'), [{ line: 'win', text: 'Victory!' }]);
  assert.equal(G.result.xp.gained, matchXp(result, result.board[0], 'win')); assert.equal(G.result.xp.gained, Math.round(400 * 74 / 90) + 200, 'a short round pays its share for playing and winning');
  // whatever the host sends, the screens get a list of rows, true or false, a blaster that exists and whole numbers
  play({ mode: 'horde' });
  const odd = { mode: 'horde', reason: 'wiped', winner: {}, teamScore: { 1: 0, 2: 0 }, waves: 11, bosses: 2.9, secs: 412.7,
    board: [null, 'x', { ...BOARD()[0], k: 30, a: 0, heads: 0, out: 'yes', w: 'banana' }, { ...VIPER, out: 1 }, { ...VIPER, id: 'b2', out: true, w: 'toString' }] };
  host.end(odd);
  assert.deepEqual(G.result.board.map((r) => [r.id, r.out, r.w]), [['me', false, 'pulse'], ['b1', false, 'pulse'], ['b2', true, 'pulse']]);
  assert.equal(G.result.bosses, 2); assert.equal(G.result.secs, 412); assert.equal(odd.bosses, 2.9, 'the host message is not modified'); assert.equal(odd.board[2].out, 'yes');
  assert.equal(G.result.xp.gained, C.XP.played + 30 * C.XP.tag + 11 * C.XP.wave + 2 * C.XP.boss);
  const clean = (o) => { play({ mode: 'horde' }); host.end({ ...odd, ...o }); return [G.result.bosses, G.result.secs]; };
  assert.deepEqual(clean({ bosses: -1, secs: -5 }), [0, 0]); assert.deepEqual(clean({ bosses: 'many', secs: 'long' }), [0, undefined], 'no usable length: as if the host had not said');
  assert.deepEqual(clean({ bosses: NaN, secs: Infinity }), [0, undefined]); assert.deepEqual(clean({ bosses: 1e12, secs: 3 }), [Econ.MAX_COUNT, 3]);
  play(); host.end(FFA_WIN()); assert.equal(G.result.bosses, 0); assert.equal('secs' in G.result, false, 'a host that does not say how long it took: full length');
});

test('matchXp: short rounds pay their share for playing and winning; each boss pays in Last Stand', () => {
  const row = { id: 'me', team: 0, k: 7, a: 3, heads: 2, d: 4 }, rest = 700 + 150 + 50;
  assert.equal(matchXp({ mode: 'ffa', secs: 45 }, row, 'win'), 200 + rest); assert.equal(matchXp({ mode: 'ffa', secs: 45 }, row, 'lose'), 50 + rest);
  assert.equal(matchXp({ mode: 'ffa', secs: 0 }, row, 'win'), rest, 'over before it began'); assert.equal(matchXp({ mode: 'team', secs: 9 }, row, 'draw'), 10 + rest);
  for (const secs of [90, 91, 600, undefined, null, 'x', NaN]) assert.equal(matchXp({ mode: 'ffa', secs }, row, 'win'), 400 + rest, 'secs ' + String(secs));
  assert.equal(matchXp({ mode: 'ffa', secs: -30 }, row, 'win'), rest);
  assert.equal(matchXp({ mode: 'horde', waves: 10, bosses: 2 }, row, 'lose'), 100 + rest + 10 * C.XP.wave + 2 * C.XP.boss);
  assert.equal(matchXp({ mode: 'horde', waves: 10, bosses: 2, secs: 30 }, row, 'lose'), 33 + rest + 10 * C.XP.wave + 2 * C.XP.boss);
  assert.equal(matchXp({ mode: 'ffa', bosses: 4 }, row, 'lose'), 100 + rest, 'bosses only count in Last Stand');
  for (const bosses of [-2, 'x', NaN, null, undefined]) assert.equal(matchXp({ mode: 'horde', waves: 1, bosses }, row, 'lose'), 100 + rest + C.XP.wave, 'bosses ' + String(bosses));
  assert.equal(matchXp({ mode: 'horde', waves: 0, bosses: 1e12 }, row, 'lose'), 100 + rest + Econ.MAX_COUNT * C.XP.boss, 'capped like every other count');
});

// ---------------------------------------------------------------- the client's own announcer moments (SPEC 13.17)
const says = () => got('say').map((e) => e.line);
const OUT = { alive: false, hp: 0, lives: 0 };

test("grenade warning: a foe's grenade about to land on me is called out; one that cannot hurt me is not", () => {
  const R = GADGETS.nade.radius, nade = (by, x) => host.ev({ k: 'gadget', by, g: 'nade', from: [0, 1.4, 0], to: [x, 0, 21.3], dur: 0.8 });
  play({ mode: 'team', team: 1, others: [P('a', { team: 2, x: -5, z: 21.3 }), P('f', { team: 1, x: -18, z: 21.3 })] });
  nade('a', -20 + R - 0.5);
  assert.deepEqual(says(), ['nade_near'], 'inside the blast');
  log.length = 0; step(1.5);
  nade('a', -20 + R + 0.5); assert.deepEqual(says(), [], 'it lands out of reach');
  nade('f', -20); assert.deepEqual(says(), [], "a friend's cannot hurt me");
  nade('me', -20); assert.deepEqual(says(), ['nade_out'], 'my own is thrown knowingly: no warning');
  log.length = 0; step(1.5);
  host.ev({ k: 'gadget', by: 'a', g: 'strike', to: [-20, 0, 21.3], dur: 1.2 }); assert.deepEqual(says(), [], 'the host calls an airstrike itself');
  host.ev(TAGGED('a')); log.length = 0;
  nade('a', -20); assert.deepEqual(says(), [], 'down already');
});

test('grenade warning in the real world: between two people who are not both placed it is said only for a grenade thrown at my own spot (SPEC 13.14)', () => {
  const nade = (by, x, z) => { log.length = 0; host.ev({ k: 'gadget', by, g: 'nade', from: [0, 1.4, 0], to: [x, 0, z], dur: 0.8 }); return says(); };
  const NO_FIX = { anchor: true, fix: null }, ROOM = { set: { space: 'room', lives: 1 } };
  // the indoor duel: neither phone has a fix, both are held at the origin; the host counts a blast only within 1 m of my spot
  playAR({ ...ROOM, pose: NO_FIX, others: [P('a', { acc: null })] });
  assert.deepEqual(nade('a', 0, -5), [], 'thrown at nobody, 5 m ahead: it cannot hurt me, so nobody is told to move');
  assert.deepEqual(nade('a', 3, -2), [], 'off to the side: the same');
  assert.deepEqual(nade('a', 0.6, 0), ['nade_near'], 'thrown at me (it lands on my spot): the warning is true');
  // one of the two without a fix is enough, whichever it is
  playAR({ ...ROOM, pose: NO_FIX, others: [P('a', { acc: 5, x: 4, z: 0 })] });
  assert.deepEqual(nade('a', 0, -5), [], 'the thrower is placed, I am not');
  playAR({ ...ROOM, others: [P('a', { acc: null })] });
  assert.deepEqual(nade('a', 0, -5), [], 'I am placed, the thrower is not');
  assert.deepEqual(nade('a', 0, 0.9), ['nade_near']);
  // both placed, or a drone (it always stands where the rules hold it): by distance, as on the range
  playAR({ ...ROOM, others: [P('a', { acc: 5, x: 4, z: 0 })] });
  assert.deepEqual(nade('a', 0, -5), ['nade_near'], 'two people with a fix each');
  playAR({ ...ROOM, pose: NO_FIX, others: [P('b1', { bot: 2, acc: 0, x: 4, z: 0 })] });
  assert.deepEqual(nade('b1', 0, -5), ['nade_near'], "a drone's grenade");
});

test('one-life rounds: "out" is said when the round goes on without me, not when my going out ends it', () => {
  const ONE = { lives: 1, mins: 3 }, IN = { lives: 1 };
  play({ mode: 'ffa', set: ONE, others: [P('a', IN), P('b', { ...IN, x: 5 })] });          // three in a free-for-all: two fight on
  host.ev(TAGGED('a')); host.snap([ME(OUT), P('a', IN), P('b', { ...IN, x: 5 })]);
  assert.deepEqual(says(), ['out']);
  step(2); host.snap([ME(OUT), P('a', IN), P('b', { ...IN, x: 5 })]); assert.deepEqual(says(), ['out'], 'once a round');
  play({ mode: 'ffa', set: ONE, others: [P('a', IN)] });                                   // a duel: the verdict says it
  host.ev(TAGGED('a')); host.snap([ME(OUT), P('a', IN)]);
  assert.deepEqual(says(), []);
  play({ mode: 'team', team: 1, set: ONE, others: [P('f', { ...IN, team: 1 }), P('a', { ...IN, team: 2 })] });
  host.snap([ME({ ...OUT, team: 1 }), P('f', { ...IN, team: 1 }), P('a', { ...IN, team: 2 })]);   // the snapshot alone is enough
  assert.deepEqual(says(), ['out'], 'my side fights on');
  // drones do not play on by themselves: with no other person still in, my going out ends the round
  const BOT = { ...IN, bot: 2 };
  play({ mode: 'ffa', set: ONE, others: [P('a', BOT), P('b', { ...BOT, x: 5 })] });
  host.ev(TAGGED('a')); host.snap([ME(OUT), P('a', BOT), P('b', { ...BOT, x: 5 })]);
  assert.deepEqual(says(), [], 'only drones left: the verdict says it');
  play({ mode: 'ffa', set: ONE, others: [P('a', BOT), P('b', { ...BOT, x: 5 }), P('h', { ...IN, x: 8, away: true })] });
  host.ev(TAGGED('a')); host.snap([ME(OUT), P('a', BOT), P('b', { ...BOT, x: 5 }), P('h', { ...IN, x: 8, away: true })]);
  assert.deepEqual(says(), [], 'a person whose phone has gone quiet does not keep the round open either');
  boot({ role: 'guest' }); host.welcome({ mode: 'ffa', lives: 1, mins: 3 }, 'play'); host.phase('play'); log.length = 0;
  host.snap([P('me', OUT), P('a', IN), P('b', IN)]); step(1 / 60);
  assert.deepEqual(says(), [], 'came in while the round was running: never in, so never out');
  play({ mode: 'ffa', others: [P('a'), P('b', { x: 5 })] });                                // respawn rounds: back in a moment
  host.ev(TAGGED('a')); host.snap([ME({ alive: false, hp: 0 }), P('a'), P('b', { x: 5 })]);
  assert.deepEqual(says(), []);
});

test('one-life team rounds: the last one of a side still in is told so, once', () => {
  const ONE = { lives: 1, mins: 3 };
  const rows = (f = null, b = null) => [ME({ team: 1, lives: 1 }), P('f', { team: 1, lives: 1, ...f }), P('a', { team: 2, lives: 1 }), P('b', { team: 2, lives: 1, x: 5, ...b })];
  play({ mode: 'team', team: 1, set: ONE, others: rows().slice(1) });
  host.snap(rows()); assert.deepEqual(says(), []);
  host.snap(rows(null, OUT));
  assert.deepEqual(says(), ['duel'], 'their side is down to its last one');
  log.length = 0; step(2);
  host.snap(rows(OUT, OUT));
  assert.deepEqual(says(), ['last_alive']);
  step(2); host.snap(rows(OUT, OUT)); assert.deepEqual(says(), ['last_alive'], 'once a round');
  play({ mode: 'team', team: 1, set: ONE, others: [P('a', { team: 2, lives: 1 }), P('b', { team: 2, lives: 1, x: 5 })] });
  host.snap([ME({ team: 1, lives: 1 }), P('a', { team: 2, lives: 1 }), P('b', { team: 2, lives: 1, x: 5 })]);
  assert.deepEqual(says(), [], 'alone on my side from the start: no news');
  play({ mode: 'team', team: 1, others: rows().slice(1) });                                // respawn rounds: they are back in a moment
  host.snap(rows({ alive: false, hp: 0 })); assert.deepEqual(says(), []);
});

test('one-life free-for-all: down to two with me still in, I hear that one is left - never in a round that began as a duel', () => {
  const ONE = { lives: 1, mins: 3 }, IN = { lives: 1 };
  play({ mode: 'ffa', set: ONE, others: [P('a', IN), P('b', { ...IN, x: 5 })] });
  host.snap([ME(IN), P('a', IN), P('b', { ...IN, x: 5 })]); assert.deepEqual(says(), []);
  host.snap([ME(IN), P('a', OUT), P('b', { ...IN, x: 5 })]); assert.deepEqual(says(), ['duel']);
  step(2); host.snap([ME(IN), P('a', OUT), P('b', { ...IN, x: 5 })]); assert.deepEqual(says(), ['duel'], 'once a round');
  play({ mode: 'ffa', set: ONE, others: [P('a', IN)] });
  host.snap([ME(IN), P('a', IN)]); step(2); host.snap([ME(IN), P('a', IN)]);
  assert.deepEqual(says(), []);
  play({ mode: 'ffa', set: ONE, others: [P('a', IN), P('b', { ...IN, x: 5 })] });          // two left, and I am not one of them
  host.snap([ME(OUT), P('a', IN), P('b', { ...IN, x: 5 })]);
  assert.ok(!says().includes('duel'));
});

test('my own grenade and flash are called as they leave my hand', () => {
  play({ mode: 'ffa', others: [P('a', { x: -5, z: 21.3 })] });
  host.ev({ k: 'gadget', by: 'me', g: 'nade', from: [0, 1.4, 0], to: [-20, 0, 21.3], dur: 0.8 });
  assert.deepEqual(says(), ['nade_out'], 'and never a warning about my own');
  log.length = 0;
  host.ev({ k: 'gadget', by: 'me', g: 'flash', from: [0, 1.4, 0], to: [-10, 0, 21.3], dur: 0.6 }, { k: 'gadget', by: 'me', g: 'rocket', from: [0, 1.4, 0], d: [1, 0, 0], speed: 30, maxT: 2.3 });
  assert.deepEqual(says(), ['flash_out']);
  log.length = 0;
  host.ev({ k: 'gadget', by: 'a', g: 'flash', from: [0, 1.4, 0], to: [-20, 0, 21.3], dur: 0.6 });
  assert.deepEqual(says(), [], "someone else's flash is theirs to call");
});

test('hit from outside my view by someone whose place is sure: the announcer says where from, at most every 8 s', () => {
  const hit = (by, src = 'pulse') => host.ev({ k: 'dmg', to: 'me', by, amt: 5, src, zone: 'body', hp: 90, absorbed: 0 });
  play({ mode: 'ffa', others: [P('e', { x: -5, z: 21.3 }), P('w', { x: -35, z: 21.3 }), P('s', { x: -20, z: 31.3 }), P('n', { x: -20, z: 11.3 })] });   // I look east
  hit('e'); assert.deepEqual(says(), [], 'in front of me: I can see that');
  hit('w'); assert.deepEqual(says(), ['behind']);
  log.length = 0; step(3); hit('s'); assert.deepEqual(says(), [], 'not again so soon');
  step(5.5); hit('s'); assert.deepEqual(says(), ['side_r'], 'looking east, south is on my right');
  log.length = 0; step(8.5); hit('n'); assert.deepEqual(says(), ['side_l']);
  log.length = 0; step(8.5); hit('w', 'nade'); hit('nobody'); assert.deepEqual(says(), [], 'a blast, or a shot from nobody I know, has no side');
});

test('a flank call does not nag: the same side is not called again within 20 s, another side is', () => {
  const hit = (by) => host.ev({ k: 'dmg', to: 'me', by, amt: 2, src: 'pulse', zone: 'body', hp: 90, absorbed: 0 });
  play({ mode: 'horde', others: [P('w', { bot: 2, x: -35, z: 21.3 }), P('s', { bot: 2, x: -20, z: 31.3 })] });      // I look east
  hit('w'); assert.deepEqual(says(), ['behind']);
  log.length = 0; step(8.5); hit('w'); step(8.5); hit('w');
  assert.deepEqual(says(), [], 'still the one behind me: I was told');
  hit('s'); assert.deepEqual(says(), ['side_r'], 'a new side is news');
  log.length = 0; step(8.5); hit('w');
  assert.deepEqual(says(), ['behind'], '25 s after the first call it is worth saying again');
});

test('real world: a drone shooting me from behind is called; a friend is not, their place is a GPS guess', () => {
  playAR({ mode: 'ffa', others: [P('w', { x: 0, z: 12 }), DRONE({ x: 0, z: 12 })] });      // I look north, both stand south of me
  host.ev({ k: 'dmg', to: 'me', by: 'w', amt: 5, src: 'pulse', zone: 'body', hp: 90, absorbed: 0 });
  assert.deepEqual(says(), []);
  host.ev({ k: 'dmg', to: 'me', by: 'd1', amt: 5, src: 'pulse', zone: 'body', hp: 85, absorbed: 0 });
  assert.deepEqual(says(), ['behind']);
});

test('health low is said once until I am well again: with advice where cover heals, plainly in Last Stand', () => {
  const hit = (hp, by = 'a') => host.ev({ k: 'dmg', to: 'me', by, amt: 10, src: 'pulse', zone: 'body', hp, absorbed: 0 });
  play({ mode: 'ffa', others: [P('a', { x: -5, z: 21.3 })] });
  hit(40); assert.deepEqual(says(), []);
  hit(25); assert.deepEqual(says(), ['low_hp']);
  log.length = 0; step(2); hit(12); assert.deepEqual(says(), [], 'once');
  host.snap([ME({ hp: 80 }), P('a', { x: -5, z: 21.3 })]); step(2); hit(20);
  assert.deepEqual(says(), ['low_hp'], 'healed and low again');
  log.length = 0; step(2); hit(0); assert.deepEqual(says(), [], 'the hit that tags me needs no warning');
  play({ mode: 'horde', others: [DRONE()] });
  hit(20, 'd1'); assert.deepEqual(says(), ['low_hp_solo']);
  play({ mode: 'ffa', others: [P('a', { x: -5, z: 21.3 })] });
  G.noHeal = true;                                                  // the final minute: cover no longer heals
  hit(20); assert.deepEqual(says(), ['low_hp_solo'], 'no advice that would not help');
});

test('a boss wave is called by the name of its boss; other waves keep their lines', () => {
  play({ mode: 'horde' });
  host.ev({ k: 'wave', n: 5, count: 3, boss: 'mauler' }, { k: 'say', line: 'boss' });
  assert.deepEqual(says(), ['boss_mauler']);
  log.length = 0; step(2);
  host.ev({ k: 'wave', n: 6, count: 8 }, { k: 'say', line: 'wave' });
  assert.deepEqual(says(), ['wave']);
  log.length = 0; step(2);
  host.ev({ k: 'wave', n: 10, count: 3, boss: 'godzilla' }, { k: 'say', line: 'boss' });
  assert.deepEqual(says(), ['boss'], 'a boss this build does not know');
  log.length = 0; step(2);
  host.ev({ k: 'say', line: 'boss' });
  assert.deepEqual(says(), ['boss'], 'no wave news with it');
  for (const b of C.BOSSES) assert.ok(C.LINES['boss_' + b.id], 'a line for ' + b.id);
});

test('the first wave has its name on the screen: nobody says "Next wave incoming" over it', () => {
  play({ mode: 'horde' }); host.ev({ k: 'wave', n: 1, count: 4 }, { k: 'say', line: 'wave' }); assert.deepEqual(says(), []); assert.deepEqual(got('wave').map((e) => e.n), [1]);
  step(2); host.ev({ k: 'wave', n: 2, count: 5 }, { k: 'say', line: 'wave' }); assert.deepEqual(says(), ['wave']);
});

test('a cleared wave before a boss wave says that a boss is next', () => {
  play({ mode: 'horde' });
  host.ev({ k: 'wave', n: C.BOSS_EVERY - 1, count: 6 }); step(2); log.length = 0;
  host.ev({ k: 'say', line: 'wave_clear' });
  assert.deepEqual(says(), ['wave_clear', 'boss_next']);
  host.ev({ k: 'wave', n: C.BOSS_EVERY, count: 3, boss: 'anvil' }); step(2); log.length = 0;
  host.ev({ k: 'say', line: 'wave_clear' });
  assert.deepEqual(says(), ['wave_clear'], 'after the boss an ordinary wave follows');
});

test('a boss at half health is called once; an ordinary drone never', () => {
  play({ mode: 'horde', others: [P('b9', { bot: 2, boss: 'anvil', hp: 600, hpMax: 600, x: -5, z: 21.3 }), DRONE({ x: -8 })] });
  const hit = (to, hp) => host.ev({ k: 'dmg', to, by: 'me', amt: 50, src: 'pulse', zone: 'body', hp, absorbed: 0 });
  hit('b9', 310); hit('d1', 40); assert.deepEqual(says(), []);
  hit('b9', 290); assert.deepEqual(says(), ['boss_half']);
  log.length = 0; step(2); hit('b9', 100); hit('b9', 0); assert.deepEqual(says(), []);
});

test('the upgrade I take and the overcharge I pick up are named; those of a squad mate are not', () => {
  play({ mode: 'horde', others: [UP('medic'), UP('siphon', { x: -4, z: 19 })] });
  host.ev({ k: 'perk', op: 'take', id: 'siphon', by: 'me', at: [-4, 1.1, 19] });
  assert.deepEqual(says(), ['perk_siphon']);
  log.length = 0;
  host.ev({ k: 'perk', op: 'take', id: 'plating', by: 'p2', at: [1, 1.1, 2] }, { k: 'drop', op: 'pick', id: 'd2', kind: 'overcharge', x: 0, z: -12, by: 'p2' });
  assert.deepEqual(says(), []);
  host.ev({ k: 'drop', op: 'pick', id: 'd1', kind: 'overcharge', x: 0, z: 12, by: 'me' }, { k: 'drop', op: 'pick', id: 'd3', kind: 'health', x: 0, z: 12, by: 'me' });
  assert.deepEqual(says(), ['overcharge']);
  for (const id of C.PERK_IDS) assert.ok(C.LINES['perk_' + id], 'a line for ' + id);
});

test('one-life rounds won: "clutch" for the last of a side, "flawless" for a win without a scratch', () => {
  const ONE = { lives: 1, mins: 3 };
  const WON = (team = 1) => ({ mode: 'team', reason: 'time', winner: { team, id: null, draw: false }, teamScore: { 1: 1, 2: 0 }, waves: 0, board: [] });
  const rows = (f = null, a = null) => [ME({ team: 1, lives: 1 }), P('f', { team: 1, lives: 1, ...f }), P('a', { team: 2, lives: 1, x: -5, z: 21.3, ...a })];
  play({ mode: 'team', team: 1, set: ONE, others: rows().slice(1) });
  host.snap(rows(OUT)); log.length = 0;                             // I am the last one of my side...
  host.snap(rows(OUT, OUT)); host.end(WON());                       // ...and I win it
  assert.deepEqual(says(), ['clutch', 'win']);
  play({ mode: 'team', team: 1, set: ONE, others: rows().slice(1) });
  host.snap(rows(null, OUT)); host.end(WON());
  assert.deepEqual(says(), ['flawless', 'win'], 'never hit');
  play({ mode: 'team', team: 1, set: ONE, others: rows().slice(1) });
  host.ev({ k: 'dmg', to: 'me', by: 'a', amt: 10, src: 'pulse', zone: 'body', hp: 90, absorbed: 0 }); log.length = 0;
  host.snap(rows(null, OUT)); host.end(WON());
  assert.deepEqual(says(), ['win'], 'hit once: a plain win');
  play({ mode: 'team', team: 1, set: ONE, others: rows().slice(1) });
  host.snap(rows(null, OUT)); host.end(WON(2));
  assert.deepEqual(says(), ['lose']);
  play({ mode: 'team', team: 1, others: rows().slice(1) });        // respawn rounds have neither
  host.end(WON()); assert.deepEqual(says(), ['win']);
});

test('one-life rounds: no "flawless" for a round nobody else was in - the only opponent left during the countdown and the round ended at "Go"', () => {
  const LAST = { mode: 'ffa', reason: 'last', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, secs: 0, board: [] };
  const into = (whenPlayed) => {
    boot(); host.welcome({ mode: 'ffa', lives: 1, mins: 3 });
    host.phase('countdown', { countdown: 4 });
    host.snap([ME({ lives: 1 }), P('a', { lives: 1 })]); host.ev({ k: 'spawn', id: 'me', x: -20, z: 21.3, yaw: 90 });
    step(1.5); host.snap([ME({ lives: 1 })]);                       // the opponent's phone is gone before the round began
    step(2.5); host.phase('play'); step(1 / 60); log.length = 0;
    host.snap(whenPlayed); host.end(LAST);
    return says();
  };
  assert.deepEqual(into([ME({ lives: 1 })]), ['win'], 'alone from the first moment of play: a win by default is not "flawless"');
  assert.deepEqual(into([ME({ lives: 1 }), P('a', { lives: 1, ...OUT })]), ['flawless', 'win'], 'an opponent who was in the round when it was played: the word stands');
});

test('one-life rounds: a teammate or a foe going out is called while the round is still open', () => {
  const ONE = { lives: 1, mins: 3 }, T1 = { team: 1, lives: 1 }, T2 = { team: 2, lives: 1, z: 21.3 };
  const others = [P('f', T1), P('g', { ...T1, x: 3 }), P('a', { ...T2, x: -5 }), P('b', { ...T2, x: -6 }), P('c', { ...T2, x: -7 })];
  play({ mode: 'team', team: 1, set: ONE, others });
  host.ev(TAGGED('a', 'f')); assert.deepEqual(says(), ['mate_down']);
  log.length = 0; step(2);
  host.ev(TAGGED('g', 'a')); assert.deepEqual(says(), ['foe_down'], 'a mate tagged one of theirs');
  log.length = 0; step(2);
  host.ev(TAGGED('me', 'b')); assert.deepEqual(says(), [], 'my own tag: the hit marker and the feed say it');
  host.ev(TAGGED('c', 'g')); assert.deepEqual(says(), [], 'my last mate: being the last one has its own line');
  play({ mode: 'ffa', set: ONE, others: [P('a', { lives: 1 }), P('b', { lives: 1 }), P('c', { lives: 1 })] });
  host.ev(TAGGED('a', 'b')); assert.deepEqual(says(), ['foe_down']);
  log.length = 0; step(2);
  host.ev(TAGGED('a', 'c')); assert.deepEqual(says(), [], 'two left: that has its own line');
  play({ mode: 'team', team: 1, others });                         // respawn rounds: they are back in a moment
  host.ev(TAGGED('a', 'f')); assert.deepEqual(says(), []);
});

// ---------------------------------------------------------------- second chance (SPEC 13.16)
/** A Last Stand run played alone, the last life just lost and the host's offer on the table. */
function offered(o = {}) {
  play({ mode: 'horde', role: 'solo', profile: { cash: o.cash === undefined ? 400 : o.cash }, ...o });
  ctx.mods.Ads = o.ads || null;
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  log.length = 0; sent.length = 0;
  host.ev({ k: 'chance', op: 'offer', secs: C.CHANCE.secs });
  return G.chance;
}
const answers = () => sent.filter((m) => m.t === 'chance');

test('second chance: the offer reaches the screens with its price; taken for cash it is charged when the host says so, not before', () => {
  const c = offered();
  assert.deepEqual(c, { secs: C.CHANCE.secs, cost: Econ.CHANCE_COST, how: null, adUsed: false });
  assert.deepEqual(got('chance'), [{ op: 'offer', secs: C.CHANCE.secs, cost: Econ.CHANCE_COST }]);
  assert.equal(Client.secondChance('cash'), true);
  assert.deepEqual(answers(), [{ t: 'chance', take: true }]);
  assert.equal(G.profile.cash, 400, 'nothing is charged while the answer is on its way');
  assert.equal(Client.secondChance('cash'), false, 'one answer at a time'); assert.equal(Client.secondChance('no'), false);
  assert.equal(answers().length, 1);
  log.length = 0;
  host.ev({ k: 'spawn', id: 'me', x: 1, z: 2, yaw: 0 }, { k: 'chance', op: 'take' });
  assert.equal(G.profile.cash, 400 - Econ.CHANCE_COST); assert.equal(G.profile.spent, Econ.CHANCE_COST);
  assert.deepEqual(G.profile.log[0], { t: G.profile.log[0].t, k: 'chance', id: '', c: -Econ.CHANCE_COST });
  assert.deepEqual(got('chance'), [{ op: 'take', how: 'cash', paid: Econ.CHANCE_COST }]);
  assert.deepEqual(got('econ').map((e) => e.why), ['chance'], 'the profile is saved and the wallet repaints');
  assert.equal(G.chance, null);
  host.ev({ k: 'chance', op: 'take' });                          // said twice: charged once
  assert.equal(G.profile.cash, 400 - Econ.CHANCE_COST);
});

test('second chance: not enough cash cannot take it; turned down or timed out nothing is charged', () => {
  offered({ cash: Econ.CHANCE_COST - 1 });
  assert.equal(Client.secondChance('cash'), false); assert.deepEqual(answers(), []);
  assert.equal(Client.secondChance('ad'), false, 'no ads module, no ad');
  assert.equal(Client.secondChance('whatever'), false);
  assert.equal(Client.secondChance('no'), true);
  assert.deepEqual(answers(), [{ t: 'chance', take: false }]);
  log.length = 0;
  host.ev({ k: 'chance', op: 'gone' });
  assert.deepEqual(got('chance'), [{ op: 'gone', how: null, paid: 0 }]); assert.equal(G.chance, null);
  assert.equal(G.profile.cash, Econ.CHANCE_COST - 1);
  offered({ cash: 1000 });
  host.ev({ k: 'chance', op: 'gone' });                           // the time ran out
  assert.equal(G.profile.cash, 1000); assert.equal(got('econ').length, 0);
  assert.equal(Client.secondChance('cash'), false, 'nothing on offer any more');
});

test('second chance: an ad holds the offer; its reward takes it for free, no reward hands the offer back for cash only', async () => {
  let ready = true, finish = null;
  const ads = { ready: () => ready, rewarded: () => new Promise((res) => { finish = res; }) };
  const c = offered({ ads, cash: 500 });
  assert.equal(Client.secondChance('ad'), true);
  assert.deepEqual(answers(), [{ t: 'chance', hold: true }]);
  assert.deepEqual(got('chance').slice(1), [{ op: 'ad', on: true, ok: false }]);
  assert.equal(Client.secondChance('cash'), false, 'not while the ad plays');
  await Promise.resolve(); await Promise.resolve();
  finish({ ok: true }); await new Promise((r) => setImmediate(r));
  assert.deepEqual(answers(), [{ t: 'chance', hold: true }, { t: 'chance', take: true }]);
  host.ev({ k: 'chance', op: 'take' });
  assert.equal(G.profile.cash, 500, 'the ad paid for it');
  assert.deepEqual(got('chance').slice(2), [{ op: 'ad', on: false, ok: true }, { op: 'take', how: 'ad', paid: 0 }]);
  // closed early
  const d = offered({ ads, cash: 500 });
  assert.equal(Client.secondChance('ad'), true);
  await Promise.resolve(); await Promise.resolve();
  finish({ ok: false, why: 'closed' }); await new Promise((r) => setImmediate(r));
  assert.deepEqual(answers(), [{ t: 'chance', hold: true }, { t: 'chance', hold: false }]);
  assert.deepEqual([d.how, d.adUsed], [null, true]);
  assert.equal(Client.secondChance('ad'), false, 'one ad per offer');
  assert.equal(Client.secondChance('cash'), true, 'cash still works');
  // no ad to show; an ad that throws; the run ending while the ad plays
  ready = false; offered({ ads }); assert.equal(Client.secondChance('ad'), false); assert.deepEqual(answers(), []);
  ready = true;
  const e = offered({ ads: { ready: () => true, rewarded: () => { throw new Error('boom'); } } });
  assert.equal(Client.secondChance('ad'), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(answers(), [{ t: 'chance', hold: true }, { t: 'chance', hold: false }]); assert.equal(e.how, null);
  offered({ ads });
  assert.equal(Client.secondChance('ad'), true);
  await Promise.resolve(); await Promise.resolve();
  host.end({ mode: 'horde', reason: 'quit', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 1, bosses: 0, board: [] });
  assert.equal(G.chance, null, 'the offer ends with the match');
  const n = sent.length;
  finish({ ok: true }); await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, n, 'an ad that pays after the run is over takes nothing');
  ctx.mods.Ads = null;
});

test('second chance: only a run played alone is offered one', () => {
  play({ mode: 'horde', role: 'guest', profile: { cash: 900 } });
  log.length = 0;
  host.ev({ k: 'chance', op: 'offer', secs: 8 }, { k: 'chance', op: 'take' });
  assert.equal(G.chance, null); assert.deepEqual(got('chance'), []); assert.equal(G.profile.cash, 900);
  assert.equal(Client.secondChance('cash'), false);
  play({ mode: 'horde', role: 'solo' });
  host.ev({ k: 'chance', op: 'offer' }, { k: 'chance', op: 'what' });
  assert.equal(G.chance.secs, C.CHANCE.secs, 'a host that does not say how long: the usual');
  host.ev({ k: 'chance', op: 'offer', secs: 1e9 });
  assert.equal(G.chance.secs, C.CHANCE.hold);
});

// ------------------------------------------------------------------------------------------------ review round
test('swap: a blaster keeps its own gap across swaps - away and back does not make the Scatter ready early', () => {
  play();
  const s = G.self;
  const gap = WEAPONS.scatter.gap, draw = WEAPONS.scatter.draw;
  Client.swap(); step(draw + 0.05);
  assert.equal(s.weapon, 'scatter');
  assert.equal(Client.fire(), true); const t0 = T;
  // the quickest way back: the blade shows for a fifth of a second, then the Scatter again
  step(0.02); assert.equal(Client.swap(2), true); assert.equal(Client.swap(1), true);
  assert.equal(s.weapon, 'scatter');
  step(draw + 0.01);                                                // the draw is over, 0.68 s after the shot
  const fired = out('fire').length;
  assert.ok(T - t0 < gap - 0.12); assert.equal(Client.fire(), false, 'not ' + (T - t0).toFixed(2) + ' s after its last shot');
  step(gap - (T - t0) + 0.14 - 0.12); assert.equal(out('fire').length, fired, 'that early pull sent nothing');
  assert.equal(Client.fire(), true, 'it fires when its own ' + gap + ' s are over');
  // the blaster swapped to keeps its own gap too, and a swap never shortens the draw
  play();
  assert.equal(Client.fire(), true); Client.swap(); step(draw - 0.15);
  assert.equal(Client.fire(), false, 'still drawing'); step(0.17);
  assert.equal(Client.fire(), true, 'a rested Scatter fires as soon as it is up');
});

test('Last Stand: the clock running out is a win only when a wave was cleared', () => {
  const r = (o) => ({ mode: 'horde', reason: 'time', winner: { team: 0, id: null, draw: false }, ...o });
  assert.equal(matchOutcome(r({ waves: 0 }), 'me', 0), 'lose', 'nothing cleared: sitting it out is no win');
  assert.equal(matchOutcome(r({}), 'me', 0), 'lose');
  assert.equal(matchOutcome(r({ waves: 1 }), 'me', 0), 'win');
  assert.equal(matchOutcome(r({ waves: 7, reason: 'wiped' }), 'me', 0), 'lose');
  // the whole path: no win line, no win on the record, no "Win a match" task
  play({ mode: 'horde', role: 'solo', profile: { pid: 'pid-idle-1' } });
  G.profile.tasks = { day: Econ.dayKey(DAY), bonus: false, list: [{ id: 'wins', tier: 0, have: 0, done: false }] };
  host.end({ mode: 'horde', reason: 'time', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, bosses: 0, secs: 180, board: BOARD({ k: 0, a: 0, heads: 0, shots: 0, hits: 0, best: 0, awards: [] }) });
  assert.equal(G.result.outcome, 'lose');
  assert.deepEqual(G.result.pay.cash.parts, [{ label: 'Match played', cash: 60 }]);
  assert.deepEqual([G.result.xp.gained, G.result.pay.tasks, G.profile.stats.wins], [100, [], 0]);
});

test('matchOutcome: in a tied free for all only the players at the top drew; a match the host was lost in is nobody\'s win', () => {
  const tie = { mode: 'ffa', reason: 'time', winner: { team: 0, id: null, draw: true, ids: ['a', 'b'] } };
  assert.equal(matchOutcome(tie, 'a', 0), 'draw'); assert.equal(matchOutcome(tie, 'b', 0), 'draw');
  assert.equal(matchOutcome(tie, 'me', 0), 'lose', 'fourth of four is not a draw');
  assert.equal(matchOutcome({ ...tie, winner: { team: 0, id: null, draw: true } }, 'me', 0), 'draw', 'a host that names nobody: a draw for all, as before');
  assert.equal(matchOutcome({ mode: 'team', winner: { team: 0, id: null, draw: true, ids: ['a'] } }, 'me', 1), 'draw', 'teams draw together');
  assert.equal(matchOutcome({ mode: 'ffa', reason: 'lost', winner: { team: 0, id: 'me', draw: false } }, 'me', 0), 'draw');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'lost', waves: 4, winner: { team: 0, id: null, draw: false } }, 'me', 0), 'draw');
});

test('host gone in play: the match ends on this phone with a result from the last snapshot, and what was earned is paid (SPEC 13.11)', () => {
  play({ mode: 'team', team: 2, set: { mins: 5 }, others: [P('kai', { team: 1, name: 'Kai' })], profile: { pid: 'pid-lost-1' } });
  G.net.code = 'ABCD';
  host.snap([P('me', { name: 'Ada', team: 2, k: 2, a: 1, score: 250, x: -20, z: 21.3 }), P('kai', { team: 1, name: 'Kai', d: 2 })], { left: 180, score: { 1: 0, 2: 2 } });
  host.ev({ k: 'kill', by: 'me', to: 'kai', src: 'pulse', head: true, streak: 2, assists: [], first: false });
  hold(0.3); const shots = out('fire').length;
  const cash0 = G.profile.cash; log.length = 0;
  assert.equal(Client.endLocal(), true);
  assert.equal(G.phase, 'end');
  const r = G.result;
  assert.deepEqual([r.mode, r.reason, r.outcome, r.winner, r.teamScore, r.secs], ['team', 'lost', 'draw', { team: 0, id: null, draw: true }, { 1: 0, 2: 2 }, 120]);
  assert.deepEqual(r.board.map((x) => [x.id, x.name, x.team, x.k, x.d, x.a, x.heads, x.best, x.shots]), [['me', 'Ada', 2, 2, 0, 1, 1, 2, shots], ['kai', 'Kai', 1, 0, 2, 0, 0, 0, 0]]);
  assert.deepEqual(r.pay.cash.parts.map((x) => x.label), ['Match played', '2 tags', '1 assist', '1 headshot', 'Friends bonus'], 'paid for what was done; no win bonus');
  assert.equal(G.profile.cash, cash0 + r.pay.cash.gained); assert.ok(r.pay.cash.gained > 100);
  assert.deepEqual([G.profile.stats.matches, G.profile.stats.wins, G.profile.stats.tags], [1, 0, 2]);
  assert.deepEqual(got('say'), [{ line: 'draw', text: 'Draw.' }]); assert.deepEqual(got('phase'), [{ from: 'play', to: 'end' }]);
  assert.equal(Client.endLocal(), false, 'once');
  // the host comes back and replays its own end of that match: not paid a second time
  const paid = copy(G.profile);
  host.lobby(); host.end({ mode: 'team', reason: 'left', winner: { team: 0, id: null, draw: true }, teamScore: { 1: 0, 2: 2 }, waves: 0, bosses: 0, secs: 125, board: BOARD({ team: 2, k: 2 }) });
  assert.deepEqual(copy(G.profile), paid);
  // nothing to end outside play, or for whoever runs the match
  play(); setPhase('countdown'); assert.equal(Client.endLocal(), false);
  play({ role: 'host' }); assert.equal(Client.endLocal(), false);
  boot(); assert.equal(Client.endLocal(), false);
  // Last Stand: the waves cleared so far and the bosses seen going down are on the result
  play({ mode: 'horde', others: [P('b9', { bot: 3, boss: 'anvil', hpMax: 600, name: 'ANVIL' })], ents: { ...NO_ENTS(), wave: { n: 5, left: 3, next: 0, boss: 'b9', perks: {}, pick: 0 } } });
  host.ev({ k: 'kill', by: 'me', to: 'b9', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  host.snap([P('me', { name: 'Ada', k: 9, lives: 2 })], { left: 100, ents: { ...NO_ENTS(), wave: { n: 5, left: 0, next: 6, boss: null, perks: {}, pick: 0 } } });
  assert.equal(Client.endLocal(), true);
  assert.deepEqual([G.result.reason, G.result.outcome, G.result.waves, G.result.bosses, G.result.board.length], ['lost', 'draw', 5, 1, 1]);
  assert.ok(G.result.pay.cash.parts.some((x) => x.label === '5 waves') && G.result.pay.cash.parts.some((x) => x.label === '1 boss'));
});

test('back after the match ended: a page that was reloaded gets the result of the match it played, once', () => {
  boot({ profile: { pid: 'pid-back-1' } });
  G.net.code = 'WXYZ';
  host.welcome({ mode: 'team', lives: 1 }, 'end');
  host.lobby([{ id: 'me', name: 'Ada', team: 2, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }]);
  assert.equal(G.phase, 'lobby');
  const result = { mode: 'team', reason: 'last', winner: { team: 1, id: null, draw: false }, teamScore: { 1: 0, 2: 1 }, waves: 0, bosses: 0, secs: 120,
    board: [{ id: 'kai', name: 'Kai', team: 1, bot: 0, k: 0, d: 1, a: 0, score: 0, heads: 0, shots: 3, hits: 0, dmg: 0, best: 0, out: false, w: 'pulse', awards: [] },
      { id: 'me', name: 'Ada', team: 2, bot: 0, k: 1, d: 0, a: 0, score: 100, heads: 0, shots: 9, hits: 4, dmg: 100, best: 1, out: true, w: 'pulse', awards: ['mvp'] }] };
  const cash0 = G.profile.cash; log.length = 0;
  host.end(result, 3);
  assert.equal(G.phase, 'end', 'the results come up');
  assert.deepEqual([G.result.outcome, G.result.pay.cash.parts.map((x) => x.label)], ['lose', ['Match played', '1 tag', 'Friends bonus']]);
  assert.equal(G.profile.cash, cash0 + G.result.pay.cash.gained); assert.equal(G.profile.stats.matches, 1);
  assert.deepEqual([G.endAt, G.result.late], [0, true], 'no win or lose moment for a match that is long over');
  assert.deepEqual(got('say'), [], 'and no announcer');
  // reloaded once more while the host still shows the results: the same end again, nothing paid again
  const prof = G.profile;
  boot({ profile: prof }); G.net.code = 'WXYZ';
  host.welcome({ mode: 'team', lives: 1 }, 'end'); host.lobby([{ id: 'me', name: 'Ada', team: 2, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }]);
  const paid = copy(G.profile);
  host.end(result, 3);
  assert.equal(G.phase, 'lobby'); assert.deepEqual(copy(G.profile), paid);
  // a stranger in the lobby (not on the board) is not moved by somebody else's result
  boot({ profile: { pid: 'pid-back-2' } }); G.net.code = 'WXYZ';
  host.welcome({}, 'end'); host.lobby();
  host.end({ ...result, board: [result.board[0]] }, 3);
  assert.equal(G.phase, 'lobby'); assert.equal(G.result, null);
});

test('the lobby heartbeat of a real-world match says whether the camera is on', () => {
  boot(); host.welcome({ world: 'ar' }); host.lobby();
  sent.length = 0; step(0.6);
  assert.equal(out('in')[0].cam, false);
  G.pose.camera = true; sent.length = 0; step(0.6);
  assert.equal(out('in')[0].cam, true);
});

// ------------------------------------------------------------------------------------------------ the armoury (SPEC 14)
const GUNS = C.GUN_IDS;
const carry = (...slots) => ({ profile: { slots } });

test('spray: the same shots walk the same path, it climbs, levels off and swings; blasters without one stay put', () => {
  for (const id of GUNS) {
    const w = WEAPONS[id], path = Array.from({ length: 40 }, (_, n) => sprayAt(w, n));
    assert.deepEqual(path, Array.from({ length: 40 }, (_, n) => sprayAt(w, n)), id + ' is learnable');
    assert.deepEqual(path[0], [0, 0], id + ': the first shot goes where the dot is');
    if (!w.spray) { assert.ok(path.every(([x, y]) => x === 0 && y === 0)); continue; }
    for (let n = 1; n < 40; n++) assert.ok(path[n][1] > path[n - 1][1], id + ' climbs');
    assert.ok(path[39][1] - path[29][1] < 0.2 * (path[10][1] - path[0][1]), id + ' levels off');
    const x = path.map((p) => p[0]); assert.ok(Math.max(...x) > 0.05 && Math.min(...x) < -0.05, id + ' swings both ways');
  }
  // in play: two held triggers with different dice draw the same line on the wall
  const line = () => { play(); hold(1); const p = out('fire').map((f) => [f.yaw, f.pitch]); return p; };
  assert.deepEqual(line(), line());
});

test('spray where the phone is the aim: the view stays on the phone, the dot stays put, only the shots walk a little', () => {
  playAR({ hit: 'gps', others: [] });
  G.pose.yaw = 0; G.pose.pitch = 0; step(0.2); sent.length = 0;
  hold(1); const f = out('fire').map((m) => m.pitch), up = f[f.length - 1] - f[0];
  assert.ok(up > 0.3 && up < 6, `the shots climb (${up})`);
  step(1); assert.equal(G.self.sprayX, 0); assert.equal(G.self.sprayY, 0, 'a pause starts the walk again');
  near(G.self.pitch, 0, 1e-6); sent.length = 0; tap(); assert.equal(out('fire')[0].pitch, 0, 'the first shot is on the dot');
});

test('bursts: one pull is three quick shots, a cut-off magazine cuts it, a swap ends it, holding does not repeat', () => {
  const w = WEAPONS.trident;
  play(carry('trident', 'spark'));
  const at = []; G.input.fire = true;
  step(1.2, 1 / 240, () => { if (out('fire').length > at.length) at.push(T); });
  G.input.fire = false; step(0.02);
  assert.equal(out('fire').length, 3, 'one pull, one burst'); assert.equal(G.self.ammo.trident, w.mag - 3); assert.equal(G.self.stats.shots, 3);
  near(at[1] - at[0], w.burstGap, 0.006); near(at[2] - at[1], w.burstGap, 0.006);
  tap(); assert.equal(out('fire').length, 4); assert.equal(Client.fire(), false, 'not inside a burst'); step(0.2); assert.equal(out('fire').length, 6, 'letting go does not stop it');
  step(1); G.self.ammo.trident = 2; tap(); step(0.2); assert.equal(out('fire').length, 8, 'two left, two shots'); assert.equal(G.self.ammo.trident, 0);
  play(carry('trident', 'spark')); tap(); Client.swap(); step(0.6); assert.equal(out('fire').length, 1, 'drawing something else ends it'); assert.equal(G.self.ammo.spark, WEAPONS.spark.mag);
});

test('a Monsoon steadies while it fires and wanders again when it rests', () => {
  play(carry('monsoon', 'spark'));
  const s = G.self, w = WEAPONS.monsoon;
  assert.equal(s.ammo.monsoon, 100); near(s.spread, w.spreadHip, 1e-9);
  let last = s.spread; const seen = [];
  G.input.fire = true; step(1.2, 1 / 60, () => { if (s.spread !== last) { assert.ok(s.spread < last, 'only tighter'); last = s.spread; seen.push(last); } });
  G.input.fire = false; assert.ok(seen.length >= 10); assert.ok(last < 0.75 * w.spreadHip); assert.ok(last >= 0.35 * w.spreadHip - 1e-9, 'never a laser');
  step(1.5); near(s.spread, w.spreadHip, 1e-9);
});

test('swap: to a slot, to the blade, and back to what I had before; what is not there changes nothing', () => {
  play(carry('pulse', 'brute'));
  const s = G.self;
  assert.deepEqual([s.weapon, s.lastGun, s.blade], ['pulse', 'brute', 'edge']);
  assert.equal(Client.swap(0), false, 'already in my hand'); assert.equal(Client.swap(7), false); assert.equal(got('swap').length, 0);
  G.input.slot = 2; step(1 / 60); G.input.slot = null;
  assert.equal(s.weapon, 'edge'); assert.equal(s.lastGun, 'pulse'); near(s.drawUntil - T, WEAPONS.edge.draw, 1e-9);
  step(0.4); Client.swap(); assert.equal(s.weapon, 'pulse', 'back to the blaster I had, not on to the next'); assert.equal(s.lastGun, 'edge');
  step(0.3); Client.swap(1); assert.equal(s.weapon, 'brute', 'asked for by place: at once, in the middle of a draw too');
  step(0.3); Client.swap(); assert.equal(s.weapon, 'pulse');
  assert.deepEqual(got('swap').map((e) => [e.from, e.w, e.draw]), [['pulse', 'edge', 0.3], ['edge', 'pulse', 0.6], ['pulse', 'brute', 0.55], ['brute', 'pulse', 0.6]]);
  assert.deepEqual(out('swap').map((m) => m.w), ['edge', 'pulse', 'brute', 'pulse']);
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  assert.equal(Client.swap(), false, 'not while down');
});

test('coming back fills both magazines, with what I held still in my hand and ready', () => {
  play(carry('pulse', 'brute')); const s = G.self;
  hold(0.5); Client.swap(1); step(0.6); tap(); Client.swap(2);
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false }); step(1);
  host.ev({ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 });
  assert.deepEqual(s.ammo, { pulse: WEAPONS.pulse.mag, brute: WEAPONS.brute.mag }); assert.equal(s.weapon, 'edge'); assert.equal(s.reloadUntil, 0); assert.ok(s.drawUntil <= T);
  Client.swap(); step(WEAPONS.brute.draw + 0.02); assert.equal(s.weapon, 'brute'); assert.equal(Client.fire(), true);
});

test('blade: a quick swing lands at once, a heavy one after its wind-up; reach, side and no magazine', () => {
  play({ ...carry('pulse', 'scatter'), others: [P('b1', { bot: 2, x: -18, z: 21.3, yaw: 90 })] });
  const w = WEAPONS.edge;
  Client.swap(2); step(0.4); log.length = 0; sent.length = 0;
  tap();
  assert.deepEqual(out('swing').map((m) => [m.t, m.heavy, m.hits.length, m.hits[0].id]), [['swing', false, 1, 'b1']]); near(out('swing')[0].hits[0].dist, 2, 0.011);
  const e = got('swing')[0]; assert.deepEqual([e.by, e.heavy, e.mine, e.hit.id], ['me', false, true, 'b1']);
  assert.equal(out('fire').length, 0); assert.equal(got('shot').length, 0); assert.equal(out('reload').length, 0, 'nothing to reload'); assert.equal(Client.reload(), false);
  tap(); assert.equal(out('swing').length, 1, 'not twice as fast'); step(w.gap);
  // held: it goes on at its own pace
  sent.length = 0; hold(w.gap * 3 + 0.12); assert.equal(out('swing').length, 4);
  // Scope is the heavy swing, and it is not a scope
  step(1); sent.length = 0; log.length = 0; G.input.ads = true; step(1 / 60);
  assert.equal(got('swing').length, 1, 'the arm goes back at once'); assert.equal(got('swing')[0].heavy, true); assert.equal(got('swing')[0].wind, w.heavy.wind); assert.equal(out('swing').length, 0, 'it has not landed yet');
  step(w.heavy.wind + 0.02); assert.equal(out('swing').length, 1); assert.equal(out('swing')[0].heavy, true); assert.equal(out('swing')[0].hits[0].id, 'b1');
  assert.equal(G.self.ads, 0); assert.equal(G.self.zoom, 1); step(2); assert.equal(out('swing').length, 1, 'held Scope is one swing'); G.input.ads = false; step(0.1);
  // out of reach, and beside me
  const miss = (o) => { play({ ...carry('pulse', 'scatter'), others: [P('b1', { bot: 2, ...o })] }); Client.swap(2); step(0.4); sent.length = 0; tap(); return out('swing')[0].hits; };
  assert.deepEqual(miss({ x: -20 + w.range + C.BODY_R + 0.1, z: 21.3 }), []); assert.deepEqual(miss({ x: -20, z: 19.3 }), []);
  // a swap in the middle of a heavy swing stops it
  Client.swap(0); step(0.7); Client.swap(2); step(0.4); sent.length = 0; G.input.ads = true; step(0.05); Client.swap(0); step(0.5); assert.equal(out('swing').length, 0);
});

test('blade in the real world: drones only, never a person, however near they stand', () => {
  playAR({ hit: 'both', others: [P('p2', { x: 0, z: -1.5, acc: 3 })] });
  G.pose.yaw = 0; step(0.2); Client.swap(2); step(0.4); sent.length = 0; tap();
  assert.deepEqual(out('swing').map((m) => m.hits), [[]], 'nobody has a reason to run at a person'); assert.equal(G.self.target, null);
  playAR({ hit: 'both', others: [P('b1', { bot: 2, x: 0, z: -1.5 })] });
  G.pose.yaw = 0; step(0.2); Client.swap(2); step(0.4); sent.length = 0; tap();
  assert.deepEqual(out('swing')[0].hits.map((h) => h.id), ['b1']);
});

test('scope: two steps where a blaster has them, told on G.self; Scope up again starts at the first', () => {
  play({ ...SNIPER }); const s = G.self, tapZoom = () => { G.input.zoom = true; step(1 / 60); G.input.zoom = false; step(0.5); };
  tapZoom(); assert.deepEqual([s.zoom, s.zoomLv], [1, 0], 'nothing to zoom from the hip');
  G.input.ads = true; step(0.6); near(s.zoom, 3.2, 0.01); assert.equal(s.zoomLv, 1);
  tapZoom(); near(s.zoom, 7, 0.01); assert.equal(s.zoomLv, 2); tapZoom(); near(s.zoom, 3.2, 0.01); tapZoom();
  G.input.ads = false; step(0.5); assert.deepEqual([s.zoom, s.zoomLv], [1, 0]); G.input.ads = true; step(0.6); near(s.zoom, 3.2, 0.01);
  play(); G.input.ads = true; step(0.4); tapZoom(); near(G.self.zoom, WEAPONS.pulse.zoom, 1e-6, 'one step only'); assert.equal(G.self.zoomLv, 1);
});

test('scope: a bolt-action drops it while the bolt is worked and has it up again, at its step, for the next shot', () => {
  assert.deepEqual(GUNS.filter((id) => boltAction(WEAPONS[id])), ['longshot', 'skylark']);
  play({ ...SNIPER }); const s = G.self;
  G.input.ads = true; step(0.6); G.input.zoom = true; step(1 / 60); G.input.zoom = false; step(0.5); tap();
  let low = 1; step(WEAPONS.longshot.gap - 0.02, 1 / 60, () => { low = Math.min(low, s.ads); });
  assert.equal(low, 0, 'down it goes'); near(s.ads, 1, 0.05, 'up again in time'); assert.equal(s.zoomLv, 2, 'at the step it was on');
  step(0.05); assert.equal(Client.fire(), true);
  play(carry('cadence', 'pulse')); G.input.ads = true; step(0.6); tap(); low = 1; step(0.6, 1 / 60, () => { low = Math.min(low, G.self.ads); }); assert.equal(low, 1, 'a self-loader keeps it up');
});

test('trying a blaster: it is in my hand at Mk I, nothing is used up, paid or saved, and leaving clears it away', async () => {
  boot({ role: null, profile: { xp: 0, cash: 500, slots: ['pulse', 'scatter'], armed: { rush: true }, own: { 'b:pulse': true, 'b:scatter': true } } });
  const before = JSON.stringify(G.profile), calls = [];
  Object.assign(ctx.Flow, { practice: async (set) => { calls.push(set); G.role = 'solo'; } });
  try {
    assert.equal(await Client.tryOut('nothing'), false); assert.equal(G.tryOut, null);
    assert.equal(await Client.tryOut('monsoon'), true);
    assert.equal(G.tryOut, 'monsoon'); assert.deepEqual(got('tryout'), [{ id: 'monsoon', on: true }]);
    assert.equal(calls.length, 1); assert.equal(calls[0].world, 'sim'); assert.equal(calls[0].botLevel, 1); assert.equal(calls[0].free, true);
    host.welcome(calls[0]); host.phase('countdown', { countdown: 0 }); host.snap([P('me', { x: -20, z: 21.3, yaw: 90 })]); host.ev({ k: 'spawn', id: 'me', x: -20, z: 21.3, yaw: 90 }); host.phase('play'); step(1 / 60);
    assert.equal(G.self.weapon, 'monsoon'); assert.equal(G.self.ammo.monsoon, 100); assert.deepEqual(G.self.boosts, []);
    hold(1); assert.ok(out('fire').length > 5); assert.equal(out('fire')[0].w, 'monsoon');
    assert.equal(await Client.tryOut('volt'), false, 'one at a time');
    host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD() });
    assert.equal(left.length, 1, 'no results screen: straight out'); assert.equal(got('econ').length, 0);
    setPhase('home');
    assert.equal(G.tryOut, null); assert.deepEqual(got('tryout')[1], { id: 'monsoon', on: false });
    assert.equal(JSON.stringify(G.profile), before, 'my profile is as it was');
    // the range could not be opened: no trial is left behind
    ctx.Flow.practice = async () => { throw new Error('no'); };
    assert.equal(await Client.tryOut('edge'), false); assert.equal(G.tryOut, null);
  } finally { delete ctx.Flow.practice; G.tryOut = null; }
  play(); assert.equal(G.self.weapon, 'pulse', 'the next match is played with my own');
});

// ------------------------------------------------------------------------------------------------ real things (src/room)
/** A match in the real world, alone, in a room that is really there. The bots stand where `others` says. */
function indoors(others, o = {}) {
  play({ world: 'ar', role: 'solo', x: 0, z: 0, yaw: 0, others, ...o }); const R = ctx.mods.Room = fakeRoom(o.boxes || [SOFA, ROBE, ...WALLS], () => G.self); G.pose.ok = true; step(0.1); log.length = 0; sent.length = 0; return R;
}
/** The phone aims: point it at (x, y, z). */
function point(x, y, z) { const s = G.self, a = U.anglesFrom(x - s.x, y - EYE, z - s.z); G.pose.yaw = a.yaw; G.pose.pitch = a.pitch; step(1 / 60); }
const BOT = (id, x, z, o = {}) => P(id, { bot: 2, x, z, ...o });
const fired = () => out('fire').at(-1), shots = () => got('shot').filter((e) => e.mine);
test('real things: what I see I can hit, what is behind the sofa takes the shot', () => {
  indoors([BOT('b', -0.4, -4.6)]);
  point(-0.4, 0.5, -2.7); tap(); assert.deepEqual(fired().hits, [], 'his legs are behind the sofa'); let h = shots().at(-1);
  assert.equal(h.hit.kind, 'world'); assert.equal(h.hit.real, true); assert.equal(h.hit.soft, true); assert.ok(Math.abs(h.hit.p[2] + 2.7) < 0.02, 'on the front of the sofa: ' + h.hit.p); assert.deepEqual(h.hit.n, [0, 0, 1]); near(h.len, Math.hypot(h.hit.p[0], h.hit.p[1] - EYE, h.hit.p[2]), 1e-6);
  step(0.5); point(-0.4, 1.6, -4.6); tap(); assert.equal(fired().hits.length, 1, 'his head looks over it'); assert.equal(fired().hits[0].id, 'b'); assert.equal(shots().at(-1).hit.kind, 'player');
  step(0.5); point(2.2, 1.8, -7); tap(); h = shots().at(-1); assert.equal(h.hit.real, true); assert.equal(h.hit.soft, false); near(h.hit.p[2], -7, 0.01, 'the wall'); assert.equal(fired().hits.length, 0);
  step(0.5); point(1.5, 0, -1.8); tap(); h = shots().at(-1); assert.equal(h.hit.kind, 'world'); assert.ok(!h.hit.real, 'the floor before it is the floor'); assert.deepEqual(h.hit.n.map(Math.abs), [0, 1, 0]);
});
test('real things: a bot who waits outside a small room is not there: no name, no hit; when he comes in he has the health he had', () => {
  indoors([BOT('b', 0, -2.4, { away: true, hp: 40 })], { cfg: { aimAssist: true } }); const v = G.players.get('b'); assert.equal(v.outside, true); assert.equal(v.away, false, 'not somebody whose phone went quiet');
  point(0, 1.2, -2.4); step(0.1); assert.equal(G.self.target, null); tap(); assert.deepEqual(fired().hits, []); assert.notEqual(shots().at(-1).hit.kind, 'player');
  host.ev({ k: 'spawn', id: 'b', x: 0, z: -2.4, yaw: 180, hp: 40 }); assert.equal(v.outside, false); assert.equal(v.hp, 40); step(0.6); point(0, 1.2, -2.4); step(0.1); assert.equal(G.self.target.id, 'b');
  host.ev({ k: 'spawn', id: 'b', x: 0, z: -2.4, yaw: 180 }); assert.equal(v.hp, RULES.hp, 'a new life');
});
test('real things: every pellet for itself, and the help with aiming never reaches through a thing', () => {
  indoors([BOT('b', -0.4, -4.6)], { profile: { slots: ['scatter', 'pulse'] }, me: { w: 'scatter' } });
  point(-0.4, 0.66, -4.6); let into = 0, on = 0; for (let i = 0; i < 6; i++) { tap(); step(1.4); } for (const e of shots()) if (e.hit && e.hit.kind === 'player') { on++; assert.equal(ctx.mods.Room.hides(...e.hit.p.map((v, k) => v - e.d[k] * 0.001)), false); } else if (e.hit && e.hit.real) into++; assert.ok(into > 3 && on > 3, into + ' into the room, ' + on + ' on him');
  indoors([BOT('b', 2.4, -4.4)], { cfg: { aimAssist: true } }); point(2.1, 1.2, -4.4); step(0.1); assert.equal(G.self.target, null, 'no red dot for somebody behind the wardrobe'); tap(); assert.deepEqual(fired().hits, []); assert.equal(shots().at(-1).hit.real, true);
  ctx.mods.Room.ready = false; step(0.5); tap(); assert.equal(fired().hits.length, 1, 'nothing known: the game as it was');
});
test('real things: beside the edge of the wardrobe the help does not bend a shot into who stands behind it', () => {
  const at = (ready) => { const R = indoors([BOT('b', 2.42, -4.4)], { cfg: { aimAssist: true } }); G.input.touch = true; R.ready = ready; let n = 0; for (const x of [1.88, 1.92, 1.96]) { point(x, 1.2, -4.4); step(0.5); tap(); n += fired().hits.length; } return n; };
  assert.ok(at(false) >= 2, 'nothing known: the help reaches him'); assert.equal(at(true), 0, 'he is behind it');
});
test('real things: a turret behind the wardrobe is not hit, an upgrade is drawn over everything and always is; the blade does not reach through a wall', () => {
  indoors([BOT('foe', 4, -6.5), P('u', { bot: 1, x: 1.8, z: -4.6, perk: 'medic', hpMax: 1, hp: 1 })], { ents: { ...NO_ENTS(), turrets: [{ id: 't', owner: 'foe', team: 0, x: -0.4, z: -4.4, yaw: 0, hp: 60 }] } });
  point(-0.4, 0.62, -4.4); tap(); assert.deepEqual(fired().hits, []); assert.equal(shots().at(-1).hit.real, true); step(0.5); point(1.8, 1.1, -4.6); tap(); assert.equal(fired().hits[0].id, 'u');
  indoors([BOT('b', 0, -1.7)], { boxes: [[-1, 1, 0, 2.2, -1.2, -1.1]], profile: { slots: ['edge', 'pulse'] }, me: { w: 'edge' } }); G.self.weapon = 'edge'; point(0, 1.2, -1.7); step(0.3); assert.equal(G.self.target, null); G.input.fire = true; step(0.1); G.input.fire = false; assert.deepEqual((out('swing').at(-1) || { hits: [] }).hits, []);
});
test('real things: somebody else\'s shot that misses ends on the wall it flies into', () => {
  indoors([BOT('b', 0, -2)]); host.ev({ k: 'shot', by: 'b', w: 'pulse', o: [0, 1.45, -2], d: [0.6, 0, 0.8], len: 40, n: 1, hits: [] }); const e = got('shot').at(-1); assert.equal(e.hit.real, true); near(e.len, 5 / 0.6, 0.02); near(e.hit.p[0], 5, 0.02);
  ctx.mods.Room.ready = false; host.ev({ k: 'shot', by: 'b', w: 'pulse', o: [0, 1.45, -2], d: [0.6, 0, 0.8], len: 40, n: 1, hits: [] }); assert.ok(!got('shot').at(-1).hit, 'nothing known: into the air, as before');
});
/** A friend 4 m ahead of the wall. The depth network sees their body as it sees a sofa: it is one more thing of the room. */
const BODY = [-0.28, 0.28, 0, 1.78, -4.15, -3.85], withFriend = (pose = {}, o = {}) => { playAR({ hit: 'both', others: [P('p2', { x: 0, z: -4, acc: 4 }), ...(o.others || [])], role: o.role || 'guest', pose: { vision: 'on', found: null, box: null, ...pose } }); ctx.mods.Room = fakeRoom([BODY, ...WALLS], () => G.self); step(0.1); log.length = 0; sent.length = 0; };
const IN = { seen: true, box: { x: 380, y: 60, w: 80, h: 250, score: 0.8, m: 4, part: 0, away: 4, id: 1, cut: false } };
test('real things, friends: nobody is cover for themselves: a friend whom the camera has in the sights is hit through their own body, near and far', () => {
  for (const m of [4, 9]) { withFriend(IN); G.pose.box = { ...IN.box, m, away: m }; point(0, 1.2, -4); assert.equal(G.self.target && G.self.target.id, 'p2', 'their name is in the sights'); tap(); assert.equal(fired().hits.length, 1, m + ' m'); assert.equal(fired().hits[0].id, 'p2'); const h = shots().at(-1).hit; assert.equal(h.kind, 'player'); assert.ok(!h.real); }
  withFriend(IN, { others: [BOT('b', 0, -5.2)] }); point(0, 1.2, -4); tap(); assert.equal(fired().hits[0].id, 'p2', 'the friend, not the bot behind them'); G.pose.seen = false; G.pose.box = null; point(0, 1.2, -5.2); step(1); tap(); assert.deepEqual(fired().hits, [], 'the bot is hidden by the friend');
  withFriend({ seen: null, vision: 'off' }); ctx.mods.Room = fakeRoom([[-2, 2, 0, 2.4, -2.2, -2], ...WALLS], () => G.self); point(0, 1.2, -4); tap(); assert.equal(fired().hits.length, 1, 'without a word from the camera compass and GPS decide, as ever: a real thing keeps out of what is between people');
  withFriend({ seen: false }); ctx.mods.Room = fakeRoom([[-2, 2, 0, 2.4, -2.2, -2], ...WALLS], () => G.self); point(0, 1.2, -4); tap(); assert.deepEqual(fired().hits, [], 'the camera has nobody there: they are behind the wall'); ctx.mods.Room = undefined;
});
test('real things, friends: nothing is drawn on a person: a shot that ends on a body the depth network sees leaves no mark and is heard, one beside it leaves one', () => {
  const bare = (why) => { const e = shots().at(-1); assert.ok(e.hit && e.hit.real && e.hit.bare, why); assert.ok(e.len > 3.5 && e.len < 4.2, 'but it ends there: ' + e.len); }, mark = (why) => { const h = shots().at(-1).hit; assert.ok(h && h.real && !h.bare, why); };
  withFriend({ seen: false }); point(0, 1.2, -4); tap(); assert.deepEqual(fired().hits, []); bare('the next look may show them there'); withFriend({ seen: null }); point(0, 1.2, -4); tap(); bare('the camera has not said anything yet');
  withFriend({ seen: false }); point(6, 1.2, -4); tap(); mark('the wall far beside them'); withFriend({ seen: false, found: found({ yaw: 40, at: T, m: 4 }) }); ctx.mods.Room = fakeRoom([[2.2, 2.9, 0, 1.78, -3.2, -2.9], ...WALLS], () => G.self); point(2.57, 1.2, -3.06); G.pose.found.at = T; tap(); bare('where the camera had somebody a moment ago, whatever GPS says');
  withFriend({ seen: false, found: found({ yaw: -60, at: T, m: 4 }) }); point(2.2, 1.2, -7); G.pose.found.at = T - 1; tap(); mark('17 degrees beside where GPS has them: the camera had the only friend over there a second ago'); G.pose.found.at = T - 9; step(1); tap(); assert.equal(shots().at(-1).hit.bare, true, 'that is long ago');
  withFriend({ seen: false }); host.ev({ k: 'shot', by: 'p2', w: 'pulse', o: [3, 1.2, -4], d: [-1, 0, 0], len: 40, n: 1, hits: [] }); const e = got('shot').at(-1); assert.equal(e.hit, null, 'nor by the shot of somebody else'); assert.ok(e.len < 3.2);
  withFriend({ seen: false }); G.players.get('p2').away = true; point(0, 1.2, -4); tap(); mark('a phone that is gone is nobody'); ctx.mods.Room = undefined;
});
/** What the finder says of a look: when, which way, how much of the world it shows (degrees to each side); and somebody beside the dot as crowd.js has them. */
const look = (o = {}) => ({ at: T, yaw: G.pose.yaw, pitch: G.pose.pitch, half: 20, ...o }), walker = (o = {}) => ({ id: 31, yaw: 0, pitch: -6, hw: 0.07, hh: 0.21, side: 0.07, up: 0.21, down: 0.21, away: 4, at: T, miss: 0, late: false, v: 0, ...o });
test('real things, friends: where a fresh look shows that nobody is, a miss leaves its mark, whatever GPS says; on somebody it never does, whoever it is', () => {
  const at = (x, z, pose, o) => { withFriend({ seen: false, others: [], ...pose }, o); ctx.mods.Room = fakeRoom(WALLS, () => G.self); point(x, 1.2, z); G.pose.look = look(pose && pose.look); if (pose && pose.others) for (const t of pose.others) if (t.at > T - 0.3) t.at = T; step(1 / 60); tap(1 / 60); return shots().at(-1).hit; };
  assert.ok(!at(0, -7).bare, 'GPS has them right there, the picture shows the wall'); assert.ok(at(0, -7, { look: { at: T - 1 } }).bare, 'a look that is a second old says nothing'); assert.ok(at(0, -7, { look: { yaw: 40 } }).bare, 'nor one that looked elsewhere');
  assert.ok(at(0, -7, { dark: true }).bare, 'nor one in the dark: there GPS keeps its word');
  for (const v of [walker(), walker({ miss: 1, at: T - 0.9 })]) { const h = at(0, -7, { others: [v] }); assert.ok(h.bare && h.real && h.p, 'somebody is there, or was until the last look missed them'); }
  const wide = (x, z, o) => at(x, z, { others: [walker(o)] }).bare; assert.ok(wide(0.5 * 7 / 4, -7), 'half a metre beside their middle is still at their sleeve'); assert.ok(!wide(0.8 * 7 / 4, -7), 'the wall three metres behind them shows at 0.8 m');
  assert.ok(wide(0.8 * 7 / 6.5, -7, { away: 6.5, side: 0.04 }), '... but not when they stand at that very wall'); assert.ok(!wide(2.2, -7, { away: 6.5, side: 0.04 }), 'well beside them it does');
  assert.ok(at(0, -7, { look: {} }, { others: [P('p3', { x: 0, z: -40, acc: 5 })] }).bare === undefined, 'the wall is far before whoever is 40 m away');
  ctx.mods.Room = fakeRoom([[-30, 30, 0, 9, -41, -40.5]], () => G.self); step(0.5); point(0, 1.2, -40); G.pose.look = look(); tap(1 / 60); assert.ok(shots().at(-1).hit.bare, 'so far away the finder misses people: there GPS keeps its word'); ctx.mods.Room = undefined;
});
test('real things, friends: whoever the finder misses for some looks gets no mark, not even when it has forgotten them', () => {
  withFriend({ seen: false, others: [walker()] }); ctx.mods.Room = fakeRoom([BODY, ...WALLS], () => G.self); G.players.get('p2').acc = null; G.pose.anchor = true; G.pose.fix = null; point(0, 1.2, -4); G.pose.look = look(); G.pose.others[0].at = T; step(1 / 60); let marks = 0;
  for (let i = 0; i < 12; i++) { if (i === 2) G.pose.others = []; G.pose.look = look(); tap(1 / 60); step(0.12); const h = shots().at(-1).hit; if (!h.bare) marks++; }
  assert.equal(marks, 0, 'two looks without them, and the track is gone: for two seconds they may still stand there'); assert.equal(got('mark').length, 0);
  for (let i = 0; i < 6; i++) { step(0.3); G.pose.look = look(); } tap(1 / 60); assert.ok(!shots().at(-1).hit.bare, 'after that it is the wall of the room'); ctx.mods.Room = undefined;
});
test('real things, friends: a miss the picture could not judge is heard at once and seen when the next look says that nobody is there, within a quarter of a second', () => {
  const at = () => { withFriend({ seen: false, others: [] }); ctx.mods.Room = fakeRoom(WALLS, () => G.self); point(0, 1.2, -7); log.length = 0; tap(1 / 60); assert.ok(shots().at(-1).hit.bare); step(0.1); assert.equal(got('mark').length, 0); };
  at(); G.pose.look = look(); step(0.1); assert.equal(got('mark').length, 1); const m = got('mark')[0], h = shots().at(-1).hit; assert.deepEqual(Object.keys(m), ['w', 'd', 'p', 'n', 'soft']); assert.deepEqual(m.p, h.p); assert.equal(m.w, 'pulse'); step(0.5); assert.equal(got('mark').length, 1, 'once');
  at(); step(0.2); G.pose.look = look(); step(0.2); assert.equal(got('mark').length, 0, 'later it would be a mark without a shot');
  at(); G.pose.others = [walker({ at: T })]; G.pose.look = look(); step(0.3); assert.equal(got('mark').length, 0, 'somebody is there');
  at(); G.pose.found = found({ yaw: 0, pitch: 0, at: T - 0.1, m: 4 }); G.pose.look = look(); step(0.3); assert.equal(got('mark').length, 0); assert.equal(got('maybe').length, 1, 'and it was a hit'); ctx.mods.Room = undefined;
});
test('near misses: a shot that goes past a friend in the picture tells the host whom, on which side and how far; the picture decides, not GPS', () => {
  const at = (yaw, o = {}, pose = {}) => { withFriend({ seen: false, others: [walker({ miss: 0, at: T, ...o })], ...pose }); ctx.mods.Room = undefined; G.pose.yaw = yaw; G.pose.pitch = 0; step(1 / 60); for (const t of G.pose.others || []) if (t.at > T - 1) t.at = T; G.pose.look = look(); tap(1 / 60); assert.deepEqual(fired().hits, []); return fired().near; };
  const d = (m) => Math.atan(m / 4) * 180 / Math.PI;
  for (const m of [0.5, 1, 1.6]) for (const k of [1, -1]) { const n = at(k * d(m)); assert.ok(Array.isArray(n), k * m + ' m'); assert.equal(n[0], 'p2'); assert.ok(Math.abs(n[1] - k * m * 10) <= 2.5, `${k * m} m: ${n[1]}`); assert.ok(Number.isInteger(n[1]) && n[1] !== 0); }
  assert.equal(at(d(2.3)), undefined, 'that is no near miss any more'); assert.equal(at(d(1), { at: T - 2, miss: 1 }), undefined, 'whoever is not in the picture any more'); assert.equal(at(d(1), {}, { others: null }), undefined); assert.ok(at(d(1), {}, { anchor: true, fix: null }), 'GPS is not needed: with one opponent nobody else can be meant');
  withFriend(IN); point(0, 1.2, -4); G.pose.others = [walker({ at: T })]; tap(1 / 60); assert.equal(fired().hits.length, 1); assert.equal('near' in fired(), false, 'who is hit is not missed');
  withFriend({ seen: false, others: [walker()] }); ctx.mods.Room = fakeRoom([[-3, 3, 0, 2.4, -2.2, -2], ...WALLS], () => G.self); G.pose.yaw = d(1); G.pose.pitch = 0; G.pose.look = look(); step(1 / 60); tap(1 / 60); assert.equal(fired().near, undefined, 'it ended on a wall before them'); ctx.mods.Room = undefined;
  play(); tap(1 / 60); assert.equal('near' in fired(), false, 'nothing of it in the yard');
});
test('near misses: on the phone of the friend it goes by on that side, as far as that, wherever GPS has the two of them', () => {
  for (const gps of [{ x: 0, z: -9 }, { x: 14, z: 3 }]) for (const off of [-12, 6]) {
    withFriend({ seen: false }, { others: [P('p3', { x: 5, z: 5 })] }); host.snap([P('me', { name: 'Ada' }), P('p2', { ...gps, acc: 8 }), P('p3', { x: 5, z: 5 })]); log.length = 0; const g = G.self, s = { k: 'shot', by: 'p2', w: 'pulse', o: [gps.x, C.EYE, gps.z], d: [0.6, 0.1, 0.7937], len: 90, n: 1, hits: [] };
    host.ev(s, { k: 'near', by: 'p2', to: 'me', off }); const n = got('near'); assert.equal(n.length, 1); const e = n[0]; assert.deepEqual(Object.keys(e), ['by', 'w', 'x', 'z', 'd', 'o', 'miss', 'far']); assert.equal(e.w, 'pulse'); near(e.miss, Math.abs(off) / 10, 1e-9); near(Math.hypot(e.x - g.x, e.z - g.z), e.miss, 1e-6);
    near(e.d[0] * (e.x - g.x) + e.d[2] * (e.z - g.z), 0, 1e-6, 'beside me'); const right = (e.x - g.x) * -e.d[2] + (e.z - g.z) * e.d[0]; assert.equal(Math.sign(right), Math.sign(off), 'on the right of whoever shoots: ' + right); assert.ok(e.far >= 4 && e.far <= 14);
    log.length = 0; host.ev(s, { k: 'near', by: 'p2', to: 'p3', off }); assert.equal(got('near').length, 0, 'past somebody else'); host.ev({ k: 'near', by: 'p3', to: 'me', off }); host.ev({ k: 'near', by: 'p2', to: 'me' }); assert.equal(got('near').length, 0, 'nonsense');
  }
});
test('the real world without real cover: a shot into the ground leaves its mark there, but not where the picture shows somebody before it', () => {
  const at = (others) => { withFriend({ seen: false, others }); ctx.mods.Room = undefined; point(0, 0, -6); G.pose.look = look(); for (const t of others) t.at = T; step(1 / 60); tap(1 / 60); return shots().at(-1).hit; };
  const h = at([]); assert.equal(h.kind, 'world'); assert.ok(!h.bare); assert.ok(at([walker({ pitch: -12, up: 0.25, down: 0.25 })]).bare);
});
test('the first beat: my shot at a friend whom the camera has is answered in the same frame, before the host has said a word; once a shot, and only for them', () => {
  const beats = () => got('maybe'), at = (pose, o) => { withFriend(pose, o); point(0, 1.2, -4); step(1 / 60); log.length = 0; tap(1 / 60); };
  at(IN); assert.equal(beats().length, 1); const e = beats()[0], g = G.self; assert.deepEqual(Object.keys(e), ['id', 'x', 'y', 'z', 'part', 'k']); assert.equal(e.id, 'p2'); assert.equal(e.part, 'body'); assert.ok(e.k >= 0.5 && e.k <= 1);
  const d = Math.hypot(e.x - g.x, e.y - C.EYE, e.z - g.z); near(d, fired().hits[0].dist, 0.05, 'as far away as the picture says'); near(U.angDiff(Math.atan2(e.x - g.x, -(e.z - g.z)) * 180 / Math.PI, g.yaw), 0, 0.2, 'at the dot'); near(Math.asin((e.y - C.EYE) / d) * 180 / Math.PI, g.pitch, 0.2, 'at the dot');
  assert.deepEqual([got('hitconfirm').length, got('damage').length, G.players.get('p2').hp], [0, 0, 100], 'no number, no word and no health before the host has spoken');
  for (const [why, pose, o] of [['nobody there', { seen: false }], ['the camera has said nothing yet', { seen: null }], ['no finder: compass and GPS only guess', { seen: null, vision: 'off' }]]) { at(pose, o); assert.equal(out('fire').length, 1); assert.equal(beats().length, 0, why); }
  for (const [part, want] of [['head', 'head'], ['torso', 'body'], ['arms', 'body'], ['legs', 'legs']]) { at({ ...IN, box: { ...IN.box, meets: () => ({ part, off: 0, beside: false }) } }); assert.equal(beats()[0].part, want, 'the part that the points say'); }
  withFriend(IN); host.ev({ k: 'kill', by: 'x', to: 'p2', src: 'pulse', head: false, streak: 1, assists: [], first: false }); point(0, 1.2, -4); step(1 / 60); log.length = 0; tap(1 / 60); assert.equal(beats().length, 0, 'they are out');
  withFriend({ seen: false }, { others: [BOT('b', 0, -2.5)] }); G.players.get('p2').away = true; point(0, 1.2, -2.5); step(1 / 60); log.length = 0; tap(1 / 60); assert.equal(fired().hits[0].id, 'b'); assert.equal(beats().length, 0, 'a bot has his own answer: he is drawn'); ctx.mods.Room = undefined;
});
test('a friend who is just back in: my shot arrives and does not count, and says so at once; no first beat, until the guard is over or they have fired', () => {
  const guard = (on) => { host.snap([P('me', { name: 'Ada' }), P('p2', { x: 0, z: -4, guard: on })]); step(1 / 60); log.length = 0; sent.length = 0; step(0.3); tap(1 / 60); };
  withFriend(IN); point(0, 1.2, -4); guard(true); assert.equal(fired().hits.length, 1, 'the host is told as ever'); assert.equal(got('maybe').length, 0, 'no first beat'); assert.deepEqual(got('soaked'), [{ id: 'p2' }]);
  guard(false); assert.equal(got('maybe').length, 1); assert.equal(got('soaked').length, 0);
});
test('the first beat: a shot the camera could not judge yet is answered when the look has come, with the claim that goes to the host', () => {
  withFriend({ seen: null, anchor: false, fix: { acc: 8 } }); ctx.mods.Room = undefined; G.pose.seen = false; point(0, 1.2, -4); step(1 / 60); log.length = 0; sent.length = 0; tap(1 / 60); const t = T; assert.ok(fired().n > 0, 'open'); assert.equal(got('maybe').length, 0);
  step(0.15); G.pose.found = found({ yaw: 0, pitch: 0, at: t, m: 4 }); step(1 / 60); assert.equal(out('late').length, 1); assert.equal(got('maybe').length, 1); const e = got('maybe')[0]; assert.equal(e.id, 'p2'); near(Math.hypot(e.x, e.z), 4, 1.5); step(0.5); assert.equal(got('maybe').length, 1, 'once');
});
test('real things, friends: a grenade or a flash at a friend in the sights goes to their place in the rules, not to where it would roll in my room: the host measures the blast to that place; my picture flies it to the friend I see', () => {
  for (const id of ['nade', 'flash']) for (const far of [4, 9, 14]) {        // the wall is 7 m away, the friend 4 m away in the picture and `far` by GPS
    withFriend(IN); host.snap([P('me', { name: 'Ada' }), P('p2', { x: 0, z: -far, acc: 8 })]); G.self.energy = 9; point(0, 1.2, -4); step(1); assert.equal(G.self.target && G.self.target.id, 'p2'); press(id); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60);
    const u = out('use').at(-1), v = G.players.get('p2'), e = got('gadget').at(-1); assert.ok(u, 'thrown'); assert.equal(u.g, id); near(u.x, v.rx, 0.05); near(u.z, v.rz, 0.05); assert.equal(u.y, undefined, 'at their feet'); assert.equal(e.plan, undefined, 'nor through my room in the picture'); near(e.to[0], 0, 0.1); near(e.to[2], -3.5, 0.15);      // it flies to the friend I see, half a metre before their feet (SPEC 13.24)
  }
  withFriend({ seen: false }); G.self.energy = 9; point(-3, 1.6, -7); step(1 / 60); press('nade'); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60); assert.ok(got('gadget').at(-1).plan, 'at nobody it flies through my room as before'); ctx.mods.Room = undefined;
});
test('real things, friends: a bot who is hidden behind a friend takes nothing from them: their name and the red dot stay, wherever GPS has them', () => {
  for (const gps of [3, 9, 20]) { withFriend(IN, { others: [BOT('b', 0, -5.2)] }); host.snap([P('me', { name: 'Ada' }), P('p2', { x: 0, z: -gps, acc: 8 }), BOT('b', 0, -5.2)]); point(0, 1.2, -4); step(1); assert.equal(G.self.target && G.self.target.id, 'p2', 'GPS ' + gps + ' m'); tap(); assert.equal(fired().hits[0].id, 'p2'); }
  withFriend({ seen: false }, { others: [BOT('b', 0, -5.2)] }); point(0, 1.2, -5.2); step(1); assert.equal(G.self.target, null, 'nobody the camera sees: no name for the hidden bot'); ctx.mods.Room = undefined;
});
test('real things: nothing in the yard, and nobody asks there', () => {
  play({ x: 0, z: 10, yaw: 0, others: [BOT('b', 0, 4)] }); const R = ctx.mods.Room = fakeRoom([[-3, 3, 0, 2, 7, 7.4]], () => G.self); aimAt(0, 1.2, 4); step(0.1); tap(); assert.equal(fired().hits.length, 1); assert.equal(R.asked, 0); ctx.mods.Room = undefined;
});
test('real things, friends: my phone tells the host which bots it cannot see, four times a second at most, and nothing else about the room', () => {
  indoors([BOT('b', 2.4, -4.4), BOT('c', -0.4, -2), P('ann', { x: 1.7, z: -5 })], { role: 'guest' }); step(1); const ins = out('in'), told = ins.filter((m) => m.hid !== undefined);
  assert.ok(told.length >= 3 && told.length <= 5, told.length + ' of ' + ins.length); assert.ok(told.every((m) => m.hid === 'b'), 'the bot behind the wardrobe; never a person: ' + told[0].hid);
  const plain = Object.keys(ins.find((m) => m.hid === undefined)); assert.deepEqual(Object.keys(told[0]).filter((k) => !plain.includes(k)), ['hid']);
  sent.length = 0; host.snap([P('me', { name: 'Ada' }), BOT('b', -2.5, -2), BOT('c', -0.4, -2)]); step(1); const after = out('in').filter((m) => m.hid !== undefined); assert.ok(after.length >= 1 && after.at(-1).hid === ''); assert.ok(after.filter((m) => m.hid === '').length <= 2, 'said, and then no more');
  sent.length = 0; ctx.mods.Room.ready = false; step(1); assert.ok(out('in').length > 5 && out('in').every((m) => m.hid === undefined), 'nothing known, nothing said'); ctx.mods.Room = undefined;
});
test('real things, friends: my phone tells the host up to three places where a bot would be in my reach, once a second in the pose, already before "Go", and once that there are none any more', () => {
  const seats = (o) => { const asked = []; return { asked, tick(now, sp) { asked.push(sp.id); }, words: (now) => o.say(now) }; }; let at = -9, says = [1.5, -4, -3.2, -2.1], n = 0; const R0 = () => { const r = fakeRoom(WALLS, () => G.self); r.seats = seats({ say: (now) => { if (now - at < 0.99) return null; at = now; n++; return says; } }); return r; };
  indoors([BOT('c', -0.4, -2)], { role: 'guest' }); const R = ctx.mods.Room = R0(); sent.length = 0; at = -9; step(2); const ins = out('in'), told = ins.filter((m) => m.seats !== undefined); assert.ok(told.length >= 2 && told.length <= 3, told.length + ' of ' + ins.length); assert.deepEqual(told[0].seats, says); assert.ok(ins.length > 10 && R.seats.asked.length === ins.length, 'the search goes on with every pose'); assert.equal(R.seats.asked[0], C.spaceOf(G.set).id);
  says = []; step(1.1); assert.deepEqual(out('in').filter((m) => m.seats !== undefined).at(-1).seats, [], 'said as it is'); sent.length = 0; ctx.mods.Room = fakeRoom(WALLS, () => G.self); step(1); assert.ok(out('in').length > 5 && out('in').every((m) => m.seats === undefined), 'a room that finds none'); ctx.mods.Room = undefined; step(1); assert.ok(out('in').every((m) => m.seats === undefined));
  for (const role of ['solo', 'host']) { indoors([BOT('b', 2.4, -4.4)], { role }); const r = ctx.mods.Room = R0(); at = -9; step(1); assert.ok(out('in').every((m) => m.seats === undefined), role); assert.equal(r.seats.asked.length, 0, role + ': the host asks his own room himself'); } ctx.mods.Room = undefined;
});
test('a host that does not say that it understands what my phone cannot see (an older page): said on G, so that my room keeps out of it', () => {
  const say = (o) => { Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set }, phase: 'lobby', ...o }); return G.hostHid; }; assert.equal(say({ hid: 1 }), true); assert.equal(say({}), false); assert.equal(say({ hid: 'x' }), false); assert.equal(say({ hid: 1 }), true);
});
test('real things: alone, or as the host, nothing about it goes out', () => {
  for (const role of ['solo', 'host']) { indoors([BOT('b', 2.4, -4.4)], { role }); step(1); assert.ok(out('in').every((m) => m.hid === undefined), role); } ctx.mods.Room = undefined;
});
test('real things: a grenade goes where the room lets it: off the wall, on the wardrobe, behind the sofa; the host is told the place where it came to rest, and the picture ends there', () => {
  const toss = (aim) => { indoors([], { slots: ['pulse', 'scatter'] }); G.self.energy = 9; point(...aim); step(1 / 60); press('nade'); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60); const u = out('use').at(-1), e = got('gadget').at(-1); assert.ok(u && e, 'thrown'); assert.equal(e.plan.length, 97 * 3); assert.ok(Math.abs(e.plan[288] - u.x) < 0.02 && Math.abs(e.plan[290] - u.z) < 0.02, `the picture ends at ${e.plan[288]}, ${e.plan[290]}, the place is ${u.x}, ${u.z}`); assert.deepEqual([e.to[0], e.to[1], e.to[2]], [u.x, u.y || 0, u.z]); return u; };
  const wall = toss([-3, 1.6, -7]); assert.ok(wall.z > -6.95 && wall.z < -3.5 && wall.y === undefined, 'it came back off the wall: ' + JSON.stringify(wall)); const top = toss([-0.4, 0.85, -3.2]); assert.ok(Math.abs(top.y - 0.85) < 0.05 && Math.abs(top.z + 3.2) < 0.4, 'it lies on it: ' + JSON.stringify(top));
  const back = toss([-0.4, 1.3, -5]); assert.ok(back.z < -3.65, 'over it: ' + JSON.stringify(back)); assert.ok(back.y === undefined);
});
test('real things: a throw at a wall of the room meets it where I aim, also a little past the far ring; a wall far outside the play space changes nothing', () => {
  const toss = (boxes, aim) => { indoors([], { boxes, slots: ['pulse', 'scatter'], set: { space: 'room', lives: 1 } }); G.self.energy = 9; point(...aim); step(1 / 60); press('nade'); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60); return { e: got('gadget').at(-1), u: out('use').at(-1) }; };
  const a = toss(WALLS, [-1.5, 1.6, -7]); let hit = null; for (let i = 0; i < 97; i++) if (a.e.plan[i * 3 + 2] < -6.75) { hit = a.e.plan[i * 3 + 1]; break; } assert.ok(hit > 1 && hit < 2.4, 'it meets the wall at ' + hit); assert.ok(a.u.z > -6.95, JSON.stringify(a.u));
  const b = toss([[-30, 30, 0, 6, -40, -20]], [0, 1.6, -20]); assert.ok(Math.hypot(b.u.x, b.u.z) < 6.8, 'a level phone out of doors: ' + JSON.stringify(b.u)); ctx.mods.Room = undefined;
});
test('real things: a rocket knows its wall, a turret stands before it, not in it', () => {
  indoors([]); G.self.energy = 9; point(0, 1.6, -7); step(1 / 60); assert.equal(Client.useGadget('rocket'), true); const r = out('use').at(-1); assert.ok(Math.abs(r.far - 7) < 0.05, JSON.stringify(r)); step(0.5); G.self.energy = 9; point(1.8, 1.2, -2.6); step(1 / 60); assert.equal(Client.useGadget('turret'), true); const t = out('use').at(-1); assert.ok(!ctx.mods.Room.inside(t.x, t.z, 0.2) && t.z > -2.6, JSON.stringify(t)); assert.equal(t.y, undefined); ctx.mods.Room = undefined;
});
test('real things: a long throw that would roll on ends where the host lets it end, in the picture too', () => {
  let far = 0;
  for (const [x, z] of [[0, 0], [0, -19], [8, 5]]) for (const [d, tall] of [[20, 0.3], [23, 0.4], [24, 0.3], [25, 0.2], [25.3, 0.15], [25.5, 0.5], [25.8, 0.8], [25.9, 0.1]]) {        // something low out there: aimed at its top edge it goes over and rolls on
    indoors([], { boxes: [[-40, 40, 0, tall, z - d - 0.1, z - d]], slots: ['pulse', 'scatter'], set: { space: 'field' } }); G.self.x = x; G.self.z = z; G.self.energy = 9; point(x, tall * 0.98, z - d); step(1 / 60); press('nade'); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60);
    const u = out('use').at(-1), e = got('gadget').at(-1), who = `from ${x},${z} at ${d} m, ${tall} m tall`, way = Math.hypot(u.x - x, u.z - z); assert.ok(u && e.plan, who); if (way > GADGETS.nade.range - 0.05) far++;
    assert.ok(way <= GADGETS.nade.range + 0.01, `${who}: ${way.toFixed(2)} m`); assert.ok(Math.hypot(u.x, u.z) <= Arena.AR_RADIUS, `${who}: ${Math.hypot(u.x, u.z).toFixed(2)} m from the middle`); assert.ok(!(u.y > 2.2));
    assert.ok(Math.hypot(e.plan[288] - u.x, e.plan[290] - u.z) < 0.02, `${who}: the picture ends at ${e.plan[288]}, ${e.plan[290]}, the place is ${u.x}, ${u.z}`); assert.ok(Math.hypot(e.plan[0] - x, e.plan[2] - z) < 1, `and begins in the hand: ${e.plan[0]}, ${e.plan[2]} ${who}`);
  }
  assert.ok(far > 9, far + ' of 24 come to the limit');
});
test('real things: without the room a throw is what it was, to the letter', () => {
  indoors([]); ctx.mods.Room.ready = false; G.self.energy = 9; point(-3, 0, -7); step(1 / 60); press('nade'); let n = 0; while (!out('use').length && n++ < 120) step(1 / 60); assert.deepEqual(Object.keys(out('use')[0]), ['t', 'g', 'x', 'z', 'yaw', 'pitch']); assert.equal(got('gadget')[0].plan, undefined); step(0.6); G.self.energy = 9; Client.useGadget('rocket'); assert.deepEqual(Object.keys(out('use').at(-1)), ['t', 'g', 'x', 'z', 'yaw', 'pitch']); ctx.mods.Room = undefined;
});

// ---------------------------------------------------------------- the finder of people is still loading (SPEC 15.9)
test('the host hears how far my finder of people is: in the lobby and while everybody walks apart, not in play', () => {
  boot({ role: 'guest' }); host.welcome({ mode: 'team', world: 'ar' }); setPhase('lobby'); Object.assign(G.pose, { ok: true, camera: true, vision: 'loading' }); host.phase('lobby', { set: { world: 'ar' } }); step(0.6); assert.equal(out('in').pop().find, 'loading');
  host.phase('countdown', { countdown: 10, set: { world: 'ar' } }); step(0.3); assert.equal(out('in').pop().find, 'loading'); G.pose.vision = 'on'; step(0.3); assert.equal(out('in').pop().find, 'on'); host.phase('play'); step(0.3); assert.equal('find' in JSON.parse(JSON.stringify(out('in').pop())), false);
});
test('while it loads a pull costs no round and says why; with a bot in the match, at close range, and once it has failed, the weapon works', () => {
  const pull = () => { G.input.fire = true; step(0.05); G.input.fire = false; step(0.3); }, full = () => G.self.ammo.pulse;
  playAR({ hit: 'cam', others: [P('p2', { x: 0, z: -4 })], pose: { vision: 'loading', seen: null } }); let n = full(); for (let i = 0; i < 4; i++) pull(); assert.equal(full(), n); assert.equal(out('fire').length, 0); assert.ok(got('notyet').length >= 4, 'the screen is told at every pull');
  G.pose.vision = 'on'; G.pose.seen = false; pull(); assert.equal(full(), n - 1, 'and then it fires');
  playAR({ hit: 'cam', others: [P('p2', { x: 0, z: -4 })], pose: { vision: 'failed', seen: null } }); n = full(); pull(); assert.equal(full(), n - 1, 'it will never come');
  playAR({ hit: 'cam', others: [P('p2', { x: 0, z: -4 }), P('b1', { bot: 2, x: 5, z: 2 })], pose: { vision: 'loading', seen: null } }); n = full(); pull(); assert.equal(full(), n - 1, 'bots need no finder');
  playAR({ hit: 'gps', others: [P('p2', { x: 0, z: -4 })], pose: { vision: 'loading', seen: null } }); n = full(); pull(); assert.equal(full(), n - 1, 'the places decide there');
  playAR({ hit: 'cam', others: [P('p2', { x: 0, z: -4, alive: false })], pose: { vision: 'loading', seen: null } }); n = full(); pull(); assert.equal(full(), n - 1, 'nobody is left to be found');
});
