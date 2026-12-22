// Low light (SPEC 13.13): when is the camera picture too dark for the person detector?
import test from 'node:test';
import assert from 'node:assert/strict';
import { darkStep, meanLuma, Vision } from '../../src/client/vision.js';

const run = (samples, st = { dark: false, run: 0 }) => samples.map((l) => darkStep(st, l).dark);

test('dark after two dim samples in a row, light again with the first bright one', () => {
  assert.deepEqual(run([120, 20, 20, 20, 60, 20]), [false, false, true, true, false, false]);
});

test('one dim sample between bright ones is not "dark" (a hand over the lens for a moment)', () => {
  assert.deepEqual(run([120, 10, 120, 10, 120]), [false, false, false, false, false]);
});

test('between the two limits the answer stays what it was, so it does not flicker', () => {
  assert.deepEqual(run([20, 20, 45, 40, 45, 50]), [false, true, true, true, true, true], 'dark stays dark at 45');
  assert.deepEqual(run([120, 45, 45, 45]), [false, false, false, false], 'light stays light at 45');
  assert.deepEqual(run([20, 45, 20]), [false, false, false], 'a sample in between starts the count again');
});

test('a sample that is not a number teaches nothing', () => {
  const st = { dark: false, run: 0 };
  for (const junk of [NaN, undefined, null, -1]) darkStep(st, junk === null ? NaN : junk);
  assert.deepEqual(st, { dark: false, run: 0 });
  darkStep(st, 10); darkStep(st, NaN); darkStep(st, 10);
  assert.equal(st.dark, true, 'a missing sample does not break a run of dim ones');
});

test('meanLuma: black, white, and green counts more than blue', () => {
  const px = (r, g, b, n = 4) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([r, g, b, 255], i * 4); return d; };
  assert.equal(meanLuma(px(0, 0, 0)), 0);
  assert.ok(Math.abs(meanLuma(px(255, 255, 255)) - 255) < 1e-6);
  assert.ok(meanLuma(px(0, 255, 0)) > 150 && meanLuma(px(0, 0, 255)) < 30);
  assert.ok(Number.isNaN(meanLuma(new Uint8ClampedArray(0))));
});

test('a detector that is not running never says "dark"', () => {
  assert.equal(Vision.dark, false); assert.equal(Vision.luma, null);
  Vision.stop();
  assert.equal(Vision.dark, false); assert.equal(Vision.luma, null);
});
