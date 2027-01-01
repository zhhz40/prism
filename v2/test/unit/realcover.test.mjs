// The rules and real things (SPEC, real things in the rules): the host with the real bots in a match in the real world, in a room that is really there
// (test/unit/fakeroom.mjs). Who sees whom, how bots use a wardrobe and a sofa, where a grenade comes to rest and whom its blast reaches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import { meet } from './fakeroom.mjs';
import { VERSION, TICK_HZ, RULES, GADGETS, WEAPONS } from '../../src/core/const.js';
import * as U from '../../src/core/util.js';
import { fakeRoom, SOFA, ROBE, WALLS, KITCHEN } from './fakeroom.mjs';

const STEP = 1 / TICK_HZ, H = Host.H, HERE = [SOFA, ROBE, ...WALLS];
/** A match in the real world. role 'solo' or 'host'; still: the bots have no mind and stand where they are put. */
function match({ role = 'solo', mode = 'ffa', bots = 1, level = 2, seed = '3', boxes = HERE, still = false, mins = 5, space = 'room', guests = 0, room = true, lives = 0 } = {}) {
  const quiet = { role: 'host', id: 'host', toAll() {}, to() {} }; if (Host.active) { Host.init({ G: { paused: false }, mods: { Net: quiet, Bots }, query: new URLSearchParams('') }); Host.close(); }
  const events = [], T = { t: 100, events, clock: 0, room: null }, me = () => H.players.get('host') || { x: 0, z: 0 };
  const Net = { role, id: 'host', toAll(m) { if (m.t === 'ev') events.push(...m.e.map((e) => ({ ...e, at: H.now }))); }, to() {} };
  const B = still ? { init(c, api) { T.api = api; }, create(p) { p.ai = {}; }, remove() {}, tick() {}, reset() {} } : { ...Bots, init(c, api) { T.api = api; Bots.init(c, api); } };
  const ctx = T.ctx = { G: { paused: false }, mods: { Net, Bots: B, Room: room ? (T.room = fakeRoom(boxes, me)) : null }, query: new URLSearchParams('seed=' + seed) };
  Host.init(ctx); Host.open({ mode, world: 'ar', mins, botCount: bots, botLevel: level, hit: 'both', space, lives });
  T.pose = {}; T.ids = ['host']; const hello = (id) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-x', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 }); hello('host');
  T.run = (secs, each) => { for (let i = 0; i < Math.round(secs * TICK_HZ); i++) { for (const id of T.ids) Host.onMessage(id, { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', fix: false, acc: null, ...T.here, ...T.pose[id] }); T.t += STEP; Host.update(T.t); if (each) each(H.now); } };
  if (guests) { T.here = { lat: 52, lon: 13, acc: 5, fix: true, cam: true }; for (let i = 0; i < bots; i++) Host.addBot(level); }
  Host.update(T.t); for (let i = 1; i <= guests; i++) { T.ids.push('g' + i); hello('g' + i); T.run(0.1); }
  T.bots = () => [...H.players.values()].filter((p) => p.bot); T.p = (id) => H.players.get(id); T.put = (p, x, z) => { p.x = x; p.z = z; p.yaw = U.bearing(x, z, 0, 0); return p; };
  T.start = () => { if (guests) Host.onMessage('host', { t: 'start' }); if (H.phase === 'lobby') Host.start(); T.run(H.playAt - H.now + 0.3); assert.equal(H.phase, 'play'); for (const p of H.players.values()) p.guardUntil = 0; events.length = 0; return T; };
  T.ev = (k) => events.filter((e) => e.k === k); T.full = () => { const p = T.p('host'); p.hp = RULES.hp; p.alive = true; };
  return T;
}

// ---------- who sees whom ----------
test('a bot behind the wardrobe does not see the player, and no shot of his arrives; over the sofa they see each other', () => {
  const T = match({ still: true }).start(), b = T.bots()[0], me = T.p('host');
  T.put(b, 2.4, -4.4); assert.equal(T.api.canSee(b, me), false); assert.equal(T.api.canSee(me, b), false); b.w = 'pulse'; assert.equal(T.api.fire(b, { w: 'pulse', yaw: b.yaw, pitch: 0, hit: { id: 'host', zone: 'body' } }), true); T.run(0.1); assert.deepEqual(T.ev('shot').at(-1).hits, []); assert.equal(me.hp, RULES.hp);
  T.put(b, -0.4, -4.4); assert.equal(T.api.canSee(b, me), true); T.run(0.3); T.api.fire(b, { w: 'pulse', yaw: b.yaw, pitch: 0, hit: { id: 'host', zone: 'body' } }); T.run(0.1); assert.equal(T.ev('shot').at(-1).hits.length, 1); assert.ok(me.hp < RULES.hp);
  T.room.ready = false; T.put(b, 2.4, -4.4); assert.equal(T.api.canSee(b, me), true, 'nothing known: the game as it was');
});
test('friends: the room of the host counts for the host, never for a guest', () => {
  const T = match({ role: 'host', guests: 1, still: true, bots: 1 }).start(), b = T.bots()[0]; T.put(b, 2.4, -4.4);
  assert.equal(T.api.canSee(b, T.p('host')), false); assert.equal(T.api.canSee(b, T.p('g1')), true, 'he stands in another place'); assert.equal(T.api.room(), null, 'and nobody is placed by it');
});
test('a guest tells which bots his room hides from him: they do not see him, for as long as he says so', () => {
  const T = match({ role: 'host', guests: 2, still: true, bots: 2, room: false }).start(), [b, c] = T.bots(), g = T.p('g1'); T.put(b, 3, -4); T.put(c, -3, -4);
  T.pose.g1 = { hid: b.id }; T.run(0.1); assert.equal(T.api.canSee(b, g), false); assert.equal(T.api.canSee(g, b), false); assert.equal(T.api.canSee(c, g), true); assert.equal(T.api.canSee(b, T.p('g2')), true, 'only for himself');
  T.api.fire(b, { w: b.w, yaw: 0, pitch: 0, hit: { id: 'g1', zone: 'body' } }); T.run(0.1); assert.equal(g.hp, RULES.hp);
  T.pose.g1 = {}; T.run(0.5); assert.equal(T.api.canSee(b, g), false, 'a lost message changes nothing'); T.run(1); assert.equal(T.api.canSee(b, g), true, 'said no more: seen');
  T.pose.g1 = { hid: b.id + ' ' + c.id }; T.run(0.1); assert.equal(T.api.canSee(c, g), false); T.pose.g1 = { hid: '' }; T.run(0.1); assert.equal(T.api.canSee(c, g), true, 'at once');
});
test('what a guest says about it is taken for no more than that: junk is nothing, a bot he hits is not hidden, one before his nose neither', () => {
  const T = match({ role: 'host', guests: 2, still: true, bots: 1, room: false }).start(), b = T.bots()[0], g = T.p('g1'); T.put(b, 3, -4);
  for (const hid of [5, {}, ['b1'], null, 'g2', 'nobody', '__proto__', 'x'.repeat(5000), (b.id + ' ').repeat(400)]) { T.pose.g1 = { hid }; T.run(0.1); assert.equal(T.api.canSee(b, g), true, String(hid).slice(0, 20)); assert.equal(T.api.canSee(T.p('g2'), g), true); }
  T.pose.g1 = { hid: b.id }; T.run(0.1); assert.equal(T.api.canSee(b, g), false); Host.onMessage('g1', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: b.id, zone: 'body', dist: 5 }] }); assert.ok(b.hp < RULES.hp); T.run(0.5); assert.equal(T.api.canSee(b, g), true, 'he hit him, so he sees him'); T.run(2); assert.equal(T.api.canSee(b, g), false);
  T.put(b, 0.6, -0.9); assert.equal(T.api.canSee(b, g), true);
});
test('behind him stands a wall he has looked at, and the picture says nothing about that side now: who is behind it neither sees nor hits him; what the camera is looking at is judged by the picture', () => {
  const T = match({ still: true }).start(), b = T.bots()[0], me = T.p('host'), shoot = () => { T.run(0.6); T.full(); T.api.fire(b, { w: 'pulse', yaw: b.yaw, pitch: 0, hit: { id: 'host', zone: 'body' } }); T.run(0.1); return T.ev('shot').at(-1).hits.length; };
  T.room.meets = () => true; T.put(b, 2.4, -4.4); T.here = { yaw: 180 }; T.run(0.1); assert.equal(T.api.canSee(b, me), false); assert.equal(shoot(), 0);
  T.put(b, -0.4, -2); T.run(0.1); assert.equal(T.api.canSee(b, me), true, 'nothing between them'); assert.equal(shoot(), 1);
  T.put(b, 2.4, -4.4); T.here = { yaw: 20 }; T.run(0.1); assert.equal(T.api.canSee(b, me), true, 'he is in the picture, in the open: he plays'); assert.equal(shoot(), 1);
  T.here = { yaw: 20 }; T.room.meets = () => false; T.run(0.1); assert.equal(T.api.canSee(b, me), false); const F = match({ role: 'host', guests: 1, still: true }).start(), c = F.bots()[0]; F.room.meets = () => true; F.put(c, 2.4, -4.4); F.run(0.1); assert.equal(F.api.canSee(c, F.p('host')), true, 'with friends as it was: the picture alone');
});

// ---------- how bots use it ----------
/** What a match looked like from the player's eyes: for every bot how long he was hidden, the longest time in one go, and how long nobody could be seen at all. */
function watch(T, secs, o = {}) {
  const W = { n: 0, hid: new Map(), run: new Map(), most: 0, none: 0, noneRun: 0, noneMost: 0, wall: 0, shots: 0, moved: new Map(), hides: 0, still: 0 }, was = new Map();
  T.run(secs, (now) => {
    if (H.phase !== 'play') return; if (o.immortal !== false) T.full(); const live = T.bots().filter((b) => b.alive && !b.perk); if (!live.length) { W.noneRun = 0; return; } W.n++; let seen = 0;
    for (const b of live) {
      const out = T.room.meets(b.x, b.z) || (b.team > 0 && b.team === T.p('host').team); if (out) seen++;                 // my own side may stand where it likes
      W.hid.set(b.id, (W.hid.get(b.id) || 0) + (out ? 0 : STEP)); const r = out ? 0 : (W.run.get(b.id) || 0) + STEP; if (!out && r <= STEP * 1.5) W.hides++; W.run.set(b.id, r); W.most = Math.max(W.most, r);
      if (T.room.inside(b.x, b.z, 0.05)) W.wall++; const q = was.get(b.id) || b; W.moved.set(b.id, (W.moved.get(b.id) || 0) + Math.hypot(b.x - q.x, b.z - q.z)); was.set(b.id, { x: b.x, z: b.z });
    }
    W.noneRun = seen ? 0 : W.noneRun + STEP; W.noneMost = Math.max(W.noneMost, W.noneRun); if (!seen) W.none += STEP; if (o.each) o.each(now, live, W);
  });
  return W;
}
test('a bot that lost sight of the player looks where he saw him, comes round the thing and shoots again; no one is stuck behind it', () => {
  const back = []; for (let k = 0; k < 24; k++) for (const level of [1, 2, 3]) {
    const T = match({ level, seed: 'r' + k }).start(), b = T.bots()[0]; T.put(b, k % 2 ? 1.4 : -0.4, k % 2 ? -2 : -2); T.run(2.5); T.full(); T.put(b, 2.2 + (k % 3) * 0.15, -4.3); const m = b.ai; T.run(0.2); assert.equal(m.visible, false, 'he does not see the player');
    let t = 0.2, look = 180; while (t < 15 && !T.api.canSee(b, T.p('host'))) { T.run(0.1); T.full(); t += 0.1; if (t < 1.3) look = Math.min(look, Math.abs(U.angDiff(b.yaw, U.bearing(b.x, b.z, 0, 0)))); } back.push(t); assert.ok(look < 30, `looks that way: ${look}`);
    const from = H.now; T.run(6, () => T.full()); assert.ok(T.ev('shot').some((e) => e.by === b.id && e.at > from), 'and fires again');
  }
  back.sort((a, b) => a - b); assert.ok(back.at(-1) < 8, 'the slowest needs ' + back.at(-1).toFixed(1) + ' s'); assert.ok(back[back.length >> 1] < 4, 'the middle one ' + back[back.length >> 1].toFixed(1) + ' s');
});
test('a hurt bot steps behind the wardrobe, leans out, shoots and goes back; not in the first seconds, and never for good', () => {
  let went = 0, again = 0, shot = 0, early = 0, most = 0, share = []; const n = 24;
  for (let k = 0; k < n; k++) {
    const T = match({ level: 1 + k % 3, seed: 'h' + k, bots: 2 }).start(), [b, c] = T.bots(); T.put(b, 0.6, -2.1); T.put(c, -3, -2); const hurt = (hp) => { b.hp = hp; b.lastHurtBy = 'host'; };
    hurt(45); const W0 = watch(T, 4.5, { each: () => { b.hp = Math.max(b.hp, 45); if (b.ai.rc && b.ai.rc.mode) early++; } }); T.put(b, 0.6, -2.1); T.run(2.5, () => { T.full(); b.hp = Math.max(b.hp, 45); });      // the other bot shoots at him too
    T.put(b, 0.7, -2.3); T.run(STEP); hurt(b.hp - 12 > 5 ? b.hp - 12 : 33); T.events.length = 0;
    let hid = 0, runs = 0, was = false, out = 0, t = 0; T.run(22, () => { T.full(); if (!b.alive) return; t += STEP; b.hp = Math.max(20, Math.min(b.hp, 40)); const h = !T.room.meets(b.x, b.z); if (h) hid += STEP; if (h && !was) runs++; if (!h && was) out++; was = h; });
    if (runs) went++; if (runs > 1 && out) again++; if (T.ev('shot').some((e) => e.by === b.id)) shot++; share.push(hid / t); most = Math.max(most, hid / t);
  }
  assert.equal(early, 0, 'the first seconds are fair'); assert.ok(went >= n * 0.8, `${went} of ${n} went behind it`); assert.ok(again >= n * 0.45, `${again} of ${n} came out and went back`); assert.ok(shot >= n * 0.9, shot + ' of them fired'); assert.ok(most < 0.7, 'hidden at most ' + most.toFixed(2) + ' of the time'); 
});
test('all of them hurt: no more than half stand behind something at a time, and none does it for ever', () => {
  let went = 0;
  for (let k = 0; k < 6; k++) {
    const T = match({ level: 1 + k % 3, seed: 'm' + k, bots: 4 }).start(), L = T.bots(), spots = [[0.8, -2.2], [-2.2, -3], [2.7, -3.2], [-1.9, -4]]; T.run(9, () => T.full()); L.forEach((b, i) => T.put(b, ...spots[i])); const goes = new Map(), was = new Map();
    T.run(60, () => { T.full(); let away = 0; for (const b of L) { b.alive = true; b.hp = b.hp > 40 ? 35 : Math.max(b.hp, 20); b.lastHurtBy = 'host'; const m = b.ai.rc.mode, q = was.get(b.id) || ''; if (m === 'go' || m === 'wait') away++; if (m === 'go' && q !== 'go') { goes.set(b.id, (goes.get(b.id) || 0) + 1); went++; assert.ok(goes.get(b.id) <= 3, `${k}: ${goes.get(b.id)} times in one go`); } if (!m) goes.set(b.id, 0); was.set(b.id, m); } assert.ok(away <= 2, `${k}: ${away} of 4 away at once`); });
  } assert.ok(went > 40, went + ' walks');
});
test('a hurt bot who never gets to his hiding place gives it up when he should have been there', () => {
  let tried = 0;
  for (let k = 0; k < 4; k++) { const T = match({ level: 2, seed: 'e' + k, bots: 1 }).start(), b = T.bots()[0]; T.run(9, () => T.full()); let since = 0;
    T.run(40, () => { T.full(); T.put(b, -2.2, -3); b.hp = b.hp > 45 ? 40 : b.hp; b.lastHurtBy = 'host'; if (b.ai.rc.mode !== 'go') { since = 0; return; } if (!since) { since = H.now; tried++; } assert.ok(H.now - since < 14, `${k}: on his way for ${(H.now - since).toFixed(0)} s`); }); }
  assert.ok(tried >= 4, tried + ' tries');
});
test('a hurt bot who sets out for a hiding place gets there, also by the long way round the sofa', () => {
  const late = []; let walks = 0;
  for (const [x, z] of [[-2, -3.4], [-2.2, -3], [-2.4, -2.6], [-2.8, -2.2], [0.9, -2.4], [-1.9, -4]]) for (let k = 0; k < 8; k++) {
    const T = match({ level: 2 + k % 2, seed: 'w' + k, bots: 1 }).start(), b = T.bots()[0]; T.run(9, () => T.full()); T.put(b, x, z); T.run(STEP); let was = '', from = null, t = 0;
    T.run(45, () => { T.full(); t += STEP; b.hp = b.hp > 45 ? 40 : b.hp; b.lastHurtBy = 'host'; const m = b.ai.rc.mode; if (m === was) return; if (was === 'go') { walks++; if (m !== 'wait') late.push(`from ${from} to ${b.x.toFixed(1)},${b.z.toFixed(1)}`); } if (m === 'go') from = b.x.toFixed(1) + ',' + b.z.toFixed(1); was = m; });
  }
  assert.ok(walks > 100, walks + ' walks'); assert.deepEqual(late, []);
});
test('on his way to a hiding place the room throws a hurt bot back (the camera sees a wall there now): he gives it up and fights on, he does not run to and fro', () => {
  let walks = 0; const long = [];
  for (let k = 0; k < 10; k++) {
    const T = match({ level: 2 + k % 2, seed: 'v' + k, bots: 1 }).start(), b = T.bots()[0], stand = T.room.stand; T.run(9, () => T.full()); T.put(b, k % 2 ? 0.9 : -2.2, k % 2 ? -2.4 : -3); T.run(STEP); let since = 0, thrown = 0;
    T.room.stand = (x, z, o) => { if (b.ai.rc.mode === 'go' && Math.hypot(x, z) > 3.9) { o[0] = x * 2.2 / Math.hypot(x, z); o[1] = z * 2.2 / Math.hypot(x, z); thrown = thrown || H.now; return true; } return stand(x, z, o); };      // the plan has not seen it yet, the step has
    T.run(20, () => { T.full(); b.hp = b.hp > 45 ? 40 : b.hp; b.lastHurtBy = 'host'; if (b.ai.rc.mode === 'go') { if (!since) { since = H.now; walks++; thrown = 0; } if (thrown && H.now - thrown > 0.6) { long.push(`${k}: still on his way ${(H.now - thrown).toFixed(1)} s after`); thrown = Infinity; } } else since = 0; });
  }
  assert.ok(walks >= 10, walks + ' walks'); assert.deepEqual(long, []);
});
/** From some moment on nobody may stand farther out than `most` metres ahead of the player; the picture shows him there all the same. -> { step: m, the longest step anybody in view took, gone: s he was away, back: degrees beside the middle of the picture where he came back, far: metres from the player at the end } */
function pushed(seed, x, z, most) {
  const T = match({ level: 2, seed, bots: 1, boxes: [], space: 'yard' }).start(), b = T.bots()[0], stand = T.room.stand, me = T.p('host'); T.run(9, () => T.full()); T.put(b, x, z); T.room.meets = () => true; T.run(STEP, () => T.full()); const W = { step: 0, gone: 0, back: null, far: 0 }; let was = b.away ? null : { x: b.x, z: b.z };
  T.room.stand = (u, v, o) => { const l = Math.hypot(u, v); if (l > most && Math.abs(Math.atan2(u, -v)) < 0.9) { o[0] = u * most / l; o[1] = v * most / l; return true; } return stand(u, v, o); }; T.room.plan.clear();
  T.run(1.4, () => { T.full(); if (!b.alive) return; if (b.away) { W.gone += STEP; was = null; return; } if (!was && W.gone && W.back === null) W.back = Math.abs(U.angDiff(U.bearing(me.x, me.z, b.x, b.z), me.yaw)); if (was) W.step = Math.max(W.step, Math.hypot(b.x - was.x, b.z - was.z)); was = { x: b.x, z: b.z }; W.far = Math.hypot(b.x, b.z); }); return W;
}
test('the camera finds a wall two metres before the place of a soldier in plain view: he walks there, he is not gone in one step and somewhere else', () => {
  for (const seed of ['3', 'a', 'b', 'c', 'd', 'e']) { const W = pushed(seed, 0.4, -6, 4), told = seed + ': ' + JSON.stringify(W); assert.equal(W.gone, 0, told); assert.ok(W.step < 0.5, told); assert.ok(W.far < 4.7, told); }
});
test('the right place is far from there: he goes, and comes back beside the picture, not before the eyes of the player', () => {
  let back = 0; for (const seed of ['3', 'a', 'b', 'c', 'd', 'e']) { const W = pushed(seed, 0.4, -11, 4), told = seed + ': ' + JSON.stringify(W); assert.ok(W.gone > 0, told); if (W.back === null) continue; back++; assert.ok(W.back > 36, told); } assert.ok(back >= 3, back + ' came back within 1.4 s');
});
test('the sofa is the only thing in the room: a hurt bot goes behind it, half of him still shows there, and then he fights on', () => {
  let went = 0, shot = 0; const n = 18, wrong = [];
  for (let k = 0; k < n; k++) { const T = match({ level: 2 + k % 2, seed: 'z' + k, bots: 1, boxes: [SOFA, ...WALLS] }).start(), b = T.bots()[0]; T.run(9, () => T.full()); T.put(b, k % 2 ? 1.4 : -2.4, -2.4); T.run(STEP); let there = false, at = 0;
    T.run(30, () => { T.full(); b.hp = b.hp > 45 ? 40 : b.hp; b.lastHurtBy = 'host'; if (b.ai.rc.mode !== 'wait') return; if (!there) { there = true; at = H.now; } if (!(b.z < -3.6 && T.room.share(b) <= 0.7 && T.room.meets(b.x, b.z))) wrong.push(`${k}: ${b.x.toFixed(1)},${b.z.toFixed(1)} shows ${T.room.share(b).toFixed(2)}`); });
    if (there) { went++; if (T.ev('shot').some((e) => e.by === b.id && e.at > at + 1)) shot++; } }
  assert.ok(went >= n * 0.8, `${went} of ${n} went behind it`); assert.ok(shot >= went * 0.9, `${shot} of ${went} fired afterwards`); assert.ok(wrong.length < went * 3, `${wrong.length} looks at a wrong place: ${wrong.slice(0, 4).join(' | ')}`);
});
test('whole matches: nobody walks into furniture, nobody is hidden for long, and never are all of them for long', () => {
  let hides = 0;
  for (const mode of ['ffa', 'team', 'zone']) for (const bots of [1, 3, 5]) for (const level of [1, 3]) {
    const T = match({ mode, bots, level, seed: mode + bots + level }).start(), W = watch(T, 60, { each: (now, live) => { for (const b of live) if (Math.floor(now * TICK_HZ) % 40 === 0) { b.hp = Math.max(20, b.hp - 9); b.lastHurtBy = 'host'; } } }), who = `${mode}, ${bots} bots, level ${level}`;
    assert.ok(W.most < 9, `${who}: hidden ${W.most.toFixed(1)} s in one go`); assert.ok(W.noneMost < 5, `${who}: nobody to be seen for ${W.noneMost.toFixed(1)} s`); assert.ok(W.none < W.n * STEP * (bots > 1 ? 0.12 : 0.4), `${who}: nobody to be seen ${W.none.toFixed(1)} of ${(W.n * STEP).toFixed(0)} s`);
    assert.ok(W.wall < W.n * bots * 0.02, `${who}: in the furniture ${W.wall} of ${W.n * bots}`); for (const [id, d] of W.moved) assert.ok(d > 8, `${who}: ${id} moved ${d.toFixed(1)} m in a minute`);
    hides += W.hides;
  }
  assert.ok(hides > 20, 'this test does see it when a bot is hidden: ' + hides);
});
test('Last Stand: the waves keep coming at the player, nobody hides from him', () => {
  const open = (seed) => { const T = match({ mode: 'horde', bots: 0, seed, room: false }).start(); let near = 99; T.run(50, () => { T.full(); for (const b of T.bots()) if (b.alive && !b.perk) near = Math.min(near, Math.hypot(b.x, b.z)); }); return near; };
  for (const seed of ['a', 'b', 'c']) { const was = open(seed), T = match({ mode: 'horde', bots: 0, seed }).start(); let near = 99; const W = watch(T, 50, { each: (now, live) => { for (const b of live) { near = Math.min(near, Math.hypot(b.x, b.z)); assert.ok(!(b.ai.rc && b.ai.rc.mode), 'no hiding'); if (now > 20 && Math.floor(now * 30) % 60 === 0) b.hp = Math.min(b.hp, 40); } } }); assert.ok(W.n > 300); assert.ok(near < was + 0.6, `as near as ${near.toFixed(1)}, without the room ${was.toFixed(1)}`); assert.ok(W.most < 8, 'hidden ' + W.most.toFixed(1)); }
});
test('friends in a small room: a bot nobody can see, behind the wall, comes near again; he does not stay lost out there', () => {
  const small = [SOFA, ROBE, [-12, 12, 0, 3, -12, -4.2], [-12, 12, 0, 3, 3.6, 12], [-12, -3.6, 0, 3, -12, 12], [3.6, 12, 0, 3, -12, 12]];
  for (const bots of [1, 3]) for (const seed of ['p', 'q', 'r']) { const T = match({ role: 'host', guests: 1, bots, seed, boxes: small }).start(), W = watch(T, 60, { each: () => { T.pose.g1 = { hid: T.bots().filter((b) => b.alive && !T.room.meets(b.x, b.z)).map((b) => b.id).join(' ') }; } });      // the friend stands beside him and his phone says the same
     assert.ok(W.most < 9, `${bots} bots: hidden ${W.most.toFixed(1)} s in one go`); assert.ok(W.none < W.n * STEP * (bots > 1 ? 0.12 : 0.4), `${bots} bots: nobody to be seen ${W.none.toFixed(1)} s`); }
});
test('friends in different rooms: neither is left without anybody to be seen, whoever the bots are after', () => {
  const at = (x) => [SOFA, ROBE, [-12, 12, 0, 3, -12, -4.2], [-12, 12, 0, 3, 3.6, 12], [-12, -3.6, 0, 3, -12, 12], [3.6, 12, 0, 3, -12, 12]].map(([a, b, ...q]) => [a + x, b + x, ...q]), bad = []; let calls = 0;
  for (const own of [false, true]) for (const x of [0, 2, 8]) for (const bots of [1, 3, 5]) for (const seed of ['a', 'b', 'c', 'd']) {      // own: does the host's phone know a room as well; x: metres between the friends
    const T = match({ role: 'host', guests: 1, bots, seed, boxes: at(0), room: own }); T.pose.g1 = { x }; T.start(); const g = T.p('g1'), h = T.p('host'), his = fakeRoom(at(x), () => g), who = [{ p: g, R: his, run: 0, most: 0, none: 0 }, { p: h, R: T.room, run: 0, most: 0, none: 0 }]; let secs = 0; assert.ok(Math.abs(g.x - x) < 0.3, 'he stands there: ' + g.x);
    T.run(60, () => { for (const w of who) { w.p.hp = 100; w.p.alive = true; } const live = T.bots().filter((b) => b.alive); T.pose.g1.hid = live.filter((b) => !his.meets(b.x, b.z)).map((b) => b.id).join(' '); if (!live.length) return; secs += STEP; calls += live.filter((b) => b.ai.rc.to).length ? 1 : 0;
      for (const w of who) { const no = !!w.R && live.every((b) => !w.R.meets(b.x, b.z)); w.run = no ? w.run + STEP : 0; w.none += no ? STEP : 0; w.most = Math.max(w.most, w.run); } });
    // one bot cannot be in two rooms: half of the time each is the best there is, and he has to walk
    who.forEach((w, i) => { if (w.most > (bots === 1 ? 14 : 9) || w.none / secs > (bots === 1 ? 0.75 : 0.35)) bad.push(`${i ? 'host' : 'friend'} ${x} m apart, host ${own ? 'with' : 'without'} a room, ${bots} bots, ${seed}: nobody for ${w.most.toFixed(1)} s in one go, ${(100 * w.none / secs).toFixed(0)} % of the time`); });
  }
  assert.deepEqual(bad, []); assert.ok(calls > 0, 'somebody was visited');
});
test('friends in rooms far apart and a single slow bot: he is not called back before he is there', () => {
  const at = (x) => [SOFA, ROBE, [-12, 12, 0, 3, -12, -4.2], [-12, 12, 0, 3, 3.6, 12], [-12, -3.6, 0, 3, -12, 12], [3.6, 12, 0, 3, -12, 12]].map(([a, b, ...q]) => [a + x, b + x, ...q]), bad = [];
  for (const x of [12, 16]) for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) { const T = match({ role: 'host', guests: 1, bots: 1, level: 1, seed, boxes: at(0) }); T.pose.g1 = { x }; T.start(); const g = T.p('g1'), his = fakeRoom(at(x), () => g); let seen = 0;
    T.run(90, () => { for (const p of [g, T.p('host')]) { p.hp = 100; p.alive = true; } const b = T.bots()[0], yes = b.alive && his.meets(b.x, b.z); T.pose.g1.hid = yes || !b.alive ? '' : b.id; seen += yes ? STEP : 0; }); if (seen < 9) bad.push(`${x} m, ${seed}: seen for ${seen.toFixed(1)} of 90 s`); }
  assert.deepEqual(bad, []);
});
/* over ten seeds the worst zone match has nobody for 56 % of the time, whatever length the countdown has: which seed it is, is chance */
test('three friends in three rooms, in every mode: the bots that hold the zone come too', () => {
  const at = (x, z) => [SOFA, ROBE, [-12, 12, 0, 3, -12, -4.2], [-12, 12, 0, 3, 3.6, 12], [-12, -3.6, 0, 3, -12, 12], [3.6, 12, 0, 3, -12, 12]].map(([a, b, c, d, e, f, ...q]) => [a + x, b + x, c, d, e + z, f + z, ...q]), spot = { host: [0, 0], g1: [8, 0], g2: [0, 8] }, bad = [];
  for (const mode of ['ffa', 'team', 'zone', 'horde']) for (const seed of ['a', 'b', 'c']) { const T = match({ role: 'host', mode, guests: 2, bots: mode === 'horde' ? 0 : 5, seed, boxes: at(0, 0) }), R = { host: T.room }, S = {}; for (const id of ['g1', 'g2']) T.pose[id] = { x: spot[id][0], z: spot[id][1] }; T.start(); for (const id of ['g1', 'g2']) R[id] = fakeRoom(at(...spot[id]), () => T.p(id));
    T.run(60, () => { for (const id in spot) { const me = T.p(id), S1 = S[id] = S[id] || { none: 0, most: 0, run: 0, t: 0 }; me.hp = 100; me.alive = true; const all = T.bots().filter((b) => b.alive && !b.perk), hid = all.filter((b) => !R[id].meets(b.x, b.z)), foes = all.filter((b) => !(me.team && me.team === b.team)); if (id !== 'host') T.pose[id].hid = hid.map((b) => b.id).join(' '); if (!foes.length) { S1.run = 0; continue; }
      const no = foes.every((b) => hid.includes(b)); S1.t += STEP; S1.none += no ? STEP : 0; S1.run = no ? S1.run + STEP : 0; S1.most = Math.max(S1.most, S1.run); } });
    for (const id in S) if (S[id].most > 16 || S[id].none / S[id].t > 0.57) bad.push(`${mode} ${seed} ${id}: nobody for ${S[id].most.toFixed(1)} s in one go, ${(100 * S[id].none / S[id].t).toFixed(0)} % of the time`); }
  assert.deepEqual(bad, []);
});
test('a small kitchen: no bot walks through the player; the way from one side of him to the other goes round him', () => {
  const T = match({ still: true, boxes: KITCHEN }).start(), R = T.room, S = [0, 0]; for (let i = 0; i < 20; i++) R.plan.tick(60, 1.05, 6); R.stand(0.1, -0.2, S); assert.ok(Math.hypot(...S) > 0.99, 'out of his place: ' + S);
  const least = (x, z, way) => { let d = 99; for (const g of way) { for (let i = 0; i <= 20; i++) d = Math.min(d, Math.hypot(x + (g.x - x) * i / 20, z + (g.z - z) * i / 20)); x = g.x; z = g.z; } return d; };
  for (const [a, b] of [[[0, -2], [0, 1.6]], [[0.3, -2], [-0.2, 1.5]], [[-1, -1.6], [1.2, 1.4]]]) { const w = R.plan.way(...a, ...b, []); assert.ok(w, 'a way there is'); assert.ok(least(...a, w) > 0.98, `from ${a} to ${b} past him at ${least(...a, w).toFixed(2)} m`); }
  for (let k = 0; k < 6; k++) { const M = match({ boxes: KITCHEN, bots: 4, level: 1 + k % 3, seed: 'k' + k }).start(); let near = 99; M.run(40, () => { M.full(); for (const b of M.bots()) if (b.alive && !b.away) near = Math.min(near, Math.hypot(b.x, b.z)); }); assert.ok(near > 0.95, `match ${k}: one came as near as ${near.toFixed(2)} m`); }
});
/** Does the way from a to b go through a real thing that is higher than a man's chest? */
const through = (boxes, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz); return l > 0.02 && !!meet(boxes.filter((q) => q[3] > 1.4), [a.x, 1.2, a.z], [dx / l, 0, dz / l], l); };
test('the room gets known while bots stand behind its walls: nobody slides through a wall, he is set down in the room, whole, or he waits outside and is not there at all', () => {
  const HOUSE = [SOFA, ROBE, [-12, 12, 0, 3, -12, -4.2], [-12, 12, 0, 3, 3.6, 12], [-12, -3.6, 0, 3, -12, 12], [3.6, 12, 0, 3, -12, 12]]; let sets = 0;
  for (const boxes of [HOUSE, KITCHEN]) for (const mode of ['ffa', 'horde']) for (let k = 0; k < 4; k++) {
    const T = match({ boxes, mode, bots: mode === 'horde' ? 0 : 4, seed: 's' + k }); T.room.ready = false; T.start(); T.run(3); const was = new Map(), bad = [];
    T.room.ready = true; T.events.length = 0; let ticks = 0, seen = 0;
    T.run(25, (now) => { T.full(); ticks++; for (const b of T.bots()) { if (b.perk) continue; const q = was.get(b.id), here = b.alive && !b.away; if (here && q && q.here) { const set = T.ev('spawn').some((e) => e.id === b.id && Math.abs(e.at - now) < STEP * 1.5); if (set) sets++; else if (through(boxes, q, b)) bad.push(`${b.id} at ${(now).toFixed(1)}: ${q.x.toFixed(1)},${q.z.toFixed(1)} to ${b.x.toFixed(1)},${b.z.toFixed(1)}`); }
      if (here && ticks > 2) { seen++; const h = meet(boxes.filter((g) => g[3] > 1.4 && g !== ROBE), [0, 1.5, 0], [b.x / Math.hypot(b.x, b.z), 0, b.z / Math.hypot(b.x, b.z)]); if (h && h.t < Math.hypot(b.x, b.z) - 0.3) bad.push(`${b.id} stands ${(Math.hypot(b.x, b.z) - h.t).toFixed(1)} m behind a wall and is still in the picture`); }
      was.set(b.id, { x: b.x, z: b.z, here }); } });
    assert.deepEqual(bad.slice(0, 4), [], `${boxes === KITCHEN ? 'kitchen' : 'house'} ${mode} ${k}: ${bad.length}`); assert.ok(seen > 100);
  }
  assert.ok(sets > 3, 'nobody ever had to be set down: ' + sets);
});
test('a small room: one or two bots in it at a time, the others wait outside; when one is out the next comes in, after a moment, and nobody waits for ever', () => {
  for (const mode of ['ffa', 'team', 'zone', 'horde']) for (const seed of ['a', 'b']) {
    const T = match({ boxes: KITCHEN, mode, bots: mode === 'horde' ? 0 : 5, seed }).start(), had = new Set(); let most = 0, none = 0, run = 0, n = 0, foes = 0, gap = 99, freed = -99; const alive = new Map();
    T.run(60, (now) => { T.full(); n++; const L = T.bots().filter((b) => b.alive && !b.perk), here = L.filter((b) => !b.away); most = Math.max(most, here.length); for (const b of here) had.add(b.id); if (T.p('host').team && here.some((b) => b.team !== T.p('host').team)) foes++;
      for (const b of T.bots()) { const q = alive.get(b.id); if (q && (!b.alive || b.away)) freed = now; if (q === false && b.alive && !b.away) gap = Math.min(gap, now - freed); alive.set(b.id, b.alive && !b.away); }
      if (L.length && !here.length) { run += STEP; none = Math.max(none, run); } else run = 0; if (n % (5 * TICK_HZ) === 0 && here[0]) { here[0].guardUntil = 0; here[0].hp = 1; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: U.bearing(0, 0, here[0].x, here[0].z), pitch: 0, hits: [{ id: here[0].id, zone: 'body', dist: 2 }] }); } });
    assert.ok(most <= 2, `${mode} ${seed}: ${most} at once`); assert.ok(none < 4, `${mode} ${seed}: nobody there for ${none.toFixed(1)} s`); assert.ok(had.size >= 4, `${mode} ${seed}: only ${[...had]} ever came in`); if (mode === 'team') assert.ok(foes > n * 0.6, `${seed}: a foe is there ${(100 * foes / n).toFixed(0)} % of the time`);
    for (const e of T.ev('shot')) if (e.by !== 'host') assert.ok(had.has(e.by)); 
  }
});
test('who waits outside is out of the game: he does not shoot, is not hit, does not take the zone, and still counts as standing', () => {
  const T = match({ still: true, bots: 2, mode: 'zone' }).start(), [b, c] = T.bots(); T.put(b, 0, -3); T.put(c, 2, -2); b.away = true; const me = T.p('host'); assert.equal(T.api.canSee(me, b) && T.api.foes(me).includes(b), false); assert.equal(T.api.foes(c).includes(b), false);
  Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: b.id, zone: 'body', dist: 3 }] }); T.run(0.1); assert.equal(b.hp, 100); const L = match({ still: true, bots: 2, lives: 1 }).start(), [d, e] = L.bots(); d.away = e.away = true; L.run(1); assert.equal(H.phase, 'play', 'the round goes on: two are still to come');
});
test('a bigger room: with real cover on nobody comes nearer than the sheet says, 2.5 m', () => {
  const HOUSE = [SOFA, [-1, 0.2, 0, 0.42, -1.9, -1.3], [-12, 12, 0, 3, -12, -4.6], [-12, 12, 0, 3, 3.6, 12], [-12, -3.4, 0, 3, -12, 12], [3.4, 12, 0, 3, -12, 12]], D = [];
  for (const mode of ['ffa', 'horde']) for (let k = 0; k < 6; k++) { const T = match({ boxes: HOUSE, mode, bots: mode === 'horde' ? 0 : 4, seed: 'g' + k, level: 1 + k % 3 }).start(); T.run(40, () => { T.full(); for (const b of T.bots()) if (b.alive && !b.perk && !b.away) D.push(Math.hypot(b.x, b.z)); }); }
  D.sort((a, b) => a - b); assert.ok(D[0] > 2, 'the nearest ever ' + D[0].toFixed(2)); const under = D.filter((d) => d < 2.4).length / D.length; assert.ok(under < 0.02, (100 * under).toFixed(1) + ' % of the time nearer than 2.4 m');
});
test('nothing known of the room: every bot does to the tick what he did before', () => {
  const path = (room, ready) => { const T = match({ room, bots: 3, level: 3, seed: 'same' }); if (T.room) T.room.ready = ready; T.start(); const at = []; T.run(25, () => { T.full(); for (const b of T.bots()) at.push(b.x, b.z, b.yaw, b.hp); }); return at; };
  assert.deepEqual(path(true, false), path(false));
});

// ---------- grenades, rockets, turrets ----------
const use = (T, g, o) => { const p = T.p('host'); p.energy = 5; p.gadgetAt = 0; T.events.length = 0; Host.onMessage('host', { t: 'use', g, x: 0, z: 0, yaw: 0, pitch: 0, ...o }); T.run(0.1); return T.ev('gadget')[0]; };
test('a grenade goes off where the phone of the thrower saw it come to rest: on the table, too; the host keeps it in range and in reason', () => {
  const T = match({ still: true }).start(); T.put(T.bots()[0], -4, 4); let e = use(T, 'nade', { x: 1, z: -3, y: 0.75 }); assert.deepEqual(e.to, [1, 0.75, -3]); T.run(2.2); assert.deepEqual(T.ev('boom')[0].p, [1, 1.25, -3]);
  e = use(T, 'nade', { x: 1, z: -3 }); assert.deepEqual(e.to, [1, 0, -3], 'nothing said: on the floor'); T.run(2.2); e = use(T, 'flash', { x: 0, z: -90, y: 40 }); assert.ok(Math.abs(e.to[2] + GADGETS.flash.range) < 0.01, 'no farther than one can throw: ' + e.to); assert.equal(e.to[1], 2.2); T.run(2.2);
  for (const y of [-3, NaN, 'x', null, Infinity]) { e = use(T, 'nade', { x: 1, z: -3, y }); assert.equal(e.to[1], 0, String(y)); T.run(2.2); }
});
test('a rocket ends on the real wall: what the phone says can only make the way shorter', () => {
  const T = match({ still: true }).start(); T.put(T.bots()[0], -4, 4); const all = GADGETS.rocket.range / GADGETS.rocket.speed; assert.ok(Math.abs(use(T, 'rocket', { pitch: 5, far: 7 }).maxT - 7 / GADGETS.rocket.speed) < 0.011); T.run(1); assert.ok(Math.abs(T.ev('boom')[0].p[2] + 6.75 * Math.cos(5 * U.DEG)) < 0.1);
  for (const far of [undefined, 900, NaN, 'x', null]) { assert.ok(Math.abs(use(T, 'rocket', { pitch: 5, far }).maxT - all) < 0.011, String(far)); T.run(3); } assert.ok(use(T, 'rocket', { pitch: 5, far: -4 }).maxT >= 0);
});
test('a rocket passes a bot who is behind a real thing: it goes off at the one it was sent to', () => {
  const T = match({ still: true, bots: 2 }).start(), [b, c] = T.bots(), go = () => { b.hp = c.hp = 100; b.shield = c.shield = 0; use(T, 'rocket', { yaw: 0, pitch: 0 }); T.run(2); return [T.ev('boom')[0].p[2], c.hp < 100]; };
  T.put(b, 1.3, -3.4); T.put(c, 0, -6); T.room.boxes = [[0.9, 1, 0, 2.1, -6, -1.5], ...WALLS]; let [z, hit] = go(); assert.ok(z < -3.7, 'it went off at ' + z); assert.ok(hit); T.room.ready = false; [z] = go(); assert.ok(z > -3.7, 'nothing known: at the first one it passes, ' + z);
});
test('a real thing between the blast and a bot stops it; with nothing between them, or nothing known, it does not; a flash likewise', () => {
  const T = match({ still: true, bots: 2 }).start(), [b, c] = T.bots(), bang = (g) => { b.hp = c.hp = 100; b.shield = c.shield = 0; b.blindUntil = c.blindUntil = 0; use(T, g, { x: 1.8, z: -2.1 }); T.run(2.2); return [b.hp < 100 || b.blindUntil > 0, c.hp < 100 || c.blindUntil > 0]; };
  T.put(b, 1.8, -4.2); T.put(c, 3.4, -2.4); assert.deepEqual(bang('nade'), [false, true]); assert.deepEqual(bang('flash'), [false, true]); T.room.ready = false; assert.deepEqual(bang('nade'), [true, true]); T.room.ready = true; T.put(b, 1.8, -3.5); T.put(c, 1.8, -4.4); const p = T.p('host'); p.energy = 5;
  use(T, 'nade', { x: 1.7, z: -4 }); b.hp = 100; T.run(2.2); assert.ok(b.hp < 100, 'both behind it');
});
test('a bot throws at the player: what goes off behind the sofa does not hurt him, and his grenade never lies inside a thing', () => {
  const T = match({ still: true }).start(), b = T.bots()[0], me = T.p('host'); T.put(b, -0.4, -5); b.energy = 5; b.gadgetAt = 0; assert.ok(T.api.use(b, 'nade', { x: 1.8, z: -2.9 })); T.run(0.1); const to = T.ev('gadget').at(-1).to; assert.ok(!T.room.inside(to[0], to[2], 0), 'at ' + to);
  T.run(3); me.hp = 100; b.energy = 5; b.gadgetAt = 0; T.put(b, 1.8, -5.4); T.api.use(b, 'nade', { x: 1.8, z: -4 }); T.run(2.5); assert.equal(me.hp, 100, 'the wardrobe took it'); b.energy = 5; b.gadgetAt = 0; T.api.use(b, 'nade', { x: 0, z: -2 }); T.run(2.5); assert.ok(me.hp < 100);
});
test('a turret does not see through the wardrobe, and bots do not see each other through it', () => {
  const T = match({ still: true, bots: 2 }).start(), [b, c] = T.bots(); T.put(b, 1.8, -4.2); T.put(c, -4, 5); T.p('host').energy = 5; use(T, 'turret', { x: 1.8, z: -1.8 }); b.hp = 100; T.run(3); assert.equal(T.ev('turret').filter((e) => e.op === 'fire').length === 0 || c.hp < 100, true); assert.equal(b.hp, 100); T.put(b, 3.6, -2); T.run(3); assert.ok(b.hp < 100);
  T.put(b, 1.8, -4.4); T.put(c, 1.8, -1.6); assert.equal(T.api.canSee(b, c), false); T.put(c, -0.4, -4.4); assert.equal(T.api.canSee(b, c), true);
});
test('with friends: the room of the host is not the room of a guest, so what a guest throws goes off as it always did', () => {
  const T = match({ role: 'host', still: true, guests: 1 }).start(), b = T.bots()[0], g = T.p('g1'); T.put(b, 1.8, -4.2); const bang = (who) => { const p = T.p(who); p.energy = 5; p.gadgetAt = 0; b.hp = 100; b.shield = 0; Host.onMessage(who, { t: 'use', g: 'nade', x: 1.8, z: -2.1, y: 0, yaw: 0, pitch: 0 }); T.run(2.2); return b.hp < 100; };
  assert.ok(g, 'a guest is there'); assert.equal(bang('host'), false); assert.equal(bang('g1'), true);
});
