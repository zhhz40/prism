// Engine pure logic: the frame-time governor (adaptive quality) and the menu flight path.
//   node --test test/unit/engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../src/render/engine.js';
import { makeGovernor, ladderFor, gpuClass, PR_CAP } from '../../src/render/governor.js';
import { ARENA } from '../../src/core/arena.js';

/** A made-up phone on a screen of `hz`: cost(tier, now) = { gpu, cpu } ms a frame. Frames end on the screen's beat, as in a
 *  browser. Returns the governor, a log of [seconds, tier, rate, heat] and the frame times of the last ten seconds. */
function run(cost, secs, opts = {}) {
  const { hz = 60, noise = 0.04, ...o } = opts, g = makeGovernor({ start: 0, ...o }), log = [[0, g.tier, g.rate, g.heat]], v = 1000 / hz, tail = [];
  let t = 0, busy = 0, last = 0, seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.settle(0, 2);
  while (t < secs * 1000) {
    t += v; if (t < busy) continue;                                    // still busy with the last one: this beat is missed
    if (!g.pass(t)) continue;
    const c = cost(g.tier, t / 1000), k = 1 - noise + 2 * noise * rnd();
    busy = t + Math.max(c.gpu || 0, c.cpu || 0) * k - 0.01;
    const ms = last ? t - last : v; last = t;
    if (t > (secs - 10) * 1000) tail.push(ms);
    if (g.sample(ms, t / 1000, (c.cpu || 0) * k)) log.push([+(t / 1000).toFixed(1), g.tier, g.rate, g.heat]);
  }
  return { g, log, tail };
}
const px = [1, 0.74, 0.55, 0.55, 0.38, 0.38, 0.25];                    // pixels a tier draws, as a share
const even = (l, ms) => l.filter((x) => Math.abs(x - ms) < 1).length / l.length;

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

test('a phone with power to spare stays at the best picture and the rate of its own screen', () => {
  for (const hz of [60, 90, 120]) {
    const { g, log, tail } = run(() => ({ gpu: 5, cpu: 3 }), 90, { hz });
    assert.deepEqual([g.tier, g.rate, g.heat, g.hz], [0, hz, 0, hz]);
    assert.equal(log.length, 1, JSON.stringify(log));
    assert.ok(even(tail, 1000 / hz) > 0.99);
  }
});

test('too many pixels: it finds the resolution that holds within seconds, keeps the effects, and stays there', () => {
  const { g, log, tail } = run((t) => ({ gpu: 24 * px[t], cpu: 4 }), 300);
  assert.equal(g.tier, 2); assert.equal(g.rate, 60);
  assert.ok(log[2][0] < 9, 'sharp drop: ' + JSON.stringify(log));
  assert.ok(log.length <= 5, 'one try at going back up, not more: ' + JSON.stringify(log));
  assert.ok(even(tail, 16.7) > 0.95);
});

test('it climbs back slowly, one step at a time', () => {
  const { g, log } = run(() => ({ gpu: 6, cpu: 4 }), 120, { start: 4 });
  assert.equal(g.tier, 0);
  for (let i = 1; i < log.length; i++) { assert.equal(log[i][1], log[i - 1][1] - 1); assert.ok(log[i][0] - log[i - 1][0] >= 10); }
});

test('a 120 Hz phone that cannot hold 120 plays an even 60 with a sharp picture, not a soft uneven 90', () => {
  const { g, tail, log } = run((t) => ({ gpu: 14 * Math.max(0.7, px[t]), cpu: 5 }), 240, { hz: 120 });
  assert.equal(g.rate, 60, JSON.stringify(log)); assert.equal(g.tier, 0);
  assert.ok(even(tail, 1000 / 60) > 0.97, 'even: ' + even(tail, 1000 / 60));
});

test('the last step is an even 30, and it does not hop back and forth', () => {
  const { g, tail, log } = run(() => ({ gpu: 22, cpu: 21 }), 400, {});
  assert.equal(g.rate, 30); assert.ok(even(tail, 1000 / 30) > 0.97);
  const at = log.findIndex((l) => l[2] === 30);
  assert.ok(at > 0 && at <= 6 && log[at][0] < 15 && log.slice(at).every((l) => l[2] === 30), JSON.stringify(log));
  for (let i = at + 1; i < log.length; i++) assert.ok(log[i][1] < log[i - 1][1], 'then only the picture gets better: ' + JSON.stringify(log));
});

test('a phone whose graphics cannot do 60 at all: 30 for good after one try', () => {
  const { g, log, tail } = run((t) => ({ gpu: 24 * Math.max(0.8, px[t]), cpu: 5 }), 600);
  assert.equal(g.rate, 30); assert.ok(even(tail, 1000 / 30) > 0.97);
  assert.ok(log.filter((l, i) => i && l[2] !== log[i - 1][2]).length <= 3, JSON.stringify(log));
});

test('when the script fills the frame, fewer pixels are not tried one by one: the effects go', () => {
  const { log } = run((t) => ({ gpu: 4, cpu: t < 3 ? 20 : 12 }), 60);
  assert.equal(log[1][1], 3, JSON.stringify(log));
});

test('an iPhone in low power mode (never above 30) keeps its picture', () => {
  const { g, log } = run(() => ({ gpu: 4, cpu: 4 }), 120, { hz: 30 });
  assert.equal(g.capped, true); assert.equal(g.rate, 30); assert.equal(g.tier, 0, JSON.stringify(log));
  assert.ok(log.length <= 4);
});

test('low power mode ends (the phone is charging): the full rate is taken up again', () => {
  const g = makeGovernor({ start: 0 }); let t = 0; g.settle(0, 1);
  const go = (ms, secs) => { for (const end = t + secs * 1000; t < end;) { t += ms; if (g.pass(t)) g.sample(ms, t / 1000, 4); } };
  go(33.3, 40); assert.equal(g.rate, 30);
  go(16.67, 5); assert.equal(g.rate, 60);
});

test('heat: the same work takes longer minute by minute; the resolution and the detector give way before a frame is lost', () => {
  let lateBefore = 0;
  const { g, log } = run((t, now) => { const c = 7 * (1 + Math.min(0.9, Math.max(0, now - 60) / 120)); if (c > 16.6) lateBefore++; return { gpu: c, cpu: c }; }, 240);
  const hot = log.find((l) => l[3] > 0);
  assert.ok(hot && hot[0] < 130, JSON.stringify(log)); assert.equal(hot[1], 0, 'nothing else changed'); assert.equal(lateBefore, 0);
  assert.ok(g.heat >= 1);
});

test('no heat is seen in work that only goes up and down with the fight', () => {
  const { g } = run((t, now) => { const c = 6 + 1.2 * Math.sin(now * 0.7) + (Math.floor(now / 9) % 3 === 0 ? 1 : 0); return { gpu: c, cpu: c }; }, 300);
  assert.equal(g.heat, 0);
});

test('cooled down again: the heat is taken back after two quiet minutes', () => {
  const { g, log } = run((t, now) => { const c = now < 60 ? 7 : now < 150 ? 10 : 6.5; return { gpu: c, cpu: c }; }, 420);
  assert.ok(log.some((l) => l[3] === 1)); assert.equal(g.heat, 0, JSON.stringify(log));
});

test('hitches are not a slow phone: single long frames, a tab switch, a recorded start of a match', () => {
  const g = makeGovernor({ start: 0 }); let now = 0;
  const feed = (list) => { for (const ms of list) { now += ms / 1000; g.sample(ms, now, 4); } };
  for (let i = 0; i < 40; i++) feed([...Array(50).fill(16.7), 33.4, 50, 16.7]);
  feed([400, 3000, 16.7]);
  // recorded at Go on a phone: a burst of long frames, then smooth
  feed([16.7, 16.6, 83.4, 50, 33.3, 16.7, 16.7, 33.4, 16.6, 16.7, 16.7, ...Array(120).fill(16.7)]);
  assert.equal(g.tier, 0);
});

test('a frozen governor never moves, and limits hold', () => {
  const f = makeGovernor({ start: 3, frozen: true }); let any = '';
  for (let i = 0; i < 600; i++) any = any || f.sample(60, i * 0.06, 50);
  assert.equal(any, ''); assert.equal(f.tier, 3); assert.equal(f.pass(1) && f.pass(9), true);
  assert.equal(run(() => ({ gpu: 3, cpu: 3 }), 90, { start: 4, lo: 4 }).g.tier, 4);
  assert.equal(run(() => ({ gpu: 60, cpu: 60 }), 60, { start: 0, hi: 1 }).g.tier, 1);
});

test('a phone right on the edge does not swing: few changes in ten minutes', () => {
  const { log } = run((t, now) => ({ gpu: (15.2 + 2.2 * Math.sin(now / 25)) * px[t], cpu: 5 }), 600);
  assert.ok(log.length <= 9, log.length + ' ' + JSON.stringify(log));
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
