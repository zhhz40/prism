// Spent cases: rigid bodies over a floor (src/render/cases.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CASES, caseOf, newCase, stepCase, moveCase, magOut, fit } from '../../src/render/cases.js';
import { fakeRoom, SOFA, ROBE, WALLS } from './fakeroom.mjs';
import { WEAPONS, WEAPON_IDS } from '../../src/core/const.js';
import { RL, RL_COVER } from '../../src/render/viewmodel.js';

const thrown = (kind, seed) => { let s = seed * 7919 + 1; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647), K = CASES[kind]; return Object.assign(newCase(), { on: true, kind, r: K.r, h: K.len / 2, x: 0, y: 1.4, z: 0, vx: 0.6 + r(), vy: 1 + r() * 0.5, vz: r() - 0.5, ax: 0, ay: 0, az: 1, wx: (r() - 0.5) * 12, wy: 10 + r() * 15, wz: (r() - 0.5) * 20 }); };
const low = (c) => c.y - c.h * Math.abs(c.ay) - c.r * Math.sqrt(Math.max(0, 1 - c.ay * c.ay));
const energy = (c) => 9.81 * c.y + (c.vx ** 2 + c.vy ** 2 + c.vz ** 2) / 2;

test('every weapon but the blade throws a case that suits its family', () => {
  for (const id of WEAPON_IDS) if (!WEAPONS[id].melee) assert.ok(CASES[caseOf(id, WEAPONS[id])], id);
  assert.equal(caseOf('scatter', WEAPONS.scatter), 'shell'); assert.equal(caseOf('pulse', WEAPONS.pulse), 'rifle'); assert.equal(caseOf('volt', WEAPONS.volt), 'pistol');
  assert.ok(CASES.sniper.len > CASES.rifle.len && CASES.rifle.len > CASES.pistol.len && CASES.shell.r > CASES.sniper.r);
});
for (const kind of Object.keys(CASES)) test(`a ${kind} case tumbles, hops, never sinks into the floor and comes to rest lying down`, () => {
  let hops = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const c = thrown(kind, seed), e0 = energy(c); let worst = 0;
    for (let t = 0; t < 4.5; t += 1 / 60) { stepCase(c, 1 / 60); worst = Math.min(worst, low(c)); assert.ok(Number.isFinite(c.x + c.y + c.z + c.ax + c.wx)); assert.ok(energy(c) < e0 * 1.02, 'it never gains speed from nothing'); }
    assert.ok(worst > -0.0015, `${kind} ${seed}: ${worst}`); assert.ok(Math.abs(c.ay) < 0.1, `${kind} ${seed} lies flat, not on its end: ${c.ay}`);
    assert.ok(Math.hypot(c.vx, c.vz) < 0.12, 'it has stopped'); assert.ok(Math.hypot(c.x, c.z) < 3, 'it did not run away'); hops += c.hits;
  }
  assert.ok(hops >= 40, `${hops} strikes in 20 throws`);
});
test('nothing stays standing on its end, however steeply it came down: the old magazine did now and then', () => {
  let s = 777; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647), up = {};
  for (const [kind, turn] of [['mag', 0.35], ['pistol', 1], ['shell', 1]]) for (let i = 0; i < 900; i++) {
    const K = CASES[kind], a = (i % 2 ? 80 : -80) * Math.PI / 180 + (r() - 0.5) * 0.35, b = r() * 6.28, w = (11 + 15 * r()) * turn, fps = [60, 24, 8][i % 3];
    const c = Object.assign(newCase(), { on: true, kind, r: K.r, h: K.len / 2, y: 0.3 + r() * 0.7, vy: -3 - 2 * r(), ax: Math.cos(a) * Math.sin(b), ay: Math.sin(a), az: Math.cos(a) * Math.cos(b), wx: w * (r() - 0.5) * 0.7, wy: w * (r() < 0.8 ? 1 : -0.6), wz: w * (r() - 0.3) });
    for (let t = 0; t < 4.5; t += 1 / fps) stepCase(c, 1 / fps); if (Math.abs(c.ay) > 0.1) up[kind] = (up[kind] || 0) + 1;
  }
  assert.deepEqual(up, {});
});
test('it flies the same at 20 frames a second as at 120', () => {
  const a = thrown('rifle', 3), b = thrown('rifle', 3); for (let i = 0; i < 10; i++) stepCase(a, 0.05); for (let i = 0; i < 60; i++) stepCase(b, 1 / 120);
  assert.ok(Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.03, `${a.y} ${b.y}`);
});

test('a case that passes close to the eye, or is seen through a scope, never fills the picture', () => {
  const tan = Math.tan(70 / 2 * Math.PI / 180), scoped = Math.tan(28 / 2 * Math.PI / 180), part = (len, d, t) => len * fit(len, d, t) / (2 * d * t);
  for (const K of Object.values(CASES)) for (const t of [tan, scoped]) for (let d = 0.05; d < 3; d += 0.05) assert.ok(part(K.len, d, t) <= 0.101, `${K.len} at ${d}`);
  assert.equal(fit(CASES.rifle.len, 1.6, tan), 1, 'on the floor it has its real size');
  assert.equal(fit(CASES.rifle.len, 0, tan), 0);
});

test('in a real room a case lies on the sofa, comes back off the wardrobe, and falls to the floor where nothing is known', () => {
  const R = fakeRoom([SOFA, ROBE, ...WALLS], () => ({ x: 0, z: 0 })), go = (kind, seed, at, v, room, fps = 60) => { const c = thrown(kind, seed); Object.assign(c, { x: at[0], y: at[1], z: at[2], vx: v[0], vy: v[1], vz: v[2] }); for (let t = 0; t < 4; t += 1 / fps) { moveCase(c, 1 / fps, room); assert.ok(Number.isFinite(c.x + c.y + c.z)); } return c; };
  for (const kind of Object.keys(CASES)) for (const fps of [60, 24]) for (let seed = 1; seed <= 6; seed++) {
    const a = go(kind, seed, [-0.6, 1.2, -3.15], [0, 0, 0], R, fps); assert.ok(Math.abs(low(a) - 0.85) < 0.02, `${kind} ${seed} at ${fps}: on the sofa, ${low(a)}`);
    const b = go(kind, seed, [2.1, 1.5, -2.2], [0, 0.3, -2], R, fps); assert.ok(b.z > -2.72 && low(b) < 0.02 && low(b) > -0.003, `${kind} ${seed} at ${fps}: before the wardrobe, ${b.z} ${low(b)}`);
  }
  const c = go('rifle', 2, [0, 1.6, -1], [1, 0, 0], null), d = thrown('rifle', 2); Object.assign(d, { x: 0, y: 1.6, z: -1, vx: 1, vy: 0, vz: 0 }); for (let t = 0; t < 4; t += 1 / 60) stepCase(d, 1 / 60); assert.deepEqual(c, d, 'without a room: as it was');
});
test('the old magazine falls out of the weapon exactly once, also when the pictures come slowly or one of them takes long', () => {
  const rl = RL; for (const rl of [RL, RL_COVER]) for (const dur of [1.4, 2, 3]) for (const dt of [1 / 60, 1 / 30, 0.1, 0.2, 0.3, 0.45]) for (let phase = 0; phase < 1; phase += 0.09) {
    let fell = false, times = 0, at = 0; for (let t = phase * dt; t < dur; t += dt) { const tau = magOut(t / dur, rl, dur, fell); if (tau > 0) { times++; fell = true; at = tau; } }
    assert.equal(times, 1, `reload ${dur} s, pulled at ${rl.pull}, a picture every ${dt.toFixed(3)} s`); assert.ok(at >= 0.32 && at <= 0.5, 'and never from below the floor: ' + at);
  }
  assert.equal(magOut(-1, rl, 2, false), 0, 'no reload'); assert.equal(magOut(0.7, rl, 2, false), 0.5, 'a picture that comes late, when the new one is in: the old one falls all the same'); assert.equal(magOut(0.7, rl, 2, true), 0, 'but once only');
});
