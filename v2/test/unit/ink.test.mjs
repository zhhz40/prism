// Colours of the sides as letters (src/hud/ink.js): light enough to be read next to their dark edge, still the same colour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inkOf, lumOf, INK_LEAST } from '../../src/hud/ink.js';
import { TEAM, HOSTILE, FRIENDLY, BOSSES, PERKS } from '../../src/core/const.js';

const int = (hex) => parseInt(hex.slice(1), 16);
const EDGE = lumOf(0x060a0a), ratio = (l) => (l + 0.05) / (EDGE + 0.05);
const hue = (n) => { const c = [n >> 16 & 255, n >> 8 & 255, n & 255], top = Math.max(...c); return c.indexOf(top); };

test('every colour a name can have reads 7 : 1 next to the dark edge, and keeps its hue', () => {
  const all = [HOSTILE.int, FRIENDLY.int, ...Object.values(TEAM).map((t) => t.int), ...BOSSES.map((b) => b.tint), ...Object.values(PERKS).map((p) => p.tint)];
  assert.ok(all.length > 8 && all.every((n) => n > 0));
  for (const n of all) {
    const ink = int(inkOf(n));
    assert.ok(lumOf(ink) >= INK_LEAST - 0.005, n.toString(16) + ' -> ' + inkOf(n));
    assert.ok(ratio(lumOf(ink)) > 7, inkOf(n));
    assert.equal(hue(ink), hue(n), n.toString(16) + ' -> ' + inkOf(n));
  }
});
test('a colour that is light enough stays as it is', () => {
  assert.equal(inkOf(0xffffff), '#ffffff');
  assert.equal(inkOf(0xffc83c), '#ffc83c');
});
