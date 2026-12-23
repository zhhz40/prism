// Spent cases: rigid bodies over a floor (src/render/cases.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CASES, caseOf, newCase, stepCase } from '../../src/render/cases.js';
import { WEAPONS, WEAPON_IDS } from '../../src/core/const.js';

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
test('it flies the same at 20 frames a second as at 120', () => {
  const a = thrown('rifle', 3), b = thrown('rifle', 3); for (let i = 0; i < 10; i++) stepCase(a, 0.05); for (let i = 0; i < 60; i++) stepCase(b, 1 / 120);
  assert.ok(Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.03, `${a.y} ${b.y}`);
});
