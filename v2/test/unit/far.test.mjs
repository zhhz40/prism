// Tagging a friend at 1 m and at 100 m (SPEC 11.2.1): the parts that must work alike at every distance a weapon reaches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { REACH } from '../../src/core/const.js';
import { radarReach, radarStep } from '../../src/hud/hud.js';

test('the radar looks 48 m far, and further only when an opponent it shows stands further away', () => {
  assert.equal(radarReach(0), 48); assert.equal(radarReach(30), 48);
  for (const d of [50, 60, 100, 140]) assert.ok(radarReach(d) > d && radarReach(d) < d * 1.2, d + ' m: inside the rim, ' + radarReach(d));
  assert.equal(radarReach(400), REACH, 'never further than a weapon');
});

test('the radar opens at once and closes slowly: somebody beside me does not slide about with every shot from afar', () => {
  let r = 48; for (let i = 0; i < 30; i++) r = radarStep(r, 100); assert.ok(r > 110, 'open within a second: ' + r);
  let open = r; for (let i = 0; i < 60; i++) open = radarStep(open, 0); assert.ok(open > 0.75 * r, 'two seconds without them: hardly closer, ' + open);
  for (let i = 0; i < 1800; i++) open = radarStep(open, 0); assert.ok(open < 50, 'and back within a minute');
  const after = (hz, far, from, secs) => { let x = from; for (let i = 0; i < secs * hz; i++) x = radarStep(x, far, 1 / hz); return x; }; for (const hz of [60, 90, 120, 144]) { assert.ok(Math.abs(after(hz, 100, 48, 0.4) - after(30, 100, 48, 0.4)) < 0.5, 'as quickly on a screen of ' + hz); assert.ok(Math.abs(after(hz, 0, 112, 5) - after(30, 0, 112, 5)) < 0.5); }
});
