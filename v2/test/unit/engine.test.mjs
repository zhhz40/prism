// Engine pure logic: the frame-time governor (adaptive quality) and the menu flight path.
//   node --test test/unit/engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../src/render/engine.js';
import { makeGovernor, ladderFor, gpuClass, PR_CAP, FREE } from '../../src/render/governor.js';
import { ARENA } from '../../src/core/arena.js';

/** The pixels a step draws, as a share, and what a picture draws just now: in the half second of a trial far fewer (engine.js pixelRatio). */
const px = [1, 0.74, 0.55, 0.55, 0.38, 0.38, 0.25];
const drawn = (g) => (!g.trial ? px[g.tier] : g.small < -1 ? 0.03 : g.small < 0 ? Math.min(0.36 * px[g.tier], 0.81 * px[g.hi]) : Math.min(px[g.tier], px[g.small]));
const B = 1000 / 60, mean = (l) => l.reduce((x, y) => x + y, 0) / l.length;
/** A made-up phone on a screen of `hz`: cost(pixels, now, tier) = { gpu, cpu } ms a frame. Frames end on the screen's beat, as in a browser, and every beat the phone is free for is drawn.
 *  Returns the governor, a log of [seconds, what, tier, heat, held] and the frame times of the last ten seconds. */
function run(cost, secs, opts = {}) {
  const { hz = 60, noise = 0.04, from = 7, g = makeGovernor({ start: 0, ...opts }) } = opts, log = [], asked = [], watch = begins(g), v = 1000 / hz, tail = [];
  let t = 0, busy = 0, last = 0, seed = from;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.settle(0, 2);
  while (t < secs * 1000) {
    t += v; if (t < busy) continue;                                    // still busy with the last one: this beat is missed
    g.beat(t); watch(t / 1000, asked);
    const c = cost(drawn(g), t / 1000, g.tier), k = 1 - noise + 2 * noise * rnd();
    busy = t + Math.max(c.gpu || 0, c.cpu || 0) * k - 0.01;
    const ms = last ? t - last : v; last = t;
    if (t > (secs - 10) * 1000) tail.push(ms);
    const why = g.sample(ms, t / 1000, (c.cpu || 0) * k); if (why) log.push([+(t / 1000).toFixed(1), why, g.tier, g.heat, g.held]);
  }
  return { g, log, asked, tail };
}
const even = (l, ms) => l.filter((x) => Math.abs(x - ms) < 1).length / l.length;
const steps = (log) => log.filter((l, i) => l[2] !== (i ? log[i - 1][2] : 0)), begins = (g) => { let was = false; return (at, l) => { if (g.trial && !was) l.push(+at.toFixed(1)); was = g.trial; }; };      // when a trial begins

test('the ladder: resolution goes first, then effects, and neither ever rises on the way down', () => {
  for (const [dpr, cls] of [[3, 'high'], [2.6, 'mid'], [2, 'low'], [1, 'high']]) {
    const l = ladderFor(dpr, cls);
    for (let i = 1; i < l.length; i++) {
      assert.ok(l[i][0] <= l[i - 1][0] && l[i][1] <= l[i - 1][1]);
      assert.ok(!(l[i][0] < l[i - 1][0] && l[i][1] < l[i - 1][1]), 'one thing at a time');
    }
    assert.ok(l[0][0] === Math.min(dpr, PR_CAP[cls]) && l[l.length - 1][0] >= 0.62);
  }
  assert.deepEqual(ladderFor(3, 'low', 'high'), [[2, 2]], 'the player asked for High');
  assert.ok(ladderFor(3, 'high', 'low').every((l) => l[1] === 0 && l[0] <= 1.25));
});

test('gpuClass: phones by what their graphics chip is called', () => {
  const is = (want, ...names) => { for (const n of names) assert.equal(gpuClass(n), want, n); };
  is('high', 'Apple GPU', 'ANGLE (Qualcomm, Adreno (TM) 750, OpenGL ES 3.2)', 'Adreno (TM) 830', 'Mali-G715', 'ANGLE (ARM, Immortalis-G720 MC12, OpenGL ES 3.2)', 'ANGLE (Samsung Electronics Co., Ltd., Xclipse 940)');
  is('mid', 'Adreno (TM) 660', 'Adreno (TM) 642L', 'Mali-G78', 'Mali-G610 MC6', 'Xclipse 540');
  is('low', 'Adreno (TM) 610', 'Adreno (TM) 506', 'Mali-G52 MC2', 'Mali-G57', 'PowerVR Rogue GE8320', 'Google SwiftShader', 'Mali-T830');
  assert.equal(gpuClass('', 8, 8), 'high'); assert.equal(gpuClass('', 8, 4), 'mid'); assert.equal(gpuClass('', 4, 2), 'low');
});

test('a phone with power to spare stays at the best picture and draws every frame of its own screen', () => {
  for (const hz of [60, 90, 120, 144]) {
    const { g, log, tail } = run(() => ({ gpu: 4, cpu: 3 }), 90, { hz });
    assert.deepEqual([g.tier, g.heat, g.screen, g.held], [0, 0, hz, false]); assert.deepEqual(log, []);
    assert.ok(even(tail, 1000 / hz) > 0.99); assert.ok(Math.abs(g.comes - hz) < 2);
  }
});

test('too many pixels: it finds the resolution that holds within seconds, keeps the effects, and stays there', () => {
  const { g, log, tail } = run((p) => ({ gpu: 24 * p, cpu: 4 }), 300);
  assert.equal(g.tier, 2, JSON.stringify(log)); assert.ok(steps(log)[1][0] < 7, 'sharp drop: ' + JSON.stringify(log));
  assert.ok(steps(log).length <= 5, 'one try at going back up, not more: ' + JSON.stringify(log)); assert.ok(even(tail, B) > 0.95);
});

test('it climbs back slowly, one step at a time', () => {
  const { g, log } = run(() => ({ gpu: 6, cpu: 4 }), 120, { start: 4 });
  assert.equal(g.tier, 0); let was = 4, at = 0; for (const l of log) { assert.equal(l[2], was - 1); assert.ok(l[0] - at >= 10); was = l[2]; at = l[0]; }
});

test('a faster screen that cannot be filled: the frames run free, at most the first two steps are paid for it, and never the effects', () => {
  for (const hz of [90, 120, 144]) for (const gpu of [8, 10, 12, 14, 16]) {
    const { g, tail, log, asked } = run((p) => ({ gpu: gpu * (0.3 + 0.7 * p), cpu: 5 }), 240, { hz }), say = `${hz} Hz, ${gpu} ms: ${JSON.stringify(log)}`;
    assert.ok(g.tier <= FREE, say); assert.ok(1000 / mean(tail) > 59, say); assert.ok(asked.length <= 4, say);
  }
  const helps = run((p, now) => ({ gpu: now < 2 ? 3 : 10 * p, cpu: 3 }), 60, { hz: 120 });      // a menu showed what the screen can do
  assert.ok(helps.g.tier > 0 && helps.g.tier <= FREE && even(helps.tail, 1000 / 120) > 0.95, 'where they bring 120 they are taken: ' + JSON.stringify(helps.log));
  const not = run((p, now) => ({ gpu: now < 2 ? 3 : 11, cpu: 3 }), 60, { hz: 120 }); assert.equal(not.g.tier, 0, 'where they bring nothing they are not: ' + JSON.stringify(not.log));
});

test('no step brings 60: the picture keeps its pixels, the frames come as the phone makes them, and nothing hops', () => {
  for (const cost of [() => ({ gpu: 22, cpu: 21 }), () => ({ gpu: 28, cpu: 5 }), (p) => ({ gpu: 24 * Math.max(0.8, p), cpu: 5 })]) {
    const { g, tail, log } = run(cost, 400); assert.equal(g.tier, 0, JSON.stringify(log)); assert.ok(1000 / mean(tail) > 29.5, String(1000 / mean(tail)));
    assert.ok(log.filter((l) => l[0] > 60 && l[2] > 0).length <= 24, 'after the first minute hardly a try: ' + JSON.stringify(log));
  }
});

test('the steps that help stay, and among those that help alike the sharpest: a chip of 22 ms at best is not sent below the step that gives them', () => {
  const { g, log, tail } = run((p) => ({ gpu: 34 * p + 12, cpu: 5 }), 120); assert.ok(1000 / mean(tail) > 29.5 && g.tier < 6, g.tier + ' ' + JSON.stringify(log));
});

test('when the script fills the frame, fewer pixels are not tried one by one: it is asked, then the effects go, for a shadow is a second drawing; and they come back when that was no help', () => {
  const none = run(() => ({ gpu: 4, cpu: 20 }), 40); assert.deepEqual(steps(none.log).map((l) => l[2]), [3, 0], JSON.stringify(none.log)); assert.equal(none.asked.length, 1); const [on, off] = steps(none.log); assert.ok(off[0] - on[0] < 12, 'back within seconds: ' + JSON.stringify(none.log));
  const some = run((p, now, tier) => ({ gpu: 4, cpu: tier < 3 ? 20 : 14 }), 60); assert.deepEqual(steps(some.log).map((l) => l[2]), [3], JSON.stringify(some.log)); assert.ok(even(some.tail, B) > 0.95);
});

test('an iPhone in low power mode (never above 30) keeps its picture, and what it can give is drawn', () => {
  const { g, log, tail } = run(() => ({ gpu: 4, cpu: 4 }), 120, { hz: 30 });
  assert.deepEqual([g.held, g.tier, g.aim], [true, 0, 30], JSON.stringify(log)); assert.ok(even(tail, 1000 / 30) > 0.99);
});

/** A browser that hands out its own beats, whatever the game does: gap(i, t) = ms to the next one. Every beat is drawn.
 *  -> the governor, its log, the seconds at which it was known to be held at 30, and the share of time in which the picture was small. */
function beats(gap, secs, opts = {}) {
  const { work = 6, g = makeGovernor({ start: 0, ...opts }), from = 0 } = opts, log = []; let t = from * 1000 + 1, i = 0, last = t, known = -1, small = 0, long = 0, now = 0; const asked = [], watch = begins(g); if (!opts.g) g.settle(from, 2);
  for (const end = (from + secs) * 1000; t < end; t += gap(i++, t / 1000)) {
    g.beat(t); const why = g.sample(t - last, t / 1000, work); watch(t / 1000, asked); if (g.trial) { small += t - last; now += t - last; long = Math.max(long, now); } else now = 0; last = t; if (why) log.push([+(t / 1000).toFixed(1), why, g.tier, g.heat, g.held]);
    if (known < 0 && g.held) known = t / 1000;
  }
  return { g, log, asked, known, small: small / 1000, long, end: from + secs };
}
const turnBy = (a, b) => (i) => (i % 2 ? b : a) * B;
/** One and three beats in turn, with stretches of twos and now and then a four: 30 a second, but never evenly. */
const ragged = () => { let seed = 11, line = []; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; return () => { if (!line.length) { const r = rnd(); line = r < 0.7 ? [1, 3, 1, 3] : r < 0.9 ? [2, 2, 2] : r < 0.97 ? [1, 2, 3] : [1, 1, 4]; } return line.shift() * B; }; };
const HOLDS = { evenly: () => 2 * B, 'one and three beats in turn': turnBy(1, 3), 'in ones, twos and threes': ragged() };

test('a browser that holds the page at 30: a trial of well under a second tells, and all pixels are back at once', () => {
  for (const [how, gap] of Object.entries(HOLDS)) for (const work of [6, 14]) {
    const say = how + ', script ' + work + ' ms: ', r = beats((i, t) => (t < 10 ? B : gap(i, t)), 90, { work });
    assert.ok(r.known > 10.5 && r.known < 12.5, say + 'known at ' + r.known + ' ' + JSON.stringify(r.log)); assert.deepEqual([r.g.tier, r.g.held, r.g.heat], [0, true, 0], say + JSON.stringify(r.log));
    assert.ok(r.log.every((l) => l[2] === 0), say + 'the picture gave way: ' + JSON.stringify(r.log)); assert.ok(r.long < 850 && r.small < 1.8, `${say} small for ${r.small.toFixed(2)} s in 90, the longest for ${Math.round(r.long)} ms`);
  }
  for (const [how, gap] of Object.entries(HOLDS)) { const r = beats(gap, 60); assert.ok(r.known > 2 && r.known < 4, 'from the first frame on, but not in the first two seconds of a match, ' + how + ': ' + r.known); assert.equal(r.g.tier, 0); }
});

test('the question comes back ever more rarely, and in a fight only the first one of a match is asked', () => {
  const l = beats(() => 2 * B, 1500).asked; assert.ok(l.length <= 5 && l[1] - l[0] > 40, JSON.stringify(l)); for (let i = 2; i < l.length; i++) assert.ok(l[i] - l[i - 1] > 1.9 * (l[i - 1] - l[i - 2]) || l[i] - l[i - 1] > 590, JSON.stringify(l));
  const g = makeGovernor({ start: 0 }); g.settle(0, 2); g.quiet = false; const r = beats(() => 2 * B, 600, { g }); assert.equal(r.asked.length, 1, JSON.stringify(r.log)); assert.equal(g.held, true);
  g.quiet = true; const calm = beats(() => 2 * B, 5, { g, from: r.end }); assert.equal(calm.asked.length, 1, 'then in the first quiet moment');
});

test('uneven beats are not taken for the end of the hold, and the real end is seen within two seconds', () => {
  for (const [how, gap] of Object.entries(HOLDS)) {
    const r = beats(gap, 600); assert.ok(r.log.filter((l) => l[1] !== 'trial').length <= 1, how + ': ' + JSON.stringify(r.log)); assert.equal(r.g.held, true, how);
    const free = beats(() => B, 2, { g: r.g, from: r.end }); assert.deepEqual([r.g.held, r.g.aim, r.g.screen, r.g.tier], [false, 60, 60, 0], how + JSON.stringify(free.log));
  }
});

test('what held 60 before the hold is there again after it, and while it lasts a slow chip gets its pixels back: twice the time for each picture', () => {
  const g = makeGovernor({ start: 0, tries: 1 }), slow = (p) => ({ gpu: 30 * p, cpu: 5 }); run(slow, 40, { g }); const at = g.tier; assert.ok(at > 1, 'step ' + at);
  let t = 40000, last = t; const go = (gap, secs) => { for (const end = t + secs * 1000; t < end; t += gap) { g.beat(t); g.sample(t - last, t / 1000, 5); last = t; } }; g.settle(40, 1); go(2 * B, 90); assert.deepEqual([g.held, g.tier], [true, 0]); go(B, 2); assert.deepEqual([g.held, g.tier], [false, at]);
});

/** A phone whose browser holds the page at 30 and whose chip has two pictures in hand: it needs gpu(pixels) ms for one, so a chip that is a little too slow loses a beat now and then. other: the share of
 *  beats lost to something fewer pixels do not help. -> the governor, its log, the pictures a second and the mean step of the last 40 s, and how unevenly they came (ms) */
function heldPhone(gpu, secs, { noise = 0.08, from = 7, other = 0 } = {}) {
  const g = makeGovernor({ start: 0, tries: 1 }), ends = [], log = [], late = []; let seed = from, t = 1, done = 0, last = 0, sum = 0; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; g.settle(0, 3);
  for (; t < secs * 1000; t += 2 * B) {
    while (ends.length && ends[0] <= t) ends.shift(); if (ends.length > 1 || rnd() < other) continue; g.beat(t); const why = g.sample(t - last, t / 1000, 5); if (why) log.push([+(t / 1000).toFixed(1), why, g.tier, g.heat, g.held]);
    if (t > (secs - 40) * 1000) { late.push(t - last); sum += g.tier; } last = t; done = Math.max(done, t + 5) + gpu(drawn(g)) * (1 - noise + 2 * noise * rnd()); ends.push(done);
  }
  const m = mean(late); return { g, log, rate: 1000 / m, step: sum / late.length, uneven: Math.sqrt(late.reduce((a, b) => a + (b - m) ** 2, 0) / late.length) };
}

test('held at 30 and too slow even for that: fewer pixels bring the even 30, a step or two, no more', () => {
  for (const ms of [36, 38, 42, 48, 55, 60]) for (const from of [7, 991, 40503]) { const r = heldPhone((p) => ms * (0.3 + 0.7 * p), 120, { from }), say = `${ms} ms, seed ${from}: ${r.rate.toFixed(1)} a second, uneven by ${r.uneven.toFixed(1)} ms ${JSON.stringify(r.log)}`; assert.equal(r.g.thirty, true, say); assert.ok(r.rate > 28.5 && r.uneven < 7, say); assert.ok(r.g.tier <= 4, say); }
  const r = heldPhone(() => 20, 120); assert.deepEqual([r.g.tier, r.g.held], [0, true], JSON.stringify(r.log)); assert.ok(r.log.every((l) => l[2] === 0));
});

test('held at 30 and some beats are lost to something else: fewer pixels do not bring them back, so the picture keeps its pixels, or has them back soon', () => {
  for (const other of [0.05, 0.08, 0.12]) { const l = Array.from({ length: 20 }, (_, i) => heldPhone(() => 20, 300, { from: i * 101 + 108, other })), step = mean(l.map((r) => r.step)), say = `${other}: steps at the end ${l.map((r) => r.g.tier)}`; assert.ok(step < 0.6, step.toFixed(2) + ' ' + say); assert.ok(l.filter((r) => r.step >= 1).length <= 6, say); for (const r of l) assert.ok(r.rate > 30 * (1 - other) - 1, say); }
});

/** Made up after the beats of a held phone that was filmed: after a short beat nearly always a long one, stretches of twos, of ones and twos, now and then two or three short ones together. */
function heldLine() { let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, line = []; while (line.length < 2600) { const r = rnd(); line.push(...(r < 0.5 ? [1, 3, 1, 3, 1, 3] : r < 0.66 ? [2, 2, 2] : r < 0.78 ? [1, 2, 3, 2] : r < 0.88 ? [1, 1, 3, 3] : r < 0.95 ? [1, 2, 1, 2, 1, 4] : [1, 1, 1, 4, 3])); } return line; }
test('uneven beats, begun at any one of them, in the first match or after ten smooth seconds: known within six seconds, and hardly ever is a step taken', () => {
  const line = heldLine(); let late = 0, soft = 0, most = 0, deep = 0, never = 0, n = 0, left = 0; for (const smooth of [0, 600]) for (let s = 0; s < 900; s += 3) {
    const g = makeGovernor({ start: 0, tries: 1 }); g.settle(0, 2); let t = 0, last = 0, known = -1, below = 0; for (let i = 0; i < smooth + 900; i++) { t += (i < smooth ? 1 : line[s + i - smooth]) * B; g.beat(t); g.sample(t - last, t / 1000, 4); if (g.tier > 0) below += t - last; deep = Math.max(deep, g.tier); last = t; if (known < 0 && g.held) known = (t - smooth * B) / 1000; }
    n++; if (known < 0) never++; if (known > 6) late++; if (below) soft++; if (g.tier) left++; most = Math.max(most, below);
  }
  assert.ok(never <= 0.01 * n && late <= 0.02 * n, `${never} never, ${late} late of ${n}`); assert.ok(soft < 0.05 * n && left <= 0.01 * n, `${soft} of ${n} lost a step, the longest for ${Math.round(most)} ms, the deepest ${deep}, ${left} to the end`);
});

test('a chip that needs two beats for a frame looks the same and is not the same: fewer pixels help, and within a second or two it is at 60', () => {
  for (const noise of [0.02, 0.15]) {
    const { g, log, tail } = run((p) => ({ gpu: 25 * p, cpu: 5 }), 120, { noise }); assert.equal(g.held, false, JSON.stringify(log)); assert.ok(g.tier >= 1 && g.tier <= 4, JSON.stringify(log)); assert.ok(even(tail, B) > 0.9, String(even(tail, B)));
    assert.ok(steps(log)[0][0] < 3.5, 'the first step: ' + JSON.stringify(log));
  }
});

test('however slow a phone is by itself, it is never taken for a held one, and it gets to 60 where fewer pixels bring it there', () => {
  for (const noise of [0.04, 0.15, 0.25]) for (const gpu of [28, 30, 34, 40, 45, 50]) for (let k = 1; k <= 6; k++) {
    const { g, log, tail } = run((p) => ({ gpu: gpu * p, cpu: 5 }), 60, { noise, from: k * 977 }), say = `${gpu} ms, noise ${noise}, seed ${k}: ${JSON.stringify(log)}`;
    assert.equal(g.held, false, say); assert.ok(1000 / mean(tail) > 45, say);
  }
});

test('60 in the menu and 30 from the first seconds of the match: the ladder aims for 30, but nobody is told that it was the browser', () => {
  const g = makeGovernor({ start: 0, tries: 1 }); beats(() => B, 10, { g }); g.begin(); g.settle(10, 2); const r = beats(() => 2 * B, 120, { g, from: 10 }); assert.deepEqual([g.thirty, g.aim, g.held, g.tier], [true, 30, false, 0], JSON.stringify(r.log)); assert.equal(r.known, -1);
  const h = makeGovernor({ start: 0, tries: 1 }); beats(() => 2 * B, 10, { g: h }); h.begin(); h.settle(10, 2); beats(() => 2 * B, 20, { g: h, from: 10 }); assert.equal(h.held, true, 'held in the menu already');
});

test('taken for held by mistake: when the beats come faster it is over at once', () => {
  const g = makeGovernor({ start: 0, tries: 1 }); beats(() => 2 * B, 10, { g }); assert.equal(g.held, true); const r = beats(() => B, 3, { g, from: 10 }); assert.deepEqual([g.held, g.tier], [false, 0]); assert.ok(r.log[0][0] < 12);
});

test('something else fills the chip in a frame (the network of real cover): what comes after it answers nothing', () => {
  const ask = (busy) => { const g = makeGovernor({ start: 0 }); let any = false; for (let i = 1; i < 200; i++) { g.busy = busy; g.beat(i * 2 * B); any = any || g.trial; } return [g.held, any]; }; assert.deepEqual([ask(false), ask(true)], [[true, true], [false, false]]);
});

test('while it is being found out, nobody else is to judge by these frames; and hands that are off are left alone', () => {
  const g = makeGovernor({ start: 0 }); let first = -1, t = 1; for (let i = 0; i < 600; i++) { t += i < 300 ? B : 2 * B; g.beat(t); if (first < 0 && g.asking) first = t - 1 - 300 * B; } assert.ok(first > 0 && first < 700, 'after ' + first + ' ms'); assert.equal(g.asking, false, 'and then it is known');
  const f = makeGovernor({ start: 2, frozen: true }), r = beats(() => 2 * B, 20, { g: f }); assert.deepEqual([r.log.length, r.small, f.tier], [0, 0, 2], 'a picture that is pinned is never touched'); assert.ok(Math.abs(f.comes - 30) < 0.5);
  const h = makeGovernor({ start: 0, frozen: true, asks: true }); h.quiet = false; assert.equal(beats(() => 2 * B, 20, { g: h }).asked.length, 0, 'quality High: not a moment of a match is less sharp'); h.quiet = true; const q = beats(() => 2 * B, 20, { g: h, from: 20 }); assert.deepEqual([h.held, h.tier, q.long < 850], [true, 0, true], 'but in a menu the phone check may find it out');
  const slow = makeGovernor({ start: 0, frozen: true, asks: true }); run((p) => ({ gpu: 25 * p, cpu: 5 }), 60, { g: slow }); assert.equal(slow.held, false, 'and not of a phone that is only slow');
});

test('a phase begins or another app was in front: a trial that is cut short says nothing and is asked again', () => {
  const g = makeGovernor({ start: 0 }); let t = 0; const go = (n, ms = 2 * B) => { for (let i = 0; i < n; i++) { t += ms; g.beat(t); g.sample(ms, t / 1000, 4); } }; go(1); while (!g.trial) go(1); g.settle(t / 1000, 2); assert.deepEqual([g.trial, g.held], [false, false]); go(40); assert.equal(g.trial, false, 'not in the seconds after'); go(200); assert.equal(g.held, true);
  const h = makeGovernor({ start: 0 }); t = 0; const on = (ms) => { t += ms; h.beat(t); h.sample(ms, t / 1000, 4); }; on(2 * B); while (!h.trial) on(2 * B); on(4000); assert.equal(h.trial, false); for (let i = 0; i < 300; i++) on(B); assert.deepEqual([h.held, h.tier], [false, 0]);
});

test('heat: the same work takes longer minute by minute; the resolution and the detector give way before a frame is lost', () => {
  let lateBefore = 0;
  const { g, log } = run((p, now) => { const c = 7 * (1 + Math.min(0.9, Math.max(0, now - 60) / 120)); if (c > 16.6) lateBefore++; return { gpu: c, cpu: c }; }, 240);
  const hot = log.find((l) => l[3] > 0);
  assert.ok(hot && hot[0] < 130, JSON.stringify(log)); assert.equal(hot[2], 0, 'nothing else changed'); assert.equal(lateBefore, 0);
  assert.ok(g.heat >= 1);
});

test('no heat is seen in work that only goes up and down with the fight', () => {
  const { g } = run((p, now) => { const c = 6 + 1.2 * Math.sin(now * 0.7) + (Math.floor(now / 9) % 3 === 0 ? 1 : 0); return { gpu: c, cpu: c }; }, 300);
  assert.equal(g.heat, 0);
});

test('the clock of an iPhone ticks in whole milliseconds: steady work is no heat, and real heat is seen all the same', () => {
  const read = (work, secs) => {
    const g = makeGovernor({ start: 0 }); let seed = 5, t = 0, last = 0, first = 0; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; g.settle(0, 2);
    while (t < secs * 1000) { t += B; g.beat(t); const w = work(t / 1000) * (0.9 + 0.2 * rnd()), a = t + rnd() * 3; g.sample(t - last, t / 1000, Math.floor(a + w) - Math.floor(a)); last = t; if (g.heat && !first) first = t / 1000; } return first;
  };
  for (const w of [2.2, 2.6, 3.3, 3.45, 3.5, 3.6, 4.5, 5.5]) assert.equal(read(() => w, 600), 0, 'steady ' + w + ' ms');
  for (const w of [2.2, 3, 4]) { const at = read((t) => w * (1 + 0.4 * Math.min(1, Math.max(0, t - 90) / 60)), 400); assert.ok(at > 100 && at < 190, w + ' ms, 40 % more within a minute: seen at ' + at); }
});

test('cooled down again: the heat is taken back after two quiet minutes', () => {
  const { g, log } = run((p, now) => { const c = now < 60 ? 7 : now < 150 ? 10 : 6.5; return { gpu: c, cpu: c }; }, 420);
  assert.ok(log.some((l) => l[3] === 1)); assert.equal(g.heat, 0, JSON.stringify(log));
});

test('hitches are not a slow phone: single long frames, a tab switch, a recorded start of a match', () => {
  const g = makeGovernor({ start: 0 }); let now = 0, small = false;
  const feed = (list) => { for (const ms of list) { now += ms / 1000; g.beat(now * 1000); g.sample(ms, now, 4); small = small || g.trial; } };
  for (let i = 0; i < 40; i++) feed([...Array(50).fill(16.7), 33.4, 50, 16.7]);
  feed([400, 3000, 16.7]);
  // recorded at Go on a phone: a burst of long frames, then smooth
  feed([16.7, 16.6, 83.4, 50, 33.3, 16.7, 16.7, 33.4, 16.6, 16.7, 16.7, ...Array(120).fill(16.7)]);
  assert.deepEqual([g.tier, small], [0, false]);
});

test('a frozen governor never moves, and limits hold', () => {
  const f = makeGovernor({ start: 3, frozen: true }); let any = '';
  for (let i = 0; i < 600; i++) { f.beat(i * 60); any = any || f.sample(60, i * 0.06, 50); }
  assert.equal(any, ''); assert.equal(f.tier, 3);
  assert.equal(run(() => ({ gpu: 3, cpu: 3 }), 90, { start: 4, lo: 4 }).g.tier, 4);
  assert.ok(run((p) => ({ gpu: 60 * p, cpu: 5 }), 60, { start: 0, hi: 1 }).g.tier <= 1);
});

test('a phone right on the edge does not swing: few changes in ten minutes', () => {
  const { log, asked } = run((p, now) => ({ gpu: (15.2 + 2.2 * Math.sin(now / 25)) * p, cpu: 5 }), 600);
  assert.ok(steps(log).length <= 9 && asked.length <= 6, steps(log).length + ' ' + JSON.stringify(log));
});

test('menu flight is a closed, slow loop that keeps clear of every box and the perimeter', () => {
  const p = [0, 0, 0, 0, 0, 0], total = Engine.FLIGHT_SECONDS;
  const a = Engine.flightPose(0, [0, 0, 0, 0, 0, 0]).slice(), b = Engine.flightPose(total, [0, 0, 0, 0, 0, 0]).slice();
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, 'loop closes');
  let prev = null, maxSpeed = 0, minClear = 1e9, minLook = 1e9;
  for (let t = 0; t <= total; t += 1 / 30) {
    Engine.flightPose(t, p);
    if (prev) maxSpeed = Math.max(maxSpeed, Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) * 30);
    prev = p.slice();
    assert.ok(p[1] > 1.1 && p[1] < 13, 'height ' + p[1].toFixed(2) + ' at ' + t.toFixed(1));
    minLook = Math.min(minLook, Math.hypot(p[3] - p[0], p[4] - p[1], p[5] - p[2]));
    for (const box of ARENA.boxes) {
      const tower = box.kind === 'tower';                         // the deck, cabin and roof overhang the tower's footprint
      const w = box.w + (tower ? 1.0 : 0), d = box.d + (tower ? 1.0 : 0), h = box.h + (tower ? 4.2 : 0);
      const dx = Math.max(Math.abs(p[0] - box.x) - w / 2, 0), dz = Math.max(Math.abs(p[2] - box.z) - d / 2, 0), dy = Math.max(p[1] - h, 0);
      minClear = Math.min(minClear, Math.hypot(dx, dy, dz));
    }
    if (p[1] < 5.2) assert.ok(Math.min(ARENA.w / 2 - Math.abs(p[0]), ARENA.d / 2 - Math.abs(p[2])) > 0.9, 'inside the wall at ' + t.toFixed(1));
  }
  assert.ok(maxSpeed < 3.2, 'max speed ' + maxSpeed.toFixed(2) + ' m/s');
  assert.ok(minClear > 0.55, 'closest pass ' + minClear.toFixed(2) + ' m');
  assert.ok(minLook > 4, 'the look target never collapses onto the camera');
});

test('the key light comes from above in both worlds, and on the range from where the sun was baked', () => {
  for (const k of ['ar', 'sim']) { const d = Engine.KEYS[k]; assert.ok(Math.abs(Math.hypot(d[0], d[1], d[2]) - 1) < 1e-9 && d[1] > 0.5, k); }
  assert.ok(Engine.KEYS.sim[0] < 0 && Engine.KEYS.sim[2] > 0, 'afternoon sun, south-west');
});

// ---- light from the camera picture (SPEC 13.20) ----
const lightOf = (luma, r = luma, g = luma, b = luma) => Engine.lightFor(luma, r, g, b, { level: 0, r: 0, g: 0, b: 0 });

test('camLight is neutral until a camera picture says otherwise (the range has no camera)', () => {
  assert.deepEqual({ level: Engine.camLight.level, r: Engine.camLight.r, g: Engine.camLight.g, b: Engine.camLight.b }, { level: 1, r: 1, g: 1, b: 1 });
});

test('lampShare: the lamps take one part of the light and the exposure the rest, and together they are the level', () => {
  assert.equal(Engine.lampShare(1), 1, 'neutral');
  for (const level of [0.35, 0.6, 1, 1.23, 1.6]) {
    const lamps = Engine.lampShare(level), expo = level / lamps;
    assert.ok(Math.abs(lamps * expo - level) < 1e-12, 'level ' + level);
    assert.ok(level < 1 ? lamps < 1 && lamps > level && expo < 1 && expo > level : lamps >= 1 && lamps <= level, 'both shares lie between neutral and the level: ' + lamps);
  }
  assert.ok(Math.abs(Engine.lampShare(0.35) - Math.pow(0.35, 0.6)) < 1e-9, 'three fifths of it (as an exponent) go to the lamps');
  for (const junk of [NaN, undefined, null, -1, 0, Infinity, 'x']) assert.equal(Engine.lampShare(junk), 1, 'junk ' + junk);
});

test('lightFor: mid-grey is neutral, a dark room about 0.35, sunlight about 1.6, and it never falls as the picture brightens', () => {
  assert.ok(Math.abs(lightOf(118).level - 1) < 0.03, 'mid-grey ' + lightOf(118).level);
  for (const dark of [0, 8, 13, 20]) assert.equal(lightOf(dark).level, 0.35, 'luma ' + dark);
  assert.ok(lightOf(38).level > 0.35 && lightOf(38).level < 0.55, 'the too-dark limit is already dim: ' + lightOf(38).level);
  for (const sun of [235, 255]) assert.equal(lightOf(sun).level, 1.6, 'luma ' + sun);
  assert.ok(lightOf(215).level > 1.45, 'a sunlit picture ' + lightOf(215).level);
  assert.ok(lightOf(152).level > 1.1 && lightOf(152).level < 1.35, 'a bright room ' + lightOf(152).level);
  assert.ok(lightOf(97).level > 0.75 && lightOf(97).level < 0.95, 'a shaded street ' + lightOf(97).level);
  let prev = 0;
  for (let l = 0; l <= 255; l++) { const v = lightOf(l).level; assert.ok(v >= prev, 'falls at luma ' + l); prev = v; }
});

test('lightFor: the tint is gentle, follows the picture, keeps its brightness, and ignores the colour noise of a dark picture', () => {
  assert.deepEqual([lightOf(128).r, lightOf(128).g, lightOf(128).b], [1, 1, 1], 'grey has no tint');
  const warm = lightOf(0.2126 * 200 + 0.7152 * 150 + 0.0722 * 90, 200, 150, 90);       // a lamp-lit room
  assert.ok(warm.r > 1.03 && warm.b < 0.95 && warm.r > warm.g && warm.g > warm.b, JSON.stringify(warm));
  const cool = lightOf(0.2126 * 147 + 0.7152 * 182 + 0.0722 * 210, 147, 182, 210);     // open shade under a blue sky
  assert.ok(cool.b > 1.03 && cool.r < 0.97, JSON.stringify(cool));
  for (const [r, g, b] of [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [200, 150, 90], [20, 60, 250]]) {
    const t = lightOf(0.2126 * r + 0.7152 * g + 0.0722 * b, r, g, b);
    for (const c of [t.r, t.g, t.b]) assert.ok(c >= 0.8 && c <= 1.2, 'gentle: ' + JSON.stringify(t));
    assert.ok(Math.abs(0.2126 * t.r + 0.7152 * t.g + 0.0722 * t.b - 1) < 0.02, 'the tint does not change how bright things are: ' + JSON.stringify(t));
  }
  const noise = lightOf(4, 9, 3, 1);
  assert.ok(Math.abs(noise.r - 1) < 0.01 && Math.abs(noise.b - 1) < 0.01, 'a black picture has no colour to follow: ' + JSON.stringify(noise));
});

test('lightFor: a sample that is not a number is neutral light', () => {
  for (const bad of [NaN, undefined, -1, Infinity]) assert.deepEqual(lightOf(bad, 50, 60, 70), { level: 1, r: 1, g: 1, b: 1 }, String(bad));
});

test('lightStep: the light follows a new sample over about a second, at any frame rate, and never overshoots', () => {
  const run = (fps, secs, from = 1, to = 0.35) => {
    const cur = { level: from, r: 1, g: 1, b: 1 }, target = { level: to, r: 1.1, g: 1, b: 0.9 };
    let lo = Math.min(from, to), hi = Math.max(from, to);
    for (let i = 0; i < Math.round(fps * secs); i++) { Engine.lightStep(cur, target, 1 / fps); assert.ok(cur.level >= lo - 1e-9 && cur.level <= hi + 1e-9, 'overshoot'); }
    return cur;
  };
  const done = (c) => (1 - c.level) / 0.65;
  assert.ok(done(run(60, 0.1)) < 0.2, 'no jump in the first tenth of a second: ' + done(run(60, 0.1)));
  assert.ok(done(run(60, 1)) > 0.7 && done(run(60, 1)) < 0.92, 'most of the way after one second: ' + done(run(60, 1)));
  assert.ok(done(run(60, 3)) > 0.99, 'there after three');
  assert.ok(Math.abs(run(30, 1).level - run(120, 1).level) < 0.005, 'the same at 30 and 120 frames a second');
  assert.ok(Math.abs(run(60, 1).r - 1.1) < 0.03 && Math.abs(run(60, 1).b - 0.9) < 0.03, 'the tint moves with it');
  const still = { level: 0.8, r: 1, g: 1, b: 1 };
  Engine.lightStep(still, { level: 0.35, r: 1, g: 1, b: 1 }, 0);
  assert.equal(still.level, 0.8, 'a paused frame changes nothing');
  Engine.lightStep(still, { level: 0.35, r: 1, g: 1, b: 1 }, NaN);
  assert.equal(still.level, 0.8, 'nor does a frame time that is not a number');
});

test('lightStep: one odd sample (a hand over the lens for a second) dims the light only part of the way, and it comes back', () => {
  const cur = { level: 1, r: 1, g: 1, b: 1 }, dark = { level: 0.35, r: 1, g: 1, b: 1 }, lit = { level: 1, r: 1, g: 1, b: 1 };
  let maxStep = 0, prev = 1;
  for (let i = 0; i < 60; i++) { Engine.lightStep(cur, dark, 1 / 60); maxStep = Math.max(maxStep, Math.abs(cur.level - prev)); prev = cur.level; }
  const dip = cur.level;
  for (let i = 0; i < 180; i++) { Engine.lightStep(cur, lit, 1 / 60); maxStep = Math.max(maxStep, Math.abs(cur.level - prev)); prev = cur.level; }
  assert.ok(dip > 0.4 && dip < 0.6, 'dip to ' + dip);
  assert.ok(cur.level > 0.99, 'back at ' + cur.level);
  assert.ok(maxStep < 0.02, 'no frame changes the light by more than 2 % of neutral: ' + maxStep);
});

// ---- which side the room's light comes from (engine.js roomLook / roomSide): eight column means a second, by compass
const looks = (sun, turns) => { const m = Engine.makeRoom(); for (let i = 0; i < turns.length; i++) { const cols = new Float32Array(8); for (let c = 0; c < 8; c++) { const az = turns[i] + (c + 0.5) / 8 * 62 - 31, d = Math.abs(((az - sun + 540) % 360) - 180); cols[c] = 0.12 + (d < 25 ? 0.75 : 0.25 * Math.max(0, 1 - d / 120)); } Engine.roomLook(m, cols, turns[i], 62); } return m; };
test('light side: after looking round, the bright window tells where the light comes from', () => {
  for (const sun of [0, 80, 170, 300]) {
    const o = Engine.roomSide(looks(sun, [0, 50, 100, 150, 200, 250, 300, 350]), [0, 0, 0]);
    assert.ok(o[2] > 0.5, 'sure of it: ' + o[2]);
    const got = Math.atan2(o[0], -o[1]) * 180 / Math.PI, off = Math.abs(((got - sun + 540) % 360) - 180); assert.ok(off < 20, sun + ' -> ' + got);
  }
});
test('light side: an even room, or one single look, says nothing', () => {
  const m = Engine.makeRoom(); for (let a = 0; a < 360; a += 45) Engine.roomLook(m, new Float32Array(8).fill(0.3), a, 62);
  assert.equal(Engine.roomSide(m, [0, 0, 0])[2], 0);
  assert.equal(Engine.roomSide(looks(10, [0]), [0, 0, 0])[2], 0);
  assert.equal(Engine.roomSide(Engine.makeRoom(), [0, 0, 0])[2], 0);
});
test('light side: junk columns are left out', () => {
  const m = looks(90, [0, 60, 120, 180, 240, 300]), a = Engine.roomSide(m, [0, 0, 0]).slice(); Engine.roomLook(m, null, 90, 62); Engine.roomLook(m, new Float32Array(8).fill(NaN), 270, 62); Engine.roomLook(m, new Float32Array(8), NaN, 62);
  assert.deepEqual(Engine.roomSide(m, [0, 0, 0]), a);
});
