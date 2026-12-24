// How other people move on my screen (SPEC 6.1.3): pure, a made-up clock. node --test test/unit/playback.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { NET } from '../../src/core/const.js';
import { Playback } from '../../src/client/playback.js';
import { rngOf } from './line.mjs';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b} +/- ${eps}, got ${a}`);
const F = 1 / 60;
/** News 15 times a second from somebody who goes where path(t) says, each on its way for delay(n, t) seconds (null: it never
 *  comes); drawn 60 times a second. My clock is `skew` ahead of the match. */
function watch(secs, path, delay, { skew = 700, every = 1 / 15, still = () => false } = {}) {
  const p = new Playback(), v = {}, due = [], out = [];
  let n = 0, next = 0;
  for (let i = 0; i * F < secs; i++) {
    const t = i * F;
    while (next <= t + 1e-9) { const d = delay(n++, next); if (d !== null) due.push({ at: next + d, t: next, ...path(next) }); next += every; }
    due.sort((a, b) => a.at - b.at);
    while (due.length && due[0].at <= t) { const d = due.shift(); if (!(p.newest > d.t)) { p.newest = d.t; p.push(d.t, d.x, d.z, d.yaw || 0, d.pitch || 0, t + skew); } }
    const pace = p.step(v, t + skew, F, still(t));
    if (v.rx !== undefined) out.push({ t, x: v.rx, z: v.rz, yaw: v.ryaw, pitch: v.rpitch, pace, back: p.back - skew });
  }
  return { p, out };
}
const east = (speed) => (t) => ({ x: speed * t, z: 0 });
const jumps = (out, from = 0) => out.slice(1).map((o, i) => Math.hypot(o.x - out[i].x, o.z - out[i].z)).filter((_, i) => out[i].t >= from);

test('a good line: drawn less than a tenth of a second late, in even steps', () => {
  const { out } = watch(8, east(3), () => 0.004);
  const end = out.filter((o) => o.t > 4);
  for (const s of jumps(out, 4)) near(s, 3 * F, 0.002, 'a step');
  for (const o of end) { near(3 * o.t - o.x, 3 * 0.075, 3 * 0.025, 'how far behind'); near(o.pace, 3, 0.05, 'the walking speed'); }
});

test('the delay grows with the jitter and shrinks again when the line gets better, so slowly that nobody sees it', () => {
  const rng = rngOf(3), bad = (t) => t > 6 && t < 14;
  const { out } = watch(40, east(3), (n, t) => (bad(t) ? 0.03 + 0.2 * rng() : 0.03));
  const at = (t) => out[Math.round(t / F)].back;
  assert.ok(at(5.5) < 0.12, 'short while it is good: ' + at(5.5)); assert.ok(at(13.5) > 0.2 && at(13.5) < 0.42, 'longer while it is bad: ' + at(13.5)); assert.ok(at(39) < 0.14, 'and short again: ' + at(39));
  for (let i = 1; i < out.length; i++) if (out[i].t > 3) { const d = (out[i].back - out[i - 1].back) / F; assert.ok(d < 0.101 && d > -0.031, 'at most a tenth faster or a thirtieth slower than life: ' + d); }
  assert.ok(Math.max(...jumps(out, 7)) < 0.17, 'no jump: ' + Math.max(...jumps(out, 7)));
});

test('the delay stays in its bounds: never more than NET.delayMax behind the quickest news', () => {
  const rng = rngOf(9);
  const { out } = watch(20, east(2), () => 0.05 + 0.9 * rng() ** 4);
  for (const o of out) if (o.t > 5) assert.ok(o.back <= 0.05 + NET.delayMax + 0.1 && o.back >= 0.05 + NET.delayMin - 1e-9, 'behind by ' + o.back);
});

test('a short gap is bridged with the last movement and mended without a jump', () => {
  const lost = (n) => (n >= 60 && n < 63 ? null : 0.01);                 // three in a row never come
  const { out } = watch(8, (t) => ({ x: 3 * t, z: Math.sin(t) * 2, yaw: (350 + 40 * t) % 360 }), lost);
  const gap = out.filter((o) => o.t > 3.9 && o.t < 4.6), s = jumps(gap);
  assert.ok(Math.max(...s) < 0.14, 'the largest step: ' + Math.max(...s));
  assert.ok(s.filter((d) => d < 0.01).length <= 6, 'hardly a frame without movement: ' + s.filter((d) => d < 0.01).length);
  for (let i = 1; i < gap.length; i++) assert.ok(Math.abs(((gap[i].yaw - gap[i - 1].yaw + 540) % 360) - 180) < 4, 'the turn is smooth too');
  for (const o of gap) near(o.x, 3 * (o.t - o.back), 0.5, 'and never far off the way');
});

test('a long gap: they stand still, close to where they were last seen, and go on without a jump that is not needed', () => {
  const lost = (n) => (n >= 60 && n < 90 ? null : 0.01);                 // two seconds of nothing
  const { out } = watch(9, east(3), lost);
  const hold = out.filter((o) => o.t > 4.6 && o.t < 5.9);
  for (const o of hold) { near(o.x, hold[0].x, 1e-9, 'held'); assert.equal(o.pace, 0, 'nobody walks on the spot'); }
  assert.ok(hold[0].x - 3 * (59 / 15) < 0.5, 'not carried far: ' + (hold[0].x - 3 * 59 / 15));
  const back = out.filter((o) => o.t > 6 && o.t < 8);
  assert.ok(Math.max(...jumps(back)) <= (8 + 3) * F + 0.02, 'made good at a run, not at a jump: ' + Math.max(...jumps(back)));
  near(3 * 8.9 - out[Math.round(8.9 / F)].x, 3 * out[Math.round(8.9 / F)].back, 0.05, 'and then they are where they belong');
});

test('someone who is down does not slide on; someone who is put elsewhere has no way there', () => {
  const { out } = watch(5, east(3), (n) => (n >= 45 ? null : 0.01), { still: (t) => t > 3 });
  const end = out[out.length - 1];
  near(end.x, 3 * 44 / 15, 1e-3, 'where they fell');
  const p = new Playback(), v = {};
  for (let i = 0; i < 30; i++) { p.push(i / 15, i * 0.2, 0, 0, 0, 50 + i / 15); p.step(v, 50 + i / 15, 1 / 15); }
  p.reset(); p.push(2.01, 30, -9, 90, 0, 52.02); p.step(v, 52.03, F);
  assert.deepEqual([v.rx, v.rz, v.ryaw], [30, -9, 90]);
  p.step(v, 52.04, F); assert.equal(v.rx, 30, 'no carry-on from the old place');
});

test('news that comes in a heap (what a stuck line does) does not fling anybody across the field', () => {
  const { out } = watch(12, east(3), (n) => (n % 15 < 8 ? (8 - n % 15) / 15 + 0.02 : 0.02));      // half a second of it all at once, every second
  assert.ok(Math.max(...jumps(out, 3)) < 0.2, 'the largest step: ' + Math.max(...jumps(out, 3)));
});

test('the same moment told twice is one pose; the rules moving somebody within it counts', () => {
  const p = new Playback(), v = {};
  p.push(1, 5, 5, 0, 0, 10); p.push(1, 5, 5, 0, 0, 10.07); assert.equal(p.poses.length, 1);
  p.push(1, 6, 5, 0, 0, 10.13); assert.equal(p.poses.length, 2); assert.ok(p.poses[1].t > 1);
  p.step(v, 10.2, F); assert.ok(v.rx >= 5 && v.rx <= 6);
});

test('a clock that jumps (a phone that slept, a paused practice match) does not leave anybody behind', () => {
  const p = new Playback(), v = {}; let now = 100;
  const walk = (from, n) => { for (let i = 0; i < n; i++) { const t = from + i / 15; p.push(t, t, 0, 0, 0, now); for (let k = 0; k < 4; k++) { now += F; p.step(v, now, F); } } };
  walk(0, 60); near(v.rx, 4, 0.2);
  p.hold(30); now += 30; walk(4, 60); near(v.rx, 8, 0.2, 'my clock went on without the match');
  now += 5; walk(8, 60); near(v.rx, 12, 0.25, 'a jump nobody announced');
});

test('a clock that jumped is noticed within half a second, on a line that is not quite even', () => {
  const p = new Playback(), v = {}, rng = rngOf(6); let now = 100, t = 0;
  const walk = (secs, each) => { for (const end = t + secs; t < end; t += 1 / 15) { p.push(t, t, 0, 0, 0, now + 0.04 * rng()); for (let k = 0; k < 4; k++) { now += F; p.step(v, now, F); if (each) each(); } } };
  walk(6); const behind = t - v.rx;
  for (const jump of [1, 2, 5, -2]) { now += jump; walk(0.5); let worst = 0; walk(2, () => { worst = Math.max(worst, Math.abs(p.back - (now - t - F * 4) - behind)); }); assert.ok(worst < 0.25, `after a jump of ${jump} s they are drawn ${worst.toFixed(2)} s off`); walk(3); }
});
