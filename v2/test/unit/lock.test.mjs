// Lock-on (SPEC 13.10): the plate of the person in my sights hangs over them in the camera picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Lock, headPoint, rayOf, distOf } from '../../src/render/lock.js';
import { G } from '../../src/core/state.js';
import { View } from '../../src/core/view.js';
import { WEAPONS, REACH } from '../../src/core/const.js';

const W = 844, H = 390, FOV = 60, F = 1 / Math.tan((FOV / 2) * Math.PI / 180), P0 = F / (W / H), PX_TAN = 0.5 * H * F;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);

/** A camera at (x, 1.6, z) turned `yaw` degrees to the right of north (north = -z), as three.js would hold it. */
function camera(yaw = 0, x = 0, z = 0) {
  const r = yaw * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const P = new Array(16).fill(0); P[0] = P0; P[5] = F; P[10] = -1; P[11] = -1; P[14] = -0.2;
  return { projectionMatrix: { elements: P }, matrixWorld: { elements: [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, x, 1.6, z, 1] } };
}
/** Arena point -> stage px through that camera (what Engine.toScreen does). */
function project(cam, x, y, z) {
  const M = cam.matrixWorld.elements, dx = x - M[12], dy = y - M[13], dz = z - M[14];
  const cx = M[0] * dx + M[1] * dy + M[2] * dz, cy = M[4] * dx + M[5] * dy + M[6] * dz, cz = M[8] * dx + M[9] * dy + M[10] * dz;
  return { x: (cx * P0 / -cz * 0.5 + 0.5) * W, y: (0.5 - cy * F / -cz * 0.5) * H, behind: cz > 0 };
}
function world({ acc = 5, fix = { acc: 5 }, at = [0, -6] } = {}) {
  View.w = W; View.h = H;
  const R = { isAR: true, camera: camera() };
  G.phase = 'play'; G.world = 'ar';
  G.self = { alive: true, x: 0, z: 0, target: { id: 'b', dist: 6, zone: 'body' } };
  G.players = new Map([['b', { id: 'b', bot: 0, alive: true, x: at[0], z: at[1], rx: at[0], rz: at[1], acc }], ['d', { id: 'd', bot: 2, alive: true, x: 2, z: -4, rx: 2, rz: -4, acc: 0 }]]);
  G.pose = { seen: true, box: { x: 380, y: 120, w: 84, h: 200, score: 0.8 }, fix, anchor: !fix };
  Lock.init({ R });
  Lock.id = null; Lock.k = 0; Object.assign(Lock.state(), { box: null, has: false, rough: false, wholeAt: -9, liveAt: -9 });
  return R;
}
const run = (secs, from = 0) => { let t = from; for (let i = 0; i < Math.round(secs * 60); i++) { t += 1 / 60; Lock.update(1 / 60, t); } return t; };

test('the anchor sits just over the head, and stays on the stage', () => {
  const o = [0, 0];
  headPoint({ x: 380, y: 120, w: 84, h: 200 }, W, H, o);
  assert.deepEqual([o[0], o[1]], [422, 110], 'the top middle of the box, 5 % of its height up');
  headPoint({ x: 300, y: 4, w: 240, h: 386 }, W, H, o);
  near(o[1], H * 0.27, 1e-9, 'a person who fills the picture: the plate keeps its room under the top bar');
  headPoint({ x: 800, y: 150, w: 40, h: 100 }, W, H, o);
  near(o[0], W * 0.9, 1e-9, 'a box at the right edge');
  headPoint({ x: 400, y: 380, w: 40, h: 10 }, W, H, o);
  near(o[1], H * 0.8, 1e-9, 'never down among the buttons');
});

test('a stage point becomes the direction that projects back onto it', () => {
  const r = [0, 0, 0];
  rayOf(W / 2, H / 2, W, H, P0, F, r);
  assert.deepEqual([r[0], r[1], r[2]], [0, 0, -1], 'the middle of the stage is straight ahead');
  for (const [x, y] of [[100, 50], [700, 300], [422, 110]]) {
    rayOf(x, y, W, H, P0, F, r);
    near((r[0] * P0 / -r[2] * 0.5 + 0.5) * W, x, 1e-9); near((0.5 - r[1] * F / -r[2] * 0.5) * H, y, 1e-9);
  }
});

test('distance: from the height of the box, kept within what GPS cannot tell', () => {
  near(distOf(200, PX_TAN), 1.7 * PX_TAN / 200, 1e-9, 'no GPS: a standing person 200 px tall');
  assert.equal(distOf(2000, PX_TAN), 1.5, 'never nearer than 1.5 m');
  assert.equal(REACH, Math.max(...Object.values(WEAPONS).map((w) => w.range)), 'the longest range a weapon has');
  assert.equal(distOf(0.5, PX_TAN), REACH, 'never further than a weapon reaches');
  for (const d of [1.5, 3, 10, 30, 60, 100, 150]) near(distOf(1.7 * PX_TAN / d, PX_TAN), d, 1e-9, 'a standing person ' + d + ' m away is placed at ' + d + ' m');
  assert.equal(distOf(200, PX_TAN, 30, 8), 22, 'GPS says 30 m ± 8: the camera may pull it in to 22 m, no further');
  assert.equal(distOf(60, PX_TAN, 3, 2), 5, 'GPS says 3 m ± 2: a small box (someone crouching) may push it out to 5 m');
  near(distOf(200, PX_TAN, 4, 10), 1.7 * PX_TAN / 200, 1e-9, 'inside the slack the camera decides');
});

test('the lock takes hold of the person in my sights and its anchor is over their head in the picture', () => {
  const R = world();
  run(0.5);
  assert.equal(Lock.id, 'b'); assert.ok(Lock.k > 0.99, 'held: ' + Lock.k); assert.equal(Lock.on('b'), true); assert.equal(Lock.on('d'), false);
  const s = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(s.x, 422, 0.01, 'x on the stage'); near(s.y, 110, 0.01, 'y on the stage'); assert.equal(s.behind, false);
  near(Lock.dist, 1.7 * PX_TAN / 200, 1e-6, 'GPS says 6 m ± 10: the box decides (2.9 m)');
  near(Math.hypot(Lock.x, Lock.y - 1.6, Lock.z), Lock.dist, 1e-6, 'that far from the camera');
  // the plate, as Actors and Fx place it: all the way on the person; a drone or a stranger keeps its own place
  const o = [0, 0, 0];
  assert.equal(Lock.anchor('b', 0, 2.15, -6, true, o) > 0.99, true); near(o[0], Lock.x, 0.05); near(o[1], Lock.y, 0.05); near(o[2], Lock.z, 0.05);
  assert.equal(Lock.anchor('d', 2, 2.15, -4, true, o), 0); assert.deepEqual(o, [2, 2.15, -4]);
});

test('between detector passes the anchor stays put in the world; a new pass moves it', () => {
  const R = world();
  let t = run(0.5);
  const was = [Lock.x, Lock.y, Lock.z];
  R.camera = camera(12);                                  // I turn the phone; the detector has not looked again
  t = run(0.2, t);
  near(Lock.x, was[0], 1e-9); near(Lock.y, was[1], 1e-9); near(Lock.z, was[2], 1e-9);
  const moved = project(R.camera, Lock.x, Lock.y, Lock.z);
  assert.ok(moved.x < 422 - 60, 'so on the stage it slid left with the person: ' + moved.x);
  G.pose.box = { x: 500, y: 130, w: 90, h: 210, score: 0.8 };      // the next pass finds them here
  t = run(0.02, t);
  const mid = project(R.camera, Lock.x, Lock.y, Lock.z);
  assert.ok(mid.x > moved.x + 5 && mid.x < 545 - 5, 'it glides, it does not jump: ' + mid.x);
  run(0.5, t);
  const now = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(now.x, 545, 0.5); near(now.y, 130 - 210 * 0.05, 0.5);
});

test('GPS decides the distance when it is good enough; no GPS at all still works', () => {
  world({ acc: 3, fix: { acc: 3 }, at: [0, -30] });
  run(0.5);
  near(Lock.dist, 24, 1e-6, '30 m ± 6 by GPS: the box (2.9 m) cannot pull it nearer than 24 m');
  world({ acc: null, fix: null, at: [0, 0] });            // indoors: nobody has a fix
  run(0.5);
  near(Lock.dist, 1.7 * PX_TAN / 200, 1e-6);
  const o = [0, 0, 0];
  assert.ok(Lock.anchor('b', 0, 2.15, 0, false, o) > 0.99); assert.deepEqual(o, [Lock.x, Lock.y, Lock.z], 'someone without a position is placed by the lock alone');
});

test('a friend 60 or 100 m away is locked where they are, with their true distance on the plate', () => {
  for (const d of [60, 100]) {
    const R = world({ acc: 8, fix: { acc: 6 }, at: [0, -d] }), h = 1.7 * PX_TAN / d;
    G.pose.box = { x: W / 2 - h * 0.15, y: H / 2 - h / 2, w: h * 0.3, h, score: 0.6 };
    run(0.5);
    near(Lock.dist, d, 0.1, d + ' m'); assert.ok(Lock.k > 0.99);
    const s = project(R.camera, Lock.x, Lock.y, Lock.z); near(s.x, W / 2, 0.01); near(s.y, H / 2 - h * 0.55, 0.01, 'just over their head');
  }
});

test('the lock lets go: nobody in the sights, another target, a drone, out of play', () => {
  world();
  let t = run(0.5);
  G.pose.seen = false; G.pose.box = null;
  t = run(0.2, t);
  assert.equal(Lock.id, 'b', 'a short blink does not drop it'); assert.ok(Lock.k > 0.9);
  t = run(1.0, t);
  assert.equal(Lock.id, null); assert.equal(Lock.k, 0); assert.equal(Lock.on('b'), false);
  const o = [0, 0, 0];
  assert.equal(Lock.anchor('b', 0, 2.15, -6, true, o), 0); assert.deepEqual(o, [0, 2.15, -6], 'back over the GPS position');
  // a drone in the sights is never locked, whatever the camera sees
  world(); G.self.target.id = 'd';
  run(0.5);
  assert.equal(Lock.id, null);
  // tagged out, or the round is over
  world(); t = run(0.5); G.self.alive = false; run(1.2, t);
  assert.equal(Lock.id, null);
  world(); t = run(0.5); G.phase = 'end'; run(1.2, t);
  assert.equal(Lock.id, null);
  // the person is tagged out
  world(); t = run(0.5); G.players.get('b').alive = false; run(1.2, t);
  assert.equal(Lock.id, null);
  // not the real world, or no camera yet: nothing happens and nothing throws
  world(); Lock.init({ R: { isAR: false, camera: camera() } }); run(0.3);
  assert.equal(Lock.id, null);
  world(); Lock.init({ R: null }); run(0.3);
  assert.equal(Lock.id, null);
  world(); G.self = null; run(0.3);
  assert.equal(Lock.id, null);
});

test('a second person takes the lock over without a glide from the first', () => {
  const R = world();
  G.players.set('c', { id: 'c', bot: 0, alive: true, x: 5, z: -5, rx: 5, rz: -5, acc: 5 });
  let t = run(0.5);
  G.self.target = { id: 'c', dist: 7, zone: 'body' }; G.pose.box = { x: 600, y: 140, w: 70, h: 160, score: 0.7 };
  t = run(1 / 60, t);
  assert.equal(Lock.id, 'c'); assert.ok(Lock.k < 0.5, 'it starts over: ' + Lock.k);
  const s = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(s.x, 635, 0.01); near(s.y, 132, 0.01);
  assert.equal(Lock.on('b'), false);
});

test('a box that is cut off does not move a lock that has the whole person; with nothing better it is used', () => {
  const R = world();
  let t = run(0.5);
  const whole = project(R.camera, Lock.x, Lock.y, Lock.z);
  G.pose.box = { x: 334, y: 107, w: 176, h: 176, score: 0.6, cut: true };        // a tight look: all it shows is their middle
  t = run(0.5, t);
  const kept = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(kept.x, whole.x, 0.01, 'x kept'); near(kept.y, whole.y, 0.01, 'y kept');
  t = run(1.2, t);                                                              // no whole sighting for 1.5 s: better than nothing
  G.pose.box = { x: 500, y: 150, w: 176, h: 176, score: 0.6, cut: true };
  t = run(0.5, t);
  const rough = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(rough.x, 588, 0.5, 'the cut-off box is used'); near(rough.y, 150 - 176 * 0.05, 0.5);
  G.pose.box = { x: 380, y: 120, w: 84, h: 200, score: 0.8 };                    // the whole person again: it wins at once
  run(0.5, t);
  const back = project(R.camera, Lock.x, Lock.y, Lock.z);
  near(back.x, 422, 0.5); near(back.y, 110, 0.5);
  // a first sighting that is cut off still starts the lock
  world(); G.pose.box = { x: 334, y: 107, w: 176, h: 176, score: 0.6, cut: true };
  run(0.5);
  assert.equal(Lock.id, 'b'); assert.ok(Lock.k > 0.99);
});
