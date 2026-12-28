// Calm light (core/calm.js): the phone's "reduce motion" is also for people who are sensitive to flashes. Every bright, brief
// moment is cut down for them; what it tells (dust, smoke, marks, the number) stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openMeter, MOMENTS, play } from './lightmeter.mjs';
import { Calm, calmer, whiteOut, newCover, coverMore, coverStep } from '../../src/core/calm.js';

const m = await openMeter(), top = (rows, k) => Math.max(...rows.map((r) => r[k]));
const both = async (name) => { Calm.force = false; const loud = await play(m, name); Calm.force = true; const calm = await play(m, name); Calm.force = null; return [loud, calm]; };

test('it follows the phone, and a tool can force it either way', () => {
  assert.equal(calmer(), false); Calm.force = true; assert.equal(calmer(), true); Calm.force = false; assert.equal(calmer(), false); Calm.force = null;
});
for (const name of Object.keys(MOMENTS)) for (const [quality, isAR] of [[2, false], [0, false], [2, true]]) {
  test(`${name}: at most a third of the light, the rest as it was (quality ${quality}, ${isAR ? 'real world' : 'yard'})`, async () => {
    m.R.quality = quality; m.R.isAR = isAR; m.G.world = isAR ? 'ar' : 'sim';
    const [loud, calm] = await both(name); m.R.quality = 2; m.R.isAR = false; m.G.world = 'sim';
    if (!(isAR && name === 'my round on a helmet')) assert.ok(top(loud, 'light') > 0, 'nothing shines: the moment is not played');       // nothing is drawn on a real person
    assert.ok(top(calm, 'light') <= top(loud, 'light') / 3, `${top(calm, 'light').toFixed(3)} of ${top(loud, 'light').toFixed(3)}`);
    assert.ok(top(calm, 'room') <= top(loud, 'room') / 3 + 1e-6, `the light on the walls: ${top(calm, 'room').toFixed(2)} of ${top(loud, 'room').toFixed(2)}`);
    assert.ok(top(calm, 'plain') >= top(loud, 'plain') * 0.85 - 1, `dust and smoke: ${top(calm, 'plain')} of ${top(loud, 'plain')}`);
  });
}
test('a broken turret does not flicker', async () => {
  const swing = (rows) => { let s = 0; for (let i = 1; i < rows.length; i++) s = Math.max(s, Math.abs(rows[i].light - rows[i - 1].light)); return s; };
  const [loud, calm] = await both('a turret that is nearly broken'); assert.ok(swing(calm) <= swing(loud) / 3, `${swing(calm).toFixed(3)} of ${swing(loud).toFixed(3)}`);
});
test('a blast close by does not shake the picture', () => {
  const shaken = (calm) => { let sum = 0; const was = m.R.shake; m.R.shake = (a) => { sum += a; }; Calm.force = calm; for (const kind of ['nade', 'rocket', 'strike', 'turret', 'flash']) { m.clear(); m.bus.emit('boom', { kind, p: [0, 0.5, -3], r: 5 }); m.frame(); } Calm.force = null; m.R.shake = was; return sum; };
  assert.ok(shaken(false) > 1, 'it does for everybody else'); assert.equal(shaken(true), 0);
});
test('the number of a hit is the same (the Pro screen has them; the simple screen has none either way)', () => {
  const digits = (calm) => { Calm.force = calm; m.clear(); m.G.players.set('b1', { id: 'b1', x: 0, z: -6, bot: 1, alive: true, hp: 60 }); m.frame(); m.bus.emit('hitconfirm', { to: 'b1', dmg: 34, head: true, zone: 'head' }); const n = m.frame().digits; Calm.force = null; return n; };
  const was = m.G.cfg;
  m.G.cfg = { controls: 'pro' }; assert.equal(digits(false), 2); assert.equal(digits(true), 2);
  m.G.cfg = { controls: 'simple' }; assert.equal(digits(false), 0); assert.equal(digits(true), 0);
  m.G.cfg = was;
});
test('blinded by a flash grenade: as blind as anybody after a quarter of a second, but it comes up slowly', () => {
  const D = 2, F = 1 / 60;
  for (let t = 0; t < D; t += F) {
    const left = (D - t) / D, was = left > 0.5 ? 1 : Math.pow(left / 0.5, 1.5);
    assert.equal(whiteOut(t, D, false), was, 'with calm off nothing changes');
    assert.ok(whiteOut(t, D, true) <= was + 1e-9 && (t < 0.25 || whiteOut(t, D, true) === was), 'at ' + t.toFixed(2));
    assert.ok(Math.abs(whiteOut(t + F, D, true) - whiteOut(t, D, true)) <= 0.07, 'a jump at ' + t.toFixed(2));
  }
  assert.equal(whiteOut(0, D, true), 0); assert.equal(whiteOut(D, D, false), 0); assert.equal(whiteOut(D + 1, D, true), 0);
});
test('blinded again while still blind: the cover never gives any of the view back, calm or not', () => {
  const F = 1 / 60;
  for (const calm of [false, true]) for (const [first, at, second] of [[2.8, 1.2, 1.4], [2.8, 1.2, 2.8], [1.4, 1, 2.8], [2, 0.1, 2], [2.8, 2.4, 0.7]]) {
    const c = newCover(); let until = 0, last = 0, tag = `${calm ? 'calm' : 'loud'} ${first} s, ${second} s after ${at}`;
    for (let i = 0; i * F < 7; i++) {
      const now = 100 + i * F, hit = i === 0 ? first : i === Math.round(at / F) ? second : 0;
      if (hit) { until = Math.max(until, now + hit); coverMore(c, now, hit, calm); }
      const k = coverStep(c, now, until, calm); if (hit && i) assert.ok(k >= last - 0.02, `${tag}: from ${last.toFixed(2)} to ${k.toFixed(2)} at the second one`);
      if (calm) assert.ok(k - last <= 0.07 + 1e-9, `${tag}: a jump`); if (i * F > 0.3 && i * F < at) assert.ok(k > 0, tag);
      if (now > until) assert.equal(k, 0, tag + ': over when the rules say so'); last = k;
    }
  }
  const c = newCover(); coverMore(c, 5, 2, true); for (let i = 0; i < 30; i++) coverStep(c, 5 + i / 60, 7, true); const k = c.k; let least = 1;
  for (let i = 30; i < 200; i++) least = Math.min(least, coverStep(c, 5 + i / 60, 7 + (i - 29) / 60, true)); assert.ok(k === 1 && least === 1, 'a pause pushes the end along: the cover waits, it does not start again');
  // a pause in the last moment of it, its first frame longer than what is left: the cover keeps what it had
  for (const calm of [false, true]) for (const [left, dt] of [[0.15, 0.2], [0.08, 0.1], [0.04, 0.05], [0.3, 0.05]]) {
    const d = newCover(); coverMore(d, 10, 2, calm); for (let t = 0; t < 2 - left; t += 0.01) coverStep(d, 10 + t, 12, calm); const had = coverStep(d, 12 - left, 12, calm);
    for (let i = 1; i < 40; i++) assert.ok(Math.abs(coverStep(d, 12 - left + i * dt, 12 + i * dt, calm) - had) < 1e-6, `${left} s left, frames of ${dt} s: ${had.toFixed(2)} -> ${d.k.toFixed(2)}`);
  }
  assert.equal(coverStep(newCover(), 5, 7, false), 1, 'blind by the rules without word of a grenade: covered all the same');
});
