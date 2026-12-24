// Fx integration check: the real Engine, Arena3D, Actors, Viewmodel and Props with the real Fx on top, driven by fake
// G state and bus events on a manual clock. Shows the effects under the game's own lights, fog, tone mapping and
// draw order, with bolts leaving the drawn muzzles, and reports the whole frame's draw calls and triangles.
//   node tools/shot.cjs demo/fx.real.demo.js --steps fight,fight-late,tag,boom,boom-late,flash,turret,spawn,budget,ar-fight,ar-boom --query "q=2"
// Beams (SPEC 12): `beams` = every beam at once, each from its own shooter (a tag on a drone, then a shot into the sky);
// `my-<beam>[-<weapon>]` = my own shots in that beam. Prefix a step with `ar-` for the real world; there the backdrop is
// a bright gradient, or any picture given at run time with --query "bg=<url>" (a camera photo, for example).
// Last Stand (SPEC 13.7): bossdown, bossdown-mid, bossdown-end (a boss and one escort tagged in the same frame),
// bosshit (numbers beside a boss), perkoffer, perktake, perktake-late, laststand (the budget picture).
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
import { Actors } from '../src/render/actors.js';
import { Viewmodel } from '../src/render/viewmodel.js';
import { Fx } from '../src/render/fx.js';
import { Props } from '../src/render/props.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
Math.random = U.makeRng(977);
const rng = U.makeRng(31337);
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice(), skin: 'stock' };
resetSelf(); G.meId = 'host'; G.phase = 'play'; G.world = 'sim'; G.role = 'solo';
const LAYERS = [['Arena3D', Arena3D], ['Actors', Actors], ['Viewmodel', Viewmodel], ['Fx', Fx], ['Props', Props]];
const mods = { Engine, Arena3D, Actors, Viewmodel, Fx, Props };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
const safe = (name, fn) => { try { return fn(); } catch (err) { if (errors.length < 12) errors.push(name + ': ' + String(err && err.message || err)); return null; } };
const R = ctx.R = safe('Engine.init', () => Engine.init(ctx));
if (R) for (const [name, mod] of LAYERS) safe(name + '.init', () => mod.init(ctx, R));

let clock = 20;
function tick(dt) {
  clock += dt; G.now = clock; G.dt = dt;
  if (!R) return;
  for (const [name, mod] of LAYERS) safe(name + '.update', () => mod.update(dt, clock));
}
const draw = () => { if (R) safe('Engine.render', () => Engine.render(1 / 60, clock)); };
const run = (seconds) => { for (let i = 0, n = Math.max(1, Math.round(seconds * 60)); i < n; i++) tick(1 / 60); };

let serial = 0, camLive = false;
/** ?cam=1: the page's camera (in the browser suites a clip) is the real-world backdrop, as in the game, and the Engine
 *  reads the room's light from it (SPEC 13.20). The stream stays in the page: it is only shown. */
async function startCam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    dom.cam.srcObject = stream; dom.cam.muted = true; dom.cam.playsInline = true; await dom.cam.play();
    for (let i = 0; i < 100 && !(dom.cam.readyState >= 2 && dom.cam.videoWidth); i++) await new Promise((r) => setTimeout(r, 50));
    camLive = dom.cam.readyState >= 2;
  } catch (err) { errors.push('camera: ' + String(err && err.message || err)); }
}
function actor(o) {
  const id = o.id || 'p' + (++serial);
  const p = Object.assign({ id, name: C.BOT_NAMES[serial % C.BOT_NAMES.length], team: 2, bot: 2, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 270, pitch: 0, ads: false,
    hp: 100, alive: true, guard: false, shield: 0, over: false, acc: 5, speed: 0, isMe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9, vx: 0, vz: 0 }, o);
  p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; p.foe = p.team !== 1;
  G.players.set(id, p);
  return p;
}
/** Me at (x, z) looking along yaw / pitch with weapon w; the match starts clean. */
function stand(world, x, z, yaw, pitch, w) {
  bus.emit('phase', { from: 'play', to: 'countdown' });
  G.world = world; safe('Engine.setWorld', () => Engine.setWorld(world));
  document.body.classList.toggle('ar', world === 'ar');
  const bg = query.get('bg');
  if (world === 'ar' && camLive) { document.body.style.background = '#000'; dom.cam.style.background = ''; }
  else if (world === 'ar') { document.body.style.background = bg ? 'url("' + encodeURI(bg) + '") center / cover no-repeat' : 'linear-gradient(115deg,#e9e4d8 0%,#b9cbd8 42%,#93a37c 100%)'; dom.cam.style.background = 'transparent'; } else document.body.style.background = '';
  G.profile.beam = 'stock';
  resetSelf([w || 'pulse', w === 'scatter' ? 'pulse' : 'scatter']);
  Object.assign(G.self, { x, z, yaw, pitch: pitch || 0, energy: 6 });
  G.phase = 'play'; G.paused = false; G.set.mode = 'team';
  G.players.clear(); serial = 0;
  actor({ id: 'host', name: 'You', team: 1, bot: 0, isMe: true, x, z, yaw });
  G.ents = { turrets: [], drops: [], zone: null, wave: null };
  run(1.2);
}
/** A point d metres ahead of me, `off` degrees to the side. */
function ahead(d, off) { const a = (G.self.yaw + off) * U.DEG; return [G.self.x + Math.sin(a) * d, G.self.z - Math.cos(a) * d]; }
/** Standing room near ahead(d, off) that I can see (sim: clear of boxes, in line of sight). */
function open(d, off) {
  for (let k = 0; k < 40; k++) {
    const p = ahead(d, off + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2);
    if (G.world !== 'sim' || (!Arena.blocked('sim', p[0], p[1], 0.6) && Arena.canSee('sim', G.self.x, G.self.z, p[0], p[1]))) return p;
  }
  return ahead(d, off);
}
function face(p, tx, tz) { p.yaw = p.ryaw = U.bearing(p.x, p.z, tx, tz); }

function raySphere(o, d, cx, cy, cz, r) {
  const mx = o[0] - cx, my = o[1] - cy, mz = o[2] - cz, b = mx * d[0] + my * d[1] + mz * d[2], c = mx * mx + my * my + mz * mz - r * r, disc = b * b - c;
  if (disc < 0) return Infinity; const t = -b - Math.sqrt(disc); return t > 0 ? t : Infinity;
}
function rayBody(o, d, cx, cz) {
  const mx = o[0] - cx, mz = o[2] - cz, a = d[0] * d[0] + d[2] * d[2]; if (a < 1e-9) return Infinity;
  const b = mx * d[0] + mz * d[2], c = mx * mx + mz * mz - C.BODY_R * C.BODY_R, disc = b * b - a * c; if (disc < 0) return Infinity;
  const t = (-b - Math.sqrt(disc)) / a, y = o[1] + d[1] * t; return t > 0 && y >= 0 && y <= C.BODY_H ? t : Infinity;
}
/** One trigger pull towards (tx, ty, tz): emits the 'shot' events a Client would. Returns the hits. */
function fire(by, w, tx, ty, tz) {
  const mine = by === G.meId, p = mine ? G.self : G.players.get(by), wd = C.WEAPONS[w], hits = [], o = [p.x, C.EYE, p.z];
  const an = U.anglesFrom(tx - o[0], ty - o[1], tz - o[2]);
  if (!mine) { p.yaw = p.ryaw = an.yaw; p.pitch = p.rpitch = an.pitch; p.w = w; p.lastShot = clock; }
  for (let i = 0; i < wd.pellets; i++) {
    const sp = wd.pellets > 1 ? wd.spreadHip : 0, d = U.dirFrom(an.yaw + (rng() * 2 - 1) * sp, an.pitch + (rng() * 2 - 1) * sp * 0.7);
    let len = wd.range, hit = null;
    const h = Arena.ray(G.world, o[0], o[1], o[2], d[0], d[1], d[2], wd.range);      // real world: only the assumed ground, as in the Client
    if (h.kind !== 'none') { len = h.t; hit = { kind: 'world', id: null, zone: null, p: [o[0] + d[0] * h.t, o[1] + d[1] * h.t, o[2] + d[2] * h.t], n: [h.nx, h.ny, h.nz] }; }
    for (const q of G.players.values()) {
      if (q.id === by || !q.alive) continue;
      const th = raySphere(o, d, q.rx, C.HEAD_Y, q.rz, C.HEAD_R), tb = rayBody(o, d, q.rx, q.rz), t = Math.min(th, tb);
      if (t < len) { len = t; hit = { kind: 'player', id: q.id, zone: th <= tb ? 'head' : 'body', p: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], n: [-d[0], -d[1], -d[2]] }; }
    }
    for (const t of G.ents.turrets) {
      const tt = raySphere(o, d, t.x, 0.7, t.z, 0.5);
      if (tt < len) { len = tt; hit = { kind: 'turret', id: t.id, zone: 'body', p: [o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt], n: [-d[0], -d[1], -d[2]] }; }
    }
    bus.emit('shot', { by, w, o, d, len, pellet: i, mine, hit });
    if (hit) hits.push(hit);
  }
  return hits;
}
function confirm(to, dmg, head, kill, src) {
  bus.emit('hitconfirm', { to, zone: head ? 'head' : 'body', dmg, kill, head });
  bus.emit('damage', { to, by: G.meId, amt: dmg, src: src || 'pulse', zone: head ? 'head' : 'body', hp: 50, absorbed: 0, me: false, mine: true, fromYaw: 0 });
  if (kill) {
    const p = G.players.get(to); if (p) { p.alive = false; p.hp = 0; p.diedAt = clock; }
    bus.emit('kill', { by: G.meId, to, src: src || 'pulse', head, streak: 1, assists: [], first: false, mine: true, me: false, byName: 'You', toName: to });
  }
}

/** The fight every scene starts from: three foes ahead of me, one team mate beside me. */
function cast(world) {
  stand(world, -29.5, 0, 90, -2, 'pulse');
  const a = open(8, -9), b = open(13, 7), c = open(21, -2), d = open(4.2, 30);
  const foes = [actor({ x: a[0], z: a[1], team: 2, bot: 2, w: 'volt' }), actor({ x: b[0], z: b[1], team: 2, bot: 3, w: 'scatter' }), actor({ x: c[0], z: c[1], team: 2, bot: 0, w: 'longshot', name: 'Jonas' })];
  const mate = actor({ x: d[0], z: d[1], team: 1, bot: 0, w: 'pulse', name: 'Mara' });
  for (const f of foes) face(f, G.self.x, G.self.z);
  face(mate, foes[1].x, foes[1].z);
  run(0.4);
  return { foes, mate };
}
function fight(world, t) {
  const { foes, mate } = cast(world);
  const my = fire('host', 'pulse', foes[0].x, 1.25, foes[0].z);
  if (my.some((h) => h.kind === 'player')) confirm(foes[0].id, 11, false, false);
  fire(foes[0].id, 'volt', G.self.x + 0.7, 1.3, G.self.z + 0.5);
  fire(foes[1].id, 'scatter', mate.x, 1.2, mate.z);
  fire(foes[2].id, 'longshot', mate.x - 0.4, 1.5, mate.z);
  fire(mate.id, 'pulse', foes[1].x, 1.3, foes[1].z);
  run(t);
}
function tag(world) {
  const { foes } = cast(world);
  fire('host', 'pulse', foes[0].x, C.HEAD_Y, foes[0].z); run(0.05);
  confirm(foes[0].id, 18, true, true);
  run(0.12);
}
function boom(world, kind, t) {
  const { foes } = cast(world);
  const p = open(10.5, 1);
  bus.emit('boom', { kind, p: [p[0], 0.15, p[1]], r: C.GADGETS[kind].radius });
  confirm(foes[1].id, 64, false, false, kind);
  run(t);
}
function turret(world) {
  const { foes } = cast(world);
  const tp = open(9, 14), t = { id: 't1', owner: 'host', team: 1, x: tp[0], z: tp[1], yaw: U.bearing(tp[0], tp[1], foes[2].x, foes[2].z), hp: 250 };
  const et = open(11, -20), e = { id: 't2', owner: foes[0].id, team: 2, x: et[0], z: et[1], yaw: U.bearing(et[0], et[1], G.self.x, G.self.z), hp: 60 };
  G.ents.turrets = [t, e]; run(1.2);
  fire('host', 'pulse', e.x, 0.75, e.z); run(0.03); bus.emit('hitconfirm', { to: 't2', zone: 'body', dmg: 11, kill: false, head: false });
  bus.emit('turret', { op: 'fire', id: 't1', to: foes[2].id, hit: true });
  run(+(query.get('t') || 0.1));
}
function spawn(world) {
  const { foes, mate } = cast(world);
  bus.emit('spawn', { id: foes[0].id, x: foes[0].x, z: foes[0].z, yaw: foes[0].yaw, me: false }); foes[0].spawnedAt = clock;
  bus.emit('spawn', { id: mate.id, x: mate.x, z: mate.z, yaw: mate.yaw, me: false }); mate.spawnedAt = clock;
  const d = open(6.5, 16);
  bus.emit('drop', { op: 'pick', id: 'd1', kind: 'health', x: d[0], z: d[1], by: mate.id, me: false });
  run(0.22);
}
/** Numbers over the nameplates: a drone at 6 m, a real person (AR: a marker) at 11 m, a far one at 26 m. */
function plates(world) {
  stand(world, -29.5, 0, 90, -2, 'pulse');
  const a = open(6, -14), b = open(11, 2), c = open(26, 20);
  const near = actor({ x: a[0], z: a[1], team: 2, bot: 2 }), person = actor({ x: b[0], z: b[1], team: 2, bot: 0, name: 'Jonas', acc: 6 }), far = actor({ x: c[0], z: c[1], team: 2, bot: 0, name: 'Priya', acc: 6 });
  for (const f of [near, person, far]) face(f, G.self.x, G.self.z);
  run(0.4);
  confirm(near.id, 11, false, false); confirm(person.id, 18, true, false); confirm(far.id, 70, false, false);
  run(0.2); confirm(person.id, 11, false, false);
  run(+(query.get('t') || 0.25));
}
/** SPEC budget case in the real yard: 30 tracers and 3 explosions with eight actors in view. */
function budget(world) {
  stand(world, -29.5, 0, 90, -2, 'pulse');
  const who = [];
  for (let i = 0; i < 7; i++) { const s = open(7 + i * 2.6, (i % 2 ? 1 : -1) * (6 + i * 1.5)); who.push(actor({ x: s[0], z: s[1], team: i % 2 ? 1 : 2, bot: i % 3, w: ['pulse', 'volt', 'pulse', 'longshot'][i % 4] })); }
  for (const p of who) face(p, G.self.x, G.self.z);
  run(0.5);
  [['nade', 10, -4, 6.5], ['rocket', 15, 9, 4.5], ['strike', 22, 1, 9]].forEach(([kind, d, off, r]) => { const p = open(d, off); bus.emit('boom', { kind, p: [p[0], 0.2, p[1]], r }); });
  run(0.1);
  let n = 0;
  for (let k = 0; n < 30; k++) {
    const p = who[k % who.length], q = who[(k * 3 + 1) % who.length];
    if (k % 4 === 0) { fire('host', 'pulse', p.x, 1.2, p.z); n++; } else { fire(p.id, p.w, q.id === p.id ? G.self.x : q.x, 1.3, q.id === p.id ? G.self.z : q.z); n++; }
  }
  confirm(who[0].id, 11, false, false); confirm(who[1].id, 140, true, false);
  run(0.034);
}
/** Every beam at once. Eight shooters stand in an arc, each with its own beam and blaster finish. Each tags the drone
 *  behind it (impact sparks), then fires into the sky (the long tracer), so flash, bolt and sparks are all on screen. */
function beams(world) {
  stand(world, -29.5, 0, 90, 4, 'pulse');
  const guns = (query.get('guns') || 'pulse,pulse,pulse,pulse,pulse,pulse,pulse,pulse').split(','), skins = ['stock', 'frost', 'hazard', 'arctic', 'tiger', 'neon', 'gold', 'prism'];
  const cast = C.BEAMS.map((b, i) => {
    const off = (i - (C.BEAMS.length - 1) / 2) * (world === 'ar' ? 7.4 : 10.5), at = ahead(7.2, off), to = ahead(10.4, off + 4.6);
    const p = actor({ x: at[0], z: at[1], team: i % 2 ? 1 : 2, bot: world === 'ar' ? 2 : 0, name: b.name, w: guns[i], beam: b.id, skin: skins[i], mk: 1 + (i % 3) });
    const d = actor({ x: to[0], z: to[1], team: i % 2 ? 2 : 1, bot: 1 });
    face(p, d.x, d.z); face(d, p.x, p.z);
    return { p, d };
  });
  run(0.5);
  for (const c of cast) fire(c.p.id, c.p.w, c.d.x, 1.2, c.d.z);
  run(0.05);
  for (const c of cast) { const a = ahead(8.6, U.angDiff(U.bearing(G.self.x, G.self.z, c.p.x, c.p.z), G.self.yaw) + 3); fire(c.p.id, c.p.w, a[0], 9, a[1]); }
  run(+(query.get('t') || 0.016));
}
/** My own shots in one beam: a tag that is sparking and the next bolt on its way. */
function mine(world, beam, w) {
  const { foes } = cast(world);
  w = C.WEAPONS[w] ? w : 'pulse';
  resetSelf([w, w === 'scatter' ? 'pulse' : 'scatter']); Object.assign(G.self, { x: -29.5, z: 0, yaw: 90, pitch: -2, energy: 6 }); run(0.6);
  G.profile.beam = beam || 'stock';
  const shots = beam === 'prism' && C.WEAPONS[w].auto ? 4 : 2;
  for (let i = 0; i < shots; i++) {
    const h = fire('host', w, foes[0].x + (i - 1) * 0.12, 1.25, foes[0].z);
    if (h.some((x) => x.kind === 'player')) confirm(foes[0].id, 11, false, false);
    run(i < shots - 1 ? Math.max(0.05, C.WEAPONS[w].gap) : +(query.get('t') || 0.02));
  }
}
// ---- Last Stand: what the client supplies is faked here (boss, hpMax, hp, perk on the records; bus 'perk')
function lastStand(world, id, dist, hpK) {
  const b = C.bossOf(id);
  stand(world, world === 'ar' ? 0 : -29.5, 0, 90, Math.atan2(1.3 * b.size - C.EYE, dist) / U.DEG, 'pulse');
  G.set.mode = 'horde';
  const at = ahead(dist, 2), k = world === 'ar' ? 0.6 : 1;
  const boss = actor({ id: 'boss', name: b.name.toUpperCase(), bot: 3, team: 0, wave: true, boss: id, hpMax: b.hp, hp: Math.round(b.hp * hpK), x: at[0], z: at[1] });
  const escorts = [[-24, 1.5, 1, 'pulse'], [-13, -1.6, 2, 'scatter'], [14, -1.2, 3, 'longshot'], [25, 1.6, 2, 'volt']].map(([off, dd, bot, w]) => { const q = ahead(dist + dd, off * k); return actor({ bot, team: 0, wave: true, w, x: q[0], z: q[1] }); });
  for (const f of [boss, ...escorts]) face(f, G.self.x, G.self.z);
  run(0.5);
  return { boss, escorts };
}
function bossDown(world, t) {
  const { boss, escorts } = lastStand(world, world === 'ar' ? 'mauler' : 'colossus', 11, 0.05);
  fire('host', 'pulse', boss.x, 2.6, boss.z); run(0.04);
  confirm(boss.id, 34, false, true); confirm(escorts[2].id, 22, false, true);
  run(t);
}
function bossHit(world) {
  const { boss } = lastStand(world, 'tempest', 9, 0.6);
  fire('host', 'pulse', boss.x, 2.5, boss.z); run(0.04); confirm(boss.id, 24, false, false); run(0.2);
  fire(boss.id, 'pulse', G.self.x + 0.6, 1.3, G.self.z + 0.4);
  fire('host', 'pulse', boss.x, 3.1, boss.z); run(0.04); confirm(boss.id, 61, true, false);
  run(0.2);
}
function perks(world, op, t, r) {
  stand(world, world === 'ar' ? 0 : -29.5, 0, 90, -5, 'pulse');
  G.set.mode = 'horde';
  const ps = ['medic', 'overclock', 'plating'].map((id, i) => { const q = ahead(r || 3.5, (i - 1) * 24); return actor({ id: 'up' + i, name: C.PERKS[id].name.toUpperCase(), bot: 1, team: 0, wave: true, perk: id, hp: 1, x: q[0], z: q[1], yaw: 0 }); });
  bus.emit('perk', { op: 'offer', ids: ps.map((p) => p.id), id: null, by: null, at: null, mine: false });
  if (op === 'offer') { run(t); return; }
  run(1.2);
  fire('host', 'pulse', ps[1].x, 1.1, ps[1].z); run(0.03);
  for (const p of ps) G.players.delete(p.id);                // all three leave in the same tick (SPEC 13.4)
  bus.emit('perk', { op: 'take', ids: [], id: 'overclock', by: 'host', at: [ps[1].x, 1.1, ps[1].z], mine: true });
  run(t);
}
/** The busiest Last Stand picture, effects included: boss and escorts firing, three upgrade targets, one being taken. */
function lastStandBudget(world) {
  const { boss, escorts } = lastStand(world, 'colossus', 11, 0.4);
  const ps = ['siphon', 'overclock', 'plating'].map((id, i) => { const q = ahead(4.5, (i - 1) * 24); return actor({ id: 'up' + i, name: C.PERKS[id].name.toUpperCase(), bot: 1, team: 0, wave: true, perk: id, hp: 1, x: q[0], z: q[1], yaw: 0 }); });
  bus.emit('perk', { op: 'offer', ids: ps.map((p) => p.id), id: null, by: null, at: null, mine: false });
  run(0.3);
  for (const f of [boss, ...escorts]) fire(f.id, f.w, G.self.x + 0.5, 1.3, G.self.z + 0.4);
  fire('host', 'pulse', boss.x, 2.6, boss.z); run(0.04); confirm(boss.id, 24, false, false);
  bus.emit('perk', { op: 'take', ids: [], id: 'siphon', by: 'host', at: [ps[0].x, 1.1, ps[0].z], mine: true });
  run(0.06);
}
/** Room scale (SPEC 11.4: a few steps each way). Me with blaster w, a drone 3.4 m ahead a little to the left, one at 5.6 m to the right. */
function room(world, w) {
  stand(world, 0, 0, 90, -3, w || 'pulse');
  G.set.mode = 'ffa';
  const a = ahead(3.4, -7), b = ahead(5.6, 15);
  const foes = [actor({ x: a[0], z: a[1], team: 0, bot: 2, w: 'pulse' }), actor({ x: b[0], z: b[1], team: 0, bot: 1, w: 'volt' })];
  for (const f of foes) face(f, G.self.x, G.self.z);
  run(0.5);
  return foes;
}
/** One trigger pull at the near drone (`at` = 'hit'), past it into the open ('miss') or into the floor in front of it ('floor'), seen t seconds later. */
/** A photographed room with its floor in the picture (--query "bg=.tmp/roomfloor.jpg"): shadows on it, marks, smoke. */
function floorRoom(world, what, t) {
  stand(world, 0, 0, 90, -20, 'pulse'); G.set.mode = 'ffa';
  const a = ahead(2.5, -6), f = actor({ x: a[0], z: a[1], team: 0, bot: 2, w: 'pulse' }); face(f, G.self.x, G.self.z); run(0.5);
  if (what === 'shots') { for (const [d, s] of [[2.75, -21], [3.0, -27], [2.55, -15], [2.5, -28]]) { const p = ahead(d, s); fire('host', 'pulse', p[0], 0, p[1]); run(0.1); } run(t); }
  if (what === 'boom') { const p = ahead(2.9, 14); bus.emit('boom', { kind: 'nade', p: [p[0], 0.1, p[1]], r: C.GADGETS.nade.radius }); run(t); }
}
function roomShot(world, w, at, t) {
  const foes = room(world, w), f = foes[0];
  const to = at === 'miss' ? ahead(30, 6) : at === 'floor' ? ahead(6.5, 4) : [f.x, f.z];
  const hits = fire('host', w, to[0], at === 'miss' ? 2.4 : at === 'floor' ? 0 : 1.25, to[1]);
  const n = hits.filter((h) => h.kind === 'player').length;
  if (n) confirm(f.id, C.WEAPONS[w].dmg * n, false, false, w);
  run(t);
}
/** Somebody else's round crossing the picture, 6 m away, from left to right: t seconds after the pull. */
function cross(world, w, t) {
  const foes = room(world, 'pulse'), f = foes[0], a = ahead(6, -20), b = ahead(17, 24); for (const o of foes.slice(1)) o.alive = false;
  f.x = f.rx = a[0]; f.z = f.rz = a[1]; f.w = w; face(f, b[0], b[1]); f.ryaw = f.yaw; run(0.4);
  Fx._debug.S.shots = 5039; fire(f.id, w, b[0], 1.2, b[1]); run(t);
}
/** A turret of mine firing across the picture. */
function turretShot(world, t) {
  const foes = room(world, 'pulse'), a = ahead(4, -14), b = ahead(13, 16); for (const o of foes) o.alive = false;
  G.ents.turrets = [{ id: 't1', owner: 'host', team: 1, x: a[0], z: a[1], yaw: U.bearing(a[0], a[1], b[0], b[1]), hp: 90 }]; run(1.2);
  bus.emit('turret', { op: 'fire', id: 't1', to: [b[0], 1.15, b[1]], hit: false }); run(t);
}
function roomTag(world, t) {
  const foes = room(world, 'pulse'), f = foes[0];
  fire('host', 'pulse', f.x, 1.25, f.z); run(0.03);
  confirm(f.id, 11, false, true);
  run(t);
}
function roomBoom(world, t) {
  const foes = room(world, 'pulse'), p = ahead(4.4, 3);
  bus.emit('boom', { kind: 'nade', p: [p[0], 0.15, p[1]], r: C.GADGETS.nade.radius });
  confirm(foes[0].id, 40, false, false, 'nade');
  run(t);
}
/** A boss arrives 5 m away (the host's spawn event, as for any drone). */
function bossIn(world, t) {
  stand(world, 0, 0, 90, 4, 'pulse');
  G.set.mode = 'horde';
  const b = C.bossOf('mauler'), at = ahead(5.2, 0);
  const boss = actor({ id: 'boss', name: b.name.toUpperCase(), bot: 3, team: 0, wave: true, boss: 'mauler', hpMax: b.hp, hp: b.hp, x: at[0], z: at[1] });
  face(boss, G.self.x, G.self.z); boss.spawnedAt = clock;
  bus.emit('spawn', { id: boss.id, x: boss.x, z: boss.z, yaw: boss.yaw, me: false });
  run(t);
}
/** The busy picture of SPEC 13.20: six drones at 3 to 10 m, all firing, my own shots, a grenade. */
function busy(world) {
  stand(world, 0, 0, 90, -2, 'pulse');
  G.set.mode = 'horde';
  const who = [[3.2, -16], [4.6, 9], [6, -3], [7.5, 21], [8.6, -24], [10, 4]].map(([d, off], i) => { const q = ahead(d, off); return actor({ x: q[0], z: q[1], team: 0, bot: 1 + (i % 3), wave: true, w: ['pulse', 'volt', 'scatter', 'pulse', 'longshot', 'volt'][i] }); });
  for (const p of who) face(p, G.self.x, G.self.z);
  run(0.5);
  const p = ahead(5.2, 4);
  bus.emit('boom', { kind: 'nade', p: [p[0], 0.15, p[1]], r: C.GADGETS.nade.radius });
  run(0.12);
  for (const f of who) fire(f.id, f.w, G.self.x + 0.5, 1.3, G.self.z + 0.4);
  const h = fire('host', 'pulse', who[0].x, 1.25, who[0].z); if (h.length) confirm(who[0].id, 11, false, false);
  run(0.05);
  fire('host', 'pulse', who[2].x, 1.25, who[2].z); confirm(who[2].id, 11, false, true);
  run(0.05);
}
const STEPS = {
  busy, bossin: (w) => bossIn(w, 0.12), 'bossin-land': (w) => bossIn(w, 0.38), 'bossin-late': (w) => bossIn(w, 0.6),
  'room-tag': (w) => roomTag(w, 0.07), 'room-tag-mid': (w) => roomTag(w, 0.22), 'room-tag-late': (w) => roomTag(w, 0.6),
  'floor-still': (w) => floorRoom(w, '', 0), 'floor-shots': (w) => floorRoom(w, 'shots', 0.12), 'floor-after': (w) => floorRoom(w, 'shots', 1.5), 'floor-boom': (w) => floorRoom(w, 'boom', 0.12), 'floor-smoke': (w) => floorRoom(w, 'boom', 0.9), 'floor-scorch': (w) => floorRoom(w, 'boom', 4),
  'room-boom': (w) => roomBoom(w, 0.1), 'room-boom-mid': (w) => roomBoom(w, 0.7), 'room-boom-late': (w) => roomBoom(w, 1.8),
  bossdown: (w) => bossDown(w, 0.1), 'bossdown-mid': (w) => bossDown(w, 0.5), 'bossdown-end': (w) => bossDown(w, 1.08), 'bossdown-late': (w) => bossDown(w, 1.5), bosshit: bossHit,
  perkoffer: (w) => perks(w, 'offer', 0.2), 'perkoffer-late': (w) => perks(w, 'offer', 0.5), perktake: (w) => perks(w, 'take', 0.1), 'perktake-late': (w) => perks(w, 'take', 0.3), perktake9: (w) => perks(w, 'take', 0.12, 9),
  laststand: lastStandBudget,
  beams,
  fight: (w) => fight(w, 0.034), 'fight-late': (w) => fight(w, 0.25), tag, boom: (w) => boom(w, 'nade', 0.15), 'boom-late': (w) => boom(w, 'nade', 0.7),
  rocket: (w) => boom(w, 'rocket', 0.15), flash: (w) => boom(w, 'flash', 0.1), turret, spawn, budget, plates,
};
const log = {};
window.__step = (raw) => {
  const name = String(raw).split('@')[0];                    // a suffix after '@' keeps shots of several sizes apart
  const ar = name.startsWith('ar-'), key = ar ? name.slice(3) : name, my = /^my-([a-z]+)(?:-([a-z]+))?$/.exec(key);
  const bm = /^boom-(nade|rocket|flash|strike|turret)-(\d+)$/.exec(key);      // boom-<kind>-<ms after it>: 6 m ahead
  const cr = /^cross-([a-z]+)-(\d+)$/.exec(key);                                // cross-<weapon or turret>-<ms>: a round seen from the side
  const rs = /^shot-([a-z]+)-(hit|miss|floor)(?:-(\d+))?$/.exec(key);      // shot-<blaster>-<hit|miss|floor>[-<ms after the pull>]
  if (!STEPS[key] && !my && !rs && !bm && !cr && key !== 'shade' && key !== 'scorch') throw new Error('unknown step ' + name);
  if (key === 'shade') {                       // three opponents seen from a little above: what lies under their feet
    stand(ar ? 'ar' : 'sim', -20, 14, 40, -9, "pulse"); let i = 0; for (const [d, o, b] of [[4.6, -16, 2], [5.6, 6, 3], [9, -5, 1]]) { const p = ahead(d, o), f = actor({ x: p[0], z: p[1], team: 2, bot: b, w: 'pulse' }); face(f, G.self.x, G.self.z); f.yaw = f.ryaw = f.yaw + [0, 40, -60][i++]; }
    run(0.6);
  } else if (key === 'scorch') {                              // what a grenade leaves on the ground, seen from above, four seconds after it
    stand(ar ? 'ar' : 'sim', -20, 14, 40, -24, 'pulse'); const p = ahead(4.2, -14); bus.emit('boom', { kind: 'nade', p: [p[0], 0.1, p[1]], r: 6.5 }); run(4);
  } else if (bm) { room(ar ? 'ar' : 'sim', 'pulse'); const p = ahead(6.5, 8); bus.emit('boom', { kind: bm[1], p: [p[0], 0.1, p[1]], r: (C.GADGETS[bm[1]] || C.GADGETS.nade).radius || 5 }); run(+bm[2] / 1000); }
  else if (cr) (cr[1] === 'turret' ? turretShot(ar ? 'ar' : 'sim', +cr[2] / 1000) : cross(ar ? 'ar' : 'sim', cr[1], +cr[2] / 1000));
  else if (rs) roomShot(ar ? 'ar' : 'sim', C.WEAPONS[rs[1]] ? rs[1] : 'pulse', rs[2], rs[3] ? +rs[3] / 1000 : 0.034);
  else if (my) mine(ar ? 'ar' : 'sim', my[1], my[2]); else STEPS[key](ar ? 'ar' : 'sim');
  draw();
  const all = Engine.stats(), fx = R.world.children.filter((o) => /^fx-/.test(o.name)), vis = fx.map((o) => o.visible);
  fx.forEach((o) => { o.visible = false; }); draw(); const rest = Engine.stats(); fx.forEach((o, i) => { o.visible = vis[i]; }); draw();
  log[raw] = { frameCalls: all.calls, frameTris: all.triangles, fxCalls: all.calls - rest.calls, fxTris: all.triangles - rest.triangles, fx: Fx.stats(), quality: all.quality, pixelRatio: all.pixelRatio };
};
window.__info = () => ({ size: [View.w, View.h], errors, steps: log, muzzle: R && typeof R.muzzle, order: R ? R.world.children.map((o) => [o.name, o.renderOrder]) : null });
window.__demo = { G, bus, R, Fx, Engine, Arena3D, Actors, Viewmodel, C, tick, run, draw, fire, confirm };
bus.on('resize', () => draw());
safe('first frame', () => { STEPS.fight('sim'); draw(); });
if (query.get('cam')) startCam().then(() => { window.__ready = true; });
else if (query.get('bg')) { const im = new Image(); im.onload = im.onerror = () => { window.__ready = true; }; im.src = query.get('bg'); }   // have the backdrop decoded before the first picture
else window.__ready = true;
