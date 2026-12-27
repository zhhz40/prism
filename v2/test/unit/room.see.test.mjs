// Real cover: from one camera picture and the network's answer to what the page gets (src/room/see.js), and the known picture (known.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { toInput, makeEyes, sameWay, swapMemory } from '../../src/room/see.js';
import { Memory } from '../../src/room/memory.js';
import { ROOM, SOFA, sweep, cast, look, VIEW as LEVEL } from './roomscene.mjs';
import { lens, upOf, floorInv, toWorld } from '../../src/room/fit.js';
import { picture, judge, patches } from '../../src/room/known.js';

const W = 322, H = 182, VIEW = { hfov: 66, ratio: 16 / 9, yaw: 0, pitch: -24, roll: 0, eye: 1.5 };      // looking down as somebody does who begins: a level look alone is not believed (below)
/** The floor, and a crate in front of a wall: true 1/z, and what a network would say about it (another scale, another zero). */
function room(a = 0.35, b = -0.02) {
  const L = lens(66, 16 / 9), up = upOf(VIEW.pitch, 0), inv = new Float32Array(W * H), d = new Float32Array(W * H), px = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (2 * (i + 0.5) / W - 1) * L.tx, y = (1 - 2 * (j + 0.5) / H) * L.ty, k = j * W + i, crate = i > 180 && i < 240 && j > 60 && j < 130;
    inv[k] = Math.max(1 / 6, floorInv(x, y, up, 1.5)); if (crate) inv[k] = 1 / 2; d[k] = (inv[k] - b) / a; px.set(crate ? [180, 90, 40, 255] : [90, 120, 140, 255], k * 4);
  }
  return { inv, d, px };
}

test('the picture goes in as the network was taught: three planes, their mean and spread taken off', () => {
  const o = toInput(new Uint8ClampedArray([255, 0, 128, 255, 0, 255, 0, 255]), 2, new Float32Array(6));
  assert.ok(Math.abs(o[0] - (1 - 0.485) / 0.229) < 1e-5 && Math.abs(o[1] - (0 - 0.485) / 0.229) < 1e-5 && Math.abs(o[3] - (1 - 0.456) / 0.224) < 1e-5 && Math.abs(o[4] - (128 / 255 - 0.406) / 0.225) < 1e-5);
});
test('a look becomes metres: the crate, the wall, the floor', () => {
  const { d, px, inv } = room(), eyes = makeEyes(), out = eyes.look(d, px, W, H, VIEW, 1, null);
  assert.ok(out.fit && out.fit.good); const at = (i, j) => 1 / out.d[j * W + i];
  assert.ok(Math.abs(at(210, 90) - 2) < 0.1, 'crate ' + at(210, 90)); assert.ok(Math.abs(at(60, 20) - 6) < 0.8, 'wall ' + at(60, 20)); assert.ok(Math.abs(at(60, 170) - 1 / inv[170 * W + 60]) < 0.1);
  assert.equal(out.rgba.length, W * H * 4); assert.equal(out.rgba[(90 * W + 210) * 4], 180, 'the colours the network saw'); assert.ok(out.rgba[(90 * W + 210) * 4 + 3] > out.rgba[(20 * W + 60) * 4 + 3], 'its answer in the fourth byte: larger = nearer');
});
test('a soft edge of the network is cut along the edge of the picture: near or far, nothing between', () => {
  const { d, px, inv } = room(), soft = d.slice(); for (let j = 60; j < 131; j++) for (let e = -3; e <= 3; e++) for (const c of [180.5, 240]) { const i = Math.round(c + e), t = (e + 3.5) / 7, n = d[90 * W + 210], f = d[j * W + (c < 200 ? 170 : 250)]; soft[j * W + i] = c < 200 ? f + (n - f) * t : n + (f - n) * t; }
  const eyes = makeEyes(), o = eyes.look(soft, px, W, H, VIEW, 1, null); let between = 0, wrong = 0, n = 0;
  for (let j = 70; j < 100; j++) for (let i = 172; i < 190; i++) { const z = 1 / o.d[j * W + i], t = 1 / inv[j * W + i]; n++; if (z > 2.4 && z < 3.4) between++; if (Math.abs(z - t) / t > 0.2) wrong++; }
  assert.ok(between / n < 0.02, 'between: ' + between / n); assert.ok(wrong / n < 0.08, 'on the wrong side: ' + wrong / n);
});
test('nothing to hold on to (a wall fills the picture): no metres, and the soldier is shown', () => {
  const px = new Uint8ClampedArray(W * H * 4).fill(120), d = new Float32Array(W * H).fill(3), o = makeEyes().look(d, px, W, H, { ...VIEW, pitch: 5 }, 1, null); assert.equal(o.fit, null); assert.equal(o.d, null); assert.equal(makeEyes().look(new Float32Array(W * H).fill(NaN), px, W, H, VIEW, 1, null).d, null);
});
/** What the page makes of the memory it was given. */
const known = (m) => { const M = new Memory({ W: m.W, low: m.low, high: m.high }); assert.equal(swapMemory(M, m), true); return M; };
test('the memory comes as plain arrays that change places with those of the page: nothing is copied there; nothing seen is nothing', () => {
  const { d, px } = room(), eyes = makeEyes(); eyes.look(d, px, W, H, VIEW, 1, null); const m = eyes.memory(null), M = known(m);
  const wall = { ...M.at(-10, -6) }; assert.ok(wall.trust > 0.25 && Math.abs(wall.m - 6) < 1, JSON.stringify(wall)); assert.equal(M.at(180, 0).trust, 0);
  assert.ok(M.hides(Math.sin(13 * Math.PI / 180) * 3, 0.4, -Math.cos(13 * Math.PI / 180) * 3, 1.5) > 0.5, 'somebody 3 m away behind the crate at 2 m'); assert.ok(M.hides(-0.5, 1, -3, 1.5) < 0.5, 'and nobody before the wall');
  const mine = M.inv, next = eyes.memory(null), theirs = next.inv; assert.equal(swapMemory(M, next), true); assert.equal(M.inv, theirs); assert.equal(next.inv, mine, 'the old one goes back'); const again = eyes.memory(next); assert.equal(again.inv, mine, 'and is used again');
  assert.equal(swapMemory(new Memory({ W: 360 }), again), false, 'another size: refused');
});
test('the memory on the page answers exactly like the one in the worker', () => {
  const { d, px } = room(), eyes = makeEyes(), own = new Memory(); own.tick(1); eyes.look(d, px, W, H, VIEW, 1, null); eyes.look(d, px, W, H, { ...VIEW, yaw: 20 }, 9, null); const m = eyes.memory(null), M = known(m), P = new Memory(); eyes.peek((w) => assert.equal(P.load(w.pack()), true)); M.tick(14); P.tick(14); let n = 0;
  eyes.peek((w) => { w.tick(14); for (let yaw = -60; yaw < 80; yaw += 3) for (let pit = -30; pit < 20; pit += 5) { const a = { ...w.at(yaw, pit) }, b = M.at(yaw, pit); assert.deepEqual({ ...b }, a); if (a.trust) n++; const x = Math.sin(yaw * Math.PI / 180) * 5, z = -Math.cos(yaw * Math.PI / 180) * 5; assert.equal(M.hides(x, 1, z, 1.5), w.hides(x, 1, z, 1.5)); assert.equal(M.ray(0, 1.5, 0, x, -1, z, 20, 1.5), w.ray(0, 1.5, 0, x, -1, z, 20, 1.5)); } }); assert.ok(n > 100, String(n));
});
test('the player walks: the memory goes with him', () => {
  const { d, px } = room(), eyes = makeEyes(); eyes.look(d, px, W, H, { ...VIEW, x: 0, z: 0 }, 1, null); eyes.look(new Float32Array(W * H).fill(3), px, W, H, { ...VIEW, x: 0, z: -1 }, 2, null);
  const wall = known(eyes.memory(null)).at(-10, -6); assert.ok(Math.abs(wall.m - 5) < 0.8, 'a metre nearer: ' + wall.m);
});
test('the floor look: several looks in a turn, then the lean, the metres and the memory of all of them at once', () => {
  const eyes = makeEyes(), S = sweep([...ROOM, SOFA]); const px = (l) => new Uint8ClampedArray(l.w * l.h * 4).fill(120); eyes.floor(true);
  S.forEach((l, i) => { const o = eyes.look(l.d, px(l), l.w, l.h, l.view, i * 0.4, null); assert.equal(o.fit === null || o.fit.good, true); }); const f = eyes.floor(false, 4);
  assert.ok(f.ok, f.why); assert.equal(f.looks, S.length); assert.ok(f.sure > 0.5); assert.ok(Math.abs(f.tilt.x) < 1 && Math.abs(f.tilt.z) < 1);
  const M = known(eyes.memory(null)), sofa = M.at(0, -22); assert.ok(sofa.trust > 0.25 && Math.abs(sofa.m - 2.9) < 0.5, JSON.stringify(sofa));
  assert.equal(makeEyes().floor(false, 1).ok, false, 'never begun'); const none = makeEyes(); none.floor(true); assert.equal(none.floor(false, 1).ok, false, 'no looks');
});
test('the camera sees wider than the game thought: found out in the floor look, and used from then on', () => {
  const eyes = makeEyes(), S = sweep([...ROOM, SOFA]), X = [0, 0, 0], told = (l) => ({ ...l.view, hfov: 58 }), c = lens(66, 16 / 9); eyes.floor(true);                // true: 66
  const paint = (l) => { const p = new Uint8ClampedArray(l.w * l.h * 4); for (let j = 0, k = 0; j < l.h; j++) for (let i = 0; i < l.w; i++, k += 4) { toWorld(((i + 0.5) / l.w * 2 - 1) * c.tx, (1 - (j + 0.5) / l.h * 2) * c.ty, l.view.yaw, l.view.pitch, l.view.roll, X); const n = Math.hypot(...X), v = 128 + 60 * Math.sin(X[0] / n * 23) + 50 * Math.sin(X[1] / n * 17 + X[2] / n * 11); p[k] = p[k + 1] = p[k + 2] = v; } return p; };
  S.forEach((l, i) => eyes.look(l.d, paint(l), l.w, l.h, told(l), i * 0.4, null)); const f = eyes.floor(false, 4); assert.ok(f.ok); assert.ok(f.lensSure > 0.5 && Math.abs(f.hfov - 66) < 1.5, JSON.stringify(f));
  const off = () => { const M = known(eyes.memory(null)), e = []; for (let yaw = -60; yaw <= 60; yaw += 4) for (let pit = -34; pit <= -14; pit += 4) { const m = M.at(yaw, pit), a = yaw * Math.PI / 180, p = pit * Math.PI / 180; if (m.trust > 0.2) e.push(Math.abs(Math.log(m.m / cast([...ROOM, SOFA], 0, 1.62, 0, Math.sin(a) * Math.cos(p), Math.sin(p), -Math.cos(a) * Math.cos(p))))); } e.sort((x, y) => x - y); return e[Math.floor(e.length * 0.8)]; };
  assert.ok(off() < 0.05, 'four of five directions within 5 %: ' + off()); eyes.clear(); S.forEach((l, i) => eyes.look(l.d, paint(l), l.w, l.h, told(l), 5 + i, null)); assert.ok(off() < 0.08, 'and so in another room: ' + off());
});
test('looks that go against the memory again and again: the room changed, it starts anew', () => {
  const eyes = makeEyes(), { d, px } = room(); for (let i = 0; i < 4; i++) eyes.look(d, px, W, H, VIEW, i, null); const L = lens(66, 16 / 9), up = upOf(VIEW.pitch, 0), e = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = (2 * (i + 0.5) / W - 1) * L.tx, y = (1 - 2 * (j + 0.5) / H) * L.ty; e[j * W + i] = (Math.max(1 / 3, floorInv(x, y, up, 1.5)) + 0.02) / 0.35; }          // now a wall at 3 m
  for (let i = 0; i < 12; i++) eyes.look(e, px, W, H, VIEW, 5 + i * 0.5, null); const wall = known(eyes.memory(null)).at(-10, -6); assert.ok(Math.abs(wall.m - 3) < 0.4, JSON.stringify(wall));
});
/** The made-up room of roomscene.mjs seen as somebody plays: the phone level, or pointed at the floor. t: s */
const eye = (eyes, yaw, pitch, t, boxes = [...ROOM, SOFA]) => { const l = look(boxes, { ...LEVEL, yaw, pitch }, { w: 160, h: 90 }); return eyes.look(l.d, new Uint8ClampedArray(l.w * l.h * 4).fill(120), l.w, l.h, l.view, t, null); };
const looksAt = (eyes, t, boxes) => { for (const [i, y] of [-30, -15, 0, 15, 30].entries()) eye(eyes, y, -30, t + i * 0.3, boxes); };
test('a match without the floor look: a level phone sees too little floor to say how far things are, so nothing has metres and nothing is remembered until it has once looked down', () => {
  const eyes = makeEyes(); for (let i = 0; i < 12; i++) { const o = eye(eyes, i * 5 - 30, -8, i * 0.4); assert.equal(o.d, null, 'look ' + i); assert.equal(o.fit, null); assert.equal(o.floor, true, 'it says what it needs'); assert.equal(o.against, false); }
  assert.equal(known(eyes.memory(null)).at(0, -10).trust, 0); const down = eye(eyes, 0, -30, 6); assert.ok(down.fit && down.fit.good); assert.equal(down.floor, false);
  const o = eye(eyes, 0, -10, 6.4); assert.ok(o.fit && o.fit.good, 'from then on level looks hold on to that one'); const sofa = known(eyes.memory(null)).at(0, -22); assert.ok(sofa.trust > 0.25 && Math.abs(sofa.m - 2.9) < 0.4, JSON.stringify(sofa));
});
test('a floor look that was refused: what it saw of the floor still counts, look by look', () => {
  const eyes = makeEyes(); eyes.floor(true, 1); for (let i = 0; i < 5; i++) eye(eyes, i * 2, -30, 1 + i * 0.3); const f = eyes.floor(false, 3); assert.equal(f.ok, false, 'not turned far enough'); const m = known(eyes.memory(null)); assert.ok(m.looks > 0 && m.at(0, -22).trust > 0.25, 'looks ' + m.looks);
});
test('forty seconds without one usable picture (a ceiling, a pocket, a dark hall): what was seen hides nobody, but the next looks hold on to it and it is back', () => {
  const eyes = makeEyes(); looksAt(eyes, 1); for (let t = 3; t < 43; t += 0.5) assert.equal(eye(eyes, 0, 62, t).cut, null); let M = known(eyes.memory(null)); M.tick(43); assert.equal(M.at(0, -22).trust, 0, 'too old to hide anybody');
  const o = eye(eyes, 0, -10, 43); assert.ok(o.fit && o.fit.good, 'a level look, no floor look asked for'); eye(eyes, 0, -12, 43.4); M = known(eyes.memory(null)); const sofa = M.at(0, -20); assert.ok(sofa.trust > 0.4 && Math.abs(sofa.m - 2.9) < 0.5, JSON.stringify(sofa));
});
test('minutes without one: nothing is held on to any more, and one look at the floor starts it anew', () => {
  const eyes = makeEyes(); looksAt(eyes, 1); assert.equal(eye(eyes, 0, -10, 400).floor, true); const o = eye(eyes, 0, -30, 401); assert.ok(o.fit && o.fit.good); assert.ok(eye(eyes, 0, -10, 401.4).fit);
});
test('turned round at a stroke to where nothing was seen: a look at the floor there is enough, nobody has to turn back', () => {
  const eyes = makeEyes(); looksAt(eyes, 1); let good = 0; for (let t = 4; t < 12; t += 0.5) if (eye(eyes, 180, -30, t).fit) good++; assert.ok(good > 5, 'good looks: ' + good); const w = known(eyes.memory(null)).at(180, -16); assert.ok(w.trust > 0.25 && Math.abs(w.m - 3.12) < 0.4, JSON.stringify(w));
});
test('buffers that came back are used again', () => {
  const { d, px } = room(), eyes = makeEyes(), a = eyes.look(d, px, W, H, VIEW, 1, null), b = eyes.look(d, px, W, H, VIEW, 2, { d: a.d.buffer, rgba: a.rgba.buffer }); assert.equal(b.d.buffer, a.d.buffer); assert.equal(b.rgba.buffer, a.rgba.buffer);
});
test('the known picture: always the same, and nonsense is told from an answer', () => {
  const a = picture(322, 182), b = picture(322, 182); assert.deepEqual(a, b); assert.equal(a.length, 322 * 182 * 4); let sum = 0; for (let i = 0; i < a.length; i += 4) sum += a[i]; assert.ok(sum / (322 * 182) > 60 && sum / (322 * 182) < 200);
  const ramp = new Float32Array(W * H).map((_, i) => Math.floor(i / W)); assert.equal(judge(ramp, W, H).ok, false, 'lower = nearer is not enough'); assert.equal(judge(new Float32Array(W * H).fill(NaN), W, H).ok, false); assert.equal(judge(new Float32Array(W * H), W, H).ok, false); assert.equal(patches(ramp, W, H).length, 23 * 13);
});
test('do two small pictures show the same, the same way up? A flat one says nothing', () => {
  const n = 64 * 36, a = new Uint8ClampedArray(n * 4), b = new Uint8ClampedArray(n * 4), flat = new Uint8ClampedArray(n * 4).fill(30); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = 60 + 120 * ((i % 64) > 40) + (i >> 6) * 2; a[i * 4 + c] = v; b[(n - 1 - i) * 4 + c] = v; }
  assert.equal(sameWay(a, a.map((v) => v + 4), n), true); assert.equal(sameWay(a, b, n), false, 'upside down'); assert.equal(sameWay(flat, flat, n), undefined); assert.equal(sameWay(a, flat, n), false, 'a frame that comes out black');
});
test('an answer that is not a straight line: near things keep the metres the floor look gave them', () => {
  // measured in a living room: a level look put the wall right and read the sofa before it up to 1.6 times too far
  const eyes = makeEyes(), px = (l) => new Uint8ClampedArray(l.w * l.h * 4).fill(120), boxes = [...ROOM, SOFA, [1.2, 1.9, 0, 1.1, -2.1, -1.5]]; eyes.floor(true); for (const l of sweep(boxes)) eyes.look(l.d, px(l), l.w, l.h, l.view, 1, null); assert.ok(eyes.floor(false, 2).ok);
  const near = [], wall = [], c = lens(66, 16 / 9), X = [0, 0, 0];
  for (let t = 0; t < 6; t++) {
    const l = look(boxes, { ...LEVEL, yaw: 12 - t * 4, pitch: -8 }, { a: 0.05, b: 0.02 }); let lo = Infinity, hi = -Infinity; for (const v of l.d) { lo = Math.min(lo, v); hi = Math.max(hi, v); } for (let i = 0; i < l.d.length; i++) l.d[i] = Math.sqrt((l.d[i] - lo) / (hi - lo));        // steep where things are far, flat where they are near
    const r = eyes.look(l.d, px(l), l.w, l.h, l.view, 3 + t, null); assert.ok(r.d, 'look ' + t);
    for (let j = 3; j < l.h - 3; j += 2) for (let i = 3; i < l.w - 3; i += 2) { const x = ((i + 0.5) / l.w * 2 - 1) * c.tx, y = (1 - (j + 0.5) / l.h * 2) * c.ty; toWorld(x, y, l.view.yaw, l.view.pitch, 0, X); const T = cast(boxes, 0, 1.62, 0, X[0], X[1], X[2]), m = Math.hypot(x, y, 1) / r.d[j * l.w + i] / T; if (T < 2.75) near.push(m); else if (T > 4.8) wall.push(m); }
  }
  const mid = (a) => a.sort((p, q) => p - q)[a.length >> 1]; assert.ok(near.length > 150 && mid(near) < 1.12 && mid(near) > 0.92, 'near things: ' + mid(near)); assert.ok(Math.abs(mid(wall) - 1) < 0.06, 'the wall: ' + mid(wall));
});
/** A yard out of doors: a pillar and a parapet's end near the player, a wall 15 m off, nothing else. */
const YARD = [[1.0, 1.35, 0, 3, -2.45, -2.1], [-2.6, -1.4, 0, 1.1, -3.2, -2.9], [-14, 14, 0, 2.2, -15.3, -15], [-14.3, -14, 0, 2.2, -15, 4], [14, 14.3, 0, 2.2, -15, 4], [-14, 14, 0, 3, 3, 3.3]];
const level = (eyes, t, i, pitch = -6) => { const l = look(YARD, { ...LEVEL, yaw: -8 + 4 * (i % 5), pitch }, { w: 160, h: 90, b: 0.03 }); return { l, o: eyes.look(l.d, new Uint8ClampedArray(l.w * l.h * 4).fill(150), l.w, l.h, l.view, t, null) }; };
const far = (eyes, yaw, pitch) => known(eyes.memory(null)).at(yaw, pitch);
test('a yard remembered three metres deep does not stay so: the floor that every level look sees run out says otherwise, and nobody in the open is hidden meanwhile', () => {
  const eyes = makeEyes(); eyes.peek((m) => { for (let i = 0; i < 8; i++) { const l = look(YARD, { ...LEVEL, yaw: -12 + 4 * (i % 7), pitch: -6 }, { w: 160, h: 90, b: 0.03 }); let lo = Infinity, hi = -Infinity; for (const v of l.d) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    m.put(l.d, l.w, l.h, l.view, { a: 0.1 / (hi - lo), b: 0.3 - 0.1 / (hi - lo) * lo, good: true, sure: 1, reach: 3.2, floor: 0 }, i * 0.5); } });
  assert.ok(far(eyes, 0, -2).m < 4, 'the start: everything at three metres'); let near = 0, right = 0, against = 0; for (let i = 0; i < 16; i++) { const { l, o } = level(eyes, 4 + i * 0.5, i); if (o.against) against++; if (!o.d) continue; const z = 1 / o.d[(l.h >> 1) * l.w + (l.w >> 1)]; if (z < 6) near++; else if (z > 11) right++; }
  assert.equal(near, 0, `looks that read the yard as near as the memory: ${near}`); assert.ok(right >= 8, `looks with the right metres: ${right}, against ${against}`); const w = far(eyes, 0, 0); assert.ok(w.trust > 0.25 && w.m > 11 && w.m < 19, JSON.stringify(w));
});
test('a yard remembered nine metres deep instead of fifteen does not stay so either: some of the floor suits that line, but most of it would rise away from the eye', () => {
  const eyes = makeEyes(); eyes.peek((m) => { for (let i = 0; i < 8; i++) { const l = look(YARD, { ...LEVEL, yaw: -12 + 4 * (i % 7), pitch: -6 }, { w: 160, h: 90, b: 0.03 }); m.put(l.d, l.w, l.h, l.view, { a: 0.55 * l.a, b: 0.55 * l.b + 0.07, good: true, sure: 1, reach: 9, floor: 0.15 }, i * 0.5); } });
  const w0 = far(eyes, 0, 0).m; assert.ok(w0 > 8.5 && w0 < 10, 'the start: ' + w0); let taken = 0; for (let i = 0; i < 14; i++) if (level(eyes, 4 + i * 0.5, i).o.fit) taken++;
  const w = far(eyes, 0, 0); assert.ok(taken >= 12, 'looks with metres: ' + taken); assert.ok(w.trust > 0.25 && w.m > 12 && w.m < 17, JSON.stringify(w));
});
test('a strip of floor between two cupboards is not enough to speak against a memory that is right, however crooked the network reads the room', () => {
  const GAP = [[-3, 3, 0, 2.6, -6.5, 3], [-3, -0.4, 0, 0.9, -3.2, -2.3], [0.5, 3, 0, 0.9, -3.2, -2.3]]; let against = 0, all = 0;
  for (const pitch of [-4, -7]) for (const bend of [-0.5, -0.65]) for (const yaw of [0, 25]) {
    const eyes = makeEyes(); let t = 1; const see = (y, p, b) => { const l = look(GAP, { ...LEVEL, yaw: y, pitch: p }, { w: 160, h: 90, bend: b }); return eyes.look(l.d, new Uint8ClampedArray(l.w * l.h * 4).fill(150), l.w, l.h, l.view, t += 0.4, null); };
    for (let y = -80; y <= 80; y += 16) see(y, -32, 0); for (let i = 0; i < 8; i++) { all++; if (see(yaw - 5 + 5 * (i % 3), pitch, bend).against) against++; }
  }
  assert.ok(against <= all * 0.1, `${against} of ${all} looks thrown away`);
});
test('out of doors a level phone is enough to begin with: a floor that runs out ten metres is no strip before a wall', () => {
  const eyes = makeEyes(); let good = 0; for (let i = 0; i < 6; i++) if (level(eyes, i * 0.5, i, 6).o.fit) good++; assert.ok(good >= 5, 'looks with metres: ' + good); const w = far(eyes, 0, 0); assert.ok(w.trust > 0.25 && w.m > 11 && w.m < 19, JSON.stringify(w));
});
test('a worktop is no floor that speaks against the memory: level under its line too, so the memory keeps the last word', () => {
  const T = [...ROOM, [-2, 2, 0.7, 0.75, -2.6, -0.6]], eyes = makeEyes(); let t = 1; for (const y of [180, 150, 120, 90, 70, 55, 40, 28, 16, -90, -70, -55, -40, -28, -16]) eye(eyes, y, -30, t += 0.3, T);
  for (let i = 0; i < 10; i++) { const o = eye(eyes, -6 + 3 * (i % 5), -20, t += 0.5, T); assert.equal(o.against, false, 'look ' + i); assert.ok(o.fit && o.fit.floor < 0.04, 'look ' + i); }
  const w = far(eyes, 0, -2); assert.ok(Math.abs(w.m - 5) < 0.5, JSON.stringify(w));
});
