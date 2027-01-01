// The light round a real person (SPEC 13.20): a hit, out, back in. Never a strobe, never a wound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newLight, struck, touched, wentOut, cameBack, lightNow } from '../../src/render/bodylight.js';

const F = 1 / 60, out = { hit: 0, grow: 0, veil: 0, sweep: 0 };
/** Plays `secs` seconds: `at(t, L)` may set things off. Returns a row per frame. */
function play(secs, at, calm = false, drawn = false) {
  const L = newLight(), rows = [];
  for (let i = 0; i < secs / F; i++) { const t = i * F; at(t, L, i); lightNow(L, t, calm, out, drawn); rows.push({ t, ...out }); }
  return rows;
}
/** Flashes as the accessibility rules count them: how often the light climbs by more than a tenth of full after it fell by as much. */
function flashes(rows, k = 'hit') {
  let n = 0, low = 0, up = false, high = 0;
  for (const r of rows) { const v = r[k]; if (!up) { low = Math.min(low, v); if (v > low + 0.1) { up = true; n++; high = v; } } else { high = Math.max(high, v); if (v < high - 0.1) { up = false; low = v; } } }
  return n;
}

test('one hit: bright in the same frame, gone in a third of a second', () => {
  const r = play(1, (t, L, i) => { if (i === 0) struck(L, t, 1); });
  assert.ok(r[0].hit > 0.95, 'the frame it happens in: ' + r[0].hit); assert.ok(r[12].hit < 0.4); assert.ok(r[24].hit < 0.05, 'after 0.4 s: ' + r[24].hit);
  assert.ok(r[12].grow > r[0].grow, 'it opens outwards'); assert.equal(r[30].veil, 0);
  const soft = play(0.1, (t, L, i) => { if (i === 0) struck(L, t, 0.6); }); assert.ok(Math.abs(soft[0].hit - 0.6) < 0.05, 'a small hit is a weaker one');
});

test('a whole magazine on somebody is a light that stays on, not a strobe: at most three flashes in any second', () => {
  for (const gap of [0.075, 0.1, 0.15, 0.2, 0.3]) {
    let next = 0; const r = play(3, (t, L) => { if (t >= next) { struck(L, t, 1); next += gap; } });
    for (let from = 0; from < 120; from += 6) { const n = flashes(r.slice(from, from + 60)); assert.ok(n <= 3, gap + ' s between hits: ' + n + ' flashes in a second'); }
    if (gap < 0.16) assert.ok(Math.min(...r.slice(6, 170).map((q) => q.hit)) > 0.2, 'it does not go dark in between');
  }
});

test('out: one strong light that runs down from head to foot, then the quiet cover for as long as they are out', () => {
  const r = play(6, (t, L, i) => { if (i === 0) { struck(L, t, 1); wentOut(L, t); } });
  assert.ok(r[0].hit > 0.95); assert.equal(r[0].sweep, 1, 'all of them is lit at first'); assert.ok(r[18].sweep > 0.1 && r[18].sweep < 0.9); assert.equal(r[40].sweep, 0);
  assert.equal(flashes(r), 1, 'one flash'); for (const q of r.slice(40)) assert.ok(q.veil === 1 && q.hit < 0.05, 'and then nothing blinks');
});

test('back in: the light runs up again and the cover is gone within half a second', () => {
  const r = play(3, (t, L, i) => { if (i === 0) wentOut(L, t); if (i === 60) cameBack(L, t); });
  assert.equal(r[59].veil, 1); assert.ok(r[75].sweep > 0.1 && r[75].sweep < 1); assert.equal(r[95].veil, 0); assert.equal(r[170].hit, 0);
});

test('with "reduce motion" on: nothing bright, nothing sudden, the same things said', () => {
  const r = play(3, (t, L, i) => { if (i === 0) struck(L, t, 1); if (i === 30) { struck(L, t, 1); wentOut(L, t); } if (i === 120) cameBack(L, t); }, true);
  assert.ok(Math.max(...r.map((q) => q.hit)) <= 0.35, 'weak: ' + Math.max(...r.map((q) => q.hit)));
  for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i].hit - r[i - 1].hit) < 0.08 && Math.abs(r[i].veil - r[i - 1].veil) < 0.12, 'slow');
  assert.ok(r[3].hit > 0 && r[110].veil === 1 && r[170].veil === 0); for (const q of r) assert.ok(q.sweep === 0 && q.grow === 0, 'nothing runs up or down');
});

test('a drawn figure under a whole magazine does not stay a white ghost: its light sinks to 40 % within a quarter of a second and climbs at most three times a second', () => {
  const at = () => { let next = 0; return (t, L) => { if (t >= next) { struck(L, t, 1); next += 0.075; } }; }, r = play(3, at(), false, true), friend = play(3, at());
  assert.ok(r[0].hit > 0.95, 'the first one is seen at once'); assert.ok(Math.min(...r.slice(0, 16).map((q) => q.hit)) <= 0.41, 'after 0.25 s: ' + r[15].hit);
  assert.ok(Math.min(...r.slice(0, 170).map((q) => q.hit)) > 0.3, 'and no further, or it would blink dark'); for (let from = 0; from < 120; from += 6) assert.ok(flashes(r.slice(from, from + 60)) <= 3, 'from frame ' + from);
  assert.ok(friend[15].hit > 0.5 && Math.min(...friend.slice(0, 170).map((q) => q.hit)) > 0.45, 'the light on a real friend stays as it was: ' + friend[15].hit);
});

test('and with "reduce motion" on a drawn figure is lit exactly as a friend is', () => {
  const at = (t, L, i) => { if (i % 6 === 0 && i < 90) struck(L, t, 1); }; assert.deepEqual(play(2, at, true, true), play(2, at, true));
});

// ---- the first beat (SPEC 13.20): a soft light at once, the whole one when the host has said so, and the two are one flash
/** When the light starts to climb by more than a tenth after it fell by as much. */
function climbs(rows) { const at = []; let low = 0, high = 0, up = false; for (const { t, hit: v } of rows) { if (!up) { low = Math.min(low, v); if (v > low + 0.1) { up = true; high = v; at.push(t); } } else { high = Math.max(high, v); if (v < high - 0.1) { up = false; low = v; } } } return at; }
/** A trigger pulled every `gap` seconds; the host's word comes `lag` later (never: lag = null). */
const firing = (gap, lag, secs = 9) => { const word = []; let next = 0; return (t, L) => { if (t >= next && t < secs) { touched(L, t); if (lag !== null) word.push(t + lag); next += gap; } while (word.length && word[0] <= t) { word.shift(); struck(L, t, 1); } }; };
test('the first beat: a soft light in the frame of the shot, far under that of a hit; nothing comes of it: it has faded after 0.6 s', () => {
  const r = play(1, (t, L, i) => { if (i === 0) touched(L, t); }); assert.ok(r[0].hit > 0.35 && r[0].hit <= 0.42, 'the frame it happens in: ' + r[0].hit); assert.ok(r[36].hit < 0.1, 'after 0.6 s: ' + r[36].hit); assert.ok(r[50].hit < 0.02); assert.equal(r[20].veil, 0);
  for (let i = 1; i < r.length; i++) assert.ok(r[i].hit <= r[i - 1].hit + 1e-9, 'it only fades');
});
test('the first beat and the hit that follows are one flash, whatever the line: it climbs on to the whole light and never goes dark between them', () => {
  for (const lag of [0, 0.017, 0.06, 0.15, 0.28]) { const r = play(1.2, firing(9, lag)); assert.equal(flashes(r), 1, lag + ' s'); const top = Math.max(...r.map((q) => q.hit)); assert.ok(top > 0.95, lag + ' s: ' + top); assert.ok(Math.min(...r.slice(0, Math.round(lag / F)).map((q) => q.hit).concat(1)) > 0.3, 'dark in between'); }
});
test('held fire at a friend on any line: a light that stays on, at most three climbs in any second, also when the host refuses them all', () => {
  for (const gap of [0.067, 0.1, 0.15, 0.25, 0.3, 0.4, 0.5, 0.8]) for (const lag of [0, 0.03, 0.086, 0.177, 0.295, 0.5, 0.814, null]) {
    const r = play(4, firing(gap, lag)), up = climbs(r); for (let i = 3; i < up.length; i++) assert.ok(up[i] - up[i - 3] > 1, `${gap} s between shots, ${lag} s to the host: four within ${(up[i] - up[i - 3]).toFixed(2)} s`);
    if (gap <= 0.3) assert.ok(Math.min(...r.slice(1, 220).map((q) => q.hit)) > 0.28, `${gap} s, ${lag} s: it blinks dark (${Math.min(...r.slice(1, 220).map((q) => q.hit))})`);
  }
});
test('the first beat with "reduce motion" on: weaker than a hit there too, and nothing sudden', () => {
  const soft = play(1, (t, L, i) => { if (i === 0) touched(L, t); }, true), both = play(1, firing(9, 0.1), true), top = (r) => Math.max(...r.map((q) => q.hit)); assert.ok(top(soft) > 0 && top(soft) < top(both) * 0.6, `${top(soft)} of ${top(both)}`);
  for (const r of [soft, both]) for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i].hit - r[i - 1].hit) < 0.08);
});

test('just back in, nobody can hurt them yet: a quiet edge of light that does not move, there within a third of a second and gone in the frame in which the guard ends', () => {
  for (const calm of [false, true]) {
    const L = newLight(), rows = []; for (let i = 0; i < 180; i++) { const t = i * F; if (i === 0) { wentOut(L, t - 9); cameBack(L, t); } lightNow(L, t, calm, out, false, i < 150); rows.push({ t, ...out }); }
    assert.ok(rows[20].edge > 0.9, 'after a third of a second: ' + rows[20].edge); for (const r of rows.slice(24, 150)) { assert.equal(r.edge, 1); assert.equal(r.hit, 0, 'and no light of a hit'); } assert.equal(rows[150].edge, 0); assert.ok(flashes(rows, 'edge') <= 1);
  }
  const L = newLight(); lightNow(L, 0, false, out); assert.equal(out.edge, 0, 'nobody is guarded who is not said to be');
});
