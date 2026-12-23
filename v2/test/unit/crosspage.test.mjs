// The parts of the crosshair page that need no browser (src/ui/cross.js): presets and what a pasted text stands for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CROSS_DEFAULT, cleanCross, crossCode, crossFrom } from '../../src/core/crosshair.js';
import { PRESETS, readCode, partsOf } from '../../src/ui/cross.js';

test('the default comes first, then five others; all are valid, different and survive their code', () => {
  assert.equal(PRESETS.length, 6);
  assert.deepEqual(PRESETS[0][1], CROSS_DEFAULT);
  for (const [name, c] of PRESETS) { assert.deepEqual(cleanCross(c), c, name); assert.deepEqual(crossFrom(crossCode(c)), c, name); }
  assert.equal(new Set(PRESETS.map((p) => crossCode(p[1]))).size, 6);
});
test('a code is found in what people really paste, and nothing else passes', () => {
  const c = PRESETS[3][1], code = crossCode(c);
  for (const text of [code, ' ' + code.toLowerCase() + '\n', code.slice(3), 'try my crosshair ' + code + ' it is good', code.replace('-', ' ')]) assert.deepEqual(readCode(text), c, JSON.stringify(text));
  const last = code.slice(-1) === '2' ? '3' : '2';
  for (const text of ['', null, 'hello', 'PX-', code.slice(0, -1) + last, code + 'AB', 'https://example.com/PX']) assert.equal(readCode(text), null, JSON.stringify(text));
});
test('a dot has only a size; every other style has all its parts', () => {
  assert.deepEqual(partsOf('dot'), { size: true, gap: false, thick: false, move: false });
  assert.ok(Object.values(partsOf('cross')).every(Boolean));
});
