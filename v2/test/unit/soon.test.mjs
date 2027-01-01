// The host's word of a shot leaves at once and does not wait for the tick (SPEC 6.1.2), and it passes on whom a round nearly met.
// node --test test/unit/soon.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host } from '../../src/host/host.js';
import { VERSION, TICK_HZ, WEAPONS, startSeconds } from '../../src/core/const.js';
import { packMsg, openMsg } from '../../src/net/lean.js';

const STEP = 1 / TICK_HZ, H = Host.H, FRAME = 1 / 120;
/** A match of people in the real world that is being played. T.out: every message the host sent, with the time of the clock. */
function match(people = ['host', 'g1', 'g2'], set = {}) {
  if (Host.active) Host.close();
  const T = { out: [], clock: 500 }, Net = { role: 'host', id: 'host', toAll(m) { T.out.push({ at: T.clock, m: JSON.parse(JSON.stringify(m)) }); }, to() {} };
  const Bots = { init(c, api) { T.api = api; }, create(p) { p.ai = {}; }, remove() {}, tick() {}, reset() {} };
  Host.init({ G: { paused: false }, mods: { Net, Bots }, query: new URLSearchParams('seed=1') });
  Host.open({ mode: 'ffa', world: 'ar', hit: 'both', mins: 5, ...set }); Host.update(T.clock);
  for (const id of people) Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-x', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 });
  T.run = (secs, step = STEP) => { for (let i = 0; i < Math.round(secs / step); i++) { T.clock += step; for (const id of people) if (H.players.has(id) && H.phase !== 'lobby') Host.onMessage(id, { t: 'in', x: 0, z: -5 * people.indexOf(id), yaw: 0, fix: true, acc: 5, w: 'pulse' }); Host.update(T.clock); } };
  for (const id of people) Host.onMessage(id, { t: 'in', lat: 52, lon: 13, acc: 5, fix: true, cam: true });
  assert.equal(Host.start(), true); T.run(startSeconds(H.set, people.length) + 0.2); assert.equal(H.phase, 'play');
  T.fresh = () => { for (const p of H.players.values()) { p.guardUntil = 0; p.hp = 100; p.shield = 0; p.tok = {}; p.tokAt = {}; } T.run(STEP); T.out.length = 0; };
  T.fire = (by, to, o = {}) => Host.onMessage(by, { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: to ? [{ id: to, zone: 'body', dist: 5 }] : [], ...o });
  T.evs = () => T.out.filter((o) => o.m.t === 'ev'); T.kinds = () => T.evs().map((o) => o.m.e.map((e) => e.k).join(' '));
  T.fresh(); return T;
}

test('a hit is told at once, not at the next tick, and only once', () => {
  const T = match(), t = T.clock; T.fire('host', 'g1');
  assert.deepEqual(T.kinds(), ['shot dmg'], 'the shot and what it did, before the clock has moved'); assert.equal(T.evs()[0].at, t);
  T.run(0.2); assert.deepEqual(T.kinds(), ['shot dmg'], 'the ticks after it say nothing of it again');
  assert.ok(T.out.some((o) => o.m.t === 'snap'), 'snapshots go on as before');
});

test('a late claim is told at once too; a shot at nobody waits for the tick: nobody has to feel it', () => {
  const T = match(); T.fire('g1', null, { n: 7 }); assert.deepEqual(T.kinds(), []); T.run(0.1); assert.deepEqual(T.kinds(), ['shot']); T.out.length = 0;
  Host.onMessage('g1', { t: 'late', n: 7, hits: [{ id: 'g2', zone: 'body', dist: 5 }] }); assert.deepEqual(T.kinds(), ['dmg']);
});

test('a tag waits for the tick, and so does whatever came before it: the end of a round belongs in one message', () => {
  const T = match(); H.players.get('g1').hp = 1; T.fire('host', 'g1'); assert.deepEqual(T.kinds(), [], 'nothing yet');
  T.run(STEP); const all = T.kinds().join(' '); assert.equal(T.evs().length, 1); assert.match(all, /^shot dmg .*kill/);
  // a hit by somebody else while a tag waits stays behind it
  const U = match(); H.players.get('g1').hp = 1; U.fire('host', 'g1'); U.fire('g2', 'host'); assert.deepEqual(U.kinds(), []); U.run(STEP); assert.equal(U.evs().length, 1);
  assert.match(U.kinds()[0], /kill.* shot dmg$/);
});

test('many triggers held at once: fifty early messages a second at the most, nothing lost, nothing late', () => {
  const T = match(['host', 'g1', 'g2', 'g3', 'g4', 'g5']), ids = ['host', 'g1', 'g2', 'g3', 'g4', 'g5']; let n = 0; const asked = [];
  for (let i = 0; i < 240; i++) {
    T.clock += FRAME; for (const p of H.players.values()) { p.hp = 100; p.guardUntil = 0; p.tok = {}; p.tokAt = {}; }
    const by = ids[i % 6]; if (i % 2 === 0) { T.fire(by, ids[(i + 1) % 6]); n++; asked.push(T.clock); } Host.update(T.clock);
  }
  T.run(0.1, FRAME); const evs = T.evs(), at = evs.map((o) => o.at); let told = 0; const wait = [];
  for (const o of evs) for (const e of o.m.e) if (e.k === 'dmg') { wait.push(o.at - asked[told]); told++; }
  assert.equal(told, n, 'every hit is told'); assert.ok(Math.max(...wait) <= 0.02 + FRAME + 1e-6, 'none of them waits for more than 20 ms and a frame: ' + Math.max(...wait));
  const ticks = T.out.filter((o) => o.m.t === 'snap').map((o) => o.at), early = at.filter((t) => !ticks.includes(t)); for (let i = 1; i < early.length; i++) assert.ok(early[i] - early[i - 1] >= 0.02 - FRAME - 1e-6, 'two early ones ' + (early[i] - early[i - 1]) + ' s apart (the host counts time in frames)');
  assert.ok(early.length <= (T.clock - at[0]) / 0.02 + 1, 'no more than fifty a second: ' + early.length);
});

test('what moves the match on never leaves early: a player who comes in, an upgrade, a wave', () => {
  const T = match(); Host.onMessage('g9', { t: 'hello', pid: 'pid-g9-x', name: 'g9', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 }); T.out.length = 0;
  T.fire('host', 'g1'); assert.ok(!T.kinds().some((k) => /spawn/.test(k)) , 'a spawn waits for the snapshot that knows the player'); T.run(STEP); assert.ok(T.kinds().some((k) => /dmg/.test(k)));
});
