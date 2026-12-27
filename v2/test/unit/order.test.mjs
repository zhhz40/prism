// Who gives way on a slow or hot phone (src/render/order.js): the governor, the night picture's own steps and the depth network's pace on one made-up phone.
//   node --test test/unit/order.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOrder } from '../../src/render/order.js';
import { makeGovernor } from '../../src/render/governor.js';
import { makeSteps } from '../../src/render/night.js';
import { makePace } from '../../src/room/pace.js';

/** What a picture draws just now, as a share of the pixels of the best step: in the half second of a trial far fewer (governor.js ratioOf). */
const px = [1, 0.74, 0.55, 0.55, 0.38, 0.38, 0.25], drawn = (g) => (!g.trial ? px[g.tier] : g.small < -1 ? 0.03 : g.small < 0 ? Math.min(0.36 * px[g.tier], 0.81 * px[g.hi]) : Math.min(px[g.tier], px[g.small]));
/** A match on a made-up phone of 60 Hz: every beat it is free for is drawn. cost({ px, tier, night, net, t }) = ms a frame takes (night: the step of the night picture, or 'easy' while the governor has it drawn in its cheapest way); net: the network is at work. work(t): the script's share. pass: ms of one look. calm: s in which the night picture counts nothing, as the engine has it at the start of a match. beat(i, s): ms to the browser's next beat, where it is not one of an even 60 a second.
 *  -> what happened, in order: [seconds, 'cover 1' | 'cover off slow' | 'night 1' | 'tier 2' | 'aim 30' | 'finder 1' ...] */
function play(cost, secs, how = {}) {
  const gov = how.gov || makeGovernor({ start: 0, tries: 1 }), steps = how.day ? null : makeSteps(2), order = how.order || makeOrder(), log = [], v = 1000 / 60, say = (t, w) => log.push([+t.toFixed(1), w]);
  let pace = how.none ? null : makePace('gpu'), back = -1, off = !pace; const room = { calm: 0, get works() { return !off; }, get busy() { return !off && pace.out; }, give(why) { off = true; say(clock, 'cover off ' + why); }, settle() { if (pace) pace.settle(); }, get alone() { return pace.alone; }, less() { pace.less(); if (pace.off && !off) { off = true; say(clock, 'cover off ' + pace.why); } } };
  let t = 0, busyTo = 0, last = 0, clock = 0, beats = 0; const was = { tier: gov.tier, aim: gov.aim, night: 2, pace: 0, cover: 0, picture: 0, finder: 0 }, see = { yaw: 0, pitch: -10, moving: true, calm: 0, cut: false, hush: false }, note = (k, n) => { if (was[k] !== n) { was[k] = n; say(clock, k + ' ' + n); } };
  order.start(); gov.settle(0, 2);
  while (t < secs * 1000) {
    t += how.beat ? how.beat(beats++, t / 1000) : v; if (t < busyTo) continue; gov.beat(t); clock = t / 1000; if (back >= 0 && clock >= back) { pace.done(clock, how.pass || 120); back = -1; }
    const c = cost({ px: drawn(gov), tier: gov.tier, night: !steps ? 0 : gov.easy && steps.level ? 'easy' : steps.level, net: !off && pace.out, t: clock }); busyTo = t + c - 0.01; const ms = last ? t - last : v; last = t;
    gov.other = !!steps && steps.can(clock); const down = order.frame(gov, room, ms, clock, how.work ? how.work(clock) : 4) === 'other';
    if (steps) { if (steps.hot(order.picture > 0 ? 2 : 0) | (down ? steps.asked(clock, order.canvas) : steps.frame(order.own && clock >= (how.calm || 0) ? ms : 0, clock, gov.aim, false, order.canvas))) order.stepped(gov, room, clock); note('night', steps.level); }
    if (!off) { see.calm = room.calm; see.hush = room.hush; pace.frame(ms, room.rate); if (pace.due(clock, see)) { pace.sent(clock, see); back = clock + (how.pass || 120) / 1000; } note('pace', pace.step); if (pace.off) { off = true; say(clock, 'cover off ' + pace.why); } }
    note('tier', gov.tier); note('aim', gov.aim); note('cover', order.cover); note('picture', order.picture); note('finder', order.finder);
  }
  return { log, gov, steps, order, pace, room, off, words: log.map((l) => l[1]) };
}
/** The same with a screen of hz pictures a second and a network that makes every frame beside it `long` beats long. -> { off, step, comes: pictures a second in the last third, log } */
function fast(hz, secs = 60, how = {}) {
  const gov = makeGovernor({ start: 0, tries: 1 }), order = makeOrder(), pace = makePace('gpu'), log = [], v = 1000 / hz; let off = false, back = -1, last = 0, clock = 0, n = 0, busyTo = 0;
  const room = { calm: 0, wish: false, get works() { return !off; }, get busy() { return !off && pace.out; }, give(w) { off = true; log.push([+clock.toFixed(1), 'off ' + w]); }, settle() { pace.settle(); }, get alone() { return pace.alone; }, less() { pace.less(); if (pace.off) room.give(pace.why); } }; order.start();
  for (let t = v; t < secs * 1000; t += v) {
    if (t < busyTo) continue; gov.beat(t); clock = t / 1000; if (back >= 0 && clock >= back) { pace.done(clock, 180); back = -1; } busyTo = t + (pace.out && !off ? (how.long || 1.4) * v : 0.5 * v); const ms = last ? t - last : v; last = t;
    order.frame(gov, room, ms, clock, 3); if (t > secs * 667) n++;
    if (!off) { pace.frame(ms, room.rate); const s = { yaw: 0, pitch: -10, moving: true, calm: room.calm, cut: false, hush: room.hush }; if (pace.due(clock, s)) { pace.sent(clock, s); back = clock + 0.18; } if (pace.off) room.give(pace.why); }
  }
  return { gov, off, step: pace.step, comes: n / (secs / 3), log, order, room };
}

test('the network makes the game stutter: it looks less, then real cover goes; the picture and the night picture keep all they have', () => {
  const r = play(({ net }) => (net ? 26 : 9), 60); assert.ok(r.off, JSON.stringify(r.log)); assert.deepEqual([r.gov.tier, r.gov.aim, r.steps.level], [0, 60, 2], JSON.stringify(r.log)); assert.ok(r.log.at(-1)[0] < 40, 'and soon: ' + JSON.stringify(r.log));
});
test('the picture is too much and the network is not at fault: the picture finds what holds, real cover stays', () => {
  const night = play(({ night }) => 9 + ({ easy: 3, 1: 3, 2: 12 }[night] || 0), 90); assert.equal(night.off, false, JSON.stringify(night.log)); assert.deepEqual([night.steps.level, night.pace.step, night.gov.aim], [1, 0, 60], JSON.stringify(night.log));
  const many = play(({ px: p }) => 26 * p, 90, { day: true }); assert.equal(many.off, false, JSON.stringify(many.log)); assert.ok(many.gov.tier > 0 && many.gov.tier <= 2 && many.pace.step === 0, JSON.stringify(many.log));
});
test('one step answers one cause: after the night picture stepped down, the frames before it count against nobody else', () => {
  const r = play(({ night }) => 9 + ({ easy: 3, 1: 3, 2: 12 }[night] || 0), 90), at = r.log.find((l) => l[1] === 'night 1')[0]; assert.deepEqual(r.log.filter((l) => l[0] > at + 0.01 && l[0] < at + 8), [], JSON.stringify(r.log)); assert.equal(r.gov.tier, 0);
  const o = makeOrder(), told = [], room = { calm: 0, works: true, busy: false, give() {}, settle() { told.push('room'); } }, gov = { heat: 0, most: 0, sample: () => 'tier', settle(now, s) { told.push('gov ' + s); } }; o.frame(gov, room, 16, 1, 4); assert.deepEqual(told, ['room'], 'the governor took a step: the room compares anew'); o.stepped(gov, room, 1); assert.deepEqual(told, ['room', 'gov 1.5', 'room']);
});
test('the night picture alone makes the beats of 30: that is not the browser, and not one step of the ladder goes for it', () => {
  for (const [lo, hi, easy] of [[9, 24, 5], [8, 28, 6], [6, 30, 8]]) { const r = play(({ night }) => 5 + (night === 'easy' ? easy : night === 2 ? hi - 5 : night === 1 ? lo : 0), 60); assert.deepEqual([r.steps.level, r.gov.tier, r.gov.thirty, r.gov.held], [1, 0, false, false], JSON.stringify(r.log)); assert.ok(!r.words.some((w) => /^tier/.test(w)), JSON.stringify(r.log)); assert.ok(r.log.find((l) => l[1] === 'night 1')[0] < 6, JSON.stringify(r.log)); }
});
test('the picture and the network together make a few frames late, and neither stands out: the network looks half as often first, if it has a part in it; then the picture gives way by a step, and one that brings nothing is taken back', () => {
  /** Every third of a second the network looks for 0.13 s. miss(tier, looks less often): every so manieth frame comes one beat late, in and beside a look. part: the network has a part in it, so it can look less */
  const both = (miss, secs, { alone = false, part = false } = {}) => { const gov = makeGovernor({ start: 0, tries: 1 }), order = makeOrder(), B = 1000 / 60, calls = []; let t = 0, k = 0, busy = false, step = 0; const room = { calm: 0, works: true, get busy() { return busy; }, get alone() { return alone; }, settle() {}, give(w) { calls.push('give ' + w); }, less(most = 3) { if (!part || step >= most) return false; calls.push('less ' + ++step); return true; } }; order.start(); gov.settle(0, 2); const tiers = [];
    while (t < secs * 1000) { const n = miss(gov.tier, step), ms = n && k++ % n === 0 ? 2 * B : B; t += ms; busy = (t / 333) % 1 < 0.4; gov.beat(t); order.frame(gov, room, ms, t / 1000, 4); if (tiers.at(-1) !== gov.tier) tiers.push(gov.tier); } return { gov, tiers, calls }; };
  const cure = both((tier) => (tier < 2 ? 16 : 0), 60); assert.deepEqual([cure.tiers, cure.calls], [[0, 1, 2], []]);
  const half = both((tier, less) => (less ? 0 : 16), 90, { part: true }); assert.deepEqual([half.tiers, half.calls], [[0], ['less 1']], 'it looks half as often and that is enough: not one pixel goes');
  const some = both((tier, less) => (less && tier > 0 ? 0 : 16), 90, { part: true }); assert.deepEqual([some.tiers, some.calls], [[0, 1], ['less 1']], 'it was not enough: then a step of the picture');
  const none = both(() => 16, 60); assert.deepEqual(none.tiers.slice(0, 4), [0, 1, 2, 0], 'taken back'); assert.ok(none.tiers.length <= 7, 'and not tried over and over: ' + none.tiers);
  const more = both(() => 16, 60, { part: true }); assert.deepEqual([more.tiers.slice(0, 4), more.calls.slice(0, 2)], [[0, 1, 2, 0], ['less 1', 'less 2']], 'then the network is asked for more, if it is its doing');
  const later = both((tier, less) => (less > 1 ? 0 : tier === 0 ? 14 : 16), 90, { part: true }); assert.deepEqual([later.gov.tier, later.calls], [0, ['less 1', 'less 2']], 'it looks still less, and that is it: every step the picture gave for it comes back ' + later.tiers);
  assert.deepEqual(both(() => 16, 60, { alone: true }).tiers, [0], 'plainly the network: its own pace answers'); assert.deepEqual(both(() => 40, 60).tiers, [0], 'one of forty is nothing');
});
test('a phone on its knees: before the game loses its effects or the night picture its canvas, real cover goes; and no frame is given up for anything', () => {
  for (const day of [true, false]) {
    const r = play(({ px: p, night }) => 30 + 14 * p + ({ easy: 2, 1: 3, 2: 6 }[night] || 0), 120, { day }), off = r.words.findIndex((w) => /^cover off/.test(w)); assert.ok(off >= 0, JSON.stringify(r.log));
    for (const w of ['night 0', 'tier 5', 'tier 6']) { const i = r.words.indexOf(w); assert.ok(i < 0 || i > off, w + ' before real cover: ' + JSON.stringify(r.log)); }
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
test('a faster screen: 60 beside the network is no stutter, real cover never goes only for more than that; below 60 it does', () => {
  for (const hz of [120, 144]) { const r = fast(hz, 90); assert.deepEqual([r.off, r.step, r.gov.tier], [false, 0, 0], hz + ' ' + JSON.stringify(r.log)); assert.ok(r.comes > 60, hz + ': ' + r.comes + ' a second'); }
  const worse = fast(120, 90, { long: 4.5 }); assert.ok(worse.off, JSON.stringify(worse.log)); assert.ok(worse.comes > 110, 'and then the screen has all it can show: ' + worse.comes); const n = fast(90, 90); assert.ok(n.off, 'two beats of 90 are less than 60 ' + JSON.stringify(n.log));
});
test('while the governor tries out what makes the frames late the network does not look, and nobody judges by those frames', () => {
  const o = makeOrder(), gov = { heat: 0, most: 0, tier: 0, aim: 60, asking: true, sample: () => '', settle() {} }, room = { calm: 0, works: true, busy: false, give() {}, settle() {} }; o.start(); o.frame(gov, room, 16, 1, 4); assert.deepEqual([o.own, room.hush], [false, true]);
  gov.asking = false; o.frame(gov, room, 16, 1.1, 4); assert.deepEqual([o.own, room.hush, room.rate], [true, false, 60]); room.busy = true; o.frame(gov, room, 16, 1.2, 4); assert.deepEqual([o.own, gov.busy], [false, true]);
});
test('real cover on in Settings, but the camera is off, so it never began: a slow and a hot phone ease off as without it', () => {
  const run = (room, work) => { const g = makeGovernor({ start: 0 }), o = makeOrder(); o.start(); for (let t = 0; t < 300; t += 0.045) { g.beat(t * 1000); o.frame(g, room, 45, t, work ? work(t) : 4); } return [g.tier, g.aim, g.heat, o.picture, o.finder]; }, idle = { works: true, busy: false, calm: 0, wish: false, give() {}, settle() {} };
  assert.deepEqual(run(idle).slice(0, 2), run(null).slice(0, 2)); const hot = (t) => 5 * Math.pow(1.27, Math.floor(t / 75)); assert.ok(run(null, hot)[2] > 1); assert.equal(run(idle, hot)[2] > 1, true);
});
test('without real cover the governor does not wait for the night picture: a phone that only needs a smaller picture keeps the simple canvas', () => {
  const r = play(({ px: p, night }) => 4 + 8 * p + ({ easy: 6, 1: 8, 2: 20 }[night] || 0), 60, { none: true, calm: 2 }); assert.equal(r.steps.level, 1, JSON.stringify(r.log));
  let lost = 0, kept = 0; for (let cpu = 4; cpu <= 14; cpu += 2) for (let gpu = 4; gpu <= 40; gpu += 4) for (const [half, full] of [[4, 12], [8, 20]]) { const q = play(({ px: p, night }) => cpu + gpu * p + ({ easy: 0.7 * half, 1: half, 2: full }[night] || 0), 40, { none: true, calm: 2 }); if (cpu + gpu * px[2] + half < 15) { kept++; if (q.steps.level < 1) lost++; } } assert.ok(kept > 5); assert.equal(lost, 0, lost + ' of ' + kept + ' phones that could hold it lost the simple canvas');
  const o = makeOrder(), gov = { heat: 0, most: 0, tier: 1, sample: () => 'tier', settle() {} }; o.start(); o.frame(gov, null, 16, 9, 4); assert.equal(o.canvas(), true, 'a step has just been made: see first what it helps'); gov.sample = () => ''; gov.tier = 2; o.frame(gov, null, 16, 9.1, 4); assert.equal(o.canvas(), false, 'an even 60 matters more than the canvas: before the picture gets visibly worse it goes'); gov.tier = 1; o.frame(gov, null, 16, 13, 4); assert.equal(o.canvas(), false);
});

test('the last touch over the camera picture rests at the first sign of heat, before anything else gives way, and comes back when it is cool; never for a slow frame', () => {
  const o = makeOrder(), gov = { heat: 0, most: 0, sample: () => '', settle() {} }, at = (heat) => { gov.heat = heat; o.frame(gov, null, 16, 1, 4); return [o.plain, o.cover, o.picture, o.finder]; };
  assert.deepEqual([at(0), at(1), at(0)].map((l) => l[0]), [false, true, false]); assert.ok(at(3)[0]);
});

test('the browser gives 30 pictures a second and no more, evenly or 17 and 50 ms in turn: nobody gives way for it, not the picture, not the night picture, not real cover', () => {
  for (const [how, beat] of [['evenly', (i, t) => (t < 12 ? 1000 / 60 : 1000 / 30)], ['in turn', (i, t) => (t < 12 || i % 2 ? 1000 / 60 : 50)], ['from the start', () => 1000 / 30], ['in turn from the start', (i) => (i % 2 ? 1000 / 60 : 50)]]) {
    const r = play(() => 9, 90, { beat }); assert.deepEqual(r.words, ['aim 30'], how + ': ' + JSON.stringify(r.log)); assert.deepEqual([r.gov.tier, r.steps.level, r.pace.step, r.off, r.gov.held], [0, 2, 0, false, true], how);
  }
});
