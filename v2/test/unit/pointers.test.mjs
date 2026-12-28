// Edge pointers (SPEC 13.9): which side a drone outside the view is on, and which ones get a pointer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sideOf, pick, SIDE, MOST } from '../../src/hud/pointers.js';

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

// Two arrows at most (the walk of 26 December: four of them, all with metres, lay beside the thumbs and were read by nobody): the nearest
// one, which carries the metres, and whoever is hitting me. The upgrades to pick from are few and all wanted: they are always pointed at.
const mk = (id, x, behind, d, v = {}) => ({ id, x, behind, d, v, side: 0, main: false });
const ids = (side) => side.map((q) => q.id);

test('pick: the nearest one that is out of view, and nobody else while nobody hits me', () => {
  const list = [mk('far', -50, false, 30), mk('near', -50, false, 4), mk('seen', W / 2, false, 2), mk('back', W * 0.2, true, 6), mk('right', W + 30, false, 9)];
  const mem = { near: null, by: null }, out = pick(list, W, new Map(), mem, [[], []]);
  assert.equal(MOST, 2);
  assert.deepEqual(ids(out[0]), ['near']); assert.deepEqual(ids(out[1]), []);
  assert.equal(out[0][0].main, true, 'it says how far');
  assert.equal(mem.near, 'near');
  assert.equal(list.find((q) => q.id === 'seen').side, 0);
});

test('pick: whoever hits me is pointed at too, without metres, and on its own side', () => {
  const list = [mk('near', -50, false, 4), mk('mid', -50, false, 12), mk('sniper', W + 90, false, 30)];
  const out = pick(list, W, new Map(), { near: null, by: 'sniper' }, [[], []]);
  assert.deepEqual(ids(out[0]), ['near']); assert.deepEqual(ids(out[1]), ['sniper']);
  assert.equal(out[1][0].main, false);
  assert.deepEqual(ids(pick(list, W, new Map(), { near: null, by: 'near' }, [[], []])[0]), ['near'], 'the nearest one hits me: one arrow');
});

test('pick: the arrow stays with the one it points at until another is clearly nearer', () => {
  const mem = { near: 'a', by: null };
  const two = (a, b) => pick([mk('a', -50, false, a), mk('b', W + 50, false, b)], W, new Map(), mem, [[], []]);
  let out = two(6, 5.4); assert.deepEqual([ids(out[0]), ids(out[1])], [['a'], []], 'half a metre nearer is no reason to jump to the other side');
  out = two(6, 4.4); assert.deepEqual([ids(out[0]), ids(out[1])], [[], ['b']]); assert.equal(mem.near, 'b');
  out = pick([mk('a', -50, false, 9), mk('b', W / 2, false, 3)], W, new Map(), mem, [[], []]);
  assert.deepEqual(ids(out[0]), ['a'], 'the one it pointed at came into view: the next one');
});

test('pick: a boss has the second place, and every upgrade is pointed at', () => {
  const boss = mk('boss', W + 40, false, 20, { boss: 'anvil' }), near = mk('near', -50, false, 4);
  let out = pick([near, boss], W, new Map(), { near: null, by: null }, [[], []]);
  assert.deepEqual([ids(out[0]), ids(out[1])], [['near'], ['boss']]);
  const perks = [1, 2, 3].map((n) => mk('p' + n, -50 * n, false, n, { perk: 'medic' }));
  out = pick(perks, W, new Map(), { near: null, by: null }, [[], []]);
  assert.deepEqual(ids(out[0]), ['p1', 'p2', 'p3']); assert.equal(SIDE, 3);
});

test('pick: empty and reused arrays', () => {
  const out = [[{ id: 'old' }], [{ id: 'old' }]], mem = { near: 'old', by: 'old' };
  pick([], W, null, mem, out);
  assert.deepEqual(out, [[], []]); assert.equal(mem.near, null);
});
