// Drones over a real place (look check): the real Engine + Actors with fake players, drawn over whatever the camera
// shows (tools/droneshots.cjs feeds a clip of a room, a street or a dark room into Chromium's fake camera).
//   node tools/droneshots.cjs <label> [--scene room|street|dark] [--steps d3,d6,...] [--scale 2]
// Steps: d3 d6 d12 (one drone at that distance), move, alert, hit, hithead, hurt, down, downhead, spawn, three,
// levels, guns, boss_<id>, bosses, zones (the host's hit volumes over the models), budget (eight drones and a boss).
// Prefix sim_ = the same on the training range, q0_/q1_/q2_ pins the quality tier (default q2).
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
import { Trooper } from '../src/render/trooper.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
Math.random = U.makeRng(7741);
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice() };
resetSelf();
const mods = { Engine, Arena3D, Actors };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
let R = null;
const want = Trooper.want; if (query.get('robots')) Trooper.want = () => {};        // ?robots=1: only the stand-ins, until window.__demo.want()
try { R = ctx.R = Engine.init(ctx); Arena3D.init(ctx, R); Actors.init(ctx, R); } catch (err) { errors.push(String(err && err.stack || err)); console.error(err); }

// the camera picture: the page's own #cam element, as in the game
let camOn = false;
async function camera() {
  if (camOn) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    dom.cam.muted = true; dom.cam.playsInline = true; dom.cam.srcObject = stream; await dom.cam.play(); camOn = true;
  } catch (err) { errors.push('camera: ' + String(err && err.message || err)); }
}

const me = { id: 'me', name: 'You', team: 1, bot: 0, isMe: true, alive: true, hp: 100, x: 0, z: 0, rx: 0, rz: 0 };
let serial = 0, world = 'ar', cx = 0, cz = 0, yaw0 = 0;
function add(o) {
  const id = 'p' + (++serial);
  const p = Object.assign({ id, name: C.BOT_NAMES[serial % C.BOT_NAMES.length], team: 2, bot: 2, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 180, pitch: 0, ads: false,
    hp: 100, alive: true, guard: false, shield: 0, over: false, acc: 5, speed: 0, isMe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9, vx: 0, vz: 0 }, o);
  p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; p.foe = isFoe(me, p);
  G.players.set(id, p);
  return p;
}
/** Start a scene. On the range I stand on the west field looking east; in the real world at the origin looking north. */
function begin(mode, pitch) {
  G.players.clear(); G.meId = 'me'; G.set.mode = mode || 'ffa'; G.phase = 'play'; G.world = world; me.team = mode === 'team' ? 1 : 0;
  cx = world === 'ar' ? 0 : -29.5; cz = 0; yaw0 = world === 'ar' ? 0 : 90;
  Engine.setWorld(world); document.body.classList.toggle('ar', world === 'ar');
  resetSelf(); Object.assign(G.self, { x: cx, z: cz, yaw: yaw0, pitch: pitch || 0 }); G.self.target = null;
  me.x = me.rx = cx; me.z = me.rz = cz; G.players.set('me', me);
  frame(); frame();
  empty = Engine.stats();
}
/** A spot d metres ahead of me, off degrees to the right. */
const at = (d, off) => { const a = (yaw0 + (off || 0)) * U.DEG; return { x: cx + Math.sin(a) * d, z: cz - Math.cos(a) * d }; };
/** Facing me, turned by `turn` degrees. */
const face = (turn) => yaw0 + 180 + (turn || 0);
const look = (d, h) => Math.atan2((h === undefined ? 1.05 : h) - C.EYE, d) / U.DEG;
let clock = 5, empty = null;
function frame(draw) {
  const dt = 1 / 60;
  clock += dt; G.now = clock; G.dt = dt;
  G.players.forEach((p) => { if (p.isMe) return; p.x += p.vx * dt; p.z += p.vz * dt; p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; });
  if (!R) return;
  try { Arena3D.update(dt, clock); Actors.update(dt, clock); if (draw !== false) Engine.render(dt, clock); } catch (err) { if (errors.length < 5) errors.push(String(err && err.stack || err)); console.error(err); }
}
/** Advance the scene; only the last frames are drawn (software GL: every drawn frame costs a second on the range). */
const run = (seconds, events) => {
  const n = Math.round(seconds * 60), ev = (events || []).map((e) => ({ t: e.t, fn: e.fn, done: false }));
  for (let i = 0; i < n; i++) { for (const e of ev) if (!e.done && i / 60 >= e.t) { e.done = true; e.fn(); } frame(i >= n - 2); }
};
const emit = {
  shot: (p) => { p.lastShot = clock; bus.emit('shot', { by: p.id, w: p.w, o: [p.x, 1.4, p.z], d: [0, 0, 1], len: 30, pellet: 0, mine: false, hit: null }); },
  hurt: (p, amt, zone) => { p.hp = Math.max(1, p.hp - amt); bus.emit('damage', { to: p.id, by: 'me', amt, src: 'pulse', zone: zone || 'body', hp: p.hp, absorbed: 0, me: false, mine: true, fromYaw: 0 }); bus.emit('hitconfirm', { to: p.id, zone: zone || 'body', dmg: amt, kill: false, head: zone === 'head' }); },
  down: (p, head) => { p.alive = false; p.hp = 0; p.diedAt = clock; bus.emit('kill', { by: 'me', to: p.id, src: 'pulse', head: !!head, streak: 1, assists: [], first: false, mine: true, me: false }); },
  spawn: (p) => { p.alive = true; p.hp = 100; p.spawnedAt = clock; bus.emit('spawn', { id: p.id, x: p.x, z: p.z, yaw: p.yaw, me: false }); },
};
const one = (d, o) => { begin('ffa', look(d)); return add(Object.assign({ name: 'Kestrel', bot: 2, yaw: face(-24) }, at(d, 0), o)); };
const bossRec = (id, o) => { const b = C.bossOf(id); return add(Object.assign({ name: b.name.toUpperCase(), bot: 3, team: 2, wave: true, boss: id, hpMax: b.hp, hp: Math.round(b.hp * 0.7), w: 'pulse' }, o)); };
/** A row of the same moment at four ages (seconds since the event), left to right. */
function ages(d, gap, times, fn, o) {
  begin('ffa', look(d));
  const ps = times.map((t, i) => add(Object.assign({ name: 'T+' + t, bot: i % 3 + 1, yaw: face(-30) }, at(d, (i - (times.length - 1) / 2) * gap), o)));
  const T = Math.max(...times) + 1.2;
  run(T, ps.map((p, i) => ({ t: T - times[i], fn: () => fn(p) })));
}

// ---- the host's hit volumes, drawn over the models (SPEC 8: body cylinder and head sphere, scaled for a boss)
let zoneRoot = null;
function zones(on) {
  if (!R) return;
  if (zoneRoot) { R.world.remove(zoneRoot); zoneRoot = null; }
  if (!on) return;
  const T = R.THREE, mat = new T.MeshBasicMaterial({ color: 0x35ff9a, wireframe: true, transparent: true, opacity: 0.55, depthTest: false, fog: false });
  zoneRoot = new T.Group();
  G.players.forEach((p) => {
    if (p.isMe || !p.bot || p.perk) return;
    const k = p.boss ? (C.bossOf(p.boss) || { size: 1.8 }).size : 1;
    const body = new T.Mesh(new T.CylinderGeometry(C.BODY_R * k, C.BODY_R * k, C.BODY_H * k, 20, 4, true), mat);
    body.position.set(p.x, C.BODY_H * k / 2, p.z);
    const head = new T.Mesh(new T.SphereGeometry(C.HEAD_R * k, 14, 10), mat);
    head.position.set(p.x, C.HEAD_Y * k, p.z);
    zoneRoot.add(body, head);
  });
  zoneRoot.renderOrder = 50; R.world.add(zoneRoot);
}

const STEPS = {
  d3() { one(3); run(1.4); },
  d6() { one(6); run(1.4); },
  d12() { one(12); run(1.4); },
  // the androids' own steps: the same man at three distances, the walk cycle, the ways of going down, clothes, tiers
  a2() { one(2.5, { yaw: face(-20), foe: true }); run(1.4); },
  a5() { one(5, { yaw: face(-24) }); run(1.4); },
  a5l() { one(5, { yaw: face(28) }); run(1.4); },
  a5b() { one(4, { yaw: face(150) }); run(1.4); },
  a12() { one(12, { yaw: face(-20) }); run(1.4); },
  a25() { one(25, { yaw: face(-20) }); run(1.4); },
  walk() { const s = Math.sin(yaw0 * U.DEG), c = Math.cos(yaw0 * U.DEG); begin('ffa', look(4.5)); [[-90, 1.6], [180, 1.6], [90, 3], [0, 4.6]].forEach(([dir, sp], i) => { const d = (yaw0 + dir) * U.DEG, vx = Math.sin(d) * sp, vz = -Math.cos(d) * sp, g = at(4.6, (i - 1.5) * 15); add({ name: 'W' + i, bot: 2, yaw: dir === 180 || dir === 0 ? face(-12) : face(dir > 0 ? -80 : 15), vx, vz, x: g.x - vx * 1.5, z: g.z - vz * 1.5 }); }); run(1.5); },
  cycle() { begin('ffa', look(4.6)); for (let i = 0; i < 5; i++) { const g = at(4.8, (i - 2) * 13), d = (yaw0 + 90) * U.DEG, sp = 1.7, vx = Math.sin(d) * sp, vz = -Math.cos(d) * sp; add({ name: 'C' + i, bot: 2, yaw: yaw0 + 90, vx, vz, x: g.x - vx * 1.5, z: g.z - vz * 1.5 }); } run(0.2); Actors.debug().list.forEach((a, i) => { a.phase = i / 5; }); run(1.3); },
  fire() { const p = one(4, { yaw: face(-12) }); run(1.5, [{ t: 0.8, fn: () => emit.shot(p) }, { t: 1.35, fn: () => emit.shot(p) }, { t: 1.465, fn: () => emit.shot(p) }]); },
  downs(way) { begin('ffa', look(5, 0.8)); const T0 = [0.18, 0.4, 0.65, 0.95, 1.5]; const ps = T0.map((t, i) => add(Object.assign({ name: 'T' + t, bot: 2, yaw: face(-30) }, at(5, (i - 2) * 14)))); run(2.6, ps.map((p, i) => ({ t: 2.6 - T0[i], fn: () => { emit.down(p, way === 2); const a = Actors.debug().byId.get(p.id); if (way !== 2) a.downWay = way; } }))); },
  down0() { STEPS.downs(0); }, down1() { STEPS.downs(1); }, down2() { STEPS.downs(2); },
  lie(yaw) { begin('ffa', look(3.2, 0.3)); const ps = [0, 1, 2].map((w) => add(Object.assign({ name: 'way' + w, bot: 2, yaw: face(yaw === undefined ? 90 : yaw) }, at(3.4, (w - 1) * 28)))); run(2.6, ps.map((p, i) => ({ t: 1, fn: () => { emit.down(p, i === 2); Actors.debug().byId.get(p.id).downWay = i; } }))); },
  near(way, yaw, d) { begin('ffa', look(d || 2, 0.2)); const p = add(Object.assign({ name: 'n', bot: 2, yaw: face(yaw) }, at(d || 2, 0))); run(2.6, [{ t: 1, fn: () => { emit.down(p, false); const a = Actors.debug().byId.get(p.id); a.downWay = way; a.seed = 0.7; } }]); },
  n0() { STEPS.near(0, 90); }, n0b() { STEPS.near(0, -90); }, n2() { STEPS.near(2, 90, 2.4); }, n1() { STEPS.near(1, 0, 2.4); },
  lie2() { STEPS.lie(-90); }, lie3() { STEPS.lie(0); },
  looks() { begin('ffa', look(4.2)); [0, 1, 2, 3].forEach((i) => add(Object.assign({ name: 'L' + i, bot: 2, yaw: face(-20 + i * 10) }, at(4.2, (i - 1.5) * 13)))); frame(false); Actors.debug().list.forEach((a, i) => { a.look = null; a.seed = (i + 0.5) / 977; }); run(1.3); },
  flinch() { begin('ffa', look(4.4)); ['head', 'body', 'belly', 'legs'].forEach((z, i) => add(Object.assign({ name: z, bot: 2, zz: z, yaw: face(-20) }, at(4.4, (i - 1.5) * 13)))); const ps = [...G.players.values()].filter((p) => p.zz); run(1.5, ps.map((p) => ({ t: 1.42, fn: () => emit.hurt(p, 34, p.zz) }))); },
  zones1() { begin('ffa', look(3.4)); add(Object.assign({ name: 'Front', bot: 2, yaw: face(0) }, at(3.4, -14))); add(Object.assign({ name: 'Side', bot: 3, yaw: face(-90) }, at(3.4, 0))); add(Object.assign({ name: 'Hurt', bot: 3, hp: 12, yaw: face(-20) }, at(3.4, 14))); run(1.4); zones(true); frame(); },
  side() { one(3.2, { yaw: face(-90) }); run(1.4); },
  back() { one(3.2, { yaw: face(155) }); run(1.4); },
  move() { const p = one(5, { vx: world === 'ar' ? 2.6 : 0, vz: world === 'ar' ? 0 : 2.6 }); const s = at(5, -14); p.x = s.x; p.z = s.z; run(1.5); },
  alert() { const p = one(4, { yaw: face(0) }); run(1.5, [{ t: 1.2, fn: () => emit.shot(p) }, { t: 1.33, fn: () => emit.shot(p) }, { t: 1.47, fn: () => emit.shot(p) }]); },
  hit() { ages(4, 13, [0.03, 0.1, 0.22, 0.45], (p) => emit.hurt(p, 30, 'body')); },
  hithead() { ages(4, 13, [0.03, 0.1, 0.22, 0.45], (p) => emit.hurt(p, 40, 'head')); },
  hurt() { begin('ffa', look(4)); [100, 60, 32, 12].forEach((hp, i) => add(Object.assign({ name: 'HP ' + hp, bot: 2, hp, yaw: face(-25) }, at(4, (i - 1.5) * 13)))); run(2.4); },
  down() { ages(4.5, 12, [0.1, 0.4, 0.75, 1.05], (p) => emit.down(p, false)); },
  downhead() { ages(4.5, 12, [0.1, 0.4, 0.75, 1.05], (p) => emit.down(p, true)); },
  spawn() { ages(4, 13, [0.05, 0.15, 0.28, 0.42], (p) => emit.spawn(p), { alive: false }); },
  three() {
    begin('ffa', look(5));
    const a = add(Object.assign({ name: 'Rook', bot: 1, yaw: face(18) }, at(3.4, -17))), b = add(Object.assign({ name: 'Kestrel', bot: 2, w: 'scatter', yaw: face(-8) }, at(5.2, 3)));
    add(Object.assign({ name: 'Onyx', bot: 3, w: 'longshot', yaw: face(-30) }, at(7.5, 16)));
    G.self.target = { id: b.id, dist: 5.2, zone: 'body' };
    run(1.5, [{ t: 1.42, fn: () => emit.shot(a) }]);
  },
  levels() { begin('ffa', look(3.6)); [1, 2, 3].forEach((bot, i) => add(Object.assign({ name: ['Recruit', 'Veteran', 'Elite'][i], bot, yaw: face(-28) }, at(3.6, (i - 1) * 17)))); run(1.4); },
  guns() { begin('ffa', look(3.6)); const one = ['pulse', ...['smg', 'shotgun', 'sniper', 'sidearm', 'heavy', 'blade'].map((f) => C.WEAPON_IDS.find((w) => C.WEAPONS[w].fam === f))].filter(Boolean); one.forEach((w, i) => add(Object.assign({ name: w, bot: 2, w, yaw: face(-62) }, at(4.2, (i - (one.length - 1) / 2) * 11)))); run(1.4); },
  gunsf() { STEPS.guns(); G.players.forEach((p) => { if (!p.isMe) p.yaw = face(-18); }); run(1); },
  // friends and strangers on the range: people, in their team's colour, with the finish they chose
  friends() { begin('team', look(4.4)); [[1, 'pulse', 'stock', 150], [1, 'longshot', C.SKINS ? (C.SKINS[3] || C.SKINS[0]).id || C.SKINS[3] : 'stock', -25], [2, 'scatter', 'stock', -10], [2, 'pulse', C.SKINS ? (C.SKINS[5] || C.SKINS[0]).id || C.SKINS[5] : 'stock', 20]].forEach(([team, w, skin, y], i) => add(Object.assign({ name: ['Mara', 'Iven', 'Sol', 'Teo'][i], bot: 0, team, w, skin, yaw: face(y) }, at(4.4, (i - 1.5) * 14)))); run(1.5); },
  reload() { begin('ffa', look(3.4)); const ps = ['pulse', 'pulse', 'pulse', 'pulse'].map((w, i) => add(Object.assign({ name: 'R' + i, bot: 2, w, yaw: face(-40) }, at(3.6, (i - 1.5) * 15)))); run(2.6, ps.map((p, i) => ({ t: 2.6 - [0.3, 0.75, 1.1, 1.5][i], fn: () => bus.emit('reload', { by: p.id, w: p.w, dur: 1.9 }) }))); },
  start() { begin('ffa', look(4.6)); const s = 0.05; [0.1, 0.25, 0.45].forEach((t, i) => { const g = at(4.8, (i - 1.7) * 15), p = add({ name: 'go ' + t, bot: 2, yaw: yaw0 + 90, x: g.x, z: g.z }); p.t0 = t; }); [0.1, 0.3].forEach((t, i) => { const g = at(4.8, (i + 1.4) * 15), d = (yaw0 + 90) * U.DEG; add({ name: 'stop ' + t, bot: 2, yaw: yaw0 + 90, x: g.x - Math.sin(d) * 3.6 * (1.6 - t), z: g.z + Math.cos(d) * 3.6 * (1.6 - t), vx: Math.sin(d) * 3.6, vz: -Math.cos(d) * 3.6 }).t1 = t; }); const d = (yaw0 + 90) * U.DEG; run(1.6 + s, [...G.players.values()].filter((p) => !p.isMe).map((p) => ({ t: 1.6 - (p.t0 || p.t1), fn: () => { p.vx = p.t0 ? Math.sin(d) * 3.8 : 0; p.vz = p.t0 ? -Math.cos(d) * 3.8 : 0; } }))); },
  turn() { begin('ffa', look(4.6)); [0.12, 0.25, 0.4, 0.7].forEach((t, i) => { const p = add(Object.assign({ name: 'turn ' + t, bot: 2, yaw: face(60) }, at(4.8, (i - 1.5) * 15))); p.t0 = t; }); run(1.8, [...G.players.values()].filter((p) => !p.isMe).map((p) => ({ t: 1.8 - p.t0, fn: () => { p.yaw = face(-40); } }))); },
  down3() { STEPS.downs(3); }, down4() { STEPS.downs(4); },
  bossdown() { begin('horde', 3); C.BOSSES.forEach((b, i) => bossRec(b.id, Object.assign({ yaw: face((i - 2) * 9) }, at(15, (i - 2) * 13)))); const ps = [...G.players.values()].filter((p) => p.boss); run(2.6, ps.map((p) => ({ t: 1.2, fn: () => emit.down(p, false) }))); },
  boss8() { begin('horde', 5); C.BOSSES.forEach((b, i) => bossRec(b.id, Object.assign({ hp: b.hp, yaw: face(-20) }, at(9.5, (i - 2) * 17)))); run(1.4); },
  team() {
    begin('team', look(5));
    add(Object.assign({ name: 'Brick', bot: 2, team: 1, yaw: face(150) }, at(3.6, -15))); add(Object.assign({ name: 'Viper', bot: 3, team: 2, yaw: face(-10) }, at(5.5, 6)));
    const hit = add(Object.assign({ name: 'Rook', bot: 1, team: 2, yaw: face(-30), hp: 46 }, at(6.5, 19)));
    run(1.5, [{ t: 1.0, fn: () => emit.hurt(hit, 24) }]);
  },
  bosses() {
    begin('horde', 6);
    C.BOSSES.forEach((b, i) => bossRec(b.id, Object.assign({ yaw: face((i - 2) * 9) }, at(15, (i - 2) * 12.5))));
    add(Object.assign({ name: 'Elite', bot: 3, wave: true, yaw: face(0) }, at(9, 6)));
    run(1.4);
  },
  zones() {
    begin('horde', look(5, 1.3));
    add(Object.assign({ name: 'Front', bot: 2, yaw: face(0) }, at(4.2, -22))); add(Object.assign({ name: 'Side', bot: 3, w: 'longshot', yaw: face(-90) }, at(4.2, -4)));
    bossRec('anvil', Object.assign({ yaw: face(-35) }, at(7.5, 17)));
    run(1.4); zones(true); frame();
  },
  /** Eight drones and a boss in the picture: what the drawing costs (SPEC 1.1). */
  budget() {
    begin('horde', 3);
    bossRec('colossus', Object.assign({ yaw: face(6) }, at(11, 2)));
    [[3.2, -22, 1], [4.4, -9, 2], [5.2, 12, 3], [6.5, 24, 2], [8, -17, 1], [9.5, -27, 3], [12, 19, 2], [16, -8, 1]].forEach(([d, off, bot], i) =>
      add(Object.assign({ name: C.BOT_NAMES[i], bot, wave: true, w: C.WEAPON_IDS[i % 4], yaw: face(off * 0.6), vx: i % 3 === 1 ? 0.8 : 0 }, at(d, off))));
    run(1.4);
  },
};
for (const b of C.BOSSES) {
  STEPS['boss_' + b.id] = () => {
    const d = world === 'ar' ? 6.5 : 7.5;
    begin('horde', Math.atan2(1.15 * b.size - C.EYE, d) / U.DEG);
    bossRec(b.id, Object.assign({ yaw: face(-22) }, at(d, 2)));
    add(Object.assign({ name: 'Escort', bot: 2, wave: true, yaw: face(-22) }, at(d - 1.2, -19)));
    run(1.4);
  };
}
function setQuality(q) {
  const u = new URLSearchParams(window.location.search); u.set('q', q);
  ctx.query = u; bus.emit('cfg', { key: 'quality', value: G.cfg.quality });
}
let current = 'd3';
window.__step = async (name) => {
  const m = /^(?:q([012])_)?(sim_)?(.*)$/.exec(String(name).split('@')[0]);
  setQuality(m[1] !== undefined ? +m[1] : 2);
  world = m[2] ? 'sim' : 'ar'; current = m[3];
  if (world === 'ar') await camera();
  zones(false);
  if (!STEPS[current]) throw new Error('unknown step ' + name);
  STEPS[current]();
  const full = Engine.stats();
  window.__last = { calls: full.calls, triangles: full.triangles };
};
/** Mean milliseconds over n frames of the scene as it stands: Actors.update alone, and a whole frame (update, render,
 *  and one pixel of the game's own canvas read back so the rasteriser has to finish: software GL here, so compare
 *  before with after and nothing else). */
window.__time = (n) => {
  const gl = R.renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  frame(); sync();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { frame(); sync(); }
  const whole = (performance.now() - t0) / n;
  const t1 = performance.now();
  for (let i = 0; i < n; i++) { clock += 1 / 60; Actors.update(1 / 60, clock); }
  return { frameMs: +whole.toFixed(2), actorsUpdateMs: +((performance.now() - t1) / n).toFixed(3) };
};
window.__info = () => {
  const s = R ? Engine.stats() : null, l = window.__last || {};
  return {
    step: current, world, view: [View.w, View.h], quality: R ? R.quality : null, errors,
    frame: s ? { calls: l.calls, triangles: l.triangles, programs: s.programs } : null,
    empty: empty ? { calls: empty.calls, triangles: empty.triangles } : null,
    actors: empty ? { calls: l.calls - empty.calls, triangles: l.triangles - empty.triangles } : null,
    stats: Actors.stats(),
  };
};
window.__demo = { want, G, R, Engine, Arena3D, Actors, Trooper, ctx, frame, run, add, begin, at, face, emit, C };
// the androids: wait for their pack so every step shows them (?robots=1 keeps the stand-in)
(async () => {
  if (!query.get('robots')) {
    Trooper.want();
    for (let i = 0; i < 400 && Trooper.info().state === 'loading'; i++) await new Promise((r) => setTimeout(r, 50));
    if (!Trooper.ready()) errors.push('androids: ' + Trooper.info().err);
  }
  window.__ready = true;
})();
