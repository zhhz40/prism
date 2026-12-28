// How a place answers a sound and what stands between two points (src/audio/place.js): pure numbers, no audio context.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../src/audio/place.js';

/** A room of the given half widths with the ear in its middle: what a mapped room answers. */
const box = (hx, hz, up) => ({ ray(from, dir, max) {
  const t = Math.min(dir[0] ? hx / Math.abs(dir[0]) : Infinity, dir[2] ? hz / Math.abs(dir[2]) : Infinity, dir[1] > 0 ? up / dir[1] : Infinity); return t < max ? t : null;
} });
const look = (Room) => { const g = P.makeGauge(); for (let i = 0; i < P.WAYS; i++) P.gaugeStep(g, Room, 0, 0); return g; };

test('a place that is not measured answers as its kind does; the yard of the training has fronts that slap back one by one', () => {
  assert.equal(P.measured('room', P.makeGauge()), P.PLACES.room, 'no look yet');
  assert.equal(P.measured('yard', look({ ray: () => null })), P.PLACES.yard, 'nothing is known');
  assert.equal(P.placeOf('nowhere'), P.PLACES.yard);
  const late = P.PLACES.square.echoes.filter((e) => e[0] > 0.1); assert.ok(late.length >= 3, 'separate slaps off the house fronts'); for (let i = 1; i < late.length; i++) assert.ok(late[i][0] > late[i - 1][0]);
  assert.ok(P.PLACES.room.tau < P.PLACES.yard.tau && P.PLACES.yard.tau < P.PLACES.field.tau);
});

test('a measured room: its echoes come from where its walls stand, and a hall rings longer than a small room', () => {
  const small = P.measured('room', look(box(1.6, 2, 0.95))), hall = P.measured('room', look(box(6, 9, 2.2)));
  assert.ok(small.key && hall.key && small.key !== hall.key);
  assert.ok(small.echoes.some((e) => Math.abs(e[0] - 2 * 1.6 / 343) < 1e-6), 'the near wall is 1.6 m away');
  assert.ok(hall.echoes[hall.echoes.length - 1][0] > small.echoes[small.echoes.length - 1][0] * 2);
  assert.ok(small.tau >= 0.04 && small.tau < hall.tau && hall.tau <= 0.3 && small.n < hall.n && hall.n <= 1.6, [small.tau, hall.tau].join());
  assert.ok(small.echoes[0][1] > hall.echoes[0][1] * 0.9 && small.wet > hall.wet * 1.15, 'near walls answer louder');
});

test('a yard with walls slaps back, one that is open rings long and thin; the same place measured twice is the same place', () => {
  const walled = P.measured('yard', look(box(5, 7, 99))), half = P.measured('yard', look({ ray: (f, d, m) => (d[2] < 0 && !d[1] ? 9 : null) }));
  assert.ok(walled.echoes.length >= 2 && walled.echoes.every((e) => e[0] > 0.012)); assert.ok(half.tau > walled.tau && half.wet < walled.wet, 'what goes out through the gap does not come back');
  assert.equal(P.measured('yard', look(box(5.05, 7.05, 99))).key, walled.key, 'a few centimetres are not another place');
});

test('one look a frame, thirteen for the whole round', () => {
  let n = 0; const g = P.makeGauge(), Room = { ray: () => { n++; return 3; } };
  P.gaugeStep(g, Room, 0, 0); assert.equal(n, 1); assert.equal(g.full, false);
  for (let i = 1; i < P.WAYS; i++) P.gaugeStep(g, Room, 0, 0); assert.equal(n, P.WAYS); assert.equal(g.full, true);
});

test('what stands between: open, over a sofa, round a corner, behind a wall; never more than four looks', () => {
  const ask = (shut) => { let n = 0; const k = P.shade((...a) => { n++; return shut(...a); }, 0, 1.5, 0, 0, 1.3, -6); return [k, n]; };
  assert.deepEqual(ask(() => false), [0, 1]);
  const sofa = ask((ax, ay, az, bx, by) => by < 1.5), corner = ask((ax, ay, az, bx) => bx < 0.5), wall = ask(() => true);
  assert.equal(sofa[0], 0.45); assert.equal(corner[0], 0.7); assert.equal(wall[0], 1);
  for (const r of [sofa, corner, wall]) assert.ok(r[1] <= 4, r[1] + ' looks');
  assert.equal(P.shade(() => true, 0, 1.5, 0, 0.3, 1.3, 0), 0, 'nothing stands between me and what I touch');
});

test('behind a wall a sound is softer and dull, and more of it comes by way of the room', () => {
  const at = (k) => P.muffle({ gain: 1, lp: 12000, wet: 0.2 }, k), open = at(0), part = at(0.45), shut = at(1);
  assert.deepEqual([open.gain, open.lp, open.wet], [1, 12000, 0.2]);
  assert.ok(open.gain > part.gain && part.gain > shut.gain && shut.gain < 0.5 && shut.gain > 0.3);
  assert.ok(open.lp > part.lp && part.lp > shut.lp && shut.lp <= 900); assert.ok(shut.wet > part.wet && shut.wet <= 0.7);
  assert.ok(P.muffle({ gain: 1, lp: 600, wet: 0.2 }, 1).lp <= 600, 'it never opens a sound that is dull already');
});
