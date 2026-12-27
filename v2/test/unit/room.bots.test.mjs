// Real cover: real bots and a real host in the real Room (src/room/room.js), which knows its surroundings only from looks at a made-up home, as in a match. fakeroom.mjs answers from the
// boxes themselves: what goes wrong at the edge of a thing, where the picture and the plan do not agree to the hand's breadth, is not to be seen there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom } from '../../src/room/room.js';
import { makeEyes } from '../../src/room/see.js';
import { turnOf, lay } from '../../src/render/cover.js';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import * as U from '../../src/core/util.js';
import { VERSION, TICK_HZ } from '../../src/core/const.js';
import { look, VIEW, DEG } from './roomscene.mjs';

const N = { w: 160, h: 90 }, H = Host.H;
/** A solo match in a home of boxes. late: the floor look is judged so many updates after "Go", as on a slow phone; until then the room is not known. at(t) -> [turn, pitch] of the phone, each(t, H, R) after every update; t counts from "Go". */
async function match(boxes, { seed = '3', level = 4, bots = 1, secs = 10, late = 0, at, each }) {
  const on = {}, px = new Uint8Array(N.w * N.h * 4).fill(120), E = makeEyes(); let t = 100, u = null, turn = 0, pitch = -10, answer = null;
  const D = { state: 'none', why: '', words: () => '', lag: 0, ms: 120, can: async () => ({ route: 'gpu', why: '' }), has: async () => true, size: () => ({ wire: 1, disk: 1 }), get: async () => ({ ok: true }), halt() {}, again() {}, warm: async () => true, async start(x) { u = x; D.state = 'on'; u.onState('on', ''); return true; }, stop() { D.state = 'rest'; }, update() {}, busy: false, rest() {}, settle() {}, clear() {}, mark() {}, away() {}, floor: (v) => (v ? D.state === 'on' : new Promise((r) => { answer = () => r({ ok: true, sure: 0.9, why: '', looks: 6, tilt: { x: 0, z: 0 }, hfov: 0, lensSure: 0 }); if (!late) answer(); })) };
  const G = { phase: 'home', world: 'ar', role: 'solo', now: t, test: false, players: H.players, cfg: { cover: true, arFov: 66 }, self: { x: 0, z: 0, yaw: 0, pitch: -10, alive: true, kickYaw: 0 }, pose: { ok: true, camera: true, camAspect: 16 / 9, lens: 1, roll: 0, anchor: true, moving: false, steps: false, turn: 0, yaw: 0, pitch: -10 }, set: null };
  const cover = { now: null, look(a) { const v = a.view, tx = Math.tan(v.hfov * DEG / 2); this.now = { cut: a.cut, w: a.w, h: a.h, tx, ty: tx / v.ratio, R: lay(turnOf(v.yaw, v.pitch, v.roll, new Float32Array(9)), new Float32Array(9)) }; }, memory() {}, blind() { this.now = null; }, frame() {}, sweep() {}, clear() { this.now = null; } };
  const ctx = { G, bus: { on: (k, f) => { (on[k] = on[k] || []).push(f); }, emit: (k, e) => { for (const f of on[k] || []) f(e); } }, View: { w: 844, h: 475, rot: 0 }, dom: { cam: {} }, R: { isAR: true, camera: null }, Store: { get: (k, d) => d, set() {} }, mods: { Depth: D, Sensors: { gaps: 0, poseAt: (q, out) => { out.yaw = out.turn = turn; out.pitch = pitch; out.roll = 0; return true; }, cameraDelay() {} }, Vision: { calm: 0, cutAt: 0 } } };
  const R = createRoom({ now: () => t, cover: () => cover, setCfg() {} }); R.init(ctx); const mods = { Net: { role: 'solo', id: 'host', toAll() {}, to() {} }, Bots, Room: R }; if (Host.active) Host.close();
  Host.init({ G: { paused: false }, mods, query: new URLSearchParams('seed=' + seed) }); Host.open({ mode: 'ffa', world: 'ar', mins: 10, botCount: bots, botLevel: level, hit: 'both', space: 'room', lives: 0 }); Host.onMessage('host', { t: 'hello', pid: 'pid-host-x', name: 'me', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 }); G.set = H.set;
  const see = () => { const l = look(boxes, { ...VIEW, yaw: turn, pitch }, N), a = E.look(l.d, px, l.w, l.h, l.view, t - 0.1, null); u.onAnswer({ ...a, light: 110, view: { ...l.view }, at: t - 0.1, ms: 90, all: 100 }); if (a.d) u.onMemory(E.memory(null)); };
  const step = async () => { t += 1 / 30; G.now = t; if (late && answer && H.phase === 'play' && --late === 0) answer(); Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: U.wrap360(turn), pitch, w: 'pulse', fix: false, acc: null }); Host.update(t); if (H.phase !== G.phase && H.phase !== 'lobby') { const from = G.phase; G.phase = H.phase; ctx.bus.emit('phase', { from, to: H.phase }); } G.pose.turn = G.pose.yaw = G.self.yaw = U.wrap360(turn); G.pose.pitch = pitch; R.update(1 / 30, t); await null; await null; await null; };
  Host.start(); E.floor(true, t); let k = -1, t0 = t; while (H.phase === 'countdown') { const s = t - t0; pitch = s < 3.2 ? -30 : -8; turn = s < 3.2 ? 42 * Math.sin(s * 1.9) : turn * 0.9; await step(); if (Math.floor(s * 4) !== k && D.state === 'on') { k = Math.floor(s * 4); see(); } } E.floor(false, t);
  t0 = t; while (t < t0 + secs && H.phase === 'play') { const [a, b] = at(t - t0); turn += U.clamp(a - turn, -70 / 30, 70 / 30); pitch = b; await step(); const me = H.players.get('host'); me.hp = 100; me.alive = true; if (Math.floor(t * 3) !== k) { k = Math.floor(t * 3); see(); } each(t - t0, H, R); }
}

/** The home of the browser check (tools/coverscene.cjs): a sofa ahead, a wardrobe to the right. */
const HOME = [[-7.6, -3.6, 0, 2.6, -10, 6.5], [3.6, 7.6, 0, 2.6, -10, 6.5], [-7, 7, 0, 2.6, -10, -6.2], [-7, 7, 0, 2.6, 2.5, 6.5], [-7, 7, 2.6, 2.9, -10, 6.5], [-1.7, 0.5, 0, 0.85, -3.8, -2.9], [1.5, 2.7, 0, 2.1, -3.3, -2.7]];
test('a hurt bot on his way behind the wardrobe does not stop at its edge, where the next step is not quite free: he goes round the corner, hides, comes out again and shoots', async () => {
  for (const seed of ['3', '7', '13']) {
    let b = null, hurt = false, hid = -1, out = -1, still = 0, most = 0, was = null, far = 0;
    await match(HOME, { seed, secs: 15, at: (t) => (t < 5 ? [[-28, -12], [0, -14], [28, -12]][Math.min(2, Math.floor(t / 1.7))] : [22, -7.5]), each: (t, H, R) => {
      if (t < 6.4) return; if (!b) { b = [...H.players.values()].find((q) => q.bot); H.players.get('host').guardUntil = 0; b.x = b.ai.px = 0.9; b.z = b.ai.pz = -2.4; b.alive = true; b.away = false; b.hp = 100; } if (t < 6.5) return; if (!hurt) { hurt = true; b.hp = 34; b.lastHurtBy = 'host'; was = null; } if (hid < 0) b.lastHurt = H.now; b.hp = Math.min(b.hp, 60);
      const c = b.ai.rc, d = was ? Math.hypot(b.x - was[0], b.z - was[1]) : 1; still = c.mode === 'go' && d < 0.003 ? still + 1 / 30 : 0; most = Math.max(most, still); if (was && !b.away) far = Math.max(far, d * TICK_HZ); was = [b.x, b.z];
      if (hid < 0 && c.mode === 'wait' && R.share(b) <= (c.half ? 0.67 : 0.25)) hid = t; if (hid > 0 && out < 0 && t > hid && R.meets(b.x, b.z) && (c.mode === 'shoot' || !c.mode)) out = t;
    } });
    assert.ok(most < 1, `seed ${seed}: he stood still for ${most.toFixed(1)} s on his way`); assert.ok(hid > 0 && hid < 12, `seed ${seed}: behind it after ${(hid - 6.5).toFixed(1)} s`); assert.ok(out > hid, `seed ${seed}: out again ${out}`); assert.ok(far < 2.7, `seed ${seed}: never moved faster than anybody is pushed along a thing, 2.6 m/s: ${far.toFixed(2)}`);
  }
});

/** A bedroom: the bed ahead is so deep that nobody can stand between it and the wall behind it; to the sides there is room enough. */
const BED = [[-7.3, -3.3, 0, 2.6, -8, 6.6], [3.3, 7.3, 0, 2.6, -8, 6.6], [-7, 7, 0, 2.6, -8, -3.9], [-7, 7, 0, 2.6, 2.6, 6.6], [-7, 7, 2.6, 2.9, -8, 6.6], [-1.3, 1.9, 0, 0.55, -3.4, -1.15]];
test('the room is known only a moment after "Go": the bots are set down as far from the player as the sheet says, not on the near side of the bed at his feet', async () => {
  const near = []; for (const seed of ['2', '4', '7']) {
    const was = new Map();
    await match(BED, { seed, bots: 4, level: 2, secs: 6, late: 5, at: (t) => [t < 1 ? 0 : 60 * Math.sin(t - 1), -8], each: (t, H, R) => { for (const q of H.players.values()) { if (!q.bot || q.perk) continue; const k = was.get(q.id), here = q.alive && !q.away; if (here && R.ready && (!k || Math.hypot(k[0] - q.x, k[1] - q.z) > 0.4)) near.push(seed + ': ' + Math.hypot(q.x, q.z).toFixed(2)); was.set(q.id, here ? [q.x, q.z] : null); } } });
  }
  assert.ok(near.length >= 5, near.length + ' set down'); assert.deepEqual(near.filter((s) => +s.split(' ')[1] < 2.3), [], near.join(', '));
});
