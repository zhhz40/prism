// Sensors: the orientation and position maths on its own. (The module against a fake phone: tools/artest.cjs pose,
// and test/pending/sensors.behaviour.mjs, which still has to be ported to the merged module.)
//   node --test test/unit/sensors.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { lensRange, makeLens, growth, thumb, THUMB } from '../../src/client/zoom.js';
import { isApple, pickRear, rearUnsure, cameraSize, company, crew, refusedText, lightLevel, evFor } from '../../src/client/camera.js';
import { hintKind } from '../../src/client/app.js';
import { deviceMatrix, cameraPose, topEdgeHeading, ease, trackFix, makeFlick, makeSteps, createSensors } from '../../src/client/sensors.js';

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

/* ---------- the camera of each phone ---------- */
const cam = (label, i) => ({ kind: 'videoinput', deviceId: 'id' + i, label });
test('pickRear: Android takes the lowest numbered camera on the back, never the front one', () => {
  const list = [cam('camera2 1, facing front', 1), cam('camera2 2, facing back', 2), cam('camera2 0, facing back', 0)];
  assert.equal(pickRear(list, 'camera2 2, facing back', true), 'id0');
  assert.equal(pickRear(list, 'camera2 0, facing back', true), '');
  assert.equal(pickRear([], 'camera2 2, facing back', true), '');
});
test('pickRear: iPhone swaps the ultra-wide and the tele for the main camera, and leaves names it cannot read alone', () => {
  const list = [cam('Front Camera', 1), cam('Back Ultra Wide Camera', 2), cam('Back Camera', 3), cam('Back Triple Camera', 4), cam('Back Telephoto Camera', 5)];
  assert.equal(pickRear(list, 'Back Ultra Wide Camera', true), 'id3');
  assert.equal(pickRear(list, 'Back Telephoto Camera', true), 'id3');
  assert.equal(pickRear(list, 'Back Triple Camera', true), '', 'a joined camera with a zoom starts on the main lens');
  assert.equal(pickRear(list, 'Back Triple Camera', false), 'id3', 'without one it starts on the ultra-wide');
  assert.equal(pickRear(list, 'R\u00fcckkamera', true), '');
  assert.equal(pickRear(undefined, undefined, false), '');
});
test('rearUnsure: the list is only asked for when another camera could be the right one', () => {
  for (const [l, z, want] of [['camera2 0, facing back', true, false], ['camera2 2, facing back', true, true], ['Back Triple Camera', false, true], ['Back Triple Camera', true, false], ['Back Camera', false, false], ['', false, false]]) assert.equal(rearUnsure(l, z), want, l);
});
test('cameraSize: by what the phone carries; heat and dim light take the pictures a second first', () => {
  assert.deepEqual(cameraSize('high', 0, false), { width: 1920, height: 1080, fps: 60 });
  assert.equal(cameraSize('high', 0, true).fps, 30); assert.equal(cameraSize('high', 1, false).fps, 30);
  assert.equal(cameraSize('mid', 2, false).width, 1280); assert.deepEqual(cameraSize('low', 0, false), { width: 1280, height: 720, fps: 30 });
});
test('at night an iPhone, which holds its rate, takes 24 longer pictures a second; other phones stretch them by themselves', () => {
  assert.equal(cameraSize('high', 0, 2, true).fps, 24); assert.equal(cameraSize('mid', 0, 2, true).fps, 24);
  assert.equal(cameraSize('high', 0, 2, false).fps, 30); assert.equal(cameraSize('high', 0, 1, true).fps, 30); assert.equal(cameraSize('high', 0, 0, true).fps, 60);
  assert.equal(cameraSize('high', 0, 2, true).width, 1920, 'no smaller picture for it');
});
test('against bots alone an iPhone\'s camera is asked for 30 pictures a second, sharp as ever; with friends, and on other phones, all is as it was', () => {
  assert.deepEqual(cameraSize('high', 0, 0, true, true), { width: 1920, height: 1080, fps: 30 });
  for (const heat of [0, 1, 2]) for (const light of [0, 1, 2]) for (const chip of ['high', 'mid', 'low']) {
    assert.deepEqual(cameraSize(chip, heat, light, true, false), cameraSize(chip, heat, light, true), 'with friends'); assert.deepEqual(cameraSize(chip, heat, light, false, true), cameraSize(chip, heat, light, false), 'another phone');
    const a = cameraSize(chip, heat, light, true, true), b = cameraSize(chip, heat, light, true, false); assert.deepEqual([a.width, a.fps], [b.width, Math.min(30, b.fps)], 'never a smaller picture for it');
  }
  const G = (phase, ...who) => ({ phase, players: new Map(who.map((q, i) => ['p' + i, q])) }), me = { isMe: true }, bot = { bot: 2, foe: true }, friend = { name: 'Sam' };
  assert.equal(company(G('play', me, bot), false), false); assert.equal(company(G('play', me, bot), true), false, 'a lobby nobody came to: its match is against bots alone'); assert.equal(company(G('countdown', me, bot, friend), true), true); assert.equal(company(G('play', me, friend), false), true);
  assert.equal(company(G('lobby', me), true), true, 'somebody may still come'); assert.equal(company(G('home'), true), true); assert.equal(company(G('home'), false), false, 'solo practice, before its match is there'); assert.equal(company({ phase: 'play' }, false), true, 'nobody knows');
});
test('alone is only who knows it: an empty list, one without me, and a guest\'s are company', () => {
  const G = (role, phase, ...who) => ({ role, phase, players: new Map(who.map((q, i) => ['p' + i, q])) }), me = { isMe: true }, bot = { bot: 2, foe: true }, friend = { name: 'Sam', away: true };
  for (const phase of ['countdown', 'play', 'end']) {
    for (const may of [true, false]) { assert.equal(crew(G('host', phase), may), '', 'the first snapshot is not here yet'); assert.equal(company(G('host', phase), may), true); assert.equal(company(G('host', phase, bot), may), true, 'a list without me'); assert.equal(company(G('guest', phase), may), true); assert.equal(company(G('guest', phase, me, bot), may), true, 'a guest has a host'); }
    assert.equal(crew(G('host', phase, me, bot, bot), true), 'alone'); assert.equal(crew(G('host', phase, me), true), 'alone'); assert.equal(crew(G('host', phase, me, bot, friend), true), 'friends', 'a friend who lost the line comes back');
    assert.equal(crew(G('solo', phase), false), 'alone', 'practice: nobody can come'); assert.equal(crew(G('solo', phase, me, bot), false), 'alone');
  }
});

/** A phone with a camera, without a page: what the camera is asked for is written down. */
async function filming(role, run) {
  const L = [], clock = { t: 100 }, was = [globalThis.window, globalThis.document, Object.getOwnPropertyDescriptor(globalThis, 'navigator')];
  const track = { readyState: 'live', label: '', addEventListener() {}, removeEventListener() {}, stop() { this.readyState = 'ended'; }, getSettings: () => ({}), getCapabilities: () => ({}), applyConstraints(c) { L.push([Math.round((clock.t - 100) * 10) / 10, G.phase, c.frameRate.ideal]); return Promise.resolve(); } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }, media = { getUserMedia: async (c) => { L.push([Math.round((clock.t - 100) * 10) / 10, G.phase, c.video.frameRate.ideal]); return stream; } };
  const W = { isSecureContext: true, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }; W.self = W.top = W; let n = 0;
  globalThis.window = W; globalThis.document = { hidden: false, addEventListener() {} }; Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5, userAgent: 'iPhone', mediaDevices: media } });
  const G = { pose: {}, self: { weapon: 'pulse' }, players: new Map(), phase: 'lobby', role, world: 'ar' }, S = createSensors({ now: () => clock.t }), V = S.vision, state = V.state; V.state = 'on';      // the finder is there: this is about the camera
  const go = (secs) => { for (let i = 0; i < secs * 30; i++) { clock.t += 1 / 30; S.update(1 / 30, clock.t); } }, list = (...who) => { G.players = new Map(who.map((q) => ['p' + n++, q])); };
  try { S.init({ G, View: { screenAngle: () => 90, rot: false }, dom: { cam: { setAttribute() {}, play() {}, offsetWidth: 9, get currentTime() { return clock.t; } } }, R: { chip: 'high' } }); await S.prep({ camera: true, vision: role !== 'solo' }); await run(G, go, list, L); }
  finally { S.stop(); V.state = state; [globalThis.window, globalThis.document] = was; if (was[2]) Object.defineProperty(globalThis, 'navigator', was[2]); }
}
const ME = { isMe: true }, BOT = { bot: 2, foe: true }, SAM = { name: 'Sam', foe: true, bot: 0 };
test('a match I host with nobody but bots: 30 pictures a second before it begins, also when it begins at once; 60 again, once, when a friend comes in', () => filming('host', (G, go, list, asked) => {
  go(2); assert.deepEqual(asked, [[0, 'lobby', 60]], 'somebody may still come'); G.phase = 'countdown'; list(); go(0.5); assert.equal(asked.length, 1, 'no list yet: nothing is known and nothing changes');
  list(ME, BOT); go(3); assert.deepEqual(asked.slice(1).map((a) => a.slice(1)), [['countdown', 30]]); G.phase = 'play'; go(20); assert.equal(asked.length, 2, 'nothing changes while they play');
  list(ME, BOT, SAM); go(2); assert.deepEqual(asked.slice(2).map((a) => a.slice(1)), [['play', 60]]); list(ME, BOT); go(30); assert.equal(asked.length, 3, 'he goes: no change of the rate inside a match');
  G.phase = 'end'; go(2); G.phase = 'countdown'; list(); go(0.5); list(ME, BOT); go(3); assert.equal(asked.length, 4); assert.equal(asked[3][2], 30); G.phase = 'play'; go(5); G.phase = 'end'; go(3); G.phase = 'countdown'; list(); go(0.5); list(ME, BOT); go(3); G.phase = 'play'; go(12); assert.equal(asked.length, 4, 'one match after the other against bots: it stays at 30');
}));
test('with a friend the rate never changes, however late the first list comes: not on his phone, not on mine', async () => {
  for (const role of ['host', 'guest']) await filming(role, (G, go, list, asked) => { go(10); G.phase = 'countdown'; list(); go(role === 'guest' ? 3.9 : 1); if (role === 'guest') { G.phase = 'play'; go(2); } list(ME, BOT, SAM); go(3); G.phase = 'play'; go(20); assert.deepEqual(asked.map((a) => a[2]), [60], role); });
});
test('lightLevel: bright, dim, dark, and never back and forth', () => {
  assert.equal(lightLevel(0, 120, 0), 0); assert.equal(lightLevel(0, 60, 0), 1); assert.equal(lightLevel(0, 20, 0), 2);
  assert.equal(lightLevel(1, 80, 0), 1); assert.equal(lightLevel(1, 100, 0), 0); assert.equal(lightLevel(2, 45, 0), 2); assert.equal(lightLevel(2, 66, 0), 1); assert.equal(lightLevel(2, 130, 0), 0);
  for (let place = 2; place < 200; place += 0.5) {                         // what the camera itself then adds (24 instead of 30, one step of exposure) must not send it back
    let l = 0, ev = 0, seen = []; for (let i = 0; i < 12; i++) { const y = Math.min(250, place * (l > 1 ? 1.11 : l < 1 && place > 40 ? 0.8 : 1) * Math.pow(2, ev / 2.2)); l = lightLevel(l, y, ev); ev = l > 1 ? 1 : 0; seen.push(l); }
    assert.ok(new Set(seen.slice(4)).size === 1, place + ': ' + seen);
  }
});
test('evFor: one step more light in the dark, within what the phone allows', () => {
  assert.equal(evFor(2, { min: -4, max: 4, step: 0.1666 }).toFixed(2), '1.00'); assert.equal(evFor(2, { min: -2, max: 0.5, step: 0.5 }), 0.5);
  for (const c of [undefined, null, {}, { min: 0, max: 0, step: 0 }, { min: NaN, max: NaN }]) assert.equal(evFor(2, c), 0);
  for (const l of [0, 1]) assert.equal(evFor(l, { min: -4, max: 4, step: 1 / 6 }), 0, 'a dim room: longer pictures would only smear whoever runs');
});
test('refusedText: says which one, and where to switch it on, on iPhone and on Android', () => {
  for (const what of ['camera', 'motion', 'location']) for (const apple of [true, false]) for (const app of [true, false]) {
    const t = refusedText(what, apple, app);
    assert.match(t, /^(Camera|Motion sensor|Location) access was refused\. [A-Z].{20,110}\.$/);
  }
  assert.ok(isApple('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', 5)); assert.ok(isApple('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)); assert.ok(!isApple('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)); assert.ok(!isApple('Mozilla/5.0 (Linux; Android 15)', 5));
});
test('hintKind: on a phone, in a plain browser tab, after some play, and only what that browser can do', () => {
  const env = { seen: false, closed: false, installed: false, framed: false, test: false, touch: true, prompt: false, apple: true, add: true, played: true, empty: false, invited: false, asked: false };
  assert.equal(hintKind(env), 'share'); assert.equal(hintKind({ ...env, seen: true }), 'share', 'an iPhone: every time, until it is closed for good');
  for (const k of ['closed', 'installed', 'framed', 'test', 'invited']) assert.equal(hintKind({ ...env, [k]: true }), '', k);
  for (const k of ['touch', 'played', 'add']) assert.equal(hintKind({ ...env, [k]: false }), '', k);
  assert.equal(hintKind({ ...env, asked: true, closed: true, played: false }), 'share', 'the player asked for it'); assert.equal(hintKind({ ...env, asked: true, installed: true }), '');
  const other = { ...env, apple: false, prompt: true };
  assert.equal(hintKind(other), 'prompt'); assert.equal(hintKind({ ...other, prompt: false }), ''); for (const k of ['seen', 'installed', 'framed', 'test']) assert.equal(hintKind({ ...other, [k]: true }), '', k);
  assert.equal(hintKind({ ...other, played: false }), '');
  const app = { ...env, installed: true, empty: true, played: false };
  assert.equal(hintKind(app), 'bring', 'opened from the Home Screen and nothing came along'); for (const k of ['closed', 'played', 'framed', 'test']) assert.equal(hintKind({ ...app, [k]: true }), '', k);
});

/* ---------- the lens of the phone does its share of a scope ---------- */
test('lensRange: 1 is the main camera; a lens that hardly zooms is not used', () => {
  assert.deepEqual(lensRange({ min: 0.5, max: 10 }, 1), { base: 1, max: 10 });
  assert.deepEqual(lensRange({ min: 1, max: 8 }, 1), { base: 1, max: 8 });
  assert.deepEqual(lensRange({ min: 100, max: 800 }, 100), { base: 100, max: 800 });
  assert.equal(lensRange({ min: 1, max: 1.2 }, 1), null); assert.equal(lensRange(undefined, 1), null); assert.equal(lensRange({ min: 1, max: 1 }, 1), null);
});
test('makeLens: page scale times lens is always the scope, the lens moves only once the scope rests', () => {
  const l = makeLens(); let z = 1, asked = [], t = 0, worst = 0, landAt = -1, real = 1;
  for (; t < 3; t += 1 / 60) {
    z = t < 0.1 ? 1 : t > 1.5 ? Math.max(1, z - 0.25) : Math.min(3, z + 0.25);
    const goal = t > 0.1 && t < 1.5 ? 3 : 1, k = l.step(t, z, goal, 2);
    if (k) { asked.push([+t.toFixed(2), k]); landAt = t + 0.1; }
    if (l.busy && landAt > 0 && t >= landAt) { const was = real; real = l.to; l.accepted(t, l.to); l.saw(real / was); landAt = -1; }
    const page = Math.max(z, l.on) / l.on; worst = Math.max(worst, Math.abs(page * l.on - Math.max(z, l.on)));
    assert.ok(page >= 1);
  }
  assert.equal(asked.length, 2, JSON.stringify(asked)); assert.equal(asked[0][1], 2, 'as far as the lens goes'); assert.ok(asked[0][0] >= 0.3); assert.equal(asked[1][1], 1);
  assert.ok(asked[1][0] < 1.62, 'let go at once'); assert.equal(l.on, 1); assert.ok(worst < 1e-9);
});
test('makeLens: a weak scope leaves the lens alone, a refusal and a silent phone never leave it hanging', () => {
  const l = makeLens(); for (let t = 0; t < 1; t += 0.02) assert.equal(l.step(t, 1.25, 1.25, 8), 0);
  for (let t = 1; t < 1.4 && !l.busy; t += 0.02) l.step(t, 4, 4, 8);
  assert.ok(l.busy); l.refused(); assert.equal(l.on, 1); assert.ok(!l.busy);
  assert.equal(l.step(2, 4, 4, 8), 4); l.accepted(2.1, 3.5); l.step(2.5, 4, 4, 8); assert.ok(l.busy); l.step(2.8, 4, 4, 8);
  assert.equal(l.on, 3.5, 'no camera picture told us: after a moment the phone\'s own number holds');
});
test('makeLens: a phone that says yes and still tells the old number, and one that says yes and does nothing', () => {
  const go = (l) => { for (let t = 0; t < 1 && !l.busy; t += 0.02) l.step(t, 3, 3, 8); };
  const a = makeLens(); go(a); a.accepted(1, 1); assert.ok(a.busy); assert.equal(a.to, 3); a.saw(3); assert.equal(a.on, 3);
  const b = makeLens(); go(b); b.accepted(1, 1); b.step(1.7, 3, 3, 8, () => 1); assert.equal(b.on, 1, 'the picture never grew: the page does it all');
});
test('growth: finds the picture in which the lens has moved, not a hand that shakes', () => {
  // a made-up scene, sampled at a magnification and an offset
  const scene = (x, y) => 120 + 50 * Math.sin(x * 0.31 + 1) * Math.cos(y * 0.23) + 40 * Math.sin(x * 0.11 - y * 0.17) + (Math.hypot(x - 4, y + 5) < 5 ? 60 : 0);
  const shot = (k, dx = 0, dy = 0) => {
    const rgba = new Uint8ClampedArray(THUMB * THUMB * 4), out = new Float32Array(THUMB * THUMB), c = (THUMB - 1) / 2;
    for (let y = 0; y < THUMB; y++) for (let x = 0; x < THUMB; x++) for (let i = 0; i < 3; i++) rgba[(y * THUMB + x) * 4 + i] = scene((x - c) / k + dx, (y - c) / k + dy);
    assert.ok(thumb(rgba, out) > 4); return out;
  };
  const steps = [1, Math.cbrt(2), Math.cbrt(4), 2];
  assert.equal(growth(shot(1), shot(1), steps), 1); assert.equal(growth(shot(1), shot(1, 1.5, -1), steps), 1);
  assert.equal(growth(shot(1), shot(2), steps), 2); assert.equal(growth(shot(1), shot(2, 0.5, 0.4), steps), 2);
  assert.equal(growth(shot(2), shot(1), [1, Math.cbrt(0.5), Math.cbrt(0.25), 0.5]), 0.5);
  assert.equal(thumb(new Uint8ClampedArray(THUMB * THUMB * 4).fill(30), new Float32Array(THUMB * THUMB)), 0, 'nothing to see in the dark');
});

// ---------- steps: how you walk on the training range (the screen has no joystick) ----------
/** Feeds `sig(t)` (m/s2 straight up, gravity taken out) at `hz` for `secs`; returns when it said "walking". */
function march(sig, secs, hz = 60, steps = makeSteps()) {
  const on = []; let first = null, last = null;
  for (let i = 0; i < secs * hz; i++) { const t = i / hz; if (steps.step(sig(t), t)) { on.push(t); if (first === null) first = t; last = t; } }
  return { first, last, share: on.length / (secs * hz) };
}
const strides = (rate, size = 2.2) => (t) => size * Math.sin(2 * Math.PI * rate * t) + 0.4 * Math.sin(4 * Math.PI * rate * t + 1);
test('makeSteps: real steps are heard, on the spot too, at any sane pace and sensor rate', () => {
  for (const rate of [1.4, 1.8, 2.4, 3]) for (const hz of [20, 60, 100]) {
    const r = march(strides(rate), 6, hz);
    assert.ok(r.first !== null && r.first < 2.3, `${rate} steps/s at ${hz} Hz: heard after ${r.first} s`);
    assert.ok(r.last > 5.9, 'and for as long as they go on');
  }
  const upsideDown = march((t) => -strides(1.8)(t), 6);
  assert.ok(upsideDown.first < 2.3, 'an iPhone reports the opposite sign: same feet');
});
test('makeSteps: standing still stops the walk within a second', () => {
  const r = march((t) => (t < 4 ? strides(1.8)(t) : 0.05 * Math.sin(50 * t)), 8);
  assert.ok(r.last > 3.6 && r.last < 5, `walked until ${r.last}`);
});
test('makeSteps: aiming, shooting, tapping and the reload snap never walk', () => {
  const never = (sig, what) => assert.equal(march(sig, 10).first, null, what);
  never((t) => 0.25 * Math.sin(2 * Math.PI * 9 * t) + 0.2 * Math.sin(2 * Math.PI * 0.4 * t), 'a hand that trembles and sways');
  never((t) => ((t * 10) % 1 < 0.12 ? 6 * Math.sin(1300 * t) : 0), 'the buzz of a held trigger, ten shots a second');
  never((t) => ((t * 2.5) % 1 < 0.07 ? 5 : 0), 'a thumb tapping Fire in a steady beat');
  never((t) => (t > 3 && t < 3.3 ? 14 * Math.sin((t - 3) * 21) : 0), 'one snap to reload');
  never((t) => 5 * Math.sin(2 * Math.PI * 6 * t), 'a phone that is shaken');
  never(() => NaN, 'a sensor that says nothing');
});

test('a match I host with nobody but bots: GPS too rough to walk by rests, and is back at once for a friend and for the next match', async () => {
  const was = [globalThis.window, globalThis.document, Object.getOwnPropertyDescriptor(globalThis, 'navigator')], clock = { t: 100 }, watches = new Map(); let ids = 0, acc = 17;
  const W = { isSecureContext: true, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }; W.self = W.top = W; globalThis.window = W; globalThis.document = { hidden: false, addEventListener() {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5, userAgent: 'iPhone', geolocation: { watchPosition(ok) { watches.set(++ids, ok); return ids; }, clearWatch(id) { watches.delete(id); } } } });
  const G = { pose: {}, self: {}, players: new Map(), phase: 'lobby', role: 'host', world: 'ar', set: { mode: 'ffa' } }, S = createSensors({ now: () => clock.t }), fix = () => { for (const f of watches.values()) f({ coords: { latitude: 10, longitude: 10, accuracy: acc } }); };
  const go = (secs) => { for (let i = 0; i < secs * 10; i++) { clock.t += 0.1; if (i % 10 === 0) fix(); S.update(0.1, clock.t); } }, list = (...who) => { G.players = new Map(who.map((q, i) => ['p' + i, q])); }, on = () => [watches.size, !!G.pose.fix, G.pose.err];
  try {
    S.init({ G, View: { screenAngle: () => 90, rot: false } }); const start = async () => { const p = S.prep({ gps: true }); await new Promise((r) => setTimeout(r, 5)); fix(); await p; }; await start(); go(30); assert.deepEqual(on(), [1, true, ''], 'the lobby needs it');
    G.phase = 'countdown'; list(ME, BOT); go(4); assert.deepEqual(on(), [1, true, ''], 'the match is laid out by it'); G.phase = 'play'; go(10); assert.deepEqual(on(), [0, false, ''], 'it rests, and nobody is told of a fault'); go(60); assert.equal(ids, 1);
    assert.deepEqual([G.pose.last.lat, G.pose.last.acc], [10, 47], 'where that was is kept, for the origin of the next match');
    watches.clear(); list(ME, BOT, SAM); go(0.05); assert.ok(G.pose.last && !G.pose.fix); S.update(0.1, clock.t); fix(); go(0.1); assert.deepEqual(on(), [1, true, ''], 'a friend comes in'); assert.equal(G.pose.last, null, 'there is a new one'); go(60); assert.deepEqual(on(), [1, true, '']);
    list(ME, BOT); go(10); assert.equal(watches.size, 0, 'he is gone'); G.phase = 'end'; go(0.2); assert.equal(watches.size, 1, 'the next match'); G.phase = 'countdown'; go(4); assert.deepEqual(on(), [1, true, '']);
    acc = 5; G.phase = 'play'; go(40); assert.deepEqual(on(), [1, true, ''], 'good enough to walk among the bots by'); acc = 40; go(20); assert.equal(watches.size, 0); assert.ok(G.pose.last); S.stop(); assert.equal(watches.size, 0); S.update(0.1, clock.t); assert.equal(watches.size, 0);
    for (const [role, mode, who] of [['guest', 'ffa', [ME, BOT]], ['host', 'zone', [ME, BOT]], ['host', 'ffa', [BOT]], ['host', 'team', [ME, BOT, { ...SAM, away: true }]]]) { G.phase = 'lobby'; G.role = role; G.set = { mode }; acc = 17; await start(); go(30); G.phase = 'play'; list(...who); go(40); assert.deepEqual(on(), [1, true, ''], role + ' ' + mode + ' ' + who.length); S.stop(); }
  } finally { S.stop(); [globalThis.window, globalThis.document] = was; if (was[2]) Object.defineProperty(globalThis, 'navigator', was[2]); }
});
