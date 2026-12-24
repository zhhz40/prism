import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA, AR_RADIUS, blocked, collide, ray, los, canSee, findPath, pickSpawn, randomOpen, findCover, clearWalk, arrival, fan, makeArena } from '../../src/core/arena.js';
import { SPACES } from '../../src/core/const.js';
import { makeRng, dirFrom, anglesFrom, bearing, angDiff } from '../../src/core/util.js';

test('the live yard has no solids besides its four outer walls', () => {
  assert.deepEqual(ARENA.boxes, [], 'real things are the cover: nothing may be added here');
  const r = 0.38, { minX, maxX, minZ, maxZ } = ARENA;
  for (let x = minX + r + 0.01; x < maxX - r; x += 0.5) for (let z = minZ + r + 0.01; z < maxZ - r; z += 0.5) {
    if (blocked('sim', x, z)) assert.fail(`something stands at ${x}, ${z}`);
    const c = collide('sim', x, z); if (c.x !== x || c.z !== z) assert.fail(`pushed away at ${x}, ${z}`);
  }
  const rng = makeRng(23);                                    // at every height a shot flies on to the wall behind, or to the ground
  for (let n = 0; n < 4000; n++) {
    const x = minX + 0.1 + rng() * (ARENA.w - 0.2), z = minZ + 0.1 + rng() * (ARENA.d - 0.2), y = 0.05 + rng() * 3.5, a = rng() * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a);
    const h = ray('sim', x, y, z, dx, 0, dz, 200), t = Math.min(dx > 0 ? (maxX - x) / dx : dx < 0 ? (minX - x) / dx : 1e9, dz > 0 ? (maxZ - z) / dz : dz < 0 ? (minZ - z) / dz : 1e9);
    assert.equal(h.box.kind, 'perimeter'); assert.ok(Math.abs(h.t - t) < 1e-6, `stopped at ${h.t.toFixed(2)} m, the wall is ${t.toFixed(2)} m away`);
  }
});
test('there is no virtual cover: the range is open and every spawn, zone and drop is free', () => {
  assert.equal(ARENA.boxes.length, 0, 'real things are the cover');
  for (const t of [0, 1, 2]) for (const s of ARENA.spawns[t]) assert.equal(blocked('sim', s.x, s.z, 0.5), false, `spawn ${t} ${s.x},${s.z}`);
  for (const z of ARENA.zones) assert.equal(blocked('sim', z.x, z.z, 0.5), false, 'zone');
  for (const d of ARENA.drops) assert.equal(blocked('sim', d.x, d.z, 0.5), false, 'drop');
  const rng = makeRng(5);
  for (let n = 0; n < 300; n++) { const p = randomOpen('sim', rng); assert.equal(blocked('sim', p.x, p.z), false); }
});
test('the fence keeps players on the range; the real world has no fence', () => {
  const e = collide('sim', 40, 0); assert.ok(e.x <= 32 - 0.38 + 1e-6);
  const c = collide('sim', -50, 60); assert.ok(c.x >= -32 + 0.38 - 1e-6 && c.z <= 22 - 0.38 + 1e-6);
  assert.equal(blocked('sim', 31.9, 0), true); assert.equal(blocked('sim', 0, 0), false);
  const a = collide('ar', 500, 500); assert.equal(a.x, 500); assert.equal(blocked('ar', 500, 500), false);
});
test('rays hit the ground and the fence, never an invisible box', () => {
  const d = dirFrom(0, -45); let h = ray('sim', 0, 1.62, 20, d[0], d[1], d[2], 100);
  assert.equal(h.kind, 'ground'); assert.ok(Math.abs(h.t - 1.62 * Math.SQRT2) < 1e-6);
  const n = dirFrom(0, 0); h = ray('sim', 0, 1.62, 0, n[0], n[1], n[2], 100);
  assert.equal(h.kind, 'box'); assert.equal(h.box.kind, 'perimeter'); assert.ok(Math.abs(h.t - 22) < 1e-6); assert.equal(h.nz, 1);
  const e = dirFrom(90, 0); h = ray('sim', -31, 1.62, -21, e[0], e[1], e[2], 200); assert.equal(h.box.kind, 'perimeter');
  h = ray('ar', 0, 1.62, 0, n[0], n[1], n[2], 50); assert.equal(h.kind, 'none'); assert.equal(h.t, 50);
  const g = dirFrom(0, -10); h = ray('ar', 0, 1.62, 0, g[0], g[1], g[2], 50); assert.equal(h.kind, 'ground');
});
test('everyone on the range can see everyone else', () => {
  const rng = makeRng(11);
  for (let n = 0; n < 200; n++) {
    const a = randomOpen('sim', rng), b = randomOpen('sim', rng);
    assert.equal(canSee('sim', a.x, a.z, b.x, b.z), true); assert.equal(los('sim', a.x, 1.6, a.z, b.x, 1.0, b.z), true);
  }
  assert.equal(canSee('ar', 0, 0, 500, 0), true);
});
test('paths are straight lines across the open range', () => {
  const rng = makeRng(7);
  for (let n = 0; n < 200; n++) {
    const a = randomOpen('sim', rng), b = randomOpen('sim', rng); const p = findPath('sim', a.x, a.z, b.x, b.z);
    assert.equal(p.length, 1, 'one straight leg'); assert.ok(clearWalk('sim', a.x, a.z, p[0].x, p[0].z));
    assert.ok(Math.hypot(p[0].x - b.x, p[0].z - b.z) < 1e-9);
  }
  assert.ok(findPath('sim', 0, 0, 80, 0).length >= 0, 'a goal outside the fence does not throw');
  assert.deepEqual(findPath('ar', 0, 0, 30, 30), [{ x: 30, z: 30 }]);
});
test('spawns, no cover to find, angles', () => {
  const rng = makeRng(3);
  const s = pickSpawn('sim', 1, [{ x: -29, z: -15 }], rng); assert.equal(s.x, -29.5); assert.ok(s.z > -14);
  const a = pickSpawn('ar', 0, [], rng, { x: 100, z: 100 }); const r = Math.hypot(a.x - 100, a.z - 100); assert.ok(r >= 16 && r <= 26);
  // real-world ring: the play space sets the distance, and most drones arrive in front of the player
  let front = 0;
  for (let n = 0; n < 400; n++) {
    const q = pickSpawn('ar', 0, [], rng, { x: 5, z: -3 }, { near: 5, far: 13, facing: 90 });
    const d = Math.hypot(q.x - 5, q.z + 3); assert.ok(d >= 5 - 1e-9 && d <= 13 + 1e-9, 'inside the ring');
    if (Math.abs(angDiff(bearing(5, -3, q.x, q.z), 90)) <= 100) front++;
    assert.ok(Math.abs(angDiff(q.yaw, bearing(q.x, q.z, 5, -3))) < 1e-6, 'the drone faces the player');
  }
  assert.ok(front > 300, 'three quarters or more spawn in front: ' + front);
  const far = pickSpawn('ar', 0, [{ x: 0, z: -8 }], makeRng(1), { x: 0, z: 0 }, { near: 8, far: 8.01, facing: 0, arc: 10 });
  assert.ok(Math.hypot(far.x, far.z + 8) >= 0, 'does not throw when the ring is crowded');
  assert.equal(findCover('sim', -9.5, 6, -9.5, -6, rng), null, 'nothing to hide behind on the range');
  assert.equal(findCover('ar', 0, 0, 5, 5, rng), null);
  const d = dirFrom(90, 0); assert.ok(Math.abs(d[0] - 1) < 1e-9 && Math.abs(d[2]) < 1e-9);
  const an = anglesFrom(...dirFrom(123, -17)); assert.ok(Math.abs(an.yaw - 123) < 1e-6 && Math.abs(an.pitch + 17) < 1e-6);
  assert.equal(Math.round(bearing(0, 0, 10, 0)), 90); assert.equal(Math.round(bearing(0, 0, 0, -10)), 0); assert.equal(angDiff(350, 10), -20);
});

test('real world: a drone arrives on the ring of the play space, mostly in front of the person, inside the play circle', () => {
  const centre = { x: 3, z: -2 };
  for (const id of ['room', 'yard', 'field']) {
    const sp = SPACES[id], rng = makeRng(70 + id.length), me = { x: centre.x, z: centre.z, yaw: 135 }, friend = { x: centre.x + 2, z: centre.z + 1, yaw: 0 };
    let front = 0;
    for (let n = 0; n < 400; n++) {
      const s = arrival(sp, [me, friend], me, centre, rng), d = Math.hypot(s.x - me.x, s.z - me.z);
      assert.ok(d >= sp.far - 1e-6 && d <= Math.max(sp.far + 1, sp.radius) + 1e-6, `${id}: ${d.toFixed(2)} m from the person`);
      assert.ok(Math.hypot(s.x - centre.x, s.z - centre.z) <= sp.radius + 1e-6, `${id}: inside the play circle`);
      assert.ok(Math.hypot(s.x - friend.x, s.z - friend.z) >= sp.far - 2.3, `${id}: not next to the other person`);
      assert.ok(Math.abs(angDiff(s.yaw, bearing(s.x, s.z, me.x, me.z))) < 0.01, `${id}: it looks at the person`);
      if (Math.abs(angDiff(bearing(me.x, me.z, s.x, s.z), me.yaw)) <= 100) front++;
    }
    assert.ok(front / 400 > 0.7, `${id}: ${front} of 400 arrive in the arc the person faces`);
  }
  // nobody there yet (or nobody with a heading): any direction around the centre
  const lone = arrival(SPACES.room, [], null, centre, makeRng(4)), dl = Math.hypot(lone.x - centre.x, lone.z - centre.z);
  assert.ok(dl >= SPACES.room.far - 1e-6 && dl <= SPACES.room.radius);
  // a person who walked to the rim of the big circle: the drone stays inside it and still keeps its distance
  const rim = { x: centre.x + AR_RADIUS - 1, z: centre.z, yaw: 90 }, rng = makeRng(9);
  for (let n = 0; n < 200; n++) {
    const s = arrival(SPACES.field, [rim], rim, centre, rng);
    assert.ok(Math.hypot(s.x - centre.x, s.z - centre.z) <= AR_RADIUS - 1 + 1e-6, 'never past the big circle');
    assert.ok(Math.hypot(s.x - rim.x, s.z - rim.z) >= SPACES.field.near, 'and never on top of the person: ' + Math.hypot(s.x - rim.x, s.z - rim.z).toFixed(1));
  }
});


// ---- the maths still knows solids (tests stand their own walls and pillars): a place made only for these tests
const post = { kind: 'post', x: 0, z: 0, r: 1.75, h: 0.6 }, low = { kind: 'low', x: -9.5, z: 3, w: 0.5, d: 3, h: 1.2 }, beam = { kind: 'beam', x: 9, z: -9, w: 8, d: 0.2, h: 2.86, y: 2.62 };
const Own = makeArena([post, low, beam]);
test('an arena made for a test holds what it was given and leaves the live yard alone', () => {
  assert.deepEqual(Own.ARENA.boxes.map((b) => [b.id, b.kind, b.y]), [[0, 'post', 0], [1, 'low', 0], [2, 'beam', 2.62]]);
  assert.equal(ARENA.boxes.length, 0); assert.equal(Own.blocked('sim', 0, 0), true); assert.equal(Own.blocked('ar', 0, 0), false); assert.equal(blocked('sim', 0, 0), false);
});
test('round things are round: walking and shots meet the circle, not a square around it', () => {
  const q = post.r * 0.7071 + 0.3;                                     // the corner of the square would be solid
  assert.equal(Own.blocked('sim', q + 0.02, q + 0.02, 0.38), false); assert.equal(Own.blocked('sim', post.r + 0.3, 0, 0.38), true);
  for (let a = 0; a < 360; a += 15) {
    const x = Math.sin(a / 57.29578), z = -Math.cos(a / 57.29578), c = Own.collide('sim', x * 0.8, z * 0.8);
    assert.ok(Math.abs(Math.hypot(c.x, c.z) - post.r - 0.38) < 1e-6, 'pushed out along the radius');
    const h = Own.ray('sim', x * 6, 0.3, z * 6, -x, 0, -z, 30);
    assert.equal(h.box.kind, 'post'); assert.ok(Math.abs(h.t - (6 - post.r)) < 1e-6);
    assert.ok(Math.abs(h.nx - x) < 1e-6 && Math.abs(h.nz - z) < 1e-6 && h.ny === 0, 'the face looks at the shooter');
  }
  const in0 = Own.collide('sim', 0, 0); assert.ok(Math.hypot(in0.x, in0.z) >= post.r + 0.38 - 1e-6, 'even from the very middle');
  const down = Own.ray('sim', 1, 3, 0, 0, -1, 0, 9); assert.equal(down.box.kind, 'post'); assert.equal(down.ny, 1); assert.ok(Math.abs(down.t - (3 - post.h)) < 1e-6);
  assert.equal(Own.ray('sim', 5, post.h + 0.05, 1, -1, 0, 0, 9).kind, 'none', 'over the rim');
});
test('what hangs overhead stops a shot and nobody walks into it; a low wall hides the legs, not the eyes', () => {
  assert.equal(Own.blocked('sim', beam.x, beam.z), false);
  const up = Own.ray('sim', beam.x, 1.6, beam.z, 0, 1, 0, 9); assert.equal(up.box.kind, 'beam'); assert.equal(up.ny, -1); assert.ok(Math.abs(up.t - (beam.y - 1.6)) < 1e-6);
  assert.equal(Own.los('sim', -10.3, 0.7, 3, -8.4, 0.7, 3), false); assert.equal(Own.los('sim', -10.3, 1.62, 3, -8.4, 1.62, 3), true); assert.equal(Own.canSee('sim', -10.3, 3, -8.4, 3), true);
});
test('paths go round what stands in the way, by short straight legs', () => {
  const p = Own.findPath('sim', -6, 0, 6, 0); assert.ok(p.length > 1 && p.length < 7, p.length + ' legs');
  let x = -6, z = 0; for (const q of p) { assert.ok(Own.clearWalk('sim', x, z, q.x, q.z), 'a clear leg'); x = q.x; z = q.z; }
  assert.ok(Math.hypot(x - 6, z) < 1e-9); assert.deepEqual(findPath('sim', -6, 0, 6, 0), [{ x: 6, z: 0 }], 'the live yard: straight on');
});

test('a fan of three stands free and evenly spread wherever I stand and look, turned no further than it must be', () => {
  let turned = 0, most = 0, n = 0;
  for (let x = -40; x <= 40; x += 4) for (let z = -40; z <= 40; z += 4) for (let yaw = 0; yaw < 360; yaw += 45) {
    if (blocked('sim', x, z)) continue;
    const f = fan(x, z, yaw, 6, 3, 24); n++;
    assert.equal(f.length, 3);
    for (const p of f) { assert.ok(!blocked('sim', p.x, p.z), `${x},${z},${yaw}`); assert.ok(Math.abs(Math.hypot(p.x - x, p.z - z) - f[0].r) < 0.05 && f[0].r >= 3); }
    const c = (i, j) => Math.hypot(f[i].x - f[j].x, f[i].z - f[j].z), k = 2 * f[0].r * Math.sin(12 * Math.PI / 180);
    assert.ok(Math.abs(c(0, 1) - k) < 0.05 && Math.abs(c(1, 2) - k) < 0.05, `${x},${z},${yaw}`);
    if (f[0].turn) { turned++; most = Math.max(most, Math.abs(f[0].turn)); }
  }
  assert.ok(n > 500 && turned > 0 && turned < n * 0.5 && most <= 180, JSON.stringify({ n, turned, most }));
  assert.equal(fan(0, 9, 0, 6, 3, 24)[0].turn, 0);
});
