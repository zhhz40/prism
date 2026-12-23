// Crosshairs: the default is the owner's dot, every setting is brought into range, and codes survive the round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CROSS_DEFAULT, CROSS_STYLES, CROSS_COLORS, CROSS_RANGE, cleanCross, marks, crossCode, crossFrom } from '../../src/core/crosshair.js';
import { DEFAULT_CFG } from '../../src/core/store.js';

test('the default is a white dot with its shadow, and a new player starts with it', () => {
  assert.deepEqual(cleanCross(undefined), CROSS_DEFAULT);
  assert.deepEqual(marks(CROSS_DEFAULT), [{ k: 'dot', r: 3.5 }]);
  assert.equal(CROSS_COLORS[CROSS_DEFAULT.color][0], '#ffffff'); assert.equal(CROSS_DEFAULT.outline, true);
  assert.deepEqual(cleanCross(DEFAULT_CFG.cross), CROSS_DEFAULT);
});
test('junk is brought into range', () => {
  assert.deepEqual(cleanCross({ style: 'x', color: 99, size: -3, gap: 1e9, thick: NaN, alpha: '9', move: 1 }), { ...CROSS_DEFAULT, color: CROSS_COLORS.length - 1, size: CROSS_RANGE.size[0], gap: CROSS_RANGE.gap[1], move: true });
});
test('lines stand off for the spread only when the player asked for it', () => {
  const c = { style: 'cross', gap: 4, size: 5, thick: 2 }, right = (m) => m.find((q) => q.k === 'rect' && q.x > 0);
  assert.equal(right(marks({ ...c, move: false }, 10)).x, 4); assert.equal(right(marks({ ...c, move: true }, 10)).x, 14);
  assert.equal(marks({ ...c, style: 'tee' }).length, 3); assert.equal(marks({ ...c, style: 'crossdot' }).length, 5);
});
test('every crosshair has its own code, and the code gives it back', () => {
  const seen = new Set(); let n = 0;
  for (const [style] of CROSS_STYLES) for (let color = 0; color < CROSS_COLORS.length; color++) for (const size of [2, 7, 14]) for (const gap of [0, 5, 12]) for (const thick of [1, 5]) for (const alpha of [3, 10]) for (const outline of [true, false]) for (const move of [true, false]) {
    const c = { style, color, size, gap, thick, alpha, outline, move }, code = crossCode(c);
    assert.match(code, /^PX-[2-9A-HJ-NP-Z]{6}$/); assert.deepEqual(crossFrom(code), c); seen.add(code); n++;
  }
  assert.equal(seen.size, n);
});
test('a code is forgiving about how it is typed and strict about what it says', () => {
  const code = crossCode({ style: 'tee', color: 2 });
  assert.ok(crossFrom(code.toLowerCase().replace('-', ' ')) && crossFrom(code.slice(3)));
  for (const bad of ['', null, 'PX-', 'PX-000000', 'hello', code + 'A']) assert.equal(crossFrom(bad), null);
  let wrong = 0; for (let i = 3; i < 9; i++) { const c = code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1); if (crossFrom(c) === null) wrong++; }
  assert.ok(wrong >= 5, 'a slip in one character is noticed: ' + wrong + ' of 6');
});
