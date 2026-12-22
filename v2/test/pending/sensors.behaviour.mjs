// Sensors (SPEC 6.6, 4.6): the orientation maths on its own, then the module against a fake phone.
//   node --test test/unit/sensors.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sensors, createSensors, deviceMatrix, cameraPose, topEdgeHeading, ease, trackFix } from '../../src/client/sensors.js';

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

/* ------------------------------------------------------------------ the module on a fake phone --------------- */

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const freshPose = () => ({ ok: false, yaw: 0, pitch: 0, fix: null, acc: 999, heading: null, camera: false, seen: null, anchor: true, err: '' });

/** A phone that is not there: window, document and navigator as Sensors uses them, with every call recorded.
 *  o: { ios, motionAnswer, secure, touch, cam: 'ok'|'denied'|'none'|'busy'|'unsupported'|'frontOnly'|'pending', geoState, noMotionApi, audioSession, gyro,
 *       angle, blocked: [features the embedding page forbids] } */
function fakePhone(t, o = {}) {
  const calls = [], listeners = new Map(), docListeners = new Map(), busListeners = new Map();
  const on = (map) => (type, fn) => { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); };
  const off = (map) => (type, fn) => { if (map.has(type)) map.get(type).delete(fn); };
  const count = (type) => (listeners.get(type) ? listeners.get(type).size : 0);
  const phone = { calls, now: 100, angle: o.angle == null ? 90 : o.angle, rot: 0, streams: [], watches: new Map(), nextWatch: 1, pendingCam: [], geoState: o.geoState || 'prompt', count };

  function Orientation() {}
  if (o.ios) Orientation.requestPermission = () => { calls.push('motion?'); return o.motionAnswer === 'throw' ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve(o.motionAnswer || 'granted'); };
  const win = { isSecureContext: o.secure !== false, addEventListener: on(listeners), removeEventListener: off(listeners) };
  if (!o.noMotionApi) win.DeviceOrientationEvent = Orientation;
  if (o.touch !== false) win.ontouchstart = null;
  const doc = { hidden: false, addEventListener: on(docListeners), createElement: () => ({ getContext: () => ({ setTransform() {}, drawImage() {} }), width: 0, height: 0 }) };
  if (o.blocked) doc.featurePolicy = { allowsFeature: (f) => !o.blocked.includes(f) };

  function makeStream(facing) {
    const ended = new Set();
    const track = { readyState: 'live', facing, stop() { this.readyState = 'ended'; calls.push('track.stop'); }, addEventListener(type, fn) { if (type === 'ended') ended.add(fn); }, removeEventListener(type, fn) { ended.delete(fn); } };
    const stream = { track, getTracks: () => [track], getVideoTracks: () => [track], cut() { track.readyState = 'ended'; for (const fn of [...ended]) fn({ target: track }); } };
    phone.streams.push(stream);
    return stream;
  }
  const fail = (name) => Promise.reject(Object.assign(new Error(name), { name }));
  const media = {
    getUserMedia(c) {
      const rear = !!(c.video && c.video.facingMode);
      calls.push(rear ? 'camera(rear)' : 'camera(any)');
      const mode = typeof phone.cam === 'string' ? phone.cam : (o.cam || 'ok');
      if (mode === 'denied') return fail('NotAllowedError');
      if (mode === 'none') return fail('NotFoundError');
      if (mode === 'busy') return fail('NotReadableError');
      if (mode === 'unsupported') return fail('NotSupportedError');
      if (mode === 'frontOnly') return rear ? fail('OverconstrainedError') : Promise.resolve(makeStream('user'));
      if (mode === 'pending') return new Promise((res) => phone.pendingCam.push(() => res(makeStream('environment'))));
      return Promise.resolve(makeStream('environment'));
    },
  };
  const geo = {
    watchPosition(ok, err, opt) { calls.push('gps.watch'); const id = phone.nextWatch++; phone.watches.set(id, { ok, err, opt }); return id; },
    clearWatch(id) { calls.push('gps.clear'); phone.watches.delete(id); },
  };
  const nav = { maxTouchPoints: o.touch === false ? 0 : 5, geolocation: o.noGeo ? undefined : geo, permissions: { query: async () => ({ get state() { return phone.geoState; }, addEventListener(type, fn) { phone.geoChange = fn; } }) } };
  if (o.secure !== false && !o.noMedia) nav.mediaDevices = media;
  if (o.audioSession) nav.audioSession = { type: 'auto' };

  const video = { srcObject: null, muted: false, playsInline: false, paused: false, readyState: 4, videoWidth: 1280, videoHeight: 720, attrs: {}, plays: 0, setAttribute(k, v) { this.attrs[k] = v; }, play() { this.plays++; this.paused = false; return Promise.resolve(); } };
  const G = { pose: freshPose(), cfg: { gyro: !!o.gyro }, role: null, phase: 'home', set: { hit: 'both' }, players: new Map() };
  const bus = { on: on(busListeners), emit(name, p) { for (const fn of busListeners.get(name) || []) fn(p); } };
  const ctx = { G, bus, View: { get rot() { return phone.rot; }, screenAngle: () => phone.angle }, dom: { cam: video }, mods: {}, query: new URLSearchParams('') };

  const saved = { window: globalThis.window, document: globalThis.document, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  globalThis.window = win; globalThis.document = doc;
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  t.after(() => {
    if (saved.window === undefined) delete globalThis.window; else globalThis.window = saved.window;
    if (saved.document === undefined) delete globalThis.document; else globalThis.document = saved.document;
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator); else delete globalThis.navigator;
  });

  const sensors = createSensors({ now: () => phone.now });
  Object.assign(phone, { win, doc, nav, video, G, bus, ctx, sensors, pose: G.pose,
    /** One sensor event. kind: 'abs' (deviceorientationabsolute), 'rel' (deviceorientation), 'ios' (with a compass). */
    turn(kind, a, extra = {}) {
      const type = kind === 'abs' ? 'deviceorientationabsolute' : 'deviceorientation';
      for (const fn of [...(listeners.get(type) || [])]) fn({ type, absolute: kind === 'abs', alpha: a.alpha, beta: a.beta, gamma: a.gamma, ...extra });
    },
    /** Frames: the clock moves on and update() runs, 60 times a second. */
    run(seconds, each) {
      for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { phone.now += 1 / 60; if (each) each(i); sensors.update(1 / 60, phone.now); }
    },
    fix(lat, lon, accuracy) { for (const w of [...phone.watches.values()]) w.ok({ coords: { latitude: lat, longitude: lon, accuracy }, timestamp: Date.now() }); },
    gpsError(code) { for (const w of [...phone.watches.values()]) w.err({ code, message: 'x' }); },
    show(hidden) { doc.hidden = hidden; for (const fn of docListeners.get('visibilitychange') || []) fn(); },
    click() { for (const fn of [...(listeners.get('click') || [])]) { listeners.get('click').delete(fn); fn({ type: 'click' }); } },
  });
  sensors.init(ctx);
  return phone;
}
/** prep() with the sensors answering the way a working phone does. */
async function prepLive(ph, want, look = { yaw: 0, pitch: 0, roll: 0 }) {
  const p = ph.sensors.prep(want);
  await settle();
  if (want.motion) ph.turn('abs', anglesFor(look.yaw, look.pitch, look.roll, ph.angle));
  await settle();
  if (want.gps && ph.watches.size) ph.fix(52.5, 13.4, 5);
  return p;
}

test('SPEC 6.6 surface; without a browser nothing throws and nothing is on', async () => {
  for (const s of [Sensors, createSensors()]) {
    assert.deepEqual(Object.keys(s).sort(), ['init', 'prep', 'stop', 'support', 'update']);
    assert.deepEqual(s.support(), { secure: false, camera: false, motion: false, gps: false, embedded: false });
  }
  const s = createSensors(), G = { pose: freshPose(), cfg: {}, players: new Map() };
  assert.doesNotThrow(() => { s.update(0.016, 1); s.stop(); });
  const before = await s.prep({ camera: true, motion: true, gps: true });
  assert.equal(before.camera || before.motion || before.gps, false); assert.equal(before.errors.length, 1); assert.equal(typeof before.errors[0], 'string');
  s.init({ G });
  const r = await s.prep({ camera: true, motion: true, gps: true });
  assert.deepEqual([r.camera, r.motion, r.gps, r.errors.length], [false, false, false, 1]);
  s.update(0.016, 2); s.stop();
  assert.deepEqual(G.pose, { ok: false, yaw: 0, pitch: 0, roll: 0, fix: null, acc: 999, heading: null, camera: false, seen: null, anchor: true, err: '' }, 'G.pose has exactly the SPEC 4.6 fields');
  assert.deepEqual(Object.keys(G), ['pose', 'cfg', 'players'], 'nothing else in G is written');
});

test('prep: iOS is asked for motion first and inside the tap, then the camera, then location', async (t) => {
  const ph = fakePhone(t, { ios: true, audioSession: true });
  assert.deepEqual(ph.sensors.support(), { secure: true, camera: true, motion: true, gps: true, embedded: false });
  const p = ph.sensors.prep({ camera: true, motion: true, gps: true });
  assert.deepEqual(ph.calls, ['motion?'], 'the motion question went out before prep() gave control back, and nothing else did');
  await settle();
  assert.equal(ph.count('deviceorientation'), 1); assert.equal(ph.count('deviceorientationabsolute'), 1);
  assert.deepEqual(ph.calls, ['motion?', 'camera(rear)', 'gps.watch'], 'motion, then the camera, then location');
  let done = false; p.then(() => { done = true; });
  ph.turn('ios', anglesFor(0, 0, 0, 90), { webkitCompassHeading: 270, webkitCompassAccuracy: 10 });
  await settle();
  assert.equal(done, false, 'the phone is still asking about location');
  ph.fix(52.5, 13.4, 6);
  const r = await p;
  assert.deepEqual(r, { camera: true, motion: true, gps: true, errors: [] });
  assert.equal(ph.video.srcObject, ph.streams[0]); assert.equal(ph.video.muted, true); assert.equal(ph.video.playsInline, true);
  assert.ok('playsinline' in ph.video.attrs && 'muted' in ph.video.attrs); assert.equal(ph.video.plays, 1);
  assert.equal(ph.nav.audioSession.type, 'playback', 'v1: the iPhone keeps the game sound in playback mode');
  assert.deepEqual(ph.watches.get(1).opt, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
  const g = ph.pose;
  assert.equal(g.ok, true); assert.equal(g.camera, true); assert.equal(g.anchor, false); assert.equal(g.acc, 6); assert.equal(g.err, ''); assert.equal(g.seen, null);
  assert.deepEqual(g.fix, { lat: 52.5, lon: 13.4, acc: 6, t: ph.now });
  nearAngle(g.yaw, 0, 0.01, 'yaw'); nearAngle(g.heading, 0, 0.01, 'heading'); near(g.pitch, 0, 0.01, 'pitch'); near(g.roll, 0, 0.01, 'roll');
  // a second prep while everything runs asks for nothing again
  ph.calls.length = 0;
  assert.deepEqual(await ph.sensors.prep({ camera: true, motion: true, gps: true }), { camera: true, motion: true, gps: true, errors: [] });
  assert.deepEqual(ph.calls, []);
});

test('prep: each refusal has its own readable line, and prep never throws', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** A silent phone is given a moment to send its first reading before prep() answers. */
  const silent = async (p) => { await settle(); t.mock.timers.tick(1600); await settle(); return p; };
  const ph = fakePhone(t, { ios: true, motionAnswer: 'denied', cam: 'denied' });
  const p = ph.sensors.prep({ camera: true, motion: true, gps: true });
  await settle(); ph.gpsError(1);
  const r = await silent(p);
  assert.deepEqual([r.camera, r.motion, r.gps], [false, false, false]);
  assert.equal(r.errors.length, 3);
  assert.match(r.errors[0], /^Camera access was refused\./); assert.match(r.errors[1], /^Motion sensor access was refused\./); assert.match(r.errors[2], /^Location access was refused\./);
  assert.equal(ph.watches.size, 0, 'a refused watch is cleared');
  assert.equal(ph.pose.err, r.errors[0], 'pose.err shows the first problem, in the same words');
  assert.deepEqual([ph.pose.ok, ph.pose.camera, ph.pose.anchor], [false, false, true]);
  // the next tap asks again
  ph.calls.length = 0;
  const again = ph.sensors.prep({ camera: false, motion: true, gps: false });
  assert.deepEqual(ph.calls, ['motion?']);
  assert.deepEqual((await silent(again)).errors, ['Motion sensor access was refused. Try again, or quit the browser and reopen the link.']);

  const thrown = fakePhone(t, { ios: true, motionAnswer: 'throw', cam: 'busy' });   // asked outside a tap: iOS rejects
  const r2 = await silent(thrown.sensors.prep({ camera: true, motion: true, gps: false }));
  assert.deepEqual([r2.camera, r2.motion, r2.gps], [false, false, false]);
  assert.match(r2.errors.join('|'), /The camera could not be started\..*\|Motion sensor access was refused\./);

  const shrug = fakePhone(t, { ios: true, motionAnswer: 'prompt' });               // Chrome: the question was waved away
  const r4 = await silent(shrug.sensors.prep({ camera: false, motion: true, gps: false }));
  assert.deepEqual(r4, { camera: false, motion: false, gps: false, errors: ['Motion sensor access was refused. Try again, or quit the browser and reopen the link.'] });

  const bare = fakePhone(t, { cam: 'none', noGeo: true, noMotionApi: true });
  const r3 = await bare.sensors.prep({ camera: true, motion: true, gps: true });
  assert.deepEqual(r3.errors, ['No camera was found on this device.', 'No motion sensors were found on this device.', 'This browser cannot share its location.']);
  assert.deepEqual(bare.calls, ['camera(rear)', 'camera(any)'], 'v1: no rear camera -> any camera is tried');
});

test('prep: readings count, whatever the answer to the question was', async (t) => {
  // Chromium answers 'denied' or 'prompt' in some embeddings and test rigs, and the readings arrive all the same.
  for (const motionAnswer of ['denied', 'prompt', 'throw']) {
    const ph = fakePhone(t, { ios: true, motionAnswer });
    const p = ph.sensors.prep({ camera: true, motion: true, gps: false });
    await settle();
    assert.deepEqual(ph.calls, ['motion?', 'camera(rear)'], 'asked first, then the camera');
    ph.turn('rel', anglesFor(40, 5, 0, 90));
    assert.deepEqual(await p, { camera: true, motion: true, gps: false, errors: [] }, motionAnswer);
    ph.run(0.1);
    assert.deepEqual([ph.pose.ok, ph.pose.err], [true, '']); nearAngle(ph.pose.yaw, 40, 0.01, 'yaw');
    // once readings flow the phone is not asked again
    ph.calls.length = 0;
    await ph.sensors.prep({ camera: true, motion: true, gps: false });
    assert.deepEqual(ph.calls, []);
  }
});

test('prep on a page without https: one clear line, nothing is asked', async (t) => {
  const ph = fakePhone(t, { secure: false, ios: true });
  assert.deepEqual(ph.sensors.support(), { secure: false, camera: false, motion: true, gps: true, embedded: false });
  const r = await ph.sensors.prep({ camera: true, motion: true, gps: true });
  assert.deepEqual([r.camera, r.motion, r.gps], [false, false, false]);
  assert.equal(r.errors.length, 1); assert.match(r.errors[0], /https/);
  assert.deepEqual(ph.calls, []); assert.equal(ph.count('deviceorientation'), 0);
  assert.equal(ph.pose.err, r.errors[0]);
});

test('inside a viewer that forbids the sensors: not offered, and one clear line if asked anyway', async (t) => {
  const ph = fakePhone(t, { ios: true, blocked: ['camera', 'geolocation', 'accelerometer', 'gyroscope', 'magnetometer'] });
  assert.deepEqual(ph.sensors.support(), { secure: true, camera: false, motion: false, gps: false, embedded: false });
  const r = await ph.sensors.prep({ camera: true, motion: true, gps: true });
  assert.deepEqual(r, { camera: false, motion: false, gps: false, errors: ['This viewer does not share the camera, motion sensors or location. Open the game in a browser.'] });
  assert.deepEqual(ph.calls, [], 'nothing is asked: the answer is known'); assert.equal(ph.count('deviceorientation'), 0);
  assert.equal(ph.pose.err, r.errors[0]);

  const part = fakePhone(t, { blocked: ['camera'] });                     // only the camera is held back
  assert.deepEqual(part.sensors.support(), { secure: true, camera: false, motion: true, gps: true, embedded: false });
  const p = part.sensors.prep({ camera: true, motion: true, gps: true });
  await settle(); part.turn('abs', anglesFor(0, 0, 0, 90)); await settle(); part.fix(52.5, 13.4, 5);
  assert.deepEqual(await p, { camera: false, motion: true, gps: true, errors: ['This viewer does not share the camera, motion sensors or location. Open the game in a browser.'] });
  assert.deepEqual(part.calls, ['gps.watch']);

  const shell = fakePhone(t, { cam: 'unsupported' });                     // a browser shell that cannot show the camera question
  const r3 = await shell.sensors.prep({ camera: true, motion: false, gps: false });
  assert.deepEqual(r3.errors, ['This viewer does not share the camera, motion sensors or location. Open the game in a browser.']);
});

test('prep: a phone whose motion sensors never answer is told so after a short wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ph = fakePhone(t, {});
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle();
  ph.turn('rel', { alpha: null, beta: null, gamma: null });                // what a desktop browser sends
  let done = false; p.then(() => { done = true; });
  t.mock.timers.tick(1400); await settle(); assert.equal(done, false);
  t.mock.timers.tick(200); await settle();
  const r = await p;
  assert.deepEqual(r, { camera: false, motion: false, gps: false, errors: ['No motion sensors were found on this device.'] });
  assert.equal(ph.pose.ok, false);
  ph.turn('rel', anglesFor(10, 0, 0, 90));                                   // slow to wake: it still counts when it arrives
  ph.run(0.1);
  assert.equal(ph.pose.ok, true); assert.equal(ph.pose.err, '');
  assert.equal(ph.sensors.support().motion, true);
});

test('support: a desktop has the motion event but no sensor', (t) => {
  const ph = fakePhone(t, { touch: false });
  assert.deepEqual(ph.sensors.support(), { secure: true, camera: true, motion: false, gps: true, embedded: false });
});

test('Android: north-referenced events drive the pose; the relative stream is ignored while they flow', async (t) => {
  const ph = fakePhone(t, {});
  const feed = (yaw, pitch = 0, roll = 0) => { const a = anglesFor(yaw, pitch, roll, 90); ph.turn('abs', a); ph.turn('rel', { ...a, alpha: (a.alpha + 37) % 360 }); };
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle(); feed(0);
  assert.deepEqual(await p, { camera: false, motion: true, gps: false, errors: [] });
  for (const [yaw, pitch, roll] of [[0, 0, 0], [90, 0, 0], [200, 0, 0], [0, -30, 0], [0, 30, 0], [0, 0, 20], [300, 10, -15]]) {
    ph.run(0.4, () => feed(yaw, pitch, roll));
    isPose(ph.pose, yaw, pitch, roll, `abs ${yaw}/${pitch}/${roll}`, 0.2);
    nearAngle(ph.pose.heading, yaw, 0.01, 'heading is the raw compass direction');
    assert.equal(ph.pose.ok, true);
  }
});

test('Android: when the north-referenced stream stops, the other one carries on from the same direction', async (t) => {
  const ph = fakePhone(t, {});
  const abs = (yaw) => ph.turn('abs', anglesFor(yaw, 0, 0, 90));
  const rel = (yaw) => { const a = anglesFor(yaw, 0, 0, 90); ph.turn('rel', { ...a, alpha: (a.alpha + 37) % 360 }); };
  await prepLive(ph, { motion: true }, { yaw: 50, pitch: 0, roll: 0 });
  ph.run(0.5, () => { abs(50); rel(50); });
  nearAngle(ph.pose.yaw, 50, 0.1, 'both streams');
  // a still phone: Chrome sends nothing at all for minutes. The pose and its heading stay.
  ph.run(30);
  assert.equal(ph.pose.ok, true); nearAngle(ph.pose.yaw, 50, 0.1, 'still phone'); nearAngle(ph.pose.heading, 50, 0.1, 'still phone heading');
  // only the relative stream moves on (the compass one died): no 37 degree jump, and the turn is followed
  ph.run(0.5, () => rel(50));
  nearAngle(ph.pose.yaw, 50, 0.2, 'hand-over without a jump'); nearAngle(ph.pose.heading, 50, 0.2, 'still vouched for: the phone has not turned');
  ph.run(1, () => rel(51));
  nearAngle(ph.pose.yaw, 51, 0.2, 'follows');
  assert.notEqual(ph.pose.heading, null, 'one degree is within what a quiet compass allows');
  ph.run(1, () => rel(120));
  nearAngle(ph.pose.yaw, 120, 0.2, 'follows the turn');
  assert.equal(ph.pose.heading, null, 'v1 myHeading: turned without a compass for more than 4 s -> no heading any more');
  assert.equal(ph.pose.ok, true);
  ph.run(0.3, () => { abs(120); rel(120); });
  nearAngle(ph.pose.heading, 120, 0.1, 'compass back');
});

test('relative orientation only: yaw is published (relative), heading is null', async (t) => {
  const ph = fakePhone(t, {});
  const rel = (yaw, pitch = 0) => ph.turn('rel', anglesFor(yaw, pitch, 0, 90));
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle(); rel(123);
  assert.equal((await p).motion, true);
  ph.run(0.3, () => rel(123));
  const zero = ph.pose.yaw;
  ph.run(0.4, () => rel(213, 25));
  nearAngle(ph.pose.yaw - zero, 90, 0.2, 'turning right 90 adds 90'); near(ph.pose.pitch, 25, 0.2, 'pitch');
  assert.equal(ph.pose.heading, null); assert.equal(ph.pose.ok, true);
});

test('iOS: the compass of the top edge anchors north (v1 S.off), in landscape and after standing the phone up', async (t) => {
  const ph = fakePhone(t, { ios: true });
  const ZERO = 143;                                                         // alpha's arbitrary zero on this phone today
  /** What an iPhone sends: alpha from its own zero, the compass heading of its top edge. */
  const ios = (yaw, pitch, roll, extra) => {
    const a = anglesFor(yaw, pitch, roll, ph.angle), top = topEdgeHeading(a.alpha, a.beta);
    ph.turn('ios', { ...a, alpha: (a.alpha + ZERO) % 360 }, { webkitCompassHeading: top == null ? 0 : top, webkitCompassAccuracy: 15, ...extra });
  };
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle(); ios(0, 0, 0);
  assert.equal((await p).motion, true);
  for (const [yaw, pitch, roll] of [[0, 0, 0], [90, 0, 0], [200, -20, 0], [10, 30, 15]]) {
    ph.run(0.5, () => ios(yaw, pitch, roll));
    isPose(ph.pose, yaw, pitch, roll, `ios landscape ${yaw}/${pitch}/${roll}`, 0.3);
    nearAngle(ph.pose.heading, yaw, 0.3, 'heading');
  }
  // Portrait and upright: the top edge points at the sky, the compass says nothing useful (0 here) — the gyro carries north.
  ph.angle = 0;
  for (const yaw of [10, 100, 250]) {
    ph.run(0.5, () => ios(yaw, 0, 0));
    isPose(ph.pose, yaw, 0, 0, 'ios portrait upright ' + yaw, 0.3);
    assert.notEqual(ph.pose.heading, null);
  }
  // An uncalibrated compass (accuracy -1) is not followed: the phone turns 40 degrees, the bogus heading claims none.
  ph.angle = 90;
  ph.run(0.5, () => ios(40, 0, 0));
  ph.run(0.5, () => { const a = anglesFor(80, 0, 0, 90); ph.turn('ios', { ...a, alpha: (a.alpha + ZERO) % 360 }, { webkitCompassHeading: 310, webkitCompassAccuracy: -1 }); });
  nearAngle(ph.pose.yaw, 80, 0.3, 'gyro only');
  // The compass lags a fast turn (here it reports the heading of 0.3 s ago): the pose must not be dragged back.
  let worst = 0;
  const history = [];
  ph.run(1, (i) => {
    const yaw = 80 + i * 2;                                                  // 120 degrees a second
    history.push(yaw);
    const a = anglesFor(yaw, 0, 0, 90), late = anglesFor(history[Math.max(0, history.length - 19)], 0, 0, 90);
    ph.turn('ios', { ...a, alpha: (a.alpha + ZERO) % 360 }, { webkitCompassHeading: topEdgeHeading(late.alpha, late.beta), webkitCompassAccuracy: 15 });
    if (i > 5) worst = Math.max(worst, Math.abs(wrap(ph.pose.yaw - yaw)));
  });
  assert.ok(worst < 6, 'a lagging compass pulls the aim by less than 6 degrees during a fast turn: ' + worst);
  ph.run(1.5, () => ios(200, 0, 0));
  nearAngle(ph.pose.yaw, 200, 0.5, 'and it settles on the true heading afterwards');
});

test('iOS: a slow compass (half a second behind) does not drag the aim during or after a fast turn', async (t) => {
  const ph = fakePhone(t, { ios: true });
  const ZERO = 211; let heard = 0;                                           // what the compass reports: the heading, low-passed
  const ios = (yaw, dt) => {
    heard += wrap(yaw - heard) * (1 - Math.exp(-dt / 0.5));
    const a = anglesFor(yaw, 0, 0, 90), c = anglesFor(heard, 0, 0, 90);
    ph.turn('ios', { ...a, alpha: (a.alpha + ZERO) % 360 }, { webkitCompassHeading: topEdgeHeading(c.alpha, c.beta), webkitCompassAccuracy: 15 });
  };
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle(); ios(0, 1);
  assert.equal((await p).motion, true);
  ph.run(2, () => ios(0, 1 / 60));
  nearAngle(ph.pose.yaw, 0, 0.2, 'steady start');
  let worst = 0, yaw = 0;
  ph.run(1, () => { yaw += 150 / 60; ios(yaw, 1 / 60); worst = Math.max(worst, Math.abs(wrap(ph.pose.yaw - yaw))); });   // 150 deg/s for a second
  assert.ok(Math.abs(wrap(heard - yaw)) > 50, 'the compass is far behind at the end of the turn: ' + wrap(heard - yaw));
  const during = worst;
  ph.run(3, () => { ios(yaw, 1 / 60); worst = Math.max(worst, Math.abs(wrap(ph.pose.yaw - yaw))); });                     // then the phone is held still
  assert.ok(during < 8, 'aim error while turning under 8 degrees: ' + during);
  assert.ok(worst < 8, 'aim error while the compass catches up under 8 degrees: ' + worst);
  ph.run(3, () => ios(yaw, 1 / 60));
  nearAngle(ph.pose.yaw, yaw, 1, 'settled on the true heading'); nearAngle(ph.pose.heading, yaw, 1, 'heading');
  // a wrong north (started next to a fridge) is corrected within a couple of seconds of holding still
  heard = yaw + 40; ph.run(2.5, () => { heard = yaw + 40; const a = anglesFor(yaw, 0, 0, 90), c = anglesFor(heard, 0, 0, 90); ph.turn('ios', { ...a, alpha: (a.alpha + ZERO) % 360 }, { webkitCompassHeading: topEdgeHeading(c.alpha, c.beta), webkitCompassAccuracy: 15 }); });
  nearAngle(ph.pose.yaw, yaw + 40, 1, 'follows the compass when steady');
});

test('iOS without any compass reading: relative yaw, no heading', async (t) => {
  const ph = fakePhone(t, { ios: true });
  const p = ph.sensors.prep({ camera: false, motion: true, gps: false });
  await settle();
  const send = (yaw) => ph.turn('ios', anglesFor(yaw, 0, 0, 90), { webkitCompassHeading: NaN });
  send(30);
  assert.equal((await p).motion, true);
  ph.run(0.3, () => send(30)); const zero = ph.pose.yaw;
  ph.run(0.3, () => send(75));
  nearAngle(ph.pose.yaw - zero, 45, 0.2, 'relative turn'); assert.equal(ph.pose.heading, null);
});

test('pose smoothing in the frame loop: quick to follow, calm at rest, awake after a pause', async (t) => {
  const ph = fakePhone(t, {});
  const abs = (yaw, pitch = 0, roll = 0) => ph.turn('abs', anglesFor(yaw, pitch, roll, 90));
  await prepLive(ph, { motion: true }, { yaw: 350, pitch: 0, roll: 0 });
  nearAngle(ph.pose.yaw, 350, 1e-6, 'the first reading is taken as it is');
  abs(20, 10, 5);
  let frames = 0;
  while (Math.abs(wrap(ph.pose.yaw - 20)) > 1 && frames < 60) { ph.run(1 / 60); frames++; }
  assert.ok(frames <= 9, 'a 30 degree turn across north is on screen within 9 frames: ' + frames);
  assert.ok(ph.pose.yaw >= 0 && ph.pose.yaw < 360);
  ph.run(0.3);
  isPose(ph.pose, 20, 10, 5, 'settled', 0.05);
  const r = rng(21); let power = 0, n = 0;
  ph.run(2, () => { abs(20 + (r() - 0.5) * 0.3, 10, 5); power += wrap(ph.pose.yaw - 20) ** 2; n++; });
  assert.ok(Math.sqrt(power / n) < 0.06, 'a trembling hand (±0.15 deg) shows as under 0.06 deg rms: ' + Math.sqrt(power / n));
  // the page slept (no frames) while the phone was turned: the next frame is already there
  abs(200, -20, 0);
  ph.now += 5; ph.sensors.update(1 / 60, ph.now);
  isPose(ph.pose, 200, -20, 0, 'after a pause', 1e-6);
});

test('camera: rear camera into #cam, fallbacks, and stop() gives it back', async (t) => {
  const ph = fakePhone(t, { cam: 'frontOnly' });
  const r = await ph.sensors.prep({ camera: true, motion: false, gps: false });
  assert.deepEqual(r, { camera: true, motion: false, gps: false, errors: [] });
  assert.deepEqual(ph.calls, ['camera(rear)', 'camera(any)']);
  assert.equal(ph.pose.camera, true); assert.equal(ph.video.srcObject, ph.streams[0]);
  ph.sensors.stop();
  assert.equal(ph.streams[0].track.readyState, 'ended'); assert.equal(ph.video.srcObject, null);
  assert.deepEqual([ph.pose.camera, ph.pose.err], [false, '']);
});

test('camera: stop() while the phone is still asking releases the stream the moment it arrives', async (t) => {
  const ph = fakePhone(t, { cam: 'pending' });
  const p = ph.sensors.prep({ camera: true, motion: false, gps: false });
  await settle();
  assert.equal(ph.pendingCam.length, 1);
  ph.sensors.stop();
  ph.pendingCam[0]();
  const r = await p;
  assert.equal(r.camera, false);
  assert.equal(ph.streams[0].track.readyState, 'ended', 'the late stream was stopped');
  assert.equal(ph.video.srcObject, null); assert.equal(ph.pose.camera, false);
  // and a new prep right after starts its own request instead of waiting on the cancelled one
  ph.cam = 'ok';
  assert.equal((await ph.sensors.prep({ camera: true, motion: false, gps: false })).camera, true);
  assert.equal(ph.streams[1].track.readyState, 'live');
});

test('camera: taken away mid-match -> pose.camera false with a reason, and it is asked back', async (t) => {
  const ph = fakePhone(t, {});
  await ph.sensors.prep({ camera: true, motion: false, gps: false });
  ph.calls.length = 0;
  ph.cam = 'busy';
  ph.streams[0].cut();
  ph.run(0.05);
  assert.equal(ph.pose.camera, false); assert.deepEqual(ph.calls, ['track.stop', 'camera(rear)'], 'one attempt at once');
  await settle(); ph.run(0.05);
  assert.match(ph.pose.err, /^The camera could not be started\./);
  ph.show(true); ph.show(false);
  assert.deepEqual(ph.calls, ['track.stop', 'camera(rear)'], 'not hammered: the next attempt waits a few seconds');
  ph.now += 4; ph.cam = 'ok';
  ph.show(true); ph.show(false);
  await settle(); ph.run(0.05);
  assert.equal(ph.pose.camera, true); assert.equal(ph.pose.err, ''); assert.equal(ph.video.srcObject, ph.streams[1]);
  // v1: back from another app the picture can be frozen
  ph.video.paused = true; const plays = ph.video.plays;
  ph.show(true); ph.show(false);
  assert.equal(ph.video.plays, plays + 1);
  // after stop() nothing is revived
  ph.sensors.stop(); ph.calls.length = 0; ph.now += 10;
  ph.show(true); ph.show(false);
  assert.deepEqual(ph.calls, []);
});

test('GPS: fixes become pose.fix; coarse ones are refused with v1-style advice; age and anchor', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ph = fakePhone(t, { geoState: 'granted' });
  let r = null;
  ph.sensors.prep({ camera: false, motion: false, gps: true }).then((x) => { r = x; });
  await settle(); t.mock.timers.tick(500); await settle();
  assert.equal(r, null, 'a moment for an early refusal');
  t.mock.timers.tick(200); await settle();
  assert.deepEqual(r, { camera: false, motion: false, gps: true, errors: [] }, 'location allowed before: prep does not wait for the first fix');
  ph.run(0.1);
  assert.deepEqual([ph.pose.fix, ph.pose.anchor, ph.pose.acc, ph.pose.err], [null, true, 999, '']);
  ph.fix(52.5, 13.4, 1500);                                                // "Precise Location" is off
  ph.run(0.1);
  assert.equal(ph.pose.fix, null); assert.equal(ph.pose.anchor, true);
  assert.equal(ph.pose.err, 'Location is too coarse (±1500 m). Turn on Precise Location.');
  ph.fix(52.5, 13.4, 8);
  const at = ph.now;
  ph.run(0.1);
  assert.deepEqual(ph.pose.fix, { lat: 52.5, lon: 13.4, acc: 8, t: at });
  assert.deepEqual([ph.pose.anchor, ph.pose.acc, ph.pose.err], [false, 8, '']);
  ph.fix(52.6, 13.5, 101);                                                 // a coarse one later does not replace the good fix
  ph.run(0.1);
  assert.equal(ph.pose.fix.lat, 52.5); assert.match(ph.pose.err, /^Location is too coarse \(±101 m\)/);
  ph.fix(52.5, 13.4, 1);                                                   // v1: accuracy is never trusted below 3 m
  ph.run(0.1);
  assert.equal(ph.pose.fix.acc, 3); assert.equal(ph.pose.acc, 3); assert.equal(ph.pose.err, '');
  ph.fix(52.5, 13.4, 0);                                                   // v1: a missing accuracy counts as 30 m
  ph.run(0.1);
  assert.equal(ph.pose.acc, 30);
  ph.gpsError(3);                                                          // a timeout while the fix is fresh is not news
  ph.run(11);
  assert.notEqual(ph.pose.fix, null); assert.equal(ph.pose.err, '');
  ph.run(1.2);                                                             // v1 myFix: 12 s
  assert.deepEqual([ph.pose.fix, ph.pose.anchor, ph.pose.acc], [null, true, 999]);
  ph.gpsError(2); ph.run(0.1);
  assert.equal(ph.pose.err, 'No location signal yet. Move into the open.');
  ph.fix(52.5001, 13.4001, 6); ph.run(0.1);
  assert.equal(ph.pose.anchor, false); assert.equal(ph.pose.err, '');
  near(ph.pose.fix.lat, 52.5001, 1e-9, 'a fresh start after the gap');
  ph.sensors.stop();
  assert.equal(ph.watches.size, 0, 'stop() clears the watch');
  assert.deepEqual([ph.pose.fix, ph.pose.anchor, ph.pose.acc, ph.pose.err], [null, true, 999, '']);
});

test('GPS: the published position is smoothed', async (t) => {
  const ph = fakePhone(t, { geoState: 'granted' });
  const p = ph.sensors.prep({ camera: false, motion: false, gps: true });
  await settle(); ph.fix(24.86, 67.01, 6);
  assert.deepEqual(await p, { camera: false, motion: false, gps: true, errors: [] });
  const LAT = 24.86, LON = 67.01, m2lat = 1 / 110540, m2lon = 1 / (111320 * Math.cos(LAT * D)), r = rng(4);
  let raw = 0, out = 0;
  for (let i = 0; i < 120; i++) {
    const ex = (r() + r() + r() - 1.5) * 8, ez = (r() + r() + r() - 1.5) * 8;
    ph.fix(LAT + ez * m2lat, LON + ex * m2lon, 6); ph.run(1);
    raw += ex * ex + ez * ez; out += ((ph.pose.fix.lon - LON) / m2lon) ** 2 + ((ph.pose.fix.lat - LAT) / m2lat) ** 2;
    assert.equal(ph.pose.fix.acc, 6);
  }
  assert.ok(out < raw * 0.5, 'jitter power at least halved: ' + (out / raw));
});

test('GPS: prep waits for the answer to the location question, but not for ever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ph = fakePhone(t, {});
  let done = null;
  ph.sensors.prep({ camera: false, motion: false, gps: true }).then((r) => { done = r; });
  await settle(); assert.equal(done, null, 'the phone is asking');
  ph.gpsError(1); await settle();
  assert.deepEqual(done, { camera: false, motion: false, gps: false, errors: ['Location access was refused. Allow location for this site, then try again.'] });
  assert.equal(ph.pose.err, done.errors[0]);

  const slow = fakePhone(t, {});
  done = null;
  slow.sensors.prep({ camera: false, motion: false, gps: true }).then((r) => { done = r; });
  await settle(); t.mock.timers.tick(5900); await settle(); assert.equal(done, null);
  t.mock.timers.tick(200); await settle();
  assert.deepEqual(done, { camera: false, motion: false, gps: true, errors: [] }, 'still watching: a late fix or refusal shows in G.pose');
  slow.gpsError(1); slow.run(0.1);
  assert.match(slow.pose.err, /^Location access was refused\./);

  const quick = fakePhone(t, {});                                           // the permission change itself ends the wait
  done = null;
  quick.sensors.prep({ camera: false, motion: false, gps: true }).then((r) => { done = r; });
  await settle(); quick.geoState = 'granted'; quick.geoChange(); await settle();
  assert.deepEqual(done, { camera: false, motion: false, gps: true, errors: [] });

  const no = fakePhone(t, {});                                              // ... also when the answer is no and the watch has not said so yet
  done = null;
  no.sensors.prep({ camera: false, motion: false, gps: true }).then((r) => { done = r; });
  await settle(); no.geoState = 'denied'; no.geoChange(); await settle();
  assert.deepEqual(done, { camera: false, motion: false, gps: false, errors: ['Location access was refused. Allow location for this site, then try again.'] });
  assert.equal(no.watches.size, 0);

  const early = fakePhone(t, { geoState: 'granted' });                      // allowed in the browser, switched off in the phone's settings
  done = null;
  early.sensors.prep({ camera: false, motion: false, gps: true }).then((r) => { done = r; });
  await settle(); early.gpsError(1); await settle();
  assert.equal(done.gps, false); assert.match(done.errors[0], /^Location access was refused\./);
});

test('stop(): camera, watch and (without gyro aim) the motion listeners are released, and G.pose says so', async (t) => {
  const ph = fakePhone(t, {});
  const r = await prepLive(ph, { camera: true, motion: true, gps: true }, { yaw: 77, pitch: 5, roll: 0 });
  assert.deepEqual(r, { camera: true, motion: true, gps: true, errors: [] });
  ph.run(0.2);
  assert.deepEqual([ph.pose.ok, ph.pose.camera, ph.pose.anchor], [true, true, false]);
  ph.sensors.stop();
  assert.equal(ph.streams[0].track.readyState, 'ended'); assert.equal(ph.watches.size, 0);
  assert.equal(ph.count('deviceorientation'), 0); assert.equal(ph.count('deviceorientationabsolute'), 0);
  assert.deepEqual({ ...ph.pose, yaw: 0, pitch: 0 }, { ok: false, yaw: 0, pitch: 0, roll: 0, heading: null, fix: null, acc: 999, camera: false, seen: null, anchor: true, err: '' });
  ph.run(0.2);
  assert.equal(ph.pose.ok, false);
  ph.sensors.stop();                                                        // twice is fine
  // and everything can be switched on again
  const again = await prepLive(ph, { camera: true, motion: true, gps: true }, { yaw: 10, pitch: 0, roll: 0 });
  assert.deepEqual(again, { camera: true, motion: true, gps: true, errors: [] });
  assert.equal(ph.streams.length, 2);
});

test('gyro aim (SPEC 6.5): the setting itself keeps the motion sensors on, also after stop()', async (t) => {
  const android = fakePhone(t, { gyro: true });
  assert.equal(android.count('deviceorientation'), 1, 'saved setting: listening from the start where no question is needed');
  android.turn('rel', anglesFor(15, 0, 0, 90)); android.run(0.1);
  assert.equal(android.pose.ok, true);
  await prepLive(android, { camera: true, motion: true, gps: false });
  android.sensors.stop();
  assert.equal(android.count('deviceorientation'), 1, 'stop() leaves the sensors to the gyro aim');
  android.run(0.1); assert.equal(android.pose.ok, true); assert.equal(android.pose.camera, false);
  android.G.cfg.gyro = false; android.bus.emit('cfg', { key: 'gyro', value: false });
  assert.equal(android.count('deviceorientation'), 0);
  android.run(0.1); assert.equal(android.pose.ok, false);

  const ios = fakePhone(t, { ios: true });
  assert.equal(ios.count('deviceorientation'), 0);
  ios.G.cfg.gyro = true; ios.bus.emit('cfg', { key: 'gyro', value: true });
  assert.deepEqual(ios.calls, ['motion?'], 'asked inside the tap on the setting');
  await settle();
  assert.equal(ios.count('deviceorientation'), 1);
  ios.bus.emit('cfg', { key: 'sens', value: 1.2 });
  assert.equal(ios.count('deviceorientation'), 1, 'other settings change nothing');

  const saved = fakePhone(t, { ios: true, gyro: true });
  assert.deepEqual(saved.calls, [], 'iOS: never asked outside a tap');
  saved.click(); assert.deepEqual(saved.calls, ['motion?']); await settle();
  assert.equal(saved.count('deviceorientation'), 1);
  saved.click(); assert.deepEqual(saved.calls, ['motion?'], 'only the first tap asks');

  const real = fakePhone(t, {});                                            // real-world play is on: switching gyro aim off must not blind it
  await prepLive(real, { camera: false, motion: true, gps: false });
  real.bus.emit('cfg', { key: 'gyro', value: false });
  assert.equal(real.count('deviceorientation'), 1);
});

test('person detector: never fetched for practice against drones, and without it seen stays null', async (t) => {
  const ph = fakePhone(t, {});
  ph.G.role = 'solo'; ph.G.phase = 'play';
  await prepLive(ph, { camera: true, motion: true, gps: false });
  ph.run(0.5);
  assert.equal(ph.pose.seen, null);
  ph.G.role = 'guest';                                                      // a real match: the fetch is tried (and fails here: no network in a unit test)
  ph.run(0.1); await settle(20); ph.run(0.1);
  assert.equal(ph.pose.seen, null, 'no detector -> unknown -> location decides the tags');
  assert.equal(ph.pose.camera, true);
});
