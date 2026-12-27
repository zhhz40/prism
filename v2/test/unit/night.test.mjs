// The night picture (SPEC 13.13): the parts that need no graphics chip. node --test test/unit/night.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { liftFor, shown, toneCurve, LIFT_MAX, makeGlow, turnMat, makeSteps, holdFor, easeLift, makeDusk, makeNight } from '../../src/render/night.js';

test('the pictures laid over each other reach as far back in time from a camera of 60 a second as from one of 30', () => {
  assert.ok(Math.abs(holdFor(1 / 60) ** 60 - holdFor(1 / 30) ** 30) < 1e-9); assert.equal(holdFor(1 / 30).toFixed(3), '0.860'); assert.equal(holdFor(1 / 15), holdFor(1 / 30), 'a stumble changes nothing'); assert.equal(holdFor(0), holdFor(1 / 30)); assert.ok(holdFor(1 / 500) < 0.94);
});
test('the governor has found the night picture alone at fault: it takes a step, the canvas only in the first seconds and after real cover', () => {
  const s = makeSteps(2); assert.equal(s.can(5), true); assert.equal(s.asked(5, () => true), true, 'the simple way is no loss'); assert.equal(s.level, 1); assert.equal(s.asked(5.5, () => true), false, 'something else went instead'); assert.equal(s.level, 1); assert.equal(s.can(30), false); assert.equal(s.asked(30), false); assert.equal(s.level, 1); assert.equal(s.asked(6, () => false), true); assert.equal(s.level, 0); assert.equal(s.can(6), false);
});
test('a camera that takes more and thinner pictures in the dark: each is shown as bright as a longer one would be', () => {
  const thin = Math.pow(24 / 30, 0.45); for (const l of [14, 22, 30, 40]) { const a = shown(l, liftFor(l)), b = shown(l * thin, liftFor(l * thin, thin)); assert.ok(Math.abs(b - a) < 0.02 * a, l + ': ' + a + ' ' + b); }
  assert.equal(liftFor(30, 1), liftFor(30)); assert.equal(liftFor(95, 0.9), 0); assert.ok(liftFor(77, 0.9) >= 0 && liftFor(5, 0.85) <= LIFT_MAX);
});
test('a dim room taken at 60 instead of 30 a second looks as bright as it did, right up to where a picture is left alone', () => {
  const thin = Math.pow(0.5, 0.45); for (const l of [47, 55, 62, 70, 77, 79, 85, 95]) { const a = shown(l, liftFor(l)), b = shown(l * thin, liftFor(l * thin, thin)); assert.ok(b > 0.95 * a && b < 1.06 * a, l + ': ' + a.toFixed(1) + ' ' + b.toFixed(1)); }
  let was = null; for (let l = 5; l < 110; l += 0.5) { const y = shown(l, liftFor(l, thin)); if (was !== null) assert.ok(y >= was - 0.2 && y - was < 2.5, 'no jump at ' + l + ': ' + was + ' ' + y); was = y; assert.ok(liftFor(l, thin) >= liftFor(l) - 1e-9 && liftFor(l, thin) <= LIFT_MAX); }
  for (const l of [95, 120, 200]) assert.equal(liftFor(l, thin), 0, 'daylight is left alone');
});
test('by day nothing is lifted; the darker, the more, and never past the limit', () => {
  for (const l of [78, 95, 128, 255, NaN, -1, undefined]) assert.equal(liftFor(l), 0, String(l));
  let was = 0; for (const l of [77, 70, 60, 45, 30, 20, 14]) { const g = liftFor(l); assert.ok(g > was, l + ': ' + g); was = g; }
  for (let l = 0; l < 78; l++) assert.ok(liftFor(l) <= LIFT_MAX && liftFor(l) >= 0);
});
test('a dark street comes out like an evening room, a black one does not come out grey', () => {
  assert.ok(shown(60, liftFor(60)) > 70 && shown(60, liftFor(60)) < 82, String(shown(60, liftFor(60))));
  assert.ok(shown(30, liftFor(30)) > 58 && shown(30, liftFor(30)) < 75, String(shown(30, liftFor(30))));
  assert.ok(shown(14, liftFor(14)) > 32 && shown(14, liftFor(14)) < 52, String(shown(14, liftFor(14))));
  assert.ok(shown(3, liftFor(3)) < 16, String(shown(3, liftFor(3))));
  assert.equal(shown(120, 0), 120);
});
test('the curve: black stays black, white stays white, brighter stays brighter, lamps are not burnt out', () => {
  for (const g of [0, 0.5, 2, LIFT_MAX]) {
    assert.ok(toneCurve(0, g) < 1e-6); assert.ok(Math.abs(toneCurve(1, g) - 1) < 1e-6);
    let was = -1; for (let x = 0; x <= 1.0001; x += 0.01) { const y = toneCurve(x, g); assert.ok(y > was); was = y; }
    assert.ok(toneCurve(0.95, g) < 0.995 && toneCurve(0.9, g) < 0.985, 'a lamp keeps its shape at ' + g);
  }
  assert.ok(toneCurve(0.004, LIFT_MAX) < 0.008, 'the noise floor of a camera (1 of 255) is not lifted');
  for (const x of [0.05, 0.3, 0.8]) assert.ok(Math.abs(toneCurve(x, 0) - x) < 0.012, 'no lift: the picture as it is');
});
test('it eases in and out over a second or two, the same at any frame rate', () => {
  let a = 0, b = 0; for (let i = 0; i < 60; i++) a = easeLift(a, 2, 1 / 60); for (let i = 0; i < 20; i++) b = easeLift(b, 2, 1 / 20);
  assert.ok(Math.abs(a - b) < 0.01); assert.ok(a > 1 && a < 1.8, String(a));
  for (let i = 0; i < 120; i++) a = easeLift(a, 2, 1 / 60); assert.ok(a > 1.93);
});

const run = (shots, calm, secs = 4) => { const g = makeGlow(), v = [], left = shots.slice(); for (let i = 0; i < secs * 120; i++) { const t = 10 + i / 120; while (left.length && 10 + left[0] <= t) { g.shot(t, 1, calm); left.shift(); } v.push(g.step(t, 1 / 120)); } return v; };
/** Flashes: rises of more than a tenth followed by falls of more than a tenth. */
const flashes = (v) => { let n = 0, lo = v[0], hi = v[0], up = false; for (const x of v) { if (up) { hi = Math.max(hi, x); if (x < hi - 0.1) { up = false; lo = x; n++; } } else { lo = Math.min(lo, x); if (x > lo + 0.1) { up = true; hi = x; } } } return n; };
test('one shot lights up the place for a moment', () => {
  const v = run([0.5], false); assert.ok(Math.max(...v) > 0.8); assert.equal(flashes(v), 1);
  const at = v.findIndex((x) => x > 0.5), end = v.findIndex((x, i) => i > at && x < 0.1); assert.ok((end - at) / 120 < 0.45 && (end - at) / 120 > 0.06, String((end - at) / 120)); assert.equal(v[v.length - 1], 0);
});
test('never a strobe: automatic fire is one steady glow, and quick single shots are at most three flashes a second', () => {
  const auto = run(Array.from({ length: 30 }, (_, i) => 0.2 + i * 0.09), false), body = auto.slice(60, 300);
  assert.equal(flashes(auto), 1); assert.ok(Math.min(...body) > 0.3 && Math.max(...body) - Math.min(...body) < 0.7);
  for (const gap of [0.12, 0.17, 0.2, 0.25, 0.3, 0.34, 0.4, 0.5]) { const v = run(Array.from({ length: Math.floor(3 / gap) }, (_, i) => 0.1 + i * gap), false); for (let s = 0; s + 120 <= v.length; s += 10) assert.ok(flashes(v.slice(s, s + 120)) <= 3, gap + ' s: ' + flashes(v.slice(s, s + 120))); }
});
test('"reduce motion": weak and slow', () => {
  const v = run([0.5, 0.9, 1.3], true), n = run([0.5], false); assert.ok(Math.max(...v) <= 0.3 * Math.max(...n));
  let step = 0; for (let i = 1; i < v.length; i++) step = Math.max(step, Math.abs(v[i] - v[i - 1])); assert.ok(step < 0.03, 'per 1/120 s: ' + step);
});

test('the last picture is laid where the phone looks now', () => {
  const m = new Float32Array(9), at = (u, v) => { const x = u - 0.5, y = v - 0.5, q = m[2] * x + m[5] * y + m[8]; return [(m[0] * x + m[3] * y + m[6]) / q + 0.5, (m[1] * x + m[4] * y + m[7]) / q + 0.5]; };
  const same = { yaw: 40, pitch: 5, roll: 2 }, tx = Math.tan(33 * Math.PI / 180), ty = tx * 9 / 16;
  turnMat(same, same, tx, ty, 0, m); for (const p of [[0.5, 0.5], [0.1, 0.8]]) assert.ok(Math.hypot(at(...p)[0] - p[0], at(...p)[1] - p[1]) < 1e-6);
  turnMat({ yaw: 40, pitch: 0, roll: 0 }, { yaw: 41, pitch: 0, roll: 0 }, tx, ty, 0, m);           // turned right by 1 degree: what is in the middle now was right of it
  { const [u, v] = at(0.5, 0.5); assert.ok(Math.abs((u - 0.5) * 2 * tx - Math.tan(Math.PI / 180)) < 1e-5, String(u)); assert.ok(Math.abs(v - 0.5) < 1e-6); }
  turnMat({ yaw: 40, pitch: 0, roll: 0 }, { yaw: 40, pitch: 1, roll: 0 }, tx, ty, 0, m);           // looked up: it was higher in the old picture (v counts down)
  { const [u, v] = at(0.5, 0.5); assert.ok(Math.abs((0.5 - v) * 2 * ty - Math.tan(Math.PI / 180)) < 1e-5, String(v)); assert.ok(Math.abs(u - 0.5) < 1e-6); }
  turnMat({ yaw: 40, pitch: 0, roll: 0 }, { yaw: 41, pitch: 0, roll: 0 }, tx, ty, 90, m);          // the stage lies on its side in the page: its right is down there
  { const [u, v] = at(0.5, 0.5); assert.ok(v > 0.51 && Math.abs(u - 0.5) < 1e-6, u + ' ' + v); }
});

test('it steps down by itself when it is the one that costs the frames, and not for a single hitch', () => {
  const s = makeSteps(2); let t = 0;
  for (let i = 0; i < 240; i++) { t += 1 / 60; assert.equal(s.frame(1000 / 60, t, 60, i === 100), false); } assert.equal(s.level, 2);
  let n = 0; for (let i = 0; i < 90; i++) { t += 1 / 30; if (s.frame(33.3, t, 60)) n++; } assert.ok(n >= 1 && s.level === 1 || s.level === 0, s.level + ' after ' + n);
  for (let i = 0; i < 300; i++) { t += 1 / 30; s.frame(33.3, t, 60); } assert.equal(s.level, 0, 'the page\'s own filter is left');
  for (let i = 0; i < 6000; i++) { t += 1 / 60; s.frame(1000 / 60, t, 60); } assert.equal(s.level, 0, 'and it does not go up and down');
  const k = makeSteps(2); t = 0; for (let i = 0; i < 3000; i++) { t += 1 / 60; k.frame(1000 / 60, t, 60); } for (let i = 0; i < 90; i++) { t += 1 / 30; k.frame(33.3, t, 60); } assert.equal(k.level, 2, 'fine for a long time: something else is slow now, that is the governor\'s job');
  k.hot(2); assert.equal(k.level, 1, 'a hot phone gets the cheap one');
});
test('where handing the picture over costs the page itself too much, the filter takes over at once', () => {
  const s = makeSteps(2); let n = 0; while (s.level && n < 100) { n++; s.upload(9); } assert.equal(s.level, 0); assert.ok(n <= 12, n + ' pictures: half a second');
  const k = makeSteps(2); for (let i = 0; i < 600; i++) k.upload(i % 50 ? 1.2 : 30); assert.equal(k.level, 2, 'a hitch now and then is none');
});
test('a phone on its knees steps down too: frames of a third of a second count, one long hitch does not', () => {
  const s = makeSteps(2); let t = 0; for (let i = 0; i < 24 && s.level; i++) { t += 0.33; s.frame(330, t, 60); } assert.equal(s.level, 0, 'the filter after a few seconds'); assert.ok(t < 7, t);
  const k = makeSteps(2); t = 0; for (let i = 0; i < 400; i++) { const ms = i === 60 || i === 200 ? 2000 : 1000 / 60; t += ms / 1000; k.frame(ms, t, 60); } assert.equal(k.level, 2);
});

// ---- turning round in a place that is bright here and dark there ----
/** Ten minutes in a place of this mean brightness, a look a second that differs by up to spread. each(t, dt, luma or -1, fresh lift) */
function stroll(mid, spread, each, mins = 10) { let s = 7, lift = 0, goal = 0; const rnd = () => { s = s * 16807 % 2147483647; return s / 2147483647; }; for (let i = 0; i < mins * 3600; i++) { const luma = i % 60 ? -1 : mid + (rnd() * 2 - 1) * spread; if (luma >= 0) goal = liftFor(luma); lift = easeLift(lift, goal, 1 / 60); each(100 + i / 60, 1 / 60, luma, lift); } }
/** A camera without a graphics chip behind it: the filter way needs none. */
const plain = () => { const v = { videoWidth: 640, videoHeight: 360, readyState: 4, currentTime: 0, css: {}, cls: new Set(), style: { setProperty(k, x) { v.css[k] = x; }, removeProperty(k) { delete v.css[k]; } } }; v.classList = { toggle(k, on) { if (on) v.cls.add(k); else v.cls.delete(k); } }; return v; };
const LOOK = { lag: 0.1, tanX: 0.65, rot: 0, lens: 1, ms: 0, rate: 60, heat: 0, wide: 1.78, glow: { u: 0.5, v: 0.6, k: 0, was: false } };
test('the seconds in which lost frames are its fault begin with the first frame that is judged, however long the person finder took to load', () => {
  for (const load of [0, 5, 11.5, 20, 60]) {
    const s = makeSteps(2); let t = 100; for (; t < 100 + load; t += 1 / 60) s.frame(0, t, 60);
    const from = t; while (s.level && t < from + 60) { t += 0.1; s.frame(100, t, 60); } assert.equal(s.level, 0, load + ' s: ten frames a second, and still the heaviest way'); assert.ok(t - from < 6, t - from);
  }
});
test('in a street with lamps the strokes and letters do not change colour every time the player turns round', () => {
  for (const [mid, spread] of [[40, 14], [44, 14], [36, 22]]) { const d = makeDusk(); let n = 0, was = false; stroll(mid, spread, (t, dt, luma, lift) => { const on = d.step(t, lift); if (on !== was) { was = on; n++; } }); assert.ok(n >= 1 && n <= 5, `mean ${mid} +-${spread}: ${n} changes in ten minutes`); }
  const d = makeDusk(); for (let t = 0; t < 5; t += 0.1) d.step(t, 2); assert.equal(d.on, true); let t = 5; while (d.step(t, 0) && t < 60) t += 0.1; assert.ok(t > 7 && t < 12, 'a lit place: white again after a few seconds, ' + t.toFixed(1)); for (; t < 70; t += 0.1) assert.equal(d.step(t, 0.8), false, 'a room by lamplight is no dark street');
});
test('at dusk the night picture does not come and go, and it is gone some ten seconds after the last dark look', () => {
  for (const [mid, spread] of [[74, 10], [70, 10], [76, 18]]) { const v = plain(), N = makeNight({ video: v, doc: null, pose: () => false }); N.start(0); let n = 0, was = 'off'; stroll(mid, spread, (t, dt, luma) => { N.step(t, dt, luma, LOOK); if (N.how !== was) { was = N.how; if (was !== 'off') n++; } }); assert.ok(n <= 4, `mean ${mid} +-${spread}: came ${n} times in ten minutes`); }
  const v = plain(), N = makeNight({ video: v, doc: null, pose: () => false }); N.start(0); let t = 0; for (; t < 5; t += 1 / 60) N.step(t, 1 / 60, 28, LOOK); assert.equal(N.how, 'filter'); assert.ok(+v.css['--lift'] > 1.4 && v.cls.has('lifted'));
  let end = 0; for (; t < 40; t += 1 / 60) { N.step(t, 1 / 60, 150, LOOK); if (!end && N.how === 'off') end = t; } assert.ok(end > 12 && end < 22, 'off after ' + (end - 5).toFixed(1) + ' s'); assert.equal(v.css['--lift'], undefined); assert.equal(v.cls.size, 0);
  for (t = 50; t < 55; t += 1 / 60) N.step(t, 1 / 60, 28, LOOK); N.stop(); assert.equal(N.how, 'off'); assert.equal(N.lift, 0); assert.equal(v.cls.size, 0, 'leaving switches it off at once');
});
test('where the last picture goes is worked out for every camera picture without making anything new', () => {
  const m = new Float32Array(9), a = { yaw: 40, pitch: 5, roll: 2 }, b = { yaw: 41, pitch: 4, roll: 1 }, used = () => process.memoryUsage().heapUsed; let least = Infinity;
  const round = (n) => { const was = used(); for (let i = 0; i < n; i++) turnMat(a, b, 0.65, 0.36, 0, m); return used() - was; };
  round(60000); for (let i = 0; i < 12; i++) { const d = round(5000); if (d >= 0) least = Math.min(least, d); } assert.ok(least < 5000 * 16, (least / 5000).toFixed(0) + ' bytes a picture');
});
/** A page and a graphics chip that only write down what they are asked: every camera picture handed over, and how much of the older ones is kept. A camera of `cam` pictures a second on a screen of `hz`. */
function onChip(cam, hz, secs = 4) {
  const said = { up: 0, hold: [] }, gl = new Proxy({}, { get: (o, k) => (k === 'texImage2D' ? () => { said.up++; } : k === 'uniform1f' ? (n, x) => { if (n === 'hold') said.hold.push(x); } : k === 'getUniformLocation' ? (p, n) => n : k === 'getExtension' ? () => null : k === 'isContextLost' ? () => false : k === 'readPixels' ? (...a) => { a.at(-1).fill(90); } : k === 'getError' ? () => 0 : /^[A-Z0-9_]+$/.test(k) ? k : () => ({})) });
  const cv = { style: {}, className: '', setAttribute() {}, addEventListener() {}, remove() {}, getContext: () => gl }, v = plain(); let want = [], shot = 0; v.after = () => {}; v.requestVideoFrameCallback = (f) => { want.push(f); return 1; }; v.cancelVideoFrameCallback = () => {};
  const N = makeNight({ video: v, doc: { createElement: () => cv }, pose: (t, o) => { Object.assign(o, { yaw: 0, pitch: 0, roll: 0, turn: 0 }); return true; } }); N.start(2);
  for (let i = 1; i <= secs * hz; i++) { const t = i / hz; if (Math.floor(t * cam + 1e-6) > shot) { shot = Math.floor(t * cam + 1e-6); const l = want; want = []; for (const f of l) f(t * 1000, {}); } N.step(t, 1 / hz, 28, LOOK); }
  return { ...said, shot, how: N.how };
}
test('each camera picture is handed to the chip once, whatever the screen does: none is left out, none is handed over twice', () => {
  for (const [cam, hz] of [[30, 60], [60, 60], [30, 120], [60, 120], [24, 60], [60, 90]]) { const r = onChip(cam, hz); assert.equal(r.how, 'full'); assert.ok(Math.abs(r.up - r.shot) <= 3, `a camera of ${cam} on a screen of ${hz}: ${r.shot} pictures, ${r.up} handed over`); }
});
test('...and it is laid over the older ones by how much time has passed: at 60 a second as much light is gathered as at 30', () => {
  const at = (cam, hz) => onChip(cam, hz).hold.slice(10), near = (l, w) => l.every((x) => Math.abs(x - w) < 0.004); assert.ok(near(at(30, 60), holdFor(1 / 30)), String(at(30, 60).slice(0, 4))); assert.ok(near(at(60, 60), holdFor(1 / 60)), String(at(60, 60).slice(0, 4))); assert.ok(near(at(60, 120), holdFor(1 / 60))); assert.ok(holdFor(1 / 60) - holdFor(1 / 30) > 0.05);
});
