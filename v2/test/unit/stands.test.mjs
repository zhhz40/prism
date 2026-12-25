// Who stands where the camera is pointed (src/client/stands.js): the sums behind OUT (SPEC 13.10). Pure, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { heldOf, apart, SURE, IN } from '../../src/client/stands.js';
import { matchOf } from '../../src/client/sights.js';

/** The sum of sights.js, the same one that chooses between two who are in. */
const FIT = [0, 0], fitOf = (me, yaw, p, away, floor) => { matchOf(me, yaw, p, away, 0, FIT, floor); return FIT[0]; };
const me = { x: 0, z: 0, acc: 4 }, at = (x, z, acc = 4) => ({ x, z, acc });

test('GPS and compass: whoever stands that way, that far away, fits best; without a place nobody fits better than another', () => {
  const ahead = fitOf(me, 0, at(0, -20), 20), side = fitOf(me, 0, at(20, 0), 20), further = fitOf(me, 0, at(0, -60), 20);
  assert.ok(ahead > side + SURE && ahead > further + SURE, [ahead, side, further].join(' '));
  assert.equal(fitOf(me, 0, at(null, null, null), 20), fitOf(me, 0, at(20, 0, 999), 20), 'no fix, or a useless one: it says nothing');
  assert.equal(fitOf(null, 0, at(0, -20), 20), fitOf(null, 0, at(20, 0), 20), 'nor without mine');
  assert.equal(fitOf(me, null, at(0, -20), 20), fitOf(me, null, at(20, 0), 20), 'nor without a compass');
  assert.ok(fitOf(me, 0, at(0, -4, 15), 4, 25) - fitOf(me, 0, at(4, 0, 15), 4, 25) < IN, 'in a room GPS does not tell two people apart, however good it says it is');
});

test('what the camera had a moment ago: the same place, the same person; a body width beside it, somebody else', () => {
  const held = (secs, moved, away = 5) => heldOf(secs, moved, away, false, false);
  assert.ok(held(0.12, 0) > SURE && held(0.12, 0.3) > SURE);
  assert.ok(held(0.12, 1) < -IN, 'nobody steps a metre aside between two looks');
  assert.ok(held(2, 0) > SURE && held(10, 0) > SURE, 'I looked away: whoever is out mostly stands where they were');
  assert.ok(Math.abs(held(60, 0)) < 0.3 && Math.abs(held(30, 5)) < 0.1, 'long after it says nothing');
  assert.ok(held(0.12, 1, 60) > 0, '60 m away a metre is less than a degree: that much a hand trembles');
  assert.ok(heldOf(0.12, 1, 5, true, false) > SURE, 'the detector never lost them: still them, wherever they ran');
  assert.ok(heldOf(0.12, 0.3, 5, false, true) < -IN, 'the detector says that it is another person');
  for (let s = 0.05; s < 60; s *= 1.6) for (let m = 0; m < 6; m += 0.1) assert.ok(held(s, m + 0.1) <= held(s, m) + 1e-9 && Number.isFinite(held(s, m)), s + ' s, ' + m + ' m');
});

test('how far two directions are apart in metres', () => {
  assert.ok(Math.abs(apart(10, 10 + 180 / Math.PI * 0.1, 7) - 0.7) < 0.01);
  assert.ok(Math.abs(apart(359, 1, 10) - 0.349) < 0.01, 'across north');
});
