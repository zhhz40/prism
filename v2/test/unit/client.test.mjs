// Client: pure maths, then scripted fake-host sessions (no DOM, no network). node --test test/unit/client.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile, Store } from '../../src/core/store.js';
import { Client, raySphere, rayCylinder, rayBody, spreadDir, pelletDir, resolveVictim, matchOutcome, matchXp } from '../../src/client/client.js';

const { EYE, WEAPONS, GADGETS, RULES } = C;
const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b} +/- ${eps}, got ${a}`);

// ------------------------------------------------------------------------------------------------ harness
const EVENT_NAMES = ['phase', 'shot', 'hitconfirm', 'damage', 'kill', 'streak', 'spawn', 'reload', 'swap', 'dry', 'gadget', 'boom',
  'blind', 'turret', 'drop', 'zone', 'wave', 'say', 'energy', 'result', 'toast'];
const log = [];
for (const name of EVENT_NAMES) bus.on(name, (data) => log.push({ name, data }));
const got = (name) => log.filter((e) => e.name === name).map((e) => e.data);
const sent = [], left = [], rumbles = [];
const out = (t) => sent.filter((m) => m.t === t);
const ctx = {
  G, bus, C, Arena, U, Flow: { leave: (why) => left.push(why) },
  mods: { Net: { send: (m) => sent.push(JSON.parse(JSON.stringify(m))) }, Input: { rumble: (ms) => rumbles.push(ms) } },
  query: new URLSearchParams('seed=7'),
};
let T = 100;

function boot(o = {}) {
  if (G.phase !== 'home') setPhase('home');
  resetMatch();
  G.role = o.role === undefined ? 'guest' : o.role; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  G.set = { mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both' };
  G.lobby = { players: [], canStart: false, why: '' };
  G.cfg = { ...DEFAULT_CFG, aimAssist: false, ...o.cfg };
  G.profile = { ...newProfile(), name: 'Ada', ...o.profile }; G.profile.cfg = G.cfg;
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, board: false, pause: false, touch: false, locked: false };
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
    const inp = G.input; inp.lookX = 0; inp.lookY = 0; inp.reload = false; inp.swap = false; inp.gadget = null;
  }
}

const P = (id, o = {}) => ({
  id, name: id.toUpperCase(), team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true,
  guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0, ...o,
});
const NO_ENTS = () => ({ turrets: [], drops: [], zone: null, wave: null });
const host = {
  welcome(set = {}, phase = 'lobby') { Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set, ...set }, phase }); },
  lobby(players = [{ id: 'me', name: 'Ada', team: 1, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }], o = {}) {
    Client.onMessage({ t: 'lobby', set: { ...G.set, ...o.set }, players, canStart: !!o.canStart, why: o.why || '' });
  },
  phase(phase, o = {}) { Client.onMessage({ t: 'phase', phase, set: { ...G.set, ...o.set }, countdown: o.countdown, origin: o.origin === undefined ? null : o.origin }); },
  snap(players, o = {}) { Client.onMessage({ t: 'snap', left: o.left === undefined ? 200 : o.left, players, ents: o.ents || NO_ENTS(), score: o.score || { 1: 0, 2: 0 } }); },
  ev(...e) { Client.onMessage({ t: 'ev', e }); },
  end(result) { Client.onMessage({ t: 'end', result }); },
};

/** Straight into a running match. Default spot: the open lane along the south wall, looking east (52 m clear). */
function play(o = {}) {
  boot(o);
  host.welcome({ mode: o.mode || 'ffa', world: o.world || 'sim', hit: o.hit || 'both' });
  host.phase('countdown', { countdown: 4, origin: o.origin });
  const mine = P('me', { name: 'Ada', x: o.x === undefined ? -20 : o.x, z: o.z === undefined ? 21.3 : o.z, yaw: o.yaw === undefined ? 90 : o.yaw, team: o.team || 0,
    energy: o.energy === undefined ? 3 : o.energy, lives: o.mode === 'horde' ? C.MODES.horde.lives : 0, ...o.me });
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
  assert.equal(rayBody(0, EYE, 0, feet[0], feet[1], feet[2], 0, -5).zone, 'body', 'shins');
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
  assert.equal(f('pulse', 0), 1); assert.equal(f('pulse', 30), 1); near(f('pulse', 39), 0.85); near(f('pulse', 48), 0.7); assert.equal(f('pulse', 80), 0.7);
  assert.equal(f('scatter', 8), 1); near(f('scatter', 14), 0.675); near(f('scatter', 20), 0.35);
  assert.equal(f('longshot', 5), 1); assert.equal(f('longshot', 95), 1);
  near(f('volt', 21), 0.775); near(f('volt', 28), 0.55);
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
  // point blank: 3 m away, bearings are noise, the camera decides when exactly one player is that close
  const close = F('c', 3, 0), other = F('d', 0, -30);
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [close, other] })).id, 'c');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [close, F('c2', -3, 0), other] })), null, 'two at point blank: undecidable');
  assert.equal(resolveVictim(Q({ mode: 'gps', seen: true, heading: 180, foes: [close, other] })), null, 'gps mode has no camera fallback');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: null, heading: 180, foes: [close, other] })), null, 'nor does an unknown camera');
  assert.equal(resolveVictim(Q({ mode: 'both', seen: true, heading: 180, foes: [F('c', 13, 0), other] })), null, '13 m is not point blank');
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
  assert.equal(matchOutcome({ mode: 'horde', reason: 'time', winner: { team: 0, id: null, draw: false } }, 'me', 0), 'win', 'survived to the end');
  assert.equal(matchOutcome({ mode: 'horde', reason: 'time', winner: { team: 0, id: null, draw: true } }, 'me', 0), 'win', 'Last Stand is decided by the reason alone');
  assert.equal(matchOutcome({ mode: 'ffa' }, 'me', 0), 'lose', 'no winner named: the same verdict as the results screen');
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
test('hello carries the profile; the loadout is sanitised', () => {
  boot({ profile: { name: '  Ada   Lovelace the First ', xp: 1200, skin: 'frost', slots: ['volt', 'longshot'], pid: 'pid1234567' } });
  assert.deepEqual(Client.hello(), { t: 'hello', pid: 'pid1234567', name: 'Ada Lovelace t', ver: C.VERSION, slots: ['volt', 'longshot'], skin: 'frost', level: 3 });
  boot({ profile: { name: '', xp: 0, skin: 'gold', slots: ['bogus', 'pulse'] } });
  const h = Client.hello();
  assert.match(h.name, /^Player\d\d$/, 'an unnamed player gets a stable placeholder');
  assert.equal(Client.hello().name, h.name);
  assert.deepEqual(h.slots, ['pulse', 'scatter'], 'unknown and duplicate blasters fall back to the defaults');
  assert.equal(h.skin, 'stock', 'a finish above my level is not worn'); assert.equal(h.level, 1);
  boot({ profile: { slots: ['scatter', 'scatter'] } });
  assert.deepEqual(Client.hello().slots, ['scatter', 'pulse']);
  boot({ profile: { slots: ['constructor', 'toString'] } });
  assert.deepEqual(Client.hello().slots, ['pulse', 'scatter'], 'prototype names are not blasters');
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
  assert.deepEqual(G.lobby, { players: [{ id: 'me', name: 'Ada', team: 0, bot: 0, host: false, fix: true, level: 1, skin: 'stock' }], canStart: true, why: '' }); assert.equal(G.phase, 'lobby');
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

test('collision: walls stop me, I slide along them, and I never end up inside a box', () => {
  play({ x: 0, z: 0, yaw: 0 });
  const s = G.self;
  G.input.mz = 1; step(2);
  near(s.z, -3.95 + C.MOVE_R, 1e-6, 'stopped at the container face'); near(s.x, 0, 1e-9); assert.ok(s.speed < 0.01, 'no speed against a wall');
  s.yaw = 45; step(1);
  near(s.z, -3.95 + C.MOVE_R, 1e-6, 'still on the wall'); assert.ok(s.x > 2.5, 'slid east'); near(s.speed, RULES.walk * Math.SQRT1_2, 0.05, 'at the sideways share of the speed');
  play({ x: 31, z: 21, yaw: 135 });
  G.input.mz = 1; step(2);
  near(G.self.x, Arena.ARENA.maxX - C.MOVE_R, 1e-6); near(G.self.z, Arena.ARENA.maxZ - C.MOVE_R, 1e-6);
  // a long random walk with a slow frame rate now and then
  play({ x: 0, z: 0, yaw: 0 });
  const rng = U.makeRng(99);
  for (let i = 0; i < 400; i++) {
    G.input.mx = rng() * 2 - 1; G.input.mz = rng() * 2 - 1; G.self.yaw = rng() * 360;
    step(0.25, rng() < 0.2 ? 0.05 : 1 / 60);
    assert.equal(Arena.blocked('sim', G.self.x, G.self.z, C.MOVE_R - 0.01), false, `free at ${G.self.x}, ${G.self.z}`);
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
  assert.equal(got('shot').length, 10, 'pulse: shots at 0, 0.15 ... 1.35 s'); assert.equal(out('fire').length, 10); assert.equal(G.self.ammo.pulse, 14);
  assert.equal(G.self.stats.shots, 10);
  for (const f of out('fire')) { assert.equal(f.w, 'pulse'); assert.ok(Array.isArray(f.hits)); assert.equal(typeof f.yaw, 'number'); assert.equal(typeof f.pitch, 'number'); }
  for (const e of got('shot')) { assert.equal(e.by, 'me'); assert.equal(e.mine, true); assert.equal(e.pellet, 0); assert.equal(e.w, 'pulse'); assert.deepEqual(e.o, [-20, EYE, 21.3]); near(Math.hypot(...e.d), 1, 1e-9); }
  play({ profile: { slots: ['volt', 'pulse'] } });
  hold(1.99);
  assert.equal(out('fire').length, 25, 'volt: 12.5 shots a second even though frames are 16.7 ms apart'); assert.equal(G.self.ammo.volt, 7);
  play({ profile: { slots: ['volt', 'pulse'] } });
  hold(1.99, 1 / 30);
  assert.equal(out('fire').length, 25, 'and at 30 fps');
  assert.deepEqual(rumbles.length, 25, 'a haptic tick per shot');
});

test('a shot is answered in the same frame as the trigger', () => {
  play();
  G.input.fire = true; T += 1 / 60; G.now = T; Client.update(1 / 60, T);
  assert.equal(got('shot').length, 1); assert.equal(out('fire').length, 1); assert.equal(G.self.ammo.pulse, 23); assert.equal(G.self.lastShot, T);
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
  step(0.16); assert.equal(Client.fire(), true); assert.equal(out('fire').length, 2);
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
  step(0.1); assert.equal(s.reloadUntil, 0); assert.ok(s.ammo.pulse >= 23, 'full again (and already firing: the trigger is still held)'); assert.equal(out('fire').length, 3);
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
  hold(0.5); const leftIn = s.ammo.pulse; assert.equal(leftIn, 20);
  G.input.reload = true; step(1 / 60);
  assert.equal(got('reload').length, 1); assert.equal(Client.reload(), false, 'already reloading'); assert.equal(Client.fire(), false);
  // swapping cancels the reload, takes 0.35 s, keeps a magazine per blaster
  step(0.5); const before = out('fire').length; assert.equal(Client.swap(), true);
  assert.equal(s.weapon, 'scatter'); assert.equal(s.reloadUntil, 0); assert.deepEqual(got('swap'), [{ by: 'me', w: 'scatter', mine: true }]); assert.deepEqual(out('swap'), [{ t: 'swap', w: 'scatter' }]);
  assert.equal(Client.swap(), false, 'wheel flutter is ignored'); assert.equal(Client.fire(), false, 'still drawing');
  step(0.2); assert.equal(Client.fire(), false, 'not after 0.2 s'); step(0.13); assert.equal(out('fire').length, before, 'nor after 0.33 s');
  assert.equal(Client.fire(), false, 'a press 20 ms early is remembered'); step(0.04);
  assert.equal(out('fire').length, before + 1, 'and fires the moment the blaster is up, 0.35 s after the swap');
  assert.equal(s.ammo.scatter, 5); assert.equal(s.ammo.pulse, leftIn, 'the cancelled reload did not fill the magazine');
  step(0.3); G.input.swap = true; step(1 / 60); assert.equal(s.weapon, 'pulse'); assert.equal(got('swap').length, 2);
  step(0.4); assert.equal(Client.reload(), true); step(WEAPONS.pulse.reload + 0.02); assert.equal(s.ammo.pulse, 24); assert.equal(s.ammo.scatter, 5);
  // swapping to an empty blaster reloads it once it is up
  s.ammo.scatter = 0; Client.swap(); step(0.3); assert.equal(s.reloadUntil, 0); step(0.4); assert.ok(s.reloadUntil > 0); assert.equal(got('reload').pop().w, 'scatter');
});

test('recoil: the view climbs per shot, settles back part of the way, and the offsets are exposed', () => {
  play();
  const s = G.self; let peak = 0, last = 0, rises = 0;
  G.input.fire = true;
  step(0.8, 1 / 60, () => { if (s.pitch > last + 0.05) rises++; last = s.pitch; peak = Math.max(peak, s.kickPitch); });
  G.input.fire = false;
  const shots = out('fire').length, top = s.pitch;
  assert.equal(shots, 6); assert.ok(rises >= 6, 'every shot lifts the view');
  assert.ok(top > 1.2 && top < 0.9 * shots, `climbed while firing (${top})`); assert.ok(peak > 0.5 && peak < 2, `visible bounce (${peak})`);
  assert.ok(s.kickPitch > 0.2, 'part of the climb is a recoverable offset');
  const pitches = out('fire').map((f) => f.pitch); for (let i = 1; i < pitches.length; i++) assert.ok(pitches[i] > pitches[i - 1], 'each shot leaves higher than the last');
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
  near(s.spread, w.spreadHip + 3 * w.bloom, 1e-9, 'three shots of bloom');
  step(1.2); near(s.spread, w.spreadHip, 1e-9, 'recovered');
  hold(2); step(0.01); assert.ok(s.spread <= w.spreadHip + 5 * w.bloom + 1e-9 && s.spread > w.spreadHip + 3 * w.bloom, 'bloom is capped');
  step(1.5);
  G.input.mz = 1; step(0.6); near(s.spread, w.spreadHip * 1.6, 1e-9, 'running'); G.input.mz = 0; step(0.5);
  G.input.ads = true; step(0.3); near(s.spread, w.spreadAds, 1e-9, 'sights, standing');
  G.input.mz = 1; step(0.6); near(s.spread, w.spreadAds * 1.6 + 0.25, 1e-9, 'sights, walking'); G.input.mz = 0; step(0.5);
  G.input.fire = true; step(0.35); G.input.fire = false;
  near(s.spread, w.spreadAds + 3 * w.bloom * 0.4, 1e-9, 'aimed bursts bloom less');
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
  step(1.3); sent.length = 0; log.length = 0;
  aimAt(-5, 1.0, 21.3); tap();
  f = out('fire')[0];
  assert.equal(f.hits[0].zone, 'body'); near(f.hits[0].dist, (15 - C.BODY_R) / Math.cos(Math.atan2(EYE - 1, 15)), 0.011);
  assert.equal(G.self.stats.hits, 2); assert.equal(G.self.stats.heads, 1); assert.equal(G.self.stats.shots, 2);
});

test('hit claims: cover blocks, friends do not, the nearest foe wins, the dead are ignored', () => {
  play({ ...SNIPER, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  scoped(); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'a container is in the way');
  let e = got('shot')[0];
  assert.equal(e.hit.kind, 'world'); assert.equal(e.hit.id, null); assert.equal(e.hit.zone, null); near(e.hit.p[2], -3.95, 0.01); near(e.len, 3.95, 0.01);
  for (const [k, v] of [0, 0, 1].entries()) near(e.hit.n[k], v, 1e-12, 'normal of the container face');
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
  play({ others: [P('b1', { bot: 1, x: 30, z: 21.3 })] });
  G.input.ads = true; step(0.3); tap();
  assert.deepEqual(out('fire')[0].hits, [], '50 m is beyond the pulse rifle');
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
  step(1 / 60); assert.equal(G.self.target, null, 'behind a container');
  play({ mode: 'team', team: 1, others: [P('mate', { team: 1, x: -5, z: 21.3 })] });
  step(1 / 60); assert.equal(G.self.target, null, 'friends are not targets');
});

test('G.self.aim: ground and box points under the crosshair for gadgets', () => {
  play({ x: 0, z: 0, yaw: 90 });
  const s = G.self;
  s.pitch = -30; step(1 / 60);
  near(s.aim.dist, EYE / Math.tan(30 * U.DEG), 1e-6); near(s.aim.x, s.aim.dist, 1e-6); near(s.aim.z, 0, 1e-6); assert.equal(s.aim.ok, true);
  s.yaw = 0; s.pitch = 0; step(1 / 60);
  near(s.aim.z, -3.95 + 0.35, 1e-6, 'just in front of the container'); near(s.aim.x, 0, 1e-9); assert.equal(s.aim.ok, true);
  s.pitch = 50; step(1 / 60); assert.equal(s.aim.ok, false, 'the sky is not a spot');
  play({ others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  step(1 / 60); assert.equal(G.self.aim.x, -5); assert.equal(G.self.aim.z, 21.3); near(G.self.aim.dist, 15, 1e-9, 'aiming at a foe marks their feet');
  G.self.yaw = 270; G.self.pitch = 0; step(1 / 60);
  assert.equal(G.self.aim.ok, true); near(G.self.aim.x, -32 + 0.35, 1e-6, 'the yard wall');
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
  // cover still protects
  play({ ...SNIPER, cfg: { aimAssist: true }, x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 0, z: -10 })] });
  G.input.touch = true; scoped(); G.self.pitch = 12; G.self.yaw = 2.6; step(1 / 60); tap();
  assert.deepEqual(out('fire')[0].hits, [], 'no bending over a container');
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
  step(0.6); host.snap([P('me', { x: 0, z: 0, energy: 1 })]); host.snap([P('me', { x: 0, z: 0, energy: 2 })]); assert.equal(s.energy, 2, 'later the host is believed');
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
  host.snap([P('me', { x: -20, z: 21.3, energy: 9 })]); step(0.5); G.input.gadget = 'turret'; step(1 / 60);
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
  // spots stay in the yard, turrets stand clear of boxes
  play({ energy: 10, x: 0, z: 0, yaw: 0 }); step(1 / 60);
  Client.useGadget('turret'); u = out('use').pop(); assert.equal(Arena.blocked('sim', u.x, u.z, 0.5), false); near(u.z, -3.95 + 0.6, 0.011);
  play({ energy: 10, x: 28, z: 21.3, yaw: 90 }); G.self.pitch = 40; step(1 / 60);
  Client.useGadget('strike'); u = out('use').pop(); near(u.x, 31.65, 0.011, 'kept inside the yard');
  // the top of a crate is not a landing spot: the aim marker and the throw go to the ground beside it
  play({ energy: 10, x: -8.5, z: 0, yaw: 0 }); G.self.pitch = -Math.atan2(EYE - 1.2, 3.4) / U.DEG; step(1 / 60);
  assert.equal(G.self.aim.ok, true); near(G.self.aim.x, -8.5, 1e-6); near(G.self.aim.z, -2.8 + 0.35, 1e-6, 'in front of the crate I am looking down on');
  Client.useGadget('nade'); u = out('use').pop(); assert.equal(Arena.blocked('sim', u.x, u.z, 0.3), false); near(u.z, -2.45, 0.011);
});

test('gadgets: not while down, paused or before GO', () => {
  boot({ role: 'solo' }); host.welcome(); host.phase('countdown', { countdown: 4 }); host.snap([P('me', { energy: 10 })]); step(1 / 60);
  assert.equal(Client.useGadget('shield'), false, 'countdown');
  host.phase('play'); G.paused = true; step(1 / 60); assert.equal(Client.useGadget('shield'), false, 'paused'); G.paused = false;
  host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  assert.equal(Client.useGadget('shield'), false, 'down'); assert.equal(out('use').length, 0); assert.equal(G.self.energy, 10);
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
  play({ others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  const s = G.self;
  hold(0.5); host.ev({ k: 'kill', by: 'b1', to: 'me', src: 'pulse', head: false, streak: 1, assists: [], first: false });
  step(1); log.length = 0;
  host.ev({ k: 'spawn', id: 'me', x: 29.5, z: 15, yaw: 270 });
  assert.equal(s.alive, true); assert.equal(s.hp, 100); assert.equal(s.x, 29.5); assert.equal(s.z, 15); assert.equal(s.yaw, 270); assert.equal(s.pitch, 0);
  assert.equal(s.ammo.pulse, 24); assert.equal(s.ammo.scatter, 6); assert.equal(s.guard, true); assert.equal(s.killedBy, null); assert.equal(s.respawnAt, 0);
  assert.equal(s.kickPitch, 0); assert.equal(s.reloadUntil, 0);
  assert.deepEqual(got('spawn'), [{ id: 'me', x: 29.5, z: 15, yaw: 270, me: true }]);
  host.ev({ k: 'spawn', id: 'b1', x: 0, z: 20.5, yaw: 0 });
  const b1 = G.players.get('b1');
  assert.equal(b1.rx, 0); assert.equal(b1.rz, 20.5); assert.equal(b1.spawnedAt, T); assert.equal(b1.alive, true); assert.deepEqual(got('spawn')[1], { id: 'b1', x: 0, z: 20.5, yaw: 0, me: false });
  step(0.3); assert.equal(b1.rx, 0, 'no slide from the old position');
  host.ev({ k: 'spawn', id: 'me', x: 0, z: -5.2, yaw: 0 });
  assert.equal(Arena.blocked('sim', s.x, s.z, C.MOVE_R - 0.01), false, 'a spawn inside a box is pushed out');
});

test('other players: shots, reloads and swaps become bus events; my own echoes are ignored', () => {
  play({ x: 0, z: 0, yaw: 0, others: [P('b1', { bot: 2, x: 3, z: 0 }), P('b2', { bot: 1, x: -3, z: 2 })] });
  host.ev({ k: 'shot', by: 'me', w: 'pulse', o: [0, EYE, 0], d: [0, 0, -1], len: 3.95, n: 1, hits: [] }, { k: 'reload', by: 'me', w: 'pulse' }, { k: 'swap', by: 'me', w: 'scatter' });
  assert.equal(log.length, 0, 'my own shot, reload and swap were shown when I did them'); assert.equal(G.players.get('me').lastShot, T);
  // a miss into the container north of the centre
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
  assert.deepEqual(got('reload'), [{ by: 'b1', w: 'volt', dur: WEAPONS.volt.reload, mine: false }]); assert.deepEqual(got('swap'), [{ by: 'b1', w: 'scatter', mine: false }]);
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
  host.ev({ k: 'wave', n: 3, count: 7 }); assert.deepEqual(got('wave'), [{ n: 3, count: 7 }]);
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

test('interpolation: teleports and respawns snap instead of sliding across the yard', () => {
  play();
  walk(1, 3);
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 25, z: -15 })]);
  const v = G.players.get('b1');
  assert.equal(v.rx, 25); assert.equal(v.rz, -15); step(0.2); assert.equal(v.rx, 25, 'stays there');
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 25, z: -15, alive: false, hp: 0 })]);
  host.snap([P('me', { x: -20, z: 21.3 }), P('b1', { bot: 2, x: 20, z: -15, alive: true })]);
  assert.equal(v.rx, 20, 'revived somewhere else: no slide'); step(0.1); assert.equal(v.speed, 0);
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

test('match end: XP, level, unlocks, profile stats, announcer, result event', () => {
  play({ profile: { xp: 300 } });
  const saved = G.profile; hold(0.5); const fired = out('fire').length;
  const result = { mode: 'ffa', reason: 'limit', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD({}, [{ id: 'b1', name: 'Viper', team: 0, bot: 2, k: 9, d: 8, a: 0, score: 900, heads: 1, shots: 200, hits: 50, dmg: 990, best: 3, awards: [] }]) };
  log.length = 0;
  host.end(result);
  const gained = 100 + 300 + 12 * 100 + 4 * 50 + 3 * 25;
  assert.equal(G.phase, 'end'); assert.equal(gained, 1875);
  assert.deepEqual(G.result.xp, { gained, before: 300, after: 2175, levelBefore: 1, levelAfter: 4, unlocked: ['Range', 'Frost'] });
  assert.equal(G.result.mode, 'ffa'); assert.equal(G.result.board, result.board); assert.equal(result.xp, undefined, 'the host message is not modified');
  assert.equal(saved.xp, 2175);
  assert.deepEqual(saved.stats, { matches: 1, wins: 1, tags: 12, downs: 5, assists: 4, heads: 3, bestStreak: 5, shots: 180, hits: 71, waves: 0 });
  assert.equal(Store.get('profile', null).xp, 2175, 'saved');
  assert.deepEqual(log.map((e) => e.name), ['phase', 'result', 'say'], 'the result is set before the screen changes');
  assert.equal(got('result')[0].result, G.result); assert.deepEqual(got('say'), [{ line: 'win', text: 'Victory!' }]); assert.deepEqual(got('phase'), [{ from: 'play', to: 'end' }]);
  host.end(result); assert.equal(saved.xp, 2175, 'a repeated end message does not pay twice'); assert.equal(saved.stats.matches, 1);
  assert.ok(fired >= 3); G.input.fire = true; step(0.5); assert.equal(out('fire').length, fired, 'no firing on the results screen');
});

test('match end: defeat, draw, team and horde results add up over several matches', () => {
  play({ mode: 'team', team: 1, profile: { xp: 5000 } });
  const prof = G.profile; prof.stats.bestStreak = 9; prof.stats.matches = 10;
  host.end({ mode: 'team', reason: 'time', winner: { team: 2, id: null, draw: false }, teamScore: { 1: 20, 2: 31 }, waves: 0, board: BOARD({ team: 1, k: 2, a: 0, heads: 0, best: 2 }) });
  assert.deepEqual(got('say'), [{ line: 'lose', text: 'Defeat.' }]); assert.equal(G.result.xp.gained, 300); assert.deepEqual(G.result.xp.unlocked, []);
  assert.equal(prof.stats.wins, 0); assert.equal(prof.stats.matches, 11); assert.equal(prof.stats.bestStreak, 9, 'best streak only goes up'); assert.deepEqual(G.teamScore, { 1: 20, 2: 31 });
  // same profile, next match: a draw in horde mode with waves
  const keep = { ...prof, stats: { ...prof.stats } };
  play({ mode: 'horde', profile: keep });
  host.end({ mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 7, board: BOARD({ k: 40, a: 0, heads: 10, best: 12 }) });
  assert.deepEqual(got('say'), [{ line: 'lose', text: 'Defeat.' }]); assert.equal(G.result.xp.gained, 100 + 4000 + 250 + 7 * 120);
  assert.equal(G.profile.stats.waves, 7); assert.equal(G.profile.stats.bestStreak, 12); assert.equal(G.profile.stats.matches, 12); assert.equal(G.profile.stats.tags, 42);
  assert.ok(G.result.xp.levelAfter > G.result.xp.levelBefore); assert.ok(G.result.xp.unlocked.includes('Arctic'));
  play({ mode: 'ffa' });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: null, draw: true }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD({ k: 0, a: 0, heads: 0 }) });
  assert.deepEqual(got('say'), [{ line: 'draw', text: 'Draw.' }]); assert.equal(G.result.xp.gained, 100);
  // not on the board (joined as the match ended): results show, nothing is earned
  play({ profile: { xp: 50 } });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'b1', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: [] });
  assert.equal(G.result.xp.gained, 0); assert.equal(G.profile.xp, 50); assert.equal(G.profile.stats.matches, 0); assert.equal(G.phase, 'end');
});

test('rematch: a new countdown starts from a clean slate', () => {
  play({ role: 'guest', others: [P('b1', { bot: 2, x: -5, z: 21.3 })] });
  hold(0.5); Client.swap(); host.ev({ k: 'blind', id: 'me', dur: 9 });
  host.end({ mode: 'ffa', reason: 'time', winner: { team: 0, id: 'me', draw: false }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: BOARD() });
  host.phase('lobby'); assert.equal(G.phase, 'lobby');
  host.phase('countdown', { countdown: 4 });
  const s = G.self;
  assert.equal(G.phase, 'countdown'); assert.equal(G.result, null); assert.equal(G.players.size, 0); assert.equal(s.weapon, 'pulse'); assert.equal(s.ammo.pulse, 24);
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

test('AR: recoil is a small view kick that fully recovers; the phone stays the aim', () => {
  playAR({ pose: { yaw: 50, pitch: 2 } });
  const s = G.self;
  hold(0.6); assert.ok(s.kickPitch > 0.1 && s.kickPitch < 1.2, `kick ${s.kickPitch}`); near(s.pitch, 2 + s.kickPitch, 1e-9);
  step(1.5); assert.equal(s.kickPitch, 0); assert.equal(s.pitch, 2); assert.equal(s.yaw, 50);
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

test('AR: the weapon cone and range apply; a blast claims pellets by distance', () => {
  const at = (deg, dist) => [P('p2', { x: dist * Math.sin(deg * U.DEG), z: -dist * Math.cos(deg * U.DEG), acc: 5 })];
  const pull = (slots, others) => { playAR({ hit: 'gps', others, profile: { slots } }); tap(); return out('fire')[0].hits; };
  // 15 m, both fixes 5 m: base cone atan(8/15) = 28 degrees
  assert.equal(pull(['pulse', 'scatter'], at(25, 15)).length, 1, 'pulse: inside 28 degrees');
  assert.equal(pull(['longshot', 'scatter'], at(25, 15)).length, 0, 'longshot: cone x0.6 = 17 degrees');
  assert.equal(pull(['longshot', 'scatter'], at(15, 15)).length, 1);
  assert.equal(pull(['scatter', 'pulse'], at(38, 15)).length > 0, true, 'scatter: cone x1.5 = 42 degrees');
  assert.equal(pull(['pulse', 'scatter'], at(38, 15)).length, 0);
  assert.equal(pull(['scatter', 'pulse'], at(0, 31)).length, 0, 'beyond scatter range + both accuracies');
  assert.equal(pull(['pulse', 'scatter'], at(0, 31)).length, 1);
  const close = pull(['scatter', 'pulse'], at(0, 3)), mid = pull(['scatter', 'pulse'], at(0, 10)), far = pull(['scatter', 'pulse'], at(0, 18));
  assert.equal(close.length, 8); assert.equal(mid.length, 4); assert.equal(far.length, 1);
  for (const h of close) assert.deepEqual(h, { id: 'p2', zone: 'body', dist: 3 });
});

test('AR: drones are ray-tested like in the yard, and the nearer target wins', () => {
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
  assert.deepEqual(out('in')[0], { t: 'in', lat: null, lon: null, acc: null, fix: false }, 'no fix yet');
  Object.assign(G.pose, { anchor: false, fix: { lat: 52.00012345, lon: 13.00054321, acc: 7.26, t: 0 }, acc: 7.26 }); sent.length = 0; step(1.1);
  assert.deepEqual(out('in')[0], { t: 'in', lat: 52.00012345, lon: 13.00054321, acc: 7.3, fix: true });
  host.phase('countdown', { countdown: 4, origin: { lat: 52.0001, lon: 13.0005 } }); sent.length = 0; step(0.2);
  const m = out('in')[0]; assert.ok('x' in m && !('lat' in m), 'arena metres once the origin exists'); near(m.z, -(52.00012345 - 52.0001) * 110540, 0.011);
});
