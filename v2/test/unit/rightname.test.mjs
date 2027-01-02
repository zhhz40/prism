// The right name on the right friend when three or more play (SPEC 11.2.1, "Which of us is it?"): the compasses where no position tells, the clothes, and the plate that says no name while two fit about as well.
// The rules in numbers, and the real Client with the real Lock and a made-up finder; no browser. The numbers for whole matches come from the lab (six players, walking, aiming, shooting), not from here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile } from '../../src/core/store.js';
import { View } from '../../src/core/view.js';
import { Client, resolveVictim } from '../../src/client/client.js';
import { facing } from '../../src/client/sights.js';
import { Lock } from '../../src/render/lock.js';

const F = (id, o) => ({ id, x: 0, z: 0, acc: null, hp: 100, ...o });
const cam = (o) => ({ me: null, heading: 0, foes: [], range: 48, cone: 1, mode: 'cam', seen: true, size: 3, part: 0, near: 3, ...o });
const src = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');

test('a phone that points at me: how much more likely that makes its owner the one I see', () => {
  assert.ok(facing(0, 0.35) > 0.5 && facing(20, 0.35) > 0.3, 'two compasses and an aim are each a little wrong'); assert.ok(facing(60, 0.35) < 0 && facing(170, 0.35) < -0.4);
  assert.equal(facing(0, 0), 0, 'who never aims at me: their phone says nothing'); assert.equal(facing(25, 0.35), facing(-25, 0.35));
  assert.ok(facing(10, 0.9) > facing(10, 0.35), 'somebody who has just hit me is most likely aiming at me'); assert.ok(facing(170, 0.9) < -2, '... so whoever looks away is not them'); assert.ok(Math.abs(facing(170, 0.1)) < 0.2, 'somebody who is busy with another: looking away says little');
});

test('camera only, one spot for all: whoever points their phone at me is the one in my sights, not the one with the least health', () => {
  const a = F('a', { yaw: 180, hp: 90, aims: 0.35 }), b = F('b', { yaw: 20, hp: 10, aims: 0.35 }), c = F('c', { yaw: 300, hp: 50, aims: 0.35 });
  for (const foes of [[a, b, c], [c, b, a]]) assert.equal(resolveVictim(cam({ foes })).id, 'a');
  assert.equal(resolveVictim(cam({ foes: [a, b], heading: 200 })).id, 'b', 'I turn to the other side: now it is the other one');
  assert.equal(resolveVictim(cam({ foes: [a, b], heading: null })).id, 'b', 'no compass: nothing tells them apart, so the one with the least health, as before');
  assert.equal(resolveVictim(cam({ foes: [F('a', { hp: 80 }), F('b', { hp: 30 })] })).id, 'b', 'nor do their phones say where they point');
  assert.equal(resolveVictim(cam({ foes: [F('a', { yaw: 180, hp: 80, aims: 0.1 }), F('b', { yaw: 200, hp: 80, aims: 0.9 })] })).id, 'b', 'both point my way: the one who has just hit me');
  // a position is never asked for here, even where there is one
  const q = cam({ me: { x: 0, z: 0, acc: 5 }, foes: [F('far', { x: 0, z: 40, acc: 5, yaw: 180, aims: 0.35 }), F('here', { x: 0, z: -3, acc: 5, yaw: 0, aims: 0.35 })] }); assert.equal(resolveVictim(q).id, 'far');
});

test('camera only: nothing but the camera names anybody, and the last opponent is still tagged by whoever shows', () => {
  assert.equal(resolveVictim(cam({ seen: null, foes: [F('a', { yaw: 180 }), F('b')] })), null); assert.equal(resolveVictim(cam({ seen: false, foes: [F('a', { yaw: 180 })] })), null);
  assert.equal(resolveVictim(cam({ foes: [F('a', { yaw: 0, aims: 0.35 })], mates: [F('m', { yaw: 180, aims: 0.05 })] })).id, 'a', 'one opponent: a team-mate who looks at me takes no shot from them');
});

test('how sure is it? The gap to the next name, team-mates too', () => {
  const lead = (o) => { const q = cam(o); resolveVictim(q); return q.lead; };
  assert.equal(lead({ foes: [F('a'), F('b')] }), 0, 'nothing tells'); assert.ok(lead({ foes: [F('a', { yaw: 180, aims: 0.35 }), F('b', { yaw: 20, aims: 0.35 })] }) > 0.8);
  assert.equal(lead({ foes: [F('a')] }), Infinity, 'a duel'); assert.ok(lead({ foes: [F('a', { yaw: 180, aims: 0.35 }), F('b', { yaw: 20, aims: 0.35 })], mates: [F('m', { yaw: 180, aims: 0.35 })] }) < 0.1, 'my team-mate fits as well');
});

// ---- the real Client and Lock
const ORIGIN = { lat: 52, lon: 13 }, W = 844, H = 390, K = 1 / Math.tan(30 * U.DEG), PX = 0.5 * H * K, sent = [], R = { isAR: true, camera: null };
const ctx = { G, bus, C, Arena, U, R, Flow: { leave() { } }, mods: { Net: { send: (m) => sent.push(m) }, Input: { rumble() { } }, Lock }, query: new URLSearchParams('seed=7'), wall: () => Date.UTC(2026, 5, 15, 12) };
const NOBODY = { name: '', team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: null };
let T = 100, folk = [], ids = 0;
function room(others, { team = 0 } = {}) {
  if (G.phase !== 'home') setPhase('home'); resetMatch(); G.role = 'guest'; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  G.set = { mode: team ? 'team' : 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'cam', space: 'room', fair: false, lives: 0 }; G.lobby = { players: [], canStart: false, why: '' };
  G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg; G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false };
  G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, fix: null, acc: 999, camera: true, seen: false, box: null, found: null, others: [], vision: 'on', blind: false, dark: false, anchor: true, err: '' };
  View.w = W; View.h = H; resetSelf(); T += 60; G.now = T; G.dt = 0; folk = others.map((p) => ({ ...NOBODY, name: p.id.toUpperCase(), ...p })); ids = 0; Client.init(ctx); Lock.init(ctx);
  Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set: { ...G.set }, countdown: 4, origin: null });
  const s = Math.sin(0), c = Math.cos(0), P = new Array(16).fill(0); P[0] = K / (W / H); P[5] = K; P[10] = -1; P[11] = -1; R.camera = { projectionMatrix: { elements: P }, matrixWorld: { elements: [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 1.6, 0, 1] } };
  Lock.update(1 / 60, T); snap(team); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 }] }); Client.onMessage({ t: 'phase', phase: 'play', n: 1, set: { ...G.set }, countdown: 0, origin: null });
  play(0.1, null, team); sent.length = 0;
}
const snap = (team = 0) => Client.onMessage({ t: 'snap', at: Math.round(T * 1000), left: 200, players: [{ ...NOBODY, id: 'me', name: 'Ada', team }, ...folk.map((p) => ({ ...p, at: Math.round(T * 1000) - 50 }))], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
/** `secs` of play with somebody three metres away under the dot (null: nobody). dye: what the looks have read of their clothes; no: the finder's number for them; also: a second one it follows, { id, yaw, miss }. */
function play(secs, on, team = 0, dye = null, no = 1, also = null) {
  for (let i = 0, n = Math.max(1, Math.round(secs * 60)); i < n; i++) {
    T += 1 / 60; G.now = T; G.dt = 1 / 60; if (i % 6 === 0) snap(team);
    if (i % 7 === 0) { const p = G.pose, h = 1.7 * PX / 3, b = { x: W / 2 - h * 0.17, y: H * 0.2, w: h * 0.34, h }; p.seen = !!on; p.box = on ? { ...b, m: 3, away: 3, part: 0, id: no, yaw: 0, score: 0.8, cut: false, body: { ...b } } : null; p.found = on ? { yaw: 0, pitch: -5, hw: 4, hh: 20, at: T, m: 3, part: 0, away: 3, id: no } : null; p.others = on ? [{ id: no, yaw: 0, away: 3, m: 3, part: 0, at: T, miss: 0, late: false, body: { ...b }, dye: dye || new Float64Array(8), dyes: dye ? 3 : 0 }] : []; if (also) p.others.push({ away: 3, m: 3, part: 0, at: T, miss: 0, late: false, body: { ...b, x: b.x + 90 }, dye: new Float64Array(8), dyes: 0, ...also }); }
    Client.update(1 / 60, T); Lock.update(1 / 60, T);
  }
}
const named = () => (G.self.target ? G.self.target.id : null);

test('in a Room with three friends: the name under the dot is that of the friend who points a phone at me', () => {
  room([{ id: 'p2', yaw: 185, hp: 90 }, { id: 'p3', yaw: 40, hp: 20 }, { id: 'p4', yaw: 290, hp: 60 }]); play(0.6, true); assert.equal(named(), 'p2', 'not the one with the least health'); assert.equal(Lock.id, 'p2'); assert.equal(Lock.vague, false);
  folk[0].yaw = 30; folk[1].yaw = 175; play(0.6, true); assert.equal(named(), 'p3', 'somebody else turns to me');
});

test('two fit about as well: the plate over them says no name, and the shot still goes to one of the two', () => {
  room([{ id: 'p2', yaw: 182 }, { id: 'p3', yaw: 176 }]); play(0.6, true); assert.ok(['p2', 'p3'].includes(named())); assert.equal(Lock.vague, true); assert.equal(G.self.target.vague, true);
  G.self.nextFire = 0; sent.length = 0; G.input.fire = true; play(1 / 60, true); G.input.fire = false; assert.equal(sent.find((m) => m.t === 'fire').hits.length, 1, 'never a shot less');
  folk[1].yaw = 20; play(0.5, true); assert.equal(named(), 'p2'); assert.equal(Lock.vague, false, 'and when one of them turns away the name comes');
  folk.length = 1; play(0.5, true); assert.equal(Lock.vague, false, 'one opponent: always their name');
  play(0.5, false); assert.equal(G.self.target, null);
});

test('a duel, and the finder follows my friend as two for a moment: whoever of them has his name, it does not go from the plate, for only he can be meant', () => {
  for (const miss of [0, 1]) {
    room([{ id: 'p2', yaw: 180 }]); play(0.6, true, 0, null, 2); assert.equal(named(), 'p2'); assert.equal(Lock.vague, false);
    let gone = 0; for (let i = 0; i < 40; i++) { play(1 / 60, true, 0, null, 1, { id: 2, yaw: 6, miss }); if (Lock.vague || !G.self.target || G.self.target.vague || named() !== 'p2') gone++; } assert.equal(gone, 0, `frames without his name (miss ${miss})`);
  }
  // with two opponents the other one can be meant: there it stays unsaid as before
  room([{ id: 'p2', yaw: 180 }, { id: 'p3', yaw: 176 }]); play(0.6, true, 0, null, 1, { id: 2, yaw: 6 }); assert.equal(G.self.target.vague, true);
});

test('whoever has just hit me is most likely the one I have turned to', () => {
  room([{ id: 'p2', yaw: 150 }, { id: 'p3', yaw: 181 }]); play(0.3, true); const before = named(), other = 'p2'; assert.equal(before, 'p3');
  Client.onMessage({ t: 'ev', e: [{ k: 'dmg', to: 'me', by: other, amt: 10, hp: 90, src: 'pulse', zone: 'body' }, { k: 'dmg', to: 'p9', by: before, amt: 10, hp: 90, src: 'pulse', zone: 'body' }] }); play(0.3, true); assert.equal(named(), other);
  play(6, true); assert.equal(named(), before, 'after a few seconds that says nothing any more');
});

test('no name on a plate means no name: Actors and the play screen both ask how sure it is', () => {
  const a = src('render/actors.js'), h = src('hud/hud.js'); assert.ok(/Lock\.vague/.test(a), 'the plate over them'); assert.ok(/t\.vague/.test(h), 'the name under the dot');
});
