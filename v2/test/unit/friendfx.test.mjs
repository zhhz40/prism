// What is drawn where a friend acts in the real world (SPEC 13.24): the real Fx on a canvas that does nothing. His flame, his light and his tracer, and what there is not: a case, a flame in empty air, a ring of dust.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as Arena from '../../src/core/arena.js';
import { bus } from '../../src/core/bus.js';
import { View } from '../../src/core/view.js';
import { G, resetMatch } from '../../src/core/state.js';
import { Calm } from '../../src/core/calm.js';
import { Where, SEEN, TOLD } from '../../src/client/whereis.js';

vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 1 : k === 'width' ? 40 : k === 'data' ? new Uint8ClampedArray(4) : any()), set: () => true, apply: () => any() });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => any() }) }; globalThis.Image = class {};
const { Fx } = await import('../../src/render/fx.js');
const world = new THREE.Group(), camera = new THREE.PerspectiveCamera(60, 2.16, 0.05, 200); camera.position.set(0, 1.6, 0); camera.updateMatrixWorld();
const R = { world, camera, isAR: true, quality: 2, addShake() {}, muzzle: null, scene: world, tier: 2 };
G.self = { x: 0, z: 0, yaw: 0, pitch: 0, ads: 0, alive: true }; View.w = 844; View.h = 390; Calm.force = false;
Fx.init({ G, bus, View, Arena, mods: {}, R }, R); const { P, SPR, F, S } = Fx._debug; let T = 10;
const tick = (s) => { for (let i = 0; i < Math.round(s * 60); i++) { T += 1 / 60; G.now = T; Fx.update(1 / 60, T); } };
function scene(q = 2) { resetMatch(); R.quality = q; G.world = 'ar'; G.role = 'guest'; G.meId = 'me'; G.pose = { vision: 'on', blind: false }; for (const [id, bot] of [['b', 0], ['d', 2]]) G.players.set(id, { id, bot, alive: true, x: 3, z: -4, rx: 3, rz: -4, ryaw: 0, w: 'pulse' }); Fx.clear(); tick(1 / 60); }
const shot = (by, sure, o = [0, 1.2, -5], w = 'pulse') => bus.emit('shot', { by, w, o, d: [0, 0, 1], len: 5, pellet: 0, mine: false, hit: null, ...(sure !== undefined && { sure }) });
const sprites = (pool, name) => { const out = []; for (let i = 0; i < pool.n; i++) { const o = i * F.STRIDE; if (name === null || pool.d[o + F.SPRITE] === SPR[name]) out.push([pool.d[o + F.PX], pool.d[o + F.PY], pool.d[o + F.PZ]]); } return out; };
const stars = () => sprites(P.glow, 'muzzle'), all = () => ({ glow: P.glow.n, smoke: P.smoke.n, tracers: Fx.stats().tracers, cases: Fx.stats().cases });

test('a friend the camera has: the flame is at his hands, with a soft light round him and on the ground there; no case', () => {
  scene(); shot('b', SEEN); assert.equal(stars().length, 1); const p = stars()[0]; assert.ok(Math.hypot(p[0], p[1] - 1.2, p[2] + 5) < 0.2, 'not at his GPS place: ' + p);
  const soft = sprites(P.glow, 'glow'); assert.ok(soft.some((g) => g[1] > 0.6) && soft.some((g) => g[1] < 0.1), JSON.stringify(soft)); assert.ok(S.light.intensity > 0 || S.lightPeak > 0); assert.equal(Fx.stats().cases, 0);
});

test('nobody knows where he is: no flame, no light, no smoke and no tracer, however often he fires', () => {
  scene(); for (let i = 0; i < 20; i++) shot('b', 0); assert.deepEqual(all(), { glow: 0, smoke: 0, tracers: 0, cases: 0 });
});

test('worked out only: the tracer flies, and a flame hangs there only when the camera cannot look', () => {
  scene(); let n = 0; for (let i = 0; i < 8; i++) { shot('b', TOLD); n = Math.max(n, Fx.stats().tracers); tick(1 / 60); } assert.ok(n > 0); scene(); shot('b', TOLD); assert.equal(stars().length, 0); assert.ok(sprites(P.smoke, null).every((p) => p[2] > -3), 'and no smoke');
  for (const pose of [{ vision: 'off' }, { vision: 'on', blind: true }]) { scene(); Object.assign(G.pose, pose); shot('b', TOLD); assert.equal(stars().length, 1, JSON.stringify(pose)); }
});

test('at most three bright flashes a second on a real person, and a tracer for every shot that has one', () => {
  const run = (by, sure) => { scene(); let bright = 0, trace = 0; for (let i = 0; i < 24; i++) { const a = S.shots | 0; shot(by, sure); bright += stars().length; trace += a !== (S.shots | 0) ? 1 : 0; Fx._debug.P.glow.n = 0; tick(0.084); } return { bright, trace }; };
  const friend = run('b', SEEN), bot = run('d'); assert.ok(friend.bright >= 5 && friend.bright <= 7, 'two seconds: ' + friend.bright); assert.equal(bot.bright, 24, 'a bot is a drawing'); assert.equal(friend.trace, bot.trace);
});

test('a bot\'s shot is what it was: flame at his muzzle, a light, a case', () => {
  scene(); shot('d', undefined, [3, 1.6, -4]); assert.equal(stars().length, 1); assert.ok(Math.hypot(stars()[0][0] - 3, stars()[0][2] + 4) < 1); tick(1 / 60); assert.equal(Fx.stats().cases, 1);
});

/** What the smoke of this blast is tinted: the darkest and the mean of it. */
const smokeOf = (p, kind = 'nade') => { bus.emit('boom', { kind, p, r: 6.5 }); const all = []; for (let i = 0; i < P.smoke.n; i++) { const o = i * F.STRIDE; all.push((P.smoke.d[o + F.TR] + P.smoke.d[o + F.TG] + P.smoke.d[o + F.TBL]) / 3); } return { n: all.length, dark: Math.min(...all), mean: all.reduce((a, b) => a + b, 0) / all.length }; };
const seen = (away) => { G.pose.seen = true; G.pose.box = { x: 380, y: 60, w: 80, h: 250, score: 0.8, m: away, part: 0, away, id: 1, cut: false, yaw: 0, body: { x: 380, y: 60, w: 80, h: 250 } }; G.pose.found = { yaw: 0, pitch: -3, hw: 2, hh: 8, at: G.now, m: away, away, part: 0, id: 1, miss: 0 }; G.self.target = { id: 'b' }; Where.see(G.now); };
test('a blast beside a friend: pale dust, nothing dark over him; elsewhere the smoke is what it was', () => {
  scene(); G.players.delete('d'); seen(5); const by = smokeOf([0, 0.5, -4.5]); assert.ok(by.n > 10 && by.dark > 0.75, JSON.stringify(by)); scene(); G.players.delete('d'); seen(5); const far = smokeOf([9, 0.5, 6]); assert.ok(far.dark < 0.6, JSON.stringify(far)); assert.equal(far.n, by.n, 'the blast is the same');
});
test('somebody real comes back in: no ring of dust out of the grass or the carpet; a bot has his', () => {
  for (const [q, n] of [[0, 4], [2, 7]]) { scene(q); bus.emit('spawn', { id: 'b', x: 3, z: -4, yaw: 0, me: false }); assert.deepEqual(all(), { glow: 0, smoke: 0, tracers: 0, cases: 0 }); bus.emit('spawn', { id: 'd', x: 3, z: -4, yaw: 0, me: false }); assert.equal(P.smoke.n, n); }
});

test('hit numbers hang where he was seen, not at his GPS place; nobody knows where he is: where my shot went', () => {
  scene(); G.cfg = { controls: 'pro' }; G.set = { ...G.set, space: 'yard', hit: 'both' }; G.now = T; Where.clear(); const b = G.players.get('b'); Object.assign(b, { x: 12, z: 6, rx: 12, rz: 6, acc: 17, isMe: false, _tagId: -1 });
  Object.assign(G.pose, { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, anchor: false, fix: { acc: 17 }, acc: 17, seen: false, box: null, others: [] });
  const hit = () => { bus.emit('damage', { to: 'b', by: 'me', amt: 20, zone: 'body', mine: true, absorbed: 0, hp: 80 }); return Fx._debug.nums().filter((m) => m.on).pop(); };
  assert.equal(hit(), undefined, 'never seen, and no shot of mine: both phones are 17 m wrong, nothing hangs at the GPS place');
  G.self.target = { id: 'b' }; G.pose.seen = true; G.pose.box = { x: 0, y: 0, w: 1, h: 1, yaw: 0, away: 6, m: 6, part: 0, id: 3 }; Where.see(T); G.self.target = null; G.pose.seen = false; G.pose.box = null; tick(2);
  const m = hit(); assert.ok(m.follow && Math.hypot(m.x, m.z + 6) < 1, JSON.stringify([m.x, m.z]));
});
