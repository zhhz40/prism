// Actors in the real yard (integration look check): the real Engine + Arena3D + Actors with fake players.
//   node tools/shot.cjs demo/actors-yard.demo.js --steps yard,far,fight,ar,q0_yard,q1_yard --w 844 --h 390
// Last Stand (SPEC 13.7): boss6, boss12, perks, laststand (a boss, four escorts and three upgrade targets: the budget
// picture) and arboss6, arboss12, arperks, arlaststand in the real world.
// Prefix q0_ / q1_ / q2_ pins the quality tier (default q2). __info() reports the whole frame and the yard alone.
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf, isFoe } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
import { Actors } from '../src/render/actors.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
Math.random = U.makeRng(4411);
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice() };
resetSelf();
const mods = { Engine, Arena3D, Actors };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
let R = null;
try { R = ctx.R = Engine.init(ctx); Arena3D.init(ctx, R); Actors.init(ctx, R); } catch (err) { errors.push(String(err && err.stack || err)); console.error(err); }

const me = { id: 'me', name: 'You', team: 1, bot: 0, isMe: true, alive: true, hp: 100, x: 0, z: 0, rx: 0, rz: 0 };
let serial = 0;
function add(o) {
  const id = 'p' + (++serial);
  const p = Object.assign({ id, name: C.BOT_NAMES[serial % C.BOT_NAMES.length], team: 2, bot: 2, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 270, pitch: 0, ads: false,
    hp: 100, alive: true, guard: false, shield: 0, over: false, acc: 5, speed: 0, isMe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9, vx: 0, vz: 0 }, o);
  p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; p.foe = isFoe(me, p);
  G.players.set(id, p);
  return p;
}
function begin(world, x, z, yaw, pitch) {
  G.players.clear(); G.meId = 'me'; G.set.mode = 'team'; G.phase = 'play'; G.world = world; me.team = 1;
  Engine.setWorld(world); document.body.classList.toggle('ar', world === 'ar');
  resetSelf(); Object.assign(G.self, { x, z, yaw, pitch: pitch || 0 }); G.self.target = null;
  me.x = me.rx = x; me.z = me.rz = z; G.players.set('me', me);
  if (world === 'ar') {
    document.body.style.background = 'linear-gradient(115deg,#f6d743 0%,#35c6f4 38%,#ff5fa2 70%,#7be36b 100%)';
    dom.cam.style.background = 'transparent';
  } else document.body.style.background = '';
  frame(); frame();
  yardOnly = Engine.stats();
}
let clock = 5;
function frame() {
  const dt = 1 / 60;
  clock += dt; G.now = clock; G.dt = dt;
  G.players.forEach((p) => { if (p.isMe) return; p.x += p.vx * dt; p.z += p.vz * dt; p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; });
  if (!R) return;
  try { Arena3D.update(dt, clock); Actors.update(dt, clock); Engine.render(dt, clock); } catch (err) { if (errors.length < 5) errors.push(String(err && err.stack || err)); console.error(err); }
}
const run = (seconds, events) => {
  const n = Math.round(seconds * 60), ev = (events || []).slice();
  for (let i = 0; i < n; i++) { for (const e of ev) if (!e.done && i / 60 >= e.t) { e.done = true; e.fn(); } frame(); }
};
/** Standing room the camera can actually see: one spot per distance, fanned across the view. */
function openSpots(cx, cz, yaw, dists) {
  const out = [], used = [];
  for (const d of dists) {
    let best = null;
    for (let k = 0; k < 60 && !best; k++) {
      const off = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 1.5, a = (yaw + off) * U.DEG, x = cx + Math.sin(a) * d, z = cz - Math.cos(a) * d;
      if (Math.abs(off) > 27 || used.some((u) => Math.abs(u - off) < Math.max(3, 34 / d))) continue;
      if (!Arena.blocked('sim', x, z, 0.6) && Arena.canSee('sim', cx, cz, x, z)) best = { x, z, d, off };
    }
    if (best) { used.push(best.off); out.push(best); }
  }
  return out;
}
/** Up to nine actors from 5 to 38 m, every one in view: drones of all three levels and operators of both teams. */
function lane(cx, cz, yaw) {
  const cast = [
    { name: 'Onyx', bot: 3, team: 2, w: 'longshot' }, { name: 'Mara', bot: 0, team: 1, w: 'pulse' }, { name: 'Kestrel', bot: 2, team: 2, w: 'scatter' },
    { name: 'Brick', bot: 1, team: 1, w: 'pulse' }, { name: 'Jonas', bot: 0, team: 2, w: 'volt' }, { name: 'Rook', bot: 2, team: 2, w: 'pulse' },
    { name: 'Viper', bot: 3, team: 2, w: 'pulse' }, { name: 'Talon', bot: 1, team: 1, w: 'scatter' }, { name: 'Sable', bot: 2, team: 2, w: 'pulse' },
  ];
  const spots = openSpots(cx, cz, yaw, [5, 8, 11, 14, 18, 23, 28, 33, 38]);
  const ps = spots.map((sp, i) => add(Object.assign({ x: sp.x, z: sp.z, yaw: yaw + 180 + sp.off + (i % 3 - 1) * 24 }, cast[i])));
  window.__spots = spots.map((sp) => +sp.d.toFixed(0));
  return ps[0];
}
const emit = {
  shot: (p) => { p.lastShot = clock; bus.emit('shot', { by: p.id, w: p.w, o: [p.x, 1.4, p.z], d: [-1, 0, 0], len: 30, pellet: 0, mine: false, hit: null }); },
  hurt: (p, amt, zone) => { bus.emit('damage', { to: p.id, by: 'me', amt, src: 'pulse', zone: zone || 'body', hp: p.hp, absorbed: 0, me: false, mine: true, fromYaw: 0 }); bus.emit('hitconfirm', { to: p.id, zone: zone || 'body', dmg: amt, kill: false, head: zone === 'head' }); },
  down: (p, head) => { p.alive = false; p.hp = 0; p.diedAt = clock; bus.emit('kill', { by: 'me', to: p.id, src: 'pulse', head: !!head, streak: 1, assists: [], first: false, mine: true, me: false }); },
};
// ---- Last Stand: what the client will supply is faked here (boss, hpMax, hp, perk on the records)
const at = (cx, cz, yaw, d, off) => { const a = (yaw + (off || 0)) * U.DEG; return { x: cx + Math.sin(a) * d, z: cz - Math.cos(a) * d }; };
function bossWave(world, dist, id, hpK, pitch) {
  const cx = world === 'ar' ? 0 : -29.5, cz = 0, yaw = 90, b = C.bossOf(id), k = world === 'ar' ? 0.6 : 1;
  begin(world, cx, cz, yaw, pitch === undefined ? Math.atan2((world === 'ar' && dist < 8 ? 1.64 : 1.42) * b.size - C.EYE, dist) / U.DEG : pitch);
  G.set.mode = 'horde'; me.team = 0;
  const boss = add(Object.assign({ name: b.name.toUpperCase(), bot: 3, team: 2, wave: true, boss: id, hpMax: b.hp, hp: Math.round(b.hp * hpK), yaw: yaw + 180 + 8 }, at(cx, cz, yaw, dist, 1.5)));
  [[-24, 1.5, 1, 'pulse'], [-13, -1.6, 2, 'scatter'], [14, -1.2, 3, 'longshot'], [25, 1.6, 2, 'volt']].forEach(([off, dd, bot, w], i) =>
    add(Object.assign({ name: C.BOT_NAMES[i], bot, team: 2, wave: true, w, yaw: yaw + 180 + off * 0.6 }, at(cx, cz, yaw, dist + dd, off * k))));
  return boss;
}
function upgrades(world, r, ids, keep) {
  const cx = world === 'ar' ? 0 : -29.5, cz = 0, yaw = 90;
  if (!keep) { begin(world, cx, cz, yaw, r < 5 ? -6 : -2); G.set.mode = 'horde'; me.team = 0; }
  ids.forEach((id, i) => add(Object.assign({ name: C.PERKS[id].name.toUpperCase(), bot: 1, team: 2, wave: true, perk: id, hp: 1, yaw: 0 }, at(cx, cz, yaw, r, (i - 1) * 24))));
}
const STEPS = {
  boss6() { bossWave('sim', 6, 'anvil', 0.72); run(1.0); },
  boss12() { bossWave('sim', 12, 'colossus', 0.72); run(1.0); },
  perks() { upgrades('sim', 3.5, ['medic', 'overclock', 'plating']); run(1.0); },
  perks9() { upgrades('sim', 9, ['siphon', 'medic', 'overclock']); run(1.0); },
  laststand() { bossWave('sim', 10, 'tempest', 0.5, 2); upgrades('sim', 4.5, ['siphon', 'overclock', 'plating'], true); run(1.0); },
  arboss6() { bossWave('ar', 6, 'mauler', 0.72); run(1.0); },
  arboss12() { bossWave('ar', 12, 'lancer', 0.4); run(1.0); },
  arperks() { upgrades('ar', 3.5, ['medic', 'overclock', 'plating']); run(1.0); },
  arperks9() { upgrades('ar', 9, ['siphon', 'medic', 'overclock']); run(1.0); },
  arlaststand() { bossWave('ar', 10, 'colossus', 0.5, 4); upgrades('ar', 4.5, ['siphon', 'overclock', 'plating'], true); run(1.0); },
  yard() { begin('sim', -29.5, 0, 90, -2); const n = lane(-29.5, 0, 90); G.self.target = { id: n.id, dist: 5, zone: 'body' }; run(0.8); },
  centre() { begin('sim', -13.5, 0.8, 86, -3); lane(-13.5, 0.8, 86); run(0.8); },
  north() { begin('sim', -2.2, -17.1, 118, -4); lane(-2.2, -17.1, 118); run(0.8); },
  fight() {
    begin('sim', -29.5, 0, 90, -2);
    const n = lane(-29.5, 0, 90), ps = [...G.players.values()].filter((p) => !p.isMe);
    G.self.target = { id: n.id, dist: 5, zone: 'body' };
    run(1.2, [{ t: 0.74, fn: () => emit.down(ps[2], false) }, { t: 1.1, fn: () => emit.hurt(n, 30, 'head') }, { t: 1.15, fn: () => { emit.shot(n); emit.shot(ps[1]); emit.shot(ps[3]); } }]);
  },
  ar() {
    begin('ar', -24, 0.4, 86, -2);
    const foe = add({ name: 'Jonas', bot: 0, team: 2, x: -15, z: 3.2, acc: 22, hp: 46 });
    add({ name: 'Mara', bot: 0, team: 1, x: -17.5, z: -2.2, acc: 4 });
    add({ name: 'Priya', bot: 0, team: 1, x: 6, z: -6, acc: 9, hp: 80 });
    add({ name: 'Viper', bot: 3, team: 2, x: -19, z: 0.9, yaw: 262 });
    add({ name: 'Rook', bot: 1, team: 2, x: -12, z: -3.5, yaw: 250, vz: 2.6, w: 'scatter' });
    add({ name: 'Brick', bot: 2, team: 1, x: -16.5, z: 4.6, yaw: 300, shield: 60 });
    G.self.target = { id: foe.id, dist: 9, zone: 'body' };
    run(0.8);
  },
};
function setQuality(q) {
  const u = new URLSearchParams(window.location.search); u.set('q', q);
  ctx.query = u; bus.emit('cfg', { key: 'quality', value: G.cfg.quality });
}
let current = 'yard', yardOnly = null;
window.__step = (name) => {
  const m = /^(?:q([012])_)?(.*)$/.exec(String(name).split('@')[0]);
  setQuality(m[1] !== undefined ? +m[1] : 2);
  current = m[2];
  (STEPS[current] || STEPS.yard)();
  const full = Engine.stats();
  window.__last = { calls: full.calls, triangles: full.triangles };
};
window.__info = () => {
  const s = R ? Engine.stats() : null, l = window.__last || {};
  return {
    step: current, view: [View.w, View.h], quality: R ? R.quality : null, errors,
    frame: s ? { calls: l.calls, triangles: l.triangles, programs: s.programs } : null,
    yardAlone: yardOnly ? { calls: yardOnly.calls, triangles: yardOnly.triangles } : null,
    actors: yardOnly ? { calls: l.calls - yardOnly.calls, triangles: l.triangles - yardOnly.triangles } : null,
    stats: Actors.stats(), distances: window.__spots || null,
  };
};
window.__demo = { G, R, Engine, Arena3D, Actors, ctx, frame };
function loop() { window.requestAnimationFrame(loop); if (query.get('live')) frame(); }
if (query.get('step')) window.__step(query.get('step'));      // the harness calls __step itself; a slow machine should not time out on load
loop();
window.__ready = true;
