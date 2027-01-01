// "Too close. Step back." (SPEC 13.10): who fills so much of the picture stands at arm's length, and both of us look at our phones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nearState, tooClose, spanNext, spanOf } from '../../src/client/sights.js';
import { Lock } from '../../src/render/lock.js';
import { Who } from '../../src/client/stands.js';
import { G } from '../../src/core/state.js';
import { View } from '../../src/core/view.js';

/** A minute of looks, one every `gap` s: spanAt(t) is how wide the last look had them. -> when the line comes and goes. */
function watch(spanAt, secs = 20, gap = 0.1, s = nearState(), t0 = 100) {
  const out = []; let on = false, at = -9, span = 0;
  for (let i = 0; i <= secs * 60; i++) { const t = i / 60; if (t0 + t - at >= gap - 1e-9) { at = t0 + t; span = spanAt(t); } const is = tooClose(s, span, at, t0 + t); if (is !== on) { on = is; out.push(+t.toFixed(2)); } }
  return out;
}
const M = (away, across = 0.5) => across / away;      // how wide somebody is who stands so far away

test('at 1 m the line comes after 0.6 s, and no sooner', () => { const [on] = watch(() => M(1), 3); assert.ok(on >= 0.6 && on < 0.75, String(on)); });
test('at 2.5 m and beyond it never comes, also with both elbows out', () => { for (const d of [2.5, 3, 5, 10]) assert.deepEqual(watch(() => M(d, 0.85), 30), [], d + ' m'); });
test('both arms held out to the sides make nobody near: 2.1 m away they are as wide in the picture as shoulders at 0.7 m, but not as tall', () => {
  const f = 663, half = 195 / f, seen = (away, across, eyeTo) => [across / away / 2, (half + Math.min(half, eyeTo / away)) / 2];      // half the width and half the height of them in the picture, cut off below; eyeTo: from the dot up to the top of the head, m
  assert.ok(spanOf(...seen(2.1, 1.5, 0.28)) < 0.36, 'arms out at 2.1 m');
  for (const [away, eyeTo] of [[1, 0.45], [1, 0.15], [0.7, 0.45], [0.7, 0.15], [0.5, 0.15]]) for (const across of [0.5, 0.6]) assert.ok(spanOf(...seen(away, across, eyeTo)) >= 0.42, `${across} m across at ${away} m, the dot ${eyeTo} m under the top of the head`);
});
test('arms held out and cut off at both sides: one odd look of many does not hold "Too close" up', () => {      // the looks the real finder gave of the man in the dusk clip: wide / tall, tall
  let had = 0, k = -1; const looks = [[1.422, 0.211], [1.43, 0.209], [1.379, 0.218], [1.422, 0.211], [1.429, 0.21], [1.435, 0.209]], line = watch(() => { const [w, h] = looks[++k % 6]; return (had = spanNext(had, w * h, h, true)); }, 20, 0.35);
  assert.deepEqual(line, []);
  assert.equal(spanNext(0.5, 0.15, 0.3, true), 0.5, 'shoulders half out of the picture: at least as wide as they were'); assert.equal(spanNext(0.5, 0.15, 0.3, false), 0.3, 'whole in the picture: as wide as they are');
});
test('somebody who only passes by close to me is no reason', () => assert.deepEqual(watch((t) => (t > 2 && t < 2.5 ? M(0.8) : 0), 6), []));
test('it is there for 1.5 s at least, and comes again after 5 s at the earliest', () => {
  const [on, off, again] = watch((t) => (t < 0.8 || t > 1.2 ? M(1) : M(4)), 12);
  assert.ok(off - on >= 1.5 && off - on < 3.2, `${on} ${off}`); assert.ok(again - off >= 4.98 && again - off < 5.8, String(again));
  const short = watch((t) => (t < 0.75 ? M(1) : M(4)), 12); assert.equal(short.length, 2); assert.ok(short[1] - short[0] >= 1.5 && short[1] - short[0] < 1.6, 'they have stepped back: ' + short);
});
test('whoever stays close is told for 3 s, not for the whole round: the line has the place of Reload', () => { const [on, off] = watch(() => M(1), 8); assert.ok(off - on > 2.9 && off - on < 3.1, `${on} ${off}`); });
test('one wide look is not enough on a slow phone: a second one has to say the same', () => {
  assert.deepEqual(watch((t) => (t < 0.5 ? M(0.9) : M(4)), 6, 1), [], 'a look a second, only the first one wide');
  const [on] = watch(() => M(0.9), 6, 1); assert.ok(on >= 1 && on < 1.1, String(on));
});
test('a width that breathes around the limit does not hold the line back, and nobody seen is nobody close', () => {
  const [on] = watch((t) => (Math.floor(t * 10) % 2 ? 0.38 : 0.45), 3); assert.ok(on >= 0.6 && on < 0.9, String(on));
  for (const junk of [undefined, NaN, null, 0]) assert.deepEqual(watch(() => junk, 3), []);
});
test('a clock that starts again with the next match does not shut it up', () => { const s = nearState(); watch(() => M(1), 3, 0.1, s, 900); const [on] = watch(() => M(1), 3, 0.1, s, 5); assert.ok(on < 0.8, String(on)); });

test('the lock says it for everybody who draws, whoever stands there and whatever the rules think of them', () => {
  View.w = 844; View.h = 390; const at = (span, found) => ({ seen: true, box: { x: 200, y: 0, w: 400, h: 390, span, id: 5 }, found: { at: found }, others: [] });
  const cam = { projectionMatrix: { elements: new Array(16).fill(0).fill(1, 0, 1).fill(2, 5, 6) }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1.6, 0, 1] } };
  G.phase = 'play'; G.world = 'ar'; G.self = { alive: true, x: 0, z: 0, target: null }; G.players = new Map(); Who.clear(); Lock.init({ R: { isAR: true, camera: cam } });
  let t = 50; const run = (secs, span) => { for (let i = 0; i < secs * 60; i++) { t += 1 / 60; G.pose = at(span, t); Lock.update(1 / 60, t); } };
  run(1, 0.2); assert.equal(Lock.near, false); run(1, 0.5); assert.equal(Lock.near, true, 'nobody the rules know: still too close');
  G.phase = 'countdown'; run(9, 0.2); assert.equal(Lock.near, false); run(1, 0.5); assert.equal(Lock.near, true, 'while we walk apart before Go as well'); G.phase = 'play';
  G.pose = { seen: false, box: null, found: null, others: [] }; for (let i = 0; i < 180; i++) { t += 1 / 60; Lock.update(1 / 60, t); } assert.equal(Lock.near, false);
});
