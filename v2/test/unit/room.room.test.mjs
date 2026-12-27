// Real cover: the one door (src/room/room.js) with a depth network, sensors and a screen that are not real. What it says about a made-up room is judged by that room.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom } from '../../src/room/room.js';
import { turnOf, lay } from '../../src/render/cover.js';
import { makeEyes } from '../../src/room/see.js';
import { Memory } from '../../src/room/memory.js';
import { WHY } from '../../src/room/route.js';
import { makePhysics, throwAt, PLAN_N } from '../../src/render/physics.js';
import { ROOM, SOFA, VIEW, sweep, look, cast, DEG } from './roomscene.mjs';

const HERE = [...ROOM, SOFA], EYE = 1.62, px = (l) => new Uint8Array(l.w * l.h * 4).fill(120);
/** A whole phone in the room. how: { have, route, start (what Depth.start answers), floor (ok or not), off, fresh (the worker has seen nothing yet) } */
function phone(how = {}) {
  const on = {}, P = { t: 50, turn: 0, yaw: 0, pitch: -10, said: [], calls: [], stored: { ...(how.stored || {}) }, u: null, how, sets: [], cover: null };
  const D = P.D = { state: 'none', why: '', words: () => WHY[D.why] || WHY.slow, lag: 0,
    can: async () => { P.cans = (P.cans || 0) + 1; return { route: how.route === undefined ? 'gpu' : how.route, why: how.route === '' ? 'old' : '' }; }, has: async () => how.have !== false, size: () => ({ wire: 22.4e6, disk: 25e6 }), left: async () => (how.left === undefined ? 22.4e6 : how.left), get key() { return how.key || 'k1'; }, async tidy() { P.calls.push('tidy'); },
    get: async (say) => { P.calls.push('get'); say({ part: 0.5, done: 11, total: 22 }); await null; if (how.net) return { ok: false, why: 'net' }; if (how.wrong) { how.wrong = false; how.route = 'cpu'; return { ok: false, why: 'wrong' }; } how.have = true; say({ part: 1, done: 22, total: 22 }); return { ok: true, why: '' }; }, halt() { P.calls.push('halt'); }, again() { P.calls.push('again'); how.start = undefined; if (D.state === 'off') { D.state = 'none'; D.why = ''; } }, warm: async () => { P.calls.push('warm'); return true; },
    async start(u) { P.calls.push('start'); P.u = u; D.state = 'start'; await null; if (how.start === false) { D.state = 'off'; D.why = 'slow'; u.onState('off', 'slow'); return false; } D.state = 'on'; u.onState('on', ''); return true; }, stop() { P.calls.push('stop'); if (D.state === 'on') D.state = 'rest'; }, update(t, s) { P.calls.n = (P.calls.n || 0) + 1; P.calm = s && s.calm; }, busy: false, rest(why) { P.calls.push('rest ' + why); D.state = 'off'; D.why = why; if (P.u) P.u.onState('off', why); }, settle() { P.calls.push('settle'); }, clear() { P.calls.push('clear'); },
    floor(v) { P.calls.push('floor ' + v); if (v) return D.state === 'on'; return Promise.resolve({ ok: how.floor !== false, sure: 0.8, why: how.floor === false ? 'turn' : '', looks: 6, tilt: { x: 0, z: 0 }, hfov: how.hfov || 0, lensSure: how.hfov ? 0.8 : 0 }); } };
  const G = P.G = { phase: 'home', world: 'ar', role: 'solo', now: P.t, test: false, players: new Map(), cfg: { cover: how.cover !== false, arFov: 66 }, self: { x: 0, z: 0, yaw: 0, pitch: -10, alive: true, kickYaw: 0 }, pose: { ok: true, camera: true, camAspect: 16 / 9, lens: 1, roll: 0, anchor: true, moving: false, steps: false, turn: 0, yaw: 0, pitch: -10 } };
  const cover = P.cover = { log: [], sure: 0, now: null, look(a, t) { this.log.push('look'); this.a = a; const v = a.view, tx = Math.tan(v.hfov * DEG / 2); this.now = a.fit ? null : { cut: a.cut, w: a.w, h: a.h, tx, ty: tx / v.ratio, R: lay(turnOf(v.yaw, v.pitch, v.roll, new Float32Array(9)), new Float32Array(9)) }; }, memory(m) { this.log.push('memory'); this.m = m; }, blind() { this.log.push('blind'); this.a = this.now = null; }, frame(t, sure, ...a) { this.sure = sure; P.bare = a[4]; }, sweep() { this.log.push('sweep'); }, clear() { this.log.push('clear'); this.a = this.now = this.m = null; } };
  const ctx = { G, bus: { on: (k, f) => { (on[k] = on[k] || []).push(f); }, emit: (k, e) => { if (k === 'toast') P.said.push(e.text); for (const f of on[k] || []) f(e); } }, View: { w: 844, h: 475, rot: 0 }, dom: { cam: {} }, R: { isAR: true, camera: null }, Store: { get: (k, d) => (k in P.stored ? P.stored[k] : d), set: (k, v) => { P.stored[k] = JSON.parse(JSON.stringify(v)); } },
    mods: { Depth: D, Sensors: { gaps: 0, poseAt: (t, out) => { out.yaw = P.yaw; out.turn = P.turn; out.pitch = P.pitch; out.roll = 0; return true; }, cameraDelay() {} }, Vision: { calm: 0, cutAt: 0 } } };
  P.R = createRoom({ now: () => P.t, cover: () => cover, setCfg: (g, k, v) => { P.sets.push([k, v]); g.cfg[k] = v; } }); P.R.init(ctx); P.ctx = ctx; P.bus = ctx.bus;
  P.phase = (to) => { const from = G.phase; G.phase = to; ctx.bus.emit('phase', { from, to }); };
  P.run = async (secs, f) => { const end = P.t + secs; while (P.t < end - 1e-9) { P.t += 1 / 30; G.now = P.t; if (f) f(P.t); G.pose.turn = ((P.turn % 360) + 360) % 360; G.pose.yaw = ((P.yaw % 360) + 360) % 360; G.pose.pitch = P.pitch; G.self.yaw = G.pose.yaw; P.R.update(1 / 30, P.t); await null; await null; await null; await null; } };
  /** What the worker would say: it did the floor look, and then saw what is ahead. */
  const E = makeEyes(); let t = 48; if (!how.fresh) { E.floor(true, t); for (const l of sweep(how.boxes || HERE, { w: 160, h: 90, b: how.b })) E.look(l.d, px(l), l.w, l.h, l.view, t += 0.35, null); E.floor(false, t); } P.forgets = () => E.clear();
  P.see = (o = {}) => { const l = look(o.boxes || how.boxes || HERE, { ...VIEW, yaw: P.turn, pitch: P.pitch }, { w: 160, h: 90, b: how.b }), a = E.look(l.d, px(l), l.w, l.h, l.view, t = P.t - 0.2, null); P.u.onAnswer({ ...a, light: o.light === undefined ? 110 : o.light, view: { ...l.view }, at: P.t - 0.2, ms: 90, all: 100, ...(o.bad ? { d: null, cut: null, fit: null, against: !!o.against } : null) }); if (a.d && !o.bad) P.u.onMemory(E.memory(null)); };
  P.floorLook = (at) => { P.pitch = -30; P.turn = P.yaw = 40 * Math.sin((at - 50) * 1.2); if (Math.floor(at * 4) !== P.k) { P.k = Math.floor(at * 4); if (D.state === 'on') P.see(); } };
  P.start = async () => { await P.run(0.2); P.phase('countdown'); await P.run(3.4, P.floorLook); P.pitch = -10; P.turn = P.yaw = 0; P.phase('play'); await P.run(0.6); P.see(); await P.run(0.6); };
  return P;
}
/** Points of a man, by what is really there. */
const behind = (x, z, y) => cast(HERE, 0, EYE, 0, x, y - EYE, z) < Math.hypot(x, y - EYE, z) * 0.88;

test('off in the yard, in menus and when it is switched off: nothing is started, asked or drawn', async () => {
  const p = phone(); await p.run(1); assert.equal(p.calls.join(), ''); p.G.world = 'sim'; p.phase('countdown'); await p.run(1); assert.equal(p.calls.join(), ''); p.G.world = 'ar'; p.G.cfg.cover = false; await p.run(1); assert.equal(p.calls.join(), '');
  assert.equal(p.R.ready, false); assert.equal(p.R.hides(0, 1, -20), false); assert.equal(p.R.share({ x: 0, z: -20 }), 1); assert.equal(p.R.ray([0, 1, 0], [0, 0, -1]), null); assert.equal(p.cover.log.length, 0);
});
test('a match: the floor look while the 3-2-1 runs, then real things hide what stands behind them', async () => {
  const p = phone(), R = p.R; await p.start(); assert.ok(p.calls.includes('start') && p.calls.includes('floor true') && p.calls.includes('floor false'), p.calls.join()); assert.equal(R.state, 'on'); assert.ok(R.ready); assert.ok(R.sure > 0.99); assert.ok(p.cover.log.includes('sweep'));
  let wrong = 0, n = 0; for (const [x, z] of [[-0.4, -4.4], [-0.4, -2.0], [1.9, -4]]) for (let y = 0.1; y < 1.8; y += 0.15) { n++; if (R.hides(x, y, z) !== behind(x, z, y)) wrong++; } assert.ok(wrong <= 4, wrong + ' of ' + n);
  const s = R.share({ x: -0.4, z: -4.4 }); assert.ok(s > 0.2 && s < 0.75, 'behind the sofa: ' + s); assert.equal(R.share({ x: -0.4, z: -2 }), 1); p.phase('home'); await p.run(0.5); assert.ok(p.calls.includes('stop')); assert.equal(R.ready, false);
});
test('the world of the game is turned against the room (the compass): asked for in the game\'s own directions', async () => {
  const p = phone(); await p.start(); p.yaw = 50; p.turn = 0; await p.run(0.1); const c = Math.cos(50 * DEG), s = Math.sin(50 * DEG), at = (x, z) => [x * c - z * s, z * c + x * s];      // what lies ahead at turn 0 lies at compass 50 now
  const [x, z] = at(-0.4, -4.4), [fx, fz] = at(-0.4, -2); assert.ok(p.R.hides(x, 0.4, z)); assert.ok(!p.R.hides(x, 1.7, z)); assert.ok(!p.R.hides(fx, 0.4, fz));
  const d = p.R.ray([0, 0.5, 0], [x, 0, z]); assert.ok(Math.abs(d - 2.7) < 0.35, 'the sofa at ' + d); const nrm = p.R.normal([x, -1.1 * 1.6, z], [0, 0, 0]); assert.ok(nrm[0] * x + nrm[2] * z < 0.3, 'towards us: ' + nrm);
});
test('the player does not do the floor look: the match starts all the same, and it is made up for by ordinary looks', async () => {
  const p = phone({ floor: false }); await p.run(0.2); p.phase('countdown'); await p.run(3.5); assert.ok(p.R.ask && p.R.ask.part < 0.6); p.phase('play'); await p.run(0.4); assert.equal(p.R.ask, null); assert.equal(p.R.ready, false);
  p.pitch = -20; p.see(); await p.run(0.5); p.see(); await p.run(0.5); assert.equal(p.R.ready, true); assert.equal(p.cover.log.filter((x) => x === 'sweep').length, 1);
});
test('a guest of a host whose page is older and does not know what a guest cannot see: his room keeps out of it, nobody is hidden from him whom the host lets shoot', async () => {
  const p = phone(); p.G.role = 'guest'; p.G.hostHid = false; p.phase('countdown'); await p.run(3.4); p.phase('play'); await p.run(6); assert.equal(p.calls.join(), ''); assert.equal(p.R.ready, false); assert.equal(p.R.ask, null); const q = phone(); q.G.role = 'guest'; q.G.hostHid = true; await q.start(); assert.equal(q.R.ready, true);
  const r = phone(); r.G.hostHid = false; await r.start(); assert.equal(r.R.ready, true, 'alone it does not matter');
});
test('the line and the ring: only while the network looks and the match waits; the ring fills with the turning', async () => {
  const p = phone(); assert.equal(p.R.ask, null); await p.run(0.1); p.phase('countdown'); await p.run(0.2); assert.ok(p.R.ask); const a = p.R.ask.part; await p.run(1.2, p.floorLook); const b = p.R.ask ? p.R.ask.part : 1; assert.ok(b > a + 0.2, a + ' ' + b); assert.equal(p.R.hold, !!p.R.ask);
  await p.run(3, p.floorLook); assert.equal(p.R.ask, null); assert.equal(p.R.hold, false, 'the match need not wait any longer');
});
test('lost: too dark, looks that contradict it, sensors that slept: it fades to today\'s look and comes back, without a jump', async () => {
  const p = phone(); await p.start(); let was = p.R.sure, jump = 0; const watch = () => { jump = Math.max(jump, Math.abs(p.R.sure - was)); was = p.R.sure; };
  p.see({ light: 9 }); await p.run(1, watch); assert.equal(p.R.sure, 0); assert.equal(p.R.why, 'dark'); assert.equal(p.R.share({ x: -0.4, z: -4.4 }), 1); p.see({ light: 80 }); await p.run(1, watch); assert.ok(p.R.sure > 0.99);
  p.see({ bad: true, against: true }); await p.run(0.4, watch); assert.ok(p.R.sure > 0.99, 'one says nothing'); p.see({ bad: true, against: true }); await p.run(1, watch); assert.equal(p.R.sure, 0); p.see(); await p.run(1, watch); assert.ok(p.R.sure > 0.99);
  p.ctx.mods.Sensors.gaps = 1; await p.run(1, watch); assert.ok(p.calls.includes('clear')); assert.equal(p.R.sure, 0); assert.ok(jump < 0.15, 'steps of ' + jump);
});
const NEARBY = [[-4, 4, 0, 2.6, -1.9, -1.5]];
test('he turns to a wall close by and the looks contradict all that is known: the wall goes on hiding who is far behind it, but nothing is said about places any more until a good look', async () => {
  const p = phone(); await p.start(); assert.equal(p.R.mapped, true); p.pitch = -4; let least = 1; const watch = () => { least = Math.min(least, p.R.sure); }; for (let i = 0; i < 4; i++) { p.see({ boxes: NEARBY }); await p.run(0.4, watch); }
  assert.ok(least > 0.99, 'it never goes off: ' + least); assert.equal(p.R.why, ''); assert.equal(p.R.ready, true); assert.equal(p.R.mapped, false); assert.equal(p.bare, true, 'the chip leaves the memory out too');
  assert.ok(p.R.share({ x: 0.3, z: -13 }) < 0.1, 'far behind the wall'); assert.equal(p.R.share({ x: 0.3, z: -1.2 }), 1, 'before it'); assert.equal(p.R.meets(0.3, -13), false, 'so he does not shoot either'); assert.equal(p.R.hides(5, 1, 0.5), false, 'the memory is asked nothing');
  assert.equal(p.R.ray([0, 1, 0], [0, 0, -1]), null); assert.equal(p.R.stand(0.3, -13, [0, 0]), false); assert.equal(p.R.between(0, 1, 0, 0.3, 1, -13), true, 'nor does a blast there reach him'); const out = { t: 0, n: [0, 0, 0] }, t = p.R.wall([0, 0, -1], 60, out); assert.ok(t > 1.5 && t < 13, 't ' + t); assert.ok(out.n[2] > 0.99, 'it looks back at him'); assert.equal(out.flat, false);
  p.forgets(); p.how.boxes = HERE; p.pitch = -30; p.see(); await p.run(0.3); assert.equal(p.R.mapped, true); assert.equal(p.bare, false); assert.equal(p.R.ready, true);
});
test('he turns round fast to a wall that fills the picture: the first look at it already hides who is behind it, the look at the yard before does not hold it up', async () => {
  const WALL = [[-6, 6, 0, 2.7, 1.6, 1.9]], p = phone(), R = p.R; await p.start(); p.see(); await p.run(0.3); assert.ok(p.cover.a.fit, 'a look with metres'); p.turn = p.yaw = 180; p.pitch = -2; await p.run(0.4); p.see({ boxes: WALL }); await p.run(0.05);
  assert.ok(p.cover.now && p.cover.now.cut, 'it is taken at once'); assert.ok(R.hides(0.3, 1.2, 8), 'eight metres off, behind the wall'); assert.equal(R.hides(0.2, 1.2, 1.1), false, 'before it');
});
test('no metres, and he turns away from the wall that hid somebody: he is still behind it, so he counts as unseen and does not shoot; whoever was seen to stand free, or where nobody looked, does', async () => {
  const YARD = [[-6, 6, 0, 2.7, -1.9, -1.6], [-6, 6, 0, 2.7, 1.6, 1.9]], p = phone({ fresh: true, boxes: YARD }), R = p.R; p.pitch = 0; await p.run(0.2); p.phase('countdown'); await p.run(3.4); p.phase('play'); await p.run(0.6);
  for (let i = 0; i < 3; i++) { p.see(); await p.run(0.35); } assert.equal(R.mapped, false, 'no metres'); assert.ok(R.share({ x: 0.3, z: -8 }) < 0.1, 'behind it, he looks at it');
  p.turn = p.yaw = 180; for (let i = 0; i < 3; i++) { p.see(); await p.run(0.35); } assert.equal(R.mapped, false); assert.ok(R.share({ x: 0.3, z: -8 }) < 0.1, 'he has turned round'); assert.equal(R.meets(0.3, -8), false); assert.equal(R.meets(0.3, -1.2), true, 'before that wall'); assert.equal(R.share({ x: 8, z: 0 }), 1, 'to the side he has not looked');
  p.G.pose.steps = true; await p.run(2); p.G.pose.steps = false; assert.equal(R.share({ x: 0.3, z: -8 }), 1, 'and when he has walked nobody knows');
});
test('the same with metres on the other side: the wall at his back was only ever seen without any, and who is behind it stays unseen when he looks at the yard again', async () => {
  const BACK = [[-6, 6, 0, 2.7, 1.6, 1.9], [-3, 3, 0, 2.6, -7.3, -7]], p = phone({ fresh: true, boxes: BACK }), R = p.R; p.pitch = 0; await p.run(0.2); p.phase('countdown'); await p.run(1); p.pitch = -30; for (let i = 0; i < 14; i++) { p.turn = p.yaw = (i % 7) * 10 - 30; p.see(); await p.run(0.25); }
  p.phase('play'); p.pitch = 0; p.turn = p.yaw = 0; await p.run(0.6); assert.equal(R.mapped, true, 'the yard has metres');
  p.turn = p.yaw = 180; await p.run(1.2); for (let i = 0; i < 4; i++) { p.see(); await p.run(0.35); } assert.equal(R.mapped, true); assert.ok(R.share({ x: 0.3, z: 8 }) < 0.1, 'behind it, he looks at it');
  p.turn = p.yaw = 0; await p.run(0.3); p.see(); await p.run(0.4); assert.ok(R.share({ x: 0.3, z: 8 }) < 0.1, 'he looks at the yard again'); assert.equal(R.share({ x: 0.3, z: -4 }), 1, 'in the yard'); assert.equal(R.share({ x: 0.3, z: 1.2 }), 1, 'before that wall');
});
test('a hand before the camera is no wall: where the memory has metres it decides, as soon as a look has some again', async () => {
  const p = phone(), R = p.R, him = { x: 1.6, z: -4.2 }; await p.start(); p.pitch = -20; for (const y of [0, 30, 0]) { p.turn = p.yaw = y; await p.run(0.4); p.see(); await p.run(0.2); } assert.equal(R.share(him), 1, 'he stands in the open'); assert.equal(R.mapped, true);
  p.pitch = -14; for (let i = 0; i < 4; i++) { p.see({ boxes: [[-3, 3, -3, 6, -0.45, -0.4]] }); await p.run(0.3); } assert.ok(R.share(him) < 0.1, 'the hand fills the picture');
  p.turn = p.yaw = 80; p.pitch = -20; await p.run(0.3); p.see(); await p.run(0.3); assert.equal(R.mapped, true, 'the hand is gone'); assert.equal(R.share(him), 1, 'and he stands in the open as before');
});
test('where bots go: a wall whose metres nobody has is no place for one, nor is what lies just beside the picture; the other side is; a minute later nobody knows any more', async () => {
  const WALL = [[-6, 6, 0, 2.7, -1.9, -1.6]], p = phone({ fresh: true, boxes: WALL }), R = p.R; p.pitch = 0; await p.run(0.2); p.phase('countdown'); await p.run(3.4); p.phase('play'); await p.run(0.6); assert.equal(R.aside(0, -8), 0, 'nothing seen yet'); for (let i = 0; i < 4; i++) { p.see(); await p.run(0.35); }
  const at = (deg, m) => R.aside(Math.sin(deg * DEG) * m, -Math.cos(deg * DEG) * m); assert.equal(R.mapped, false, 'no metres'); assert.notEqual(at(0, 9), 0); assert.ok(at(20, 9) > 0, 'to the right is the shorter way out'); assert.ok(at(-20, 9) < 0, 'and here to the left'); assert.notEqual(at(55, 9), 0, 'the wall goes on beside the picture');
  assert.equal(at(180, 9), 0); assert.equal(at(120, 9), 0); assert.equal(at(0, 1.2), 0, 'one step before him'); assert.equal(R.hides(0, 1, -2.6), false, 'the picture itself goes on showing whom it is not sure of'); await p.run(62); assert.equal(at(0, 9), 0, 'a minute later nobody knows');
});
test('nobody has shown the phone the floor yet and a wall fills the picture: who is far behind it is hidden all the same, and the floor is still asked for', async () => {
  const p = phone({ fresh: true, floor: false, boxes: NEARBY }); await p.run(0.2); p.pitch = -4; p.phase('countdown'); await p.run(3.4); p.phase('play'); for (let i = 0; i < 4; i++) { p.see(); await p.run(0.4); }
  assert.equal(p.R.ready, true); assert.equal(p.R.mapped, false); assert.ok(p.R.share({ x: 0.3, z: -13 }) < 0.1); assert.equal(p.R.share({ x: 0.3, z: -1.2 }), 1); assert.ok(p.R.debug().floor.need > 0, 'a look down is still needed');
  p.pitch = 40; for (let i = 0; i < 6; i++) { p.see(); await p.run(0.5); } assert.equal(p.R.ready, false, 'at the sky nothing says anything'); assert.equal(p.R.why, 'blind');
  p.pitch = -4; p.see(); await p.run(0.4); assert.equal(p.R.ready, true); p.ctx.mods.Sensors.gaps = 1; await p.run(0.4); assert.equal(p.R.ready, false, 'the sensors slept: that wall is no more either'); p.see(); await p.run(0.4); assert.equal(p.R.ready, true, 'until the next look');
});
test('the sensors slept in the middle of the floor look: it begins again at once, because what was seen before is gone', async () => {
  const p = phone(); await p.run(0.2); p.phase('countdown'); await p.run(1, p.floorLook); assert.ok(p.R.ask && p.R.ask.part > 0.2); p.ctx.mods.Sensors.gaps = 1; await p.run(0.1, p.floorLook);
  const c = p.calls.filter((x) => /clear|floor/.test(x)); assert.deepEqual(c, ['floor true', 'clear', 'floor true']); assert.ok(p.R.ask.part < 0.2); await p.run(3.4, p.floorLook); p.phase('play'); await p.run(0.6); assert.ok(p.R.ready);
});
test('no answer for a while (a hot phone): the last one counts for some seconds, then nobody is hidden', async () => {
  const p = phone(); await p.start(); await p.run(3); assert.ok(p.R.ready); await p.run(7); assert.equal(p.R.sure, 0);
});
test('a phone that is too slow is told once, in one line, and can be tried again from Settings', async () => {
  const p = phone({ start: false }); await p.run(0.2); p.phase('countdown'); await p.run(1); p.phase('play'); await p.run(2.5); assert.equal(p.said.length, 1, p.said.join('|')); assert.match(p.said[0], /slow/); p.phase('home'); await p.run(0.2); p.phase('countdown'); await p.run(1); p.phase('play'); await p.run(2.5); assert.equal(p.said.length, 1); assert.equal(p.R.state, 'off'); assert.equal(p.R.hold, false);
  p.phase('home'); await p.run(0.2); assert.match(p.R.about().hint, /slow/); assert.match(p.R.about().hint, /again/); assert.equal(p.R.about().on, false); await p.R.turnOn(); assert.ok(p.calls.includes('again')); p.phase('countdown'); await p.run(1); assert.ok(p.calls.filter((x) => x === 'start').length >= 2 && p.R.state !== 'off');
});
test('the question: once, only where it can be done, with the size; the download runs behind, and the match has cover from then on', async () => {
  const p = phone({ have: false }); p.G.cfg.cover = false; await p.R.learn(); const q = p.R.offer(); assert.ok(q && /22 MB/.test(q.size), JSON.stringify(q)); assert.equal(p.calls.includes('get'), false, 'never by itself'); p.R.answered(); assert.equal(p.R.offer(), null); assert.ok(p.stored.cover.asked);
  p.phase('countdown'); const g = p.R.turnOn(); await p.run(0.1); await g; assert.ok(p.G.cfg.cover); assert.ok(p.calls.includes('get')); await p.run(0.5); assert.ok(p.calls.includes('start')); assert.equal(p.R.load, null);
  const no = phone({ have: false, route: '' }); no.G.cfg.cover = false; await no.R.learn(); assert.equal(no.R.offer(), null); assert.match(no.R.about().hint, /slow|browser/); assert.equal(no.R.about().can, false); assert.ok(no.R.cannot()); assert.equal(no.R.cannot(), '', 'told once');
});
test('a download that stops says so, and nothing else changes', async () => { const p = phone({ have: false, net: true }); p.G.cfg.cover = false; await p.R.learn(); await p.R.turnOn(); assert.equal(p.G.cfg.cover, false); assert.equal(p.said.length, 1); assert.equal(p.R.load, null); });
test('the camera\'s real angle is taken over, unless the player set it by hand', async () => {
  const p = phone({ hfov: 74 }); await p.start(); assert.ok(p.sets.some(([k, v]) => k === 'arFov' && Math.abs(v - 74) < 0.6), JSON.stringify(p.sets)); const q = phone({ hfov: 74 }); q.G.cfg.arFov = 60; await q.start(); assert.equal(q.G.cfg.arFov, 60);
  const r = phone({ hfov: 70, stored: { cover: { fov: 74 } } }); r.G.cfg.arFov = 74; await r.start(); assert.ok(Math.abs(r.G.cfg.arFov - 70) < 0.6, 'its own number of last time may change');
});
test('a person or a pillar in the room: a bot may stand behind it, where nobody sees it, but not in it', async () => {
  const p = phone({ boxes: [...ROOM, [-0.25, 0.3, 0, 1.9, -2.7, -2.3]] }); await p.start(); const R = p.R, o = [0, 0]; assert.ok(R.stand(0, -4.1, o)); assert.ok(Math.abs(o[1] + 4.1) < 0.15, 'behind it: ' + o); assert.ok(R.share({ x: 0, z: -4 }) < 0.4, 'and hidden: ' + R.share({ x: 0, z: -4 }));
  R.stand(0, -2.5, o); const d = -o[1]; assert.ok(d < 2.0 || d > 3.2, 'not in it: ' + o); R.stand(0, -7, o); assert.ok(-o[1] < 4.4 && -o[1] > 3.8, 'before the wall behind it: ' + o);
});
test('a bot does not stand in a wall or in the sofa: the spot moves in front of it or behind it, and unknown directions stay as they are', async () => {
  const p = phone(); await p.start(); const R = p.R, o = [0, 0], far = R.stand(0.9, -9, o); assert.ok(far); assert.ok(Math.hypot(...o) < 5 / Math.cos(0.1) * 0.88, 'before the wall: ' + o); assert.ok(Math.hypot(...o) > 3.5);
  R.stand(-0.4, -3.1, o); const d = Math.hypot(...o); assert.ok(d < 2.45 || d > 3.6, 'not in the sofa: ' + o); assert.equal(R.free(-0.4, -3.1), false); assert.equal(R.free(-0.4, -1.6), true); assert.equal(R.free(-0.3, -4.1), true, 'behind the sofa is a fine place');
  R.stand(0, 9, o); assert.deepEqual([...o], [0, 9], 'nobody looked there'); assert.equal(R.way(-1, -1.5, 0.6, -1.5), true); assert.equal(R.way(-0.4, -1.5, -0.4, -4.3), false, 'through the sofa');
});
test('nobody stands nearer than a metre to the player, also where nothing is known of the room or everything is open', async () => {
  const p = phone(); await p.start(); const o = [0, 0]; for (const [x, z] of [[0.1, -0.2], [-0.4, 0.3], [0.05, 0], [0.5, -0.6]]) { p.R.stand(x, z, o); assert.ok(Math.hypot(...o) > 0.99, `${x}, ${z}: ${o}`); assert.ok(Math.abs(Math.atan2(o[0], o[1]) - Math.atan2(x, z)) < 0.01, 'on his side of the player'); }
});
test('only the lower half of a wall is known yet: nobody stands behind it, he would be a chest on a bare wall', async () => {
  const p = phone({ boxes: [[-1.4, 1.6, 0, 2.6, -2.7, 2]] }), R = p.R, o = [0, 0], S = [0, 0, 0]; await p.start(); p.turn = p.yaw = -90; p.pitch = -42; await p.run(0.3); p.see(); await p.run(0.5); p.see(); await p.run(0.5);
  const low = R.ray([0, 0.6, 0], [-1, 0, 0], 8); assert.ok(low > 1.2 && low < 1.6, 'its lower half at ' + low); assert.equal(R.beyond(-5, 0), false, 'its upper half: nobody has looked there'); assert.ok(R.stand(-5, 0, o)); assert.ok(o[0] > -1.4, 'before it: ' + o); R.along(-1, 0, 8, S); assert.ok(S[2] < 1.4, 'the plan too: ' + S);
});
test('behind the sofa is behind its back edge, not in its back: whoever stands there is hidden from its top edge down; where the wall leaves no room he stands before it', async () => {
  const seat = [-1.6, 0.6, 0, 0.42, -3.3, -2.4], back = [-1.6, 0.6, 0, 0.85, -3.5, -3.3]; for (const boxes of [[...ROOM, [-1.6, 0.6, 0, 0.85, -3.4, -2.4]], [...ROOM, seat, back]]) {
    const p = phone({ boxes }); await p.start(); const R = p.R, o = [0, 0], S = [0, 0, 0]; for (const x of [-1.1, -0.5, 0.1]) for (const z of [-3.2, -3.6, -3.8]) {
      R.stand(x, z, o); const d = -o[1]; if (d < 2.5) { assert.ok(d < 2.1, 'before it, with room for his knees: ' + d); continue; } assert.ok(d > 3.75, `${x}, ${z}: ${d.toFixed(2)} m, its back edge is at 3.5`);
      for (let y = 0.1; y < 1.6; y += 0.1) { const by = cast(boxes, 0, EYE, 0, o[0], y - EYE, o[1]) < Math.hypot(o[0], y - EYE, o[1]) * 0.97; const edge = cast(boxes, 0, EYE, 0, o[0], y + 0.12 - EYE, o[1]) < Math.hypot(o[0], y + 0.12 - EYE, o[1]) * 0.97; if (by && edge) assert.ok(R.hides(o[0], y, o[1]), `${y.toFixed(1)} m of him shows through the sofa at ${o}`); } }
    R.along(0, -1, 8, S); assert.ok(S[1] > 3.75, 'the plan too: ' + S);
  }
  const q = phone({ boxes: [[-3, 3, 0, 2.6, -4.1, 3], [-1.6, 0.6, 0, 0.85, -3.4, -2.4]] }), o = [0, 0]; await q.start(); q.R.stand(-0.4, -3.6, o); assert.ok(-o[1] < 2.1, 'no room behind it: ' + o);
});
test('the phone is held up all through the 3-2-1: nothing has metres, so whoever is near is shown, however long; the floor is asked for again in the match, and one look down brings the cover', async () => {
  const p = phone({ floor: false, fresh: true }); await p.run(0.2); p.pitch = 2; p.phase('countdown'); await p.run(5.5); p.phase('play'); let asked = 0, seen = 0; const level = (t) => { if (p.R.ask) asked++; if (p.R.mapped || p.R.share({ x: -0.4, z: -4.4 }) < 1) seen++; if (Math.floor(t * 3) !== p.k) { p.k = Math.floor(t * 3); p.see(); } };
  await p.run(2, level); assert.equal(asked, 0, 'not over the first words of the match'); await p.run(10, level); assert.ok(asked > 60, 'asked for ' + asked / 30 + ' s'); assert.ok(asked < 30 * 9, 'and not for ever'); assert.equal(seen, 0); assert.equal(p.R.share({ x: -0.4, z: -4.4 }), 1); assert.equal(p.R.ask, null);
  await p.run(110, level); assert.ok(asked > 30 * 14 && asked < 30 * 28, 'three times at most: ' + asked / 30 + ' s'); assert.equal(seen, 0);
  p.pitch = -30; await p.run(1, level); p.pitch = -10; await p.run(1.2, level); assert.equal(p.R.ready, true); assert.ok(p.R.share({ x: -0.4, z: -4.4 }) < 0.75);
});
test('asked in the match, he looks down: the ring fills with what the camera learns, and the line goes', async () => {
  const p = phone({ floor: false, fresh: true }); await p.run(0.2); p.pitch = 2; p.phase('countdown'); await p.run(5.5); p.phase('play'); const go = (t) => { if (Math.floor(t * 4) !== p.k) { p.k = Math.floor(t * 4); p.see(); } }; let n = 0; while (!p.R.ask && n++ < 40) await p.run(0.25, go); assert.ok(p.R.ask); assert.equal(p.R.ask.part, 0); assert.equal(p.R.hold, false);
  p.pitch = -32; const parts = []; for (let i = 0; i < 30 && p.R.ask; i++) { await p.run(0.1, (t) => { p.turn = p.yaw = (t % 10) * 8; go(t); }); if (p.R.ask) parts.push(p.R.ask.part); } assert.equal(p.R.ask, null); assert.ok(parts.length >= 4 && parts.length < 28, parts.join(' ')); for (let i = 1; i < parts.length; i++) assert.ok(parts[i] >= parts[i - 1]); assert.ok(Math.max(...parts) > 0.5); p.pitch = -10; await p.run(0.6, go); assert.ok(p.R.ready);
});
test('walked without GPS: what was seen hides nobody any more, bots still go by it, and the floor is asked for when a level look cannot say how far things are', async () => {
  const p = phone(); await p.start(); assert.ok(p.R.ready); p.G.pose.steps = true; await p.run(1.4); p.G.pose.steps = false; assert.ok(p.calls.includes('clear')); assert.equal(p.R.why, 'moved'); await p.run(0.6); assert.equal(p.R.ready, false, 'the picture does without it'); p.forgets(); p.pitch = 2; let asked = false; await p.run(12, (t) => { asked = asked || !!p.R.ask; if (Math.floor(t * 3) !== p.k) { p.k = Math.floor(t * 3); p.see(); } }); assert.equal(p.R.mapped, true); assert.ok(asked); assert.equal(p.R.debug().stale, true);
  p.pitch = -30; await p.run(2, (t) => { if (Math.floor(t * 4) !== p.k) { p.k = Math.floor(t * 4); p.see(); } }); assert.equal(p.R.debug().stale, false, 'one good look at the floor: it is known anew'); assert.equal(p.R.mapped, true); assert.equal(p.R.ready, true);
});
test('walked with a rough GPS, as in a yard between houses: it cannot say how far, so what was seen hides nobody any more, as without GPS; a good one takes it along; rough and standing still changes nothing', async () => {
  const go = async (acc, steps) => { const p = phone(); await p.start(); Object.assign(p.G.pose, { anchor: false, acc, steps, moving: steps }); let x = 0; await p.run(4, () => { if (steps) p.G.self.x = x += 0.03; }); assert.equal(p.R.mapped, true); return !p.R.debug().stale; };
  assert.equal(await go(25, true), false, 'rough, walking'); assert.equal(await go(25, false), true, 'rough, standing'); assert.equal(await go(4, true), true, 'good, walking');
});
test('what a phone cannot do is said when the 3-2-1 and its banner are over, once', async () => {
  const p = phone({ start: false }); await p.run(0.2); p.phase('countdown'); await p.run(3); assert.equal(p.said.length, 0, 'not over the banner'); p.phase('play'); await p.run(0.5); assert.equal(p.said.length, 0); await p.run(2); assert.equal(p.said.length, 1); assert.match(p.said[0], /slow/);
  const no = phone({ have: false, route: '' }); no.G.cfg.cover = false; await no.R.learn(); no.phase('countdown'); await no.run(3); assert.equal(no.R.cannot(), ''); no.phase('play'); await no.run(0.3); assert.equal(no.R.cannot(), ''); await no.run(2); assert.match(no.R.cannot(), /as before/);
});
test('what the phone can do is found out when somebody needs to know it, and no more: not in the training yard, not for a player who said no, not for a phone that cannot', async () => {
  const count = async (o) => { const p = phone({ have: !!o.cover, cover: !!o.cover, stored: o.asked ? { cover: { asked: 1 } } : {} }); p.G.world = o.world || 'ar'; await o.go(p); return p.cans || 0; };
  const match = async (p) => { p.phase('countdown'); await p.run(1); p.phase('play'); await p.run(1); }, card = async (p) => { await p.R.learn(true); await match(p); };
  assert.equal(await count({ go: match }), 1, 'a new player in the real world'); assert.equal(await count({ go: match, world: 'sim' }), 0, 'the training yard'); assert.equal(await count({ go: card, asked: true }), 0, 'he said no, or the phone cannot'); assert.equal(await count({ go: card }), 1);
  assert.equal(await count({ go: card, asked: true, cover: true }), 1, 'switched on'); assert.equal(await count({ go: (p) => p.R.learn(), asked: true }), 1, 'Settings ask always'); assert.equal(await count({ go: (p) => p.R.turnOn(), asked: true }), 1);
});
const YES = { cover: { asked: 1, files: 'k1' } };      // he said yes to these very files
test('the page went away in the middle of the download: the next match in the real world quietly goes on with it', async () => {
  const p = phone({ have: false, stored: YES }); await p.R.learn(); await p.run(0.3); assert.equal(p.calls.includes('get'), false, 'not at the start of the page'); p.phase('countdown'); await p.run(0.5); assert.equal(p.calls.filter((x) => x === 'get').length, 1); assert.equal(p.G.cfg.cover, true); assert.equal(p.said.length, 0); await p.run(0.5); assert.ok(p.calls.includes('start'), 'and the match has cover from then on');
  const q = phone({ have: false, stored: YES }); q.G.set = { world: 'ar' }; q.phase('lobby'); await q.run(0.5); assert.equal(q.calls.filter((x) => x === 'get').length, 1, 'in a lobby too'); assert.equal(q.R.offer(), null, 'no question: he has answered it'); const no = phone({ have: false }); no.G.cfg.cover = false; no.phase('countdown'); await no.run(0.5); assert.equal(no.calls.includes('get'), false, 'never without his yes'); const yard = phone({ have: false, stored: YES }); yard.G.world = 'sim'; yard.phase('countdown'); await yard.run(0.5); assert.equal(yard.calls.includes('get'), false);
});
test('the game has a better network and he has the old one: nothing is loaded before he said yes to it, he is asked once with what is missing, and "not now" is an answer', async () => {
  for (const stored of [{ cover: { asked: 1 } }, { cover: { asked: 1, files: 'k0' } }]) {
    const p = phone({ have: false, stored, left: 21.6e6 }), R = p.R; await p.run(0.2); await R.learn(); assert.deepEqual(R.offer(), { size: '22 MB', again: true }); p.G.set = { world: 'ar' }; p.phase('lobby'); await p.run(0.5); assert.equal(p.calls.includes('get'), false, 'not in the lobby'); p.phase('countdown'); await p.run(3); p.phase('play'); await p.run(1); assert.equal(p.calls.includes('get'), false, 'nor in a match that began without the question'); assert.equal(R.load, null);
    p.phase('home'); await p.run(0.3); assert.ok(R.offer(), 'before the next one'); R.answered(true); R.answered(); await R.turnOn(); assert.equal(p.calls.includes('tidy'), false); assert.equal(p.calls.filter((x) => x === 'get').length, 1); assert.equal(p.G.cfg.cover, true); assert.equal(R.offer(), null); assert.equal(p.stored.cover.files, 'k1');
    const no = phone({ have: false, stored }); await no.R.learn(); no.R.answered(); no.R.answered(); assert.equal(no.calls.filter((x) => x === 'tidy').length, 1, 'the old files are of no use any more'); assert.equal(no.R.offer(), null); assert.equal(no.G.cfg.cover, false, 'the switch in Settings tells the truth'); no.phase('countdown'); await no.run(1); assert.equal(no.calls.includes('get'), false); assert.match(no.R.about().hint, /22 MB/);
  }
  const all = phone({ stored: { cover: { asked: 1 } } }); await all.R.learn(); assert.equal(all.R.offer(), null, 'whoever has the files is asked nothing');
});
test('the question never comes while a match runs: not over the 3-2-1 and not over the fight', async () => {
  const p = phone({ have: false, cover: false }), R = p.R; await R.learn(); assert.ok(R.offer()); p.phase('countdown'); assert.equal(R.offer(), null); p.phase('play'); await p.run(0.5); assert.equal(R.offer(), null); p.phase('end'); assert.ok(R.offer()); p.phase('lobby'); assert.ok(R.offer());
});
test('a download that broke is offered once more, with words that say where', async () => {
  const p = phone({ have: false, net: true }); p.G.cfg.cover = false; await p.R.learn(); p.R.answered(); await p.R.turnOn(); assert.equal(p.G.cfg.cover, false); assert.match(p.said[0], /download stopped/i); assert.match(p.said[0], /Settings/); assert.ok(p.R.offer(), 'the question comes again'); p.R.answered(); assert.equal(p.R.offer(), null);
});
test('the graphics chip gets the known picture wrong: the processor may do it, so the question comes once more, with its own size', async () => {
  const p = phone({ have: false, wrong: true, cover: false }); await p.R.learn(); assert.ok(p.R.offer()); await p.R.turnOn(); await p.run(0.2); assert.equal(p.G.cfg.cover, false); assert.equal(p.said.length, 1); assert.match(p.said[0], /Another way/); assert.equal(p.R.about().can, true); assert.ok(p.R.offer(), 'asked again: it is another download'); assert.equal(await p.R.turnOn(), true); assert.equal(p.G.cfg.cover, true); assert.equal(p.R.offer(), null);
  const q = phone({ have: false, wrong: true, cover: false }); await q.R.learn(); const can = q.D.can; q.D.can = async () => ({ ...(await can()), route: '', why: 'wrong' }); await q.R.turnOn(); await q.run(0.2); assert.equal(q.R.offer(), null, 'no other way: left in peace'); assert.match(q.said[0], /distances wrong/);
});
test('a friend who joins a match that runs has no lobby and no 3-2-1: what his phone can do is found out all the same', async () => {
  const p = phone({ have: false, cover: false }); p.G.role = 'guest'; assert.equal(p.R.offer(), null); p.phase('play'); await p.run(0.3); assert.equal(p.cans, 1); assert.equal(p.R.offer(), null, 'not over the fight'); p.phase('lobby'); assert.ok(p.R.offer(), 'he is asked before the next one');
});
test('a blast while nobody knows a metre: what the picture says stands before one end and not before the other keeps it off; two behind the same wall, or nothing in the way, and it goes as ever', async () => {
  const WALL = [[-6, 6, 0, 2.7, -1.9, -1.6]]; for (const boxes of [WALL, []]) {
    const p = phone({ fresh: true, boxes }), R = p.R, wall = boxes === WALL; p.pitch = 0; await p.run(0.2); p.phase('countdown'); await p.run(3.4); p.phase('play'); await p.run(0.6); for (let i = 0; i < 4; i++) { p.see(); await p.run(0.35); } if (wall) assert.equal(R.mapped, false, 'no metres');
    assert.equal(R.between(0.5, 0.9, -6, 0, 1.2, 0), wall, 'the player himself, six metres from it'); assert.equal(R.between(0, 1.2, -1.2, 0.5, 1.2, -7), wall, 'thrown before the wall, a bot behind it'); assert.equal(R.between(0.5, 0.9, -7, 1.5, 1.2, -9), false, 'both behind it'); assert.equal(R.between(0, 1, 6, 0, 1.2, 0), false, 'behind his back, where nobody has looked');
  }
});
test('friends: the floor look is asked for in the lobby, and the network rests until the player turns', async () => {
  const p = phone(); p.G.set = { world: 'ar' }; p.G.role = 'host'; await p.run(0.2); p.phase('lobby'); p.pitch = -40; await p.run(3); assert.ok(p.R.ask, 'the line is there'); assert.equal(p.R.ask.part, 0); assert.equal(p.calls.n || 0, 0, 'no look'); assert.equal(p.R.hold, false);
  await p.run(5, p.floorLook); assert.ok(p.calls.includes('floor false')); assert.equal(p.R.ask, null); assert.equal(p.R.sure, 0, 'nothing is drawn in a lobby'); assert.equal(p.R.state, 'wait');
  p.phase('countdown'); await p.run(0.3); assert.equal(p.calls.filter((x) => x === 'floor true').length, 1, 'still fresh'); p.phase('lobby'); await p.run(14); p.phase('countdown'); await p.run(0.3); assert.equal(p.calls.filter((x) => x === 'floor true').length, 2, 'asked for once more'); assert.ok(p.R.ask);
  p.G.set.world = 'sim'; p.phase('lobby'); await p.run(0.2); assert.equal(p.R.state, 'off');
});
/** The eye's way to a point of the room, one metre long. */
const way = (x, y, z) => { const l = Math.hypot(x, y - EYE, z); return [x / l, (y - EYE) / l, z / l, l]; };
test('a shot: it ends on the sofa or on the wall, at their distance, with the way they look; the picture and the shot never say two things', async () => {
  const p = phone(); await p.start(); const R = p.R, o = { t: 0, n: [0, 0, 0], soft: false }; let n = 0, off = 0;
  for (const [x, y, z, what] of [[-0.4, 0.5, -2.7, 'sofa'], [-1.2, 0.6, -2.7, 'sofa'], [0.2, 0.4, -2.7, 'sofa'], [1.6, 1.5, -5, 'wall'], [-0.4, 1.7, -5, 'wall'], [2.2, 1.0, -5, 'wall']]) {
    const d = way(x, y, z), t = R.wall(d, 60, o); assert.ok(Math.abs(t - d[3]) < 0.1 * d[3], `${what} ${x} ${y}: ${t}, is ${d[3]}`); assert.equal(o.t, t);
    assert.ok(o.n[2] > 0.7, `${what} looks at us: ${o.n.map((v) => v.toFixed(2))}`); assert.equal(o.soft, what === 'sofa', what + ' ' + x);
    const hide = R.hideFrom(d); assert.ok(t < hide, 'the mark is drawn before the thing that hides'); for (const k of [0.7, 0.98, 1.02, 1.5]) { n++; const m = hide * k; if (R.hides(d[0] * m, EYE + d[1] * m, d[2] * m) !== (k > 1)) off++; }
  }
  assert.equal(off, 0, off + ' of ' + n); const f = way(1.4, 0, -2); assert.equal(R.wall(f, 60, o), Infinity, 'the floor is the game\'s own'); assert.equal(R.wall(way(0, 1.62, 9), 60, o), Infinity, 'nobody looked there'); assert.equal(R.wall(way(1.6, 1.5, -5), 3, o), Infinity, 'too far for this weapon');
});
test('no answer: a shot meets nothing real, and a bot sees the player as before', async () => {
  const p = phone(); await p.run(0.2); const o = { t: 0, n: [0, 0, 0], soft: false }; assert.equal(p.R.wall([0, 0, -1], 60, o), Infinity); assert.equal(p.R.hideFrom([0, 0, -1]), Infinity); assert.equal(p.R.meets(0, -9), true);
});
test('a bot meets the player\'s eye where his head or chest can be seen, never from behind a wall', async () => {
  const p = phone({ boxes: [...ROOM, SOFA, [1.2, 2.4, 0, 2.1, -3.2, -2.7]] }); await p.start(); const R = p.R;
  assert.equal(R.meets(-0.4, -2), true); assert.equal(R.meets(-0.4, -4.4), true, 'over the sofa'); assert.equal(R.meets(2.2, -4.2), false, 'behind the wardrobe'); assert.equal(R.meets(-0.4, -9), false, 'behind the wall'); assert.equal(R.meets(0, 9), true, 'nobody looked there');
});
test('the floor plan bots walk by: where one can stand on a whole way, the way round the sofa, where the player sees nobody', async () => {
  const p = phone(); await p.start(); const R = p.R, S = [0, 0, 0]; let differ = 0, n = 0;
  for (let a = -40; a <= 40; a += 4) { const ux = Math.sin(a * DEG), uz = -Math.cos(a * DEG); R.along(ux, uz, 5, S); for (let r = 1.2; r < 5; r += 0.2) { n++; if ((r <= S[0] || (r >= S[1] && r <= S[2])) !== R.free(ux * r, uz * r)) differ++; } } assert.ok(differ < n * 0.05, `${differ} of ${n} say it differently from free()`);
  assert.equal(R.plan.ok, false); for (let i = 0; i < 12; i++) R.plan.tick(5, 1.6, 7); assert.equal(R.plan.ok, true);
  const way = R.plan.way(-0.4, -1.9, -0.4, -4.4, []); assert.ok(way && way.length >= 2, 'not straight through the sofa'); let x = -0.4, z = -1.9, long = 0, wrong = 0; for (const g of way) { const l = Math.hypot(g.x - x, g.z - z); long += l; for (let t = 0.2; t < l; t += 0.2) if (cast(HERE, x + (g.x - x) * t / l, 0.4, z + (g.z - z) * t / l, 0, -1, 0) < 0.3) wrong++; x = g.x; z = g.z; }
  assert.ok(Math.hypot(x + 0.4, z + 4.4) < 0.01); assert.ok(long > 3 && long < 8, long + ' m'); assert.equal(wrong, 0, 'through the sofa'); assert.equal(R.plan.way(-0.4, -1.9, 0.6, -1.7, []).length, 1);
  p.phase('home'); await p.run(0.3); R.along(0, -1, 5, S); assert.deepEqual([S[0], S[1]], [5, Infinity], 'nothing known: open ground');
});
test('small things meet what the camera has seen: the top of the sofa, its front, the wall; what falls behind it falls', async () => {
  const p = phone(); await p.start(); const R = p.R, n = new Float64Array(5), at = (x, y, z, r = 0.033) => { n.fill(0); n[4] = r; R.touch([x, y, z], 0, n); return n; }, top = SOFA.y1 === undefined ? 0.85 : SOFA.y1;
  let c = at(-0.4, top + 0.01, -3.1); assert.ok(c[3] > 0 && c[1] > 0.9, 'on top: ' + [...c]); let z = -2.4; while (z > -3 && !(at(-0.4, 0.4, z)[3] > 0)) z -= 0.02; assert.ok(Math.abs(z + 2.7) < 0.12 && n[2] > 0.9, `its front at ${z}: ` + [...n]); assert.equal(at(-0.4, top + 0.25, -3.1)[3], 0); assert.equal(at(-0.4, 0.4, -4.6)[3], 0, 'behind it: nothing known, it falls'); assert.equal(at(-0.4, 0.02, -2)[3], 0, 'the floor is not its business');
  const out = new Float32Array(PLAN_N * 3), rest = [0, 0, 0], ph = makePhysics([], null, () => R), go = (aim, flat) => throwAt(out, ph, 0.15, 1.42, -0.3, ...aim, 0.8, 1.1, 0.033, rest, flat).map((v) => +v.toFixed(2));
  const on = go([-0.4, top, -3.1], true); assert.ok(Math.abs(on[1] - top) < 0.08 && Math.hypot(on[0] + 0.4, on[2] + 3.1) < 0.4, 'it stays on it: ' + on); const over = go([-0.4, 0, -4.6], true); assert.ok(over[1] < 0.05 && over[2] < -3.5, 'behind it: ' + over); const front = go([-0.4, 0.4, -2.7], false); assert.ok(front[1] < 0.05 && front[2] > -2.75, 'before it: ' + front);
  p.phase('home'); await p.run(0.3); assert.equal(at(-0.4, 0.4, -2.77)[3], 0);
});
const HOME = [[-3.6, 3.6, 0, 2.6, -6.2, 2.5], [-1.7, 0.5, 0, 0.85, -3.8, -2.9], [1.5, 2.7, 0, 2.1, -3.3, -2.7]];
/** Turn and look as a player does: never a jump. */
const roundLook = async (p, turns) => { for (const [y, t] of turns) { const y0 = p.turn, p0 = p.pitch; for (let k = 1; k <= 12; k++) { p.turn = p.yaw = y0 + (y - y0) * k / 12; p.pitch = p0 + (t - p0) * k / 12; await p.run(0.06); } await p.run(0.3); p.see(); await p.run(0.3); p.see(); await p.run(0.3); } };
test('a way the plan gives is one the bot can walk: Room.stand(), which holds him on it, never throws him back, not at an open door and not beside the wardrobe', async () => {
  for (const [name, boxes, least] of [['an open door seen from its edge', [HOME[0], [-0.28, -0.14, 0, 2.1, -4.6, -2.4]], 0], ['sofa and wardrobe', HOME, 0.8], ['a doorway', [HOME[0], [-3.6, -0.5, 0, 2.6, -3, -2.88], [0.5, 3.6, 0, 2.6, -3, -2.88]], 0.9]]) {
    const p = phone({ boxes }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R, o = [0, 0], bad = [], S = []; for (let i = 0; i < 20; i++) R.plan.tick(60, 1.6, 7);
    for (let x = -2.8; x <= 2.8; x += 0.4) for (let z = -5.4; z <= -1.6; z += 0.4) if (R.free(x, z)) S.push([x, z]);
    const back = (x, z, way) => { for (const g of way) { const l = Math.hypot(g.x - x, g.z - z), n = Math.max(1, Math.ceil(l / 0.1)); for (let i = 1; i <= n; i++) { const u = x + (g.x - x) * i / n, v = z + (g.z - z) * i / n; if (R.stand(u, v, o) && Math.hypot(u, v) - Math.hypot(...o) > 0.6) return `${u.toFixed(1)},${v.toFixed(1)} to ${o[0].toFixed(1)},${o[1].toFixed(1)}`; } x = g.x; z = g.z; } return ''; };
    let ways = 0, hides = 0; const look = (what, x, z, w) => { if (!w) return 0; const at = back(x, z, w); if (at) bad.push(`${what} from ${x.toFixed(1)},${z.toFixed(1)}: thrown from ${at}`); return 1; };
    S.forEach(([x, z], i) => { hides += look('hide', x, z, R.plan.hide(x, z, [])); look('see', x, z, R.plan.see(x, z, [])); for (let j = i % 7; j < S.length; j += 7) if (j !== i) ways += look('way', x, z, R.plan.way(x, z, ...S[j], [])); });
    assert.equal(bad.length, 0, `${name}: ${bad.length} ways, ${bad.slice(0, 3).join(' | ')}`); assert.ok(ways > S.length * S.length / 7 * 0.7, `${name}: only ${ways} ways between ${S.length} places`); assert.ok(hides >= least * S.length, `${name}: ${hides} of ${S.length} find a hiding place`);
  }
});
test('a corridor begins at the door frame: nobody is put into its side wall, but beside the frame there is a place where the corridor is wide enough', async () => {
  for (const w of [0.6, 0.7, 0.76, 0.8, 0.9, 2]) {      // from 1.1 m on he sees nothing of the side wall any more, only the far end: then nobody can know
    const p = phone({ boxes: [HOME[0], [-3.6, -0.5, 0, 2.6, -2.85, -2.7], [0.5, 3.6, 0, 2.6, -2.85, -2.7], [-3.6, -w, 0, 2.6, -6.2, -2.85], [w, 3.6, 0, 2.6, -6.2, -2.85]] }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R, o = [0, 0]; let inside = 0, worst = 0, where = '';
    for (let a = -60; a <= 60; a += 0.5) for (const r of [3.4, 4, 4.6, 5.4]) { const x = Math.sin(a * Math.PI / 180) * r, z = -Math.cos(a * Math.PI / 180) * r; if (!R.stand(x, z, o)) { o[0] = x; o[1] = z; } const d = o[1] < -2.85 ? Math.abs(o[0]) - w : 0; if (d > 0.25) { inside++; if (d > worst) { worst = d; where = `${a} degrees, ${r} m: put at ${o.map((v) => v.toFixed(1))}`; } } }
    assert.ok(inside <= 3, `corridor ${w} m to each side: ${inside} times in its wall, ${worst.toFixed(2)} m deep, ${where}`);
    for (let i = 0; i < 20; i++) R.plan.tick(60, 1.6, 7); let hides = 0; for (let x = -1.5; x <= 1.5; x += 0.3) for (const z of [-2.2, -1.7]) if (R.free(x, z)) { const h = R.plan.hide(x, z, []); if (h) { hides++; assert.ok(Math.abs(h.at(-1).x) < w + 0.25, `corridor ${w}: hides in the wall at ${h.at(-1).x.toFixed(1)},${h.at(-1).z.toFixed(1)}`); } }
    if (w >= 2) assert.ok(hides > 5, `corridor ${w}: ${hides} find a place`);
  }
});
test('bots ask the plan for one try at a time: no question walks more than one way in thought, a few asks end it, and the way they give can be walked', async () => {
  for (const boxes of [HOME, [HOME[0], [-0.28, -0.14, 0, 2.1, -4.6, -2.4]]]) {
    const p = phone({ boxes }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R, stand = R.stand, o = [0, 0]; for (let i = 0; i < 20; i++) R.plan.tick(60, 1.6, 7); let looks = 0, most = 0, asks = 0, longest = 0, given = 0, full = 0, bad = 0, all = 0;
    R.stand = (...a) => { looks++; return stand(...a); }; const S = []; for (let x = -2.8; x <= 2.8; x += 0.4) for (let z = -5.4; z <= -1.6; z += 0.4) if (R.free(x, z)) S.push([x, z]);
    const walk = (x, z, way) => { for (const g of way) { const l = Math.hypot(g.x - x, g.z - z), n = Math.max(1, Math.ceil(l / 0.1)); for (let i = 1; i <= n; i++) { const u = x + (g.x - x) * i / n, v = z + (g.z - z) * i / n; if (stand(u, v, o) && Math.hypot(u, v) - Math.hypot(...o) > 0.6) return false; } x = g.x; z = g.z; } return true; };
    S.forEach(([x, z], i) => { const [u, v] = S[(i * 7 + 3) % S.length]; for (const f of [(n) => R.plan.way(x, z, u, v, [], n), (n) => R.plan.hide(x, z, [], n), (n) => R.plan.see(x, z, [], n)]) {
      for (let k = 0; k < 10; k++) R.plan.tick(6, 1.6, 7); let n = 0, w = null; do { looks = 0; w = f(1); most = Math.max(most, looks); n++; if (n % 2) R.plan.tick(6, 1.6, 7); } while (!w && R.plan.more && n < 60); all++; asks += n; longest = Math.max(longest, n); if (w) { given++; if (!walk(x, z, w)) bad++; } if (f()) full++; assert.equal(R.plan.more, false, 'a whole question leaves nothing open'); } });
    const got = JSON.stringify({ most, asks, longest, all, given, full, bad }); assert.ok(most > 5 && most < 260, 'looks in one ask ' + got); assert.ok(longest <= 25 && asks < all * 4, 'asks ' + got); assert.equal(bad, 0, got); assert.ok(given >= full * 0.95, got);
  }
});
test('a room with nothing but a sofa: whoever wants to hide goes behind it, from everywhere; and nobody hides beyond a wall of which only the foot is known', async () => {
  const SEAT = HOME.slice(0, 2), starts = []; for (let x = -3; x <= 3; x += 1) for (let z = -5.4; z <= -1.4; z += 1) if (Math.hypot(x, z) > 2 && !(x > -2.1 && x < 0.9 && z > -4.2 && z < -2.5)) starts.push([x, z]);
  const p = phone({ boxes: SEAT }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R; for (let i = 0; i < 20; i++) R.plan.tick(60, 1.6, 7); const bad = []; let there = 0;
  for (const [x, z] of starts) { const way = R.plan.hide(x, z, []); if (!way) continue; const e = way.at(-1), s = R.share(e); there++; if (!(way.half && s <= 0.67 && e.z < -3.8 && e.z > -6.2 && Math.abs(e.x) < 3.6)) bad.push(`${x},${z} -> ${e.x.toFixed(1)},${e.z.toFixed(1)} shows ${s.toFixed(2)}`); }
  assert.deepEqual(bad, []); assert.ok(there > starts.length * 0.8, `${there} of ${starts.length} find a place`);
  const c = phone({ boxes: HOME.slice(0, 1) }); await c.run(0.2); c.phase('countdown'); await c.run(3.4, c.floorLook); c.pitch = -26; c.turn = c.yaw = 0; c.phase('play'); await roundLook(c, [[-40, -26], [0, -26], [40, -26], [0, -26]]); assert.ok(c.R.ready); for (let i = 0; i < 20; i++) c.R.plan.tick(60, 1.6, 7);
  const out = starts.map(([x, z]) => [x, z, c.R.plan.hide(x, z, [])]).filter((q) => q[2]).map(([x, z, w]) => `${x},${z} -> ${w.at(-1).x.toFixed(1)},${w.at(-1).z.toFixed(1)}`); assert.deepEqual(out, [], 'an empty room has no place to hide');
});
test('a grenade thrown onto the sofa stays up there, wherever on it the player aims', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const out = new Float32Array(PLAN_N * 3), rest = [0, 0, 0], ph = makePhysics([], null, () => p.R), at = { n: [0, 0, 0], t: 0 }, fell = []; let n = 0;
  for (let x = -1.4; x <= 0.21; x += 0.1) for (let z = -3.65; z <= -3.04; z += 0.05) { const l = Math.hypot(x, 0.85 - EYE, z), d = [x / l, (0.85 - EYE) / l, z / l], t = p.R.wall(d, 60, at); throwAt(out, ph, 0.1, 1.55, -0.45, d[0] * t, Math.max(0, EYE + d[1] * t), d[2] * t, 0.8, 1.1, 0.048, rest, at.flat); n++; if (!(Math.abs(rest[1] - 0.85) < 0.15)) fell.push(`${x.toFixed(1)},${z.toFixed(2)} -> ${rest.map((v) => v.toFixed(2))}`); }
  assert.ok(fell.length <= n * 0.01, `${fell.length} of ${n} fall off: ${fell.slice(0, 5).join(' | ')}`);
});
test('the point under the crosshair: can something lie there? Yes all over the sofa, up to its back edge; no on a wall, on a wardrobe and on the sofa\'s front', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const out = { n: [0, 0, 0], t: 0 }, ask = (x, y, z) => { const l = Math.hypot(x, y - EYE, z); assert.ok(p.R.wall([x / l, (y - EYE) / l, z / l], 60, out) < 60); return out.flat; }, no = [], yes = []; let n = 0, m = 0;
  for (let x = -1.4; x <= 0.21; x += 0.1) for (let z = -3.75; z <= -2.99; z += 0.05) { n++; if (ask(x, 0.85, z) !== true) no.push(`${x.toFixed(1)},${z.toFixed(2)}`); }
  for (let y = 0.3; y <= 1.5; y += 0.1) { for (let x = -3; x <= 3; x += 0.25) if (x < -2.4 || (x > 1 && x < 2.1) || x > 5) { m++; if (x < 0 && ask(x, y, -6.2) !== false) yes.push(`wall ${x},${y.toFixed(1)}`); } for (let x = 1.65; x <= 2.5; x += 0.1) { m++; if (ask(x, y, -2.7) !== false) yes.push(`wardrobe ${x.toFixed(2)},${y.toFixed(1)}`); } }
  for (let x = -1.4; x <= 0.21; x += 0.1) for (const y of [0.25, 0.35, 0.45]) { m++; if (ask(x, y, -2.9) !== false) yes.push(`front ${x.toFixed(1)},${y}`); }
  assert.ok(no.length <= n * 0.01, `${no.length} of ${n} places on the sofa are called a wall: ${no.slice(0, 5).join(' | ')}`); assert.ok(yes.length <= m * 0.01, `${yes.length} of ${m} are called a place to lie: ${yes.slice(0, 6).join(' | ')}`);
});
test('a wardrobe hides a bot too: beside its edge the floor goes on behind it; a wall that runs along the way has no such edge', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R, o = [0, 0];
  R.stand(2.4, -4.2, o); assert.ok(Math.hypot(o[0] - 2.4, o[1] + 4.2) < 0.4 && !R.meets(o[0], o[1]), 'behind its left edge: ' + o); R.stand(1.9, -3.0, o); const d = Math.hypot(...o); assert.ok(d < 3.1 || d > 4.2, 'never in it: ' + o);
  for (let i = 0; i < 20; i++) R.plan.tick(60, 2.5, 6); const way = R.plan.hide(0.9, -2.4, []); assert.ok(way, 'somewhere to hide'); const e = way[way.length - 1]; assert.ok(!R.meets(e.x, e.z), JSON.stringify(e)); const back = R.plan.see(e.x, e.z, []); assert.ok(back && R.meets(back.at(-1).x, back.at(-1).z), 'and to come out again');
  // many cameras: the noise in their pictures must not decide it
  let places = 0; const beyond = []; for (let k = 0; k < 10; k++) { for (let q = 0; q < k * 7; q++) look(HOME, VIEW, { w: 16, h: 9 }); const c = phone({ boxes: [[-1, 1, 0, 2.6, -9, 3]] }); await c.start(); await roundLook(c, [[-28, -12], [0, -12], [28, -12], [0, -6]]); for (let y = -50; y <= 50; y += 2) for (const l of [2, 3, 4, 5, 6, 8]) { const x = Math.sin(y * DEG) * l, z = -Math.cos(y * DEG) * l; if (Math.abs(x) < 1.02) continue; if (!c.R.stand(x, z, o)) continue; places++; if (Math.abs(o[0]) >= 1.02) beyond.push(`#${k} ${x.toFixed(2)}, ${z.toFixed(2)} -> ${o.map((v) => v.toFixed(2))}`); } }
  assert.ok(places > 1000); assert.equal(beyond.length, 0, `${beyond.length} of ${places}: ${beyond.slice(0, 4).join(' | ')}`);
});
test('a wall goes on behind the sofa that hides its foot: what is thrown over or beside the sofa stays in the room', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const ph = makePhysics([], null, () => p.R), out = new Float32Array(PLAN_N * 3), rest = [0, 0, 0];
  const toss = (x, y, z, flat, dur = 0.8) => { throwAt(out, ph, 0.1, 1.55, -0.45, x, y, z, dur, 1.1, 0.048, rest, flat); let far = 0; for (let i = 0; i < PLAN_N; i++) far = Math.min(far, out[i * 3 + 2]); return far; };
  let n = 0, out1 = 0; const bad = []; for (let x = -3; x <= 3.21; x += 0.2) for (const y of [0, 0.3, 0.8, 1.5]) for (const dur of [0.45, 0.6, 0.8]) for (const past of [-0.7, 0, 0.5]) { const k = (6.2 + past) / 6.2, far = toss(x * k, Math.max(0, 1.62 + (y - 1.62) * k), -6.2 * k, false, dur); n++; if (far < -6.6 || Math.abs(rest[0]) > 4) { out1++; if (bad.length < 4) bad.push([x.toFixed(1), y, dur, past, far.toFixed(1)].join(' ')); } }
  assert.ok(out1 <= n * 0.01, `${out1} of ${n} left the room: ${bad.join(' | ')}`);
  toss(-0.6, 0.85, -3.35, true); assert.ok(Math.abs(rest[1] - 0.85) < 0.12 && rest[2] > -3.8 && rest[2] < -2.9, 'on the sofa: ' + rest);
  toss(-0.6, 0, -4.9, true); assert.ok(rest[1] < 0.1 && rest[2] < -3.9 && rest[2] > -6.2, 'behind the sofa it is free: ' + rest);
});
/** How often does f ask the memory this? */
const counted = (what, f) => { const old = Memory.prototype[what]; let n = 0; Memory.prototype[what] = function (...a) { n++; return old.apply(this, a); }; try { f(); } finally { Memory.prototype[what] = old; } return n; };
test('where one can stand is found out once and kept until the camera looks there again: a bot that stands or walks and a plan that goes round cost next to nothing', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const R = p.R, o = [0, 0], S = [0, 0, 0], rays = (f) => counted('ray', f), round = () => { for (let i = 0; i < 10; i++) R.plan.tick(6, 1.6, 7); };
  const first = rays(round); assert.ok(first > 400, 'the first time round: ' + first); assert.equal(rays(round), 0, 'nothing new was seen: nothing is asked again');
  R.stand(-0.6, -3.4, o); assert.equal(rays(() => { for (let i = 0; i < 30; i++) R.stand(-0.6 * (1 + i * 0.004), -3.4 * (1 + i * 0.004), o); }), 0, 'thirty steps on the same way');
  p.turn = p.yaw = 0; p.see(); await p.run(0.1); const some = rays(round); assert.ok(some > 0 && some < first * 0.6, `after one look ahead only what it saw: ${some} of ${first}`);
  assert.equal(R.free(-0.6, -3.4), false); p.how.boxes = [HOME[0], HOME[2]]; for (let i = 0; i < 6; i++) { p.turn = p.yaw = (i % 3 - 1) * 5; p.pitch = -14; p.see(); await p.run(0.4); } assert.equal(R.free(-0.6, -3.4), true, 'the sofa was carried away: he may stand there'); R.along(-0.17, -0.985, 5, S); assert.ok(S[0] > 4.5, 'and the plan knows: ' + S);
  p.turn = p.yaw = 0; round(); await p.run(5); assert.ok(rays(round) > first * 0.8, 'what was seen gets old: asked again after some seconds');
});
test('what lies still behind the sofa costs next to nothing: what stops it there is found out once', async () => {
  const p = phone({ boxes: HOME }); await p.start(); await roundLook(p, [[-28, -12], [0, -14], [28, -12], [0, -4], [40, -6], [0, -10]]); const n = new Float64Array(5), hit = (x, y, z) => { n.fill(0); n[4] = 0.048; p.R.touch([x, y, z], 0, n); return [...n]; };
  let z = -5.9; while (z > -6.7 && !hit(-0.6, 0.2, z)[3]) z -= 0.02; const at = [-0.6, 0.2, z - 0.03], was = hit(...at); assert.ok(was[3] > 0 && was[2] > 0.9, 'the wall behind the sofa: ' + was); const c = counted('trust', () => { for (let i = 0; i < 100; i++) assert.deepEqual(hit(...at), was); }); assert.ok(c <= 300, c + ' cells asked for a hundred times the same');
});
test('under a table one sees the floor go on: a grenade rolls through there and is not stopped by the edge of its top', async () => {
  const p = phone({ boxes: [[-3.6, 3.6, 0, 2.6, -6.2, 2.5], [-0.9, 0.9, 0.7, 0.76, -3.6, -2.8]] }); await p.start(); await roundLook(p, [[-28, -12], [0, -20], [28, -12], [0, -10]]); const n = new Float64Array(5), hit = (x, y, z) => { n.fill(0); n[4] = 0.048; p.R.touch([x, y, z], 0, n); return n[3] > 0; };
  for (const x of [-0.5, 0, 0.5]) { for (let z = -2.4; z > -4.2; z -= 0.05) assert.ok(!hit(x, 0.05, z), `stopped under the table at ${x}, ${z.toFixed(2)}`); let foot = 0; for (let z = -6.05; z > -6.45; z -= 0.02) if (hit(x, 0.05, z)) foot++; assert.ok(foot >= 3, 'but the foot of the wall stops it: ' + foot); }
});
test('on open ground nothing is made up: a car beside the way does not stop a grenade that rolls past it', async () => {
  const p = phone({ boxes: [[1.2, 3.4, 0, 1.5, -5.4, -3.6]] }); await p.start(); await roundLook(p, [[-28, -14], [0, -18], [28, -14], [0, -12]]); const n = new Float64Array(5), stopped = []; assert.equal(p.R.ready, true);
  const seen = (x, z) => { const l = Math.hypot(x, 1.57, z); return p.R.memory.know(x / l, -1.57 / l, z / l, p.R.memory.out).trust > 0.25; }; let known = 0;
  for (let x = -2.4; x <= 0.61; x += 0.3) for (let z = -2.6; z > -6.5; z -= 0.05) { if (seen(x, z)) known++; n.fill(0); n[4] = 0.048; p.R.touch([x, 0.05, z], 0, n); if (n[3] > 0) stopped.push(`${x.toFixed(1)}, ${z.toFixed(2)}`); }
  assert.ok(known > 300, 'the camera has seen that ground: ' + known); assert.equal(stopped.length, 0, stopped.length + ' places: ' + stopped.slice(0, 5).join(' | '));
});

/* ---------- joined with the night picture and the lines about tags: one line on the screen at a time ---------- */
/** Nobody has said what a metre is, and the phone is held up: the match asks for the floor. go(p): what happens in every frame. */
async function upright(go = () => {}) {
  const p = phone({ floor: false, fresh: true }), level = (t) => { if (p.u && Math.floor(t * 3) !== p.k) { p.k = Math.floor(t * 3); p.see({ light: p.light }); } go(p); }; p.level = level;
  await p.run(0.2); p.pitch = 2; p.phase('countdown'); await p.run(5.5, level); p.phase('play'); return p;
}
test('the floor line waits behind every other line of the HUD: only the seconds in which it can be read count', async () => {
  let shown = false; const p = await upright((q) => { if (q.R.read) q.R.read(shown); }); await p.run(6, p.level); assert.ok(p.R.ask, 'it is wanted'); await p.run(20, p.level); assert.ok(p.R.ask, 'a fight went on for 20 s: it still waits');
  shown = true; await p.run(5, p.level); assert.ok(p.R.ask); await p.run(3, p.level); assert.equal(p.R.ask, null, 'read for seven seconds: gone');
  const q = await upright((x) => { if (x.R.read) x.R.read(false); }); await q.run(6, q.level); assert.ok(q.R.ask); q.pitch = -30; q.see(); q.see(); q.pitch = 2; await q.run(0.3); assert.equal(q.R.ask, null, 'he looked down by himself before he ever read it: nothing to ask any more'); assert.equal(q.R.debug().floor.asks, 0, 'and it does not count as asked');
});
test('no floor line for somebody who is out, and none in the dark, where a look says nothing: the 3-2-1 does not wait for one either', async () => {
  const p = await upright(); await p.run(6, p.level); assert.ok(p.R.ask); p.G.self.alive = false; await p.run(0.1, p.level); assert.equal(p.R.ask, null); await p.run(60, p.level); assert.equal(p.R.ask, null, 'not in a minute of being out');
  const d = await upright((q) => { q.light = 20; }); let n = 0; await d.run(60, (t) => { d.level(t); if (d.R.ask) n++; }); assert.equal(n, 0, 'dark'); assert.equal(d.R.why, 'dark');
  const c = phone(); await c.run(0.2); c.phase('countdown'); await c.run(0.3); assert.ok(c.R.ask && c.R.hold); c.see({ light: 20 }); await c.run(0.1); assert.equal(c.R.ask, null); assert.equal(c.R.hold, false);
});
test('one place decides who gives way (render/order.js): the room looks less or rests when it is told to, not because the finder of friends looks less', async () => {
  const p = phone(); assert.equal(p.R.works, false); await p.start(); assert.equal(p.R.works, true); assert.equal(p.calm, 0); p.ctx.mods.Vision.calm = 2; await p.run(0.1); assert.equal(p.calm, 0, 'the finder is another matter'); p.R.calm = 2; await p.run(0.1); assert.equal(p.calm, 2);
  assert.equal(p.R.busy, false); p.D.busy = true; assert.equal(p.R.busy, true); p.D.busy = false; p.R.settle(); assert.ok(p.calls.includes('settle'));
  let was = p.R.sure, jump = 0; p.R.give('hot'); assert.ok(p.calls.includes('rest hot')); assert.equal(p.R.works, false); await p.run(1, () => { jump = Math.max(jump, was - p.R.sure); was = p.R.sure; }); assert.equal(p.R.ready, false); assert.equal(p.R.sure, 0); assert.ok(jump < 0.15, 'it fades'); assert.equal(p.R.state, 'off');
  await p.run(3); assert.deepEqual(p.said, ['The phone is warm. Real cover rests for now.']); assert.match(p.R.about().hint, /warm/); assert.equal(p.G.cfg.cover, true, 'the switch stays on'); p.phase('home'); await p.run(0.2); p.D.state = 'rest'; await p.start(); assert.equal(p.R.works, true, 'the next match has it again');
});
test('the switch in Settings after real cover was given up: warm = it stays on and is back with the next match; slow = switching it on is a wish that counts', async () => {
  const p = phone(); await p.start(); p.R.give('hot'); await p.run(0.2); let a = p.R.about(); assert.equal(a.on, true, 'his choice stands'); assert.match(a.hint, /warm/); assert.match(a.hint, /next match/); assert.doesNotMatch(a.hint, /Switch it on/); assert.equal(p.R.wish, false);
  p.R.turnOff(); assert.equal(p.R.about().on, false); const q = phone(); await q.start(); q.R.give('slow'); await q.run(0.2); a = q.R.about(); assert.equal(a.on, false); assert.match(a.hint, /slow/); assert.match(a.hint, /Switch it on to try again/); await q.R.turnOn(); assert.equal(q.R.wish, true); assert.equal(q.R.about().on, true); assert.doesNotMatch(q.R.about().hint, /slow/);
});
test('given up as too slow, or because the page died twice while it ran: that holds for every later match, also after a reload, until the player switches it on again', async () => {
  for (const why of ['slow', 'died', 'memory']) {
    const p = phone(); await p.start(); if (why === 'slow') p.R.give('slow'); else { p.D.state = 'off'; p.D.why = why; p.u.onState('off', why); } let was = p.R.sure, jump = 0; await p.run(3, () => { jump = Math.max(jump, was - p.R.sure); was = p.R.sure; }); assert.ok(jump < 0.15, 'it fades'); assert.equal(p.said.length, 1); assert.ok(p.said[0].startsWith('Real cover is off. ') && p.said[0].includes(WHY[why]), p.said[0]);
    const n = () => p.calls.filter((c) => c === 'start').length, before = n(); for (let i = 0; i < 3; i++) { p.phase('home'); await p.run(0.3); p.D.state = 'rest'; await p.start(); } assert.equal(n(), before, why + ': later matches do not begin it again'); assert.equal(p.R.works, false); assert.equal(p.said.length, 1);
    const q = phone({ cover: p.G.cfg.cover, stored: p.stored }); await q.run(0.3); await q.R.learn(); let a = q.R.about(); assert.equal(a.on, false); assert.ok(a.hint.includes(WHY[why]) && /Switch it on to try again/.test(a.hint), 'after a reload: ' + a.hint); assert.equal(q.R.offer(), null); q.phase('countdown'); await q.run(3); q.phase('play'); await q.run(3); assert.ok(!q.calls.includes('start')); assert.deepEqual(q.said, []);
    q.phase('home'); await q.run(0.2); assert.equal(await q.R.turnOn(), true); assert.ok(q.calls.includes('again'), 'the verdict goes'); a = q.R.about(); assert.equal(a.on, true); assert.ok(!a.hint.includes(WHY[why])); await q.start(); assert.ok(q.calls.includes('start')); assert.equal(q.R.works, true);
  }
});
test('the camera is off (the match starts without it): real cover is not at work, so nobody waits for it to give way', async () => {
  const p = phone(); p.G.pose.camera = false; await p.run(0.2); p.phase('countdown'); await p.run(1); p.phase('play'); await p.run(1); assert.equal(p.calls.includes('start'), false); assert.equal(p.R.works, false); p.G.pose.camera = true; await p.run(0.2); assert.equal(p.R.works, true);
});
test('too dark to see anything: a look every few seconds only, and at once again when the game itself measures light', async () => {
  const p = phone(); let luma = 20; p.ctx.mods.Vision.tone = () => ({ luma }); await p.start(); assert.equal(p.calm, 0); p.see({ light: 20 }); await p.run(0.1); assert.equal(p.R.why, 'dark'); assert.equal(p.calm, 3); luma = 80; await p.run(0.1); assert.equal(p.calm, 0, 'light again: look, and find out'); p.see({ light: 80 }); luma = 20; await p.run(0.5); assert.equal(p.R.why, ''); assert.equal(p.calm, 0);
});
test('what the game aims for reaches the network, so that it knows a late frame when it sees one, and that it is to be quiet for a moment', async () => {
  const p = phone(); let got = null; const f = p.D.update; p.D.update = (t, s) => { got = { ...s }; f(t, s); }; p.R.rate = 30; await p.start(); assert.equal(got.rate, 30); assert.equal(got.hush, false); p.R.hush = true; await p.run(0.1); assert.equal(got.hush, true);
});
test('the switch while the files come: off is off at once, and on again waits for the stop and goes on', async () => {
  const p = phone({ have: false, cover: false }), parts = []; p.D.get = (say) => new Promise((ok) => { p.calls.push('get'); say({ part: 0.3, done: 3, total: 10 }); parts.push(ok); }); p.D.halt = () => { p.calls.push('halt'); setTimeout(() => parts.shift()({ ok: false, why: 'stopped' }), 20); };
  await p.R.learn(); const a = p.R.turnOn(); await new Promise((r) => setTimeout(r, 5)); assert.deepEqual([p.R.about().on, /30 %/.test(p.R.about().hint), !!p.R.load], [true, true, true]);
  p.R.turnOff(); assert.equal(p.G.cfg.cover, false); assert.equal(p.R.about().on, false); assert.doesNotMatch(p.R.about().hint, /Getting it/); assert.equal(p.R.load, null, 'no line that says it is coming'); const b = p.R.turnOn(); assert.equal(await a, false); await new Promise((r) => setTimeout(r, 40));
  assert.equal(p.calls.filter((c) => c === 'get').length, 2); assert.equal(p.G.cfg.cover, true); assert.equal(p.R.about().on, true); parts.shift()({ ok: true, why: '' }); assert.equal(await b, true); assert.equal(p.R.have, true); assert.equal(p.G.cfg.cover, true); assert.deepEqual(p.said, []);
});
test('a yard: the wall round it is a wall however far away it is, not a pillar with a field behind it; and past a real pillar the yard ends at that wall', async () => {
  for (const far of [9, 13, 16, 19]) {
    const p = phone({ b: 0.02, boxes: [[-0.9, -0.55, 0, 3, -1.8, -1.45], [-30, 30, 0, 2.3, -far - 0.3, -far]] }); await p.start(); const R = p.R, o = [0, 0], S = [0, 0, 0];
    for (const a of [-26, -18, 2, 8, 14]) { const x = Math.sin(a / 57.3), z = -Math.cos(a / 57.3), wall = far / -z; for (const d of [wall + 2, 24, 44]) { assert.ok(R.stand(x * d, z * d, o), `${far} m, ${a} degrees`); const r = Math.hypot(...o); assert.ok(r < wall, `the wall ${a} degrees to the side stands ${wall.toFixed(1)} m away, the bot at ${r.toFixed(1)}`); assert.ok(r > wall * 0.6, `and before it, not at his feet: ${r.toFixed(1)}`); } R.along(x, z, 44, S); assert.ok(S[2] < wall, `the plan too: ${S}`); }
  }
});
