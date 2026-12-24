// Every weapon fires bullets (fx.js, props.js): a short bright streak that is gone, never a line of light that stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WEAPONS } from '../../src/core/const.js';
import { Fx } from '../../src/render/fx.js';

const { TRACER, caseKind } = Fx._debug, guns = Object.keys(WEAPONS).filter((w) => !WEAPONS[w].melee);
const src = (f) => readFileSync(new URL('../../src/render/' + f, import.meta.url), 'utf8');

test('every gun has a round of its own: short, very fast, no other kind of shot', () => {
  for (const w of guns) {
    const t = TRACER[w]; assert.ok(t, w + ' has none');
    assert.ok(!('style' in t) && !('linger' in t), w + ' still has a style');
    assert.ok(t.speed >= 240 && t.speed <= 900, w + ' flies at ' + t.speed + ' m/s');
    assert.ok(t.bolt > 0 && t.bolt <= 4.5, w + ' shows ' + t.bolt + ' m of light');
    assert.ok(t.trail * t.speed <= 4.5, w + ' drags ' + (t.trail * t.speed).toFixed(1) + ' m behind it');
    assert.ok(t.every >= 1, w);
  }
});
test('my own round is seen from behind: a short streak for the eye, clear of the gas on the third frame, gone after the fourth, never ahead of the round', () => {
  const { ownStreak, OWN_T } = Fx._debug, out = [0, 0], EYE = 0.6, F = 1 / 60;      // EYE: from the eye to the muzzle; EYE / (EYE + d) = how far from the dot, of the way to the muzzle
  const far = (d) => EYE / (EYE + d);
  for (const speed of [240, 300, 620]) for (const len of [3, 6, 45]) {
    let was = -1;
    for (let f = 1; f * F <= OWN_T + 1e-6; f++) {
      const head = Math.min(speed * f * F, len); if (!ownStreak(f * F, head, out)) { assert.ok(f > 2, 'not drawn at all'); break; }
      assert.ok(out[1] <= head + 1e-9 && out[0] < out[1], `frame ${f}: ${out} with the round at ${head}`); assert.ok(out[0] > was, 'it stands still'); was = out[0];
      assert.ok(out[1] - out[0] <= 14, 'a line of ' + (out[1] - out[0]) + ' m');
      if (f === 3 && len > 3) assert.ok(far(out[0]) > 0.25 && far(out[0]) - far(out[1]) > 0.12, 'nothing to see: ' + out);
    }
  }
  assert.ok(OWN_T > 0.05 && OWN_T <= 0.07, String(OWN_T)); assert.equal(ownStreak(OWN_T + F, 30, out), false);
});
test('only a bolt rifle leaves a wake of air, and it is gone in 0.15 s', () => {
  for (const w of guns) {
    const wake = TRACER[w].wake || 0; assert.ok(wake <= 0.15, w + ' ' + wake);
    if (WEAPONS[w].fam !== 'sniper') assert.equal(wake, 0, w + ' leaves a wake');
  }
  assert.ok(TRACER.longshot.wake > 0 && TRACER.skylark.wake > 0);
});
test('a quiet weapon shows next to nothing', () => {
  for (const w of guns) if (WEAPONS[w].quiet) { assert.ok(TRACER[w].dim < 0.5, w); assert.equal(TRACER[w].flash, 0, w); assert.ok(TRACER[w].every >= 6, w); }
});
test('no line of light is left in the code of the effects', () => {
  const fx = src('fx.js');
  assert.ok(!/\bBEAM\b|\bZAP\b|\bLANCE\b|writeBeam|spawnBeam|SPR\.zap|'zap'/.test(fx), 'fx.js still knows one');
  const props = src('props.js'), at = props.indexOf('function drawStreak'), shell = props.slice(at, props.indexOf('\n}', at));
  assert.ok(at > 0 && !/C\.(hot|fire|white)/.test(shell), 'a strike still comes down as a bar of light');
  assert.ok(70 * +/s\.ay \* ([\d.]+)/.exec(shell)[1] <= 8, 'and a long one');
});
test('a spent case fits the weapon', () => {
  assert.equal(caseKind('pulse'), 'rifle'); assert.equal(caseKind('longshot'), 'rifle'); assert.equal(caseKind('scatter'), 'shell');
  assert.equal(caseKind('spark'), 'pistol'); assert.equal(caseKind('volt'), 'pistol'); assert.equal(caseKind('nope'), 'rifle');
});
test('the weapon in my own hand throws its case itself: Fx offers nobody a way to throw a second one', () => {
  assert.equal(Fx.casing, undefined);
  assert.match(src('fx.js'), /from '\.\/worldcases\.js'/); assert.doesNotMatch(src('fx.js'), /from '\.\/cases\.js'/);
});
test('a muzzle flash is over in two frames, and each class of weapon has a shape of its own', () => {
  const { flashOf, FLASH_LIFE } = Fx._debug, shape = (w) => JSON.stringify(flashOf(w));
  assert.ok(FLASH_LIFE > 0.02 && FLASH_LIFE <= 0.034, String(FLASH_LIFE));
  const kinds = ['pulse', 'scatter', 'spark', 'longshot', 'volt', 'monsoon'].map(shape);
  assert.equal(new Set(kinds).size, kinds.length, 'two classes flash alike');
  for (const w of guns) {
    const f = flashOf(w); assert.ok(f, w);
    if (WEAPONS[w].quiet) { assert.equal(f.star, 0, w); assert.equal(f.tongue[0], 0, w); assert.equal(f.jets, 0, w); }
    else { assert.ok(f.star > 0.1 && f.star <= 0.5, w); assert.ok(f.tongue[0] <= 0.6, w + ' throws a flame of ' + f.tongue[0] + ' m'); }
  }
});
test('one flash a shot: the figures do not put a glow of their own at the muzzle, or a quiet weapon would flash like any other', () => {
  const s = src('actors.js'), glows = [...s.matchAll(/glow\(a\.pt\[3\], a\.pt\[4\], a\.pt\[5\]/g)];
  assert.ok(/toArena\(a, .*MUZZLE|muzzle\)\.applyQuaternion/.test(s), 'point 3..5 is no longer the muzzle: this test looks in the wrong place');
  assert.equal(glows.length, 0, glows.length + ' glows at the muzzle in actors.js');
});
