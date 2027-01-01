// A match in a yard that the game has to see for itself, for the tests: the host with its real bots, the real src/room (room.js, see.js, memory.js, plan.js), and a camera that
// looks at made-up boxes (test/unit/roomscene.mjs) from the hand of a player who turns this way and that. Only the network is not real: its answer is the truth, bent and noisy.
// Not a test itself.
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import { createRoom } from '../../src/room/room.js';
import { makeEyes } from '../../src/room/see.js';
import { turnOf, lay } from '../../src/render/cover.js';
import { VERSION, TICK_HZ, RULES, EYE } from '../../src/core/const.js';
import { look, sweep, VIEW, cast, DEG } from './roomscene.mjs';

const STEP = 1 / TICK_HZ, H = Host.H;
/** The yard of a farm house, seen from its veranda: two pillars before the player, the house behind him, a wall of brick round the yard, sheds left, open sky. y = 0 is the yard; the player
 *  stands `up` metres above it. */
export const YARD = [[-1.5, -1.15, 0, 3, -1.45, -1.1], [1.0, 1.35, 0, 3, -1.45, -1.1], [-30, 30, 0, 3.2, 2.2, 6], [-13, 16, 0, 2.0, -17.3, -17], [16, 16.3, 0, 2.0, -17, 3], [-13.3, -13, 0, 2.0, -17, 3], [-13, -9, 0, 2.4, -14, -8]];
/** go(t) -> [yaw, pitch] of the player. o: { role: 'solo' (practice) or 'host' (he pressed Create game), boxes, up, mode, space, bots, level, seed, cover, noise, held: the phone never sees the floor in the 3-2-1, b: 1/metres where the network says no more than "far" } */
export function yardMatch(o = {}) {
  const role = o.role || 'solo', boxes = o.boxes || YARD, up = o.up === undefined ? 0.35 : o.up, on = {}, quiet = { role: 'host', id: 'host', toAll() {}, to() {} };
  if (Host.active) { Host.init({ G: { paused: false }, mods: { Net: quiet, Bots }, query: new URLSearchParams('') }); Host.close(); }
  const T = { t: 100, events: [], yaw: 0, pitch: -5, H }, E = makeEyes(); let u = null, at = 0, swept = false, sweeping = false;
  const D = { state: 'none', why: '', words: () => '', lag: 0, can: async () => ({ route: 'gpu', why: '' }), has: async () => true, size: () => ({ wire: 1, disk: 1 }), get: async () => ({ ok: true }), halt() {}, again() {}, warm: async () => true, async start(x) { u = x; D.state = 'on'; u.onState('on', ''); return true; }, stop() { D.state = 'rest'; }, update() {}, busy: false, rest() {}, clear() { E.clear(); }, settle() {}, floor(v) { if (v && o.held) return false; if (v) { E.floor(true, T.t); sweeping = true; return true; } sweeping = false; return Promise.resolve(E.floor(false, T.t)); } };
  const self = { x: 0, z: 0, yaw: 0, pitch: 0, alive: true, kickYaw: 0 }, G = { phase: 'home', world: 'ar', role, now: T.t, paused: false, test: false, players: new Map(), cfg: { cover: o.cover !== false, arFov: 66 }, self, pose: { ok: true, camera: true, camAspect: 16 / 9, lens: 1, roll: 0, anchor: true, moving: false, steps: false, turn: 0, yaw: 0, pitch: -5 } };
  const cover = { now: null, look(a) { const v = a.view, tx = Math.tan(v.hfov * DEG / 2); cover.now = { cut: a.cut, w: a.w, h: a.h, tx, ty: tx / v.ratio, R: lay(turnOf(v.yaw, v.pitch, v.roll, new Float32Array(9)), new Float32Array(9)) }; }, memory() {}, blind() { cover.now = null; }, frame() {}, sweep() {}, clear() { cover.now = null; }, state: () => ({}) };
  const Net = { role, id: 'host', toAll(m) { if (m.t === 'ev') T.events.push(...m.e.map((e) => ({ ...e, at: H.now }))); }, to() {} };
  const ctx = { G, bus: { on: (k, f) => { (on[k] = on[k] || []).push(f); }, emit: (k, e) => { for (const f of on[k] || []) f(e); } }, View: { w: 844, h: 475, rot: 0 }, dom: { cam: {} }, R: { isAR: true, camera: null }, Store: { get: (k, d) => d, set() {} }, query: new URLSearchParams('seed=' + (o.seed || '3')),
    mods: { Depth: D, Net, Bots, Sensors: { gaps: 0, poseAt: () => true, cameraDelay() {} }, Vision: { calm: 0, cutAt: 0 } } };
  const R = T.R = createRoom({ now: () => T.t, cover: () => cover, setCfg: (g, k, v) => { g.cfg[k] = v; } }); R.init(ctx); ctx.mods.Room = R;
  Host.init(ctx); Host.open({ mode: o.mode || 'ffa', world: 'ar', mins: 10, botCount: o.bots === undefined ? 3 : o.bots, botLevel: o.level || 2, hit: 'both', space: o.space || 'yard', lives: 0 });
  Host.onMessage('host', { t: 'hello', pid: 'pid-host-x', name: 'host', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 });
  if (role !== 'solo') for (let i = 0; i < (o.bots === undefined ? 3 : o.bots); i++) Host.addBot(o.level || 2);      // a match he made for friends, and nobody came: the bots are put in by hand
  /** A friend with a phone of his own comes in, or goes home. */
  T.friend = (id, home) => { if (home) return Host.onMessage(id, { t: 'bye' }); Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-xx', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 }); };
  T.pose = G.pose; T.me = () => H.players.get('host'); T.bots = () => [...H.players.values()].filter((p) => p.bot && !p.perk);
  const phase = (to) => { const from = G.phase; if (from === to) return; G.phase = to; ctx.bus.emit('phase', { from, to }); };
  /** One look of the network at what is ahead: 1/metres as it gives it. o.far: from so many metres on it knows no more than "far". */
  const see = () => { const l = look(boxes, { ...VIEW, yaw: T.yaw, pitch: T.pitch, roll: o.roll || 0, eye: EYE }, { w: 160, h: 90, eye: EYE + up, b: o.b === undefined ? 0.02 : o.b, noise: o.noise === undefined ? 0.03 : o.noise }), px = new Uint8ClampedArray(l.w * l.h * 4); for (let i = 0; i < l.w * l.h; i++) px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = 255 * Math.min(1, l.d[i] * 3), px[4 * i + 3] = 255;
    const a = E.look(l.d, px, l.w, l.h, l.view, T.t, null); if (!u) return; u.onAnswer({ ...a, light: 110, view: { ...l.view }, at: T.t, ms: 90, all: 100 }); if (a.d) u.onMemory(E.memory(null)); };
  T.run = async (secs, go, each) => {
    for (let i = 0; i < Math.round(secs * TICK_HZ); i++) {
      T.t += STEP; G.now = T.t; const p = go ? go(T.t) : null; if (p) { T.yaw = p[0]; T.pitch = p[1]; } if (sweeping) { T.pitch = -32; T.yaw = 35 * Math.sin(T.t * 1.6); }
      G.pose.turn = G.pose.yaw = self.yaw = ((T.yaw % 360) + 360) % 360; G.pose.pitch = self.pitch = T.pitch; const m = T.me(); if (m) { self.x = m.x; self.z = m.z; self.alive = m.alive; }
      Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: self.yaw, pitch: self.pitch, w: 'pulse', fix: false, acc: null });
      if (T.t - at > (sweeping ? 0.3 : 0.5) && D.state === 'on') { at = T.t; see(); } R.update(STEP, T.t); Host.update(T.t); phase(H.phase === 'lobby' ? 'home' : H.phase); await null; await null; await null; if (each) each(H.now);
    }
  };
  T.start = async (go) => { if (H.phase === 'lobby') Host.start(); await T.run(H.playAt - H.now + 0.4, go); return T; };
  /** Is the straight way from the player's eye to (x, y, z) of the GAME free of real things? The game takes his eye for EYE over the ground, so what is `up` higher is that much farther than it says. */
  T.open = (x, y, z) => { const d = [x, y - EYE, z], l = Math.hypot(...d); return cast(boxes, 0, EYE + up, 0, ...d) > l * (EYE + up) / EYE * 0.98; };
  /** How much of a figure there stands before every real thing (0..1), by the truth. */
  T.true = (b) => { let n = 0; const Y = [1.66, 1.38, 1.12, 0.9, 0.5, 0.18]; for (const y of Y) if (T.open(b.x, y, b.z)) n++; return n / Y.length; };
  return T;
}
/** How the player of the recordings turned: slowly over the yard, sometimes quickly, now and then to the house. */
export const wander = (t) => [70 * Math.sin(t * 0.31) + 35 * Math.sin(t * 0.83 + 1), -5 + 5 * Math.sin(t * 0.47)];
