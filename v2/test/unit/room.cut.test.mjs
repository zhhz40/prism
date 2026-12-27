// Real cover: the numbers the graphics chip cuts with (src/room/cut.js). A room of boxes seen by a made-up network, judged by what is really there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hidden, hideFrom, cutLook, cutFloor, cutMemory } from '../../src/room/cut.js';
import { makeEyes } from '../../src/room/see.js';
import { Memory } from '../../src/room/memory.js';
import { ROOM, SOFA, VIEW, sweep, look, cast, rot, DEG } from './roomscene.mjs';

const HERE = [...ROOM, SOFA], EYE = 1.62, px = (l) => new Uint8Array(l.w * l.h * 4).fill(120), lookAt = (yaw, pitch = -10, o = {}) => look(o.boxes || HERE, { ...VIEW, yaw, pitch, roll: o.roll || 0 }, { w: 160, h: 90, ...o });
/** A phone that did the floor look and then looked at `views`; what it cuts with after that. fresh: it did not, and knows nothing yet. */
function phone(views, boxes = HERE, fresh = false) {
  const E = makeEyes(); let t = 0; if (!fresh) { E.floor(true, t); for (const l of sweep(boxes, { w: 160, h: 90 })) E.look(l.d, px(l), l.w, l.h, l.view, t += 0.35, null); const f = E.floor(false, t); assert.ok(f.ok, f.why); }
  let L = null; const see = (yaw, pitch, o) => { const l = lookAt(yaw, pitch, { boxes, ...o }), a = E.look(l.d, px(l), l.w, l.h, l.view, t += 0.35, null); if (a.cut) { const M = rot(l.view.yaw, l.view.pitch, l.view.roll), tx = Math.tan(l.view.hfov * DEG / 2); L = { cut: a.cut, w: a.w, h: a.h, tx, ty: tx / l.view.ratio, R: [0, 1, 2].flatMap((c) => [M[0][c], M[1][c], M[2][c]]) }; } return a; };
  for (const v of views) see(...v); return { E, see, get L() { return L; }, get M() { return E.memory(null); } };
}
/** Points of a man of 1.80 m on the spot (x, z): how many the picture cuts wrongly, by what is really before them. gap: share within which nobody can tell. p.eye: how high the phone really is over that ground. */
function man(p, x, z, how, gap = 0.12) {
  let cut = 0, open = 0, shown = 0, hid = 0; const l = Math.hypot(x, z), sx = -z / l, sz = x / l; for (let y = 0.1; y < 1.8; y += 0.1) for (const s of [-0.18, -0.06, 0.06, 0.18]) {
    const X = x + sx * s, Z = z + sz * s, Y = y - EYE, D = Math.hypot(X, Y, Z), t = cast(p.boxes || HERE, 0, p.eye || EYE, 0, X, Y, Z), is = hidden(how === 'memory' ? null : p.L, p.M, X, Y, Z);
    if (t < D * (1 - gap)) { hid++; if (!is) shown++; } else if (t > D * 0.99) { open++; if (is) cut++; }
  } return { cut, open, shown, hid };
}

test('a soldier behind the sofa loses his legs and nothing else; in front of it and beside it he is whole', () => {
  const p = phone([[0, -10], [4, -8]]); for (const how of ['picture', 'memory']) {
    const b = man(p, -0.3, -4.3, how); assert.ok(b.hid > 10 && b.open > 20); assert.ok(b.cut <= 1, how + ' cut ' + b.cut + ' of ' + b.open); assert.ok(b.shown <= b.hid * 0.25, how + ' shown ' + b.shown + ' of ' + b.hid);
    for (const [x, z] of [[-0.3, -2.2], [1.6, -3.6], [-0.4, -1.5]]) { const f = man(p, x, z, how); assert.equal(f.cut, 0, `${how} ${x} ${z}: cut ${f.cut} of ${f.open}`); }
  }
});
test('the floor hides nobody, also where he stands far off', () => { const p = phone([[0, -10]], ROOM); p.boxes = ROOM; const m = man(p, 0.4, -4.1); assert.equal(m.cut, 0); assert.equal(m.hid, 0); });
test('every point of the picture is asked where it lies: with the phone turned, raised and rolled', () => {
  const p = phone([[0, -10], [12, -14, { roll: 9 }]]), b = man(p, -0.3, -4.3); assert.ok(b.cut <= 1 && b.shown <= b.hid * 0.25, JSON.stringify(b));
});
test('what is new in the picture hides nobody until the next look says it too; the sofa stays all the while', () => {
  const p = phone([[0, -10], [2, -10]]), more = [...HERE, [0.9, 1.9, 0, 1.9, -2.6, -2.2]], at = () => man({ L: p.L, M: p.M, boxes: more }, 1.9, -4.2);
  p.see(1, -10, { boxes: more }); const once = at(); assert.ok(once.hid > 20 && once.shown > once.hid * 0.8, 'once: ' + JSON.stringify(once)); assert.ok(man(p, -0.6, -4.3).shown < 5);
  p.see(0, -10, { boxes: more }); p.see(1, -10, { boxes: more }); const twice = at(); assert.ok(twice.shown < twice.hid * 0.3, 'twice: ' + JSON.stringify(twice)); assert.equal(twice.cut, 0);
});
test('the numbers do not breathe with the network: the depth of the sofa stays from look to look', () => {
  const p = phone([[0, -10]]), at = () => { const L = p.L, i = Math.round(L.w * 0.45), j = Math.round(L.h * 0.55); return L.cut[j * L.w + i]; }, seen = []; for (let k = 0; k < 8; k++) { p.see(0, -10, { shear: k % 2 ? 1.07 : 0.94 }); seen.push(at()); }
  assert.ok(seen.every((v) => v > 0)); assert.ok(Math.max(...seen) / Math.min(...seen) < 1.06, seen.map((v) => (1 / v).toFixed(2)).join());
});
test('the zoom of the phone\'s own lens is in the angle the worker reckons with, also after it found that angle out itself', () => {
  const E = makeEyes(); let t = 0; E.floor(true, t); for (const l of sweep(HERE, { w: 160, h: 90 })) E.look(l.d, px(l), l.w, l.h, l.view, t += 0.35, null); E.floor(false, t);
  const half = 2 * Math.atan(Math.tan(33 * DEG) / 2) / DEG, l = look(HERE, { ...VIEW, hfov: half, yaw: 0, pitch: -14 }, { w: 160, h: 90 }), v = { ...l.view, lens: 2 }; E.look(l.d, px(l), l.w, l.h, v, t + 1, null); assert.ok(Math.abs(v.hfov - half) < 0.01);
});
test('nothing known, old, or never backed: nobody is hidden, and the buffers are filled again', () => {
  const M = new Memory(), d = new Float32Array(160 * 90).fill(0.5), out = new Float32Array(160 * 90).fill(9), v = { ...VIEW, pitch: 0 }; assert.equal(cutLook(d, 160, 90, v, 0.4, M, out), out); assert.ok(out.every((x) => x === 0));
  const m = new Float32Array(M.n).fill(9); assert.ok(cutMemory(M, EYE, m).every((x) => x === 0)); assert.equal(hidden(null, null, 0, 0, -3), false);
  const p = phone([[0, -10]]); p.E.peek((q) => { q.now += 40; }); assert.equal(man(p, -0.3, -4.3, 'memory').cut, 0); assert.equal(man(p, -0.3, -4.3, 'memory').shown, man(p, -0.3, -4.3, 'memory').hid);
});
test('how bright the picture is, and a look against everything known, are told', () => {
  const p = phone([[0, -10]]), a = p.see(0, -10); assert.ok(Math.abs(a.light - 120) < 1); assert.equal(a.against, false);
  const wall = [[-3, 3, 0, 2.6, -1.4, 3]], b = p.see(0, -10, { boxes: wall }); assert.equal(b.against, true); assert.equal(b.d, null); assert.equal(b.fit, null);
});
const NEARBY = [[-4, 4, 0, 2.6, -1.9, -1.5]];
test('nothing known and no floor in the picture: a wall close by still hides him who stands far behind it, because nothing lies under the floor', () => {
  for (const pitch of [-12, -6, 0, 4]) { const p = phone([], NEARBY, true), a = p.see(0, pitch); p.boxes = NEARBY; assert.equal(a.d, null, 'no metres'); assert.equal(a.fit, null); assert.equal(a.floor, true, 'it still needs the floor'); assert.ok(p.L, 'pitch ' + pitch);
    const far = man(p, 0.3, -13), near = man(p, 0.3, -1.2); assert.ok(far.hid > 60); assert.equal(far.shown, 0, `pitch ${pitch}: shown ${far.shown} of ${far.hid}`); assert.equal(near.cut, 0, 'before the wall'); }
  const p = phone([[0, -10]]); p.boxes = NEARBY; const a = p.see(0, -4, { boxes: NEARBY }); assert.equal(a.against, true); assert.equal(a.d, null); assert.equal(man(p, 0.3, -13).shown, 0, 'and when it contradicts all that is remembered');
});
test('a wall one or two steps before him fills the picture, no metres: who stands five to eight metres off, behind it, is hidden, and who is before the wall is not', () => {
  for (const [far, pitch, from] of [[1.2, -4, 5.5], [1.9, 0, 5.8], [1.9, -8, 4.2]]) { const WALL = [[-5, 5, 0, 2.7, -far - 0.3, -far]], p = phone([], WALL, true), a = p.see(0, pitch); p.boxes = WALL; assert.equal(a.d, null, 'no metres'); assert.ok(p.L);
    for (const z of [from, 7, 8]) { const m = man(p, 0.3, -z); assert.ok(m.hid > 60); assert.equal(m.shown, 0, `wall at ${far}, pitch ${pitch}, he at ${z}: shown ${m.shown} of ${m.hid}`); } assert.equal(man(p, 0.2, -far + 0.35).cut, 0, 'before the wall'); }
});
test('the phone was tipped a little lower a moment ago and saw more of that wall: that counts on for some seconds, not for ever, and not where one sees farther now', () => {
  const WALL = [[-5, 5, 0, 2.7, -1.8, -1.5]], p = phone([], WALL, true); p.boxes = WALL; p.see(0, 2); const before = man(p, 0.3, -4.6); assert.ok(before.shown > 20, 'level alone it does not say so much: ' + before.shown);
  p.see(0, -11); p.see(0, 2); assert.ok(man(p, 0.3, -4.6).shown <= 4, 'just after: all of him but his shoes, which are below the picture'); p.see(0, 2, { boxes: [] }); assert.equal(man({ ...p, L: p.L, M: null, boxes: [] }, 0.3, -4.6).cut, 0, 'the wall is gone from the picture');
  p.see(0, -11); for (let i = 0; i < 26; i++) p.see(0, 2); assert.ok(man(p, 0.3, -4.6).shown > 20, 'nine seconds later');
});
test('what the floor proves never touches who stands in the open, also when the ground lies a metre lower than the phone thinks, before a fence, beside a post, in a room', () => {
  const FENCE = [[-9, 9, 0, 1.9, -14.3, -14]], POST = [[-1.1, -0.8, 0, 2.4, -1.7, -1.4]], tx = Math.tan(33 * DEG); let some = 0;
  for (const boxes of [[], FENCE, POST, HERE]) for (const pitch of [-14, -7, 0, 6]) for (const roll of [0, 8]) for (const low of [0, 1]) {
    const l = lookAt(0, pitch, { boxes, roll, eye: EYE + low, b: boxes === HERE ? 0.06 : 0 }), M = rot(0, pitch, roll), cut = cutFloor(l.d, l.w, l.h, l.view, new Float32Array(l.w * l.h)); if (!cut) continue; some++;
    const p = { boxes, eye: EYE + low, M: null, L: { cut, w: l.w, h: l.h, tx, ty: tx / l.view.ratio, R: [0, 1, 2].flatMap((c) => [M[0][c], M[1][c], M[2][c]]) } };
    for (const [x, z] of [[0.4, -2.2], [0.5, -4.5], [0.3, -8], [0.6, -12.5]]) { const m = man(p, x, z); assert.equal(m.cut, 0, `boxes ${boxes.length} pitch ${pitch} low ${low} at ${z}: cut ${m.cut} of ${m.open}`); }
  }
  assert.ok(some > 40, 'looks that say anything: ' + some);
});
test('a look at the sky or the ceiling has nothing to hold on to: it hides nobody and says so', () => { const p = phone([], HERE, true); assert.equal(p.see(0, 40).cut, null); });
test('a picture that is nearly too dark: a thing has to stand more clearly before somebody to hide him', () => {
  const far = (light) => { const E = makeEyes(); let a = null; for (let i = 0; i < 4; i++) { const l = lookAt(i * 4, -24), p = new Uint8Array(l.w * l.h * 4).fill(light); a = E.look(l.d, p, l.w, l.h, l.view, 1 + i * 0.4, null); } assert.ok(a.cut); const m = E.memory(null); return 1 / Math.max(hideFrom(null, m, ...dirTo(-0.3, 0.5, -2.7)) ** -1, 1e-6); }, dirTo = (x, y, z) => { const l = Math.hypot(x, y - EYE, z); return [x / l, (y - EYE) / l, z / l]; };
  const bright = far(120), dim = far(38), same = far(60); assert.ok(Math.abs(same / bright - 1) < 0.01); assert.ok(dim > bright * 1.03 && dim < bright * 1.12, `${dim} for ${bright}`);
});
test('one truth: the metres from which on a way is hidden, and the yes or no for a point on it, are the same number', () => {
  const p = phone([[0, -10], [4, -8]]); let near = 0, none = 0;
  for (const how of ['picture', 'memory']) for (let yaw = -60; yaw <= 60; yaw += 7) for (let pitch = -40; pitch <= 12; pitch += 4) {
    const c = Math.cos(pitch * DEG), X = Math.sin(yaw * DEG) * c, Y = Math.sin(pitch * DEG), Z = -Math.cos(yaw * DEG) * c, L = how === 'memory' ? null : p.L, t = hideFrom(L, p.M, X, Y, Z);
    if (t === Infinity) { none++; for (const d of [1, 4, 30]) assert.equal(hidden(L, p.M, X * d, Y * d, Z * d), false); continue; }
    near++; assert.ok(t > 1, `${how} ${yaw} ${pitch}: ${t}`); assert.equal(hidden(L, p.M, X * t * 0.99, Y * t * 0.99, Z * t * 0.99), false); assert.equal(hidden(L, p.M, X * t * 1.01, Y * t * 1.01, Z * t * 1.01), true);
  }
  assert.ok(near > 60 && none > 20, near + ' ' + none); assert.equal(hideFrom(null, null, 0, 0, -1), Infinity);
});
