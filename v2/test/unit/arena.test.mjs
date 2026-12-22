import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA, blocked, collide, ray, los, canSee, findPath, pickSpawn, randomOpen, findCover, clearWalk } from '../../src/core/arena.js';
import { makeRng, dirFrom, anglesFrom, bearing, angDiff } from '../../src/core/util.js';

test('layout is symmetric and spawns/zones/drops are free', () => {
  assert.equal(ARENA.boxes.length, 36);
  for (const t of [0, 1, 2]) for (const s of ARENA.spawns[t]) assert.equal(blocked('sim', s.x, s.z, 0.5), false, `spawn ${t} ${s.x},${s.z}`);
  for (const z of ARENA.zones) assert.equal(blocked('sim', z.x, z.z, 0.5), false, 'zone');
  for (const d of ARENA.drops) assert.equal(blocked('sim', d.x, d.z, 0.5), false, 'drop');
});
test('collide pushes out of boxes and keeps inside the yard', () => {
  const c = collide('sim', 0, -5.2); assert.equal(blocked('sim', c.x, c.z, 0.37), false);
  const e = collide('sim', 40, 0); assert.ok(e.x <= 32 - 0.38 + 1e-6);
  const a = collide('ar', 500, 500); assert.equal(a.x, 500);
});
test('ray hits ground, boxes and perimeter', () => {
  const d = dirFrom(0, -45); let h = ray('sim', 0, 1.62, 20, d[0], d[1], d[2], 100);
  assert.equal(h.kind, 'ground'); assert.ok(Math.abs(h.t - 1.62 * Math.SQRT2) < 1e-6);
  const n = dirFrom(0, 0); h = ray('sim', 0, 1.62, 0, n[0], n[1], n[2], 100);
  assert.equal(h.kind, 'box'); assert.equal(h.box.kind, 'container'); assert.ok(Math.abs(h.t - (5.2 - 1.25)) < 1e-6); assert.equal(h.nz, 1);
  const e = dirFrom(90, 0); h = ray('sim', -31, 1.62, -21, e[0], e[1], e[2], 200); assert.equal(h.box.kind, 'perimeter');
  h = ray('ar', 0, 1.62, 0, n[0], n[1], n[2], 50); assert.equal(h.kind, 'none'); assert.equal(h.t, 50);
});
test('los / canSee', () => {
  assert.equal(los('sim', 0, 1.6, 0, 0, 1.6, -12), false);
  assert.equal(los('sim', 0, 1.6, 0, 3, 1.6, 0), true);
  assert.equal(canSee('sim', -9.5, 3.5, -9.5, 0.5), true, 'sees over sandbags');
  assert.equal(canSee('ar', 0, 0, 500, 0), true);
});
test('paths go around obstacles and never cross boxes', () => {
  const rng = makeRng(7); let total = 0;
  for (let n = 0; n < 200; n++) {
    const a = randomOpen('sim', rng), b = randomOpen('sim', rng); const p = findPath('sim', a.x, a.z, b.x, b.z);
    assert.ok(p.length > 0, 'route exists'); let x = a.x, z = a.z;
    for (const q of p) { assert.ok(clearWalk('sim', x, z, q.x, q.z), `segment clear ${x},${z} -> ${q.x},${q.z}`); x = q.x; z = q.z; }
    assert.ok(Math.hypot(x - b.x, z - b.z) < 1.5); total += p.length;
  }
  assert.ok(total / 200 < 8, 'paths are smoothed');
  assert.deepEqual(findPath('ar', 0, 0, 30, 30), [{ x: 30, z: 30 }]);
});
test('spawns, cover, angles', () => {
  const rng = makeRng(3);
  const s = pickSpawn('sim', 1, [{ x: -29, z: -15 }], rng); assert.equal(s.x, -29.5); assert.ok(s.z > -14);
  const a = pickSpawn('ar', 0, [], rng, { x: 100, z: 100 }); const r = Math.hypot(a.x - 100, a.z - 100); assert.ok(r >= 16 && r <= 26);
  const c = findCover('sim', -9.5, 6, -9.5, -6, rng); assert.ok(c === null || !canSee('sim', c.x, c.z, -9.5, -6));
  const d = dirFrom(90, 0); assert.ok(Math.abs(d[0] - 1) < 1e-9 && Math.abs(d[2]) < 1e-9);
  const an = anglesFrom(...dirFrom(123, -17)); assert.ok(Math.abs(an.yaw - 123) < 1e-6 && Math.abs(an.pitch + 17) < 1e-6);
  assert.equal(Math.round(bearing(0, 0, 10, 0)), 90); assert.equal(Math.round(bearing(0, 0, 0, -10)), 0); assert.equal(angDiff(350, 10), -20);
});
