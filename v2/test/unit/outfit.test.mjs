// Who is who, by what they wear (SPEC 11.2.1, "The clothes"): the sums of outfit.js, the roll call (ui/roll.js) and the word on the wire (SPEC 7). Drawn colours and made-up people; whole matches are in clothes.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Outfits, Cloth, readCloth, partsOf, apart, wears, blur, scraps, NUMS, SEATS } from '../../src/client/outfit.js';
import { RollCall, twinsLine } from '../../src/ui/roll.js';
import { matchOf, partOf } from '../../src/client/sights.js';
import { Client, resolveVictim } from '../../src/client/client.js';
import { Crowd, bodyOf } from '../../src/client/crowd.js';
import { Host } from '../../src/host/host.js';
import { G, resetMatch, resetSelf } from '../../src/core/state.js';
import { newProfile, DEFAULT_CFG } from '../../src/core/store.js';
import { bus } from '../../src/core/bus.js';
import { VERSION } from '../../src/core/const.js';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { cleanWear } from '../../src/core/util.js';

const src = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
const CLOTH = { black: [30, 30, 33], white: [225, 225, 222], red: [176, 34, 38], green: [44, 116, 62], blue: [42, 76, 168], jeans: [70, 86, 120], sand: [190, 170, 130] };
/** 8 x 6 dots: the chest left, the legs right, in a light [r, g, b]. */
function dots(top, legs, light = [1, 1, 1]) { const px = new Uint8ClampedArray(192); for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) { const c = x < 4 ? top : legs, o = (y * 8 + x) * 4, n = ((x * 7 + y * 13) % 9) - 4; for (let k = 0; k < 3; k++) px[o + k] = c[k] * light[k] + n; px[o + 3] = 255; } return px; }
const look = (top, legs, light) => ({ m: readCloth(dots(CLOTH[top], CLOTH[legs || 'jeans'], light), !!legs, new Float64Array(NUMS)), legs: !!legs });
const ANN = look('red', 'jeans').m, BEN = look('blue', 'sand').m, CAT = look('white', 'black').m, near = (m, k = 1) => Float64Array.from(m, (v, i) => v + 0.25 * k * Math.sin(i * 7.3 + k));
const us = (...ids) => { const O = new Outfits(); O.folk(new Set(ids)); return O; }, see = (O, id, m, t, n = 4, legs = true) => { for (let i = 0; i < n; i++) O.look(id, near(m, i % 3 - 1), legs, t + i * 0.2); return t + n * 0.2; }, top = (O, id) => { const d = O.of(id); if (!d) return null; let b = 0; for (let p = 1; p < SEATS; p++) if (d[p] > d[b]) b = p; return [O.ids[b], d[b]]; };
/** What the phones say: this one points at me, the others do not. */
const says = (O, pid, v = 1.5) => Float64Array.from({ length: SEATS }, (_, p) => (O.ids[p] === pid ? v : O.ids[p] ? -v : 0)), NONE = new Float64Array(SEATS);

test('eleven numbers about the chest and the legs: alike for the same clothes in sun and shade, far apart for other clothes, and nothing of the legs where they are not to be seen', () => {
  for (const [a, b] of [['red', 'jeans'], ['blue', 'sand'], ['green', 'black']]) assert.ok(apart(look(a, b), look(a, b, [0.72, 0.75, 0.8])) < 0.5, a + ' in the shade');
  const all = [look('red', 'jeans'), look('blue', 'sand'), look('white', 'black'), look('green', 'jeans')]; for (const a of all) for (const b of all) if (a !== b) assert.ok(apart(a, b) > 1.7, 'other clothes: ' + apart(a, b));
  const half = look('red', null); assert.deepEqual([...half.m.subarray(5)], [0, 0, 0, 0, 0, 0]); assert.ok(apart(half, look('red', 'black')) < 0.1, 'the chest alone is compared with the chest');
});

test('the top speaks for itself: two friends in the same trousers are two outfits when their tops differ, by day and in the shade, also where only the light of it differs, or only its colour', () => {
  const two = (a, b, legs, la, lb) => apart(look(a, legs, la), look(b, legs, lb)), SHADE = [0.72, 0.75, 0.8];
  for (const legs of ['jeans', 'black', 'sand']) for (const [a, b] of [['black', 'white'], ['red', 'blue'], ['black', 'red'], ['black', 'blue'], ['red', 'green']]) for (const l of [undefined, SHADE]) assert.ok(two(a, b, legs, l, undefined) > 2, `${a} and ${b} over ${legs}${l ? ', one of them in the shade' : ''}: ${two(a, b, legs, l, undefined).toFixed(2)}`);
  for (const top of ['black', 'white', 'red', 'blue']) assert.ok(two(top, top, 'jeans', SHADE, undefined) < 0.6, 'the same top in the shade: ' + top);
  // nobody has held a roll call, and both are looked at in turn: what the phones say of one of them is not said of the other
  for (const [a, b] of [['black', 'white'], ['red', 'blue']]) {
    const O = us('ann', 'ben'), x = look(a, 'jeans').m, y = look(b, 'jeans').m; let t = 1; for (let k = 0; k < 6; k++) { t = see(O, 1, x, t); O.tell(1, says(O, 'ann'), NONE, says(O, 'ann'), 1.5, t); t = see(O, 2, y, t); O.tell(2, says(O, 'ben'), NONE, says(O, 'ben'), 1.5, t); }
    assert.equal(O.g.filter((g) => g.on).length, 2, a + ' and ' + b); assert.equal(top(O, 1)[0], 'ann'); assert.equal(top(O, 2)[0], 'ben'); assert.ok(top(O, 1)[1] > 0.9 && top(O, 2)[1] > 0.9, String([top(O, 1), top(O, 2)]));
  }
});

/** A friend of `tall` metres, painted in metres under his hair, d metres away; a wall or a sofa hides everything below `cut`. What is read of him: the numbers, how many of the chest's dots are his face, and whether legs are. null: nothing. */
const SKIN = [196, 150, 124], SHIRT = [42, 76, 168], TROUSERS = [70, 86, 120], GREY = [150, 148, 140], FACE_TO = 0.24;
function behind(cut, { tall = 1.7, wide = 0.46, d = 3, shirt = SHIRT, foot = false } = {}) {      // foot: it is the picture that ends there
  const s = tall / 1.7, w = s * (cut < 0.24 * s ? 0.17 : cut < 0.33 * s ? 0.24 : wide), hw = w / 2 / d, hh = Math.min(cut, tall) / 2 / d, part = partOf(hw / hh), k = { away: 0, at: 0 }; bodyOf(k, hw, hh, (0.2 - Math.min(cut, tall) / 2) / d, false, false, false, foot, part, { pitch: 0, t: 1 }, false);
  const g = 1.6 / d, W = 2 * hw / g, H = 2 * hh / g, x0 = 0.5 - W / 2, y0 = foot ? 1 - H : 0.5 - H / 2, p = partsOf(x0, y0, W, H, k.up / g, k.down / g, part > 0, new Float64Array(8)), legs = p[7] * 320 >= 4; if (!(p[2] * 320 >= 3 && p[3] * 320 >= 4)) return null;
  const px = new Uint8ClampedArray(192); let face = 0;
  for (let q = 0; q < (legs ? 2 : 1); q++) for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) { const Y = (p[q * 4 + 1] + p[q * 4 + 3] * (y + 0.5) / 6 - y0) * g * d / s, c = Y * s > cut ? GREY : Y < 0.3 ? SKIN : Y < 0.85 ? shirt : TROUSERS; if (!q && Y < FACE_TO) face++; px.set([...c, 255], (y * 8 + q * 4 + x) * 4); }
  return { m: readCloth(px, legs, new Float64Array(NUMS)), legs, face, px };
}
test('where chest and legs are in a box: never the head, nothing where the picture ends, and of a piece of somebody over a wall nothing at all', () => {
  const o = new Array(8), at = (...a) => partsOf(...a, o).map((v) => Math.round(v * 100) / 100);
  const [, y, , h, , ly, , lh] = at(0.4, 0.1, 0.24, 0.8, 0.4, 0.4, false); assert.ok(y >= 0.35 && y + h <= 0.52 && ly >= 0.54 && ly + lh <= 0.8, 'from head to foot: ' + [y, h, ly, lh]);
  assert.equal(at(0.3, 0.5, 0.3, 0.5, 0.25, 0.75, false)[7], 0, 'the picture ends at the belt: no legs'); assert.ok(o[3] > 0.1, 'but the chest'); const bust = at(0.3, 0.3, 0.5, 0.5, 0.25, 0.25, true); assert.ok(bust[3] === 0 && bust[7] === 0, 'head and shoulders over a wall: that can be a head alone, and then the chest of it is the face');
  assert.equal(at(0.3, -0.9, 0.4, 1, 0.5, 0.5, false)[3], 0, 'only shoes in the picture: no chest');
});
test('however much of a friend a wall hides, no dot is ever read of a face; and what is read of him is still him', () => {
  for (const tall of [1.7, 1.35]) { const all = behind(9, { tall }); assert.ok(all.legs && all.face === 0);
    for (let cut = 0.16; cut <= tall; cut += 0.02) for (const wide of [0.38, 0.46, 0.55]) { const l = behind(cut * tall / 1.7, { tall, wide }), white = wide === 0.46 && behind(cut * tall / 1.7, { tall, shirt: [225, 225, 222] }); if (l) { assert.equal(l.face, 0, `${tall} m, ${wide} m wide, seen down to ${cut.toFixed(2)} m`); if (white) assert.ok(apart(white, behind(9, { tall, shirt: [225, 225, 222] })) < 2, `${tall} m, a white shirt, seen down to ${cut.toFixed(2)} m: another person`); } } }
  for (const d of [1, 2, 4]) for (let cut = 0.1; cut <= 1.7; cut += 0.02) { const l = behind(cut, { foot: true, d }); if (l) assert.equal(l.face, 0, `${d} m away, the picture ends ${cut.toFixed(2)} m under his hair`); } for (const d of [1.3, 1.6, 2]) assert.ok(behind(0.15 + 0.36 * d, { foot: true, d }), `${d} m away: his chest is in the picture, and is read`);
  for (const cut of [0.2, 0.24, 0.3, 0.5]) assert.equal(behind(cut), null, 'over the wall: ' + cut); assert.ok(behind(1) && behind(1.1).legs === false && behind(1.6).legs === true);
});

test('learnt by looking: whoever points at me again and again in the same clothes is known by them, also with a new number and when he points elsewhere; the last one is known because all others are', () => {
  const O = us('ann', 'ben'); let t = 1; for (let k = 0; k < 6; k++) { t = see(O, 1, ANN, t); O.tell(1, says(O, 'ann'), NONE, says(O, 'ann'), 1.5, t); } assert.equal(top(O, 1)[0], 'ann'); assert.ok(top(O, 1)[1] > 0.9);
  t = see(O, 7, ANN, t); assert.equal(top(O, 7)[0], 'ann', 'a new number, the same clothes'); O.tell(7, says(O, 'ben'), NONE, NONE, 1.5, t); assert.equal(top(O, 7)[0], 'ann', 'one look at a compass that says something else does not change that');
  t = see(O, 8, BEN, t); assert.equal(top(O, 8)[0], 'ben', 'nobody has ever said so, but Ann wears the other ones'); assert.equal(us('ann').of(3), null, 'never seen: nothing is said');
});

test('a name that was learnt wrong rights itself', () => {
  const O = us('ann', 'ben'); let t = 1; for (let k = 0; k < 8; k++) { t = see(O, 1, ANN, t); O.tell(1, says(O, 'ben'), NONE, NONE, 1.5, t); } assert.equal(top(O, 1)[0], 'ben');
  for (let k = 0; k < 40 && top(O, 1)[0] !== 'ann'; k++) { t = see(O, 1, ANN, t); O.tell(1, says(O, 'ann'), NONE, NONE, 1.5, t); } assert.equal(top(O, 1)[0], 'ann'); assert.ok(t < 40, 'within half a minute of looking: ' + t);
});

test('GPS alone, wrong in the same way for minutes, never makes a name sure', () => {
  const O = us('ann', 'ben', 'cat'); let t = 1; for (let k = 0; k < 60; k++) { t = see(O, 1, ANN, t); O.tell(1, NONE, says(O, 'ben', 4), NONE, 1.5, t); } assert.ok(top(O, 1)[1] < 0.97); see(O, 1, ANN, t); for (let k = 0; k < 5; k++) { t += 1; O.tell(1, says(O, 'ann', 2), NONE, NONE, 1.5, t); } assert.equal(top(O, 1)[0], 'ann', 'and a few looks at compasses outweigh it');
});

test('a roll call: known at once on every phone; the caller, whom nobody has called, is the one who is left', () => {
  const A = us('ben', 'cat', 'dan'); see(A, 1, BEN, 1); assert.equal(A.call(9, 'ben', 2), null, 'nobody with that number'); const w = A.call(1, 'ben', 2), v = (see(A, 2, CAT, 3), A.call(2, 'cat', 4)), D = look('green', 'black').m; see(A, 3, D, 5); const d = A.call(3, 'dan', 6);
  assert.ok(w[0].length === NUMS && w[0].every(Number.isInteger)); assert.deepEqual(cleanWear(JSON.parse(JSON.stringify(w))), w); assert.ok(top(A, 1)[0] === 'ben' && top(A, 1)[1] > 0.9, String(top(A, 1))); assert.ok(A.knows('ben') && !A.knows('ann'));
  const C2 = us('ann', 'ben', 'dan'); for (const [p, l] of [['ben', w], ['cat', v], ['dan', d]]) C2.named(p, l, 7);      // Cat's phone: she is not in her own picture
  see(C2, 21, BEN, 8); see(C2, 22, D, 9); see(C2, 23, ANN, 10); assert.equal(top(C2, 21)[0], 'ben'); assert.equal(top(C2, 22)[0], 'dan'); assert.equal(top(C2, 23)[0], 'ann'); assert.ok(top(C2, 23)[1] > 0.65, String(top(C2, 23)));
  const n = C2.g.filter((g) => g.on).length; C2.named('ben', w, 11); assert.equal(C2.g.filter((g) => g.on).length, n, 'heard twice: nothing new');
});

test('a new roll call takes the place of the old one: another jacket, or the wrong person in the sights the first time', () => {
  const O = us('ann', 'ben'); see(O, 1, ANN, 1); O.call(1, 'ben', 2); see(O, 2, BEN, 3); O.call(2, 'ann', 4); assert.equal(top(O, 1)[0], 'ben', 'mixed up');
  see(O, 3, BEN, 5); O.call(3, 'ben', 6); see(O, 4, ANN, 7); O.call(4, 'ann', 8); see(O, 5, ANN, 9); see(O, 6, BEN, 10); assert.equal(top(O, 5)[0], 'ann'); assert.equal(top(O, 6)[0], 'ben');
  const P = us('ann', 'ben'); see(P, 1, ANN, 1); P.call(1, 'ann', 2); see(P, 2, BEN, 3); P.call(2, 'ben', 4); see(P, 3, CAT, 5); P.call(3, 'ann', 6); see(P, 4, CAT, 7); assert.equal(top(P, 4)[0], 'ann'); see(P, 5, CAT, 8); P.call(5, 'ann', 9); see(P, 6, CAT, 10); assert.equal(top(P, 6)[0], 'ann', 'called once more in the same clothes'); assert.ok(top(P, 6)[1] > 0.9);
});

test('two names of a roll call that stand on the wrong two change round when the phones say so of both; against one alone they say nothing, and a compass that is wrong for both moves neither', () => {
  const swapped = () => { const O = us('ann', 'ben', 'cat'); see(O, 1, ANN, 1); O.call(1, 'ben', 2); see(O, 2, BEN, 3); O.call(2, 'ann', 4); see(O, 3, CAT, 5); O.call(3, 'cat', 6); return O; };
  const O = swapped(); let t = 10, n = 0; for (; n < 20 && top(O, 1)[0] !== 'ann'; n++) { t = see(O, 1, ANN, t); O.tell(1, says(O, 'ann'), NONE, NONE, 1.5, t); t = see(O, 2, BEN, t); O.tell(2, says(O, 'ben'), NONE, NONE, 1.5, t); }
  assert.ok(n < 8, 'after a few looks at both: ' + n); see(O, 2, BEN, t); assert.equal(top(O, 2)[0], 'ben'); assert.ok(top(O, 2)[1] > 0.9); see(O, 3, CAT, t); assert.equal(top(O, 3)[0], 'cat'); assert.ok(O.knows('ann') && O.knows('ben')); assert.equal(O.stranger(1), false); const seat = (id) => O.ids.indexOf(id); assert.ok(O.off(1, seat('ann')) < 1 && O.off(1, seat('ben')) > 1.7, 'what the roll call said of them has changed round too');
  const Q = swapped(); t = 10; for (let k = 0; k < 12; k++) { t = see(Q, 1, ANN, t); Q.tell(1, says(Q, 'ann'), NONE, NONE, 1.5, t); t = see(Q, 2, BEN, t); Q.tell(2, says(Q, 'ann'), NONE, NONE, 1.5, t); } assert.equal(top(Q, 2)[0], 'ann', 'the phones say Ann of both: one of the two is right');
});

test('another side or another light is a second outfit of the same name: he turns round under the same number, and the name stays', () => {
  const O = us('ann', 'ben'), BACK = Float64Array.from(ANN, (v, i) => v + (i < 5 ? 3 : 1)); see(O, 1, ANN, 1); O.call(1, 'ann', 2); see(O, 2, BEN, 3); O.call(2, 'ben', 4); let t = see(O, 3, ANN, 5); assert.ok(apart({ m: ANN, legs: true }, { m: BACK, legs: true }) > 1.7);
  t = see(O, 3, BACK, t, 6); assert.equal(top(O, 3)[0], 'ann'); assert.ok(top(O, 3)[1] > 0.6, String(top(O, 3)[1]));
});

test('in the dark colours are others: what was learnt by lamp light says nothing by day, and nothing is mixed', () => {
  const O = us('ann', 'ben'); see(O, 1, ANN, 1); O.call(1, 'ann', 2); O.night = true; see(O, 2, ANN, 3); assert.ok(!O.of(2) || top(O, 2)[1] < 0.9, 'not known in the dark yet'); const w = O.call(2, 'ann', 4); assert.equal(w[0].length, NUMS + 1, 'said: it was dark'); O.night = false; see(O, 3, ANN, 5); assert.equal(top(O, 3)[0], 'ann');
});

test('two friends in the same shirt keep two names, which the phones then tell apart; and the lobby says so', () => {
  const O = us('ann', 'ben'); see(O, 1, ANN, 1); O.call(1, 'ann', 2); see(O, 2, near(ANN, 0.5), 3); O.call(2, 'ben', 4); let t = see(O, 3, ANN, 5); assert.ok(top(O, 3)[1] < 0.9, 'their clothes do not say who'); assert.deepEqual(O.twins().sort(), ['ann', 'ben']);
  assert.equal(twinsLine(['ann', 'ben'], [{ id: 'ann', name: 'Ann' }, { id: 'ben', name: 'Ben' }]), 'Ann and Ben look alike. A jacket or a cap helps.'); assert.equal(twinsLine(['ann', 'x'], [{ id: 'ann', name: 'Ann' }]), ''); const P = us('ann', 'ben'); see(P, 1, ANN, 1); P.call(1, 'ann', 2); see(P, 2, BEN, 3); P.call(2, 'ben', 4); assert.equal(P.twins(), null);
});

test('two of us in the same clothes: they know the two from everybody else and never one from the other, whatever the phones have said of one of them', () => {
  const two = (O, id) => { const d = O.of(id); return ['ann', 'ben', 'cat'].map((p) => d[O.ids.indexOf(p)]); };
  const O = us('ann', 'ben', 'cat'); see(O, 1, ANN, 1); O.call(1, 'ann', 2); see(O, 2, near(ANN, 0.5), 3); O.call(2, 'ben', 4); see(O, 3, CAT, 5); O.call(3, 'cat', 6); let t = 7;
  for (let k = 0; k < 8; k++) { t = see(O, 4, near(ANN, 2), t); O.tell(4, says(O, 'ann'), NONE, says(O, 'ann'), 1.5, t); } let [a, b, c] = two(O, 4); assert.ok(Math.abs(a - b) < 1e-9 && a > 0.4 && c < 0.1, 'after a roll call: ' + [a, b, c]);
  see(O, 5, CAT, t); assert.ok(two(O, 5)[2] > 0.9, 'the third is known as before'); assert.equal(O.rather(4, 5, O.ids.indexOf('ann')), false, 'whoever stands there in these clothes may be the other one'); assert.ok(O.same('ann', 'ben') && !O.same('ann', 'cat')); O.rename('ben', 'ben2'); assert.ok(O.same('ann', 'ben2')); O.clear(); assert.ok(!O.same('ann', 'ben2'));
  // nobody has held a roll call: one outfit on two people in one look
  const P = us('ann', 'ben', 'cat'); t = 1; for (let k = 0; k < 6; k++) { see(P, 1, ANN, t); t = see(P, 3, CAT, t); P.tell(1, says(P, 'ann'), NONE, says(P, 'ann'), 1.5, t); P.tell(3, says(P, 'cat'), NONE, says(P, 'cat'), 1.5, t); } assert.ok(two(P, 1)[0] > 0.85, String(two(P, 1)));
  for (let k = 0; k < 2; k++) { see(P, 1, ANN, t); t = see(P, 2, near(ANN, 0.5), t); } [a, b, c] = two(P, 2); assert.ok(Math.abs(a - b) < 1e-6 && c < 0.15, 'two at once: ' + [a, b, c]);
  // ... or in two places within a moment, where nobody runs that fast; but not one person who walks, or who gets a new number when somebody has crossed before him
  for (const [name, x, dt, same] of [['6 m away after half a second', 6, 0.5, true], ['a step beside', 0.6, 0.5, false], ['6 m away after three seconds', 6, 3, false]]) {
    const Q = us('ann', 'ben', 'cat'); t = 1; for (let k = 0; k < 6; k++) { t = see(Q, 1, ANN, t); Q.tell(1, says(Q, 'ann'), NONE, says(Q, 'ann'), 1.5, t); Q.stands(1, 0, -4, t); }
    for (let k = 0; k < 3; k++) { Q.stands(1, 0, -4, t); see(Q, 10 + k, ANN, t + dt - 0.8 + 0.01); Q.stands(10 + k, x, -4, t + dt); t = see(Q, 1, ANN, t + dt + 3); } const d = two(Q, 1); assert.equal(Math.abs(d[0] - d[1]) < 1e-6, same, name + ': ' + d);
  }
});

test('strangers in a duel: only when my friend is well known, two looks say so, and never where the clothes are nearly his', () => {
  const O = us('ben'); let t = see(O, 1, BEN, 1); assert.equal(O.stranger(1), false); see(O, 2, ANN, t); assert.equal(O.stranger(2), false, 'my friend is not known yet: nobody is refused');
  for (let k = 0; k < 6; k++) { t = see(O, 1, BEN, t); O.tell(1, says(O, 'ben'), NONE, says(O, 'ben', 1), 1.5, t); } assert.equal(O.stranger(1), false); O.look(3, ANN, true, t); assert.equal(O.stranger(3), false, 'one look is not enough'); see(O, 3, ANN, t + 0.2); assert.equal(O.stranger(3), true);
  assert.equal(O.stranger(3, () => true), false, 'his phone points at me: it may be him, in another jacket'); see(O, 4, near(BEN, 2), t + 2); assert.equal(O.stranger(4), false); O.admit(3, 'ben'); assert.equal(O.stranger(3), false, 'I have shot at him again and again: he is taken for my friend from now on'); see(O, 5, ANN, t + 4); assert.equal(O.stranger(5), false);
});

test('the same player comes back under another id: his clothes go with him; the lobby closes: nothing is left', () => {
  const O = us('ann', 'ben'); see(O, 1, ANN, 1); O.call(1, 'ann', 2); O.rename('ann', 'ann2'); O.folk(new Set(['ann2', 'ben'])); see(O, 2, ANN, 3); assert.equal(top(O, 2)[0], 'ann2'); assert.ok(O.knows('ann2') && !O.knows('ann'));
  O.clear(); assert.ok(O.ids.every((v) => v === null) && O.g.every((g) => !g.on && g.m.every((v) => v === 0)) && O.r.every((r) => !r.id && r.m.every((v) => v === 0)) && !O.calls.size);
  const all = (o) => Object.values(o).flatMap((v) => (v instanceof Float64Array || Array.isArray(v) ? [...v] : [])).filter((v) => typeof v === 'number'); assert.ok([...O.g, ...O.r].every((o) => all(o).every((v) => v === 0)), 'nor what the phones have said of an outfit'); assert.ok(scraps().every((a) => a.every((v) => v === 0)), 'nor the last look that was worked on');
  assert.ok(!/Store|localStorage|sessionStorage/.test(src('client/outfit.js') + src('client/dress.js') + src('ui/roll.js')), 'kept in memory only');
});

test('the host closes the game: what we wore is forgotten at once, in the lobby, and in the middle of a match too, while the results are still up', async () => {
  const was = [globalThis.window, globalThis.document]; globalThis.window = { addEventListener() { }, requestAnimationFrame() { }, sessionStorage: { setItem() { }, removeItem() { }, getItem() { return ''; } }, innerWidth: 900, innerHeight: 400 }; globalThis.document = { addEventListener() { }, body: { classList: { toggle() { } } }, hidden: false, documentElement: {} };
  const { Flow } = await import('../../src/flow.js'), stub = () => new Proxy({}, { get: (t, k) => t[k] || (() => undefined), set: (t, k, v) => { t[k] = v; return true; } });
  Flow.init({ mods: { Host: { active: false }, Net: stub(), Client: { endLocal() { G.phase = 'end'; return true; } }, Screens: stub(), Sensors: stub(), Input: stub(), Engine: stub() }, dom: { stage: { dataset: {} } } });
  for (const phase of ['lobby', 'play']) { resetSelf(); G.role = 'guest'; G.phase = phase; Cloth.named('ben', WEAR, 1); see(Cloth, 1, ANN, 2); Flow.hostGone('The host ended the match.'); assert.equal(G.phase, phase === 'play' ? 'end' : 'home'); assert.ok(!Cloth.calls.size && Cloth.ids.every((v) => v === null) && Cloth.g.every((g) => !g.on) && Cloth.r.every((r) => !r.id), 'closed in the ' + phase); }
  [globalThis.window, globalThis.document] = was;
});

test('a full match with eight looks costs little, and makes nothing', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'], O = us(...ids), r = U.makeRng(3), W = ids.map(() => Float64Array.from({ length: NUMS }, () => (r() - 0.5) * 9)); let t = 1; for (let k = 0; k < 7; k++) { t = see(O, k + 1, W[k], t); O.call(k + 1, ids[k], t); }
  const t0 = performance.now(); for (let i = 0; i < 300; i++) { const k = i % 7; O.look(k + 1, W[k], true, t += 0.1); O.tell(k + 1, NONE, NONE, NONE, 1.5, t); O.of(k + 1); } const ms = (performance.now() - t0) / 300; assert.ok(ms < 1.5, `${ms.toFixed(2)} ms for one reading of one person, twice a second for each`);
});

test('a weight, never the judge; and where the clothes are sure a wrong GPS counts less', () => {
  const dye = new Float64Array(SEATS); assert.equal(wears(null, 2), 0); assert.equal(wears(dye, -1), 0); dye[2] = 0.97; dye[1] = 0.03; assert.ok(wears(dye, 2) > 1.2 && wears(dye, 1) < -1.5 && wears(dye, 1) > -3.5); assert.ok(blur(dye) > 50); dye.fill(1 / 8); assert.equal(blur(dye), 0); assert.equal(blur(null), 0);
  const me = { x: 0, z: 0, acc: 5 }, a = { x: 2, z: -12, acc: 10, yaw: 90, top: 1 }, b = { x: 20, z: 8, acc: 10, yaw: 90, top: 2 }, out = [0, 0], fit = (o, d) => matchOf(me, 0, o, 12, 0, out, 8, d)[0]; assert.ok(fit(a) > fit(b) + 2, 'by GPS alone it is the other one'); dye.fill(0); dye[2] = 0.97; dye[1] = 0.03; assert.ok(fit(b, dye) > fit(a, dye) + 1, 'by the clothes it is this one');
  const was = (matchOf(me, 0, b, 12, 0, out, 8), out[1]); assert.ok(was > 0);
});

const F = (id, o) => ({ id, x: 0, z: 0, acc: null, hp: 100, aims: 0.35, ...o }), cam = (o) => ({ me: null, heading: 0, foes: [], range: 48, cone: 1, mode: 'cam', seen: true, size: 3, part: 0, near: 3, ...o }), is = (s, p = 0.97) => { const d = new Float64Array(SEATS).fill((1 - p) / 7); d[s] = p; return d; };
test('a Room: nobody points at me, and it is the one who wears this', () => {
  const foes = [F('a', { yaw: 20, top: 0, hp: 20 }), F('b', { yaw: 20, top: 1 }), F('c', { yaw: 20, top: 2 })], q = cam({ foes, dye: is(1) }); assert.equal(resolveVictim(q).id, 'b'); assert.ok(q.lead > 1); assert.equal(resolveVictim(cam({ foes, dye: null })).id, 'a', 'not seen yet: as it was');
});
test('a team-mate in the sights, known by the clothes: the shot is not given to an opponent, not even to the last one', () => {
  const foes = [F('a', { yaw: 20, top: 0 })], mates = [F('m', { yaw: 20, top: 1, aims: 0.05 })]; assert.equal(resolveVictim(cam({ foes, mates, dye: is(1) })), null); assert.equal(resolveVictim(cam({ foes, mates, dye: null })).id, 'a'); assert.equal(resolveVictim(cam({ foes, mates, dye: is(1, 0.7) })).id, 'a', 'not sure: the last opponent gets every shot, as before');
});
test('the clothes go with the person the looks follow, and a new one begins with nothing', () => {
  const pass = (t, xs) => { const job = { t, yaw: 0, pitch: 0, roll: 0, lag: [0, 0, 0] }; Crowd.begin(); for (const x of xs) Crowd.add({ x: 0.5 + x / 2, y: 0.2, w: 0.1, h: 0.5, score: 0.8 }, x, 0, 0.05, 0.28); Crowd.end(job, 0.6); };
  Crowd.clear(); pass(1, [0, 0.4]); const [a] = Crowd.list; assert.equal(a.dye, null); a.dye = is(1); pass(1.2, [0.01, 0.41]); assert.ok(Crowd.list.includes(a) && a.dye[1] === 0.97); Crowd.clear(); pass(5, [0]); assert.equal(Crowd.list[0].dye, null); Crowd.clear();
});

test('the picture stays where it is: 48 dots are read in the one small canvas that the next reading writes over, and the sums never see a canvas', () => {
  const v = src('client/vision.js'); for (const f of ['client/outfit.js', 'client/dress.js', 'ui/roll.js']) assert.ok(!/getImageData|drawImage|toDataURL|toBlob|createImageBitmap/.test(src(f)), f); assert.equal((v.match(/getImageData/g) || []).length, 2); assert.equal((v.match(/createElement\('canvas'\)/g) || []).length, 4);
});

// ---- the roll call (ui/roll.js): numbers only
const frames = (R, id, s, from) => { const out = []; for (let t = from; t < from + s; t += 1 / 30) { const o = R.step(id, 1 / 30, t); if (o) out.push([o, t - from]); } return out; };
test('the ring fills in one to two seconds round whoever stands under the dot; the one who has just been named does not count as the next', () => {
  Cloth.clear(); const R = new RollCall([{ id: 'ann', name: 'Ann' }, { id: 'ben', name: 'Ben' }]); Cloth.folk(new Set(['ann', 'ben'])); see(Cloth, 1, ANN, 1); const a = frames(R, 1, 3, 2); assert.equal(a.length, 1); assert.equal(a[0][0].of, 'ann'); assert.ok(a[0][1] > 1 && a[0][1] < 2, String(a[0][1])); assert.deepEqual(cleanWear(a[0][0].w), a[0][0].w); assert.equal(R.who.id, 'ben'); assert.equal(R.k, 0);
  see(Cloth, 2, ANN, 6); assert.equal(frames(R, 2, 2.5, 7).length, 0, 'a new number, but it looks like Ann: that takes longer'); see(Cloth, 3, BEN, 10); const b = frames(R, 3, 2, 11); assert.equal(b.length, 1); assert.equal(R.who, null); assert.equal(top(Cloth, 3)[0], 'ben'); Cloth.clear();
});
test('nobody under the dot: the ring goes back; the clothes not read yet: it waits; "Not here": the others first', () => {
  Cloth.clear(); const R = new RollCall([{ id: 'ann', name: 'Ann' }, { id: 'ben', name: 'Ben' }]); assert.equal(frames(R, 1, 3, 1).length, 0); assert.ok(R.k > 0.8 && R.k < 1); frames(R, 0, 1, 4); assert.equal(R.k, 0); R.later(); assert.equal(R.who.id, 'ben'); R.later(); assert.equal(R.who.id, 'ann'); Cloth.clear();
});

test('a friend who leaves during the roll call is not asked for; whoever comes in meanwhile is, and nobody twice', () => {
  Cloth.clear(); const R = new RollCall([{ id: 'ann', name: 'Ann' }, { id: 'ben', name: 'Ben' }, { id: 'cem', name: 'Cem' }]); R.k = 0.6; R.id = 4;
  R.keep([{ id: 'ann', name: 'Ann' }, { id: 'cem', name: 'Cem' }]); assert.deepEqual(R.left.map((p) => p.id), ['ann', 'cem']); assert.equal(R.k, 0.6, 'Ann is still asked for: her ring goes on');
  R.keep([{ id: 'cem', name: 'Cem' }, { id: 'dan', name: 'Dan' }]); assert.deepEqual(R.left.map((p) => p.id), ['cem', 'dan']); assert.equal(R.k, 0, 'the ring was for Ann');
  R.named.push('cem'); R.left.shift(); Cloth.folk(new Set(['dan', 'eva'])); see(Cloth, 9, ANN, 1); Cloth.call(9, 'eva', 2); R.keep([{ id: 'cem', name: 'Cem' }, { id: 'dan', name: 'Dan' }, { id: 'eva', name: 'Eva' }]); assert.deepEqual(R.left.map((p) => p.id), ['dan'], 'Cem has been named, Eva is known');
  R.keep([]); assert.equal(R.who, null);
  const Q = new RollCall([{ id: 'dan', name: 'Dan' }]), all = [{ id: 'dan', name: 'Dan' }, { id: 'fay', name: 'Fay' }]; Q.keep(all); Q.keep(all); assert.deepEqual(Q.left.map((p) => p.id), ['dan'], 'Fay was here from the start and was not asked for: she has been skipped');
  Q.keep([{ id: 'fay', name: 'Fay' }]); assert.equal(Q.who, null); Q.keep(all); assert.deepEqual(Q.left.map((p) => p.id), ['dan'], 'his line was gone for a moment: he is asked for again'); Cloth.clear();
});

// ---- the word on the wire (SPEC 7): the real host and the real client
const sent = [], query = new URLSearchParams('seed=3'), quiet = { init() { }, create() { }, remove() { }, tick() { }, reset() { } }, WEAR = [[12, -30, 4, 8, 0, 20, 10, -40, 9, 2, 33]];
function host() { if (Host.active) Host.close(); sent.length = 0; Host.init({ G: { paused: false }, mods: { Net: { role: 'host', id: 'host', toAll: (m) => sent.push(JSON.parse(JSON.stringify(m))), to: (id, m) => sent.push(JSON.parse(JSON.stringify({ ...m, _to: id }))) }, Bots: quiet }, query }); Host.open({ mode: 'ffa', world: 'ar', mins: 5, hit: 'cam', space: 'room', lives: 0 }); }
const hi = (id, o = {}) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id, name: id, ver: VERSION, slots: ['pulse', 'scatter'], mk: [1, 1], skin: 'stock', beam: 'stock', use: [], level: 1, ...o }), heard = () => sent.filter((m) => m.t === 'wear');
test('the host passes a roll call on to all, keeps it for who comes later, and forgets it with the lobby; nonsense goes nowhere', () => {
  host(); hi('host'); hi('ann'); hi('ben'); Host.onMessage('ann', { t: 'wear', of: 'ben', w: WEAR }); assert.deepEqual(heard(), [{ t: 'wear', of: 'ben', w: WEAR }]); sent.length = 0;
  for (const m of [{ of: 'ben', w: 'x' }, { of: 'ben', w: [[1, 2]] }, { of: 'ben', w: [] }, { of: 'nobody', w: WEAR }, { w: WEAR }, { of: 'ben', w: [[...WEAR[0].slice(0, 10), 1e9]] }, { of: 'ben', w: [WEAR[0], WEAR[0], WEAR[0], WEAR[0]] }]) Host.onMessage('ann', { t: 'wear', ...m }); Host.onMessage('stranger', { t: 'wear', of: 'ben', w: WEAR }); assert.equal(heard().length, 0);
  hi('cat'); assert.deepEqual(heard(), [{ t: 'wear', of: 'ben', w: WEAR, _to: 'cat' }]); sent.length = 0; Host.close(); host(); hi('host'); hi('cat'); assert.equal(heard().length, 0); Host.close();
});
test('somebody whose line broke comes back under a new id: all phones hear that, and who it was', () => {
  host(); hi('host'); hi('ann'); hi('ben'); Host.onMessage('host', { t: 'wear', of: 'ben', w: WEAR }); Host.onPeer('ben', 'close'); sent.length = 0; hi('ben9', { pid: 'pid-ben' }); assert.ok(heard().some((m) => m.of === 'ben9' && m.was === 'ben' && !m._to), JSON.stringify(heard())); sent.length = 0; hi('late'); assert.deepEqual(heard().map((m) => m.of), ['ben9']); Host.close();
});
test('the host passes on what can come from a roll call: not in the middle of a match, not a hundred a second, and the same word once more only to whoever says it', () => {
  host(); hi('host'); hi('ann'); hi('ben'); let at = 1; Host.update(at); const say = (w = WEAR) => Host.onMessage('ann', { t: 'wear', of: 'ben', w }); say(); sent.length = 0; say(); assert.deepEqual(heard(), [{ t: 'wear', of: 'ben', w: WEAR, _to: 'ann' }], 'she hears that it has come, the others have it'); sent.length = 0;
  for (let i = 0; i < 300; i++) say([WEAR[0].map((v) => v + 1 + (i % 50))]); const n = heard().filter((m) => !m._to).length; assert.ok(n > 6 && n < 30, n + ' of 300 in one moment are passed on'); for (let i = 0; i < 11 * 20; i++) Host.update(at += 1 / 20); say(); sent.length = 0;
  for (const id of ['host', 'ann', 'ben']) Host.onMessage(id, { t: 'in', lat: null, lon: null, acc: null, fix: false, cam: true, find: 'on', aim: true }); assert.ok(Host.start()); assert.equal(Host.H.phase, 'countdown'); say([WEAR[0].map((v) => v + 2)]); assert.ok(heard().some((m) => !m._to), 'the last name is said when the sheet closes, and that may be while the match begins'); for (let i = 0; i < 40 * 20; i++) Host.update(at += 1 / 20); assert.equal(Host.H.phase, 'play'); sent.length = 0; say([WEAR[0].map((v) => v + 9)]); assert.equal(heard().length, 0); Host.close();
});
test('my phone hears it: known from then on; and an older page, which has never heard of it, goes on as ever', () => {
  Cloth.clear(); resetMatch(); G.role = 'guest'; G.set = { mode: 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'cam', space: 'room', fair: false, lives: 0 }; G.cfg = { ...DEFAULT_CFG }; G.profile = { ...newProfile(), name: 'Ada' }; resetSelf(); G.now = 1;
  Client.init({ G, bus, C, Arena, U, R: { isAR: true, camera: null }, Flow: { leave() { } }, mods: { Net: { send() { } }, Input: { rumble() { } } }, query, wall: () => 0 }); assert.ok(!('top' in Client.hello()));
  Client.onMessage({ t: 'welcome', id: 'me', ver: VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'wear', of: 'ben', w: WEAR }); assert.ok(Cloth.knows('ben')); Client.onMessage({ t: 'wear', of: 'ann', w: [[1, 2, 3]] }); assert.ok(!Cloth.knows('ann')); Client.onMessage({ t: 'wear', of: 'ben9', was: 'ben' }); assert.ok(Cloth.knows('ben9') && !Cloth.knows('ben')); Client.onMessage({ t: 'wear' }); Cloth.clear();
  for (const v of [null, 3, {}, [[]], [[1.5, 2, 3, 4, 5]], [['1', 2, 3, 4, 5]], [[NaN, 2, 3, 4, 5]]]) assert.equal(cleanWear(v), null);
});

test('I call Ben while my line is gone: it is said again when it is back, until the host has heard it', () => {
  const out = [], wears = () => out.filter((m) => m.t === 'wear'); Cloth.clear(); resetMatch(); G.role = 'guest'; G.phase = 'lobby'; G.set = { mode: 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'cam', space: 'room', fair: false, lives: 0 }; G.cfg = { ...DEFAULT_CFG }; G.profile = newProfile(); resetSelf(); G.now = 1;
  Client.init({ G, bus, C, Arena, U, R: { isAR: true, camera: null }, Flow: { leave() { } }, mods: { Net: { send: (m) => out.push(m) }, Input: { rumble() { } } }, query, wall: () => 0 }); const run = (s) => { for (const end = G.now + s; G.now < end;) { G.now += 1 / 60; Client.update(1 / 60, G.now); } }, hello = () => Client.onMessage({ t: 'welcome', id: 'me', ver: VERSION, set: { ...G.set }, phase: 'lobby' });
  hello(); G.phase = 'lobby'; Client.wore({ of: 'ann', w: WEAR }); Client.wore({ of: 'ben', w: WEAR }); assert.equal(wears().length, 2); Client.onMessage({ t: 'wear', of: 'ann', w: WEAR }); out.length = 0; run(30); assert.ok(wears().length > 0 && wears().length < 5 && wears().every((m) => m.of === 'ben'), 'Ann has come back from the host, Ben has not: ' + JSON.stringify(wears().map((m) => m.of)));
  out.length = 0; run(10); assert.equal(wears().length, 0, 'not for ever: an older host never answers'); hello(); run(4); assert.ok(wears().some((m) => m.of === 'ben'), 'my line is back'); Client.onMessage({ t: 'wear', of: 'ben', w: WEAR }); out.length = 0; run(10); assert.equal(wears().length, 0); Client.wore({ of: 'cat', w: WEAR }); Cloth.clear(); out.length = 0; run(5); hello(); run(5); assert.equal(wears().length, 0, 'the lobby is closed: nothing is left of it'); G.phase = 'home';
});

test('two in one picture, and one of them wears what my friend wore at the roll call: that is him, however much has been learnt of the other one', () => {
  const O = us('ben'); let t = see(O, 1, BEN, 1); t = see(O, 1, BEN, t); O.call(1, 'ben', t); t = see(O, 1, BEN, t); for (let k = 0; k < 8; k++) { t = see(O, 2, ANN, t); O.tell(2, says(O, 'ben'), NONE, says(O, 'ben', 1), 1.5, t); }
  const ben = O.seat('ben'); assert.ok(O.wearer(1, ben)); assert.ok(O.rather(1, 2, ben)); assert.ok(!O.rather(2, 1, ben)); assert.ok(!O.rather(1, 9, ben) || O.off(9, ben) === Infinity);
  t = see(O, 3, near(BEN, 0.3), t); t = see(O, 3, near(BEN, 0.3), t); assert.ok(!O.rather(1, 3, ben), 'two in nearly the same clothes: the clothes cannot tell');
});

test('after a roll call nobody gets another outfit from compasses alone: somebody else stays somebody else, until I insist', () => {
  const O = us('ann', 'ben'); let t = see(O, 1, ANN, 1); t = see(O, 1, ANN, t); O.call(1, 'ann', t); t = see(O, 2, BEN, t); t = see(O, 2, BEN, t); O.call(2, 'ben', t); for (let k = 0; k < 6; k++) t = see(O, k % 2 ? 1 : 2, k % 2 ? ANN : BEN, t);
  for (let k = 0; k < 8; k++) { t = see(O, 3, CAT, t); O.tell(3, says(O, 'ben'), NONE, says(O, 'ben', 1), 1.5, t); }
  assert.ok(O.stranger(3), 'his compass only happened to fit'); O.admit(3, 'ben'); assert.ok(!O.stranger(3), 'it was Ben, in a jacket');
});
