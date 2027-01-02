// Lock-on (SPEC 13.10): the plate of the person in my sights hangs over them in the camera picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Lock, headPoint, rayOf, distOf } from '../../src/render/lock.js';
import { Who } from '../../src/client/stands.js';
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
  G.pose = { seen: true, box: { x: 380, y: 120, w: 84, h: 200, score: 0.8 }, found: null, fix, anchor: !fix };
  Lock.init({ R });
  fresh();
  return R;
}
/** The lock as at the start of a match. */
function fresh() {
  Lock.id = null; Lock.k = 0; Lock.out = null; Lock.maybe = null; Who.clear();
  Object.assign(Lock.state(), { seenBox: null, box: null, has: false, rough: false, wholeAt: -9, liveAt: -9 });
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

test('the plate, the numbers and the light follow the chest, where somebody knows it: an arm that reaches out pulls nothing to the side', () => {
  const o = [0, 0], body = { x: 380, y: 120, w: 84, h: 200, cx: 405, cy: 170 }; headPoint(body, W, H, o); assert.deepEqual([o[0], o[1]], [405, 110]);
  const R = world(); G.pose.box = { ...G.pose.box, away: 6, body }; run(1); const at = project(R.camera, Lock.x, Lock.y, Lock.z), mid = project(R.camera, Lock.body.x, Lock.body.y, Lock.body.z); near(at.x, 405, 1); near(mid.x, 405, 1); near(mid.y, 220, 1);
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

test('distance: from the height of the box, which GPS refines as far as a size can be wrong', () => {
  near(distOf(200, PX_TAN), 1.7 * PX_TAN / 200, 1e-9, 'no GPS: a standing person 200 px tall');
  assert.equal(distOf(2000, PX_TAN), 1.5, 'never nearer than 1.5 m');
  assert.equal(REACH, Math.max(...Object.values(WEAPONS).map((w) => w.range)), 'the longest range a weapon has');
  assert.equal(distOf(0.5, PX_TAN), REACH, 'never further than a weapon reaches');
  for (const d of [1.5, 3, 10, 30, 60, 100, 150]) near(distOf(1.7 * PX_TAN / d, PX_TAN), d, 1e-9, 'a standing person ' + d + ' m away is placed at ' + d + ' m');
  const cam = (px) => 1.7 * PX_TAN / px;
  near(distOf(200, PX_TAN, 30, 8), cam(200) * 1.3, 1e-9, 'GPS says 30 m ± 8 of somebody who stands right there, whole: many a phone is further off than it says');
  near(distOf(60, PX_TAN, 3, 2), cam(60) / 1.3, 1e-9, '... and the other way round'); near(distOf(60, PX_TAN, cam(60) + 3, 2), cam(60) + 1, 1e-9, 'a metre or so it does move them');
  assert.equal(distOf(60, PX_TAN, 3, 2, 1), 5, 'GPS says 3 m ± 2 and only head and shoulders are to be seen: 5 m');
  near(distOf(200, PX_TAN, 4, 10), 1.7 * PX_TAN / 200, 1e-9, 'inside the slack the camera decides');
  // a wide shape: head and shoulders near by, or somebody far away with both arms out. GPS says which of the two, and drags nobody anywhere between them
  const px = (m) => 1.7 * PX_TAN / m;
  near(distOf(px(16.5), PX_TAN, 60, 8, 2.2, 59.6), 59.6, 1e-9, 'arms out, sixty metres away, and GPS says sixty');
  near(distOf(px(3), PX_TAN, 21, 8, 2, 10), 3 * 1.3, 1e-9, 'head and shoulders over a sofa, 3 m away, two phones 18 m wrong: neither reading fits, the near one stays');
  near(distOf(px(3), PX_TAN, 21, 36, 2, 10), 3, 1e-9, '... phones that say how wrong they are decide nothing');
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

test('whoever is seen whole is as far away as they look, whatever GPS says; no GPS at all still works', () => {
  world({ acc: 3, fix: { acc: 3 }, at: [0, -30] });
  run(0.5);
  near(Lock.dist, 1.3 * 1.7 * PX_TAN / 200, 1e-6, '30 m ± 6 by GPS: they look 2.9 m away and stand there');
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
  // the person is tagged out and walks out of my sights
  world(); t = run(0.5); G.players.get('b').alive = false; G.self.target = null; G.pose.seen = false; G.pose.box = null; run(1.2, t);
  assert.equal(Lock.id, null); assert.equal(Lock.out, null);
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

// ---- somebody who is out (SPEC 13.10): no rule makes them a target any more, but they still stand there, and the mark must be on them
const seenAt = (x, w = 84) => { G.pose.box = { x, y: 120, w, h: 200, score: 0.8 }; };
/** ... for `secs`, with a look every 0.12 s, as the detector does. */
const looks = (x, secs, t) => { for (let i = 0; i < Math.round(secs / 0.12); i++) { seenAt(x + (i % 3 - 1)); t = run(0.12, t); } return t; };

test('the person I tagged stays marked for as long as the camera has them', () => {
  const R = world({ acc: null, fix: null });
  let t = run(0.5);
  G.players.get('b').alive = false; G.self.target = null;            // the host says: out
  t = run(1 / 60, t);
  assert.equal(Lock.id, 'b'); assert.equal(Lock.out, 'b'); assert.ok(Lock.k > 0.99, 'no gap: ' + Lock.k);
  seenAt(396); t = run(1.5, t); seenAt(410); t = run(1.5, t);          // they walk off, a step every look
  assert.equal(Lock.out, 'b'); near(project(R.camera, Lock.x, Lock.y, Lock.z).x, 452, 0.5, 'the mark goes with them');
  G.players.get('b').alive = true; t = run(1 / 60, t);
  assert.equal(Lock.out, null, 'back in: not out any more'); assert.equal(Lock.id, 'b', 'and the "back in" sign still has its place');
});

test('nobody else in the match is taken for the one who is out', () => {
  // three friends indoors, no GPS: with b out the rules offer the only one left, c, for whoever stands there
  world({ acc: null, fix: null });
  G.players.set('c', { id: 'c', bot: 0, alive: true, x: 5, z: -5, rx: 5, rz: -5, acc: null });
  let t = run(0.5);
  G.players.get('b').alive = false; G.self.target = { id: 'c', dist: 7, zone: 'body' };
  t = looks(380, 1, t);
  assert.equal(Lock.id, 'b', 'the same person in the same place'); assert.equal(Lock.out, 'b');
  seenAt(690); t = run(0.4, t);                                        // the next look finds somebody at the other end of the picture
  assert.equal(Lock.id, 'c'); assert.equal(Lock.out, null);
});

test('my shot hit somebody else: that takes no mark off the one who is out', () => {
  // the host only repeats whom my own phone named: a shot on its way when they went out, or a wrong name, says nothing about who stands there
  world({ acc: 4, fix: { acc: 4 }, at: [0, -4] }); G.pose.heading = 0; G.pose.yaw = 0;
  G.players.set('c', { id: 'c', bot: 0, alive: true, x: 21.6, z: 12.5, rx: 21.6, rz: 12.5, acc: 4 });      // c: 25 m away, 120 degrees to the side
  let t = run(0.5);
  G.players.get('b').alive = false; G.players.get('b').diedAt = t; G.self.target = { id: 'c', dist: 25, zone: 'body' }; t = run(0.3, t);
  assert.equal(Lock.out, 'b');
  Lock.landed('c', t); t = looks(384, 3, t);
  assert.equal(Lock.out, 'b'); assert.equal(Lock.id, 'b');
});

test('coming back to somebody who is out: known by GPS, or because there is nobody else', () => {
  world({ acc: null, fix: null });                                     // a duel: whoever I see is b
  G.players.get('b').alive = false; G.self.target = null;
  run(0.3);
  assert.equal(Lock.out, 'b');
  const R = world({ acc: 4, fix: { acc: 4 }, at: [0, -20] }); G.pose.heading = 0; G.pose.yaw = 0;      // out in the field, b straight ahead, c to the right
  G.players.set('c', { id: 'c', bot: 0, alive: true, x: 20, z: 0, rx: 20, rz: 0, acc: 4 });
  G.players.get('b').alive = false; G.self.target = null;
  const far = (x) => { const h = 1.7 * PX_TAN / 20; G.pose.box = { x, y: H / 2 - h * 0.1, w: h * 0.34, h, score: 0.8 }; };      // as large as somebody is 20 m away
  far(418); run(0.3);
  assert.equal(Lock.out, 'b');
  G.pose.yaw = 90; R.camera = camera(90); far(419); run(1, 5);                             // now I look at c, a team-mate who is in
  assert.equal(Lock.out, null);
});

/** I stand in the middle, b is `d` metres north of me and out, c stands `gap` metres beside b and is in. at(who): the phone points at them and the camera shows them. */
function pair(d, gap, { acc = 4, fix = { acc: 4 }, target = 'c', space } = {}) {
  const R = world({ acc, fix, at: [0, -d] }), h = 1.7 * PX_TAN / d, side = Math.atan(gap / d) * 180 / Math.PI;
  G.set = { space }; G.pose.heading = fix ? 0 : null;
  G.players.set('c', { id: 'c', bot: 0, alive: true, x: gap, z: -d, rx: gap, rz: -d, acc });
  const at = (who, more = 0) => { const yaw = (who === 'c' ? side : 0) + more; R.camera = camera(yaw); G.pose.yaw = yaw; G.pose.seen = true; G.pose.box = { x: W / 2 - h * 0.17, y: H / 2 - h * 0.1, w: h * 0.34, h, m: d, score: 0.8 }; };
  const away = () => { G.pose.seen = false; G.pose.box = null; };
  const out = (t) => { const b = G.players.get('b'); b.alive = false; b.diedAt = t; G.self.target = target ? { id: target, dist: d, zone: 'body' } : null; };
  /** looks at them for `secs`, a look every 0.12 s, the hand trembling a little */
  const look = (who, secs, t) => { for (let i = 0; i < Math.round(secs / 0.12); i++) { at(who, (i % 3 - 1) * 0.15); t = run(0.12, t); } return t; };
  return { R, at, away, out, look };
}

test('two friends side by side: the one who is out keeps the mark, the one who is in never gets it', () => {
  for (const d of [3, 5, 7, 12, 20]) for (const target of ['c', null]) {              // null: c is my team-mate, no rule offers them
    const P = pair(d, 1, { target }); let t = P.look('b', 0.5, 0);
    P.out(t); t = P.look('b', 0.4, t);
    assert.equal(Lock.out, 'b', d + ' m: on the one who is out');
    P.at('c'); t = run(0.05, t);
    assert.equal(Lock.out, null, d + ' m: the first look at the one who is in takes the mark off them');
    for (let i = 0; i < 25; i++) { t = P.look('c', 0.12, t); assert.equal(Lock.out, null, d + ' m, ' + i); }
    if (target) { assert.equal(Lock.id, 'c'); assert.ok(Lock.k > 0.99, d + ' m: their own plate stands over them'); }
    t = P.look('b', 0.4, t);
    assert.equal(Lock.out, 'b', d + ' m: back on the one who is out');
  }
});

test('the detector says itself that it is another person, or the same one (box.id)', () => {
  const P = pair(5, 0.5, { acc: null, fix: null }); let t = 0;                 // shoulder to shoulder: the place alone does not tell
  const at = (who, id) => { P.at(who); G.pose.box.id = id; };
  for (let i = 0; i < 4; i++) { at('b', 7); t = run(0.12, t); } P.out(t); at('b', 7); t = run(0.12, t); assert.equal(Lock.out, 'b');
  at('c', 8); t = run(0.12, t); assert.equal(Lock.out, null, 'another number, another person');
  fresh();
  G.players.get('b').alive = true; G.self.target = { id: 'b' }; for (let i = 0; i < 4; i++) { at('b', 7); t = run(0.12, t); } P.out(t); at('b', 7); t = run(0.12, t);
  P.R.camera = camera(25); G.pose.box = { ...G.pose.box }; t = run(0.12, t);       // they ran: two metres from one look to the next, never lost
  assert.equal(Lock.out, 'b', 'the same number, the same person');
});

// ---- whoever is out walks away from the dot (SPEC 13.20): the camera still has them, beside it
/** No one is under the dot; the finder has somebody `deg` beside it, as number `id`: G.pose.found. The body on the glass is one object that moves every frame. */
function besides(P, d = 5) {
  const body = { x: 0, y: 0, w: 0, h: 0 }, h = 1.7 * PX_TAN / d;
  return (deg, id, t, miss = 0) => {
    G.pose.seen = false; G.pose.box = null; Object.assign(body, { x: W / 2 + Math.tan(deg * Math.PI / 180) * PX_TAN - h * 0.17, y: H / 2 - h * 0.1, w: h * 0.34, h });
    G.pose.found = { yaw: deg, pitch: 0, hw: 2, hh: 9, at: t - 0.05, m: d, part: 0, away: d, id, miss, body };
  };
}
test('whoever is out and walks away from the dot keeps the mark for as long as the camera has them', () => {
  const P = pair(5, 4, { acc: null, fix: null }), beside = besides(P); let t = 0;
  for (let i = 0; i < 5; i++) { P.at('b'); G.pose.box.id = 7; t = run(0.12, t); } P.out(t); P.at('b'); G.pose.box.id = 7; t = run(0.12, t); assert.equal(Lock.out, 'b');
  for (let i = 1; i <= 14; i++) {
    const deg = 8 + i * 1.5; beside(deg, 7, t); t = run(0.12, t); assert.equal(Lock.out, 'b', deg + ' degrees beside the dot'); assert.ok(Lock.k > 0.98 && Lock.body.k > 0.98, 'the mark and the cover: ' + [Lock.k, Lock.body.k]);
    near(project(P.R.camera, Lock.body.x, Lock.body.y, Lock.body.z).x, W / 2 + Math.tan(deg * Math.PI / 180) * PX_TAN, 6, 'on them');
  }
  t = run(0.3, t); assert.equal(Lock.out, 'b'); beside(29, 7, t, 2); G.pose.found.at = t - 0.4; t = run(1 / 60, t); assert.equal(Lock.out, null, 'two looks had their place in the picture, and nobody there');
  t = run(0.6, t); assert.equal(Lock.id, null);
  P.at('b', 25); G.pose.box.id = 9; G.pose.box.yaw = 27; t = run(0.4, t); assert.equal(Lock.out, 'b', 'I come back to them where the camera last had them');
});

test('whoever is out does not lend the mark to somebody, or something, five times as far away beside the dot', () => {
  for (const [d, stays] of [[5, true], [6.5, true], [3.8, true], [25, false], [1.4, false]]) {
    const P = pair(5, 4, { acc: null, fix: null }); let t = d * 10; G.players.delete('c');        // only the two of us: nobody else it could be
    for (let i = 0; i < 5; i++) { P.at('b'); G.pose.box.id = 7; t = run(0.12, t); } P.out(t); P.at('b'); G.pose.box.id = 7; t = run(0.4, t); assert.equal(Lock.out, 'b');
    besides(P, d)(11, 8, t); t = run(0.12, t); assert.equal(Lock.out, stays ? 'b' : null, d + ' m');
  }
});

test('nobody under the dot any more: the cover goes at once, and nothing is left of it where nobody stands', () => {
  for (const other of [false, true]) {                                       // other: beside the dot stands somebody who is in
    const P = pair(5, 4, { acc: null, fix: null }), beside = besides(P); let t = 0;
    for (let i = 0; i < 5; i++) { P.at('c'); G.pose.box.id = 5; G.self.target = { id: 'c' }; t = run(0.12, t); } P.away(); t = run(1, t);
    for (let i = 0; i < 5; i++) { P.at('b'); G.pose.box.id = 7; G.self.target = { id: 'b' }; t = run(0.12, t); } P.out(t); P.at('b'); G.pose.box.id = 7; t = run(0.12, t); assert.equal(Lock.out, 'b'); assert.equal(Lock.going, false);
    if (other) beside(38, 8, t); else { P.away(); G.pose.found = null; }
    t = run(1 / 60, t); assert.equal(Lock.out, null); assert.equal(Lock.going, true, 'the sign goes where it stands (hud.js)'); t = run(0.14, t); assert.ok(Lock.body.k < 0.05, 'the cover: ' + Lock.body.k); t = run(0.6, t); assert.equal(Lock.id, null);
  }
  // the finder says nothing for a moment (nothing is known): that is a flicker, as ever
  const P = pair(5, 4, { acc: null, fix: null }); let t = P.look('b', 0.5, 0); P.out(t); t = P.look('b', 0.3, t); G.pose.seen = null; G.pose.box = null; t = run(0.2, t); assert.equal(Lock.out, 'b'); assert.ok(Lock.body.k > 0.98);
});

test('compass and GPS clearly say that it is somebody who is in: then it is them', () => {
  const P = pair(25, 60); let t = P.look('b', 0.5, 0);                         // c is 60 m to the side of b by GPS
  P.out(t); t = P.look('b', 0.3, t); assert.equal(Lock.out, 'b');
  const c = G.players.get('c'), b = G.players.get('b'); c.x = c.rx = 0; c.z = c.rz = -25; b.x = b.rx = 60; b.z = b.rz = -25;      // the phones report: they have changed places
  t = P.look('b', 0.4, t);
  assert.equal(Lock.out, null); assert.equal(Lock.id, 'c');
});

test('I look away and back: whoever is out still has the mark, in a room without GPS too', () => {
  for (const fix of [null, { acc: 15 }]) for (const secs of [0.6, 1.3, 2.5]) {
    const P = pair(4, 4, { acc: fix ? 15 : null, fix, space: 'room' }); let t = P.look('b', 0.5, 0);
    P.out(t); t = P.look('b', 0.4, t);
    P.away(); t = run(secs, t); assert.equal(Lock.out, null);
    P.at('b', 1.5); t = run(0.3, t);
    assert.equal(Lock.out, 'b', secs + ' s, ' + JSON.stringify(fix)); assert.equal(Lock.maybe, null);
  }
});

test('nobody knows who it is: no name on the person and no OUT, only that it may be them', () => {
  const P = pair(5, 4, { acc: null, fix: null }); P.out(0);                    // tagged by somebody else, and I have seen neither of them
  let t = P.look('b', 0.5, 0);
  assert.equal(Lock.out, null); assert.equal(Lock.maybe, 'b'); assert.equal(Lock.id, null, 'the only one left is not written over whoever stands there');
  Lock.landed('c', t); t = P.look('b', 0.3, t); assert.equal(Lock.id, null, 'my shot counts for the one who is left; that does not say who stands there');
  t = P.look('b', 9, t); Lock.landed('c', t); t = P.look('b', 0.4, t);            // one life, long after: the game goes on with them
  assert.equal(Lock.id, 'c'); assert.equal(Lock.maybe, null);
  G.players.get('b').alive = true; t = P.look('b', 0.3, t); assert.equal(Lock.maybe, null);
  // the camera had c the whole time: they are c, whoever goes out elsewhere
  const Q = pair(5, 4, { acc: null, fix: null }); G.self.target = { id: 'c' }; t = Q.look('c', 0.5, 0); Q.out(t); t = Q.look('c', 1, t);
  assert.equal(Lock.id, 'c'); assert.equal(Lock.maybe, null);
});

test('nothing but the camera says that it is the one who is out: whoever shoots at them a while after the tag means somebody who is in', () => {
  const P = pair(4, 4, { acc: null, fix: null }); let t = P.look('b', 0.5, 0); P.out(t); t = P.look('b', 0.4, t);
  const shoot = (secs) => { for (let i = 0; i < secs * 8; i++) { if (Lock.out !== null) Lock.refused(t); t = P.look('b', 0.12, t); } };
  shoot(1.2); assert.equal(Lock.out, 'b', 'the trigger still down after the tag changes nothing');
  t = P.look('b', 1, t); assert.equal(Lock.out, 'b', 'nobody shoots at them: the sign stays'); shoot(0.12); assert.equal(Lock.out, null); assert.equal(Lock.maybe, 'b', 'from here on the rules decide again');
  // nobody shoots, and nobody comes back (one life): after four seconds it is not said any more
  const Q = pair(4, 4, { acc: null, fix: null }); t = Q.look('b', 0.5, 0); Q.out(t); t = Q.look('b', 3.8, t); assert.equal(Lock.out, 'b'); t = Q.look('b', 0.6, t); assert.equal(Lock.out, null);
  // a match of two: it can be nobody else
  const D = pair(4, 4, { acc: null, fix: null, target: null }); G.players.delete('c'); t = D.look('b', 0.5, 0); D.out(t); t = D.look('b', 9, t); assert.equal(Lock.out, 'b');
});

test('while I am out myself I still see who else is out', () => {
  world({ acc: null, fix: null });
  G.players.get('b').alive = false; G.self.target = null; G.self.alive = false;
  run(0.3);
  assert.equal(Lock.out, 'b');
});

test('where the person themself is in the picture: their whole height, the body in the middle of it, held in the world', () => {
  const R = world();
  let t = run(0.5);
  const b = Lock.body, at = () => project(R.camera, b.x, b.y, b.z);
  near(at().x, 422, 0.1); near(at().y, 220, 0.1); near(b.h, 200, 0.1); assert.ok(b.w > 60 && b.w < 100, 'as wide as a person: ' + b.w);
  // arms spread: the box is as wide as the arms reach, the body is not; and the detector may say where the body is
  G.pose.box = { x: 280, y: 120, w: 220, h: 200, score: 0.8, body: { x: 300, y: 150, w: 60, h: 150 } }; t = run(1, t);
  near(at().x, 330, 0.5, 'the middle of the body, not of the arms'); assert.ok(b.w < 105, 'no wider than a person: ' + b.w);
  // head and shoulders over a hedge: they are taller than what is seen
  G.pose.box = { x: 380, y: 200, w: 75, h: 100, score: 0.8, part: 1 }; t = run(1, t);
  assert.ok(b.h > 180, 'the rest of them is behind the hedge: ' + b.h); near(at().y - b.h / 2, 200, 1, 'the top is the top of the head');
  // through a scope that magnifies twice they are twice as large
  G.pose.box = { x: 380, y: 120, w: 84, h: 200, score: 0.8 }; t = run(1, t);
  R.camera.projectionMatrix.elements[0] *= 2; R.camera.projectionMatrix.elements[5] *= 2; run(1 / 60, t);
  near(b.h, 400, 0.5);
});

test('between two looks the light and the sign go with the body the finder moves (box.body), also where the picture cuts it off, by day and in the dark', () => {
  const R = world({ acc: null, fix: null }), body = { x: 380, y: 120, w: 70, h: 200 }, at = () => project(R.camera, Lock.body.x, Lock.body.y, Lock.body.z), sign = () => project(R.camera, Lock.x, Lock.y, Lock.z);
  G.pose.box = { x: 380, y: 120, w: 70, h: 200, m: 3, away: 3, part: 0, id: 1, yaw: 0, score: 0.8, body };
  let t = run(0.5), last = at().x;
  for (let i = 0; i < 60; i++) {                                        // they walk for a second; the finder looks twice a second, as an old phone in the dark does
    body.x += 2; if (i % 30 === 29) G.pose.box = { ...G.pose.box, x: body.x - 6 };
    t += 1 / 60; Lock.update(1 / 60, t); const x = at().x;
    if (i > 5) { near(x - last, 2, 0.6, 'frame ' + i + ': as smooth as they walk'); near(sign().x, x, 1, 'the sign over them goes with them'); }
    last = x;
  }
  near(at().x, body.x + 35, 6, 'and hardly behind'); near(at().y, 220, 0.5); near(Lock.body.h, 200, 0.5);
  // so near that only their middle is in the picture: the finder's box is what it sees, the body is the whole of them
  Object.assign(body, { x: 330, y: -60, w: 180, h: 620 }); G.pose.box = { x: 330, y: 20, w: 180, h: 350, m: 0, away: 1.2, part: 0, cut: true, id: 1, yaw: 0, score: 0.8, body }; run(0.6, t);
  near(Lock.body.h, 620, 3); near(at().y, 250, 2, 'the middle of all of them'); near(sign().y, H * 0.27, 1, 'the sign stays on the stage');
});

// ---- everybody who is out is marked, not only the one I aim at (SPEC 13.20): G.pose.others, whom the looks follow beside the dot (crowd.js)
/** A track of crowd.js: somebody `deg` beside the dot, `d` metres away, as number `id`. */
const other = (id, deg, d, at = 0) => { const h = 1.7 * PX_TAN / d, x = W / 2 + Math.tan(deg * Math.PI / 180) * PX_TAN; return { on: true, id, yaw: deg, pitch: -4, hw: 0.2 / d, hh: 0.85 / d, m: d, away: d, part: 0, at, miss: 0, keep: -9, who: null, asked: -9, body: { x: x - h * 0.17, y: H / 2 - h * 0.4, w: h * 0.34, h } }; };
/** I aim at the first of them, the others stand beside; each look shows all of them. list: [[id, number, degrees, metres, alive]]. `space`, `acc`: what the phones know. */
function group(list, { acc = null, at = 0 } = {}) {
  const R = world({ acc: acc || 5, fix: acc ? { acc } : null, at: [0, -5] }); G.set = { mode: 'ffa', space: acc ? 'field' : 'room' }; G.now = 0; G.self.target = null; G.pose.heading = acc ? 0 : null; G.pose.yaw = 0; G.pose.seen = false; G.pose.box = null;
  G.players = new Map(list.map(([id, , deg, d, alive = true]) => { const x = d * Math.sin(deg * Math.PI / 180), z = -d * Math.cos(deg * Math.PI / 180); return [id, { id, name: id, bot: 0, alive, diedAt: alive ? undefined : at - 1, x: acc ? x : null, z: acc ? z : null, rx: acc ? x : null, rz: acc ? z : null, acc: acc || null }]; }));
  G.pose.others = list.map(([, no, deg, d]) => other(no, deg, d));
  return R;
}
const tick = (secs, t, each) => { for (let i = 0; i < Math.round(secs * 60); i++) { t += 1 / 60; if (i % 12 === 0) { for (const o of G.pose.others) if (!o.gone) o.at = t; if (G.pose.box) G.pose.box = { ...G.pose.box }; } if (each) each(t); Lock.update(1 / 60, t); } return t; };
/** The dot is on the i-th of them (or, i < 0, on nobody). */
const dot = (i, t) => { const o = G.pose.others[i]; G.pose.seen = !!o; G.pose.box = o ? { ...o, x: o.body.x, y: o.body.y, w: o.body.w, h: o.body.h, score: 0.8, cut: false, body: o.body } : null; if (o) G.pose.box.yaw = o.yaw; };
const markOf = (id) => { const m = Lock.of(id); return m && !m.going && m.k > 0.5 ? m : null; };

test('two friends are out at once: both are marked, each where they stand, whoever I aim at', () => {
  const R = group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; const [b, c] = ['b', 'c'].map((id) => G.players.get(id)), go = (p) => { p.alive = false; p.diedAt = t; };
  G.self.target = { id: 'b', dist: 5, zone: 'body' }; dot(0); t = tick(0.5, t); assert.equal(Lock.id, 'b'); go(b); G.self.target = null; t = tick(0.3, t); assert.equal(Lock.out, 'b');      // b is tagged
  G.self.target = { id: 'c', dist: 4, zone: 'body' }; dot(1); t = tick(0.4, t); go(c); G.self.target = null; t = tick(0.4, t); assert.equal(Lock.out, 'c');                              // then c: nobody else is in, so both names are sure
  const m = markOf('b'); assert.ok(m && m !== Lock, 'b keeps the mark'); assert.ok(Lock.on('b') && Lock.on('c')); assert.ok(m.k > 0.95 && m.body.k > 0.95);
  let q = project(R.camera, m.body.x, m.body.y, m.body.z); near(q.x, W / 2, 3, 'the cover stands on b'); near(m.dist, 5, 0.3); near(m.body.h, 1.7 * PX_TAN / 5, 6); const at = [0, 0, 0]; assert.ok(Lock.anchor('b', 9, 2, 9, false, at) > 0.9); q = project(R.camera, ...at); near(q.x, W / 2, 3, 'and the sign over their head');
  // they walk, each look and each frame: the mark goes with them, and somebody nearer to the dot takes nothing from it
  const o = G.pose.others[0], x0 = o.body.x; t = tick(1, t, () => { o.body.x -= 1; o.yaw = Math.atan((o.body.x + o.body.w / 2 - W / 2) / PX_TAN) * 180 / Math.PI; }); q = project(R.camera, m.body.x, m.body.y, m.body.z); near(q.x, W / 2 + (o.body.x - x0), 5, 'it goes with them');
  assert.equal(markOf('b'), m); assert.ok(o.keep > t - 0.05 && G.pose.others[1].keep > t - 0.05, 'the finder is told whom to follow');
});

test('one is out beside one who plays: marked where the phones tell who is who; a name that was a guess carries no mark once I aim past them', () => {
  for (const [acc, far, sure] of [[3, 60, true], [3, 26, false], [null, 26, false]]) {                  // 7 m and 26 m: many a phone says 3 m and is 20 m wrong, so that tells nothing
    group([['b', 1, 0, 7], ['c', 2, 14, far]], { acc }); let t = 0; const b = G.players.get('b'); G.self.target = { id: 'b', dist: 7, zone: 'body' }; dot(0); t = tick(0.5, t); b.alive = false; b.diedAt = t; G.self.target = null; t = tick(0.4, t); assert.equal(Lock.out, 'b');
    G.self.target = { id: 'c', dist: far, zone: 'body' }; dot(1); t = tick(0.6, t); assert.equal(Lock.out, null); assert.equal(!!markOf('b'), sure, sure ? 'GPS tells them apart' : 'nobody knows who of the two it was'); assert.ok(!markOf('c') || Lock.id === 'c');
    for (const m of Lock.marks) assert.ok(m.id === null || m.going || m.id === 'b' && sure);
  }
});

test('somebody else has tagged them: marked beside the dot only where the phones say that they stand there', () => {
  for (const [acc, far, want] of [[3, 60, true], [3, 26, false], [null, 26, false]]) { group([['b', 1, 0, 7], ['c', 2, 14, far]], { acc }); let t = 0; const c = G.players.get('c'); c.alive = false; c.diedAt = 0; G.self.target = { id: 'b', dist: 7, zone: 'body' }; dot(0); t = tick(0.8, t); assert.equal(Lock.id, acc ? 'b' : null); assert.equal(!!markOf('c'), want); }
});

test('everybody I play with is out: somebody else in the picture is a passer-by and gets no mark, also with GPS that is wrong by more than half of the distance', () => {
  for (const acc of [null, 5, 15]) {
    const R = group([['b', 1, 0, 5]], { acc }); let t = 0; const b = G.players.get('b'); G.self.target = { id: 'b', dist: 5, zone: 'body' }; dot(0); t = tick(0.5, t); b.alive = false; b.diedAt = t; G.self.target = null; t = tick(0.3, t); assert.equal(Lock.out, 'b');
    G.pose.others.push(other(9, 16, 4, t), other(10, -13, 6, t)); dot(-1); t = tick(1, t); const m = markOf('b'); assert.ok(m, 'GPS ' + acc); near(project(R.camera, m.body.x, m.body.y, m.body.z).x, W / 2, 4, 'on them');
    for (const o of G.pose.others) assert.equal(o.who, o.id === 1 ? 'b' : null, `GPS ${acc}, number ${o.id}`);
    // the looks have lost them: a passer-by is not them after all
    G.pose.others.shift(); t = tick(1.5, t); for (const o of G.pose.others) assert.equal(o.who, null, `GPS ${acc}: they are out of the picture, and number ${o.id} is not them`); assert.equal(markOf('b'), null);
  }
});
test('two people stand where the one who is out stood, and the looks have lost who is who: neither carries the mark', () => {
  for (const [gap, want] of [[4, false], [25, true]]) {
    group([['b', 1, 0, 5]]); let t = 0; const b = G.players.get('b'); G.self.target = { id: 'b', dist: 5, zone: 'body' }; dot(0); t = tick(0.5, t); b.alive = false; b.diedAt = t; G.self.target = null; dot(-1); t = tick(0.4, t); assert.ok(markOf('b'));
    G.pose.others = []; t = tick(0.7, t); G.pose.others = [other(8, gap, 5, t), other(7, -1, 5, t)]; t = tick(0.8, t); assert.equal(!!markOf('b'), want, `${gap} degrees apart`);
  }
});
test('I turn away: whoever has left the picture leaves the glass with their mark, on the side they left it on; whoever is still partly in it keeps it', () => {
  for (const lock of [false, true]) for (const [x, there] of [[-30, true], [W - 12, true], [-60, false], [W + 20, false], [-400, false], [1e5 + 90, false]]) {      // 1e5 and more: they are behind me now (vision.js, crowd.js)
    group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [i, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(i); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); }
    const o = G.pose.others[lock ? 1 : 0], id = lock ? 'c' : 'b', say = `${lock ? 'the last one I aimed at' : 'the one beside them'}, at ${x}`; dot(-1); G.pose.found = lock ? { ...o, at: t } : null; t = tick(0.1, t, () => { if (lock) G.pose.found.at = t; }); const m = Lock.of(id); assert.ok(m && !m.going && Lock.on(id), say); assert.equal(m === Lock, lock);
    const was = [m.x, m.y, m.z]; o.body.x = x; t = tick(1 / 60, t); assert.equal(!m.going && Lock.on(id), there, say);
    if (!there) { assert.ok(Math.hypot(m.x - was[0], m.y - was[1], m.z - was[2]) < 0.02, say + ': the mark goes where it stood, it does not run along the edge'); t = tick(0.7, t); assert.equal(Lock.of(id), null, say); }
    if (!there) { o.body.x = W / 2; t = tick(0.2, t); assert.ok(markOf(id), say + ': back in the picture, marked again'); }
  }
});

test('up to three at once', () => {
  group([['b', 1, 0, 5, false], ['c', 2, 20, 5, false], ['d', 3, -20, 5, false], ['e', 4, 40, 5, false]], { acc: 3 }); let t = 0; for (let i = 0; i < 4; i++) { dot(i); t = tick(0.4, t); }
  assert.equal(['b', 'c', 'd', 'e'].filter((id) => markOf(id)).length, 3); assert.ok(markOf('e'), 'whoever is under the dot is one of them');
});

test('the mark goes when nobody is followed there any more, or nobody knows any more who it is', () => {
  for (const how of ['lost', 'renamed']) {
    group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [i, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(i); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); } assert.ok(markOf('b'));
    const m = markOf('b'), o = G.pose.others[0]; if (how === 'lost') { G.pose.others.splice(0, 1); o.on = false; } else { o.id = 9; G.players.set('e', { id: 'e', name: 'e', bot: 0, alive: true, x: null, z: null, rx: null, rz: null, acc: null }); G.players.get('b').alive = false; }
    t = tick(0.25, t); assert.ok(!markOf('b')); assert.ok(m.going || m.id === null); assert.ok(m.body.k < 0.05, 'the cover is gone: ' + m.body.k); t = tick(0.6, t); assert.equal(Lock.of('b'), null);
  }
});

test('from the dot to beside it and back: the mark stays where it is, it does not blink', () => {
  const R = group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [i, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(i); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); }
  for (const [i, id, was] of [[0, 'b', 'c'], [1, 'c', 'b'], [-1, 'b', 'c'], [0, 'b', 'c']]) { dot(i); let low = 1, off = 0; t = tick(0.5, t, () => { for (const [n, deg] of [['b', 0], ['c', 14]]) { const m = Lock.of(n); if (t < 2) continue; low = Math.min(low, m ? m.k : 0, m ? m.body.k : 0); if (m) off = Math.max(off, Math.abs(project(R.camera, m.body.x, m.body.y, m.body.z).x - (W / 2 + Math.tan(deg * Math.PI / 180) * PX_TAN))); } }); assert.ok(low > 0.9 && off < 4, `${was} to ${id}: ${low.toFixed(2)}, ${off.toFixed(1)} px`); }
});

test('back in: the mark beside the dot stays for the moment in which BACK IN is said, then it is gone', () => {
  group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [i, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(i); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); }
  G.players.get('b').alive = true; t = tick(1.1, t); assert.ok(markOf('b') && Lock.on('b')); t = tick(1, t); assert.equal(Lock.of('b'), null); assert.equal(Lock.out, 'c');
});
test('back in and guarded: the mark beside the dot stays as long as nobody can hurt them, and goes when they fire', () => {
  group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [i, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(i); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); }
  const b = G.players.get('b'); b.alive = true; b.guard = true; t = tick(2.4, t); assert.ok(markOf('b') && Lock.on('b')); b.guard = false; t = tick(1, t); assert.equal(Lock.of('b'), null);
});

// ---- no mark on empty air: `late` says that no look has confirmed the place for about half a second (crowd.js)
test('no look has confirmed for a while that whoever is out still stands there: the stripes go first, the sign shortly after; the next look that shows them brings both back', () => {
  for (const i of [0, -1]) {                                                             // under the dot, and beside it
    group([['b', 1, 0, 5], ['c', 2, 14, 4]]); let t = 0; for (const [n, id] of [[0, 'b'], [1, 'c']]) { const p = G.players.get(id); G.self.target = { id, dist: 5, zone: 'body' }; dot(n); t = tick(0.4, t); p.alive = false; p.diedAt = t; G.self.target = null; t = tick(0.3, t); }
    dot(i < 0 ? 1 : 0); t = tick(0.4, t); const o = G.pose.others[0], where = i < 0 ? 'beside the dot' : 'under the dot'; assert.equal(Lock.out, i < 0 ? 'c' : 'b'); let m = markOf('b'); assert.ok(m && m.body.k > 0.95, where); assert.equal(m === Lock, i === 0);
    o.late = true; t = tick(0.12, t); assert.ok(m.body.k > 0.95, `${where}: the next look is only a little late, no blink, ${m.body.k}`); t = tick(0.18, t); assert.ok(m.body.k < 0.05, `${where}: the stripes are gone, ${m.body.k}`); assert.ok(!m.going && Lock.on('b'), where + ': the sign is still there'); t = tick(0.35, t); assert.equal(markOf('b'), null, where + ': and the sign goes');
    t = tick(0.6, t); assert.ok(!Lock.on('b')); assert.equal(Lock.out, i < 0 ? 'c' : 'b', 'who is out is still known: a shot there says so'); assert.ok(o.keep > t - 0.05, where + ': the finder goes on looking for them');
    o.late = false; t = tick(0.25, t); m = markOf('b'); assert.ok(m && m.body.k > 0.9, where + ': seen again, marked again'); assert.ok(!markOf('c') || markOf('c').body.k > 0.9);
  }
});

test('late is only for marks: the lock on somebody who plays stays as it was', () => {
  group([['b', 1, 0, 5], ['c', 2, 14, 4]]); G.self.target = { id: 'b', dist: 5, zone: 'body' }; dot(0); let t = tick(0.4, 0); G.pose.others[0].late = true; t = tick(1.5, t); assert.equal(Lock.id, 'b'); assert.ok(Lock.k > 0.95 && !Lock.going && Lock.body.k > 0.95);
});
