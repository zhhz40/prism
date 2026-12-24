// How a blaster is drawn, looked over and swung, as plain numbers (SPEC 14.3, 14.10).   node --test test/unit/gunmotion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CH, DRAW, INSPECT, INSPECT_T, SWING, downTime, raisePose, keyPose, makeMotion, playDraw, playInspect, playSwing, stopMotion, resetMotion, stepMotion, takeOver, drawClock, swingOf, drawAct, boltPull, pumpRack } from '../../src/render/gunmotion.js';
import { WEAPONS } from '../../src/core/const.js';

const STYLES = ['snap', 'lift', 'rack', 'heave', 'flick'], pose = (s, u, calm) => Array.from(raisePose(s, u, !!calm, new Float64Array(CH)));
const flips = (s, k) => { let n = 0, last = 0; for (let u = 0.3; u < 1; u += 0.002) { const v = pose(s, u)[k], g = Math.abs(v) < 1e-4 ? 0 : Math.sign(v); if (g && g !== last) { if (last) n++; last = g; } } return n; };

test('draw: every style starts out of the picture and is exactly at rest when the blaster is ready', () => {
  for (const s of STYLES) for (const calm of [false, true]) {
    const a = pose(s, 0, calm), z = pose(s, 1, calm);
    assert.ok(a[1] <= -0.18, `${s}: starts below the picture`);
    assert.ok(z.every((v) => Math.abs(v) < 1e-9), `${s}: at rest at the end`);
    const e = pose(s, 0.97, calm); assert.ok(Math.abs(e[1]) < 0.002 && Math.abs(e[3]) < 0.6, `${s}: calm in the last moment`);
  }
});

test('draw: each style has its own way up', () => {
  const peak = (s) => { let y = -9; for (let u = 0; u <= 1; u += 0.005) y = Math.max(y, pose(s, u)[1]); return y; };
  assert.ok(peak('snap') > 0.001 && peak('snap') < 0.012, 'snap: a small overshoot');
  assert.ok(pose('snap', 0.45).slice(3, 6).every((v) => Math.abs(v) < 5), 'snap: level');
  assert.ok(pose('lift', 0)[0] > 0.12 && pose('lift', 0.2)[0] > 0.05, 'lift: up from the lower right');
  assert.ok(pose('rack', 0.46)[3] > 8, 'rack: muzzle high while it is racked');
  assert.ok(flips('heave', 1) >= 3, 'heave: settles twice');
  assert.ok(Math.abs(pose('flick', 0.1)[6]) > 180 && Math.abs(pose('flick', 0.7)[6]) < 15, 'flick: turned over in the palm, then caught');
  const mid = STYLES.map((s) => pose(s, 0.3)); for (let i = 0; i < 5; i++) for (let j = 0; j < i; j++) assert.ok(mid[i].some((v, k) => Math.abs(v - mid[j][k]) > (k < 3 ? 0.02 : 5)), STYLES[i] + ' is not ' + STYLES[j]);
  assert.ok([0.1, 0.4, 0.7].every((u) => STYLES.every((s) => Math.max(...pose(s, u, true).slice(1, 2)) <= 0)), 'reduced motion: never past the mark');
});

test('draw: the control is worked in time, and only by the styles that have one', () => {
  assert.equal(DRAW.snap.act, null); assert.equal(DRAW.flick.act, null); assert.equal(DRAW.flick.hand, null);
  for (const s of ['lift', 'rack', 'heave']) assert.ok(DRAW[s].act[0] >= DRAW[s].hand[1] && DRAW[s].act[1] <= 0.85, s + ': after the hand arrives, before the end');
  assert.ok(boltPull(0) === 0 && boltPull(0.6) === 1 && boltPull(1) === 0 && pumpRack(0) === 0 && pumpRack(0.5) === 1 && pumpRack(1) === 0);
});

test('switch: old one down, new one ready exactly on time, for every blaster and frame rate', () => {
  for (const id of Object.keys(WEAPONS)) for (const fps of [20, 60, 120]) {
    const D = WEAPONS[id].draw, m = makeMotion(), dt = 1 / fps; let t = 0, at = -1, n = 0;
    playDraw(m, 'lift', D);
    while (m.kind && t < 3) { t += dt; if (stepMotion(m, dt, t)) { at = t; n++; assert.ok(m.off[1] < -0.05, id + ': changed hands low'); } }
    assert.equal(n, 1); assert.ok(downTime(D) <= 0.15 && at >= downTime(D) - 1e-9 && at < downTime(D) + dt + 1e-9, `${id}: changed at ${at}`);
    assert.ok(t >= D - 1e-9 && t < D + dt + 1e-9, `${id}: ready at ${t} of ${D}`);
    assert.ok(m.off.every((v) => Math.abs(v) < 1e-6), id + ': at rest when ready');
  }
});

// Whatever breaks in, and whenever, the picture carries on from where it was: no step is larger than hand speed.
const LIMIT = [4.5, 7.5, 8, 2000, 2000, 2300, 6000];      // per second: a little above the quickest move there is, so at 1000 steps a second a jump of 8 mm or 2 degrees fails
function run(fps, script) {
  const m = makeMotion(), dt = 1 / fps; let prev = null, worst = 0, ch = -1;
  for (let f = 0; f < fps * 2; f++) {
    for (const [t, fn] of script) if (Math.round(t * fps) === f) fn(m);
    const change = stepMotion(m, dt, -1), now = Array.from(m.off);
    if (prev && !change) for (let i = 0; i < CH; i++) { let d = Math.abs(now[i] - prev[i]); if (i === 6) d = Math.abs(((d + 180) % 360) - 180); if (d / dt / LIMIT[i] > worst) { worst = d / dt / LIMIT[i]; ch = i; } }
    prev = now;
  }
  return { worst, ch, m };
}
test('switch: broken into at any moment by anything, it never jumps', () => {
  const D = (s, d) => (m) => playDraw(m, s, d);
  for (const fps of [20, 60, 120, 1000]) for (let at = 0.03; at < 0.95; at += 0.07) for (const [name, brk] of [['another switch', D('snap', 0.38)], ['a slow one', D('heave', 1.1)], ['the blade', D('flick', 0.3)], ['a stop', stopMotion], ['a look', (m) => playInspect(m, 'spin')], ['a swing', (m) => playSwing(m, SWING.heavy)]]) {
    for (const first of [D('lift', 0.6), D('heave', 1.1), D('flick', 0.3), (m) => playInspect(m, 'spin'), (m) => playInspect(m, 'roll'), (m) => playSwing(m, SWING.quick)]) {
      const r = run(fps, [[0, first], [at, brk]]);
      assert.ok(r.worst <= 1, `${name} after ${at.toFixed(2)} s at ${fps} fps: ${r.worst.toFixed(2)} of the limit on channel ${r.ch}`);
    }
  }
});

test('draw with nothing in hand: comes up from below, never seen at rest first', () => {
  for (const style of Object.keys(DRAW)) for (const D of [0.3, 0.65, 1.7]) {
    const m = makeMotion(), want = new Float64Array(CH); resetMotion(m); playDraw(m, style, D, true); stepMotion(m, 1 / 60, -1);
    raisePose(style, m.u, false, want); for (let i = 0; i < CH; i++) assert.ok(Math.abs(m.off[i] - want[i]) < 1e-6, `${style} ${D}: ${i} ${m.off[i]} ${want[i]}`);
  }
});
test('inspect: about two and a half seconds, three ways, back to rest', () => {
  assert.ok(INSPECT_T >= 2.2 && INSPECT_T <= 2.8); assert.deepEqual(Object.keys(INSPECT), ['roll', 'tilt', 'spin']);
  for (const s of Object.keys(INSPECT)) {
    const m = makeMotion(); playInspect(m, s); let t = 0, big = 0;
    while (m.kind && t < 4) { stepMotion(m, 1 / 60, -1); t += 1 / 60; big = Math.max(big, Math.abs(m.off[4]), Math.abs(m.off[3])); }
    assert.ok(Math.abs(t - INSPECT_T) < 0.05 && big > 25, s); assert.ok(m.off.every((v) => Math.abs(v) < 1e-6), s + ' ends at rest ' + Array.from(m.off));
  }
});

test('blade: a quick and a heavy swing that land when the rules say, and a model may bring its own', () => {
  const W = WEAPONS.edge, len = (s) => s.rows[s.rows.length - 1][0];
  assert.ok(len(SWING.quick) <= W.gap && len(SWING.heavy) <= W.heavy.gap && len(SWING.heavy) > len(SWING.quick));
  assert.equal(SWING.heavy.at, W.heavy.wind);
  const o = new Float64Array(CH); keyPose(SWING.heavy.rows, 0.16, o); const back = o[1]; keyPose(SWING.heavy.rows, 0.23, o);
  assert.ok(back > 0.08 && o[2] < -0.12, 'heavy: drawn back high, then far forward as it lands');
  const own = [[0, 0, 0, 0, 0, 0, 0], { t: 0.1, p: [0.1, 0, 0], r: [0, 40, 0] }, [0.4, 0, 0, 0, 0, 0, 0]];
  assert.deepEqual(swingOf({ swing: { quick: own } }, 'quick').rows[1], [0.1, 0.1, 0, 0, 0, 40, 0]);
  assert.equal(swingOf({ swing: { heavy: { rows: own, at: 0.3 } } }, 'heavy').at, 0.3);
  assert.equal(swingOf({ swing: { quick: [[0, 1], 'x', 3] } }, 'quick'), SWING.quick, 'nonsense gives the built-in one');
  assert.equal(swingOf(null, 'heavy'), SWING.heavy); assert.equal(swingOf({}, 'back'), SWING.back);
});

test('the control of a draw runs from 0 to 1 once', () => {
  const m = makeMotion(); playDraw(m, 'rack', 0.65, true); const seen = [];
  while (m.kind) { stepMotion(m, 1 / 120, -1); const a = drawAct(m); if (a >= 0) seen.push(a); }
  assert.ok(seen.length > 10 && seen[0] < 0.15 && seen[seen.length - 1] > 0.85 && seen.every((v, i) => !i || v > seen[i - 1]));
});

test('switch: broken off in the very frame after the blasters changed places, the new one stays in reach', () => {
  for (const style of STYLES) for (const fps of [20, 60]) for (const how of ['swap', 'grenade', 'shot']) {
    const m = makeMotion(), dt = 1 / fps; playDraw(m, 'lift', 0.8); while (!stepMotion(m, dt, -1)); takeOver(m, style);
    if (how === 'swap') playDraw(m, 'lift', 0.8); else if (how === 'grenade') stopMotion(m); else playInspect(m, 'roll');
    let far = 0; for (let i = 0; i < fps; i++) { stepMotion(m, dt, -1); far = Math.max(far, Math.hypot(m.off[0], m.off[1], m.off[2])); }
    assert.ok(far < 0.6, `${style}, ${how} at ${fps}: ${far.toFixed(2)} m away`);
  }
});
test('draw: it runs on the clock of the rules, also when a pause has pushed that along frame by frame', () => {
  assert.equal(drawClock(0.3, 0.8), 0.5); assert.equal(drawClock(0, 0.8), -1); assert.equal(drawClock(-1, 0.8), -1); assert.equal(drawClock(0.9, 0.8), -1, 'the countdown'); assert.equal(drawClock(0.02, 0.03), -1);
  for (const dur of [0.4, 0.5, 0.65, 0.8, 1]) { let now = 731.23, until = now + dur; for (let i = 0; i < 400; i++) { const dt = 0.0166 + i * 1e-6; now += dt; until += dt; const at = drawClock(until - now, dur); assert.ok(at >= 0 && at < 1e-3, `${dur} s, ${i} frames into the pause: ${at}`); } }
});
