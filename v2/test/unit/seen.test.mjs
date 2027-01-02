// Everybody the camera sees has a mark (SPEC 13.10): a thin one round the body, from the first look on, until nobody stands there; with the name where the game is sure who it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Seen } from '../../src/render/seen.js';
import { signOf } from '../../src/client/named.js';
import { undress } from '../../src/client/dress.js';
import { Lock } from '../../src/render/lock.js';
import { Who } from '../../src/client/stands.js';
import { Cloth, readCloth, NUMS } from '../../src/client/outfit.js';
import { G } from '../../src/core/state.js';
import { View } from '../../src/core/view.js';
import { Calm } from '../../src/core/calm.js';

const W = 844, H = 390, FOV = 60, F = 1 / Math.tan((FOV / 2) * Math.PI / 180), P0 = F / (W / H), PX = 0.5 * H * F, DEG = Math.PI / 180;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);
function camera(yaw = 0) { const r = yaw * DEG, c = Math.cos(r), s = Math.sin(r), P = new Array(16).fill(0); P[0] = P0; P[5] = F; P[10] = -1; P[11] = -1; P[14] = -0.2; return { projectionMatrix: { elements: P }, matrixWorld: { elements: [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 1.6, 0, 1] } }; }
function project(cam, x, y, z) { const M = cam.matrixWorld.elements, dx = x - M[12], dy = y - M[13], dz = z - M[14], cx = M[0] * dx + M[1] * dy + M[2] * dz, cy = M[4] * dx + M[5] * dy + M[6] * dz, cz = M[8] * dx + M[9] * dy + M[10] * dz; return { x: (cx * P0 / -cz * 0.5 + 0.5) * W, y: (0.5 - cy * F / -cz * 0.5) * H }; }

let R, now, born = 0, yaw = 0, over = 0.1;      // over: how much of somebody stands over the middle of the glass
/** Somebody the finder follows, `off` degrees of the world, d metres away: the fields of crowd.js. */
const track = (off, d, o = {}) => ({ on: true, id: 100 + ++born, born, yaw: off, pitch: -4, away: d, m: d, part: 0, at: now, miss: 0, late: false, keep: -9, who: null, asked: -9, dyes: 0, dye: new Float64Array(8), body: { x: 0, y: 0, w: 0, h: 0 }, ...o });
const stand = (o) => { const a = Math.tan((o.yaw - yaw) * DEG) * PX, h = 1.7 / o.away * PX, w = 0.55 / o.away * PX; o.body.w = w; o.body.h = h; o.body.x = W / 2 + a - w / 2; o.body.y = H / 2 - h * over; };
const person = (id, x, z, o = {}) => ({ id, name: id.toUpperCase(), bot: 0, alive: true, foe: true, team: 0, x, z, rx: x, rz: z, acc: 5, yaw: 0, ryaw: 0, top: -1, hp: 100, ...o });
function world(players, { fix = { acc: 5 }, mode = 'ffa', space = 'field' } = {}) {
  now = 1000; yaw = 0; View.w = W; View.h = H; R = { isAR: true, camera: camera() }; G.now = now; G.meId = 'me'; G.phase = 'play'; G.world = 'ar'; G.set = { mode, hit: 'both', space, world: 'ar' };
  G.self = { alive: true, x: 0, z: 0, target: null }; G.players = new Map(players.map((p) => [p.id, p]));
  G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, seen: false, box: null, found: null, others: [], fix, anchor: !fix, acc: fix ? fix.acc : 999 };
  Calm.force = false; Lock.init({ R }); Lock.id = Lock.out = Lock.maybe = null; Lock.k = 0; Lock.near = false; for (const m of Lock.marks) m.id = null; Object.assign(Lock.state(), { seenBox: null, box: null, has: false, liveAt: -9, no: 0 }); Who.clear(); Seen.clear(); undress(); Cloth.clear();
}
/** Play on: a look every `every` seconds shows everybody in G.pose.others (but those with blind: true). */
function run(secs, each = null, every = 0.2) {
  for (let i = 0, n = Math.round(secs * 60); i < n; i++) {
    now += 1 / 60; G.now = now; R.camera = camera(yaw); G.pose.yaw = G.pose.heading = yaw;
    for (const o of G.pose.others) { if (!o.blind && now - o.at >= every - 1e-6) { o.at = now; o.miss = 0; } o.late = now - o.at > Math.max(0.5, every * 1.8); stand(o); }
    Lock.update(1 / 60, now); Seen.update(1 / 60, now, R); if (each) each();
  }
}
const cloth = (top, legs) => { const px = new Uint8ClampedArray(192); for (let i = 0; i < 48; i++) { const c = i % 8 < 4 ? top : legs; for (let k = 0; k < 3; k++) px[i * 4 + k] = c[k]; px[i * 4 + 3] = 255; } return readCloth(px, true, new Float64Array(NUMS)); };
const WEARS = { b: cloth([176, 34, 38], [70, 86, 120]), c: cloth([42, 76, 168], [190, 170, 130]), d: cloth([225, 225, 222], [30, 30, 33]) };
const markOf = (o) => Seen.list.find((m) => m.on && m.o === o) || null, shown = () => Seen.list.filter((m) => m.on && m.k > 0.05);

test('whoever the finder has gets a mark round the body, from the first look on, which moves with them and with the phone in every frame', () => {
  world([person('b', 0, -6), person('c', 3, -6)]); const o = track(3, 6); G.pose.others.push(o); let first = null; run(0.5, () => { const m = markOf(o); if (first === null && m && m.k > 0.3) first = now - 1000; });
  assert.ok(first !== null && first < 0.12, 'there after ' + first); const m = markOf(o); assert.ok(m.k > 0.95, 'and then all of it');
  let off = 0; run(1, () => { o.yaw += 0.08; yaw += 0.2; stand(o); const at = project(R.camera, m.x, m.y, m.z); off = Math.max(off, Math.hypot(at.x - (o.body.x + o.body.w / 2), at.y - (o.body.y + o.body.h / 2))); });
  assert.ok(off < 12, `never further than ${off.toFixed(1)} px beside them, with the phone and them both moving`);
  assert.ok(m.h >= o.body.h && m.h < o.body.h + 40 && m.w >= o.body.w && m.w < o.body.w * 1.6 + 30, `round the body: ${m.w.toFixed(0)} x ${m.h.toFixed(0)} for ${o.body.w.toFixed(0)} x ${o.body.h.toFixed(0)}`);
  const far = track(-10, 90); G.pose.others.push(far); run(0.5); const f = markOf(far); assert.ok(f.w >= 18 && f.h >= 28, 'somebody far away is not smaller than the mark can be read');
});

test('a friend two metres away is taller than the picture: the mark stays on the glass, its name stands at its corner and never under the score', () => {
  world([person('b', 0, -2)], { fix: null, space: 'room' }); for (const off of [-16, 16]) for (const d of [1.6, 2.2, 3, 4.5]) for (const share of [0.1, 0.5, 0.8]) {
    over = share;    G.pose.others = [track(off, d)]; run(0.6); const o = G.pose.others[0], m = markOf(o), c = project(R.camera, m.x, m.y, m.z), n = project(R.camera, m.nx, m.ny, m.nz), top = c.y - m.h / 2, foot = c.y + m.h / 2, say = d + ' m: ';
    assert.ok(m.k > 0.9 && top > H * 0.12 && foot <= H - 6 && foot - top > Math.min(H * 0.45, o.body.h * 0.5), `${say}from ${top.toFixed(0)} to ${foot.toFixed(0)}`); near(c.x, o.body.x + o.body.w / 2, 1); assert.ok(n.y >= H * 0.2, say + 'the name at ' + n.y.toFixed(0));
    if (m.beside) { assert.equal(m.beside, off < 0 ? 1 : -1, 'towards the middle of the glass'); assert.ok(Math.abs(n.y - top) < 20, say + 'beside the corner'); near(n.x, c.x + m.beside * m.w / 2, 6); } else { near(n.x, c.x, 1); assert.ok(n.y < top && top - n.y < 20, say + 'over the mark'); }
  }
  over = 0.1;
  // I look at the sky: they are under the glass, and nothing clings to its edge
  const o = G.pose.others[0]; o.body.y = H + 30; for (let i = 0; i < 20; i++) { now += 1 / 60; G.now = now; o.at = now; Seen.update(1 / 60, now, R); } assert.ok(markOf(o).k < 0.05);
});

test('the first time it closes in on them, for a moment; found again a moment later it does not, and with reduced motion it only comes up', () => {
  const grown = (o) => { const a = []; run(0.5, () => { const m = markOf(o); if (m) a.push(m.w); }); return a[0] / a[a.length - 1]; };
  world([person('b', 0, -6), person('c', 3, -6)]); let o = track(3, 6); G.pose.others = [o]; assert.ok(grown(o) > 1.2, 'from outside onto the body');
  G.pose.others = []; run(1.2); assert.equal(shown().length, 0); o = track(3.5, 6); G.pose.others = [o]; near(grown(o), 1, 0.01, 'the same place a second later');
  G.pose.others = []; run(5); o = track(3.5, 6); G.pose.others = [o]; assert.ok(grown(o) > 1.2, 'much later: again');
  world([person('b', 0, -6), person('c', 3, -6)]); Calm.force = true; o = track(3, 6); G.pose.others = [o]; near(grown(o), 1, 0.01, 'reduced motion'); Calm.force = false;
});

test('nobody stands there any more: it is gone 0.8 s after the look that should have shown them; one look that misses them does not make it blink', () => {
  world([person('b', 0, -6), person('c', 3, -6)]); const o = track(3, 6); G.pose.others.push(o); run(1); const m = markOf(o);
  o.blind = true; o.miss = 1; let low = 1, t0 = now; run(0.3, () => { low = Math.min(low, m.k); }); assert.ok(low > 0.9, 'one look missed them'); o.blind = false; o.miss = 0; o.at = now; run(0.5); assert.ok(m.k > 0.95 && m.on && m.o === o);
  // two looks end the track (crowd.js): the mark waits where they stood, and whoever is found there again has it on, without a jump
  o.blind = true; o.miss = 1; t0 = now; run(0.2); o.on = false; G.pose.others = []; let gone = null; run(1, () => { if (gone === null && !(m.on && m.k > 0.02)) gone = now - t0; }); assert.ok(gone !== null && gone <= 0.82 && gone > 0.4, `gone after ${gone} s`);
  const p = track(3, 6); G.pose.others = [p]; run(1); const was = markOf(p); p.on = false; G.pose.others = []; run(0.25); const q = track(3.6, 6.1); G.pose.others = [q]; low = 1; run(0.5, () => { low = Math.min(low, was.k); }); assert.equal(markOf(q), was, 'the same mark goes on'); assert.ok(low > 0.9, 'no blink: ' + low);
  // the phone is turned meanwhile: it stays where they stood in the world
  const r = track(0, 6); G.pose.others = [r]; run(1); const e = markOf(r); r.on = false; G.pose.others = []; run(0.3, () => { yaw += 0.5; }); const at = project(R.camera, e.x, e.y, e.z); near(at.x, W / 2 - Math.tan((yaw - 0.5) * DEG) * PX, 1, 'it does not swim with the phone');
});

test('a duel: there is only one it can be, so the mark has their name and colour at once', () => {
  world([person('b', 0, -6)], { fix: null, space: 'room' }); const o = track(20, 3); G.pose.others.push(o); run(0.3); const m = markOf(o); assert.equal(m.who, 'b'); assert.equal(m.side, 1); assert.ok(m.nk > 0.8, 'the name stands there');
  // somebody else walks in: the name stays with whoever had it, and never stands twice
  const p = track(-15, 4); G.pose.others.push(p); let twice = 0; run(1, () => { if (Seen.list.filter((q) => q.on && q.who === 'b').length !== 1) twice++; }); assert.equal(twice, 0); assert.equal(markOf(o).who, 'b'); assert.equal(markOf(p).who, null);
});

test('three friends: with positions that tell them apart the names stand there, without them none does; the name goes with the number, and a new number asks anew', () => {
  world([person('b', 0, -40), person('c', 40, -40), person('d', -40, -40)]); const o = track(0, 40), p = track(45, 56); G.pose.others.push(o, p); run(0.6); assert.equal(markOf(o).who, 'b'); assert.equal(markOf(p).who, 'c'); assert.equal(markOf(o).side, 1);
  world([person('b', 0, 0, { acc: null }), person('c', 0, 0, { acc: null })], { fix: null, space: 'room' }); const q = track(5, 3); G.pose.others.push(q); run(0.6); const m = markOf(q); assert.equal(m.who, null, 'nobody can tell'); assert.equal(m.side, 1, 'but it is an opponent, whoever it is');
  Who.remember('c', q, q.yaw, q.away, now, 0); run(0.3); assert.equal(m.who, null, 'I have had them in my sights: the plate says it there, and that came of the clothes as well, which nobody has shown me'); assert.equal(m.side, 1);
  for (const id of ['b', 'c', 'd']) { const k = track(0, 3); for (let i = 0; i < 4; i++) Cloth.look(k.id, WEARS[id], true, now - 3 + i * 0.2); Cloth.call(k.id, id, now - 2); } for (let i = 0; i < 4; i++) Cloth.look(q.id, WEARS.c, true, now - 0.6 + i * 0.2); run(0.3); assert.equal(m.who, 'c', 'a roll call has shown him'); run(2); assert.equal(m.who, 'c');
  Cloth.clear(); q.id += 1000; Who.state().side.clear(); Who.state().seen.clear(); run(0.3); assert.equal(m.who, null, 'the finder does not know any more whether it is the same one');
  Who.remember('c', q, q.yaw, q.away, now, 1); run(0.3); assert.equal(m.who, null, 'a name that was a guess is none');
});

test('team-mates and opponents are told apart where that is known, and a stranger is neither', () => {
  const set = { mode: 'team' }, me = { team: 1 }; world([person('b', 0, -40, { team: 2 }), person('c', 40, -40, { team: 1, foe: false }), person('d', -40, -40, { team: 2 })], set);
  const o = track(0, 40), p = track(45, 56); G.pose.others.push(o, p); run(0.6); assert.deepEqual([markOf(o).side, markOf(p).side], [1, -1]); assert.equal(markOf(p).like.id, 'c');
  world([person('b', 0, 0, { team: 2, acc: null }), person('c', 0, 0, { team: 1, foe: false, acc: null }), person('d', 0, 0, { team: 2, acc: null })], { ...set, fix: null, space: 'room' }); const q = track(5, 3); G.pose.others.push(q); run(0.6); assert.equal(markOf(q).side, 0, 'nobody knows: neutral'); assert.ok(markOf(q).k > 0.9, 'and still marked');
  world([person('b', 0, -60), person('c', 30, -60)]); const s = track(-60, 9); yaw = -60; G.pose.others.push(s); run(0.6); assert.equal(markOf(s).side, 0, 'a passer-by, where no phone of ours is'); assert.equal(markOf(s).who, null); void me;
});

test('whoever is out has their own sign and no mark, from the first frame on; nor has anybody else while it is most likely them', () => {
  world([person('b', 0, -40, { alive: false, diedAt: 995 }), person('c', 40, -40)]); const o = track(0, 40); G.pose.others.push(o); let most = 0; run(1, () => { for (const m of Seen.list) if (m.on && m.o === o) most = Math.max(most, m.k); }); assert.ok(most < 0.02, 'never: ' + most);
  world([person('b', 0, -40), person('c', 40, -40)]); const p = track(0, 40); G.pose.others.push(p); run(1); const m = markOf(p); assert.ok(m.k > 0.9); G.players.get('b').alive = false; G.players.get('b').diedAt = now; run(0.25); assert.ok(m.k < 0.05, 'tagged: it goes at once, ' + m.k);
  world([person('b', 0, 0, { alive: false, acc: null, diedAt: 995 })], { fix: null, space: 'room' }); G.pose.others.push(track(4, 3)); run(0.6); assert.equal(shown().length, 0, 'the only friend is out');
  // the mark had their name when they were tagged, and the finder follows them on: it is them, wherever the phones put them now
  world([person('b', 0, -40), person('c', 40, -40)]); const g = track(0, 40); G.pose.others.push(g); run(1); assert.equal(markOf(g).who, 'b'); Object.assign(G.players.get('b'), { alive: false, diedAt: now, x: 60, rx: 60 }); Object.assign(G.players.get('c'), { x: 0, rx: 0 }); run(0.5); assert.ok(markOf(g).k < 0.05); G.players.get('b').alive = true; run(0.3); assert.ok(markOf(g).k > 0.9, 'back in');
  // nothing tells who it is: with one of two out nobody has a mark; with one of five out everybody has one, but it does not say "opponent" as long as it may be the one who is out
  const nowhere = (id, o = {}) => person(id, 0, 0, { acc: null, ...o }), room = { fix: null, space: 'room' }; world([nowhere('b', { alive: false, diedAt: 995 }), nowhere('c')], room); G.pose.others.push(track(-9, 3), track(9, 4)); run(0.6); assert.equal(shown().length, 0);
  world([nowhere('b', { alive: false, diedAt: 995 }), ...['c', 'd', 'e', 'f'].map((id) => nowhere(id))], room); const q = track(-9, 3); G.pose.others.push(q); run(0.6); assert.ok(markOf(q).k > 0.9); assert.equal(markOf(q).side, 0); G.players.get('b').alive = true; run(0.3); assert.equal(markOf(q).side, 1, 'back in: whoever it is, an opponent');
});

test('the lock has somebody: its plate says all of it, and the mark makes way; it comes back when the lock lets go, without closing in again', () => {
  world([person('b', 0, -6), person('c', 20, -6)], { fix: null }); const o = track(0, 6), p = track(25, 6); G.pose.others.push(o, p); run(0.5); assert.ok(markOf(o).k > 0.9);
  const aimed = () => { G.pose.seen = true; G.pose.box = { x: o.body.x, y: o.body.y, w: o.body.w, h: o.body.h, body: o.body, id: o.id, at: o.at, yaw: 0, away: 6, m: 6, part: 0, score: 0.8 }; G.self.target = { id: 'b', dist: 6, zone: 'body', vague: false }; };
  aimed(); run(0.5, aimed); assert.ok(Lock.id === 'b' && Lock.k > 0.9, 'the lock has them'); assert.ok(markOf(o).k < 0.05, 'the mark makes way'); assert.ok(markOf(p).k > 0.9, 'the other one keeps theirs'); assert.notEqual(markOf(p).who, 'b');
  G.pose.seen = false; G.pose.box = null; G.self.target = null; o.yaw = 9; let big = 0; run(0.8, () => { big = Math.max(big, markOf(o).w / o.body.w); }); assert.ok(markOf(o).k > 0.9, 'let go: there again'); assert.ok(big < 1.7, 'no second motion');
  // the plate says somebody else's name by mistake: the mark with that name stays, for there is no plate there, but the name does not stand twice
  world([person('b', 0, -40), person('c', 40, -40), person('d', -40, -40)]); const a = track(0, 40), c = track(45, 56); yaw = 20; G.pose.others.push(a, c); run(0.6); assert.equal(markOf(a).who, 'b'); assert.equal(markOf(c).who, 'c'); const wrong = () => { G.pose.seen = true; G.pose.box = { x: a.body.x, y: a.body.y, w: a.body.w, h: a.body.h, body: a.body, id: a.id, at: a.at, yaw: 0, away: 40, m: 40, part: 0, score: 0.8 }; G.self.target = { id: 'c', dist: 40, zone: 'body', vague: false }; };
  yaw = 0; run(0.5, wrong); assert.equal(Lock.id, 'c'); assert.ok(markOf(a).k < 0.05, 'here is the plate'); assert.ok(markOf(c).k > 0.9, 'here is none'); assert.ok(markOf(c).nk < 0.05, 'one name, one place');
  // he walked from here to under my dot: what is left of his mark here goes at once
  world([person('b', 0, -6)], { fix: null }); const l = track(14, 5); G.pose.others.push(l); run(0.6); const left = markOf(l); assert.ok(left.k > 0.9); l.blind = true; l.miss = 1; const n = track(0, 5); G.pose.others.push(n); const at = () => { G.pose.seen = true; G.pose.box = { x: n.body.x, y: n.body.y, w: n.body.w, h: n.body.h, body: n.body, id: n.id, at: n.at, yaw: 0, away: 5, m: 5, part: 0, score: 0.8 }; G.self.target = { id: 'b', dist: 5, zone: 'body', vague: false }; }; stand(n); run(0.25, at); assert.ok(left.k < 0.1, 'left: ' + left.k);
});

test('the lock has a friend who runs, and a look has taken him for somebody new a step behind him: when the next look shows nobody there, that mark goes at once; whoever has been standing there for a while does not blink', () => {
  const go = (named) => {
    world([person('b', 0, -6), person('c', 1, -6)], { fix: null, space: 'room' }); const o = track(0, 6, { since: 990 }), p = track(18, 6, { since: 990 }); G.pose.others.push(o, p);
    const aimed = () => { G.pose.seen = true; G.pose.box = { x: o.body.x, y: o.body.y, w: o.body.w, h: o.body.h, body: o.body, id: o.id, at: o.at, yaw: 0, away: 6, m: 6, part: 0, score: 0.8 }; G.self.target = { id: 'b', dist: 6, zone: 'body', vague: false }; };
    stand(o); aimed(); run(1, aimed); assert.ok(Lock.id === 'b' && Lock.k > 0.9); return { o, p, aimed, named };
  };
  const a = go(), ghost = track(-10, 6, { since: now }); G.pose.others.push(ghost); run(0.15, a.aimed); const m = markOf(ghost); assert.ok(m && m.who === null && m.k > 0.4, 'one look has shown somebody: ' + m.k); ghost.blind = true; ghost.miss = 1; run(0.15, a.aimed); assert.ok(m.k < 0.1, 'and the next one nobody: ' + m.k);
  const q = markOf(a.p); assert.equal(q.who, null); a.p.blind = true; a.p.miss = 1; let low = 1; run(0.3, () => { a.aimed(); low = Math.min(low, q.k); }); assert.ok(low > 0.9, 'one look missed somebody who stands there: ' + low);
  // the name that stood on it is gone to whoever has the plate now: it was the same friend
  const b = go(), left = track(-12, 6, { since: 990 }); G.pose.others.push(left); run(0.3, b.aimed); const l = markOf(left); l.who = 'c'; l.nk = 1; run(0.3, b.aimed); assert.equal(l.who, null); assert.ok(l.k > 0.9, 'as long as the looks show somebody there'); left.blind = true; left.miss = 1; run(0.15, b.aimed); assert.ok(l.k < 0.1, 'left behind: ' + l.k);
});

test('I turn away and come back: whoever could not have been seen meanwhile still has their mark, and a look that does not find them there takes it away at once', () => {
  world([person('b', 0, -6), person('c', 3, -6)]); const o = track(3, 6); G.pose.others.push(o); run(1); const m = markOf(o); o.blind = true; run(0.15, () => { yaw += 7; }); run(1.2); yaw = 0; run(1 / 60); assert.ok(m.on && m.o === o && m.k > 0.4, 'there in the first frame: ' + m.k); o.blind = false; run(0.3); assert.ok(m.k > 0.95);
  o.blind = true; run(0.15, () => { yaw += 7; }); run(1.2); yaw = 0; run(0.1); o.miss = 1; run(0.35); assert.ok(m.k < 0.05, 'they have walked on');
});

test('before "Go" there are marks and no names; outside a match, on the range and with nobody to see there is nothing', () => {
  world([person('b', 0, -6)], { fix: null }); G.phase = 'countdown'; const o = track(5, 5); G.pose.others.push(o); run(0.5); assert.ok(markOf(o).k > 0.9); assert.ok(markOf(o).nk < 0.02, 'no name yet'); G.phase = 'play'; run(0.3); assert.ok(markOf(o).nk > 0.8);
  G.phase = 'end'; run(0.3); assert.equal(shown().length, 0); G.phase = 'play'; R.isAR = false; run(0.3); assert.equal(shown().length, 0); R.isAR = true; G.pose.others = null; Seen.update(1 / 60, now, R); Seen.update(1 / 60, now, null);
  // alone with bots, or the friends have left: whoever walks by is nobody's business; and while I am out the picture is quiet
  for (const folk of [[], [person('b', 0, -6, { bot: 2 })], [person('b', 0, -6, { away: true })]]) { world(folk); G.pose.others.push(track(5, 5)); let most = 0; run(0.5, () => { for (const m of Seen.list) most = Math.max(most, m.k); }); assert.equal(most, 0); }
  world([person('b', 0, -6)]); G.pose.others.push(track(5, 5)); run(0.5); assert.equal(shown().length, 1); G.self.alive = false; run(0.3); assert.equal(shown().length, 0); G.self.alive = true; run(0.3); assert.equal(shown().length, 1);
});

test('six at once, the same six objects all the time, and next to no work', () => {
  const folk = Array.from({ length: 7 }, (_, i) => person('p' + i, -18 + i * 6, -40)); world(folk); for (let i = 0; i < 6; i++) G.pose.others.push(track(-25 + i * 9, 40)); const list = Seen.list, had = list.slice(); run(1); assert.equal(shown().length, 6); assert.ok(list === Seen.list && had.every((m, i) => m === list[i]) && list.length === 6);
  const t0 = process.cpuUsage(); run(20); const ms = process.cpuUsage(t0).user / 1000 / 1200; assert.ok(ms < 1, ms.toFixed(3) + ' ms a frame, with the lock, seven players and six people in the picture');
  const out = {}; assert.equal(signOf(G.pose.others[0], out), out, 'one object');
});
