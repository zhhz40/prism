// Who gives way on a slow or hot phone (src/render/order.js): the governor, the night picture's own steps and the depth network's pace on one made-up phone.
//   node --test test/unit/order.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOrder } from '../../src/render/order.js';
import { makeGovernor } from '../../src/render/governor.js';
import { makeSteps } from '../../src/render/night.js';
import { makePace } from '../../src/room/pace.js';

/** A match on a made-up phone of 60 Hz. cost({ tier, night, net, t }) = ms a frame takes; net: the network is at work. work(t): the script's share. pass: ms of one look. calm: s in which the night picture counts nothing, as the engine has it at the start of a match. beat(i, s): ms to the browser's next beat, where it is not one of an even 60 a second.
 *  -> what happened, in order: [seconds, 'cover 1' | 'cover off slow' | 'night 1' | 'tier 2' | 'rate 30' | 'finder 1' ...] */
function play(cost, secs, how = {}) {
  const gov = how.gov || makeGovernor({ start: 0, tries: 1 }), steps = how.day ? null : makeSteps(2), order = how.order || makeOrder(), log = [], v = 1000 / 60, say = (t, w) => log.push([+t.toFixed(1), w]);
  let pace = how.none ? null : makePace('gpu'), back = -1, off = !pace; const room = { calm: 0, get works() { return !off; }, get busy() { return !off && pace.out; }, give(why) { off = true; say(clock, 'cover off ' + why); }, settle() { if (pace) pace.settle(); } };
  let t = 0, busyTo = 0, last = 0, clock = 0, beats = 0; const was = { tier: gov.tier, rate: gov.rate, night: 2, pace: 0, cover: 0, picture: 0, finder: 0 }, see = { yaw: 0, pitch: -10, moving: true, calm: 0, cut: false }, note = (k, n) => { if (was[k] !== n) { was[k] = n; say(clock, k + ' ' + n); } };
  order.start(); gov.settle(0, 2);
  while (t < secs * 1000) {
    t += how.beat ? how.beat(beats++, t / 1000) : v; if (t < busyTo) continue; if (!gov.pass(t)) continue; clock = t / 1000; if (back >= 0 && clock >= back) { pace.done(clock, how.pass || 120); back = -1; }
    const c = cost({ tier: gov.tier, night: steps ? steps.level : 0, net: !off && pace.out, t: clock }); busyTo = t + c - 0.01; const ms = last ? t - last : v; last = t;
    order.frame(gov, room, ms, clock, how.work ? how.work(clock) : 4);
    if (steps) { if (steps.hot(order.picture > 0 ? 2 : 0) | steps.frame(order.own && clock >= (how.calm || 0) ? ms : 0, clock, gov.rate, false, order.canvas)) order.stepped(gov, room, clock); note('night', steps.level); }
    if (!off) { see.calm = room.calm; pace.frame(ms); if (pace.due(clock, see)) { pace.sent(clock, see); back = clock + (how.pass || 120) / 1000; } note('pace', pace.step); if (pace.off) { off = true; say(clock, 'cover off ' + pace.why); } }
    note('tier', gov.tier); note('rate', gov.rate); note('cover', order.cover); note('picture', order.picture); note('finder', order.finder);
  }
  return { log, gov, steps, order, pace, room, off, words: log.map((l) => l[1]) };
}
const px = [1, 0.74, 0.55, 0.55, 0.38, 0.38, 0.25];
/** The same with a screen of hz pictures a second and a network that makes every frame beside it twice as long. -> { rate, off, step, late: share of late frames in the last third, log } */
function fast(hz, secs = 60, how = {}) {
  const gov = makeGovernor({ start: 0, tries: 1 }), order = makeOrder(), pace = makePace('gpu'), log = [], v = 1000 / hz; let off = false, back = -1, last = 0, clock = 0, late = 0, n = 0, busyTo = 0, rate = 0;
  const room = { calm: 0, wish: false, get works() { return !off; }, get busy() { return !off && pace.out; }, give(w) { off = true; log.push([+clock.toFixed(1), 'off ' + w]); }, settle() { pace.settle(); } }; order.start();
  for (let t = v; t < secs * 1000; t += v) {
    if (t < busyTo || !gov.pass(t)) continue; clock = t / 1000; if (back >= 0 && clock >= back) { pace.done(clock, 180); back = -1; } busyTo = t + (pace.out && !off ? (how.long || 1.4) * v : 0.5 * v); const ms = last ? t - last : v; last = t;
    order.frame(gov, room, ms, clock, 3); if (gov.rate !== rate) { rate = gov.rate; log.push([+clock.toFixed(1), 'rate ' + rate]); } if (t > secs * 667) { n++; if (ms > 1450 / gov.rate) late++; }
    if (!off) { pace.frame(ms, room.rate, room.slower); const s = { yaw: 0, pitch: -10, moving: true, calm: room.calm, cut: false }; if (pace.due(clock, s)) { pace.sent(clock, s); back = clock + 0.18; } if (pace.off) room.give(pace.why); }
  }
  return { gov, rate: gov.rate, off, step: pace.step, late: late / n, log, order, room };
}

test('the network makes the game stutter: it looks less, then real cover goes; the picture and the night picture keep all they have', () => {
  const r = play(({ net }) => (net ? 26 : 9), 60); assert.ok(r.off, JSON.stringify(r.log)); assert.deepEqual([r.gov.tier, r.gov.rate, r.steps.level], [0, 60, 2], JSON.stringify(r.log)); assert.ok(r.log.at(-1)[0] < 40, 'and soon: ' + JSON.stringify(r.log));
});
test('the picture is too much and the network is not at fault: the picture finds what holds, real cover stays', () => {
  const night = play(({ night }) => 9 + [0, 3, 12][night], 90); assert.equal(night.off, false, JSON.stringify(night.log)); assert.deepEqual([night.steps.level, night.pace.step, night.gov.rate], [1, 0, 60], JSON.stringify(night.log));
  const many = play(({ tier }) => 26 * px[tier], 90, { day: true }); assert.equal(many.off, false, JSON.stringify(many.log)); assert.ok(many.gov.tier > 0 && many.gov.tier <= 2 && many.pace.step === 0, JSON.stringify(many.log));
});
test('one step answers one cause: after the night picture stepped down, the frames before it count against nobody else', () => {
  const r = play(({ night }) => 9 + [0, 3, 12][night], 90), at = r.log.find((l) => l[1] === 'night 1')[0]; assert.deepEqual(r.log.filter((l) => l[0] > at + 0.01 && l[0] < at + 8), [], JSON.stringify(r.log)); assert.equal(r.gov.tier, 0);
  const o = makeOrder(), told = [], room = { calm: 0, works: true, busy: false, give() {}, settle() { told.push('room'); } }, gov = { heat: 0, most: 0, sample: () => 'tier', settle(now, s) { told.push('gov ' + s); } }; o.frame(gov, room, 16, 1, 4); assert.deepEqual(told, ['room'], 'the governor took a step: the room compares anew'); o.stepped(gov, room, 1); assert.deepEqual(told, ['room', 'gov 1.5', 'room']);
});
test('a phone on its knees: before the game goes to 30 frames, loses its effects or the night picture its canvas, real cover goes', () => {
  for (const day of [true, false]) {
    const r = play(({ tier, night }) => 30 + 14 * px[tier] + 3 * night, 120, { day }), off = r.words.findIndex((w) => /^cover off/.test(w)); assert.ok(off >= 0, JSON.stringify(r.log));
    for (const w of ['rate 30', 'night 0', 'tier 5', 'tier 6']) { const i = r.words.indexOf(w); assert.ok(i < 0 || i > off, w + ' before real cover: ' + JSON.stringify(r.log)); } assert.ok(r.words.includes('rate 30'), JSON.stringify(r.log));
  }
});
test('hot: real cover looks less, then rests; then the picture; the search for friends gives way last of all', () => {
  const hot = (t) => 5 * Math.pow(1.27, Math.floor(t / 75)), r = play(() => 9, 600, { work: hot }); assert.deepEqual(r.words.filter((w) => !/^pace/.test(w)), ['cover 1', 'cover off hot', 'cover 2', 'night 1', 'picture 1', 'picture 2', 'finder 1', 'finder 2'].filter((w) => r.words.includes(w)), JSON.stringify(r.log));
  for (const w of ['cover 1', 'cover off hot', 'picture 1', 'night 1', 'finder 1', 'finder 2']) assert.ok(r.words.includes(w), w + ' ' + JSON.stringify(r.log)); assert.equal(r.steps.level, 1, 'never to the plain filter for heat');
});
test('hot without real cover: the picture first, then the search, as many steps as there are things', () => {
  const r = play(() => 9, 500, { work: (t) => 5 * Math.pow(1.27, Math.floor(t / 75)), none: true, day: true }); assert.deepEqual(r.words, ['picture 1', 'picture 2', 'finder 1', 'finder 2'], JSON.stringify(r.log)); assert.equal(r.gov.heat, 3);
});
test('it cools down: the search is back first, real cover not before the next match', () => {
  const o = makeOrder(), said = [], room = { calm: 0, works: true, busy: false, give(w) { said.push(w); this.works = false; }, settle() {} }, gov = { heat: 0, most: 0, sample: () => '', settle() {} }, at = (h) => { gov.heat = h; o.frame(gov, room, 16, 1, 4); return [o.cover, o.picture, o.finder, room.calm]; };
  assert.deepEqual(at(0), [0, 0, 0, 0]); assert.deepEqual(at(1), [1, 0, 0, 2]); assert.equal(gov.most, 5); assert.deepEqual(at(5).slice(0, 3), [2, 2, 2]); assert.deepEqual(said, ['hot']); assert.deepEqual(at(3).slice(0, 3), [2, 1, 0]); assert.deepEqual(at(1).slice(0, 3), [1, 0, 0]); assert.deepEqual(at(0).slice(0, 3), [0, 0, 0]); assert.equal(room.works, false, 'it does not come back in the middle');
  o.start(); room.works = true; assert.deepEqual(at(0), [0, 0, 0, 0]); assert.deepEqual(said, ['hot']); o.start(); room.works = true; at(2); assert.deepEqual(said, ['hot', 'hot'], 'still hot in the next match: it rests there too');
});
test('the player switches it on again himself: after a slow stretch it gets another try, on a hot phone it rests on', () => {
  const o = makeOrder(), said = [], room = { calm: 0, wish: false, works: true, busy: false, give(w) { said.push(w); this.works = false; }, settle() {} }, gov = { heat: 0, most: 0, sample: () => '', settle() {} }, at = (h) => { gov.heat = h; o.frame(gov, room, 16, 1, 4); };
  at(0); assert.equal(o.spare(), true); at(0); assert.deepEqual(said, ['slow']); room.works = true; at(0); assert.deepEqual(said, ['slow', 'slow'], 'nobody asked for it');
  room.wish = room.works = true; at(0); at(0); assert.deepEqual(said, ['slow', 'slow'], 'he asked for it'); assert.equal(room.wish, false); assert.equal(room.works, true); assert.equal(o.spare(), true, 'and it can go again'); at(0); assert.equal(said.length, 3);
  o.start(); room.works = true; at(2); assert.equal(said.at(-1), 'hot'); room.wish = room.works = true; at(2); assert.equal(said.length, 5); assert.equal(said.at(-1), 'hot');
});
test('a screen of 120 pictures a second: where the network makes it stutter the game goes to an even 60 and real cover stays; without it the full rate comes back', () => {
  const r = fast(120); assert.deepEqual([r.rate, r.off, r.step], [60, false, 0], JSON.stringify(r.log)); assert.ok(r.late < 0.02, 'late: ' + r.late + ' ' + JSON.stringify(r.log)); assert.ok(r.log.find((l) => l[1] === 'rate 60')[0] < 15, JSON.stringify(r.log)); assert.equal(r.log.filter((l) => l[1] === 'rate 120').length, 1, 'and does not try it again while the network works: ' + JSON.stringify(r.log));
  r.room.give('hot'); for (let i = 0, t = 60000, last = t; i < 60 * 120; i++) { t += 1000 / 120; if (!r.gov.pass(t)) continue; r.order.frame(r.gov, r.room, t - last, t / 1000, 3); last = t; } assert.equal(r.gov.rate, 120, 'real cover is gone: the full rate again');
  const worse = fast(120, 90, { long: 4.5 }); assert.ok(worse.off, 'an even 60 does not help either: it goes ' + JSON.stringify(worse.log)); const n = fast(90, 90); assert.ok(n.off, 'half of 90 is less than 60: real cover goes instead ' + JSON.stringify(n.log));
});
test('real cover on in Settings, but the camera is off, so it never began: a slow and a hot phone ease off as without it', () => {
  const run = (room, work) => { const g = makeGovernor({ start: 0 }), o = makeOrder(); o.start(); for (let t = 0; t < 300; t += 0.045) { g.pass(t * 1000); o.frame(g, room, 45, t, work ? work(t) : 30); } return [g.tier, g.rate, g.heat, o.picture, o.finder]; }, idle = { works: true, busy: false, calm: 0, wish: false, give() {}, settle() {} };
  assert.deepEqual(run(idle).slice(0, 2), run(null).slice(0, 2)); assert.equal(run(idle)[1], 30);
});
test('without real cover the governor does not wait for the night picture: a phone that only needs a smaller picture keeps the simple canvas', () => {
  const r = play(({ tier, night }) => 4 + 8 * px[tier] + [0, 8, 20][night], 60, { none: true, calm: 2 }); assert.equal(r.steps.level, 1, JSON.stringify(r.log));
  let lost = 0, kept = 0; for (let cpu = 4; cpu <= 14; cpu += 2) for (let gpu = 4; gpu <= 40; gpu += 4) for (const [half, full] of [[4, 12], [8, 20]]) { const q = play(({ tier, night }) => cpu + gpu * px[tier] + [0, half, full][night], 40, { none: true, calm: 2 }); if (cpu + gpu * px[2] + half < 15) { kept++; if (q.steps.level < 1) lost++; } } assert.ok(kept > 5); assert.equal(lost, 0, lost + ' of ' + kept + ' phones that could hold it lost the simple canvas');
  const o = makeOrder(), gov = { heat: 0, most: 0, tier: 1, sample: () => 'tier', settle() {} }; o.start(); o.frame(gov, null, 16, 9, 4); assert.equal(o.canvas(), true, 'a step has just been made: see first what it helps'); gov.sample = () => ''; gov.tier = 2; o.frame(gov, null, 16, 9.1, 4); assert.equal(o.canvas(), false, 'an even 60 matters more than the canvas: before the picture gets visibly worse it goes'); gov.tier = 1; o.frame(gov, null, 16, 13, 4); assert.equal(o.canvas(), false);
});

test('the last touch over the camera picture rests at the first sign of heat, before anything else gives way, and comes back when it is cool; never for a slow frame', () => {
  const o = makeOrder(), gov = { heat: 0, most: 0, sample: () => '', settle() {} }, at = (heat) => { gov.heat = heat; o.frame(gov, null, 16, 1, 4); return [o.plain, o.cover, o.picture, o.finder]; };
  assert.deepEqual([at(0), at(1), at(0)].map((l) => l[0]), [false, true, false]); assert.ok(at(3)[0]);
});

test('the browser gives 30 pictures a second and no more, evenly or 17 and 50 ms in turn: nobody gives way for it, not the picture, not the night picture, not real cover', () => {
  for (const [how, beat] of [['evenly', (i, t) => (t < 12 ? 1000 / 60 : 1000 / 30)], ['in turn', (i, t) => (t < 12 || i % 2 ? 1000 / 60 : 50)], ['from the start', () => 1000 / 30], ['in turn from the start', (i) => (i % 2 ? 1000 / 60 : 50)]]) {
    const r = play(() => 9, 90, { beat }); assert.deepEqual(r.words, ['rate 30'], how + ': ' + JSON.stringify(r.log)); assert.deepEqual([r.gov.tier, r.steps.level, r.pace.step, r.off, r.gov.capped], [0, 2, 0, false, true], how);
  }
});
