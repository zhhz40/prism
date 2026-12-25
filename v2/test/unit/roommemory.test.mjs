// Metres by direction: what the phone remembers of the room, and the questions the game asks it (src/room/memory.js).   node --test test/unit/roommemory.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Memory, angle } from '../../src/room/memory.js';
import { toWorld, fitLook } from '../../src/room/fit.js';
import { ROOM, SOFA, VIEW, look, sweep, cast, DEG } from './roomscene.mjs';

const EYE = 1.62, fitOf = (l) => ({ a: l.a, b: l.b, lo: 0, hi: 1, sure: 1, reach: 6, good: true });
/** a memory filled by looks all round, `times` each, 0.4 s apart */
const filled = (boxes, times = 2, o = {}) => { const M = new Memory(); let t = 0; for (let k = 0; k < times; k++) for (let yaw = -180; yaw < 180; yaw += 40) for (const pitch of [-25, 5]) { const l = look(boxes, { ...VIEW, yaw, pitch }, { bend: 0, noise: 0, ...o }); M.put(l.d, l.w, l.h, l.view, fitOf(l), t += .1); } return M; };
const dir = (yaw, pitch, r = 1) => [Math.sin(yaw * DEG) * Math.cos(pitch * DEG) * r, Math.sin(pitch * DEG) * r, -Math.cos(yaw * DEG) * Math.cos(pitch * DEG) * r];

test('put, then at: the true metres in every direction, all the way round', () => {
  const M = filled([...ROOM, SOFA]); for (const [y, p] of [[0, -10], [-30, -20], [90, 0], [179, -15], [-179, -15], [-90, -30], [20, -5]]) { const t = cast([...ROOM, SOFA], 0, EYE, 0, ...dir(y, p)), g = M.at(y, p); assert.ok(g.trust > .6, `${y} ${p} trust ${g.trust}`); assert.ok(Math.abs(g.m - t) < .06 * t + .03, `${y} ${p}: ${g.m} for ${t}`); }
  assert.equal(M.at(0, 80).trust, 0); assert.equal(new Memory().at(10, -10).trust, 0);
});
test('hides: a man behind the sofa is hidden from the chest down, in front of it and beside it he is not, and the floor hides nobody', () => {
  const M = filled([...ROOM, SOFA]); const at = (x, y, z) => M.hides(x, y, z, EYE);
  assert.ok(at(-.5, .4, -4.2) > .9, 'knees behind the sofa ' + at(-.5, .4, -4.2)); assert.ok(at(-.5, 1.5, -4.2) < .1, 'head over it ' + at(-.5, 1.5, -4.2)); assert.ok(at(-.5, .4, -2.2) < .1, 'before it'); assert.ok(at(1.4, .3, -4.2) < .1, 'beside it'); assert.ok(at(0, .02, -2) < .1, 'boots on the floor');
  assert.ok(at(-.5, .4, -9) > .9 && at(2, 1.2, -9) > .9, 'behind the house wall'); assert.equal(new Memory().hides(0, .5, -3, EYE), 0); assert.ok(at(0, NaN, -3) === 0);
});
test('unsure is not hidden: old, seen but once in passing, or walked away from', () => {
  const M = filled([...ROOM, SOFA]); assert.ok(M.hides(-.5, .4, -4.2, EYE) > .9); M.tick(1e3); assert.equal(M.hides(-.5, .4, -4.2, EYE), 0);
});
test('far things hide only what is clearly behind them', () => {
  const wall = [[-40, 40, 0, 6, -13, -12.5]], M = new Memory(), l = look(wall, { ...VIEW, pitch: -5 }, { bend: 0, noise: 0, b: 0 }); for (let i = 0; i < 4; i++) M.put(l.d, l.w, l.h, l.view, { ...fitOf(l), reach: 6 }, i * .4);
  assert.ok(M.hides(0, 1.2, -13.4, EYE) < .3, 'just behind a far wall: not sure ' + M.hides(0, 1.2, -13.4, EYE)); assert.ok(M.hides(0, 1.2, -22, EYE) > .7, 'far behind it: hidden'); assert.equal(M.hides(0, 1.2, -11, EYE), 0);
});
test('an edge that flips from look to look does not flicker a soldier, a real change is taken up', () => {
  const M = new Memory(), near = look([[-9, 9, 0, 3, -2.1, -2]], { ...VIEW, pitch: -5 }, { bend: 0, noise: 0 }), far = look([[-9, 9, 0, 3, -5.1, -5]], { ...VIEW, pitch: -5 }, { bend: 0, noise: 0 }); let t = 0; const put = (l) => M.put(l.d, l.w, l.h, l.view, fitOf(l), t += .3), hid = () => M.hides(0, 1.2, -4, EYE) > .5;
  for (let i = 0; i < 3; i++) put(near); assert.ok(hid()); let flips = 0, was = hid(); for (let i = 0; i < 10; i++) { put(i % 2 ? near : far); if (hid() !== was) { flips++; was = hid(); } } assert.ok(flips <= 1, 'flips ' + flips);
  for (let i = 0; i < 3; i++) put(near); assert.ok(hid(), 'near for three looks: cover'); for (let i = 0; i < 3; i++) put(far); assert.ok(!hid(), 'gone for three looks: no cover');
});
test('one picture that reads a known wall too near is no proof, however often the still phone sends it; from another direction it is, and a person who steps in is believed at once', () => {
  for (const [gap, away] of [[.3, 0], [4, 16]]) {                          // s between two looks, and how long the phone looked elsewhere: a fast phone, a very slow one that comes back
    const M = new Memory(), at = (z, yaw) => look([[-9, 9, 0, 3, -z - .1, -z]], { ...VIEW, pitch: -5, yaw }, { bend: 0, noise: 0 }); let t = 0; const put = (z, yaw) => { const l = at(z, yaw); M.put(l.d, l.w, l.h, l.view, fitOf(l), t += gap); }, hid = (d) => M.hides(0, 1.2, -d, EYE) > .5;
  for (const y of [-12, -4, 4, 12]) put(4.1, y); assert.ok(!hid(3.7) && hid(4.8)); t += away; for (let i = 0; i < 6; i++) { put(3.1, 8 + .2 * i); assert.ok(!hid(3.7), 'look ' + i + ' reads ' + M.at(0, -5).m); }
  put(3.1, 3); put(3.1, -2); assert.ok(hid(3.7), 'said from three directions'); for (const y of [-12, -4, 4, 12, 8, 2]) put(4.1, y); assert.ok(!hid(3.7), 'farther is believed as ever'); put(1.8, 2); put(1.8, 2); assert.ok(hid(3), 'somebody stands there now');
  }
});
test('walk: things come nearer, turn aside, and what comes into view is not made up', () => {
  const M = filled([...ROOM, SOFA], 3); for (let i = 0; i < 10; i++) M.walk(0, -.1); const g = M.at(0, -20), t = cast([...ROOM, SOFA], 0, EYE, -1, ...dir(0, -20)); assert.ok(g.trust > .2 && Math.abs(g.m - t) < .1 * t, `${g.m} for ${t}, trust ${g.trust}`);
  assert.ok(M.hides(-.5, .4, -3.2, EYE) > .5, 'the same man is still behind the same sofa'); assert.ok(M.hides(-.5, .4, -1.2, EYE) < .1); for (let i = 0; i < 60; i++) M.walk(.1, 0); assert.ok(M.at(0, -20).trust < .3, 'six metres on nothing of it counts');
});
test('ray: a shot from anywhere stops at the sofa, goes over it, and past what nobody has seen', () => {
  const M = filled([...ROOM, SOFA]); const a = M.ray(-.5, .5, -1, 0, 0, -1, 20, EYE); assert.ok(Math.abs(a - 1.7) < .25, 'sofa front at 1.7: ' + a);
  const b = M.ray(-.5, 1.3, -1, 0, 0, -1, 20, EYE); assert.ok(Math.abs(b - 4) < .4, 'over the sofa to the wall at 4: ' + b); assert.equal(M.ray(-.5, 1.3, -1, 0, 0, -1, 2, EYE), Infinity); assert.equal(new Memory().ray(0, 1, -1, 0, 0, -1, 20, EYE), Infinity);
  const c = M.ray(-2.4, .5, -2.4, .7, 0, -.7, 20, EYE); assert.ok(c > .5 && c < 4, 'across the room: ' + c);
  const t0 = performance.now(); let n = 0; for (let i = 0; i < 5000; i++) if (M.ray(0, 1.4, -.3, Math.sin(i), -.1, Math.cos(i), 12, EYE) < 12) n++; const ms = performance.now() - t0; assert.ok(n > 4000); assert.ok(ms < 2000, `5000 rays in ${ms} ms`);
});
test('normal: up from the floor, towards us from a wall', () => {
  const M = filled([...ROOM, SOFA]), o = { x: 0, y: 0, z: 0 }; M.normal(30, -35, o); assert.ok(o.y > .9, JSON.stringify(o)); M.normal(0, 5, o); assert.ok(o.z > .85, JSON.stringify(o)); M.normal(90, 0, o); assert.ok(o.x < -.85, JSON.stringify(o)); assert.ok(Math.abs(Math.hypot(o.x, o.y, o.z) - 1) < 1e-6); new Memory().normal(0, 0, o); assert.ok(Number.isFinite(o.x + o.y + o.z));
});
test('pack and load: the page gets the same answers as the worker, and clear forgets', () => {
  const M = filled([...ROOM, SOFA]), N = new Memory(); N.load(structuredClone(M.pack())); for (const [x, y, z] of [[-.5, .4, -4.2], [-.5, 1.5, -4.2], [1.4, .3, -4.2], [2, 1.2, -9]]) assert.ok(Math.abs(M.hides(x, y, z, EYE) - N.hides(x, y, z, EYE)) < .1); assert.ok(Math.abs(M.at(20, -10).m - N.at(20, -10).m) < .02);
  M.clear(); assert.equal(M.at(0, -10).trust, 0); assert.equal(M.hides(-.5, .4, -4.2, EYE), 0);
});
test('a whole turn with looks that see little floor: the scale does not creep away from the floor look', () => {
  // the sweep over the floor reads 10 % too far (as it does over a table); every later look reads what is on its right side 8 % farther than it is, so a memory that is only copied on grows and grows
  const B = [...ROOM, SOFA], M = new Memory(), s = sweep(B); let last, t = 0; for (const l of s) { const g = { ...fitOf(l), a: l.a / 1.1, b: l.b / 1.1, base: .07 }; M.put(l.d, l.w, l.h, l.view, g, t += .3); last = g; }
  let bad = 0; for (let yaw = 0; yaw <= 360; yaw += 14) { const l = look(B, { ...VIEW, yaw, pitch: [-1, -6, -11][yaw / 14 % 3] }, { shear: .08 }), g = fitLook(l.d, l.w, l.h, l.view, M, last); if (!g || !g.good) { bad++; continue; } last = g; M.put(l.d, l.w, l.h, l.view, g, t += .35); }
  assert.ok(bad < 6, 'refused ' + bad); const E = []; for (let yaw = 150; yaw < 350; yaw += 10) for (const p of [-20, -12]) E.push(M.at(yaw, p).m / cast(B, 0, EYE, 0, ...dir(yaw, p))); E.sort((p, q) => p - q);
  assert.ok(E[E.length >> 1] < 1.12 && E[E.length >> 1] > .92, 'middle ' + E[E.length >> 1]); assert.ok(E[Math.floor(E.length * .9)] < 1.25, 'worst tenth ' + E[Math.floor(E.length * .9)]);
});
test('out of doors, and far away anywhere, cover whose foot is not seen has to read clearly nearer', () => {
  // a wall read at R metres; hedge: something at 0.6 R hides its foot; open: sky on the right side
  const M = new Memory(), d = new Float32Array(98 * 56), put = (R, open, hedge) => { M.clear(); for (let j = 0; j < 56; j++) for (let i = 0; i < 98; i++) d[j * 98 + i] = open && i > 60 ? .02 : hedge && j > 30 ? 1 / (.6 * R) : 1 / R; for (const t of [1, 1.4]) M.put(d, 98, 56, { ...VIEW, pitch: 0 }, { a: 1, b: 0, sure: 1, reach: 9, good: true }, t); }, man = (z) => M.hides(0, 1.6, -z, EYE);
  put(4.5, false, true); assert.equal(M.open, 0); assert.ok(man(5.4) > .5, 'in a room, 4.5 m, the man at 5.4'); put(4.5, true, true); assert.ok(M.open > .9, 'open ' + M.open); assert.ok(man(5.4) < .2, 'open and no foot in sight: ' + man(5.4)); assert.ok(man(7) > .5, 'the man at 7 m');
  put(4.5, true, false); assert.ok(man(5.4) > .5, 'its foot is seen on the ground'); assert.equal(man(4.7), 0);
  put(8, false, true); assert.equal(man(10), 0, 'a room 8 m long'); assert.ok(man(13.5) > .5); put(8, false, false); assert.ok(man(10) > .5, 'with its foot in sight');
});
test('which way a surface looks is right up to its edge: the top of the sofa is not taken for the wall behind it, nor its front for the floor', () => {
  const M = filled([...ROOM, SOFA]), o = { x: 0, y: 0, z: 0 }, top = Math.atan((1.62 - 0.85) / 3.6) / DEG, front = Math.atan((1.62 - 0.85) / 2.7) / DEG; let n = 0; const off = [];
  for (let yaw = -14; yaw <= 4; yaw += 1) { const c = Math.cos(yaw * DEG), t = Math.atan(Math.tan(top * DEG) * c) / DEG, f = Math.atan(Math.tan(front * DEG) * c) / DEG;
    for (let p = t + 0.8; p <= f - 0.8; p += 0.5) { n++; M.normal(yaw, -p, o); if (o.y < 0.85) off.push(`top ${yaw} -${p.toFixed(1)}: ${o.y.toFixed(2)}`); }
    for (let p = f + 0.8; p <= f + 6; p += 0.5) { n++; M.normal(yaw, -p, o); if (o.z < 0.85) off.push(`front ${yaw} -${p.toFixed(1)}: ${o.z.toFixed(2)}`); }
    for (let p = t - 0.8; p >= t - 5; p -= 0.5) { n++; M.normal(yaw, -p, o); if (o.z < 0.85) off.push(`wall ${yaw} -${p.toFixed(1)}: ${o.z.toFixed(2)}`); } }
  assert.ok(n > 300); assert.ok(off.length <= n * 0.03, `${off.length} of ${n}: ${off.slice(0, 6).join(' | ')}`);
});

test('the quick angle is Math.atan2, a millionth of a radian or less off, round the whole circle and on the axes', () => {
  let most = 0; for (let i = 0; i < 200000; i++) { const a = i / 200000 * 2 * Math.PI - Math.PI, r = 0.01 + i % 97, y = Math.sin(a) * r, x = Math.cos(a) * r; most = Math.max(most, Math.abs(angle(y, x) - Math.atan2(y, x))); }
  assert.ok(most < 1e-6, 'off by ' + most); for (const [y, x] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, -1]]) assert.ok(Math.abs(angle(y, x) - Math.atan2(y, x)) < 1e-6, `${y}, ${x}`);
});
test('out of doors: one look into the sky that reads the hedge twice as far is not believed; one that sees the ground is, at once', () => {
  const HEDGE = [[-9, 9, 0, 1.1, -3.4, -2.6]], M = new Memory(), put = (pitch, floor, scale) => { const l = look(HEDGE, { ...VIEW, pitch }, { bend: 0, noise: 0, b: 0 }), f = fitOf(l); M.put(l.d, l.w, l.h, l.view, { ...f, floor, a: f.a * scale, b: f.b * scale }, t += 0.35); }; let t = 0;
  for (let i = 0; i < 6; i++) put(-8, 0.35, 1); assert.ok(M.open > 0.5, 'a yard: ' + M.open); const m = () => M.at(0, -20).m, was = m(); assert.ok(Math.abs(was - 2.8) < 0.3, 'the hedge at ' + was);
  put(-5, 0.01, 0.5); assert.ok(Math.abs(m() - was) < 0.05, 'after a look up: ' + m()); put(-8, 0.35, 1); put(-8, 0.35, 0.5); assert.ok(m() > was * 1.6, 'read farther with the ground in the picture: shown at once, ' + m());
});
test('the floor hides nobody\'s feet, also when the network saw it a good deal nearer than it is; the table before them does', () => {
  const M = new Memory(), put = (inv) => { M.tick(1); for (let k = 0; k < M.n; k++) { const dy = Math.sin((M.high - (Math.floor(k / M.W) + 0.5) * (M.high - M.low) / M.H) * DEG); M.inv[k] = dy < -0.05 ? inv(EYE / -dy) : 1 / 9; M.sure[k] = 1; M.seen[k] = 1; M.back[k] = 0.1; } };
  put((r) => 1 / (r * 0.96)); assert.equal(M.hides(0, 0.02, -3, EYE), 0); assert.equal(M.hides(0, 0.1, -5, EYE), 0, 'four per cent too near'); put((r) => 1 / (r * 0.91)); for (const z of [-1.5, -2.5, -4]) assert.ok(M.hides(0, 0.02, z, EYE) < 0.3, 'nine per cent, at ' + z + ': ' + M.hides(0, 0.02, z, EYE));
  put((r) => 1 / (r * 0.6)); assert.ok(M.hides(0, 0.05, -3, EYE) > 0.9, 'something that stands well over the floor');
});
