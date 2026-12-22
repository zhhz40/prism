// Sensors: the orientation and position maths on its own. (The module against a fake phone: tools/artest.cjs pose,
// and test/pending/sensors.behaviour.mjs, which still has to be ported to the merged module.)
//   node --test test/unit/sensors.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceMatrix, cameraPose, topEdgeHeading, ease, trackFix, makeFlick } from '../../src/client/sensors.js';

const D = Math.PI / 180;
const wrap = (d) => ((d % 360) + 540) % 360 - 180;
const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got}, want ${want} ±${tol}`);
const nearAngle = (got, want, tol, what) => assert.ok(Math.abs(wrap(got - want)) <= tol, `${what}: got ${got}, want ${want} ±${tol}`);
function isPose(p, yaw, pitch, roll, what, tol = 1) {
  nearAngle(p.yaw, yaw, tol, what + ' yaw'); near(p.pitch, pitch, tol, what + ' pitch'); nearAngle(p.roll, roll, tol, what + ' roll');
}

/** The W3C angles a real phone reports when its camera looks along yaw/pitch with the picture rolled `roll`, the
 *  screen being used at `hold` degrees (screen.orientation.angle). Independent of the code under test: it builds the
 *  phone's axes in the world and reads the angles off the matrix the way the W3C spec describes. */
function anglesFor(yaw, pitch, roll, hold) {
  const ps = yaw * D, th = pitch * D, ro = roll * D, A = hold * D;
  const look = [Math.sin(ps) * Math.cos(th), Math.cos(ps) * Math.cos(th), Math.sin(th)];        // east, north, up
  const up0 = [-Math.sin(ps) * Math.sin(th), -Math.cos(ps) * Math.sin(th), Math.cos(th)], right0 = [Math.cos(ps), -Math.sin(ps), 0];
  const sUp = up0.map((v, i) => v * Math.cos(ro) + right0[i] * Math.sin(ro)), sRight = right0.map((v, i) => v * Math.cos(ro) - up0[i] * Math.sin(ro));
  const x = sRight.map((v, i) => Math.cos(A) * v + Math.sin(A) * sUp[i]), y = sRight.map((v, i) => -Math.sin(A) * v + Math.cos(A) * sUp[i]), z = look.map((v) => -v);
  const z0 = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
  const R11 = z0(x[0]), R21 = z0(x[1]), R31 = z0(x[2]), R12 = z0(y[0]), R22 = z0(y[1]), R32 = z0(y[2]), R33 = z0(z[2]);
  const asin = (v) => Math.asin(Math.max(-1, Math.min(1, v)));
  let al, be, ga;
  if (R33 > 0) { al = Math.atan2(-R12, R22); be = asin(R32); ga = Math.atan2(-R31, R33); }
  else if (R33 < 0) { al = Math.atan2(R12, -R22); be = -asin(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = Math.atan2(R31, -R33); }
  else if (R31 > 0) { al = Math.atan2(-R12, R22); be = asin(R32); ga = -Math.PI / 2; }
  else if (R31 < 0) { al = Math.atan2(R12, -R22); be = -asin(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = -Math.PI / 2; }
  else { al = Math.atan2(R21, R11); be = R32 > 0 ? Math.PI / 2 : -Math.PI / 2; ga = 0; }
  return { alpha: ((al / D) % 360 + 360) % 360, beta: be / D, gamma: ga / D };
}
const poseOf = (yaw, pitch, roll, hold) => { const a = anglesFor(yaw, pitch, roll, hold); return cameraPose(a.alpha, a.beta, a.gamma, hold); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ------------------------------------------------------------------ maths ------------------------------------ */

test('deviceMatrix is Rz(alpha) Rx(beta) Ry(gamma) and a proper rotation', () => {
  const mul = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return C; };
  const Rz = (t) => [Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t), 0, 0, 0, 1];
  const Rx = (t) => [1, 0, 0, 0, Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t)];
  const Ry = (t) => [Math.cos(t), 0, Math.sin(t), 0, 1, 0, -Math.sin(t), 0, Math.cos(t)];
  const r = rng(1);
  for (let i = 0; i < 300; i++) {
    const a = r() * 360, b = r() * 360 - 180, g = r() * 180 - 90, m = deviceMatrix(a, b, g), want = mul(mul(Rz(a * D), Rx(b * D)), Ry(g * D));
    for (let k = 0; k < 9; k++) near(m[k], want[k], 1e-12, 'element ' + k);
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    near(det, 1, 1e-9, 'determinant');
  }
  // W3C: lying flat with the top of the screen pointing west is {alpha: 90, beta: 0, gamma: 0}
  const flat = deviceMatrix(90, 0, 0);
  near(flat[1], -1, 1e-12, 'top edge east'); near(flat[4], 0, 1e-12, 'top edge north'); near(flat[8], 1, 1e-12, 'screen faces up');
});

test('landscape, phone upright (top edge to the left, screen angle 90): north, east, south, west at pitch 0', () => {
  // W3C worked example: facing heading h with the top of the screen to the right is {alpha: 270 - h, beta: 0, gamma: 90};
  // with the top to the left it is {alpha: 90 - h, beta: 0, gamma: -90}.
  isPose(cameraPose(90, 0, -90, 90), 0, 0, 0, 'north');
  isPose(cameraPose(0, 0, -90, 90), 90, 0, 0, 'east');
  isPose(cameraPose(270, 0, -90, 90), 180, 0, 0, 'south');
  isPose(cameraPose(180, 0, -90, 90), 270, 0, 0, 'west');
  // The same four through the independent phone model
  for (const h of [0, 90, 180, 270]) isPose(poseOf(h, 0, 0, 90), h, 0, 0, 'model ' + h);
  // gamma = -90 is where the reported angles flip to another triple for the same position: no jump in the pose
  isPose(cameraPose(270, 180, 90, 90), 0, 0, 0, 'north, other triple');
  isPose(cameraPose(90, 0.2, -89.8, 90), 0, -0.2, 0.2, 'just before the flip', 0.5);
  isPose(cameraPose(270, 179.8, 89.8, 90), 0, 0.2, 0.2, 'just after the flip', 0.5);
});

test('landscape tilted up 30 and down 30', () => {
  isPose(cameraPose(270, 180, 60, 90), 0, 30, 0, 'up 30 (the angles a phone reports past the flip)');
  isPose(cameraPose(90, 0, -60, 90), 0, -30, 0, 'down 30');
  const up = anglesFor(0, 30, 0, 90), down = anglesFor(0, -30, 0, 90);
  near(up.gamma, 60, 1e-6, 'model up gamma'); near(Math.abs(up.beta), 180, 1e-6, 'model up beta'); near(up.alpha, 270, 1e-6, 'model up alpha');
  near(down.gamma, -60, 1e-6, 'model down gamma'); near(down.beta, 0, 1e-6, 'model down beta'); near(down.alpha, 90, 1e-6, 'model down alpha');
  for (const h of [0, 75, 190, 300]) { isPose(poseOf(h, 30, 0, 90), h, 30, 0, 'up 30 facing ' + h); isPose(poseOf(h, -30, 0, 90), h, -30, 0, 'down 30 facing ' + h); }
});

test('portrait, phone upright (screen angle 0)', () => {
  isPose(cameraPose(0, 90, 0, 0), 0, 0, 0, 'north');
  isPose(cameraPose(270, 90, 0, 0), 90, 0, 0, 'east');
  isPose(cameraPose(180, 90, 0, 0), 180, 0, 0, 'south');
  isPose(cameraPose(90, 90, 0, 0), 270, 0, 0, 'west');
  isPose(cameraPose(0, 120, 0, 0), 0, 30, 0, 'leaning back: camera up 30');
  isPose(cameraPose(0, 60, 0, 0), 0, -30, 0, 'leaning forward: camera down 30');
  isPose(cameraPose(0, 90, 20, 0), 340, 0, 0, 'gamma on an upright phone turns it about its long axis: a turn to the left, not a roll');
  isPose(poseOf(0, 0, 20, 0), 0, 0, 20, 'rolled clockwise 20');
});

test('virtually rotated stage (page still portrait, View.screenAngle() = 90) and the other landscape', () => {
  // Same hands, same angles as real landscape: with screenAngle 90 the pose is level ...
  isPose(cameraPose(90, 0, -90, 90), 0, 0, 0, 'virtual rotation');
  // ... while a page that believed it was upright would see the picture lying on its side.
  isPose(cameraPose(90, 0, -90, 0), 0, 0, -90, 'the same phone read as portrait');
  isPose(cameraPose(270, 0, 90, 270), 0, 0, 0, 'landscape with the top edge to the right (W3C example)');
  isPose(cameraPose(270, 0, 90, 90), 0, 0, 180, 'held upside down for its screen');
});

test('any holding angle: yaw, pitch and roll come back within a degree', () => {
  const r = rng(7);
  for (let i = 0; i < 2000; i++) {
    const yaw = r() * 360, pitch = r() * 140 - 70, roll = r() * 360 - 180, hold = [0, 90, 180, 270][i % 4];
    isPose(poseOf(yaw, pitch, roll, hold), yaw, pitch, roll, `yaw ${yaw.toFixed(1)} pitch ${pitch.toFixed(1)} roll ${roll.toFixed(1)} hold ${hold}`, 1e-6);
  }
  isPose(poseOf(0, 0, 20, 90), 0, 0, 20, 'rolled clockwise 20 in landscape');
  isPose(poseOf(123, -12, -35, 90), 123, -12, -35, 'everything at once');
});

test('the renderer rebuilds the true camera from yaw, pitch and roll (engine: rotation.set(pitch, -yaw, -roll, "YXZ"))', () => {
  const mul = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return C; };
  const Rz = (t) => [Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t), 0, 0, 0, 1];
  const Rx = (t) => [1, 0, 0, 0, Math.cos(t), -Math.sin(t), 0, Math.sin(t), Math.cos(t)];
  const Ry = (t) => [Math.cos(t), 0, Math.sin(t), 0, 1, 0, -Math.sin(t), 0, Math.cos(t)];
  const r = rng(11);
  for (let i = 0; i < 1000; i++) {
    const a = r() * 360, b = r() * 360 - 180, g = r() * 180 - 90, hold = [0, 90, 180, 270][i % 4], p = cameraPose(a, b, g, hold);
    if (Math.abs(p.pitch) > 69) continue;                                   // steeper than that the yaw is blended on purpose
    const m = deviceMatrix(a, b, g), s = Math.sin(hold * D), c = Math.cos(hold * D);
    const look = [-m[2], -m[5], -m[8]], up = [s * m[0] + c * m[1], s * m[3] + c * m[4], s * m[6] + c * m[7]];
    const E = mul(mul(Ry(-p.yaw * D), Rx(p.pitch * D)), Rz(-p.roll * D));     // arena frame: x east, y up, z south
    const camLook = [-E[2], E[8], -E[5]], camUp = [E[1], -E[7], E[4]];       // -> east, north, up
    for (let k = 0; k < 3; k++) { near(camLook[k], look[k], 1e-9, 'look ' + k); near(camUp[k], up[k], 1e-9, 'up ' + k); }
  }
});

test('camera straight down or up: the top of the screen gives the direction, without a jump on the way there', () => {
  isPose(cameraPose(90, 0, 0, 0), 270, -90, 0, 'flat on a table, top edge west (v1: fall back to the top edge)');
  isPose(cameraPose(0, 0, 0, 0), 0, -90, 0, 'flat, top edge north');
  isPose(cameraPose(90, 0, 0, 90), 0, -90, 0, 'flat, used in landscape: the right edge is "up" on the screen');
  isPose(cameraPose(0, 180, 0, 0), 0, 90, 0, 'held overhead, screen down');
  const r = rng(3);
  for (let i = 0; i < 200; i++) {                                           // sensor noise around "flat" must not spin the view
    const p = cameraPose(90 + (r() - 0.5) * 0.2, (r() - 0.5) * 0.2, (r() - 0.5) * 0.2, 0);
    nearAngle(p.yaw, 270, 0.5, 'noisy flat yaw'); nearAngle(p.roll, 0, 0.5, 'noisy flat roll');
  }
  let last = poseOf(40, -60, 0, 90);
  for (let pitch = -60; pitch >= -90; pitch -= 0.25) {                       // tipping the phone down to the floor
    const p = poseOf(40, pitch, 0, 90);
    nearAngle(p.yaw, 40, 1e-6, 'yaw while tipping down, pitch ' + pitch); assert.ok(Math.abs(wrap(p.yaw - last.yaw)) < 0.01 && Math.abs(wrap(p.roll - last.roll)) < 0.01);
    last = p;
  }
  last = poseOf(200, -60, 25, 0);
  for (let pitch = -60; pitch >= -89.5; pitch -= 0.25) {                     // the same with a twisted wrist: yaw and roll move smoothly
    const p = poseOf(200, pitch, 25, 0);
    assert.ok(Math.abs(wrap(p.yaw - last.yaw)) < 2 && Math.abs(wrap(p.roll - last.roll)) < 2, `smooth at pitch ${pitch}: ${JSON.stringify([last, p])}`);
    last = p;
  }
});

test('topEdgeHeading: where the top of the phone points, as v1 worked it out for the iOS compass', () => {
  near(topEdgeHeading(0, 0), 0, 1e-9, 'flat, alpha 0');
  near(topEdgeHeading(90, 0), 270, 1e-9, 'flat, top west');
  near(topEdgeHeading(90, 45), 270, 1e-9, 'leaning back does not change it');
  near(topEdgeHeading(0, 120), 180, 1e-9, 'tipped past vertical it points the other way');
  near(topEdgeHeading(90, 180), 90, 1e-9, 'face down');
  assert.equal(topEdgeHeading(0, 90), null, 'pointing at the sky: no heading');
  assert.equal(topEdgeHeading(0, 75), null, 'v1: cos(beta) must be above 0.3');
  assert.notEqual(topEdgeHeading(0, 70), null);
  for (const [a, b] of [[10, 20], [200, -40], [333, 140]]) {                 // v1's formula, literally
    const v1 = (Math.atan2(-Math.cos(b * D) * Math.sin(a * D), Math.cos(b * D) * Math.cos(a * D)) / D + 360) % 360;
    near(topEdgeHeading(a, b), v1, 1e-9, 'v1 formula');
  }
});

test('ease: steady when still, immediate when turning, and the short way round', () => {
  near(ease(10, 10, 1 / 60, true), 10, 1e-12, 'no error, no move');
  const small = ease(0, 0.1, 1 / 60, true) / 0.1, big = (ease(0, 20, 1 / 60, true)) / 20;
  assert.ok(small > 0.15 && small < 0.3, 'a 0.1 degree wobble is taken in gently: ' + small);
  assert.ok(big > 0.75, 'three quarters of a 20 degree jump are on screen in the very next frame: ' + big);
  nearAngle(ease(359, 1, 1 / 60, true), 359.9, 0.6, 'across north the short way');
  assert.ok(ease(359, 1, 1 / 60, true) > 359, 'not back through 180');
  near(ease(5, -5, 1, false), -5, 1e-4, 'pitch does not wrap');
  near(ease(175, -175, 1, true), 185, 1e-4, 'an angle does: 175 to -175 is ten degrees on');
  let v = 0, t = 0; while (Math.abs(90 - v) > 1) { v = ease(v, 90, 1 / 60, true); t += 1 / 60; }
  assert.ok(t < 0.2, 'a quarter turn settles within 0.2 s: ' + t);
  let lag = 0, y = 0; for (let i = 0; i < 240; i++) { const to = i * 1.5; y = ease(y, to, 1 / 60, true); lag = to - y; }   // turning at 90 deg/s
  assert.ok(lag < 4, 'lag while turning at 90 deg/s is under 4 degrees (about 40 ms): ' + lag);
  const r = rng(5); let out = 0, inp = 0, s = 0;
  for (let i = 0; i < 2000; i++) { const n = (r() - 0.5) * 0.3; s = ease(s, n, 1 / 60, true); inp += n * n; out += s * s; }
  assert.ok(out < inp * 0.3, 'sensor jitter is cut to under a third of its power: ' + (out / inp));
  near(ease(ease(0, 30, 1 / 120, true), 30, 1 / 120, true), ease(0, 30, 1 / 60, true), 1e-9, 'two frames at 120 Hz are one frame at 60 Hz');
  near(ease(ease(ease(7, -3, 0.004, false), -3, 0.02, false), -3, 0.009, false), ease(7, -3, 0.033, false), 1e-9, 'any frame pacing gives the same curve');
});

test('trackFix: accuracy-weighted position, glitches left out', () => {
  const LAT = 52.5, LON = 13.4, m2lat = 1 / 110540, m2lon = 1 / (111320 * Math.cos(LAT * D));
  let tr = trackFix(null, LAT, LON, 5, 100);
  assert.deepEqual(tr, { lat: LAT, lon: LON, var: 25, at: 100, odd: 0 });
  // standing still with noisy fixes: the estimate wanders less than the fixes do
  const r = rng(9); let raw = 0, est = 0;
  for (let i = 1; i <= 300; i++) {
    const ex = (r() + r() + r() - 1.5) * 8, ez = (r() + r() + r() - 1.5) * 8;
    tr = trackFix(tr, LAT + ez * m2lat, LON + ex * m2lon, 5, 100 + i);
    const dx = (tr.lon - LON) / m2lon, dz = (tr.lat - LAT) / m2lat;
    raw += ex * ex + ez * ez; est += dx * dx + dz * dz;
  }
  assert.ok(est < raw * 0.5, 'jitter power at least halved: ' + (est / raw));
  // walking north at 1.5 m/s: it follows, a little behind
  tr = trackFix(null, LAT, LON, 5, 0);
  for (let i = 1; i <= 30; i++) tr = trackFix(tr, LAT + i * 1.5 * m2lat, LON, 5, i);
  const behind = 45 - (tr.lat - LAT) / m2lat;
  assert.ok(behind > 0 && behind < 3, 'within 3 m of a walking player: ' + behind);
  // a better fix moves the estimate further than a poor one
  const base = trackFix(null, LAT, LON, 10, 0);
  const good = trackFix(base, LAT + 10 * m2lat, LON, 4, 1), poor = trackFix(base, LAT + 10 * m2lat, LON, 40, 1);
  assert.ok((good.lat - LAT) > (poor.lat - LAT) * 3, 'accuracy weights the step');
  // a fix 80 m off is a glitch: twice ignored (the old position keeps its age), then believed
  let g = trackFix(null, LAT, LON, 5, 0); g = trackFix(g, LAT, LON, 5, 1);
  const g1 = trackFix(g, LAT + 80 * m2lat, LON, 5, 2);
  assert.equal(g1.lat, g.lat); assert.equal(g1.at, 1); assert.equal(g1.odd, 1);
  const g2 = trackFix(g1, LAT + 80 * m2lat, LON, 5, 3);
  assert.equal(g2.lat, g.lat); assert.equal(g2.odd, 2);
  const g3 = trackFix(g2, LAT + 80 * m2lat, LON, 5, 4);
  near((g3.lat - LAT) / m2lat, 80, 1e-6, 'third one is believed'); assert.equal(g3.odd, 0); assert.equal(g3.at, 4);
  const back = trackFix(g1, LAT + 1 * m2lat, LON, 5, 3);
  assert.equal(back.odd, 0, 'a normal fix after a glitch clears the count'); assert.ok((back.lat - LAT) / m2lat < 2);
  // after 12 s without a fix the old position says nothing
  const late = trackFix(g, LAT + 300 * m2lat, LON, 8, 20);
  near((late.lat - LAT) / m2lat, 300, 1e-6, 'fresh start after a long gap'); assert.equal(late.var, 64);
  // a sprint (7 m/s) is not mistaken for a glitch
  let s = trackFix(null, LAT, LON, 4, 0);
  for (let i = 1; i <= 5; i++) { s = trackFix(s, LAT + i * 7 * m2lat, LON, 4, i); assert.equal(s.odd, 0, 'sprint step ' + i); }
});


test('makeFlick: a snap of the phone towards the ground is the reload gesture; aiming never is', () => {
  /** Feed a tilt curve sampled at `hz` and count the snaps heard. */
  const run = (f, curve, secs, hz = 60, t0 = 0) => { let n = 0; for (let i = 0; i <= secs * hz; i++) { const t = i / hz; if (f.step(curve(t), t0 + t)) n++; } return n; };
  const snap = (t) => (t < 0.5 ? 5 : t < 0.6 ? 5 - 45 * (t - 0.5) / 0.1 : t < 0.75 ? -40 + 45 * (t - 0.6) / 0.15 : 5);      // 45 degrees down in 0.1 s, then back up
  assert.equal(run(makeFlick(), snap, 1.2), 1, 'one snap, heard once (not again on the way back up)');
  assert.equal(run(makeFlick(), snap, 1.2, 20), 1, 'a phone that reports only 20 times a second hears it too');
  assert.equal(run(makeFlick(), snap, 1.2, 120), 1, 'and one that reports 120 times a second');
  assert.equal(run(makeFlick(), (t) => 20 - 60 * Math.min(1, t / 0.6), 1.2), 0, 'aiming from the ceiling to the floor in 0.6 s (100 degrees a second) is aiming');
  assert.equal(run(makeFlick(), (t) => 10 - 24 * Math.min(1, t / 0.2), 1.2), 0, 'a quick 24 degree dip to a low target is aiming');
  assert.equal(run(makeFlick(), (t) => (t < 0.5 ? -30 : t < 0.6 ? -30 + 50 * (t - 0.5) / 0.1 : 20), 1.2), 0, 'snapping UP is not the gesture');
  assert.equal(run(makeFlick(), (t) => 5 + 3 * Math.sin(t * 40), 2), 0, 'a shaky hand is not the gesture');
  const two = makeFlick();
  assert.equal(run(two, (t) => snap(t % 0.5 + 0.45), 1.0), 1, 'two snaps half a second apart: the second is the same reload');
  const again = makeFlick();
  assert.equal(run(again, snap, 1.2) + run(again, snap, 1.2, 60, 1.2), 2, 'a second later the next snap counts');
  const cleared = makeFlick();
  cleared.step(30, 0); cleared.clear();
  assert.equal(cleared.step(0, 0.05), false, 'after clear() the samples from before are forgotten');
});
