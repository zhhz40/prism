// Edge pointers (SPEC 13.9): which side a drone outside the view is on, and which ones get a pointer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sideOf, pick, SIDE } from '../../src/hud/pointers.js';

const W = 844;

test('a drone inside the view gets no side; one past an edge gets that side', () => {
  assert.equal(sideOf(W / 2, false, W, 0), 0);
  assert.equal(sideOf(W * 0.06, false, W, 0), 0);
  assert.equal(sideOf(W * 0.94, false, W, 0), 0);
  assert.equal(sideOf(W * 0.03, false, W, 0), -1, 'its middle is at the left edge');
  assert.equal(sideOf(-200, false, W, 0), -1);
  assert.equal(sideOf(W * 0.97, false, W, 0), 1);
  assert.equal(sideOf(W + 500, false, W, 0), 1);
});

test('a drone behind the camera is mirrored by the projection: left on screen means turn right', () => {
  assert.equal(sideOf(W * 0.2, true, W, 0), 1);
  assert.equal(sideOf(W * 0.8, true, W, 0), -1);
  assert.equal(sideOf(-4000, true, W, 0), 1);
});

test('a drone straight behind keeps the side it had instead of flickering', () => {
  assert.equal(sideOf(W / 2 + 10, true, W, 1), 1);
  assert.equal(sideOf(W / 2 - 10, true, W, -1), -1);
  assert.equal(sideOf(W / 2 + 10, true, W, 0), -1, 'no memory: the projection decides');
  assert.equal(sideOf(W / 2 + W * 0.1, true, W, 1), -1, 'far enough across, it changes side');
});

test('pick: nearest first, at most SIDE a side, nothing for a drone in view', () => {
  const mk = (id, x, behind, d) => ({ id, x, behind, d, side: 0 });
  const list = [mk('far', -50, false, 30), mk('near', -50, false, 4), mk('mid', -50, false, 12), mk('more', -50, false, 20),
    mk('seen', W / 2, false, 2), mk('back', W * 0.2, true, 6), mk('right', W + 30, false, 9)];
  const out = pick(list, W, new Map(), [[], []]);
  assert.equal(SIDE, 3);
  assert.deepEqual(out[0].map((q) => q.id), ['near', 'mid', 'more'], 'the fourth on the left is left out');
  assert.deepEqual(out[1].map((q) => q.id), ['back', 'right']);
  assert.equal(list.find((q) => q.id === 'seen').side, 0);
});

test('pick: empty and reused arrays', () => {
  const out = [[{ id: 'old' }], [{ id: 'old' }]];
  pick([], W, null, out);
  assert.deepEqual(out, [[], []]);
});
