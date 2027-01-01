// A match of friends in the real world, for the tests: the host with its real bots, and for every person a phone of his own with the real src/room that sees only his own surroundings
// (made-up boxes, test/unit/roomscene.mjs). They share one frame, a few metres wrong, or stand in quite different places. A guest's phone says over a line that takes its time what the
// game's own client says: whom it cannot see, and where a bot would be in reach. Not a test itself.
import { look, VIEW, cast, DEG } from './roomscene.mjs';

/** Boxes moved in the frame: another place, or the error of somebody's GPS. */
export const moved = (boxes, x, z) => boxes.map(([a, b, c, d, e, f, ...q]) => [a + x, b + x, c, d, e + z, f + z, ...q]);
/** The yard of test/unit/yardmatch.mjs: a house behind the player at the origin, a wall round it, sheds. */
export const YARD = [[-1.5, -1.15, 0, 3, -1.45, -1.1], [1.0, 1.35, 0, 3, -1.45, -1.1], [-30, 30, 0, 3.2, 2.2, 6], [-13, 16, 0, 2.0, -17.3, -17], [16, 16.3, 0, 2.0, -17, 3], [-13.3, -13, 0, 2.0, -17, 3], [-13, -9, 0, 2.4, -14, -8]];
/** A house on one side: who stands at (0, 0) and who stands at (8, -10.5) see round its corner, each his own part of the yard. */
export const CORNER = [[3, 22, 0, 3.2, -7, 7], [-12.3, -12, 0, 2.0, -19, 8], [-12, 22, 0, 2.0, -19.3, -19], [22, 22.3, 0, 2.0, -19, -7], [-12, 3, 0, 2.0, 7, 7.3], [-6, -4.4, 0, 1.1, -6, -4.6]];
export const LIVING = [[-7.6, -3.6, 0, 2.6, -10, 6.5], [3.6, 7.6, 0, 2.6, -10, 6.5], [-7, 7, 0, 2.6, -10, -6.2], [-7, 7, 0, 2.6, 2.5, 6.5], [-7, 7, 2.6, 2.9, -10, 6.5], [-1.7, 0.5, 0, 0.85, -3.8, -2.9], [1.5, 2.7, 0, 2.1, -3.3, -2.7]];
export const KITCHEN = [[-6, -1.3, 0, 2.6, -6, 6], [1.6, 6, 0, 2.6, -6, 6], [-6, 6, 0, 2.6, -6, -2.7], [-6, 6, 0, 2.6, 2, 6], [-6, 6, 2.6, 2.9, -6, 6]];
/** A small room like the kitchen, the other way round: the long end is to the south. Whoever stands in it and whoever stands in the kitchen have no place in common. */
export const PANTRY = [[-6, -1.6, 0, 2.6, -6, 6], [1.3, 6, 0, 2.6, -6, 6], [-6, 6, 0, 2.6, -6, -2], [-6, 6, 0, 2.6, 2.7, 6], [-6, 6, 2.6, 2.9, -6, 6]];
export const wander = (t) => [70 * Math.sin(t * 0.31) + 35 * Math.sin(t * 0.83 + 1), -5 + 5 * Math.sin(t * 0.47)];

/** Chance that is the same every time. */
const chance = (seed) => { let v = 7; for (const c of String(seed)) v = (v * 31 + c.charCodeAt(0)) % 2147483647; return () => { v = v * 16807 % 2147483647; return v / 2147483647; }; };

/** One phone in the hand of somebody at (x, z) of the frame. boxes: what is really about him, in the frame as HE is in it. */
function phone(C, o, clock) {
  const on = {}, E = C.makeEyes(), T = { ...o, yaw: o.yaw || 0, pitch: -5, room: null, t0: 0 }; let u = null, sweeping = false, at = -9;
  const D = { state: 'none', why: '', words: () => '', lag: 0, ms: 90, can: async () => ({ route: 'gpu', why: '' }), has: async () => true, size: () => ({ wire: 1, disk: 1 }), get: async () => ({ ok: true }), halt() {}, again() {}, warm: async () => true, async start(x) { u = x; D.state = 'on'; u.onState('on', ''); return true; }, stop() { D.state = 'rest'; }, update() {}, busy: false, rest() {}, clear() { E.clear(); }, settle() {}, floor(v) { if (v && o.held) return false; if (v) { E.floor(true, clock.t); sweeping = true; return true; } sweeping = false; return Promise.resolve(E.floor(false, clock.t)); } };
  const self = T.self = { x: o.x, z: o.z, yaw: 0, pitch: 0, alive: true, kickYaw: 0 }, G = T.G = { phase: 'home', world: 'ar', role: o.role, hostHid: true, now: clock.t, paused: false, test: false, set: { world: 'ar', space: o.space }, players: new Map(), cfg: { cover: o.cover !== false, arFov: 66 }, self, pose: { ok: true, camera: true, camAspect: 16 / 9, lens: 1, roll: 0, anchor: true, moving: false, steps: false, turn: 0, yaw: 0, pitch: -5 } };
  const cover = { now: null, look(a) { const v = a.view, tx = Math.tan(v.hfov * DEG / 2); cover.now = { cut: a.cut, w: a.w, h: a.h, tx, ty: tx / v.ratio, R: C.lay(C.turnOf(v.yaw, v.pitch, v.roll, new Float32Array(9)), new Float32Array(9)) }; }, memory() {}, blind() { cover.now = null; }, frame() {}, sweep() {}, clear() { cover.now = null; }, state: () => ({}) };
  const ctx = T.ctx = { G, bus: { on: (k, f) => { (on[k] = on[k] || []).push(f); }, emit: (k, e) => { for (const f of on[k] || []) f(e); } }, View: { w: 844, h: 475, rot: 0 }, dom: { cam: {} }, R: { isAR: true, camera: null }, Store: { get: (k, d) => d, set() {} }, mods: { Depth: D, Sensors: { gaps: 0, poseAt: () => true, cameraDelay() {} }, Vision: { calm: 0, cutAt: 0 } } };
  const R = T.room = C.createRoom({ now: () => clock.t, cover: () => cover, setCfg: (g, k, v) => { g.cfg[k] = v; }, rnd: C.rnd }); R.init(ctx); ctx.mods.Room = R; const eye = C.EYE, up = o.up || 0;
  const see = () => { const l = look(o.boxes, { ...VIEW, yaw: T.yaw, pitch: T.pitch, roll: 0, eye }, { w: 160, h: 90, eye: eye + up, at: [o.x, o.z], b: 0.02, noise: 0.03 }), px = new Uint8ClampedArray(l.w * l.h * 4); for (let i = 0; i < l.w * l.h; i++) px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = 255 * Math.min(1, l.d[i] * 3), px[4 * i + 3] = 255;
    const a = E.look(l.d, px, l.w, l.h, l.view, clock.t, null); if (!u) return; u.onAnswer({ ...a, light: 110, view: { ...l.view }, at: clock.t, ms: 90, all: 100 }); if (a.d) u.onMemory(E.memory(null)); };
  T.phase = (to) => { const from = G.phase; if (from === to) return; G.phase = to; ctx.bus.emit('phase', { from, to }); };
  T.tick = (dt) => {
    G.now = clock.t; const p = o.go ? o.go(clock.t - (o.off || 0)) : wander(clock.t - (o.off || 0)); T.yaw = p[0] + (o.yaw || 0); T.pitch = p[1]; if (sweeping) { T.pitch = -32; T.yaw = (o.yaw || 0) + 35 * Math.sin(clock.t * 1.6); }
    G.pose.turn = G.pose.yaw = self.yaw = ((T.yaw % 360) + 360) % 360; G.pose.pitch = self.pitch = T.pitch;
    if (clock.t - at > (sweeping ? 0.3 : 0.5) && D.state === 'on') { at = clock.t; see(); } R.update(dt, clock.t);
  };
  T.open = (x, y, z) => { const d = [x - o.x, y - eye, z - o.z], l = Math.hypot(...d); return cast(o.boxes, o.x, eye + up, o.z, ...d) > l * (eye + up) / eye * 0.98; };
  /** How much of a figure there stands before every real thing (0..1), by the truth. */
  T.true = (b) => { let n = 0; const Y = [1.66, 1.38, 1.12, 0.9, 0.5, 0.18]; for (const y of Y) if (T.open(b.x, y, b.z)) n++; return n / Y.length; };
  return T;
}

/** people: [{ x, z, boxes, cover, yaw, off, old (an older page: says whom it cannot see and no more) }, ...], the first one is the host. o: { mode, space, bots, level, seed, lag (ticks a message is on its way), src,
 *  hit (the tag check, 'both' if none), nofix (nobody was asked where he is and no phone says so: what a Room is with the camera as its tag check; the host then holds everybody at one spot) } */
export async function friendMatch(o) {
  const src = o.src || new URL('../../src/', import.meta.url).href, get = (f) => import(src + f), [{ Host }, { Bots }, { createRoom }, { makeEyes }, { turnOf, lay }, { VERSION, TICK_HZ, RULES, EYE, SPACES }] = await Promise.all(['host/host.js', 'host/bots.js', 'room/room.js', 'room/see.js', 'render/cover.js', 'core/const.js'].map(get));
  const STEP = 1 / TICK_HZ, H = Host.H, quiet = { role: 'host', id: 'host', toAll() {}, to() {} }, clock = { t: 100 }, C = { createRoom, makeEyes, turnOf, lay, EYE, rnd: chance(o.seed || '3') }, lag = o.lag === undefined ? 2 : o.lag;
  if (Host.active) { Host.init({ G: { paused: false }, mods: { Net: quiet, Bots }, query: new URLSearchParams('') }); Host.close(); }
  const T = { events: [], H, Host, clock, STEP, SPACES, api: null, sent: [] }, ids = o.people.map((p, i) => (i ? 'g' + i : 'host')); T.people = o.people.map((p, i) => phone(C, { space: o.space || 'yard', ...p, role: i ? 'guest' : 'host' }, clock));
  const B = { ...Bots, init(c, api) { T.api = api; Bots.init(c, api); } }, ctx = T.people[0].ctx; ctx.mods.Net = { role: 'host', id: 'host', toAll(m) { if (m.t === 'ev') T.events.push(...m.e.map((e) => ({ ...e, at: H.now }))); }, to() {} }; ctx.mods.Bots = B; ctx.query = new URLSearchParams('seed=' + (o.seed || '3'));
  Host.init(ctx); Host.open({ mode: o.mode || 'ffa', world: 'ar', mins: 10, hit: o.hit || 'both', space: o.space || 'yard', lives: o.lives || 0 });
  const hello = (id) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-xx', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4 }); ids.forEach(hello); for (let i = 0; i < (o.bots === undefined ? 3 : o.bots); i++) Host.addBot(o.level || 2);
  T.who = (i) => H.players.get(ids[i]); T.bots = () => [...H.players.values()].filter((p) => p.bot && !p.perk); T.ids = ids;
  const wire = [], shots = [], hid = ids.map(() => ({ s: '', at: 0 }));
  /** What a guest's own client puts into a pose: src/client/client.js, behindThings() and inReach(). A version without Room.seats (o.src) says nothing of it. */
  const words = (i, now) => {
    const P = T.people[i], R = P.room, L = hid[i], m = {}, seen = shots[Math.max(0, shots.length - 1 - lag)]; if (!i) return m;
    if (R.seats && !P.old) { R.seats.tick(now, SPACES[o.space || 'yard']); const at = R.seats.words(now); if (at) m.seats = at; } if (!R.ready || H.phase !== 'play' || !seen) return m;
    if (now >= L.at) { const s = seen.filter((b) => !R.meets(b.x, b.z)).map((b) => b.id).slice(0, 16).join(' '), was = L.s; L.s = s; if (s || was) { L.at = now + 0.24; m.hid = s; } } return m;
  };
  T.run = async (secs, each) => {
    for (let n = 0; n < Math.round(secs * TICK_HZ); n++) {
      clock.t += STEP; const live = H.phase === 'play' ? T.bots().filter((b) => b.alive && !b.away).map((b) => ({ id: b.id, x: b.x, z: b.z })) : []; shots.push(live); if (shots.length > 20) shots.shift();
      T.people.forEach((P, i) => {
        P.tick(STEP); const me = T.who(i), lobby = H.phase === 'lobby', fix = !o.nofix, m = lobby ? { t: 'in', lat: fix ? 52 : null, lon: fix ? 13 : null, acc: fix ? 5 : null, fix, cam: true } : { t: 'in', x: P.x, z: P.z, yaw: P.self.yaw, pitch: P.self.pitch, w: 'pulse', fix, acc: fix ? 5 : null, ...words(i, clock.t) };
        P.self.alive = !me || me.alive; if (m.seats) T.sent.push({ at: H.now, i, s: m.seats }); wire.push({ at: i && !lobby ? lag : 0, id: ids[i], m });
      });
      for (let k = 0; k < wire.length; k++) { const w = wire[k]; if (w.at-- > 0) continue; Host.onMessage(w.id, w.m); wire.splice(k--, 1); }
      Host.update(clock.t); for (const P of T.people) P.phase(H.phase === 'lobby' ? 'lobby' : H.phase); await null; await null; await null; if (each) each(H.now);
    }
  };
  T.start = async () => { await T.run(0.4); Host.onMessage('host', { t: 'start' }); if (H.phase === 'lobby') Host.start(); if (H.phase === 'lobby') throw new Error('no start'); await T.run(H.playAt - H.now + 0.3); return T; };
  return T;
}

const VIEW_HALF = 38, FAR = 25;
/** secs of a match -> for every person { none: share of the time with a living bot somewhere and none in his reach, most: longest such stretch in s, empty: the same with nobody alive counted too, hits, through: hits of bots wholly
 *  behind real things his phone knows, near: ticks somebody stood nearer than allowed, least: the nearest }, and for all: jumps: bots gone in one step before somebody's eyes, or set down there nearer than the ring they come in on, afar: set down farther off before somebody's eyes, sets: all of them, slides: steps of 0.2 to 0.6 m at once before somebody's eyes (nobody walks that fast in a Room).
 *  lone, loneMost: the same counted only while a bot he can fight is alive (in Team Battle his own side's bots are no foes, and with one foe he has none for the 4 s that one is out).
 *  shoot: after so many s in the picture of a person a bot is tagged; each(now): asked once a step. */
export async function watch(T, secs, o = {}) {
  const W = { jumps: 0, slides: 0, sets: 0, afar: 0, tags: 0, who: T.people.map(() => ({ none: 0, most: 0, run: 0, empty: 0, emptyMost: 0, emptyRun: 0, hits: 0, through: 0, blind: 0, near: 0, least: 99, sees: 0, lone: 0, loneMost: 0, loneRun: 0, foes: 0 })) }, was = new Map(), aim = new Map(); let ev = T.events.length, n = 0, m = 0;
  const looked = (P, b) => Math.abs((Math.atan2(b.x - P.x, P.z - b.z) / DEG - P.yaw + 540 + 3600) % 360 - 180) < VIEW_HALF, sees = (P, b) => P.cover === false || (P.true(b) > 0 && P.room.meets(b.x, b.z));
  const nearest = o.nearest;
  await T.run(secs, (now) => {
    if (T.H.phase !== 'play') return; const bots = T.bots().filter((b) => b.alive && !b.away); m++; if (bots.length) n++;
    T.people.forEach((P, i) => {
      const me = T.who(i), w = W.who[i]; me.hp = 100; me.alive = true; let there = 0, foes = 0;
      for (const b of bots) { if (me.team && me.team === b.team) continue; foes++; const d = Math.hypot(b.x - P.x, b.z - P.z); w.least = Math.min(w.least, d); if (nearest && d < nearest(i) - 0.05) w.near++; if (d < FAR && sees(P, b)) there++; }
      if (bots.length) { w.run = there ? 0 : w.run + T.STEP; if (!there) w.none++; w.most = Math.max(w.most, w.run); w.sees += there; } w.emptyRun = there ? 0 : w.emptyRun + T.STEP; if (!there) w.empty++; w.emptyMost = Math.max(w.emptyMost, w.emptyRun);
      if (foes) { w.foes++; w.loneRun = there ? 0 : w.loneRun + T.STEP; if (!there) w.lone++; w.loneMost = Math.max(w.loneMost, w.loneRun); } else w.loneRun = 0;
    });
    for (; ev < T.events.length; ev++) { const e = T.events[ev]; if (e.k !== 'dmg') continue; const i = T.ids.indexOf(e.to), q = was.get(e.by); if (i < 0 || !q) continue; const P = T.people[i], w = W.who[i]; w.hits++; if (P.cover !== false && P.true(q) === 0) { w.through++; if (P.room.ready && !P.room.meets(q.x, q.z)) w.blind++; } }
    for (const b of bots) { const q = was.get(b.id), d = q && q.live ? Math.hypot(b.x - q.x, b.z - q.z) : 0; if (d > 0.2 && d <= 0.6 && T.people.some((P) => (looked(P, q) && sees(P, q)) || (looked(P, b) && sees(P, b)))) W.slides++; if (d > 0.6) { W.sets++; const ring = T.SPACES[T.H.set.space].far; if (T.people.some((P) => (looked(P, q) && sees(P, q)) || (looked(P, b) && sees(P, b) && Math.hypot(b.x - P.x, b.z - P.z) <= ring))) W.jumps++; else if (T.people.some((P) => looked(P, b) && sees(P, b))) W.afar++; } }
    for (const b of T.bots()) was.set(b.id, { x: b.x, z: b.z, live: b.alive && !b.away });
    if (o.shoot) T.people.forEach((P, i) => { const me = T.who(i), t = bots.filter((b) => b.alive && looked(P, b) && Math.hypot(b.x - P.x, b.z - P.z) < FAR && sees(P, b) && !(me.team && me.team === b.team)).sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0]; if (!t) return; const k = i + t.id, s = (aim.get(k) || 0) + T.STEP; aim.set(k, s); if (s < o.shoot) return; aim.delete(k); t.guardUntil = 0; t.hp = 1; t.shield = 0; T.Host.onMessage(T.ids[i], { t: 'fire', w: 'pulse', yaw: P.self.yaw, pitch: 0, hits: [{ id: t.id, zone: 'body', dist: Math.hypot(t.x - P.x, t.z - P.z) }] }); if (!t.alive) W.tags++; });
    if (o.each) o.each(now);
  });
  for (const w of W.who) { w.none /= Math.max(1, n); w.empty /= Math.max(1, m); w.sees /= Math.max(1, n); w.lone /= Math.max(1, w.foes); w.foes /= Math.max(1, m); delete w.run; delete w.emptyRun; delete w.loneRun; } return W;
}
