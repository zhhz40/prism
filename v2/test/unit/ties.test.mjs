// Who is tied to whom, out of what the phones say to each other (SPEC 13.25; src/client/ties.js): made-up friends who walk about, each with their own phone, over a line that is late and loses things.
// node --test test/unit/ties.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, ang } from './tieworld.mjs';
import { makeTies } from '../../src/client/ties.js';
import { cleanLook } from '../../src/core/told.js';

const D = Math.PI / 180, q = (l, p) => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN; };
/** Two who stand `m` metres apart and look at each other, then do what `f(p, t, W)` says. */
const face = (p, to) => { p.yaw = (Math.atan2(to.x - p.x, -(to.z - p.z)) / D + 360) % 360; };
function two(o, f) { let set = false; return world(2, { ...o, script(p, t, W) { const [a, b] = W.folk; if (!set) { set = true; a.x = a.z = 0; b.x = 0; b.z = -5; } if (f) f(p, t, W); else face(p, p === a ? b : a); } }); }

test('two who look at each other for a second are tied: the turn between their gyros is known to three degrees, without GPS, and with two compasses that are wrong by 20 degrees together', () => {
  const e = [], first = []; let none = 0; for (let s = 1; s <= 30; s++) { const W = two({ seed: s * 7, compass: 14 }), [a, b] = W.folk; let at = null; W.run(1.5, () => { if (at === null && W.state(a, b).tied) at = W.t - 100; }); if (at === null) { none++; continue; } e.push(W.off(a, b), W.off(b, a)); first.push(at); }
  assert.ok(none <= 2, none + ' of 30 not tied: only where the compasses contradict each other by more than 60 degrees'); assert.ok(q(e, 0.5) < 2 && q(e, 0.9) < 3.5, `${q(e, 0.5)} ${q(e, 0.9)}`); assert.ok(q(first, 0.9) < 0.9, 'after ' + q(first, 0.9) + ' s');
});
test('then he walks round behind my back and keeps his eye on me: my phone knows where he is, and how well', () => {
  const on = [], deg = [], m = [], size = []; for (let s = 1; s <= 20; s++) { const W = two({ seed: s * 11, loss: 0.2, delay: 0.2, compass: 8 }, (p, t, W) => { const [a, b] = W.folk; if (p === b && t > 2) { const w = Math.min(160, (t - 2) * 25) * D; b.x = 5 * Math.sin(w); b.z = -5 * Math.cos(w); } if (p === b || t < 2) face(p, p === a ? b : a); else a.yaw = 0; }), [a, b] = W.folk; W.run(2); W.run(10, () => { if (W.t < 104) return; const w = W.place(a, b); assert.ok(w, 'nothing is known'); if (W.t < 108.4) on.push(w.deg); else if (W.t > 110) { deg.push(w.deg); m.push(w.m); size.push(w.m / w.off); } }); }
  assert.ok(q(on, 0.5) < 20 && q(on, 0.9) < 30, `he runs, 2.2 m/s, and what he says is half a second old: ${q(on, 0.5)} ${q(on, 0.9)}`);
  assert.ok(q(deg, 0.5) < 5 && q(deg, 0.9) < 10, `he stands: ${q(deg, 0.5)} ${q(deg, 0.9)}`); assert.ok(q(m, 0.5) < 0.9, q(m, 0.5) + ' m'); assert.ok(q(size, 0.68) < 1.6, 'and it does not say that it is surer than it is: ' + q(size, 0.68));
});
/** How often is a pair tied, how wrong is the turn, and how long at a stretch is it wrong? */
function tally(n, o, runs, secs = 60, k = 13, from = 7) { let all = 0, tied = 0, wrong = 0, longest = 0; const e = []; for (let s = 1; s <= runs; s++) { const W = world(n, { ...o, seed: s * k + from }), P = W.folk.filter((p) => p.phone), bad = new Map(); W.run(secs, () => { for (const a of P) for (const b of P) { if (a === b) continue; all++; const d = W.off(a, b), k = a.id + b.id; if (d === null) { bad.delete(k); continue; } tied++; e.push(d); if (d > 15) { wrong++; bad.set(k, (bad.get(k) || 0) + 1 / 30); longest = Math.max(longest, bad.get(k)); } else bad.delete(k); } }); } return { tied: tied / all, wrong: wrong / Math.max(1, tied), longest, mid: q(e, 0.5), tenth: q(e, 0.9) }; }
test('two who play: tied within seconds and for as long as they play; also with a fifth of the messages lost and 200 ms of delay, and with strangers about', () => {
  for (const [name, o, most] of [['good line', {}, 0], ['bad line', { loss: 0.2, delay: 0.2 }, 0], ['a stranger', { strangers: 1 }, 0.04]]) { const r = tally(2, o, 5); assert.ok(r.tied > 0.75, name + ' ' + JSON.stringify(r)); assert.ok(r.mid < 1.8 && r.tenth < 4, name + ' ' + JSON.stringify(r)); assert.ok(r.wrong <= most, name + ' ' + JSON.stringify(r)); }
});
test('three to six: names that are wrong tie hardly ever two phones wrongly, and never for most of a match; the more people, the longer it takes', () => {
  for (const [n, o, least] of [[3, {}, 0.3], [3, { names: 0.7, wrong: 0.2 }, 0.3], [4, { names: 0.9, wrong: 0.1, guess: 0.1, loss: 0.2, delay: 0.2 }, 0.15], [6, { names: 0.9, wrong: 0.1, guess: 0.1 }, 0.05]]) { const r = tally(n, o, n > 4 ? 4 : 6, 90, 31, 5); assert.ok(r.wrong < 0.03, `${n} ${JSON.stringify(o)} ${JSON.stringify(r)}`); assert.ok(r.mid < 2.2 && r.tenth < 6, `${n} ${JSON.stringify(r)}`); assert.ok(r.tied > least, `${n} ${JSON.stringify(r)}`); }
});
test('four friends or more beside me and no roll call: too many pairs would do, and hardly any name is sure, so nobody is tied; with fewer, or after one, all is as ever', () => {
  const o = { names: 0.9, wrong: 0.1, guess: 0.1 }, t = (n, known) => tally(n, { ...o, known: () => known }, 3, 90, 31, 5); assert.equal(t(5, false).tied, 0); assert.ok(t(5, true).tied > 0.05); assert.ok(t(4, false).tied > 0.15);
});
test('a stranger walks by while the friend behind me looks at me, and both compasses are far off: a wrong tie is thrown out by itself when we meet again', () => {
  let was = 0, right = 0; for (let s = 1; s <= 12; s++) { const W = world(2, { seed: s * 5, compass: 40, strangers: 1, script(p, t, W) { const [a, b, x] = W.folk; if (t < 0.05) { a.x = a.z = 0; b.x = 1; b.z = 5; x.x = 0; x.z = -5; } if (p === x) { x.x = t < 4 ? t * 0.5 : 60; } if (p === b) { b.x = 1 + Math.sin(t * 0.7); face(b, a); } if (p === a) { if (t < 5) a.yaw = 0; else face(a, b); } } }), [a, b] = W.folk; W.run(4); if (W.off(a, b) > 15) was++; W.run(8); const d = W.off(a, b); assert.ok(d === null || d < 12, `seed ${s}: ${d}`); if (d !== null) right++; }
  assert.ok(was > 1, 'the trap works'); assert.ok(right >= 8, right + ' of 12 are tied as they stand');
});
test('somebody who comes in later is tied like the others, and nobody else loses theirs', () => {
  const W = two({ seed: 3 }, (p, t, W) => { const [a, b, c] = W.folk; if (p === c) face(c, a); else face(p, p === a ? (c ? c : b) : a); }), [a, b] = W.folk; W.run(2); const was = W.state(a, b).where.turn; const c = W.join('p9'); c.x = 4; c.z = 3; W.run(0.1); W.person('p0').x = 0;
  W.run(6, () => { c.x = 4 * Math.cos(W.t * 0.3); c.z = 4 * Math.sin(W.t * 0.3) + 1; }); assert.ok(W.state(a, b).tied && ang(W.state(a, b).where.turn, was) < 4); const s = W.state(a, c); if (s.tied) assert.ok(W.off(a, c) < 10, 'off ' + W.off(a, c));
});
test('his gyro starts anew, or his page is loaded again, or mine is: nobody goes on with the old turn, and the next look at each other ties them again', () => {
  for (const what of ['restart', 'reload']) for (const mine of [false, true]) { const W = two({ seed: 21 }), [a, b] = W.folk; W.run(2); assert.ok(W.state(a, b).tied && W.state(b, a).tied); const p = mine ? a : b; W[what](p); let wrong = 0; W.run(3, () => { for (const [u, v] of [[a, b], [b, a]]) if ((W.off(u, v) || 0) > 12) wrong++; }); assert.ok(wrong <= 24, `${what} ${mine}: ${wrong} pictures with the old turn`); assert.ok(W.off(a, b) !== null && W.off(a, b) < 5 && W.off(b, a) !== null && W.off(b, a) < 5, `${what} ${mine}: ${W.off(a, b)} ${W.off(b, a)}`); }
});
test('an older page in the match, or an older host, which know nothing of it: nobody is tied, and nothing breaks', () => {
  for (const o of [{ old: ['p1'] }, { deaf: true }]) { const W = two({ seed: 5, ...o }), [a, b] = W.folk; W.run(3); assert.equal(W.state(a, b).tied, false); assert.equal(W.place(a, b), null); assert.equal(a.phone.ties.of(W.view(a, b), W.t + a.phone.clock), null); }
  const W = world(3, { seed: 9, old: ['p2'] }); W.run(120); const [a, b, c] = W.folk; assert.equal(W.state(a, c).tied, false); assert.ok(W.state(a, b).tied || W.state(b, a).tied, 'the other two are');
});
test('a guest with a hostile page: he can put himself somewhere else, and nobody but himself', () => {
  const lies = { junk: () => [['p0'], 'x', { 0: 'p0' }, ['p0', NaN, 1, 3, 0, 1], ['p0', 1e9, 40, 3, 0, 1], ['nobody', 5, 40, 3, 0, 1], [{}, 5, 40, 3, 0, 1]][Math.floor(Math.random() * 7)], turns: (see, t) => ['p0', Math.floor(t * 400) % 360, 50, 3, 0, 7], births: (see, t) => ['p0', 10, 50, 3, 0, Math.floor(t * 30) % 1000], others: () => ['p1', 10, 50, 3, 0, 7] };
  for (const [name, f] of Object.entries(lies)) { const W = world(3, { seed: 4, lie: { p2: f }, script(p, t, W) { const [a, b, c] = W.folk; if (t < 0.05) { a.x = a.z = 0; b.x = 0; b.z = -5; c.x = 1.5; c.z = -5; } if (p === b) { b.x = 2 * Math.sin(t); } face(p, p === a ? b : a); } }), [a, b] = W.folk; W.run(20); const d = W.off(a, b); assert.ok(d === null || d < 8, name + ': ' + d); for (const p of W.folk) for (const o of W.folk) if (o !== p) { const s = W.state(p, o); assert.ok(!s.where || Object.values(s.where).every((v) => v === null || Number.isFinite(v)), name); } }
  const W = two({ seed: 8 }), [a, b] = W.folk; W.run(1); const v = W.view(a, b), T = a.phone.ties, now = W.t + a.phone.clock; for (const l of [null, 5, [], ['p0', 1, 2], ['p0', -1, 40, 3, 1, 1], ['p0', 1, 40, 3, 1e12, 1], ['p0', 1, 40, 3, -5, 1], ['p0', 1, 40, 3, 1, 1, NaN]]) T.hear(v, l, now); T.hear({ id: 'bot', bot: 2 }, ['p0', 1, 40, 3, 100500, 1], now); T.hear({ id: 'p0', isMe: true, bot: 0 }, ['p0', 1, 40, 3, 100500, 1], now); assert.ok(W.off(a, b) < 5);
});
test('what goes out: at most five looks a second, whole numbers, a direction and a distance and nothing else, and nothing while nobody is in the picture', () => {
  const W = world(4, { seed: 2, names: 0.5 }); let last = new Map(), n = 0; const wrap = (p) => { const f = p.phone.ties.look; p.phone.ties.look = (now) => { const l = f(now); if (l) { n++; assert.ok(cleanLook(l, 1000), JSON.stringify(l)); assert.ok(now - (last.get(p.id) || -9) >= 0.2 - 1e-9); last.set(p.id, now); assert.ok(l.length <= 7 && JSON.stringify(l).length < 40, JSON.stringify(l)); assert.ok(p.phone.g.pose.others.length > 0); } return l; }; }; W.folk.forEach(wrap); W.run(30); assert.ok(n > 60);
  const g = { world: 'ar', meId: 'me', self: { x: 0, z: 0 }, set: { space: 'yard' }, players: new Map(), pose: { ok: true, yaw: 0, heading: 0, others: [] } }, T = makeTies(g); T.see(1, () => null, () => false); assert.equal(T.look(1), null); assert.equal(T.still(1), false, 'no gyro, as on a computer: not a word'); g.pose.turn = 5; g.pose.moving = false; assert.equal(T.still(2), true); assert.equal(T.still(2.3), false); assert.equal(T.still(2.6), true); g.pose.moving = null; assert.equal(T.still(4), false);
});
test('it costs next to nothing: six phones, everybody in the picture', () => {
  const W = world(6, { seed: 3, names: 0.9, guess: 0.1 }); W.run(20); const p = W.folk[0], F = p.phone, v = [...F.g.players.values()], now0 = W.t + F.clock; let n = 0; const t0 = performance.now();
  for (let i = 0; i < 6000; i++) { const now = now0 + i / 60; if (i % 8 === 0) for (const o of F.g.pose.others) o.at = now; F.ties.see(now, () => null, () => false); if (i % 4 === 0) { F.ties.look(now); F.ties.clock(now * 1000, now); } for (const w of v) { F.ties.place(w); F.ties.of(w, now); n++; } } const ms = (performance.now() - t0) / 6000; assert.ok(ms < 0.15, ms.toFixed(4) + ' ms a picture');
});
