// From the network's order of near and far to metres on the known floor (src/room/fit.js).   node --test test/unit/roomfit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { lens, upOf, toWorld, floorInv, floorLook, fitLook, invOf, lensOfTurn } from '../../src/room/fit.js';
import { Memory } from '../../src/room/memory.js';
import { ROOM, TABLE, SOFA, VIEW, look, sweep, cast, rot, DEG } from './roomscene.mjs';

/** the middle and the worst tenth of |ln(measured / true)| over the points of a look nearer than `far` */
const off = (L, g, boxes, far = 5, eye = 1.62) => { const M = rot(L.view.yaw, L.view.pitch, L.view.roll), tx = Math.tan(L.view.hfov * DEG / 2), ty = tx / L.view.ratio, E = []; for (let j = 1; j < L.h; j += 3) for (let i = 1; i < L.w; i += 3) { const x = ((i + .5) / L.w * 2 - 1) * tx, y = (1 - (j + .5) / L.h * 2) * ty, z = cast(boxes, 0, eye, 0, M[0][0] * x + M[0][1] * y - M[0][2], M[1][0] * x + M[1][1] * y - M[1][2], M[2][0] * x + M[2][1] * y - M[2][2]) / Math.hypot(x, y, 1); if (z < far) E.push(Math.abs(Math.log(Math.max(.01, invOf(g, L.d[j * L.w + i])) * z))); } E.sort((p, q) => p - q); return [E[E.length >> 1], E[Math.floor(E.length * .9)]]; };

test('lens, upOf, toWorld, floorInv: the game\'s own way of turning a camera', () => {
  const L = lens(66, 16 / 9); assert.ok(Math.abs(L.tx - Math.tan(33 * DEG)) < 1e-12 && Math.abs(L.ty - L.tx * 9 / 16) < 1e-12);
  for (const [y, p, r] of [[0, 0, 0], [30, -20, 0], [-140, 12, 9], [75, -40, -15]]) for (const [x, v] of [[0, 0], [.4, .2], [-.6, -.3]]) {
    const M = rot(y, p, r), w = toWorld(x, v, y, p, r, [0, 0, 0]), t = [0, 1, 2].map((k) => M[k][0] * x + M[k][1] * v - M[k][2]); for (let k = 0; k < 3; k++) assert.ok(Math.abs(w[k] - t[k]) < 1e-9);
    assert.ok(Math.abs(floorInv(x, v, upOf(p, r), 1.62) + t[1] / 1.62) < 1e-9);          // 1/z of the floor there: how fast the direction falls, over the eye height
  }
});
test('the floor look: metres in every look of the sweep, and it is sure', () => {
  const S = sweep([...ROOM, SOFA]), F = floorLook(S); assert.ok(F.ok, F.why); assert.ok(F.sure > .7, 'sure ' + F.sure); assert.equal(F.fits.length, S.length);
  S.forEach((l, i) => { const [m, t] = off(l, F.fits[i], [...ROOM, SOFA]); assert.ok(m < .05 && t < .12, `look ${i}: ${m} ${t}`); });
});
test('a table under the phone does not pass for the floor', () => {
  for (const from of [-20, 0, 25]) { const S = sweep([...ROOM, SOFA, TABLE], { from }), F = floorLook(S); assert.ok(F.ok, F.why); S.forEach((l, i) => { const [m, t] = off(l, F.fits[i], [...ROOM, SOFA, TABLE]); assert.ok(m < .08 && t < .2, `from ${from} look ${i}: ${m} ${t}`); }); }
});
test('only the table seen, or no turn at all: it says so', () => {
  const big = [-1.3, 1.3, .7, .75, -1.5, .4], A = floorLook(sweep([...ROOM, big], { pitch: -64, wide: .4 })); assert.ok(!A.ok || A.sure < .5, 'nothing but table top: ' + A.sure);
  const B = floorLook(sweep([...ROOM, [-1.2, 1.4, .70, .75, -1.7, -.3]], { pitch: -46, wide: .2 })); assert.ok(!B.ok || B.sure < .5, 'the table fills the picture: ' + B.sure);
  const C = floorLook([]); assert.ok(!C.ok && C.sure === 0 && C.why);
  const D = floorLook(sweep([...ROOM]).map((l) => ({ ...l, d: l.d.map(() => 1) }))); assert.ok(!D.ok && D.sure === 0);
});
test('a floor that leans 3 degrees: part of it is found, the metres stay right, and a level floor is left level', () => {
  const lean = 3, tell = (yaw, i) => ({ pitch: -30 + (i % 3 - 1) * 3 + lean * Math.sin(yaw * DEG), roll: (i % 2) * 2 + lean * Math.cos(yaw * DEG) }), S = sweep([...ROOM, SOFA], { tell }), F = floorLook(S), T = sweep([...ROOM, SOFA]);
  assert.ok(F.ok, F.why); assert.ok(F.tilt.x > .8 && F.tilt.x < 4 && Math.abs(F.tilt.z) < 1.5, JSON.stringify(F.tilt)); S.forEach((l, i) => { const [m] = off({ ...l, view: T[i].view }, F.fits[i], [...ROOM, SOFA], 4); assert.ok(m < .1, `look ${i}: ${m}`); });
  const G = floorLook(T); assert.ok(Math.hypot(G.tilt.x, G.tilt.z) < .8, JSON.stringify(G.tilt));
});
test('sixty rooms with a table somewhere before the player: a wrong floor is hardly ever believed, a right one hardly ever refused', () => {
  let r = 5, wrong = 0, refused = 0; const u = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  for (let i = 0; i < 60; i++) {
    const w = .5 + u() * .8, dep = .6 + u() * .8, x = (u() - .5) * 1.6, z = -.25 - u() * 1.2, h = .4 + u() * .5, room = [-2 - u() * 2, 2 + u() * 2, 0, 2.5, -2.5 - u() * 5, 2 + u()], B = [room, [x - w, x + w, h - .05, h, z - dep, z]], S = sweep(B, { pitch: -25 - u() * 14, from: (u() - .5) * 120, wide: .7 + u() * .6 }), F = floorLook(S);
    if (!F.ok) { refused++; continue; } const m = S.map((l, k) => off(l, F.fits[k], B)[0]).sort((p, q) => p - q); if (m[3] > .15) wrong++;
  }
  assert.ok(wrong <= 1, 'wrong ' + wrong); assert.ok(refused <= 4, 'refused ' + refused);
});
test('a later look holds on to the floor alone, and says how far it is backed', () => {
  const l = look([...ROOM, SOFA], { ...VIEW, pitch: -14, yaw: 20 }), g = fitLook(l.d, l.w, l.h, l.view, null, null); assert.ok(g && g.good); const [m, t] = off(l, g, [...ROOM, SOFA]); assert.ok(m < .06 && t < .15, m + ' ' + t); assert.ok(g.reach > 2 && g.reach < 9, 'reach ' + g.reach); assert.ok(g.sure > 0 && g.sure <= 1);
});
test('nothing to hold on to: no answer rather than a wrong one', () => {
  const l = look([[-3, 3, 0, 2.6, -2, 3]], { ...VIEW, pitch: 20 }), g = fitLook(l.d, l.w, l.h, l.view, null, null); assert.ok(!g || !g.good);
  assert.ok(!(fitLook(new Float32Array(98 * 56).fill(2), 98, 56, VIEW, null, null) || {}).good); const n = new Float32Array(98 * 56).fill(NaN); assert.ok(!(fitLook(n, 98, 56, VIEW, null, null) || {}).good);
});
test('the camera angle comes out of how far the picture moves in a turn', () => {
  const paint = (hfov) => [-30, -20, -10, 0, 10, 20, 30].map((yaw) => { const w = 98, h = 56, M = rot(yaw, -12, 0), tx = Math.tan(hfov * DEG / 2), ty = tx * 9 / 16, grey = new Uint8Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = ((i + .5) / w * 2 - 1) * tx, y = (1 - (j + .5) / h * 2) * ty, X = M[0][0] * x + M[0][1] * y - M[0][2], Y = M[1][0] * x + M[1][1] * y - M[1][2], Z = M[2][0] * x + M[2][1] * y - M[2][2], L = Math.atan2(X, -Z), P = Math.atan2(Y, Math.hypot(X, Z)); grey[j * w + i] = 128 + 60 * Math.sin(L * 9 + 2 * Math.sin(P * 7)) + 40 * Math.cos(P * 13 + L * 4); } return { grey, w, h, view: { ...VIEW, yaw, pitch: -12, hfov: 66 } }; });
  for (const t of [56, 62, 66, 72, 78]) { const r = lensOfTurn(paint(t)); assert.ok(r && Math.abs(r.hfov - t) < 1.2, `${t}: ${r && r.hfov}`); assert.ok(r.sure > .5); }
  const still = paint(70).map((l) => ({ ...l, view: { ...l.view, yaw: 0 }, grey: paint(70)[0].grey })); const r = lensOfTurn(still); assert.ok(!r || r.sure < .3, 'no turn, no answer');
});
test('a worktop where nothing is remembered yet is not taken for the floor; next to what is known it is read right', () => {
  // a counter 0.9 m high all along the left wall, no floor to be seen there
  const B = [...ROOM, [-3, -.9, 0, .9, -4.6, 2.6]], M = new Memory(); let t = 0, last; const S = sweep(B, { from: 30 }), F = floorLook(S); assert.ok(F.ok, F.why); S.forEach((l, i) => { M.put(l.d, l.w, l.h, l.view, F.fits[i], t += .3); last = F.fits[i]; });
  const far = look(B, { ...VIEW, yaw: -120, pitch: -25 }), g = fitLook(far.d, far.w, far.h, far.view, M, last); assert.ok(!g || !g.good, 'jumped to the counter: nothing known there');
  let n = 0; for (let yaw = -10; yaw >= -95; yaw -= 14) { const l = look(B, { ...VIEW, yaw, pitch: -20 }), h = fitLook(l.d, l.w, l.h, l.view, M, last); if (!h || !h.good) continue; n++; const [m] = off(l, h, B, 4); assert.ok(m < .15, `yaw ${yaw}: ${m}`); M.put(l.d, l.w, l.h, l.view, h, t += .35); last = h; } assert.ok(n >= 5, 'taken ' + n);
});
test('a look of the sweep that a table fills is left out, and the rest is the floor', () => {
  let left = 0; for (const [w, z] of [[1.2, -.5], [1.7, -.3], [1.7, -.5]]) {
    const B = [...ROOM, SOFA, [-.2, w - .2, .7, .75, z - 1.1, z]], S = [-44, -33, -22, -11, 0, 11, 22, 33, 44].map((yaw, i) => look(B, { ...VIEW, hfov: 50, yaw, pitch: -34 + (i % 3 - 1) * 3, roll: (i % 2) * 2 })), F = floorLook(S); assert.ok(F.ok, F.why); left += F.left;
    assert.equal(F.fits.length, 9); S.forEach((l, i) => { if (!F.fits[i].good) return; const [m] = off(l, F.fits[i], B); assert.ok(m < .1, `look ${i}: ${m}`); });
  }
  assert.ok(left >= 1, 'left out ' + left);
});
