// Bots in a match of friends stay where somebody's phone sees them (SPEC 18.3, "Friends: where a bot is in reach"): every phone finds the places round its own player, a guest says three of
// them a second, the host's bots go by them. Two people with real rooms and lines of their own: test/unit/friendmatch.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { friendMatch, watch, moved, YARD, CORNER, LIVING, KITCHEN, PANTRY } from './friendmatch.mjs';
import { packPose, openPose } from '../../src/net/lean.js';
import { makeSeats, leastOf } from '../../src/room/seats.js';
import { makePosts } from '../../src/host/posts.js';
import { SPACES } from '../../src/core/const.js';

const at = (x, z, boxes, more = {}) => ({ x, z, boxes, ...more }), LEAST = { room: 1.875, yard: 3.5, field: 3.5 }, pack = (m) => JSON.stringify(packPose(m));
const YARDS = () => [at(0, 0, YARD), at(6.5, -4.5, moved(YARD, 2.5, -1.5), { off: 7 })], HOMES = () => [at(0, 0, LIVING), at(24, 6, moved(LIVING, 24, 6), { off: 5 })];
const play = async (o) => (await friendMatch(o)).start(), pairs = (s) => { const l = []; for (let i = 0; i < s.length; i += 2) l.push({ x: s[i], z: s[i + 1] }); return l; };

// ---------- the phone ----------
test('a phone finds places where it sees a bot stand: not behind the wall, not where it has never looked, none nearer than the sheet says; and it says three of them a second and nothing else', async () => {
  for (const [space, people] of [['yard', YARDS], ['room', HOMES]]) {
    const T = await play({ space, bots: 0, people: people() }), P = T.people[1]; await T.run(12); T.sent.length = 0; const from = T.H.now; await T.run(20);
    assert.ok(T.sent.length >= 18 && T.sent.length <= 21, T.sent.length + ' messages in 20 s'); let far = 0, n = 0; const looked = new Set();
    for (const { s } of T.sent) { assert.ok(Array.isArray(s) && s.length <= 6 && s.length % 2 === 0, JSON.stringify(s)); for (const v of s) assert.equal(v, Math.round(v * 10) / 10); for (const q of pairs(s)) { n++; const d = Math.hypot(q.x - P.x, q.z - P.z); assert.ok(d >= LEAST[space] && d <= T.SPACES[space].far + 1, 'at ' + d); if (P.true(q) < 0.3) far++; looked.add(Math.round((Math.atan2(q.x - P.x, P.z - q.z) * 180 / Math.PI + 360) / 40) % 9); } }
    assert.ok(n > 40, n + ' places'); assert.ok(far <= n * 0.03, far + ' of ' + n + ' were behind something'); assert.ok(looked.size >= 3, 'all on one side'); assert.ok(from < T.H.now);
  }
});
test('it searches a little at a time, and not at all while nothing is known of the room; when it knows nothing any more it says so once', async () => {
  const T = await play({ space: 'yard', bots: 0, people: YARDS() }), P = T.people[1], S = P.room.seats; await T.run(8); const ms = []; for (let i = 0; i < 400; i++) { T.clock.t += 1 / 15; const t = performance.now(); S.tick(T.clock.t, T.SPACES.yard); S.words(T.clock.t); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b); assert.ok(ms[380] < 1, 'ms at most: ' + ms[380].toFixed(2)); await T.run(3); T.sent.length = 0; P.G.cfg.cover = false; await T.run(6); assert.deepEqual(T.sent.map((m) => m.s), [[]]);
  const U = await play({ space: 'yard', bots: 0, people: [at(0, 0, YARD), at(6.5, -4.5, YARD, { cover: false })] }); await U.run(10); assert.equal(U.sent.length, 0, 'a phone without real cover says nothing');
});

/** A room as numbers, for the search alone. open(deg): metres one can stand to on that side, undefined where the camera never looked; low(deg): [front, far edge] of something low there. */
const FIRST = leastOf(SPACES.room) + 0.15, chance = (v) => () => (v = v * 16807 % 2147483647) / 2147483647;
function searcher(o) {
  const me = { x: 0, z: 0, yaw: 0, ...o.me }, deg = (x, z) => Math.round((Math.atan2(x - me.x, me.z - z) * 180 / Math.PI + 360) % 360) % 360, no = { x: 0, z: 0 };
  const R = { mapped: true, beyond: (x, z) => o.open(deg(x, z)) !== undefined, meets: () => true, share: () => 1, aside: () => 0, stand: () => false,
    along(ux, uz, max, out) { const d = deg(me.x + ux, me.z + uz), l = o.low && o.low(d); out[2] = Math.min(max, o.open(d)); out[0] = l ? Math.min(out[2], l[0]) : out[2]; out[1] = l ? l[1] : Infinity; return out; }, ...(o.room ? o.room(deg) : {}) };
  const S = makeSeats(R, () => me, chance(o.seed || 5)); let t = 50; return { me, S, deg, run(secs, space = 'yard', f) { for (let i = 0; i < secs * 15; i++) { t += 1 / 15; S.tick(t, SPACES[space]); if (f) f(S.words(t)); } return S.list(t).map((q) => ({ deg: deg(q.x, q.z), d: Math.hypot(q.x - me.x, q.z - me.z) })); }, far: (x, z) => Math.hypot(x - me.x, z - me.z) };
}
test('a small room is found to be one by whoever has looked round only a part of it, on whatever side: with Yard picked his phone has places too', () => {
  for (const wide of [75, 120, 180, 240, 300, 360]) for (let from = 0; from < 360; from += 15) { const T = searcher({ open: (d) => ((d - from + 360) % 360 < wide ? 2.7 : undefined) }), l = T.run(2.5); assert.ok(l.length > 0, `he has seen ${wide} degrees from ${from} on`); for (const q of l) assert.ok(q.d < leastOf(SPACES.yard), 'at ' + q.d); }
});
test('a yard stays one while the camera has seen no more of it than its shed, and one that is small all round is not', () => {
  const T = searcher({ open: (d) => (T && T.wide ? 7.5 : d < 60 ? 5 : undefined) }); T.run(3); T.wide = true; let l = T.run(5); assert.ok(l.length >= 4 && l.every((q) => q.d >= leastOf(SPACES.yard)), JSON.stringify(l)); const U = searcher({ open: () => 6 }); l = U.run(3); assert.ok(l.every((q) => q.d < 6) && l.some((q) => q.d < leastOf(SPACES.yard)));
});
test('the places tell no distance to a wall: they stand on fixed steps of a metre, whatever is there, and a nearer one than need be says nothing', () => {
  const step = (d) => Math.abs(d - FIRST - Math.round(d - FIRST)), at = (open, low, seed) => { const T = searcher({ open: () => open, low: low && (() => low), seed }), all = new Set(); for (const q of T.run(3, 'room')) { assert.ok(step(q.d) < 1e-6, 'at ' + q.d); assert.ok(low ? q.d < open : q.d <= open - 0.34 || q.d - FIRST < 1e-6, q.d + ' of ' + open); all.add(q.deg + ' ' + q.d.toFixed(2)); } return [...all].sort().join(); };
  for (let k = 0; k < 3; k++) for (const [a, b] of [[2.4, 3.3], [3.45, 4.3], [4.4, 5.3]]) assert.equal(at(a, null, 5 + k), at(b, null, 5 + k), `a wall at ${a} or at ${b} metres`); assert.equal(at(6, [2.1, 2.7], 9), at(6, [2.3, 3.5], 9), 'where a sofa ends');
  const near = [1, 2, 3, 4].map((k) => { const T = searcher({ open: () => 12, seed: k }); return T.run(3, 'room').filter((q) => q.d < 3.1).length; }); assert.ok(near.some((n) => n > 0), 'on open ground some are near as well: ' + near);
  const T = searcher({ open: () => 4.4 }), said = new Map(); T.run(60, 'room', (w) => { for (const q of pairs(w || [])) { const b = T.deg(q.x, q.z), k = Math.round(b / 15) % 24; said.set(k, new Set([...(said.get(k) || []), Math.round(T.far(q.x, q.z) - FIRST)])); } }); assert.ok(said.size >= 6); for (const [b, l] of said) assert.equal(l.size, 1, 'asked for a minute on one spot, side ' + b + ' says the same: ' + [...l]);
});
test('the same from real looks at a kitchen: every distance the guest says is one of the steps', async () => {
  for (const [x, z] of [[24, 6], [24.7, 6.5], [23.4, 5.2]]) { const T = await play({ space: 'yard', bots: 0, seed: 'p' + x, people: [at(0, 0, YARD), at(x, z, moved(KITCHEN, 24, 6), { off: 5 })] }); await T.run(25); let n = 0; for (const { s } of T.sent) for (const q of pairs(s)) { const d = Math.hypot(q.x - x, q.z - z), k = Math.round(d - FIRST); n++; assert.ok(k >= 0 && Math.abs(d - FIRST - k) < 0.075, 'at ' + d.toFixed(2)); } assert.ok(n > 10, n + ' places'); }
});
test('not where he would not be seen, not half in a wall, not where a look says "nearer than that", not in a thing: one no is enough', () => {
  const east = (deg) => (x, z) => { const d = deg(x, z); return d > 5 && d < 175; }, cases = { meets: (D) => ({ meets: (x, z) => !east(D)(x, z) }), share: (D) => ({ share: (q) => (east(D)(q.x, q.z) ? 0.3 : 1) }), aside: (D) => ({ aside: (x, z) => (east(D)(x, z) ? 0.4 : 0) }), stand: (D) => ({ stand: (x, z, o) => { if (!east(D)(x, z)) return false; o[0] = x * 0.6; o[1] = z * 0.6; return true; } }), beyond: (D) => ({ beyond: (x, z) => !east(D)(x, z) }) };
  for (const [name, room] of Object.entries(cases)) { const l = searcher({ open: () => 12, room }).run(3); assert.ok(l.length >= 3, name); assert.ok(l.every((q) => q.deg <= 5 || q.deg >= 175), name + ': ' + l.map((q) => q.deg)); }
});

// ---------- the host takes it for what it is: words of a stranger ----------
test('what a guest says is checked like everything: three places, numbers, in the play circle, near him and not on him; junk is nothing', async () => {
  const T = await play({ space: 'yard', bots: 1, people: [at(0, 0, YARD, { cover: false }), at(6, 0, YARD, { cover: false })] }), P = T.api.posts, g = T.who(1), say = (seats) => T.Host.onMessage('g1', { t: 'in', x: 6, z: 0, yaw: 0, pitch: 0, w: 'pulse', fix: true, acc: 5, seats });
  const has = () => (P.of(g) || []).map((s) => [s.x, s.z]); assert.deepEqual(has(), []); say([12, 0, 6, -8]); assert.deepEqual(has(), [[12, 0], [6, -8]]); say([]); assert.deepEqual(has(), []);
  for (const junk of [null, 'x', 7, {}, { length: 2, 0: 12, 1: 0 }, [1], [12, 0, 3], ['12', 0], [NaN, 0], [Infinity, 1], [12, null], [[12], 0], [12, 0, 6, -8, 0, 8, 6, 8], [60, 0], [6, 200], [1e9, 1e9], [-20, 0], [7, 0], [6, 0], JSON.parse('{"__proto__":[12,0]}')]) { say(junk); assert.deepEqual(has(), [], JSON.stringify(junk)); }
  say([12, 0, 200, 0, 6.5, 0]); assert.deepEqual(has(), [[12, 0]], 'the good one of three'); await T.run(3); assert.equal(has().length, 1, 'one that is lost on the way does no harm'); await T.run(2); assert.deepEqual(has(), [], 'nobody has said it for a while');
  for (let i = 0; i < 40; i++) say([6 + 6 * Math.sin(i), 6 * Math.cos(i), 6 - 7 * Math.sin(i), 7 * Math.cos(i)]); assert.ok(has().length <= 8, has().length + ' kept'); T.Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', seats: [0, -8] }); assert.equal(P.of(T.who(0)), null, 'the host asks his own room');
});
test('the message stays small, also in the short form', () => { const m = { t: 'in', x: 1.23, z: 4.56, yaw: 12.3, pitch: -4, w: 'pulse', ads: false, fix: true, acc: 5, seen: null }; const more = pack({ ...m, seats: [-12.3, 14.5, 10.2, -11.8, 3.4, -9.9] }).length - pack(m).length; assert.ok(more <= 60, more + ' characters'); for (const seats of [[-12.3, 14.5, 10.2, -11.8, 3.4, -9.9], []]) assert.deepEqual(openPose(JSON.parse(pack({ ...m, seats }))), { ...m, seats }); });


// ---------- the host's desk (posts.js) ----------
/** The host's desk alone: people and bots as numbers. P.q('g', x, z, yaw) a person, P.b('b', x, z) a bot, hide('b', 'g') whom a phone cannot see, say('g', [x, z, ...]) what a phone says; go(s) lets time pass. */
function desk(space = 'yard', o = {}) {
  const H = { world: 'ar', phase: 'play', now: 100, centre: { x: 0, z: 0 }, players: new Map() }, hid = new Set(), P = makePosts({ H, alone: () => false, eyes: () => o.eyes || null, space: () => SPACES[space], apart: (b, q) => hid.has(b.id + ' ' + q.id), selfId: () => 'host', rng: () => 0.5 });
  const put = (id, x, z, more) => { const p = { id, x, z, yaw: 0, alive: true, away: false, team: null, d: 0, posts: null, shade: null, as: null, close: -99, ...more }; H.players.set(id, p); return p; }, words = new Map();
  const D = { H, P, q: (id, x, z, yaw = 0, more = {}) => put(id, x, z, { yaw, ...more }), b: (id, x, z, more = {}) => put(id, x, z, { bot: true, ...more }), hide: (b, q) => hid.add(b + ' ' + q), show: (b, q) => hid.delete(b + ' ' + q), say: (id, s) => { words.set(id, s); D.go(0.1); }, go(secs) { for (let i = 0; i < Math.max(1, secs * 10); i++) { H.now += 0.1; for (const [id, s] of words) P.hear(H.players.get(id), s); P.tick(); } } }; return D;
}
const spot = (s) => (s ? [Math.round(s.x * 10) / 10, Math.round(s.z * 10) / 10] : null), gone = { bot: true, id: 'new', alive: false, x: NaN, z: NaN, d: 0, team: null };
test('a bot comes to a free place: not outside the match, not onto somebody, not where a bot stands, not where he is known to be behind something, not into a picture', () => {
  const D = desk(), P = D.P, g = D.q('g', 40, 0, 270); D.say('g', [48, 0, 40, 8]); assert.deepEqual(P.of(g).map(spot), [[40, 8]], '48 m from the middle is outside'); assert.deepEqual(spot(P.pick(gone, g)), [40, 8]);
  const a = desk(), h = a.q('g', 0, 0, 180); a.say('g', [6, -6, -6, -6]); a.b('b1', 6, -6); for (let i = 0; i < 3; i++) assert.deepEqual(spot(a.P.pick(gone, h)), [-6, -6], 'one place, one bot'); a.b('b2', -5, -6); assert.equal(a.P.pick(gone, h), null, 'both are taken'); a.H.players.delete('b2'); a.q('f', -6, -3, 180); a.go(0.1); assert.equal(a.P.pick(gone, h), null, 'somebody stands three metres from it'); assert.ok(!a.P.come(gone).at || Math.hypot(a.P.come(gone).at.x + 6, a.P.come(gone).at.z + 3) >= 3.5);
  const c = desk(), k = c.q('g', 0, 0, 180); c.say('g', [0, -9, 8, 0]); c.b('b1', 0.2, -6); c.hide('b1', 'g'); c.go(0.2); assert.deepEqual(spot(c.P.pick(gone, k)), [8, 0], 'a bot six metres off on that side is hidden: nine metres is behind it too'); k.yaw = 90; c.go(0.1); assert.equal(c.P.pick(gone, k), null, 'and the other one is before his eyes');
});
test('with a choice he comes where he is in reach of both, a boss farther off than others, one who was out not where he fell', () => {
  const D = desk(), g = D.q('g', 0, 0, 180); D.q('h', 0, -14, 0); D.b('w', 4, -8); D.say('h', [0, -22]); D.say('g', [6, -5, -6, -5]); D.hide('w', 'h'); D.b('x', 6, 0.6); D.b('y', -6, 0.6); D.go(0.3); D.H.players.delete('w'); const at = () => spot(D.P.pick(gone, g)); assert.ok(D.P.behind(D.H.players.get('h'), 6, -5) && !D.P.behind(D.H.players.get('h'), -6, -5)); assert.deepEqual(at(), [-6, -5]);
  const E = desk(), k = E.q('g', 0, 0, 180); E.say('g', [4, -4, -8, -8]); assert.deepEqual(spot(E.P.pick(gone, k)), spot(E.P.pick(gone, k))); assert.deepEqual(spot(E.P.pick({ ...gone, boss: true }, k)), [-8, -8]); E.say('g', [4, -4, -2, -4.6]); E.go(4); assert.deepEqual(spot(E.P.pick({ ...gone, boss: true }, k)), [4, -4], 'the farther one again'); for (const [x, to] of [[5, -6], [-5, 6]]) { const F = desk(), n = F.q('g', 0, 0, 180); F.say('g', [6, -5, -6, -5]); assert.deepEqual(spot(F.P.pick({ ...gone, x, z: -4, d: 1 }, n, true)), [to, -5], 'he fell at ' + x); }
});
test('all of them before his eyes: he comes in beside the picture, and not there either where a wall is known; nobody comes nearer than allowed, in a small room that is less', () => {
  const D = desk(), g = D.q('g', 0, 0, 0); D.say('g', [0, -8, 2, -7]); let c = D.P.come(gone); assert.equal(D.P.pick(gone, g), null); assert.equal(c.hub, g); assert.ok(c.at, 'come() asks beside too'); assert.ok(c.at.x > 0, 'on the side of the place'); assert.ok(Math.abs(Math.hypot(c.at.x, c.at.z) - 7.3) < 0.8);
  D.b('b1', 4.6, -2.6); D.hide('b1', 'g'); D.go(0.2); c = D.P.come(gone); assert.ok(!c.at || c.at.x < 0, 'behind the wall on the right: ' + spot(c.at)); D.b('b2', -4.6, -2.6); D.hide('b2', 'g'); D.go(0.2); assert.equal(D.P.beside(gone, g), null, 'a wall on both sides'); assert.equal(D.P.come(gone).at, null); const O = desk(), o = O.q('g', 42, 0, 0); O.say('g', [44, -7.5]); assert.ok(O.P.beside(gone, o).x < 42, 'on the right it is outside the match');
  const Y = desk('yard'), y = Y.q('g', 0, 0, 180); assert.equal(Y.P.least(y), 3.5); Y.say('g', [0, -6]); assert.equal(Y.P.least(y), 3.5); Y.say('g', [0, -2.1]); assert.equal(Y.P.least(y), 1.875, 'his phone says places as near as in a room'); Y.go(4); assert.deepEqual(spot(Y.P.pick(gone, y)), [0, -2.1]); Y.say('g', [0, -6]); Y.go(15); assert.equal(Y.P.least(y), 3.5, 'and no longer');
});
test('he comes to somebody he can fight: not to his own side, to the living before the dead, to whom has the fewest bots', () => {
  const D = desk(), g = D.q('g', 0, 0, 180, { team: 'cy' }), h = D.q('h', 30, 0, 180, { team: 'mg' }); D.say('g', [0, -8]); D.say('h', [30, -8]); assert.equal(D.P.come({ ...gone, team: 'cy' }).hub, h); assert.equal(D.P.come({ ...gone, team: 'mg' }).hub, g); h.team = 'cy'; assert.deepEqual(D.P.come({ ...gone, team: 'cy' }), { hub: null, at: null }, 'nobody to fight: he takes no place');
  g.team = h.team = null; g.alive = false; assert.equal(D.P.come(gone).hub, h); g.alive = true; h.alive = false; assert.equal(D.P.come(gone).hub, g); h.alive = true; D.b('b1', 0, -7); assert.equal(D.P.come(gone).hub, h); D.H.players.delete('b1'); D.b('b1', 30, -7); assert.equal(D.P.come(gone).hub, g);
});
test('a friend far off without real cover who holds his phone this way does not keep the bots out of my yard; one who stands in it does not see them come in', () => {
  const D = desk('room'), g = D.q('g', 0, 0, 180); D.q('far', 0, -24, 180); D.say('g', [3, -4, -3, -4]); assert.equal(D.P.pick(gone, g), null, 'he sees both'); const s = spot(D.P.place(gone, g)); assert.ok(s && Math.abs(s[0]) === 3 && s[1] === -4, 'but there is no other place: ' + s); assert.ok(D.P.come(gone).at); D.b('b1', 0, -5); D.go(0.1); assert.equal(D.P.place(gone, g), null, 'one who is about already is not set down before his eyes while I have another one'); assert.ok(D.P.place(gone, g, true), 'who comes in may'); D.H.players.delete('b1'); g.yaw = 0; D.go(0.1); const c = D.P.place(gone, g); assert.ok(c && Math.abs(c.x) > 3.5, 'and never into the picture of him it is for: ' + spot(c));
  const C = desk('room'), m = C.q('g', 0, 0, 180); C.q('far', 24, -4, 315); C.say('g', [3, -4, -3, -4]); assert.equal(C.P.pick(gone, m), null); assert.ok(C.P.place(gone, m, true).z > 0, 'beside my picture nobody sees him at all: there first');
  const E = desk('room'), k = E.q('g', 0, 0, 180); E.q('near', 0, -9, 180); E.say('g', [3, -4, -3, -4]); assert.equal(E.P.pick(gone, k, false, k), null, 'five metres before the other one'); const e = E.P.place(gone, k); assert.ok(!e || Math.hypot(e.x, e.z + 9) > SPACES.room.far, 'no nearer than they ever came in: ' + spot(e));
});
test('two who are held at one spot: what fits the one who has the least room fits both, nobody comes nearer to one than to the other', () => {
  const D = desk('yard'), a = D.q('g', 0, 0, 180), b = D.q('h', 0.3, 0, 180); D.say('g', [8, -4, -8, -4]); assert.deepEqual(D.P.of(b), null); D.say('h', [0.3, -2.1, 2.2, -1]); assert.equal(D.P.least(a), 1.875); assert.equal(D.P.least(b), 1.875); assert.deepEqual(D.P.of(a), D.P.of(b)); assert.ok(D.P.pick(gone, b)); assert.ok(D.P.come(gone).at);
  b.x = 9; D.say('h', [9, -2.1]); assert.equal(D.P.least(a), 3.5, 'not when he stands elsewhere'); assert.equal(D.P.of(a).length, 2); assert.equal(D.P.of(a)[0].x, 8);
});

// ---------- people held at one spot (a Room with the camera as its tag check: nobody says where he is) ----------
const far = (s) => Math.hypot(s.x, s.z), deg = (s) => (Math.atan2(s.x, -s.z) * 180 / Math.PI + 360) % 360;
test('held at one spot: a place counts for all of them when every one\'s own places speak for that side, that far out, and nothing is known to hide it; who stand apart share nothing', () => {
  const D = desk('room'), P = D.P, g = D.q('g', 0, 0, 180), h = D.q('h', 0.2, 0, 180); D.say('g', [0, -3.1, 2.2, -2.2, -2.2, -2.2]); D.say('g', [3.1, 0, -3.1, 0, 0, 3.1]); D.say('h', [0, -2.1, 1.1, -1.8]);      // g has room all round, h only two steps to the north
  assert.deepEqual(P.spot(g).map((q) => q.id), ['g', 'h']); assert.deepEqual(P.spot(h).map((q) => q.id), ['g', 'h']); assert.deepEqual(P.shared(g).map(spot), [[0, -2.1], [1.1, -1.8]], 'what h says is open for g too; what g says farther out is not known to be open for h');
  assert.deepEqual(P.shared(h).map(spot), P.shared(g).map(spot)); assert.deepEqual(P.of(g).length, 6, 'his own are his own'); assert.deepEqual(spot(P.place(gone, g, true, P.shared(g))), spot(P.pick(gone, g, true, null, P.shared(g))), 'a bot can be asked to come to one of these');
  assert.ok(P.shared(g).some((s) => spot(P.pick(gone, g, true, null, P.shared(g)))[0] === spot(s)[0]));
  D.b('b1', 0, -2); D.hide('b1', 'g'); D.go(0.2); assert.deepEqual(P.shared(g).map(spot), [[1.1, -1.8]], 'a bot g did not see two metres to the north: that place is not for both any more');
  D.show('b1', 'g'); D.H.players.delete('b1'); g.team = 1; h.team = 2; D.go(0.2); assert.equal(P.shared(g, 1), null, 'a bot of the first side fights one of them only'); assert.equal(P.shared(g, 2), null); assert.ok(P.shared(g, 0));
  g.team = h.team = null; h.x = 3; D.say('h', [3, -2.1, 4.1, -1.8]); assert.equal(P.spot(g), null, 'three metres apart'); assert.equal(P.shared(g), null);
  const A = desk('room'), a = A.q('g', 0, 0, 180), b = A.q('h', 0, 0, 0); A.say('g', [0, -2.1, 1.1, -1.8]); A.say('h', [0, 2.1, -1.1, 1.8]); assert.ok(A.P.spot(a)); assert.equal(A.P.shared(a), null, 'one has room to the north only, one to the south: no place for both'); assert.ok(b);
});
test('held at one spot, all his places before his eyes and a wall beside the picture: a bot comes in right behind that wall, where nobody looks, and not on the ring six metres off', () => {
  const kitchen = { mapped: true, seats: { tick() {}, list: () => [{ x: 0, z: -2.1 }, { x: 1, z: -1.85 }] }, meets: (x, z) => x > -1.3 && x < 1.6 && z > -2.7 && z < 2, aside: () => 0 };
  const D = desk('room', { eyes: kitchen }), P = D.P, k = D.q('host', 0, 0, 0), g = D.q('g', 0, 0, 180); D.say('g', [0, -3.1, 2.2, -2.2, -2.2, -2.2]); D.say('g', [3.1, 0, -3.1, 0, 0, 3.1]); assert.equal(P.of(k).length, 2); assert.ok(P.spot(k));
  assert.equal(P.pick(gone, k, true), null, 'both are in his picture'); assert.equal(P.beside(gone, k), null, 'and beside it are his walls');
  const s = P.place(gone, k, true); assert.ok(s, 'a spot behind his wall'); assert.ok(P.behind(k, s.x, s.z) && far(s) > 2.7 && far(s) < 4.7, `${far(s).toFixed(1)} m off`); assert.ok(deg(s) < 40 || deg(s) > 320, 'on the side of his places: ' + deg(s).toFixed(0)); assert.ok(far(s) - 2.1 < 2.6, 'a few steps from the place he walks to');
  g.yaw = 0; D.go(0.1); const t = P.place(gone, k, true); assert.ok(!t || (P.behind(k, t.x, t.z) && deg(t) > 48 && deg(t) < 312), 'the other one looks that way and has no wall there: never where he would see him appear'); g.yaw = 180; D.go(0.1); assert.ok(P.place(gone, k, true));
  D.b('b1', 0, -2.2); D.go(0.1); assert.equal(P.place(gone, k), null, 'one who is about already goes there only when the person has nobody'); D.H.players.delete('b1');
  g.x = 9; D.say('g', [9, -3.1, 11.2, -2.2, 6.8, -2.2]); D.go(4); assert.equal(P.spot(k), null); assert.equal(P.place(gone, k, true), null, 'friends who stand apart: as it was, he comes in on the ring');
});
test('held at one spot: a place a friend says counts for the host only where his own room lets a bot stand and shows enough of him; his own places need no second look', () => {
  const asked = []; let shut = (x) => x > 1; const D = desk('room', { eyes: { mapped: true, seats: { tick() {}, list: () => [{ x: 0, z: -3.1 }, { x: 2.2, z: -2.2 }, { x: -2.2, z: -2.2 }], shows: (x, z) => { asked.push([x, z]); return !shut(x, z); } }, meets: () => true, aside: () => 0 } });
  const P = D.P, h = D.q('host', 0, 0, 180), g = D.q('g', 0, 0, 180); D.say('g', [0, -2.1, 1.4, -1.6, -1.4, -1.6]);      // the host has places farther out on all these sides: by them alone every place of g would be his too, also the one at the edge of his shelf
  assert.deepEqual(P.shared(h).map(spot), [[0, -2.1], [-1.4, -1.6]], 'not the one where a bot would stand half in his shelf'); assert.deepEqual(P.shared(g).map(spot), [[0, -2.1], [-1.4, -1.6]], 'nor for the friend: it is not for both'); assert.ok(P.shares(g, h) && P.shares(h, g));
  assert.ok(asked.length && asked.every(([x, z]) => Math.hypot(x, z) < 2.2), 'asked of the friend\'s places alone: his own he has looked at'); assert.equal(P.of(g).length, 3, 'the friend keeps all of his own');
  shut = () => true; D.go(0.3); assert.equal(P.shared(h), null, 'none of them can be seen in the host\'s room: no place for both'); assert.equal(P.shares(g, h), false); D.b('b1', 1.4, -1.6); D.go(0.1); assert.ok(P.among(D.H.players.get('b1'), g), 'then each goes by his own');
});
test('held at one spot, behind a wall that a friend\'s phone has told of: a bot comes in there beside his picture and never in it, for the phone said in which direction a bot was hidden, and half a metre beside him it may be open', () => {
  const D = desk('room'), P = D.P, g = D.q('g', 0, 0, 0), off = (s) => Math.abs((deg(s) - g.yaw + 540) % 360 - 180), wall = [-20, -10, 0, 10, 20]; D.q('h', 0, 0, 180); D.say('g', [0, -2.1, 1, -1.85]); D.say('h', [0, -3.1, 2.2, -2.2]);
  for (const a of wall) { D.b('b' + a, 2.6 * Math.sin(a / 57.3), -2.6 * Math.cos(a / 57.3)); D.hide('b' + a, 'g'); } D.go(0.2); for (const a of wall) D.H.players.delete('b' + a); assert.ok(P.behind(g, 0, -3), 'it is known to be behind something');
  const s = P.hidden(gone, g); assert.ok(!s || off(s) > 48, 'before his eyes, if the wall ends there: ' + spot(s)); g.yaw = 100; D.go(0.1); const t = P.hidden(gone, g); assert.ok(t && off(t) > 48 && far(t) > 2.6, 'he looks elsewhere: behind the wall, and in from there');
});

// ---------- the bots ----------
const good = (W, i, share, most, words) => { const w = W.who[i]; assert.ok(w.none <= share, `${words}, ${i ? 'guest' : 'host'}: nobody in reach ${(100 * w.none).toFixed(0)} % of the time`); assert.ok(w.most <= most, `${words}, ${i ? 'guest' : 'host'}: ${w.most.toFixed(1)} s`); };
test('two friends in one yard and three bots: nobody is without one in reach for long; nobody is seen to jump, none comes too near, none shoots through a wall the phone knows', async () => {
  for (const seed of ['s0', 's1']) for (const people of [YARDS, () => [at(0, 0, CORNER, { yaw: -20 }), at(10, -8.5, moved(CORNER, 2, 2), { off: 7, yaw: -60 })]]) {
    const T = await play({ space: 'yard', bots: 3, seed, people: people() }), W = await watch(T, 60, { shoot: 7, nearest: () => LEAST.yard }); for (const i of [0, 1]) { good(W, i, 0.12, 7, 'one yard ' + seed); assert.ok(W.who[i].blind <= 1, W.who[i].blind + ' hits through what the phone knows'); assert.ok(W.who[i].near <= 5, W.who[i].near + ' ticks too near'); } assert.equal(W.jumps, 0);
  }
});
test('two friends in rooms of their own, far apart: both have a bot in reach most of the time; a bot who is not looked at is set down there, he does not walk for half a minute', async () => {
  for (const people of [HOMES, () => [at(0, 0, KITCHEN), at(-12, 4, moved(LIVING, -12, 4), { off: 5 })]]) { const T = await play({ space: 'room', bots: 3, seed: 's1', people: people() }), W = await watch(T, 60, { shoot: 7, nearest: () => LEAST.room }); for (const i of [0, 1]) good(W, i, 0.15, 7, 'two homes'); assert.equal(W.jumps, 0); assert.ok(W.who[0].blind + W.who[1].blind <= 1); }
});
test('a bot who is set down does not shoot for a moment, and before he goes from inside a picture he has stood still: what a phone says of him is a moment old', async () => {
  let sets = 0, stood = 0; for (const seed of ['s0', 's2', 's3']) {
    const T = await play({ space: 'room', bots: 3, seed, people: [at(0, 0, KITCHEN), at(-12, 4, moved(LIVING, -12, 4), { off: 5 })] }), was = new Map(), put = new Map(), inside = (q) => T.people.some((P) => Math.abs((Math.atan2(q.x - P.x, P.z - q.z) * 180 / Math.PI - P.yaw + 3780) % 360 - 180) < 30);
    await watch(T, 60, { shoot: 7, each(now) { for (const b of T.bots()) { const l = was.get(b.id) || [], q = l[l.length - 1]; if (!b.alive) { was.delete(b.id); put.delete(b.id); continue; }
      if (q && Math.hypot(b.x - q.x, b.z - q.z) > 0.6) { sets++; put.set(b.id, now); assert.ok(b.ai.armAt >= now + 0.7, 'he may shoot before every phone has said whether something hides him'); if (inside(q)) { stood++; for (const o of l) assert.ok(Math.hypot(o.x - q.x, o.z - q.z) < 0.06, `${b.id} went at ${now.toFixed(1)} s while he was walking`); } l.length = 0; } else if (put.has(b.id) && b.ai.shotAt > put.get(b.id)) { assert.ok(b.ai.shotAt - put.get(b.id) >= 0.75, `${b.id} shot ${(b.ai.shotAt - put.get(b.id)).toFixed(2)} s after he was set down`); put.delete(b.id); }
      l.push({ x: b.x, z: b.z }); if (l.length > 5) l.shift(); was.set(b.id, l); } } });
  } assert.ok(sets >= 6 && stood >= 2, sets + ' set down, ' + stood + ' from inside a picture');
});
test('Yard is picked and a friend sits indoors and looks over a part of his room: he has bots too, wherever he looks', async () => {
  for (const seed of ['s1', 's2']) { const face = 120, T = await play({ space: 'yard', bots: 3, seed, people: [at(0, 0, YARD), at(24, 6, moved(LIVING, 24, 6), { off: 5, go: (t) => [face + 60 * Math.sin(t * 0.4), -5] })] }), W = await watch(T, 60, { shoot: 7 }); good(W, 1, 0.4, 12, 'on the sofa, ' + seed); assert.equal(W.jumps, 0); }
});
test('a friend across the street without real cover holds his phone towards my home all the time: I have bots as before', async () => {
  for (const [x, z] of [[24, 6], [10, -18]]) { const face = Math.atan2(-x, z) * 180 / Math.PI, T = await play({ space: 'room', bots: 3, seed: 'f0', people: [at(0, 0, LIVING), at(x, z, LIVING, { cover: false, go: (t) => [face + 22 * Math.sin(t * 0.5), -5] })] }), W = await watch(T, 60, { shoot: 4 }); good(W, 0, 0.35, 8, 'he stands at ' + x); }
});
test('two whose phones never had a fix are held at one spot, one in the garden and one indoors: both have bots', async () => {
  for (const seed of ['w1', 'w2']) { const T = await play({ space: 'yard', bots: 3, seed, people: [at(0, 0, YARD), at(0, 0, KITCHEN, { off: 11 })] }), W = await watch(T, 60, { shoot: 7 }); for (const i of [0, 1]) good(W, i, 0.3, 8, 'at one spot ' + seed); assert.equal(W.jumps, 0); }
});
// What the lobby opens by itself (SPEC 15.2): a Room, the camera as the tag check, so no phone is asked where it is and none says so. The host holds both friends at one spot of the frame, and
// each sees the bots round himself. Bars of their own: in a Room nobody counts as the one with less room (every place is as near as a room allows), so each keeps his own places, and whoever
// stands in the small room next door does without a bot more often than in a yard (18.3, the numbers).
const ROOMS = { one: () => [at(0, 0, LIVING), at(0, 0, moved(LIVING, -1.5, 1), { off: 9 })], next: () => [at(0, 0, LIVING), at(0, 0, KITCHEN, { off: 11 })], small: () => [at(0, 0, KITCHEN), at(0, 0, LIVING, { off: 11 })] };
test('a Room as the lobby opens it, the camera as the tag check and nobody says where he is: two friends at one spot both have bots, in one living room and with one of them in the kitchen next door', async () => {
  // [who is where, mode, [share, longest] of the host and of the guest]
  for (const [where, mode, host, guest] of [['one', 'team', [0.25, 7], [0.25, 7]], ['one', 'ffa', [0.25, 7], [0.25, 7]], ['next', 'team', [0.25, 8], [0.25, 8]], ['next', 'ffa', [0.1, 4], [0.15, 6]], ['small', 'team', [0.3, 9], [0.1, 4]]]) {
    const T = await play({ space: 'room', hit: 'cam', nofix: true, mode, bots: 3, seed: 'd1', people: ROOMS[where]() }), words = `Room, ${where}, ${mode}`;
    assert.equal(T.H.set.hit, 'cam'); for (const i of [0, 1]) { const q = T.who(i); assert.ok(!q.fix && q.x === 0 && q.z === 0, words + ': held at one spot, no place of his own'); }
    const W = await watch(T, 60, { shoot: 7, nearest: () => LEAST.room }); good(W, 0, ...host, words); good(W, 1, ...guest, words);
    assert.ok(T.sent.length > 30 && T.api.posts.any(), words + ': the guest says places, the host goes by them'); assert.equal(W.jumps, 0, words + ': nobody is seen to jump');
    for (const i of [0, 1]) { assert.ok(W.who[i].near <= 5, `${words}: ${W.who[i].near} ticks too near`); assert.ok(W.who[i].blind <= 2, `${words}: ${W.who[i].blind} hits through what the phone knows`); assert.equal(T.who(i).fixAt, -99, words + ': no fix in the match either'); }
  }
});
// the seed: of six one got to the third wave in 80 s with the short countdown (s2), three do with the time to walk apart (s1, s4, s5)
test('Last Stand with a friend, each at home: every wave reaches both, and nobody hides', async () => {
  const T = await play({ mode: 'horde', space: 'room', bots: 0, seed: 's4', people: HOMES() }), W = await watch(T, 80, { shoot: 2.5 }); assert.ok(T.H.ents.wave.n >= 3, 'wave ' + T.H.ents.wave.n); for (const i of [0, 1]) good(W, i, 0.25, 12, 'Last Stand'); for (const b of T.bots()) assert.equal(b.ai.rc.mode, '');
});
test('Last Stand, the boss: he comes to a place of somebody and stays with him; the live version often had him behind a wall for the whole wave', async () => {
  for (const people of [YARDS, () => [at(0, 0, LIVING), at(24, 6, moved(KITCHEN, 24, 6), { off: 5 })]]) {
    const T = await play({ mode: 'horde', space: people === YARDS ? 'yard' : 'room', bots: 0, seed: 's0', people: people() }); T.H.ents.wave.n = 4; let there = 0, seen = 0, from = T.H.now, first = 0; await T.run(40, (now) => { const B = T.bots().find((b) => b.boss && b.alive && !b.away); T.ids.forEach((_, i) => { T.who(i).hp = 100; }); if (!B) return; if (!first) first = now - from; there++; if (T.people.some((P) => P.true(B) > 0 && P.room.meets(B.x, B.z) && Math.hypot(B.x - P.x, B.z - P.z) < 13)) seen++; });
    assert.ok(there && first < 5, 'he is there after ' + first.toFixed(1) + ' s'); assert.ok(seen / there > 0.7, `somebody has him in reach ${(100 * seen / there).toFixed(0)} % of the time`);
  }
});
test('a friend far away with an older page is not left alone for those who know places: bots still come to him, and nobody is set down away from beside him', async () => {
  const T = await play({ space: 'room', bots: 5, seed: 's3', people: [at(0, 0, LIVING), at(24, 6, moved(LIVING, 24, 6), { off: 5, old: true })] }), was = new Map(); let gone = 0, by = 0, n = 0;
  await T.run(60, () => { const P = T.people[1]; let k = 0; T.ids.forEach((_, i) => { T.who(i).hp = 100; }); for (const b of T.bots()) { const q = was.get(b.id), d = Math.hypot(b.x - P.x, b.z - P.z); if (q && q.d < 9 && b.alive && q.live && Math.hypot(b.x - q.x, b.z - q.z) > 0.6 && !q.to) gone++; if (b.alive && d < 9) k++; was.set(b.id, { x: b.x, z: b.z, d, live: b.alive, to: b.ai.rc.to }); } n++; if (k) by++; });
  assert.equal(gone, 0, 'taken away though nobody else had sent for him'); assert.ok(by / n > 0.5, `a bot is about him ${(100 * by / n).toFixed(0)} % of the time`);
});
test('whoever has nobody in reach is visited: thirty metres of open lawn are not reach; the one who goes is not the only one another person has', async () => {
  const none = { cover: false, go: () => [0, 0] }, say = (T, i, seats) => T.Host.onMessage('g' + i, { t: 'in', x: T.people[i].x, z: T.people[i].z, yaw: 0, pitch: 0, w: 'pulse', fix: true, acc: 5, seats });
  const T = await play({ space: 'yard', bots: 1, seed: 's0', people: [at(0, 0, YARD, none), at(30, 0, YARD, none)] }), b = T.bots()[0]; let sent = 0; b.x = 0; b.z = 8; for (let k = 0; k < 8 && !sent; k++) { say(T, 1, [30, 9, 38, 0]); await T.run(1, () => { T.ids.forEach((_, i) => { T.who(i).hp = 100; }); if (b.ai.rc.to === 'g1') sent = 1; }); } assert.ok(sent, 'the bot is with the host, the guest has seen nobody near for eight seconds');
  const V = await play({ space: 'yard', bots: 1, seed: 's0', people: [at(0, 0, YARD, { cover: false, go: () => [180, 0] }), at(30, 0, YARD, none)] }), v = V.bots()[0]; let to = 0, x = v.x = 0, z = v.z = 9; for (let k = 0; k < 6; k++) { say(V, 1, [30, 9, 38, 0]); await V.run(1, () => { V.ids.forEach((_, i) => { V.who(i).hp = 100; }); if (v.ai.rc.to === 'g1') to++; const seen = z > 0 && Math.abs(x) < z * 0.7; if (seen) assert.ok(Math.hypot(v.x - x, v.z - z) < 0.6, 'he is gone before the eyes of the host'); x = v.x; z = v.z; }); } assert.ok(to, 'he is sent, but goes on foot');
  for (const seed of ['s0', 's1', 's2']) {
    const U = await play({ space: 'yard', bots: 3, seed, people: [at(-28, 0, YARD, none), at(20, 0, YARD, none), at(0, 0, YARD, none)] }), B = U.bots(), tell = () => { say(U, 1, [20, 9, 28, 0]); say(U, 2, [0, 9, -8, 0]); }; let who = null; tell(); [[21, 8], [-28, 8], [-27, 7]].forEach(([x, z], i) => { B[i].x = x; B[i].z = z; B[i].ai.rc.to = null; });
    for (let k = 0; k < 10 && !who; k++) { tell(); await U.run(0.5, () => { U.ids.forEach((_, i) => { U.who(i).hp = 100; }); who = who || B.find((q) => q.ai.rc.to === 'g2') || null; }); } assert.ok(who, 'nobody is sent, ' + seed); assert.notEqual(who, B[0], 'the only one the other guest has, ' + seed);
  }
});
test('no place is free: he comes in on the ring as ever, but not where he is known to be behind something', async () => {
  const T = await play({ space: 'yard', bots: 6, seed: 's0', people: [at(0, 0, YARD, { cover: false }), at(5, 0, YARD, { cover: false })] }), P = T.api.posts, g = T.who(1), h = T.who(0), keep = { ...P }, was = new Map(); let n = 0;
  P.any = () => true; P.come = () => ({ hub: g, at: null }); P.behind = (q, x, z) => q === g && x > g.x && z < g.z;
  try { await T.run(20, () => { h.hp = g.hp = 100; for (const b of T.bots()) { if (b.alive && was.get(b.id) === false) { n++; assert.ok(!P.behind(g, b.x, b.z), `behind the wall at ${b.x.toFixed(1)}, ${b.z.toFixed(1)}`); } was.set(b.id, b.alive); if (b.alive) { b.guardUntil = 0; b.hp = 1; b.shield = 0; T.Host.onMessage('g1', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: b.id, zone: 'body', dist: Math.hypot(b.x - g.x, b.z - g.z) }] }); } } }); } finally { Object.assign(P, keep); } assert.ok(n >= 12, n + ' came in');
});
test('at Go a bot whom nobody has before his eyes is brought to a place, also one who stands beside the picture; one who is looked at stays', async () => {
  for (const [deg, stays] of [[65, false], [0, true]]) {
    const T = await friendMatch({ space: 'yard', bots: 1, seed: 's0', people: [at(0, 0, YARD, { go: () => [0, -5] }), at(5, 0, YARD, { go: () => [0, -5] })] }), H = T.H; await T.run(0.4); T.Host.onMessage('host', { t: 'start' }); if (H.phase === 'lobby') T.Host.start(); for (let i = 0; i < 300 && T.H.phase !== 'play'; i++) { const b = T.bots()[0]; b.x = 2.5 + 11 * Math.sin(deg / 57.3); b.z = -11 * Math.cos(deg / 57.3); await T.run(T.STEP); }
    const b = T.bots()[0], far = Math.hypot(b.x - 2.5 - 11 * Math.sin(deg / 57.3), b.z + 11 * Math.cos(deg / 57.3)); assert.equal(H.phase, 'play'); assert.ok(T.api.posts.any(), 'somebody has said places'); assert.equal(far < 0.7, stays, `${deg} degrees beside: he is ${far.toFixed(1)} m from where he stood`);
  }
});
test('a bot who has hung about one spot goes to another of the places a phone says, not to any spot near by: that may be the other side of a wall', async () => {
  const T = await friendMatch({ space: 'room', bots: 5, seed: 's0', people: HOMES() }), was = new Map(); await T.start(); let n = 0;
  await T.run(40, () => { for (const b of T.bots()) { const a = b.ai; if (a.state === 'escape' && was.get(b.id) !== 'escape') { n++; assert.ok(T.ids.some((_, i) => (T.who(i).posts || []).some((s) => Math.hypot(s.x - a.goal.x, s.z - a.goal.z) < 0.01)), `he goes to ${a.goal.x.toFixed(1)}, ${a.goal.z.toFixed(1)}: nobody says that place`); } was.set(b.id, a.state); } }); assert.ok(n >= 3, n + ' times');
});
test('all places of a person are before his eyes: a bot is set down beside the picture and walks in, never in it', async () => {
  const T = await play({ space: 'yard', bots: 2, seed: 's0', people: [at(0, 0, YARD, { cover: false, go: () => [180, 0] }), at(9, 0, YARD, { cover: false, go: () => [0, 0] })] }), P = T.api.posts, g = T.who(1); await T.run(0.5); T.Host.onMessage('g1', { t: 'in', x: 9, z: 0, yaw: 0, pitch: 0, w: 'pulse', fix: true, acc: 5, seats: [9, -7, 10, -6.5] }); T.api.posts.tick();
  const b = T.bots()[0]; assert.equal(P.pick(b, g), null); const s = P.beside(b, g); assert.ok(s); const off = Math.abs((Math.atan2(s.x - 9, 0 - s.z) * 180 / Math.PI + 540) % 360 - 180); assert.ok(off > 48 && off < 75, off.toFixed(0) + ' degrees off the middle'); for (const q of [T.who(0), g]) assert.ok(Math.hypot(s.x - q.x, s.z - q.z) >= LEAST.yard); assert.ok(!P.watched({ ...b, ...s, id: 'x' }));
});
test('a guest with an older page, a phone without real cover: the bots do to the tick what they did before', async () => {
  const run = async (without) => { const T = await play({ space: 'yard', bots: 3, seed: 'same', people: [at(0, 0, YARD, { cover: false }), at(6.5, -4.5, YARD, { cover: true, old: true })] }), out = []; const keep = T.api.posts; if (without) T.api.posts = null; await T.run(30, () => { for (const b of T.bots()) out.push(b.x, b.z, b.yaw, b.hp); }); T.api.posts = keep; return out; };
  assert.deepEqual(await run(false), await run(true));
});
test('alone nobody asks for places: no search, no place, nothing for the host to go by', async () => {
  const T = await play({ space: 'yard', bots: 2, people: [at(0, 0, YARD)] }); await T.run(12); assert.equal(T.api.posts.of(T.who(0)), null); assert.equal(T.people[0].room.seats.list(T.clock.t).length, 0); assert.equal(T.api.posts.any(), false);
});

// ---------- people held at one spot, whole matches (last in the file: the matches above are the ones they always were) ----------
// Everybody at one spot, every room another one (SPEC 18.3, "Two and more at one spot"). A bot at a place is at that place for all of them: two bots stay where everybody there has them in reach, the
// others go where anybody does. Bars: nobody is without a bot in reach for more than 15 % of a match, or for more than 6 s on end, when there is a bot for each person; nobody is seen to jump or to slide.
const SPOT = { ...ROOMS, one3: () => [...ROOMS.one(), at(0, 0, moved(LIVING, 1.2, 1.8), { off: 17 })], next3: () => [...ROOMS.next(), at(0, 0, moved(LIVING, -1.5, 1), { off: 17 })], small4: () => [...ROOMS.small(), at(0, 0, moved(LIVING, -1.5, 1), { off: 17 }), at(0, 0, moved(KITCHEN, 0.4, 0.5), { off: 23 })], apart: () => [at(0, 0, KITCHEN), at(0, 0, PANTRY, { off: 11, yaw: 180 })] };
const room = (where, mode, bots, seed) => play({ space: 'room', hit: 'cam', nofix: true, mode, bots, seed, people: SPOT[where]() });
/** A match of 45 s -> what watch() says; nobody is seen to jump or to slide, nobody comes too near, nobody hits through what a phone knows. */
async function spotMatch(where, mode, bots, seed, more = {}) {
  const T = await room(where, mode, bots, seed), W = await watch(T, 45, { shoot: mode === 'horde' ? 2.5 : 7, nearest: () => LEAST.room, each(now) { if (more.each) more.each(T, now); } });
  const words = `at one spot, ${where}, ${mode}, ${bots} bots, ${seed}`; assert.equal(W.jumps, 0, words + ': nobody is seen to jump'); assert.equal(W.slides, 0, words + ': nobody is seen to slide'); T.ids.forEach((_, i) => { assert.ok(W.who[i].near <= 5, `${words}: ${W.who[i].near} ticks too near`); assert.ok(W.who[i].blind <= 2, `${words}: ${W.who[i].blind} hits through what the phone knows`); });
  return { T, W, words };
}
test('held at one spot, a living room and the small room next door, Free For All: both have a bot in reach nearly all the time, with three bots, with one, and whoever of them is the host', async () => {
  for (const [where, bots, seed] of [['next', 3, 'd2'], ['next', 3, 'd3'], ['next', 1, 'd1'], ['small', 2, 'd3'], ['small', 1, 'd1']]) { const { T, W, words } = await spotMatch(where, 'ffa', bots, seed); for (const i of [0, 1]) good(W, i, bots > 1 ? 0.15 : 0.25, 6, words); if (bots > 1) assert.ok(T.bots().some((b) => b.ai && b.ai.rc.kept), words + ': somebody stays where both have him in reach'); }
});
test('held at one spot, three and four friends with fewer bots than people: where there is a place for all of them one bot is enough for everybody', async () => {
  for (const [where, bots, seed] of [['next3', 2, 'd1'], ['small4', 3, 'd2']]) { const { T, W, words } = await spotMatch(where, 'ffa', bots, seed); T.ids.forEach((_, i) => good(W, i, 0.25, 6, words)); }
});
test('held at one spot, Last Stand: the waves reach the one in the small room too', async () => {
  for (const where of ['small', 'next']) { const { W, words } = await spotMatch(where, 'horde', 0, 'd1'); for (const i of [0, 1]) good(W, i, 0.15, 6, words); }
});
test('held at one spot, Team Battle with one bot against the host in the small room: while that bot is up the host has him in reach, and when he comes back he is there within moments', async () => {
  const came = [], born = new Map(), up = new Map();
  const { T, W, words } = await spotMatch('small', 'team', 3, 'd1', { each(T, now) { const P = T.people[0], me = T.who(0); for (const b of T.bots()) { if (b.team === me.team) continue; const live = b.alive && !b.away; if (live && up.get(b.id) === false) born.set(b.id, now); up.set(b.id, live); if (!live) born.delete(b.id); else if (born.has(b.id) && P.true(b) > 0 && P.room.meets(b.x, b.z)) { came.push(now - born.get(b.id)); born.delete(b.id); } } } });
  assert.equal(T.who(0).team === T.who(1).team, false); assert.ok(W.who[0].foes > 0.6 && W.who[0].foes <= 1, 'one bot against the host'); assert.ok(W.who[0].lone <= 0.15, `${words}, host: a bot against him is up and not in his reach ${(100 * W.who[0].lone).toFixed(0)} % of that time`); assert.ok(W.who[0].loneMost <= 4, `${words}, host: ${W.who[0].loneMost.toFixed(1)} s`);
  good(W, 0, 0.3, 9, words); good(W, 1, 0.1, 4, words); assert.ok(came.length >= 1 && Math.max(...came) <= 4, `${words}: in his reach ${came.map((t) => t.toFixed(1))} s after coming in`);
});
test('held at one spot with no place in common, one small room open to the north and one to the south: one bot takes turns and neither has him twice as long as the other; with two each has one', async () => {
  const a = await spotMatch('apart', 'ffa', 1, 'd2'), [x, y] = a.W.who.map((w) => w.none); assert.ok(Math.max(x, y) <= 0.7 && Math.max(x, y) <= 2 * Math.min(x, y), `${a.words}: without him ${(100 * x).toFixed(0)} and ${(100 * y).toFixed(0)} % of the time`);
  const b = await spotMatch('apart', 'ffa', 2, 'd1'); for (const i of [0, 1]) good(b.W, i, 0.15, 6, b.words);
});
test('held at one spot, three friends in one living room, Team Battle with two bots: the bot against the host does not stay at the end of his shelf, where a friend a step beside him has room', async () => {
  const all = []; let bad = 0, n = 0;
  for (const seed of ['w1', 'w2', 'w3', 'w5', 'w6', 'w7']) {
    const { T, W, words } = await spotMatch('one3', 'team', 2, seed, { each(T) { const h = T.who(0), R = T.people[0].room, b = T.bots().find((q) => q.team !== h.team), at = [0, 0]; for (const s of (b && T.api.posts.shared(h, b.team)) || []) { n++; if ((R.stand(s.x, s.z, at) && Math.hypot(at[0] - s.x, at[1] - s.z) > 0.35) || R.share(s) < 0.4) bad++; } } });
    assert.notEqual(T.who(0).team, T.who(1).team, words); all.push(W.who[0].lone); assert.ok(W.who[0].loneMost <= 6, `${words}, host: ${W.who[0].loneMost.toFixed(1)} s`);
  }
  const mean = all.reduce((s, v) => s + v, 0) / all.length, list = all.map((v) => (100 * v).toFixed(0)).join(', '); assert.ok(n > 1000 && bad <= n * 0.03, `${bad} of ${n} times a place counted for the host where a bot stands in his things or is hardly to be seen (without one for ${list} % of the time)`);
  assert.ok(mean <= 0.12 && Math.max(...all) <= 0.2, `the host has no bot in reach for ${list} % of the time a bot against him is up`);
});
test('held at one spot, a friend is tagged: the bots who stay with him wait for him, he is back in a moment; when he is out for good they go to those who still play', async () => {
  const T = await room('next', 'ffa', 3, 'd1'), kept = () => T.bots().filter((b) => b.alive && b.ai.rc.to === 'g1' && b.ai.rc.met).length, down = (out) => () => { const q = T.who(1); T.who(0).hp = 100; T.who(0).alive = true; q.alive = false; q.hp = 0; q.out = out; q.respawnAt = Infinity; };
  await T.run(25, () => { T.ids.forEach((_, i) => { T.who(i).hp = 100; }); }); assert.ok(kept() > 0, 'somebody stays with him'); await T.run(2, down(false)); assert.ok(kept() > 0, 'tagged out for a moment');
  await T.run(1, down(true)); let n = 0; await T.run(15, () => { down(true)(); n += T.bots().filter((b) => b.alive && b.ai.rc.to === 'g1').length; }); assert.equal(n, 0, 'out for good: nobody is bound to him any more');
});
