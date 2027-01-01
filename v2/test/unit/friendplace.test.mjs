// What my phone shows and sounds of a friend who shoots, throws and comes back in, in the real world (SPEC 13.24): through the live Client, with made-up messages of a host and made-up looks of the camera.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile } from '../../src/core/store.js';
import { View } from '../../src/core/view.js';
import { Client } from '../../src/client/client.js';
import { Where, SEEN, TOLD } from '../../src/client/whereis.js';
import { Ties } from '../../src/client/ties.js';

const { EYE } = C, ORIGIN = { lat: 52, lon: 13 }, sent = [], log = []; let T = 100;
for (const k of ['shot', 'damage', 'gadget', 'boom', 'reload', 'spawn', 'near']) bus.on(k, (e) => log.push({ k, e }));
const got = (k) => log.filter((x) => x.k === k).map((x) => x.e), last = (k) => got(k).pop(), off = (a, b) => Math.abs(U.angDiff(a, b));
const ctx = { G, bus, C, Arena, U, R: { isAR: true, camera: null }, Flow: { leave() {} }, mods: { Net: { send: (m) => sent.push(m) }, Input: { rumble() {} } }, query: new URLSearchParams('seed=7'), wall: () => Date.UTC(2026, 5, 15, 12) };
const ROW = { name: '', team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 10, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0 };
const say = (...e) => Client.onMessage({ t: 'ev', e });
/** folk: { id, x, z, acc (null: nobody knows), yaw, bot, adrift }; me: { acc } or null (no fix). */
function match({ me = { acc: 10 }, folk, space = 'yard' }) {
  if (G.phase !== 'home') setPhase('home'); resetMatch(); G.role = 'guest'; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  G.set = { mode: 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'both', space, fair: false, lives: 0 }; G.lobby = { players: [], canStart: false, why: '' };
  G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg;
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false };
  const at = U.fromArena(0, 0, ORIGIN); G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, fix: me ? { lat: at.lat, lon: at.lon, acc: me.acc, t: 0 } : null, acc: me ? me.acc : 999, camera: true, seen: false, box: null, found: null, others: [], vision: 'on', blind: false, dark: false, anchor: !me, err: '' };
  View.w = 844; View.h = 390; resetSelf(); T += 60; G.now = T; G.dt = 0; Client.init(ctx);
  Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set: { ...G.set }, countdown: 4, origin: ORIGIN });
  const snap = () => Client.onMessage({ t: 'snap', left: 200, players: [{ ...ROW, id: 'me', name: 'Ada' }, ...folk.map((p) => ({ ...ROW, name: p.id, acc: 10, ...p }))], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
  snap(); say({ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 }); Client.onMessage({ t: 'phase', phase: 'play', n: 1, set: { ...G.set }, countdown: 0, origin: ORIGIN });
  const run = (sec) => { for (let i = 0; i < Math.round(sec * 60); i++) { T += 1 / 60; G.now = T; G.dt = 1 / 60; if (i % 5 === 0) snap(); G.self.energy = 10; each(); Client.update(1 / 60, T); } };
  let each = () => {}; run(0.4); sent.length = 0; log.length = 0; return { run, snap, each: (f) => { each = f; } };
}
/** Under my dot: a friend `away` metres off in the direction I point. */
const under = (away) => () => { G.pose.seen = true; G.pose.box = { x: 380, y: 60, w: 80, h: 250, score: 0.8, m: away, part: 0, away, id: 1, cut: false, yaw: 0, body: { x: 380, y: 60, w: 80, h: 250 } }; G.pose.found = { yaw: 0, pitch: -3, hw: 2, hh: 8, at: G.now, m: away, away, part: 0, id: 1, miss: 0 }; };
const aim = (yaw) => [Math.sin(yaw * U.DEG), 0, -Math.cos(yaw * U.DEG)];
/** The word of the host: this one shot that way; and, hit, it was me. */
const shot = (by, yaw, hit = true, o = [0, EYE, 0]) => ({ k: 'shot', by, w: 'pulse', o, d: aim(yaw), len: 60, n: 1, hits: hit ? [{ id: 'me', zone: 'body', p: [0, 1.15, 0] }] : [] });
const hurt = (by, src = 'pulse') => ({ k: 'dmg', to: 'me', by, amt: 10, hp: 90, src, zone: 'body' });
const flame = () => { const o = last('shot').o; return { yaw: U.bearing(G.self.x, G.self.z, o[0], o[2]), dist: Math.hypot(o[0] - G.self.x, o[2] - G.self.z), up: o[1] }; };

test('hit from behind by a friend whom GPS has in front: the arc, the sound and the tracer come from behind', () => {
  match({ folk: [{ id: 'b', x: 2, z: -6, yaw: 4 }] }); say(shot('b', 4, true, [2, EYE, -6]), hurt('b'));
  assert.ok(off(last('damage').fromYaw, 184) < 20, 'from ' + last('damage').fromYaw); assert.equal(last('shot').sure, TOLD); assert.ok(off(flame().yaw, last('damage').fromYaw) < 6);
  assert.ok(off(G.self.lastDamageYaw, 184) < 20); const s = last('shot'), to = Math.atan2(s.d[0], -s.d[2]) / U.DEG; assert.ok(off(to, last('damage').fromYaw + 180) < 8, 'and it flies to me'); assert.ok(s.len > 1);
});

test('hit in a room, where nobody has a fix: all four sides', () => {
  match({ me: null, folk: [{ id: 'b', x: 0, z: 0, acc: null }], space: 'room' });
  for (const yaw of [180, 270, 0, 90]) { say(shot('b', yaw), hurt('b')); assert.ok(off(last('damage').fromYaw, yaw + 180) < 2, yaw + ' -> ' + last('damage').fromYaw); assert.ok(flame().dist > 2); }
});

test('the camera has him: everything is where it has him, at the height of his hands', () => {
  const M = match({ folk: [{ id: 'b', x: 9, z: -8, yaw: 180 }] }); M.each(under(5)); M.run(0.3); say(shot('b', 190, true, [9, EYE, -8]), hurt('b'));
  assert.equal(last('shot').sure, SEEN); assert.ok(off(last('damage').fromYaw, 0) < 0.5); assert.ok(off(flame().yaw, 0) < 3 && Math.abs(flame().dist - 5) < 0.2, JSON.stringify(flame()));
  assert.ok(flame().up > 0.9 && flame().up < 1.5, 'up ' + flame().up);
  say(shot('b', 200, false, [9, EYE, -8])); assert.equal(last('shot').sure, SEEN); assert.ok(off(flame().yaw, 0) < 3, 'a shot that hits nobody starts there too');
});

test('nobody knows where he is: no side, no place, and nothing is made up', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null, adrift: true }], space: 'room' });
  say(shot('b', 180), hurt('b')); assert.equal(last('shot').sure, 0); assert.equal(last('damage').fromYaw, null); assert.equal(G.self.lastDamageYaw, null);
  G.pose.heading = null; M.run(0.2); say(shot('b', 180), hurt('b')); assert.equal(last('damage').fromYaw, null);
  match({ folk: [{ id: 'b', x: 5, z: 0 }] }); say(shot('b', 90, false, [5, EYE, 0])); assert.equal(last('shot').sure, 0, 'GPS with 10 m error says nothing at 5 m, and he has not hit me'); assert.equal(last('shot').hit, null, 'nor does his round leave a mark on a wall of mine');
});

test('a hit that the host counts a moment later comes from where that shot came from', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); say(shot('b', 90, false)); M.run(0.3); say(hurt('b')); assert.ok(off(last('damage').fromYaw, 270) < 2, 'from ' + last('damage').fromYaw);
});

test('a friend hits another friend: the tracer goes from where the one is seen to where the other one is, and not to a GPS place', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }, { id: 'c', acc: null }], space: 'room' });
  G.players.get('b')._tagId = 1; G.players.get('c')._tagId = 2; const see = (id, yaw, away) => ({ id, yaw, pitch: -3, away, m: away, part: 0, at: G.now, miss: 0, late: false, who: null });
  M.each(() => { G.pose.others = [see(1, -20, 4), see(2, 25, 3)]; }); M.run(0.2); say({ ...shot('b', 90), hits: [{ id: 'c', zone: 'body', p: [0, 1.15, 0] }] });
  const p = last('shot').hit.p; assert.ok(off(U.bearing(0, 0, p[0], p[2]), 25) < 2 && Math.abs(Math.hypot(p[0], p[2]) - 3) < 0.2, p.join(' ')); assert.ok(off(flame().yaw, -20) < 4);
});

test('his phone saw the round go past me: he is over there, and it goes by on that side of me', () => {
  match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); const past = (dm, o = {}, yaw = 180) => { log.length = 0; say({ ...shot('b', yaw, false) }, { k: 'near', by: 'b', to: 'me', off: dm, ...o }); return last('near'); };
  for (const dm of [-8, 12]) { const n = past(dm), s = last('shot'); assert.equal(s.sure, TOLD, 'he pointed past me'); assert.ok(off(flame().yaw, 0) < 4); assert.ok(Math.abs(n.miss - Math.abs(dm) / 10) < 1e-9 && Math.abs(n.x + dm / 10) < 1e-6 && Math.abs(n.z) < 1e-6, 'he faces me from the north, his right is my west: ' + n.x); assert.ok(n.d[2] > 0.999 && n.w === 'pulse'); }
  past(-8, {}, 270); assert.ok(off(flame().yaw, 90) < 4, 'from the east');
  for (const o of [{ to: 'c' }, { by: 'c' }, { off: 'x' }]) assert.equal(past(5, o), undefined, JSON.stringify(o)); G.now += 5; past(5, { to: 'c' }); assert.equal(last('shot').sure, 0, 'past somebody else: that says nothing about me');
  G.players.get('b').adrift = true; G.now += 5; const n = past(-6); assert.equal(n.x, null, 'his compass says nothing: heard, in the middle'); assert.equal(n.d, null); assert.ok(Math.abs(n.miss - 0.6) < 1e-9);
});

test('the first round his phone saw go past me whistles once: by the time of the shot it is known that his phone tells of it', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); M.each(under(4)); M.run(0.3); let told = null; const f = (e) => { if (e.by === 'b') told = G.players.get('b')._told; }; const unhook = bus.on('shot', f);
  say(shot('b', 190, false)); assert.equal(told, false, 'an older page never tells: my camera does'); say(shot('b', 190, false), { k: 'near', by: 'b', to: 'me', off: 7 }); unhook(); assert.equal(told, true); assert.equal(got('near').length, 1);
});

test('a blast in a room without a fix: nobody knows the side', () => {
  match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); say({ k: 'boom', kind: 'nade', p: [0.2, 0, -0.3], r: 6 }, hurt('b', 'nade')); assert.equal(last('damage').fromYaw, null);
});

test('a friend throws: from his hand where the camera has him, and from nowhere when nobody knows; a bot from where the rules have it', () => {
  const throws = (by) => ({ k: 'gadget', by, g: 'nade', from: [9, 1.5, -8], to: [0, 0, 0], dur: 0.85 }), M = match({ me: null, folk: [{ id: 'b', acc: null }, { id: 'd', bot: 2, x: 9, z: -8 }], space: 'room' });
  say(throws('b')); assert.equal(last('gadget').from, null); M.each(under(4)); M.run(0.3); say(throws('b')); const f = last('gadget').from; assert.ok(Math.abs(f[0]) < 0.4 && Math.abs(f[2] + 4) < 0.2 && f[1] > 0.9 && f[1] < 1.5, f.join(' ')); say(throws('d')); assert.deepEqual(last('gadget').from, [9, 1.5, -8]);
});

/** I throw at whoever is under my dot: what the host is told, and where my own picture flies it. */
const toss = (M, g) => { sent.length = 0; log.length = 0; G.input.gadget = g; let n = 0; while (!sent.some((m) => m.t === 'use') && n++ < 90) { M.run(1 / 60); G.input.gadget = null; } return { use: sent.find((m) => m.t === 'use'), to: last('gadget').to }; };
const spot = (p) => ({ yaw: U.bearing(G.self.x, G.self.z, p[0], p[2]), dist: Math.hypot(p[0] - G.self.x, p[2] - G.self.z) });

test('my grenade and my flash go to the friend I see, and go off there; the host is told what it always was', () => {
  for (const g of ['nade', 'flash']) for (const [me, f, away, space] of [[null, { acc: null }, 3, 'room'], [{ acc: 10 }, { x: 9, z: -8 }, 8, 'yard']]) {
    const M = match({ me, folk: [{ id: 'b', ...f }], space }); M.each(under(away)); M.run(0.5); assert.equal(G.self.target && G.self.target.id, 'b');
    const v = G.players.get('b'), { use, to } = toss(M, g); assert.ok(Math.abs(use.x - v.rx) < 0.02 && Math.abs(use.z - v.rz) < 0.02, 'the rules: ' + JSON.stringify(use)); assert.equal(use.y, undefined);
    const s = spot(to); assert.ok(off(s.yaw, 0) < 1 && Math.abs(s.dist - (away - 0.5)) < 0.1 && to[1] === 0, g + ' in front of his feet: ' + to.join(' '));
    say({ k: 'gadget', by: 'me', g, from: [0, 1.4, 0], to: [use.x, 0, use.z], dur: 0.8 }); assert.equal(got('gadget').length, 1, 'it is in the air already');
    M.run(1.9); const boom = { k: 'boom', kind: g, p: [use.x, 0.5, use.z], r: 6.5 }; say(boom); assert.deepEqual(last('boom').p, [to[0], 0.5, to[2]], 'it goes off where I saw it fall'); say(boom); assert.deepEqual(last('boom').p, boom.p, 'the next one there is not mine');
  }
});

test('I go out while my grenade is in the air: it still goes off at the friend', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); M.each(under(3)); M.run(0.5); const { to } = toss(M, 'nade'); M.run(0.4); say({ k: 'kill', by: 'b', to: 'me', w: 'pulse', zone: 'body' }); M.run(1.5); say({ k: 'boom', kind: 'nade', p: [0, 0.5, 0], r: 6.5 }); assert.deepEqual(last('boom').p, [to[0], 0.5, to[2]]);
});

test('a blast that is somebody else\'s, or much too early or late, stays where the host has it', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }), boom = (o) => { const p = o.p || [0, 0.5, 0]; say({ k: 'boom', kind: 'nade', r: 6.5, ...o, p }); return last('boom').p.join() === p.join(); }; M.each(under(3)); M.run(0.5);
  toss(M, 'nade'); M.run(0.3); assert.ok(boom({}), 'before mine can have gone off'); M.run(1.6); assert.ok(boom({ kind: 'flash' }), 'another kind'); assert.ok(boom({ p: [4, 0.5, 2] }), 'another place'); M.run(9); assert.ok(boom({}), 'long ago');
});

test('a throw at a friend whom the camera has just lost in a room goes ahead of me, never to my own feet', () => {
  const M = match({ me: null, folk: [{ id: 'b', acc: null }], space: 'room' }); M.each(under(3)); M.run(0.4); M.each(() => { G.pose.seen = null; G.pose.box = null; G.pose.found = null; G.pose.vision = 'off'; }); M.run(1.3); G.self.target = null;
  const { to } = toss(M, 'nade'), s = spot(to); assert.ok(s.dist > 2 && off(s.yaw, 0) < 2, to.join(' '));
});

test('a throw at a bot is what it was: one place for the rules and for the picture', () => {
  const M = match({ folk: [{ id: 'd', bot: 2, x: 0, z: -8, acc: 0 }] }); M.run(0.4); assert.equal(G.self.target && G.self.target.id, 'd'); const { use, to } = toss(M, 'nade'); assert.deepEqual(to, [use.x, 0, use.z]); M.run(1.9); say({ k: 'boom', kind: 'nade', p: [use.x, 0.5, use.z], r: 6.5 }); assert.deepEqual(last('boom').p, [use.x, 0.5, use.z]);
});

test('a bot is where the rules have it: nothing changes', () => {
  match({ folk: [{ id: 'd', bot: 2, x: 6, z: 0, acc: 0 }] }); say(shot('d', 270, true, [6, EYE, 0]), hurt('d'));
  assert.deepEqual(last('shot').o, [6, EYE, 0]); assert.equal(Object.keys(last('shot')).join(), 'by,w,o,d,len,pellet,mine,hit'); assert.ok(off(last('damage').fromYaw, 90) < 1);
});

test('my phone says when its heading has no north, and hears it of the others', () => {
  const M = match({ folk: [{ id: 'b', x: 5, z: 0, adrift: true }, { id: 'c', x: 5, z: 5 }] }); assert.equal(G.players.get('b').adrift, true); assert.equal(G.players.get('c').adrift, false, 'not said, as by an older page: it is as it always was');
  M.run(0.2); assert.equal(sent.filter((m) => m.t === 'in').pop().adrift, undefined); G.pose.heading = null; M.run(0.2); assert.equal(sent.filter((m) => m.t === 'in').pop().adrift, true);
});

/* Two phones that see each other (SPEC 13.25). His gyro has another zero than mine: `zero` degrees further. */
const ZERO = 130, w360 = (a) => ((a % 360) + 360) % 360;
/** b as his own phone tells it: he has me at `yaw` (degrees on my map, from him to me), m metres away. */
const hisLook = (yaw, m, at, to = 'me', born = 7) => [to, Math.round(w360(yaw - ZERO)) % 360, Math.round(m * 10), 3, Math.round(at * 1000), born, ZERO];
function pairUp(o = {}) {
  const b = { id: 'b', x: 0, z: 0, acc: null, yaw: 180, see: undefined, ...o.b }, M = match({ me: null, space: 'room', ...o, folk: [b, ...(o.folk || [])] }); G.pose.turn = 40; G.pose.gaps = 0; G.pose.moving = null; const snap = () => Client.onMessage({ t: 'snap', at: Math.round((T - 50) * 1000), left: 200, players: [{ ...ROW, id: 'me', name: 'Ada' }, { ...ROW, name: 'b', ...b }, ...(o.folk || []).map((p) => ({ ...ROW, name: p.id, acc: null, ...p }))], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
  let n = 0; const go = (sec, f) => M.run(sec, M.each(() => { if (f) f(); if (++n % 4 === 0) snap(); })); return { b, M, go, v: () => G.players.get('b') };
}
const track = (id, yaw, m, o = {}) => ({ id, yaw: w360(yaw), pitch: -3, away: m, m, part: 0, at: G.now, miss: 0, late: false, who: null, ...o });
const placed = (v) => Where.place(v, G.now, { x: 0, z: 0, yaw: 0, dist: 0, off: 0, sure: 0 });

test('we look at each other for a second, he walks round behind me and goes on looking at me: every phone knows where he is, without GPS', () => {
  const P = pairUp(); let n = 0; P.go(1.2, () => { if (++n % 9 === 0) { G.pose.others = [track(3, 0, 3)]; P.b.see = hisLook(180, 3, T - 50.1); } }); const me = sent.filter((m) => m.t === 'in' && m.see);
  assert.ok(me.length >= 3 && me.length <= 7, me.length + ' looks told in 1.2 s'); assert.deepEqual(me.at(-1).see.slice(0, 4), ['b', 40, 30, 3], 'whom, the degrees of my own gyro, decimetres, for sure and whole'); assert.equal(me.at(-1).see.length, 7); assert.ok(JSON.stringify(me.at(-1).see).length < 40);
  G.pose.others = []; n = 0; let w = 0; P.go(4, () => { if (++n % 12 === 0) { w = Math.min(150, w + 8); P.b.see = hisLook(w + 180, 3, T - 50.1); P.b.yaw = w + 180; } }); const p = placed(P.v()); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, 150) < 8 && Math.abs(p.dist - 3) < 0.6, JSON.stringify(p));
  say(hurt('b')); assert.ok(off(last('damage').fromYaw, 150) < 8, 'and the arc of a hit whose shot I have not seen points there: ' + last('damage').fromYaw);
  P.b.see = undefined; P.go(1); assert.ok(off(placed(P.v()).yaw, 150) < 8); P.go(30); assert.equal(placed(P.v()).sure, 0, 'half a minute later nobody knows');
});
test('a friend whose phone stands still is where he was for longer; an older page says nothing of it, and then he may have walked', () => {
  const held = []; for (const still of [true, undefined]) { const P = pairUp({ space: 'yard' }); let n = 0; P.go(1.2, () => { G.pose.moving = false; if (++n % 9 === 0) { G.pose.others = [track(3, 0, 6)]; P.b.see = hisLook(180, 6, T - 50.1); } }); G.pose.others = []; P.b.see = undefined; P.b.still = still; let s = 0; for (; s < 60 && placed(P.v()).sure; s++) P.go(1, () => { G.pose.moving = false; }); held.push(s); }
  assert.ok(held[0] > 3 * held[1] && held[1] >= 2, held.join(' s, ') + ' s');
});
test('the turn between our phones is known: his shot tells the side although both compasses are wrong by 60 degrees together', () => {
  const P = pairUp({ space: 'yard' }); let n = 0; const north = 50; P.go(1.2, () => { if (++n % 9 === 0) { G.pose.others = [track(3, 0, 6)]; P.b.see = hisLook(180, 6, T - 50.1); P.b.see[6] = Math.round(((ZERO + north + 540) % 360) - 180); P.b.yaw = 180 + north; } });
  G.pose.others = []; P.b.see = undefined; P.go(6); say(shot('b', 270 + north), hurt('b')); assert.ok(off(last('damage').fromYaw, 90) < 14, 'he stands on my right, and his compass says 50 degrees more: ' + last('damage').fromYaw);
});
test('two friends before me, and GPS has each where the other one is: once the turn is known the right one gets the name', () => {
  const fix = { lat: 52, lon: 13, acc: 6, t: 0 }, P = pairUp({ space: 'yard', me: { acc: 6 }, b: { x: 4, z: -7, acc: 6, hp: 50 }, folk: [{ id: 'c', x: -4, z: -7, acc: 6 }] }), c = P.v() && G.players.get('c'); let n = 0, w = 0;
  const ask = () => { G.pose.fix = fix; const l = []; for (const id of ['b', 'c']) { const o = G.players.get(id); l.push([id, Where.of(o, G.now)]); } return l; }; ask();
  P.go(14, () => { if (++n % 9 === 0) { w = 25 * Math.sin(n / 200); G.pose.others = [track(3, -28 + w * 0.6, 8), track(4, 28, 8)]; P.b.see = hisLook(180 - 28 + w * 0.6, 8, T - 50.1, 'me'); } });
  const at = Ties.of(P.v(), G.now); assert.ok(at && off(at.yaw, -28 + w * 0.6) < 6, JSON.stringify(at)); assert.ok(off(Where.of(P.v(), G.now).yaw, -28 + w * 0.6) < 4, 'b is the left one'); const q = Where.of(c, G.now); assert.ok(q.sure !== SEEN || off(q.yaw, 28) < 4, 'and c is not him');
});
test('rows with nonsense in `see` and a friend who lies about it: nothing breaks, and nothing is believed of anybody else', () => {
  const P = pairUp({ folk: [{ id: 'c' }] }), junk = [5, 'me', [], ['me'], ['me', NaN, 1, 2, 3, 4], ['me', 1e9, 3, 3, 1, 1], [{}, 1, 30, 3, 1, 1], ['me', 1, 30, 3, 1e15, 1], ['me', 1, 30, 3, -1, 1], ['c', 1, 30, 3, 1, 1], null]; let n = 0;
  P.go(3, () => { P.b.see = junk[++n % junk.length]; if (n % 9 === 0) G.pose.others = [track(3, 0, 3)]; }); for (const id of ['b', 'c']) { const p = placed(G.players.get(id)); assert.ok(Number.isFinite(p.yaw) && Number.isFinite(p.off), id); assert.equal(Ties.state(G.players.get(id)).tied, false); }
});
