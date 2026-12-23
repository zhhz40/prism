// Engine pure logic: the frame-time governor (adaptive quality) and the menu flight path.
//   node --test test/unit/engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../src/render/engine.js';
import { ARENA } from '../../src/core/arena.js';

/** Feed the governor frame times that depend on its tier; returns the governor and a log of [seconds, tier]. */
function run(msForTier, start, secs, maxFails = 3, lo = 0, hi = 5) {
  const g = Engine.makeGovernor(lo, hi, start, false, maxFails), log = [[0, g.tier]];
  let now = 0, seed = 7;
  const jitter = () => { seed = (seed * 16807) % 2147483647; return 0.97 + 0.06 * (seed / 2147483647); };
  g.settle(0, 3);
  while (now < secs) {
    const ms = msForTier(g.tier, now) * jitter();
    now += ms / 1000;
    if (g.sample(ms, now)) log.push([+now.toFixed(1), g.tier]);
  }
  return { g, log };
}

test('quality ladder runs from pixel ratio 2 at quality 2 down to 0.75 at quality 0', () => {
  assert.deepEqual(Engine.TIERS[0], [2, 2]);
  assert.deepEqual(Engine.TIERS[Engine.TIERS.length - 1], [0.75, 0]);
  for (let i = 1; i < Engine.TIERS.length; i++) {
    assert.ok(Engine.TIERS[i][0] <= Engine.TIERS[i - 1][0], 'pixel ratio never rises down the ladder');
    assert.ok(Engine.TIERS[i][1] <= Engine.TIERS[i - 1][1], 'quality never rises down the ladder');
  }
});

test('a fast device climbs to the best tier, one step at a time', () => {
  const { g, log } = run(() => 16.7, 3, 60, 1);
  assert.equal(g.tier, 0);
  assert.deepEqual(log.map((l) => l[1]), [3, 2, 1, 0]);
  for (let i = 2; i < log.length; i++) assert.ok(log[i][0] - log[i - 1][0] >= 6, 'at least 6 s of fast frames between steps up');
});

test('a slow device falls to the lowest tier within a few seconds', () => {
  const { g, log } = run((t) => 60 - t * 4, 2, 60, 1);
  assert.equal(g.tier, 5);
  assert.ok(log[log.length - 1][0] < 15);
});

test('a step up that does not hold is undone and, on a phone, not tried again', () => {
  const { g, log } = run((t) => (t <= 2 ? 26 : 16), 2, 300, 1);
  assert.equal(g.tier, 3);
  assert.deepEqual(log.map((l) => l[1]), [2, 3, 2, 3]);
});

test('on desktop the failed step is retried with a growing back-off, then given up', () => {
  const { g, log } = run((t) => (t <= 2 ? 26 : 16), 2, 1200, 3);
  assert.equal(g.tier, 3);
  const ups = log.filter((l, i) => i > 0 && l[1] < log[i - 1][1]).map((l) => l[0]);
  assert.equal(ups.length, 3);
  assert.ok(ups[2] - ups[1] > ups[1] - ups[0], 'back-off grows');
});

test('steady 50 fps sits in the hysteresis band and never moves', () => {
  const { g, log } = run(() => 20, 2, 120, 1);
  assert.equal(g.tier, 2);
  assert.equal(log.length, 1);
});

test('a browser capped at 30 Hz is recognised and quality is handed back', () => {
  const { g } = run(() => 33.3, 2, 120, 1);
  assert.equal(g.capped, true);
  assert.ok(g.tier <= 2, 'tier ' + g.tier);
});

test('long gaps (tab switches) are ignored, frozen governors never move, limits hold', () => {
  const spiky = run((t, now) => (Math.floor(now * 3) % 20 === 0 ? 400 : 16.7), 3, 60, 1);
  assert.equal(spiky.g.tier, 0);
  const fz = Engine.makeGovernor(0, 5, 3, true, 1);
  let changed = false;
  for (let i = 0; i < 600; i++) changed = fz.sample(60, i * 0.06) || changed;
  assert.equal(changed, false); assert.equal(fz.tier, 3);
  const low = run(() => 10, 4, 60, 1, 4, 5);
  assert.equal(low.g.tier, 4, 'the low setting never climbs above tier 4');
  const high = Engine.makeGovernor(0, 0, 0, true);
  assert.equal(high.tier, 0);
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

test('skyAt: warm low in the west, cool and dark overhead, fog colour at the horizon', () => {
  const west = Engine.skyAt(Engine.GLOW_DIR[0], 0.05, Engine.GLOW_DIR[2], [0, 0, 0]).slice();
  const east = Engine.skyAt(-Engine.GLOW_DIR[0], 0.05, -Engine.GLOW_DIR[2], [0, 0, 0]).slice();
  const zen = Engine.skyAt(0, 1, 0, [0, 0, 0]).slice();
  const hor = Engine.skyAt(1, -0.06, 0, [0, 0, 0]).slice();
  assert.ok(west[0] > west[2] * 1.5 && west[0] > east[0] * 1.3, 'west is warm ' + west.map((v) => v.toFixed(2)));
  assert.ok(zen[2] > zen[0] * 2 && zen[2] < 0.25, 'zenith is deep blue ' + zen.map((v) => v.toFixed(2)));
  const fog = [(Engine.SKY.fog >> 16 & 255) / 255, (Engine.SKY.fog >> 8 & 255) / 255, (Engine.SKY.fog & 255) / 255];
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(hor[i] - fog[i]) < 0.01, 'sky meets the fog colour below the horizon');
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
