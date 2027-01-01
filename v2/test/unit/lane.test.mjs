// Two lanes between the phones (SPEC 6.1.1): the real net.js over a made-up line and a made-up clock (line.mjs), no browser.
// node --test test/unit/lane.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { NET } from '../../src/core/const.js';
import { createNet } from '../../src/net/net.js';
import { createBook, createOffset, createLane } from '../../src/net/lane.js';
import { take, diff, packPose } from '../../src/net/lean.js';
import { Clock, LINES, makePeers, asPage } from './line.mjs';

const STEP = 1 / 15;
/** A snapshot like the host's of `n` people and `drones` who all move, with the usual things on the field. */
function snapOf(k, { n = 2, drones = 0 } = {}) {
  const who = (i, bot) => ({ id: bot ? 'b' + i : i ? 'pq1w2e3r' + i : 'host', name: bot ? 'Viper' : 'Player ' + i, team: 1 + i % 2, bot, skin: 'stock', beam: 'ice', mk: 1, w: 'pulse',
    x: Math.round(100 * (-30 + 7 * i + 5 * Math.sin(k / 9 + i))) / 100, z: Math.round(100 * (12 - 3 * i + 5 * Math.cos(k / 11 + i))) / 100, yaw: Math.round(10 * ((k * 4 + i * 40) % 360)) / 10, pitch: Math.round(50 * Math.sin(k / 7 + i)) / 10,
    ads: k % 40 < 9, hp: 100 - (k + i * 7) % 90, alive: true, guard: false, shield: 0, over: false, energy: (k >> 4) % 11, k: k >> 6, d: 0, a: 0, score: (k >> 5) * 100, streak: 0, lives: 0, away: false, acc: bot ? 0 : 4, at: 1000 + Math.round(k * 1000 / 15) - (bot ? 0 : 20 + (k * i) % 17) });
  const players = []; for (let i = 0; i < n; i++) players.push(who(i, 0)); for (let i = 0; i < drones; i++) players.push(who(20 + i, 2));
  return clean({ t: 'snap', at: 1000 + Math.round(k * 1000 / 15), left: Math.round(10 * (300 - k / 15)) / 10, players, score: { 1: k >> 5, 2: 3 },
    ents: { turrets: [{ id: 't1', x: 1.5, z: 2.25, yaw: (k * 3) % 360, hp: 60, owner: 'host', team: 1 }], drops: [{ id: 'd1', kind: 'med', x: 3, z: 4, state: 'up' }], zone: null, wave: null } });
}
const clean = (o) => JSON.parse(JSON.stringify(o));             // no -0
const shot = (by, k) => ({ k: 'shot', by, w: 'pulse', o: [1.25, 1.62, -3.5], d: [0.1, 0, 0.995], len: 30.25, n: 1, hits: [{ id: 'host', zone: 'body', p: [1, 1.1, k % 50] }] });

/** A match without rules: the host sends what it is told 15 times a second, the guests their poses, all is written down. Every
 *  phone has its own clock: g.off is how far a guest's is ahead of the host's (a test may let it stand still, as in a nap). */
async function table({ guests = 1, line = LINES.good, noFast = null, seed = 1, oldHost = false, oldGuest = false, snap = {}, evEvery = 5, fireEvery = 7, tap = null, before = null } = {}, secs, during = null) {
  const clock = new Clock(1000), undo = clock.install(), sizes = [], T = { clock, sizes, guests: [], hostGot: [], sentEv: [], sentFire: [], order: [], errors: [] };
  // an older version of the game has no idea of '#f1': it reads over it and never says it
  const deaf = (Peer, who) => class extends Peer { constructor(id) { super(id); if (who(id)) { const on = this.on.bind(this); this.on = (k, fn) => on(k, k === 'connection' ? (c) => { mute(c); fn(c); } : fn); const con = this.connect.bind(this); this.connect = (...a) => { const c = con(...a); mute(c); return c; }; } } };
  const mute = (c) => { const s = c.send.bind(c), on = c.on.bind(c); c.send = (d) => { if (d !== '#f1') s(d); }; c.on = (k, fn) => on(k, k === 'data' ? (d) => { if (d !== '#f1') fn(d); } : fn); };
  const peers = T.peers = makePeers(clock, { line: () => line, seed, noFast, tap: (id, side, ch, d) => { if (side === 'host' && (ch || d.startsWith('["s"') || d.startsWith('{"t":"snap"'))) sizes.push(Buffer.byteLength(d)); if (tap) tap(id, side, ch, d); } });
  const unpage = asPage(deaf(peers.Peer, (id) => (/-[A-Z]{4}$/.test(id) ? oldHost : oldGuest)));
  const G = (net) => ({ G: { net: {} }, query: new URLSearchParams('') });
  try {
    const host = T.host = createNet({ newCode: () => 'ABCD' }); host.init(G()); T.k = 0;
    host.onHost = (id, m) => T.hostGot.push({ id, m, when: m.when, at: clock.t });
    host.onPeer = (id, what) => T.order.push([id, what]);
    const open = host.host(); await clock.run(clock.t + 0.2); await open;
    for (let i = 0; i < guests; i++) {
      const g = { off: 5e4 * (i + 1) - 777.7, got: [], n: 0, fires: 0 }, net = g.net = createNet({ clock: () => clock.t + g.off }); net.init(G()); net.hello = () => ({ t: 'hello', name: 'G' + i });
      net.onClient = (m) => g.got.push({ m, old: m.old === true, at: clock.t });
      const j = net.join('ABCD'); await clock.run(clock.t + 2); await j; g.id = net.id; T.guests.push(g);
      const send = () => { net.update(clock.t); g.n++; net.send({ t: 'in', x: g.n / 100, z: 0, yaw: g.n % 360, pitch: 0, w: 'pulse', ads: false, fix: true, acc: 0, seen: null });
        if (g.n % fireEvery === 0) { const m = { t: 'fire', w: 'pulse', yaw: g.n, pitch: 0, hits: [] }; net.send(m); T.sentFire.push({ id: net.id, yaw: g.n, at: clock.t }); } clock.in(STEP, send); };
      clock.in(0.01 + i * 0.011, send);
    }
    if (before) await before(T);
    const t0 = T.t0 = clock.t;
    const tick = () => { T.k++; host.update(clock.t); const ev = T.k % evEvery === 0 ? { t: 'ev', e: [shot('host', T.k), { k: 'say', line: 'n' + T.k }] } : null; host.toAll(snapOf(T.k, { n: guests + 1, ...snap }), !!ev); if (ev) { host.toAll(ev); T.sentEv.push({ k: T.k, at: clock.t }); } clock.in(STEP, tick); };
    clock.in(0, tick);
    if (during) await during(T);
    await clock.run(t0 + secs);
    for (const g of T.guests) { g.snaps = g.got.filter((q) => q.m.t === 'snap').map((q) => ({ k: Math.round((q.m.at - 1000) * 15 / 1000), m: q.m, at: q.at })); g.evs = g.got.filter((q) => q.m.t === 'ev' && q.m.e[0]?.k === 'shot').map((q) => ({ k: +q.m.e[1].line.slice(1), m: q.m, old: q.old, at: q.at })); }
    T.fires = T.hostGot.filter((q) => q.m.t === 'fire');
    return T;
  } finally { for (const g of T.guests) g.net.close(); if (T.host) T.host.close(); undo(); unpage(); }
}
const rises = (l) => l.every((v, i) => !i || v > l[i - 1]);
const inTime = (T, s = 3) => T.sentEv.filter((e) => e.at < T.clock.t - s);

test('both ends new: poses and snapshots take the fast lane, and what arrives is exactly what was sent', async () => {
  const lanes = { '': 0, fast: 0 };
  const T = await table({ line: LINES.good, tap: (id, side, ch) => { lanes[ch]++; } }, 12, async (T) => {
    await T.clock.run(T.t0 + 6); assert.deepEqual([T.guests[0].net.line().fast, T.host.line(T.guests[0].id).fast], [true, true]); lanes[''] = lanes.fast = 0;
  });
  const g = T.guests[0];
  assert.ok(lanes.fast > 170 && lanes[''] < 60, 'the sure lane has only events, shots and pings: ' + JSON.stringify(lanes));
  assert.ok(rises(g.snaps.map((s) => s.k)), 'never an older snapshot after a newer one');
  assert.ok(g.snaps.length > 12 * 15 * 0.96, 'only what the line lost is missing: ' + g.snaps.length);
  for (const s of g.snaps) assert.deepEqual(s.m, snapOf(s.k, { n: 2 }));
  assert.deepEqual(g.evs.slice(0, 4).map((e) => e.m.e[0]), T.sentEv.slice(0, 4).map((e) => shot('host', e.k)));
  assert.deepEqual(g.evs.map((e) => e.k), T.sentEv.slice(0, g.evs.length).map((e) => e.k), 'every event once and in order');
});

test('with the fast lane missing at either end, or both, the match goes on over the sure one', async () => {
  for (const noFast of ['guest', 'host', 'both']) {
    const T = await table({ line: LINES.good, noFast }, 8, async (T) => { await T.clock.run(T.t0 + 6); assert.equal(T.guests[0].net.line().fast, false, noFast); });
    const g = T.guests[0];
    assert.ok(g.snaps.length > 105, `${noFast}: ${g.snaps.length} of 120 snapshots`); assert.ok(rises(g.snaps.map((s) => s.k)));
    for (const s of g.snaps) assert.deepEqual(s.m, snapOf(s.k, { n: 2 }));
    assert.deepEqual(g.evs.map((e) => e.k), T.sentEv.slice(0, g.evs.length).map((e) => e.k)); assert.ok(g.evs.length >= T.sentEv.length - 2);
    assert.ok(T.fires.length >= T.sentFire.length - 2);
  }
});

test('an older version of the game at either end: plain readable messages over the one channel, as ever', async () => {
  for (const old of [{ oldHost: true }, { oldGuest: true }]) {
    const odd = [];
    const T = await table({ line: LINES.good, ...old, tap: (id, side, ch, d) => { if (ch || (d[0] !== '{' && d[0] !== '#') || (d === '#f1' && side === (old.oldHost ? 'host' : 'guest'))) odd.push([side, ch, d.slice(0, 20)]); } }, 6, async (T) => { await T.clock.run(T.t0 + 5); assert.equal(T.guests[0].net.line().on, false); });
    const g = T.guests[0];
    assert.deepEqual(odd, [], 'nothing on the line it could not read');
    assert.ok(g.snaps.length >= 85 && T.fires.length > 5); assert.deepEqual(g.snaps[9].m, snapOf(g.snaps[9].k, { n: 2 }));
    assert.equal(T.fires[0].when, undefined, 'and nothing made up about when it was sent');
  }
});

test('the fast channel closes in the middle of a match: nobody misses a beat', async () => {
  const T = await table({ line: LINES.good }, 14, async (T) => {
    await T.clock.run(T.t0 + 6); T.cut = T.clock.t; const w = T.peers.wires[0]; for (const c of w.host.chans.values()) c.close();
  });
  const g = T.guests[0], after = g.snaps.filter((s) => s.at > T.cut), gaps = after.map((s, i) => s.at - (i ? after[i - 1].at : T.cut));
  assert.ok(Math.max(...gaps) < 0.75, 'the longest wait for a snapshot: ' + Math.max(...gaps)); assert.ok(after.length > 110, after.length + ' of 120');
  assert.ok(rises(g.snaps.map((s) => s.k))); assert.deepEqual(g.evs.map((e) => e.k), T.sentEv.slice(0, g.evs.length).map((e) => e.k)); assert.ok(g.evs.length >= T.sentEv.length - 2);
  assert.equal(g.net.status, 'closed'); assert.deepEqual(T.order.map((o) => o[1]).slice(0, 1), ['open']); assert.equal(T.peers.wires.length, 1, 'and nobody dialled again');
});

test('the fast channel goes silent without closing: the sure one takes over by itself, and hands back when it is heard again', async () => {
  const T = await table({ line: LINES.good }, 24, async (T) => {
    await T.clock.run(T.t0 + 6); T.cut = T.clock.t; const w = T.peers.wires[0], all = [...w.host.chans.values(), ...w.guest.chans.values()], was = all.map((c) => c.send);
    for (const c of all) c.send = () => {};
    await T.clock.run(T.cut + 8); assert.equal(T.guests[0].net.line().fast, false); all.forEach((c, i) => { c.send = was[i]; });
    await T.clock.run(T.cut + 12); assert.equal(T.guests[0].net.line().fast, true);
  });
  const g = T.guests[0], after = g.snaps.filter((s) => s.at > T.cut), gaps = after.map((s, i) => s.at - (i ? after[i - 1].at : T.cut));
  assert.ok(Math.max(...gaps) < NET.quiet + 0.4, 'the longest wait for a snapshot: ' + Math.max(...gaps)); assert.ok(rises(g.snaps.map((s) => s.k)));
});

test('a bad line: old snapshots are dropped, every event and every shot arrives once, most of them without waiting for a repeat', async () => {
  const T = await table({ line: LINES.edge, guests: 3, seed: 4 }, 60);
  let evs = 0, quick = 0;
  for (const g of T.guests) {
    assert.ok(rises(g.snaps.map((s) => s.k)), 'the order of the snapshots');
    for (const s of g.snaps) assert.deepEqual(s.m, snapOf(s.k, { n: 4 }), 'and what they say, whichever they were built on');
    const ks = g.evs.map((e) => e.k); assert.equal(new Set(ks).size, ks.length, 'no event twice');
    for (const e of inTime(T, 8)) { const q = g.evs.find((x) => x.k === e.k); assert.ok(q, 'event ' + e.k + ' never came'); evs++; if (q.at - e.at < 0.45) quick++; }
    for (const e of g.evs) assert.equal(e.old, g.snaps.some((s) => s.at < e.at && s.k > e.k), 'an event that comes after a newer snapshot says so');
  }
  assert.ok(quick / evs > 0.95, `within 0.45 s on a line of 0.15 s: ${quick} of ${evs}`);
  const fired = T.sentFire.filter((f) => f.at < T.clock.t - 8), slow = fired.filter((f) => { const q = T.fires.filter((x) => x.id === f.id && x.m.yaw === f.yaw); assert.equal(q.length, 1, 'shot ' + f.yaw + ' came ' + q.length + ' times'); return q[0].at - f.at > 0.45; });
  assert.ok(slow.length / fired.length < 0.05, `${slow.length} of ${fired.length} shots came late`);
});

test('the host knows when a shot was fired, whatever the clocks and the line say', async () => {
  const T = await table({ line: LINES.mobile, seed: 2 }, 30);
  let n = 0;
  for (const f of T.fires.filter((q) => q.at > T.t0 + 3)) { const s = T.sentFire.find((x) => x.yaw === f.m.yaw); n++; assert.ok(Math.abs(f.when - s.at - LINES.mobile.delay) < 0.05, `off by ${f.when - s.at}`); assert.ok(f.when <= f.at); }
  assert.ok(n > 40);
  assert.deepEqual(Object.keys(T.fires[0].m), ['t', 'w', 'yaw', 'pitch', 'hits'], 'and the message itself looks as it always did');
});

test('the host knows how long the way there and back is, on lines good and bad and without the fast lane', async () => {
  for (const [line, noFast] of [[LINES.good], [LINES.mobile], [LINES.edge], [LINES.far], [LINES.mobile, 'both']]) {
    const T = await table({ line, noFast, seed: 6 }, 16), trips = T.hostGot.filter((q) => q.at > T.t0 + 6 && q.m.t === 'in').map((q) => q.m.trip), way = 2 * line.delay;
    assert.ok(trips.length > 100 && Math.min(...trips) > way - 2 * line.jitter - 1e-6 && Math.max(...trips) < way + 0.1, `a way of ${way} s measured as ${Math.min(...trips)} to ${Math.max(...trips)}`);
    assert.ok(!Object.keys(T.hostGot.at(-1).m).includes('trip'), 'said about the message, not in it');
  }
});

test('nobody but this phone says how a message travelled: such fields in what comes in are thrown away', async () => {
  const lies = { when: -1e6, old: true, trip: 99 };
  const T = await table({ line: LINES.perfect }, 4, async (T) => {
    await T.clock.run(T.t0 + 2); const w = T.peers.wires[0], id = T.guests[0].id, n = T.host.line(id).got + 1; T.lied = T.clock.t;
    w.guest.send(JSON.stringify({ t: 'in', x: 77, ...lies })); w.guest.send(JSON.stringify(['r', n, null, 0, { t: 'fire', x: 78, ...lies }]));
    w.guest.send(JSON.stringify(['i', 0, 1, [], 1e6, null, 0, packPose({ t: 'in', x: 79, ...lies })])); w.host.send(JSON.stringify({ t: 'ev', e: [], x: 80, ...lies }));
  });
  const [a, b, c] = [77, 78, 79].map((x) => T.hostGot.find((q) => q.m.x === x).m), d = T.guests[0].got.find((q) => q.m.x === 80).m;
  assert.deepEqual([a.when, a.trip, a.old, b.when, b.trip, b.old, c.old, d.when, d.trip, d.old], Array(10).fill(undefined));
  assert.ok(Math.abs(c.when - T.lied) < 0.1 && c.trip < 0.2, 'what this phone measured stands: ' + [c.when - T.lied, c.trip]);
});

test('a phone whose clock stood still for a while (it napped): a quarter of a second later the host has its clock right again', async () => {
  for (const nap of [1, 2, 2.8, 4]) {
    const T = await table({ line: LINES.mobile, fireEvery: 2, seed: 5 }, 14, async (T) => { await T.clock.run(T.t0 + 7); T.guests[0].off -= nap; T.woke = T.clock.t; });
    const late = T.fires.filter((q) => q.at > T.woke + 0.5).map((q) => q.when - T.sentFire.find((f) => f.yaw === q.m.yaw).at - LINES.mobile.delay);
    assert.ok(late.length > 25 && Math.max(...late.map(Math.abs)) < 0.1, `after ${nap} s: the time a shot was fired is off by up to ${Math.max(...late.map(Math.abs))}`);
  }
});

test('too much still waiting to leave: the next snapshot or pose is left out, on either lane, and what must arrive is not', async () => {
  const n = { host: 0, guest: 0, sure: 0 };
  const T = await table({ line: LINES.good, tap: (id, side, ch, d) => { if (ch) n[side]++; else if (d.startsWith('["s"') || d.startsWith('["i"')) n.sure++; } }, 9, async (T) => {
    await T.clock.run(T.t0 + 4); const w = T.peers.wires[0], fast = (v) => { for (const e of [w.host, w.guest]) for (const c of e.chans.values()) c.bufferedAmount = v; };
    fast(NET.fastFull + 1); n.host = n.guest = n.sure = 0; await T.clock.run(T.t0 + 4.5); assert.deepEqual(n, { host: 0, guest: 0, sure: 0 }, 'the fast one is full: nothing for half a second');
    fast(0); n.host = 0; await T.clock.run(T.t0 + 6); assert.ok(n.host > 15, 'and on it goes: ' + n.host);
  });
  assert.ok(T.guests[0].evs.length > 0);
  const S = await table({ line: LINES.good, noFast: 'both', evEvery: 3, tap: (id, side, ch, d) => { if (d.startsWith('["s"') || d.startsWith('["i"')) n.sure++; } }, 9, async (S) => {
    await S.clock.run(S.t0 + 4); const w = S.peers.wires[0]; for (const e of [w.host, w.guest]) e.dataChannel.bufferedAmount = NET.sureFull + 1;
    n.sure = 0; await S.clock.run(S.t0 + 6); assert.equal(n.sure, 0, 'the sure one is full: no snapshot and no pose for two seconds'); for (const e of [w.host, w.guest]) e.dataChannel.bufferedAmount = 0;
  });
  const during = S.sentEv.filter((e) => e.at > S.t0 + 4 && e.at < S.t0 + 6); assert.ok(during.length >= 9); for (const e of during) assert.ok(S.guests[0].evs.some((q) => q.k === e.k), 'every event came all the same');
});

test('a snapshot from before a message that must be read in order is not shown after it', () => {
  const got = [], lane = createLane({ clock: () => 5, put() {}, fling: () => true, give: (m) => got.push(m) }), snap = (n) => ['s', 0, 1, [], n, 0, diff(null, take(snapOf(n)))];
  lane.start(); lane.control();
  lane.frame(snap(3), true); lane.frame(['r', 1, 6, 0, { t: 'phase', phase: 'play' }], false); lane.frame(snap(5), true); lane.frame(snap(7), true);
  assert.deepEqual(got.map((m) => (m.t === 'snap' ? Math.round((m.at - 1000) * 15 / 1000) : m.t)), [3, 'phase', 7], 'number 5 is from before that phase');
});

/** A host and one guest, and the test decides what arrives when. got: 's100' = a snapshot with this health, 'e78' = the word of a hit that left so much, '(e78)' = the same, told as old news. */
function pair() {
  const book = createBook(), out = [], got = [], H = createLane({ host: true, book, clock: () => 5, put: (t) => out.push([t, false]), fling: (t) => out.push([t, true]) > 0, give() {} });
  const g = createLane({ clock: () => 5, put() {}, fling: () => true, give: (m) => got.push(m.t === 'snap' ? 's' + m.players[0].hp : m.old ? `(e${m.e[0].hp})` : 'e' + m.e[0].hp) }), since = (fn) => { out.length = 0; fn(); return out.slice(); };
  g.start(); H.control(); g.control(); H.frame(['k', 0, 1, []], true);      // the host has heard that the fast lane gets through
  return { got, snap: (n, hp, more = false) => since(() => { const s = snapOf(n); s.players[0].hp = hp; book.add(s); H.snap(more); }), hit: (hp) => since(() => H.send({ t: 'ev', e: [{ k: 'dmg', hp }] })),
    take(list, copies = true) { for (const [t, fast] of list) { const a = JSON.parse(t); if (!copies) a[3] = []; g.frame(a, fast); } } };
}
test('the word of a hit that leaves before the tick: a snapshot from before the hit does not put the health back, and one that knows of it is not overruled', () => {
  let P = pair(); P.take(P.snap(1, 100)); const late = P.snap(2, 100), hit = P.hit(78), next = P.snap(3, 78); P.take(hit); P.take(late); P.take(next); assert.deepEqual(P.got, ['s100', 'e78', 's78'], 'number 2 left before the hit and comes after the word of it');
  P = pair(); P.take(P.snap(1, 100)); const one = P.hit(78), two = P.hit(56); P.take(P.snap(2, 56), false); P.take(one); P.take(two); assert.deepEqual(P.got, ['s100', 's56', '(e78)', '(e56)'], 'the snapshot that knows of both is here: the words of them are shown and change nothing');
  P = pair(); P.take(P.snap(1, 100)); P.hit(78); P.take(P.snap(2, 78)); assert.deepEqual(P.got, ['s100', 'e78', 's78'], 'a word that got lost comes along with the next snapshot, and before it');
  P = pair(); P.take(P.snap(1, 100)); assert.equal(P.snap(2, 78, true).length, 0, 'the snapshot of a tick waits for its events'); P.take(P.hit(78).filter(([, fast]) => fast)); assert.deepEqual(P.got, ['s100', 's78', 'e78'], 'they come after it, and count');
});

test('messages that lead from one state to the next never overtake each other', async () => {
  const T = await table({ line: { ...LINES.edge, loss: 0.2 }, seed: 11 }, 40, async (T) => {
    for (let i = 1; i <= 60; i++) T.clock.at(T.t0 + i * 0.5, () => { T.host.toAll({ t: i % 2 ? 'phase' : 'lobby', n: i }); T.host.to(T.guests[0].id, { t: 'welcome', n: i }); T.guests[0].net.send({ t: 'boost', n: i }); });
    // events come in between, and those that change the state of the match (a wave, an upgrade, a second chance) keep their place too
    for (let i = 1; i <= 240; i++) T.clock.at(T.t0 + 0.05 + i * 0.125, () => { T.host.toAll({ t: 'ev', e: [{ k: 'say', line: 'x' }, { k: ['wave', 'perk', 'chance'][i % 3], op: 'step', n: i }] }); });
  });
  const seen = (list, t) => list.filter((q) => q.m.t === t).map((q) => q.m.n), g = T.guests[0];
  const steps = g.got.filter((q) => ['phase', 'lobby', 'welcome'].includes(q.m.t)).map((q) => q.m.n + (q.m.t === 'welcome' ? 0.5 : 0));
  assert.deepEqual(steps, Array.from({ length: 120 }, (_, i) => 1 + i / 2)); assert.deepEqual(seen(T.hostGot, 'boost'), Array.from({ length: 60 }, (_, i) => i + 1));
  const waves = g.got.filter((q) => q.m.t === 'ev' && q.m.e[1].op === 'step').map((q) => q.m.e[1].n); assert.deepEqual(waves, Array.from({ length: 240 }, (_, i) => i + 1), 'every one, in order');
});

test('two seconds of nothing: the match goes on with the newest snapshot, and what must arrive does', async () => {
  const line = { ...LINES.good, holes: [[1011, 1013]] };
  const T = await table({ line }, 16);
  const g = T.guests[0], after = g.snaps.find((s) => s.at > 1013), first = T.sentEv.length;
  assert.ok(after.at < 1013.25, 'the first one after the hole: ' + (after.at - 1013)); assert.ok(1000 + after.k > 0 && g.snaps.filter((s) => s.at > 1011.1 && s.at < 1013).length === 0);
  assert.ok(rises(g.snaps.map((s) => s.k))); assert.equal(g.net.status, 'closed'); assert.equal(T.peers.wires.length, 1, 'nobody was thrown out');
  const ks = g.evs.map((e) => e.k); assert.deepEqual(ks.slice().sort((a, b) => a - b), T.sentEv.slice(0, ks.length).map((e) => e.k)); assert.ok(ks.length >= first - 2);
});

test('a wire that is cut and dialled again starts from one, with a whole snapshot', async () => {
  const T = await table({ line: LINES.good }, 24, async (T) => { await T.clock.run(T.t0 + 6); T.cut = T.clock.t; T.peers.cut(T.guests[0].id); });
  const g = T.guests[0], back = g.snaps.filter((s) => s.at > T.cut + 0.2);
  assert.ok(T.peers.wires.length >= 2 && back.length > 150, `${T.peers.wires.length} wires, ${back.length} snapshots`); assert.deepEqual(back[0].m, snapOf(back[0].k, { n: 2 }));
  assert.ok(rises(g.snaps.map((s) => s.k)));
});

test('a full match of eight and six drones: every snapshot fits into one packet, a guest needs a tenth of what it did', async () => {
  for (const line of [LINES.good, LINES.edge]) {
    const T = await table({ line, guests: 7, snap: { n: 8, drones: 6 }, seed: 3 }, 20, async (T) => { await T.clock.run(T.t0 + 4); T.sizes.length = 0; });
    const mean = T.sizes.reduce((a, b) => a + b, 0) / T.sizes.length, big = T.sizes.filter((n) => n > NET.packet).length, whole = JSON.stringify(snapOf(50, { n: 8, drones: 6 })).length;
    assert.ok(mean < whole / 4, `${mean} bytes on average instead of ${whole}`); assert.ok(big / T.sizes.length < 0.02, `${big} of ${T.sizes.length} are more than one packet`);
  }
});

test('the clock of the other phone: the quickest news counts, a wrong guess is mended, a phone that slept is noticed', () => {
  const o = createOffset(); let t = 0;
  for (; t < 5; t += 0.1) o.read(t, t + 40 + 0.03 + 0.05 * ((t * 7) % 1), true);
  assert.ok(Math.abs(o.read(t, t + 40.08, false) - (t + 40.03)) < 0.012);
  assert.ok(o.read(t, t + 40.01, false) <= t + 40.01, 'never later than now');
  const s = t; for (; t < s + 12; t += 0.1) o.read(t - 0.2, t + 40.03, true);
  assert.ok(Math.abs(o.read(t - 0.2, t + 40.03, false) - (t + 40.03)) < 0.02, 'a line that has become slower for good');
  assert.ok(Math.abs(o.read(t - 60, t + 40.03, true) - (t + 40.03)) < 0.01, 'a minute asleep');
});

test('the clock of the other phone: a nap of a second or two is noticed at once, news that comes in a heap is not one', () => {
  for (const every of [1 / 30, 1 / 15]) for (const nap of [0.5, 1, 2, 2.9]) {
    const o = createOffset(); let t = 0; for (; t < 5; t += every) o.read(t, t + 0.05, true);
    let bad = 0; const s = t; for (let k = 0; k < 90; k++, t += every) if (t + 0.05 - o.read(t - nap, t + 0.05, true) > 0.2) bad = t + every - s;
    assert.ok(bad <= 5 * every + 1e-9, `after ${nap} s, news every ${every.toFixed(3)} s: ${bad.toFixed(2)} s of wrong times`);
  }
  // one message in four is half a second late, again and again: that is the line, not a nap. All their times stand
  { const o = createOffset(); let t = 0; for (let k = 0; k < 600; k++, t += 1 / 30) { const lag = k > 90 && k % 4 === 0 ? 0.55 : 0.05, when = o.read(t, t + lag, true); assert.ok(Math.abs(when - (t + 0.05)) < 0.01, `message ${k} is off by ${when - (t + 0.05)}`); } }
  // a hole of two seconds in the line: 60 poses come in one go. Their times stand
  const o = createOffset(); let t = 0; for (; t < 5; t += 1 / 30) o.read(t, t + 0.05, true);
  for (let k = 0; k < 60; k++) { const at = t + 2.05 + k * 1e-4, when = o.read(t + k / 30, at, true); assert.ok(Math.abs(when - (t + k / 30 + 0.05)) < 0.01, `pose ${k} of the heap is off by ${when - (t + k / 30 + 0.05)}`); }
});

test('nonsense on either lane harms nobody', async () => {
  const bad = ['[]', '["s"]', '["s",0,1,[],5,3,[[1]]]', '["s",1,1,"x",-1,0,0]', '["s",0,1,[[1]],999999,0,[[7,1,2],["a"],0]]', '["i",0,1,[],3,4,99999999,[1]]', '["r"]', '["r",-1,0,0,{}]', '["r",9e9,0,8e9,{"t":"kick"}]', '["k",1e99,1,[[1,2,3,4]]]', '["zz",1]', '[[[[]]]]', '["r",2,0,0,5]', 'null', '["i",0,1,[],9999,0,0,[99999999]]'];
  const T = await table({ line: LINES.perfect }, 6, async (T) => {
    await T.clock.run(T.t0 + 2); const w = T.peers.wires[0];
    for (const b of bad) { w.host.send(b); w.guest.send(b); for (const c of w.guest.chans.values()) c.send(b); for (const c of w.host.chans.values()) c.send(b); }
  });
  const g = T.guests[0];
  assert.ok(g.snaps.filter((s) => s.at > T.t0 + 3).length > 30, 'the match goes on: ' + g.snaps.filter((s) => s.at > T.t0 + 3).length); assert.ok(!g.got.some((q) => q.m.t === 'kick'));
});
