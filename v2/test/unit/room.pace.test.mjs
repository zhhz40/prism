// Real cover: when to look, and when to look less (src/room/pace.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePace, STEPS } from '../../src/room/pace.js';

/** Runs a clock of 60 frames a second; every look takes ms. -> times of the looks */
function run(p, secs, ms, how = {}, from = 0) {
  const at = []; let back = p.out ? from : -1;
  for (let t = from; t < from + secs; t += 1 / 60) {
    const s = { yaw: 0, pitch: -10, moving: false, calm: 0, cut: false, ...(typeof how === 'function' ? how(t) : how) };
    if (back >= 0 && t >= back) { p.done(t, ms); back = -1; }
    p.frame(s.dt || 16.7);
    if (p.due(t, s)) { p.sent(t, s); at.push(t); back = t + ms / 1000; }
  }
  return at;
}
const rate = (l, a, b) => l.filter((t) => t >= a && t < b).length / (b - a);

test('two looks a second standing still, four while walking or turning into something not seen yet', () => {
  assert.ok(Math.abs(rate(run(makePace('gpu'), 12, 60), 4, 12) - 2) < 0.3);
  assert.ok(Math.abs(rate(run(makePace('gpu'), 12, 60, { moving: true }), 4, 12) - 4) < 0.4);
  const turn = run(makePace('gpu'), 12, 60, (t) => ({ yaw: t * 60 })); assert.ok(Math.abs(rate(turn, 0.5, 5) - 4) < 0.4, 'the first turn round: ' + rate(turn, 0.5, 5));
});
test('turning back to what was seen a moment ago is not new', () => {
  const p = makePace('gpu'); run(p, 4, 60, (t) => ({ yaw: t * 20 })); const l = run(p, 4, 60, (t) => ({ yaw: 80 - (t - 4) * 20 }), 4); assert.ok(rate(l, 4.5, 8) < 2.6, String(rate(l, 4.5, 8)));
});
test('the network never takes more than 40 % of the time', () => {
  for (const ms of [150, 300, 390]) { const l = run(makePace('gpu'), 20, ms, { moving: true }); assert.ok(l.length * ms / 20000 <= 0.42, ms + ': ' + l.length * ms / 20000); }
  const c = run(makePace('cpu'), 20, 560, { moving: true }); assert.ok(c.length * 560 / 20000 <= 0.42 && c.length > 10, String(c.length));
});
test('the floor look lasts three seconds: then it may work all the time, or a slow phone would bring two looks of it', () => {
  const p = makePace('cpu'); assert.ok(run(p, 3, 500, { sweep: true, calm: 1 }).length >= 5); assert.ok(rate(run(p, 9, 500, {}, 3), 5, 12) < 0.9, 'afterwards 40 % again: 0.8 a second');
  assert.ok(run(makePace('gpu'), 3, 60, { sweep: true }).length <= 13, 'and never more than four a second');
});
test('a place that is too dark to see anything: a look every few seconds, only to find out that there is light again', () => {
  for (const how of [{}, { moving: true }, (t) => ({ yaw: t * 60 })]) { const l = run(makePace('gpu'), 30, 60, (t) => ({ ...(typeof how === 'function' ? how(t) : how), calm: 3 })); assert.ok(l.length >= 4 && l.length <= 11, l.length + ' looks in 30 s'); }
});
test('a warm phone looks less, a hot one still less', () => {
  const n = [0, 1, 2].map((calm) => run(makePace('gpu'), 20, 60, { calm }).length); assert.ok(n[1] < n[0] * 0.6 && n[2] < n[1] * 0.6, n.join());
});
test('never in the frame in which the person finder cuts its picture out, but in the next one', () => {
  const p = makePace('gpu'); assert.equal(p.due(1, { yaw: 0, pitch: 0, cut: true }), false); assert.equal(p.due(1.017, { yaw: 0, pitch: 0, cut: false }), true);
});
test('one look at a time', () => { const p = makePace('gpu'); p.sent(0, { yaw: 0, pitch: 0 }); assert.equal(p.due(5, { yaw: 0, pitch: 0 }), false); });
test('passes that get too slow: fewer looks, then a smaller picture, then none', () => {
  const p = makePace('gpu'), seen = [p.step]; assert.deepEqual([p.w, p.h], [322, 182]);
  for (let t = 0; t < 60 && !p.off; t += 2) { p.sent(t, { yaw: 0, pitch: 0 }); p.done(t + 0.5, 480); if (p.step !== seen.at(-1)) seen.push(p.step); }
  assert.deepEqual(seen, [0, 1, 2, 3]); assert.equal(p.off, true); assert.equal(p.why, 'slow'); assert.equal(p.due(99, { yaw: 0, pitch: 0 }), false);
  assert.ok(STEPS[2].w < STEPS[1].w && STEPS[1].slow > STEPS[0].slow);
});
test('one slow pass is nothing; the processor may take 600 ms', () => {
  const p = makePace('gpu'); run(p, 5, 90); p.sent(9, { yaw: 0, pitch: 0 }); p.done(9.9, 900); run(p, 5, 90, {}, 10); assert.equal(p.step, 0);
  const c = makePace('cpu'); run(c, 30, 560); assert.equal(c.step, 0); run(c, 30, 700, {}, 30); assert.ok(c.step > 0);
});
test('a game that stutters while the network works gets fewer looks', () => {
  const p = makePace('gpu'); let out = false; const at = [];
  for (let t = 0, back = 0; t < 40; t += out ? 0.034 : 0.0167) { if (out && t >= back) { p.done(t, 120); out = false; } p.frame(out ? 34 : 16.7); if (p.due(t, { yaw: 0, pitch: 0 })) { p.sent(t, { yaw: 0, pitch: 0 }); out = true; back = t + 0.12; at.push(t); } }
  assert.ok(p.step >= 1, 'step ' + p.step);
  const q = makePace('gpu'); run(q, 30, 120, { dt: 34 }); assert.equal(q.step, 0, 'a game that is slow all the time is not the network\'s fault');
});
test('a stutter is measured by what the game aims for: 60 a second, on a faster screen too, and 30 on a page that gets no more', () => {
  /** Every second frame is late while the network works. */
  const play = (hz, aim, late = 2) => { const p = makePace('gpu'), v = 1000 / hz; let back = 0, out = false, k = 0; for (let t = 0; t < 40 && !p.off; ) { const ms = out && k++ % 2 ? late * v : v; t += ms / 1000; if (out && t >= back) { p.done(t, 180); out = false; } p.frame(ms, aim); if (p.due(t, { yaw: 0, pitch: 0 })) { p.sent(t, { yaw: 0, pitch: 0 }); out = true; back = t + 0.18; } } return p; };
  assert.ok(play(60, 60).step >= 1); for (const hz of [90, 120, 144]) { assert.equal(play(hz, 60).step, 0, hz + ' Hz: 60 and more beside it is none'); assert.ok(play(hz, 60, 5).step >= 1, hz + ' Hz, and below 60 it is'); }
  assert.ok(play(30, 30).step >= 1); assert.equal(play(30, 30, 1).step, 0); const q = makePace('gpu'); for (let i = 0; i < 3000; i++) { q.out = i % 40 < 20; q.frame(1000 / 120, 60); } assert.equal(q.step, 0, 'frames that come in time are none');
});
test('while the governor tries out what makes the frames late no look is begun', () => {
  const p = makePace('gpu'); assert.equal(p.due(9, { yaw: 0, pitch: 0, hush: true }), false); assert.equal(p.due(9, { yaw: 0, pitch: 0, sweep: true, hush: true }), false); assert.equal(p.due(9, { yaw: 0, pitch: 0, hush: false }), true);
});
test('with a limit of its own (tests on a slow computer) a stutter counts for nothing', () => {
  const p = makePace('cpu', 60000); run(p, 60, 3000, () => ({ dt: p.out ? 120 : 30 })); assert.equal(p.step, 0);
});
test('three failures in a row end it; one does not', () => {
  const p = makePace('gpu'); p.sent(0, { yaw: 0, pitch: 0 }); p.failed(0.1); assert.equal(p.off, false); run(p, 3, 60, {}, 1); for (let i = 0; i < 3; i++) { p.sent(9 + i, { yaw: 0, pitch: 0 }); p.failed(9.1 + i); }
  assert.equal(p.off, true); assert.equal(p.why, 'error');
});
test('too few pictures and nothing stands out: it looks less only if the frames beside its looks are longer than the others, and only when it is asked', () => {
  /** busy, idle: how long the frames beside a look and the others are, ms */
  const after = (busy, idle, more) => { const p = makePace('gpu'); run(p, 6, 200, () => ({ dt: p.out ? busy : idle })); assert.equal(p.step, 0, busy + '/' + idle + ': by itself it finds nothing'); return [p.less(), p.step, p.alone]; };
  assert.deepEqual(after(17.8, 16.7), [true, 1, false], 'a little longer: one step down');
  assert.deepEqual(after(18, 18), [false, 0, false], 'as long as the others: it is not the network, and nothing of real cover is given for it');
  const once = makePace('gpu'); run(once, 6, 200, () => ({ dt: once.out ? 17.8 : 16.7 })); assert.deepEqual([once.less(1), once.step], [true, 1]); run(once, 16, 200, () => ({ dt: once.out ? 17.8 : 16.7 })); assert.ok(once.part > 1.04); assert.deepEqual([once.less(1), once.step], [false, 1], 'only down to the step that is named'); assert.deepEqual([once.less(), once.step], [true, 2]);
  const fresh = makePace('gpu'); assert.equal(fresh.part, 0, 'nothing measured yet'); assert.equal(fresh.less(), false);
});
