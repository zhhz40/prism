// Props integration check: the real Engine, Arena3D, Viewmodel and Fx with the real Props on top, driven by fake G
// state and bus events on a manual clock. Shows the props under the game's own lights, fog, shadows and yard, from
// where a player would stand, and that my own rocket leaves the drawn launcher.
//   node tools/shot.cjs demo/props.real.demo.js --steps turret,turret-fire,drop,zone,strike,strike-boom,rocket,field,ar-turret,ar-field --query "q=2"
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
import { Viewmodel } from '../src/render/viewmodel.js';
import { Fx } from '../src/render/fx.js';
import { Props, makeGrenade } from '../src/render/props.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice(), skin: 'stock' };
resetSelf(); G.meId = 'host'; G.phase = 'play'; G.world = 'sim'; G.role = 'solo';
const mods = { Engine, Arena3D, Viewmodel, Fx, Props };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
const safe = (name, fn) => { try { return fn(); } catch (err) { errors.push(name + ': ' + String(err && err.message || err)); return null; } };
const R = ctx.R = safe('Engine.init', () => Engine.init(ctx));
if (R) for (const [name, mod] of [['Arena3D', Arena3D], ['Viewmodel', Viewmodel], ['Fx', Fx], ['Props', Props]]) safe(name + '.init', () => mod.init(ctx, R));

let clock = 20;
function tick(dt) {
  clock += dt; G.now = clock; G.dt = dt;
  if (!R) return;
  for (const [name, mod] of [['Arena3D', Arena3D], ['Viewmodel', Viewmodel], ['Fx', Fx], ['Props', Props]]) safe(name + '.update', () => mod.update(dt, clock));
}
const draw = () => { if (R) safe('Engine.render', () => Engine.render(1 / 60, clock)); };
const run = (seconds) => { for (let i = 0, n = Math.max(1, Math.round(seconds * 60)); i < n; i++) tick(1 / 60); };

function player(id, team, x, z) { G.players.set(id, { id, name: id, team, bot: id === 'host' ? 0 : 2, x, z, rx: x, rz: z, alive: true, hp: 100 }); }
/** Me at (x, z), looking at (tx, tz) with a pitch in degrees. */
function stand(world, x, z, tx, tz, pitch) {
  bus.emit('phase', { from: 'play', to: 'countdown' });
  G.world = world; safe('Engine.setWorld', () => Engine.setWorld(world));
  document.body.classList.toggle('ar', world === 'ar');
  if (world === 'ar') { document.body.style.background = 'linear-gradient(115deg,#e9e4d8 0%,#b9cbd8 42%,#93a37c 100%)'; dom.cam.style.background = 'transparent'; } else document.body.style.background = '';
  resetSelf(['pulse', 'scatter']);
  Object.assign(G.self, { x, z, yaw: U.bearing(x, z, tx, tz), pitch: pitch || 0, energy: 6 });
  G.phase = 'play'; G.paused = false; G.set.mode = 'team';
  G.players.clear(); player('host', 1, x, z); player('p2', 1, x + 2, z + 2); player('b1', 2, tx, tz); player('b2', 2, tx + 3, tz - 3);
  G.ents = { turrets: [], drops: [], zone: null, wave: null };
  bus.emit('spawn', { id: 'host', x, z, yaw: G.self.yaw, me: true });
  run(1.5);
}
const turret = (id, owner, team, x, z, yaw, hp) => ({ id, owner, team, x, z, yaw, hp: hp == null ? 90 : hp });
const drop = (id, kind, x, z, state) => ({ id, kind, x, z, state });
const eyeDir = () => U.dirFrom(G.self.yaw, G.self.pitch);

/** West field: a strike mark ahead, a friendly and a wounded enemy turret, a landed and a falling drop, the zone behind. */
function field(world) {
  stand(world, -27, 15.5, -26.5, 2, -2);
  G.ents.zone = { x: -11.5, z: -11.5, r: 5, owner: 2, cap: 1, prog: 0.45, contested: false };
  G.ents.turrets = [turret('t1', 'host', 1, -29.5, 10.5, 10), turret('t2', 'b1', 2, -30, 1, 150, 30)];
  bus.emit('drop', { op: 'call', id: 'd2', kind: 'overcharge', x: -21, z: -1, eta: 6 });
  G.ents.drops = [drop('d1', 'health', -26.5, 6.5, 'ground'), drop('d2', 'overcharge', -21, -1, 'falling')];
  run(2.4);
  bus.emit('gadget', { by: 'b1', g: 'strike', to: [-25, 0, -4], dur: 3 }); run(1.6);
  bus.emit('gadget', { by: 'b1', g: 'nade', from: [-18, 1.4, 6], to: [-25.5, 0, 11], dur: 0.8 }); run(0.5);
  bus.emit('gadget', { by: 'b2', g: 'rocket', from: [-14, 2.4, -3], d: [-0.995, 0.01, 0.1], speed: 30, maxT: 0.6 });
  bus.emit('turret', { op: 'fire', id: 't1', to: [-29, 1.1, -2], hit: true }); run(0.33);
  bus.emit('turret', { op: 'fire', id: 't1', to: [-29, 1.1, -2], hit: true }); run(0.03);
}
/** A grenade as the hands will hold it, thirty centimetres from the eye: whole, from the other side, and as it flies. */
function hold(w, kind) {
  stand(w, 0.4, -10.0, -0.4, -12, -24); run(0.1); if (held) R.world.remove(held); held = new THREE.Group(); R.world.add(held);
  const d = eyeDir(), e = new THREE.Vector3(G.self.x, C.EYE, G.self.z), f = new THREE.Vector3(d[0], d[1], d[2]), side = new THREE.Vector3(-d[2], 0, d[0]).normalize();
  [[-0.13, 0.5, 3], [0, 3.4, 3], [0.12, 0.5, 1]].forEach(([x, turn, parts]) => { const g = makeGrenade(kind); g.children[1].visible = g.children[2].visible = parts > 1; g.position.copy(e).addScaledVector(f, 0.34).addScaledVector(side, x - 0.02); g.rotation.set(0.25, turn, 0.2); g.traverse((o) => { if (o.material) o.material.envMap = R.env || null; }); held.add(g); });
}
let held = null;
const STEPS = {
  'close-turret'(w) { stand(w, 1.7, -10.2, 0, -12, -22); G.self.w = 'pulse'; G.ents.turrets = [turret('t1', 'b1', 2, 0, -12.2, 60)]; run(1.6); },
  'close-drop'(w) { stand(w, 0.4, -10.0, -0.4, -12, -30); G.ents.drops = [drop('d1', 'health', -1.0, -12, 'ground'), drop('d2', 'overcharge', 0.35, -12.1, 'ground')]; run(3); },
  'close-nade'(w) { stand(w, 0.4, -10.0, -0.4, -12, -42); bus.emit('gadget', { by: 'b1', g: 'nade', from: [-6, 1.4, -13], to: [-0.5, 0, -11.1], dur: 0.8 }); bus.emit('gadget', { by: 'b1', g: 'flash', from: [-6, 1.4, -12], to: [-0.1, 0, -11.2], dur: 0.9, fuse: 0.9 }); run(1.7); },
  'hold-nade'(w) { hold(w, 'nade'); }, 'hold-flash'(w) { hold(w, 'flash'); },
  'strike-late'(w) { stand(w, -27, 16.5, -25, 3, -3); bus.emit('gadget', { by: 'b1', g: 'strike', to: [-25, 0, 3], dur: 3 }); run(2.9); },
  turret(w) { stand(w, 3.7, -9.4, 0, -12, -9); G.ents.turrets = [turret('t1', 'b1', 2, 0, -12, 100)]; run(1.6); },
  'turret-fire'(w) {
    stand(w, 3.7, -9.4, 0, -12, -9); G.ents.turrets = [turret('t1', 'host', 1, 0, -12, 250)]; run(1.5);
    bus.emit('turret', { op: 'fire', id: 't1', to: [-7, 1.1, -14.5], hit: true }); run(0.33);
    bus.emit('turret', { op: 'fire', id: 't1', to: [-7, 1.1, -14.5], hit: true }); run(0.03);
  },
  'turret-hurt'(w) { stand(w, 3.7, -9.4, 0, -12, -9); G.ents.turrets = [turret('t1', 'b1', 2, 0, -12, 100)]; run(1.3); G.ents.turrets[0].hp = 20; run(1.4); },
  'turret-far'(w) { stand(w, 15.5, -16.1, 0, -12, -2); G.ents.turrets = [turret('t1', 'b1', 2, 0, -12, 80), turret('t2', 'host', 1, 2.5, -13.6, 70, 30)]; run(2.2); },
  'far28'(w) {                                             // 28 m: an enemy turret firing, a landed drop next to it
    stand(w, 22.9, 4.1, 0, -12, -1); G.ents.turrets = [turret('t1', 'b1', 2, 0, -12, 130)]; G.ents.drops = [drop('d1', 'energy', -1.6, -10.2, 'ground')]; run(2);
    bus.emit('turret', { op: 'fire', id: 't1', to: [22.4, 1.2, 4.6], hit: false }); run(0.05);
  },
  drop(w) {
    stand(w, 6.1, -8.5, 0, -12, 5);
    bus.emit('drop', { op: 'call', id: 'd2', kind: 'energy', x: -7, z: -14, eta: 6 });
    G.ents.drops = [drop('d1', 'health', 0, -12, 'ground'), drop('d2', 'energy', -7, -14, 'falling')]; run(4.2);
  },
  zone(w) { stand(w, 2.6, -2.6, -1.5, 1.5, 1); G.ents.zone = { x: 0, z: 0, r: 5, owner: 2, cap: 1, prog: 0.6, contested: false }; G.ents.turrets = [turret('t1', 'b1', 2, -2.2, 1.6, 40)]; run(2.4); },
  'zone-out'(w) { stand(w, -11.5, 0.5, -11.5, -11.5, 6); G.ents.zone = { x: -11.5, z: -11.5, r: 5, owner: 1, cap: 0, prog: 0, contested: false }; run(2.4); },
  strike(w) { stand(w, -27, 16.5, -25, 3, -3); bus.emit('gadget', { by: 'b1', g: 'strike', to: [-25, 0, 3], dur: 3 }); run(2.2); },
  'strike-boom'(w) {
    stand(w, -27, 18.5, -25, 3, 2); bus.emit('gadget', { by: 'b1', g: 'strike', to: [-25, 0, 3], dur: 3 }); run(3);
    bus.emit('boom', { kind: 'strike', p: [-25, 0.3, 3], r: 6.3 }); run(0.6); bus.emit('boom', { kind: 'strike', p: [-27.5, 0.3, 1], r: 6.3 }); run(0.1);
  },
  rocket(w) { stand(w, -28, 0, -6, 0, 0); const d = eyeDir(); bus.emit('gadget', { by: 'host', g: 'rocket', from: [-28, C.EYE - 0.12, 0], d, speed: 30, maxT: 0.75, mine: true }); run(+(query.get('t') || 0.1)); },
  nade(w) { stand(w, -28, 0, -6, 0, 0); bus.emit('gadget', { by: 'host', g: 'nade', from: [-28, C.EYE - 0.2, 0], to: [-17, 0, 0.5], dur: 0.8, mine: true }); run(+(query.get('t') || 1.2)); },
  aim(w) { stand(w, -28, 0, -6, 0, -8); G.self.aim = { ok: true, x: -19, z: 0, dist: 9 }; run(1); },
  field,
};
window.__step = (name) => {
  const ar = name.startsWith('ar-'), key = ar ? name.slice(3) : name;
  if (!STEPS[key]) throw new Error('unknown step ' + name);
  STEPS[key](ar ? 'ar' : 'sim'); draw();
  const all = Engine.stats(), root = R.world.getObjectByName('props');
  root.visible = false; draw(); const rest = Engine.stats(); root.visible = true; draw();
  log[name] = { frameCalls: all.calls, frameTris: all.triangles, propsCalls: all.calls - rest.calls, propsTris: all.triangles - rest.triangles, quality: all.quality, pixelRatio: all.pixelRatio };
};
const log = {};
window.__info = () => ({ size: [View.w, View.h], errors, steps: log, muzzle: R && typeof R.muzzle });
window.__demo = { G, bus, R, tick, run, draw };
bus.on('resize', () => draw());
safe('first frame', () => { STEPS.turret('sim'); draw(); });
window.__ready = true;
