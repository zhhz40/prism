import test from 'node:test';
import assert from 'node:assert/strict';
import { PW, PH, cutFor, pointsOf, isSeen, bodyOf, metres, clothOf, partAt, sticksOut, isSomebody, stands, nextOf, isPiece } from '../../src/client/pose.js';
import { partsOf } from '../../src/client/outfit.js';
import { figure, CROUCHES } from './bodypoints.mjs';

/** Somebody who stands, tall 1.7 m in shares: box from y 0.1, height h. mirror: seen from the back. wide: how far they have turned (1 front, 0 side). */
const person = (h = 0.6, face = 1, cx = 0.5, y = 0.1) => figure(cx, y, h, face), box = (h = 0.6, cx = 0.5, y = 0.1) => ({ x: cx - 0.14 * h, y, w: 0.28 * h, h, score: 0.9 });
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} is not ${b}`);

test('the cut: three to four, the box in its middle', () => {
  const c = cutFor({ x: 0.4, y: 0.2, w: 0.1, h: 0.4 }, []); near(c[3], 0.5, 1e-9); near(c[2], 0.375, 1e-9); near(c[0] + c[2] / 2, 0.45, 1e-9); near(c[1] + c[3] / 2, 0.4, 1e-9);
  const w = cutFor({ x: 0.1, y: 0.4, w: 0.6, h: 0.2 }, []); near(w[2], 0.75, 1e-9); near(w[3], 1, 1e-9); near(w[2] / w[3], PW / PH, 1e-9);
});
test('the highest number of each row is the place, the lower of the two how sure', () => {
  const xs = new Float32Array(12 * 384), ys = new Float32Array(12 * 512); for (let j = 0; j < 12; j++) { xs[j * 384 + 96 + j] = 0.8; ys[j * 512 + 256] = 0.5 + j / 100; }
  const p = pointsOf(xs, ys, [0.2, 0.1, 0.3, 0.4], new Float32Array(36)); near(p[0], 0.275, 1e-6); near(p[1], 0.3, 1e-6); near(p[2], 0.5, 1e-6); near(p[33], 0.2 + 107 / 384 * 0.3, 1e-6); near(p[35], 0.61, 1e-6);
});
test('whole or behind a wall: as tall, as far away', () => {
  const p = person(), all = bodyOf(p, box()); assert.equal(all.whole, true); near(all.tall, 0.6, 0.02);
  const half = { ...box(), h: 0.32 }, cut = bodyOf(p, half); assert.equal(cut.whole, false); near(cut.tall, 0.6, 0.02, 'legs hidden'); near(metres(cut.tall, 0.73), metres(0.6, 0.73), 0.15);
  assert.equal(isSeen(p, 8, half), false); assert.equal(isSeen(p, 6, half), true); const c = clothOf(p, cut, half, []); assert.ok(c[3] > 0.05 && c[7] === 0, 'no knee: no legs');
  near(bodyOf(p, half, {}, 0.25).tall, 0.72, 0.01, 'their own torso');
});
test('hips or shoulders not seen: nothing is said', () => { const p = person(); p[20] = p[23] = 0.1; assert.equal(bodyOf(p, box()), null); });
test('somebody, or a thing', () => { const p = person(); assert.equal(isSomebody(p, box()), true); assert.equal(isSomebody(p, { ...box(), h: 0.32 }), true, 'behind a wall'); for (const j of [0, 1, 6, 7]) p[3 * j + 2] = 0.3; assert.equal(isSomebody(p, box()), false); assert.equal(isSomebody(p, box(), true), false);
  for (const j of [0, 1, 6, 7]) p[3 * j + 2] = 0.43; assert.equal(isSomebody(p, box()), false, 'by day a motorcycle or a dog that sits comes that far'); assert.equal(isSomebody(p, box(), true), true, 'in the dark people are no surer'); });
test('which way they face', () => { assert.ok(bodyOf(person(0.6, 1), box()).turn > 0.8); assert.ok(bodyOf(person(0.6, -1), box()).turn < -0.8); near(bodyOf(person(0.6, 0.05), box()).turn, 0, 0.1); });
test('the cloth: the lower half of the trunk, never above the shoulders, and both legs round the knees: where the box has them too, when it shows all of somebody', () => {
  const p = person(), b = box(), o = bodyOf(p, b), c = clothOf(p, o, b, []), w = partsOf(b.x, b.y, b.w, b.h, b.h / 2, b.h / 2, false, []); assert.ok(c[1] > o.sy + 0.4 * o.torso && c[1] + c[3] < o.hy + 0.01); for (const x of [c[0], c[0] + c[2]]) assert.ok(Math.abs(x - 0.5) < 0.093 * 0.6, 'no arm, no wall beside them');
  for (const i of [1, 5]) { near(c[i], w[i], 0.05 * 0.6, 'the same place'); near(c[i] + c[i + 2], w[i] + w[i + 2], 0.05 * 0.6, 'the same end'); } assert.ok(c[4] > b.x && c[4] + c[6] < b.x + b.w);
  for (const face of [-1, 0.1]) { const q = clothOf(person(0.6, face), bodyOf(person(0.6, face), b), b, []); near(q[1], c[1], 0.001); assert.ok(q[2] > 0.03 && q[2] <= c[2] + 1e-6, 'their back, and from the side'); }
  const low = figure(0.5, 0.1, 0.6, 1, 0.7, CROUCHES), k = { x: 0.38, y: 0.1, w: 0.24, h: 0.36, score: 0.8 }, kc = clothOf(low, bodyOf(low, k), k, []); assert.ok(kc[1] > 0.1 + 0.25 * 0.6 && kc[1] + kc[3] < 0.1 + 0.45 * 0.6, 'whoever crouches');
  const lies = person(); for (let j = 0; j < 12; j++) { const x = p[3 * j] - 0.5, y = p[3 * j + 1] - 0.4; lies[3 * j] = 0.5 + y; lies[3 * j + 1] = 0.5 + x; } const lb = { x: 0.2, y: 0.41, w: 0.6, h: 0.18, score: 0.8 }, lo = bodyOf(lies, lb), lc = clothOf(lies, lo, lb, []); assert.ok(lc[0] > lo.sx && lc[0] + lc[2] < lo.hx + 0.02 && lc[3] > 0, 'whoever lies');
});
test('the cloth of somebody whose hips a wall hides: under both shoulders, as far as there is anything; a head alone has none', () => {
  const p = person(), b = { ...box(), h: 0.25 }; for (let j = 6; j < 12; j++) p[3 * j + 2] = 0.1; assert.equal(bodyOf(p, b), null); const c = clothOf(p, null, b, []); assert.ok(c[3] > 0.02 && c[1] > p[1] + 0.3 * 0.18 && c[1] + c[3] <= b.y + b.h + 1e-9 && c[7] === 0);
  p[2] = 0.3; assert.equal(clothOf(p, null, b, [])[3], 0, 'one shoulder is a guess'); p[2] = 0.7; assert.equal(clothOf(p, null, { ...b, h: 0.13 }, [])[3], 0, 'the wall ends at the shoulders'); assert.equal(clothOf(new Float32Array(36), null, b, [])[3], 0);
  for (const j of [0, 1]) p[3 * j + 1] = 0.12; assert.equal(clothOf(p, null, b, [])[3], 0, 'shoulders in the hair are none');
});
test('which part a shot meets, and that it goes past', () => {
  const p = person(), b = box(), o = bodyOf(p, b), at = (x, y) => partAt(p, o, b, x, 0.1 + y * 0.6); let r = at(0.5, 0.35); assert.ok(r.part === 'torso' && r.off < 0); r = at(0.5 + 0.06 * 0.6, 0.85); assert.ok(r.part === 'legs' && r.off < 0); r = at(0.5, 0.07); assert.ok(r.part === 'head' && r.off < 0);
  r = at(0.5 + 0.115 * 0.6, 0.45); assert.ok(r.part === 'arms' && r.off < 0); assert.ok(at(0.5 + 0.2 * 0.6, 0.85).off > 0, 'beside the legs'); assert.ok(at(0.5 + 0.13 * 0.6, 0.02).off > 0, 'beside the head, in the corner of the box');
});
test('is there something in the box that the points do not show? By how much it sticks out beyond them', () => {
  const p = person(), b = box(), o = bodyOf(p, b); assert.ok(sticksOut(p, o, b) < 0.15, 'whoever stands fills their box: ' + sticksOut(p, o, b)); const q = p.slice(); q[8] = 0.1; q[14] = 0.1; assert.ok(sticksOut(q, o, b) < 0.25, 'an arm beside the body that is not seen');
  for (const [dx, dy, dw, dh, what] of [[0, 0, 0.1, 0, 'an arm to the right'], [-0.1, 0, 0.1, 0, 'to the left'], [0, -0.1, 0, 0.1, 'above the head'], [0, 0, 0, 0.1, 'below the feet']]) assert.ok(sticksOut(p, o, { ...b, x: b.x + dx, y: b.y + dy, w: b.w + dw, h: b.h + dh }) > 0.3, what);
  const legs = person(); for (const j of [8, 9, 10, 11]) legs[3 * j + 2] = 0.1; assert.ok(sticksOut(legs, o, b) > 1, 'legs that are not seen');
});
test('whom a look asks: the nearest to the crosshair; a faint second box on somebody who has a surer one only when nobody else is left, or when the surer one has shown nobody', () => {
  const b = (x, y, w, h, score) => ({ x, y, w, h, score }), her = b(0.44, 0.2, 0.14, 0.5, 0.7), trunk = b(0.45, 0.24, 0.11, 0.24, 0.16), leg = b(0.5, 0.45, 0.06, 0.24, 0.1), him = b(0.66, 0.22, 0.14, 0.48, 0.5), far = b(0.1, 0.4, 0.05, 0.15, 0.2), nothing = new Float32Array(36);
  const order = (list, points) => { const out = []; for (const o of list) o.p = null; for (;;) { const o = nextOf(list); if (!o) return out; o.p = points(o); out.push(o); } };
  const shown = (o) => person(o.h, 1, o.x + o.w / 2, o.y);
  assert.deepEqual(order([trunk, leg, far, him, her], shown).slice(0, 3), [her, him, far]); assert.deepEqual(order([trunk, her], shown), [her, trunk]); assert.deepEqual(order([trunk, leg], shown), [leg, trunk], 'they are all there is'); assert.equal(nextOf([]), null);
  assert.deepEqual(order([trunk, leg, far, him, her], (o) => (o === her ? nothing : shown(o))).slice(0, 2), [her, leg], 'no shoulders and hips in the surer one: maybe in this one, before somebody beside them');
  const behind = b(0.47, 0.25, 0.08, 0.3, 0.4); assert.deepEqual(order([her, behind, him], shown), [her, behind, him], 'somebody the finder is half as sure of may stand behind them: no piece');
});
test('a faint box inside a surer one is a piece of the same person, unless the points show two trunks', () => {
  const her = { ...box(), score: 0.6 }, piece = { x: 0.44, y: 0.15, w: 0.12, h: 0.28, score: 0.16 }; her.o = bodyOf(person(), her); assert.equal(isPiece(piece, [her, piece]), true, 'no points: nobody knows'); piece.o = { ...her.o }; assert.equal(isPiece(piece, [her, piece]), true, 'the same trunk'); assert.equal(isPiece(her, [her, piece]), false);
  piece.o = { ...her.o, sx: her.o.sx + 0.6 * her.o.torso, hx: her.o.hx + 0.6 * her.o.torso }; assert.equal(isPiece(piece, [her, piece]), false, 'two trunks beside each other'); assert.equal(isPiece({ ...piece, x: 0.7, o: null }, [her]), false, 'somewhere else');
});
test('a faint box beside them in which the points find their own shoulders and hips is them as well, however little the two boxes overlap', () => {
  const her = { x: 0.45, y: 0.35, w: 0.12, h: 0.42, score: 0.69 }, faint = { x: 0.31, y: 0.44, w: 0.2, h: 0.3, score: 0.07 }; her.p = figure(0.49, 0.36, 0.41); faint.p = figure(0.487, 0.362, 0.405);      // two boxes of one look at one friend in the dark
  for (const b of [her, faint]) { b.o = bodyOf(b.p, b); assert.ok(b.o && isSomebody(b.p, b, true)); } assert.ok(Math.hypot(her.o.sx - faint.o.sx, her.o.sy - faint.o.sy) < 0.05 * her.o.torso + 0.01);
  assert.equal(isPiece(faint, [her, faint]), true, 'one friend, not two'); assert.equal(isPiece(her, [her, faint]), false, 'the surer box is them'); assert.equal(isPiece({ ...faint, o: null }, [her]), false, 'no trunk in it: the boxes say that it is beside them');
  const other = { ...faint }; other.p = figure(0.4, 0.44, 0.41); other.o = bodyOf(other.p, other); assert.ok(other.o); assert.equal(isPiece(other, [her, other]), false, 'a friend at their elbow has a trunk of their own');
});
test('the known picture', () => { const p = new Float32Array(36); [[8, 0.43, 0.47], [9, 0.61, 0.5], [10, 0.4, 0.81], [11, 0.58, 0.84]].forEach(([j, x, y]) => p.set([x, y, 0.5], 3 * j)); assert.equal(stands(p), true); p[24] = 0.61; p[27] = 0.43; assert.equal(stands(p), false, 'left and right mixed up'); assert.equal(stands(null), false); });
