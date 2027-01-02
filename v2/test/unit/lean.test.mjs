// The short form of snapshots (src/net/lean.js): whatever goes in comes back out exactly, and it stays small.
import test from 'node:test';
import assert from 'node:assert/strict';
import { take, give, diff, join, packMsg, openMsg, packPose, openPose } from '../../src/net/lean.js';
import { rngOf } from './line.mjs';

const wire = (v) => JSON.parse(JSON.stringify(v)), size = (v) => Buffer.byteLength(JSON.stringify(v));
const r1 = (v) => Math.round(v * 10) / 10 + 0, r2 = (v) => Math.round(v * 100) / 100 + 0;

const NAMES = ['Ada', 'Bo', 'Cleo of the Hill', 'Дан', '小明', 'Eve', 'Finn', 'Gus'];
function player(i, o = {}) {
  return { id: i ? 'pabc12' + i : 'host', name: NAMES[i % 8], team: 1 + (i % 2), bot: 0, skin: 'stock', beam: 'stock', mk: 1, w: 'pulse', x: r2(i * 3.37 - 9), z: r2(5 - i * 1.21), yaw: r1(i * 41.3), pitch: -2.5,
    ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0, at: 1000, ...o };
}
const drone = (i, o = {}) => player(i, { id: 'b' + i, name: 'Drone ' + i, bot: 2, team: 2, ...o });
const snap = (players, o = {}) => ({ t: 'snap', at: 1000, left: 300, players, ents: { turrets: [], drops: [], zone: null, wave: null, ...o.ents }, score: { 1: 0, 2: 0 }, ...o.top });

test('a full snapshot comes back exactly as it was, whatever is in it', () => {
  const m = snap([player(0), player(1, { acc: null, at: 800 }), drone(1, { boss: 'warden', hpMax: 900, hp: 850 }), drone(2, { perk: 'medic', hpMax: 1, hp: 1 })], { ents: {
    turrets: [{ id: 't1', owner: 'host', team: 1, x: 1.25, z: -3, yaw: 359.9, hp: 80 }], drops: [{ id: 'd1', kind: 'medkit', x: 0, z: 0.01, state: 'falling' }],
    zone: { x: 1, z: 2, r: 6, owner: 0, cap: 1, prog: 0.33, contested: true }, wave: { n: 5, left: 3, next: 0, boss: 'warden', perks: { medic: 1, overclock: 0 }, pick: 2.1, chance: 0 } } });
  assert.deepEqual(give(join(null, wire(diff(null, take(m))))), m);
});

test('fields nobody told this file about, odd values and missing ones survive too', () => {
  const m = snap([player(0, { newThing: { deep: [1, 2, null] }, hp: 33.333, x: 'far', ads: null }), (() => { const p = player(1); delete p.beam; delete p.at; return p; })()], { top: { later: 'yes', left: null }, ents: { walls: [1, 2] } });
  const q = take(m), back = give(join(null, wire(diff(null, q))));
  assert.deepEqual(back, m);
  const n = wire(m); n.players[0].newThing = 7; delete n.later; n.players[1].beam = 'neon'; n.ents.walls = [];
  assert.deepEqual(give(join(q, wire(diff(q, take(n))))), n, 'and what changes about them');
});

test('what is no snapshot is left alone', () => {
  for (const m of [null, {}, { t: 'snap', n: 1 }, { t: 'snap', players: [] }, { t: 'ev', e: [] }, snap([player(0), player(0)]), snap([{ ...player(0), id: 7 }]), snap([], { ents: { zone: 3 } })]) assert.equal(take(m), null);
});

test('a thousand random steps: every difference leads to the same snapshot, from any snapshot the other side has', () => {
  const rng = rngOf(3), kept = []; let world = [player(0), player(1), player(2)], n = 3, t = 1000, zone = null, turrets = [];
  for (let i = 0; i < 1000; i++) {
    t += rng() < 0.9 ? 67 : 0;
    if (rng() < 0.03 && world.length < 12) world.push(rng() < 0.5 ? drone(++n) : player(++n));
    if (rng() < 0.03 && world.length > 1) world.splice(Math.floor(rng() * world.length), 1);
    if (rng() < 0.02) world.reverse();
    world = world.map((p) => ({ ...p, at: t - Math.floor(rng() * 200), ...(rng() < 0.8 ? { x: r2(p.x + rng() - 0.5), z: r2(p.z + rng() - 0.5), yaw: r1(rng() * 360), pitch: r1(rng() * 40 - 20) } : {}),
      ...(rng() < 0.1 ? { hp: Math.floor(rng() * 100), alive: rng() < 0.8, w: rng() < 0.5 ? 'volt' : 'pulse', acc: rng() < 0.3 ? null : 12, score: Math.floor(rng() * 5000), guard: rng() < 0.5 } : {}) }));
    if (rng() < 0.05) zone = zone ? null : { x: 3, z: -4, r: 5, owner: 0, cap: 0, prog: 0, contested: false };
    if (zone) zone = { ...zone, prog: r2(rng()) };
    if (rng() < 0.05) turrets = turrets.length ? [] : [{ id: 't' + i, owner: 'host', team: 0, x: r2(rng() * 9), z: 1, yaw: r1(rng() * 360), hp: 50 }];
    const m = wire(snap(world, { top: { at: t, left: r1(300 - i / 15) }, ents: { zone, turrets } })), q = take(m), base = kept.length ? kept[Math.floor(rng() * kept.length)] : null;
    const there = join(base && base.there, wire(diff(base && base.here, q)));
    assert.deepEqual(give(there), m);
    kept.push({ here: q, there }); if (kept.length > 30) kept.shift();
  }
});

test('what the reader does with a snapshot never reaches the one the next is built on', () => {
  const m = snap([player(0)], { ents: { wave: { n: 1, left: 3, next: 0, boss: null, perks: { medic: 1 }, pick: 0, chance: 0 } } }), q = join(null, wire(diff(null, take(m)))), got = give(q);
  got.ents.wave.perks.medic = 99; got.score[1] = 5; got.players[0].x = 77;
  assert.deepEqual(give(q), m);
});

test('a broken list is refused, never half read', () => {
  const m = snap([player(0), player(1)]), q = take(m), moved = wire(m); moved.players[1].x += 1; const d = wire(diff(q, take(moved)));
  assert.equal(join(null, d), null, 'a difference to something this side does not have');
  for (const bad of [null, 5, {}, [], [5], [0, 5], [0, [0, [9, 1, 2]]], [0, [0, [0, 1]]], [0, [0, [0, 1, 2, 3]]], [0, [['x', 'y']]], [0, 0, 0, 0, 0, 0, 0, 0], [[1, null]], [0, [0, [0, 'a', 1]]]]) assert.equal(join(q, bad), null, JSON.stringify(bad));
  assert.deepEqual(give(join(q, wire(diff(q, q)))), m, 'and a list that says nothing has changed is no broken one');
});

test('eight people and four drones who all move fit into one packet many times over', () => {
  const all = [...Array(8).keys()].map((i) => player(i)).concat([1, 2, 3, 4].map((i) => drone(i)));
  const a = snap(all), b = snap(all.map((p, i) => ({ ...p, x: r2(p.x + 0.29), z: r2(p.z - 0.17), yaw: r1((p.yaw + 11.3) % 360), pitch: r1(p.pitch + 1.7), at: 1067 - (i * 13) % 90 })), { top: { at: 1067, left: 299.9 } });
  assert.ok(size(a) > 3500, 'the readable one: ' + size(a));
  assert.ok(size(diff(take(a), take(b))) < 330, 'the difference: ' + size(diff(take(a), take(b))));
  assert.ok(size(diff(null, take(snap(all.slice(0, 8))))) < 1000, 'and everything about eight people: ' + size(diff(null, take(snap(all.slice(0, 8))))));
});

test('events of a fight: the frequent ones are short, all of them come back exactly', () => {
  const e = [{ k: 'shot', by: 'pabc123', w: 'pulse', o: [12.34, 1.62, -3.21], d: [0.1234, -0.0123, 0.9923], len: 34.21, n: 1, hits: [{ id: 'b1', zone: 'body', p: [12.34, 1.1, -3.2] }] },
    { k: 'shot', by: 'b1', w: 'scatter', o: [0, 1.62, 0], d: [0, 0, -1], len: 24, n: 8, hits: [{ turret: 't1', zone: 'body', p: [1, 0.7, 2] }, { id: 'host', zone: 'head', p: [1, 1.64, 2] }] },
    { k: 'shot', by: 'b1', w: 'pulse', o: [0, 2.5, 0], d: [0, 0, -1], len: 24, n: 1, hits: [] },
    { k: 'dmg', to: 'b1', by: 'host', amt: 22, src: 'pulse', zone: 'body', hp: 78, absorbed: 0 }, { k: 'energy', id: 'host', amt: 2, why: 'tag' }, { k: 'say', line: 'go', to: null },
    { k: 'shot', by: 'b1', w: 'pulse', o: [0, 1.62, 0], d: [0, 0, -1], len: 24, n: 1, hits: [], extra: 1 }, { k: 'shot', by: 'b1' }, { k: 'dmg', to: 'b1', by: 'host', amt: 1.5, src: 'pulse', zone: 'body', hp: 1 }];
  const m = { t: 'ev', e }, short = wire(packMsg(m));
  assert.deepEqual(openMsg(short), m);
  assert.ok(Array.isArray(short.e[0]) && size(short.e[0]) < size(e[0]) * 0.55 && Array.isArray(short.e[2]) && Array.isArray(short.e[3]) && !Array.isArray(short.e[6]) && !Array.isArray(short.e[7]), 'only what can be said exactly is shortened: ' + size(short.e[0]));
  assert.deepEqual(openMsg({ t: 'ev', e: [['?', 1], ['s'], ['d', 1], { k: 'say', line: 'go', to: null }] }), { t: 'ev', e: [{ k: 'say', line: 'go', to: null }] }, 'nonsense is left out');
  const lobby = { t: 'lobby', players: [] }; assert.equal(packMsg(lobby), lobby); assert.equal(openMsg(lobby), lobby);
});

test('a round that went past somebody: a few letters after the shot, and a page that does not know them leaves them out', () => {
  const m = { t: 'ev', e: [{ k: 'shot', by: 'pabc123', w: 'pulse', o: [1, 1.62, 2], d: [0, 0, -1], len: 90, n: 1, hits: [] }, { k: 'near', by: 'pabc123', to: 'pdef456', off: -12 }] }, short = wire(packMsg(m));
  assert.deepEqual(openMsg(short), m); assert.ok(size(short.e[1]) <= 32, size(short.e[1]) + ' characters'); assert.equal(short.e[1].length, 4, 'a list of its own: what an older page does not know it skips, and the shot before it is what it was');
});

test('a pose is short and exact, with or without a place', () => {
  for (const m of [{ t: 'in', x: 1.25, z: -3.5, yaw: 270.1, pitch: -12.3, w: 'pulse', ads: true, fix: true, acc: 0, seen: null }, { t: 'in', lat: 52.123456, lon: 13.1, acc: 12.3, fix: true, cam: false },
    { t: 'in', lat: null, lon: null, acc: null, fix: false, cam: true }, { t: 'in', x: 0.123, z: 1, wish: [1] }, { t: 'in', x: 1, z: 1, dark: true }, { t: 'in', x: 1, z: 1, dark: true, see: ['p3', 31, 42, 3, 60, 512, -14], still: true }, { t: 'in' }]) assert.deepEqual(openPose(wire(packPose(m))), m);
  assert.ok(size(packPose({ t: 'in', x: 1.25, z: -3.5, yaw: 270.1, pitch: -12.3, w: 'pulse', ads: true, fix: true, acc: 0, seen: null })) < 50);
  for (const bad of [null, 4, [], [1], [1, 2, 3], ['a']]) assert.equal(openPose(bad), null);
});

test('a page that is a version older at the other end: what a pose has gained since stands where the older one keeps "the rest", as a plain number, and is skipped', () => {
  // an older page reads 12 fields and then one cell of others, which it only takes when it is a list. Do not move `dark`, and a next field needs the same thought
  assert.deepEqual(wire(packPose({ t: 'in', x: 1, z: 1, dark: true })), [1 | 2 | 1 << 12, 100, 100, 1]);
  assert.deepEqual(wire(packPose({ t: 'in', x: 1, z: 1 })), [3, 100, 100], 'by day nothing is sent');
  assert.notEqual(openPose([3 | 1 << 12, 100, 100, [{ wish: 1 }]]).dark, true, 'and what an older one packs there is no night');
});
