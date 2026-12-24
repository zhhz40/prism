// Real cover: how old is the camera picture? Read off from the picture and the turning of the phone (src/room/delay.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDelay, columns, COLS, LAGS, LAG_STEP } from '../../src/room/delay.js';

let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;
/** Brightness by direction, 0.1 degrees a step: walls, doors, lamps. */
const world = new Float32Array(3600); { let v = 120, until = 0; for (let i = 0; i < 3600; i++) { if (i >= until) { v = 40 + rnd() * 180; until = i + 15 + rnd() * 120; } world[i] = v + 12 * Math.sin(i / 9); } }
const bright = (deg) => world[((Math.round(deg * 10) % 3600) + 3600) % 3600];
/** A phone turned by hand, a camera whose picture is `lag` s old, sensors with a little noise. -> what the estimator says */
function film({ lag, secs = 3, noise = 3, yaw, fov = 66, rate = 15 }) {
  const D = makeDelay(), prof = new Float32Array(COLS), yaws = new Float32Array(LAGS), t2 = Math.tan(fov * Math.PI / 360);
  for (let t = 0.3; t < 0.3 + secs; t += (1 / rate) * (0.8 + rnd() * 0.4)) {
    const c = yaw(t - lag); for (let i = 0; i < COLS; i++) prof[i] = bright(c + Math.atan((2 * (i + 0.5) / COLS - 1) * t2) * 180 / Math.PI) + gauss() * noise;
    for (let k = 0; k < LAGS; k++) yaws[k] = yaw(t - k * LAG_STEP) + gauss() * 0.03; D.feed(prof, t, yaws);
  }
  return D.result();
}
const sweep = (t) => 40 * Math.sin(t * 2.1) + 12 * Math.sin(t * 5.3 + 1);

test('a camera 40, 80, 120 or 190 ms behind is found to about 10 ms while the phone is swept about', () => {
  for (const lag of [0.04, 0.08, 0.12, 0.19]) { const r = film({ lag, yaw: sweep }); assert.ok(r && r.sure, lag + ' not sure: ' + JSON.stringify(r)); assert.ok(Math.abs(r.lag - lag) < 0.013, lag + ' -> ' + r.lag); }
});
test('a noisy, dark picture and another lens change nothing much', () => {
  const r = film({ lag: 0.1, yaw: sweep, noise: 14, fov: 78 }); assert.ok(r && r.sure && Math.abs(r.lag - 0.1) < 0.02, JSON.stringify(r));
});
test('when it cannot be told it says so: standing still, turning at an even speed, a blank wall', () => {
  for (const [n, o] of [['still', { yaw: () => 20 }], ['even', { yaw: (t) => t * 40 }]]) { const r = film({ lag: 0.1, ...o }); assert.ok(!r || !r.sure, n + ' ' + JSON.stringify(r)); }
  const D = makeDelay(), p = new Float32Array(COLS).fill(90), y = new Float32Array(LAGS); for (let t = 0; t < 3; t += 0.066) { for (let k = 0; k < LAGS; k++) y[k] = sweep(t - k * LAG_STEP); D.feed(p, t, y); } assert.ok(!D.result() || !D.result().sure);
});
test('a picture that has nothing to do with the turning (somebody walks past) is not believed', () => {
  const r = film({ lag: 0.1, yaw: (t) => sweep(t), secs: 0.5 }); assert.ok(!r || !r.sure, 'too little to go by: ' + JSON.stringify(r));
  const D = makeDelay(), p = new Float32Array(COLS), y = new Float32Array(LAGS); for (let t = 0; t < 3; t += 0.066) { for (let i = 0; i < COLS; i++) p[i] = bright(200 * Math.sin(t * 1.3) + i); for (let k = 0; k < LAGS; k++) y[k] = sweep(t - k * LAG_STEP); D.feed(p, t, y); } assert.ok(!D.result() || !D.result().sure);
});
test('columns: the brightness of each column of a small colour picture', () => {
  const w = COLS, h = 4, px = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.fill(x * 2, (y * w + x) * 4, (y * w + x) * 4 + 4);
  const o = columns(px, w, h, new Float32Array(COLS)); assert.ok(Math.abs(o[10] - 20) < 0.5 && Math.abs(o[90] - 180) < 0.5, o[10] + ' ' + o[90]);
});
