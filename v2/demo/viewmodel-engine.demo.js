// Viewmodel integration check: the real Engine, Arena3D and Fx with the real Viewmodel on top, driven by fake G state
// and bus events on a manual clock. Shows the blasters under the game's own weapon-layer lights, environment map
// and yard, and that my bolts leave the drawn muzzle.
//   node tools/shot.cjs demo/viewmodel-engine.demo.js --steps hip-pulse,fire-scatter,ads-volt,reload-longshot,pool-pulse,ar-pulse --query "q=2"
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
import { Fx } from '../src/render/fx.js';
import { Viewmodel } from '../src/render/viewmodel.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice(), skin: query.get('skin') || 'stock' };
resetSelf(); G.meId = 'host'; G.phase = 'play'; G.world = 'sim';
const mods = { Engine, Arena3D, Fx, Viewmodel };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
const safe = (name, fn) => { try { return fn(); } catch (err) { errors.push(name + ': ' + String(err && err.message || err)); return null; } };
const R = ctx.R = safe('Engine.init', () => Engine.init(ctx));
if (R) {
  safe('Arena3D.init', () => Arena3D.init(ctx, R));
  safe('Viewmodel.init', () => Viewmodel.init(ctx, R));
  safe('Fx.init', () => Fx.init(ctx, R));
}

let clock = 20;
function tick(dt) {
  clock += dt; G.now = clock; G.dt = dt;
  if (!R) return;
  safe('Arena3D.update', () => Arena3D.update(dt, clock));
  safe('Viewmodel.update', () => Viewmodel.update(dt, clock));
  safe('Fx.update', () => Fx.update(dt, clock));
}
const draw = () => { if (R) safe('Engine.render', () => Engine.render(1 / 60, clock)); };
function run(seconds, each) {
  const n = Math.max(1, Math.round(seconds * 60));
  for (let i = 0; i < n; i++) { if (each) each(i / 60); tick(1 / 60); }
}
const SPOTS = { yard: [-13.5, 0.8, 86, -3], pool: [-14, 4, 60, -4], lane: [-7.6, -3.25, 84, 2], open: [-22, 5, 78, -3] };
function reset(w, spot, world) {
  const other = w === 'pulse' ? 'scatter' : 'pulse', p = SPOTS[spot] || SPOTS.yard;
  G.world = world || 'sim'; safe('Engine.setWorld', () => Engine.setWorld(G.world));
  document.body.classList.toggle('ar', G.world === 'ar');
  if (G.world === 'ar') { document.body.style.background = 'linear-gradient(115deg,#d9d2c4 0%,#9fb6c8 45%,#7c8f6a 100%)'; dom.cam.style.background = 'transparent'; }
  resetSelf([w, other]);
  Object.assign(G.self, { x: p[0], z: p[1], yaw: p[2], pitch: p[3] });
  G.phase = 'play'; G.paused = false;
  bus.emit('spawn', { id: 'host', x: G.self.x, z: G.self.z, yaw: G.self.yaw, me: true });
  run(1.5);
}
function shoot(w) {
  const s = G.self, d = U.dirFrom(s.yaw, s.pitch), o = [s.x, C.EYE, s.z], n = C.WEAPONS[w].pellets;
  const hit = Arena.ray ? Arena.ray('sim', o[0], o[1], o[2], d[0], d[1], d[2], 60) : null, len = hit && hit.kind !== 'none' ? hit.t : 60;
  s.ammo[w] = Math.max(0, s.ammo[w] - 1);
  for (let i = 0; i < n; i++) bus.emit('shot', { by: 'host', w, o, d, len, pellet: i, mine: true, hit: null });
}
const POSES = {
  hip(w) { reset(w, query.get('spot')); },
  pool(w) { reset(w, 'pool'); },
  lane(w) { reset(w, 'lane'); },
  fire(w) {
    reset(w, query.get('spot') || 'open');
    const gap = C.WEAPONS[w].gap, shots = C.WEAPONS[w].auto ? 4 : 1;
    for (let i = 0; i < shots; i++) { shoot(w); if (i < shots - 1) run(gap); }
    tick(1 / 60); tick(1 / 60);
  },
  ads(w) { reset(w, query.get('spot')); G.self.adsOn = true; run(0.6, (t) => { G.self.ads = Math.min(1, t / 0.2); }); },
  reload(w) {
    reset(w, query.get('spot'));
    const dur = C.WEAPONS[w].reload;
    G.self.ammo[w] = 0; run(0.3);
    G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
    bus.emit('reload', { by: 'host', w, dur, mine: true });
    run(dur * +(query.get('f') || 0.52));
  },
  ar(w) { reset(w, 'open', 'ar'); },
  arfire(w) { reset(w, 'open', 'ar'); shoot(w); tick(1 / 60); tick(1 / 60); },
};
window.__step = (name) => {
  const [pose, w] = name.split('-');
  (POSES[pose] || POSES.hip)(w || 'pulse');
  draw();
};
window.__info = () => {
  const out = { size: [View.w, View.h], errors, quality: R ? R.quality : null, warm };
  if (!R) return out;
  const v = new R.THREE.Vector3(), eye = new R.THREE.Vector3();
  for (const w of C.WEAPON_IDS) {
    safe('measure ' + w, () => {
      reset(w, 'open'); draw();
      const cost = Engine.stats ? Engine.stats() : null;
      R.muzzle(v); eye.copy(R.camera.position);
      const s = R.toScreen(v.x, v.y, v.z, {});
      out[w] = { muzzleFromEye: +v.distanceTo(eye).toFixed(3), muzzleScreen: [Math.round(s.x), Math.round(s.y)], frameCalls: cost && cost.calls, frameTris: cost && cost.triangles };
    });
  }
  return out;
};
bus.on('resize', () => draw());
// Menu first: the viewmodel should build the loadout and compile its shaders here, so that opening a match adds none.
const warm = { bootPrograms: null, menuPrograms: null, matchPrograms: null };
safe('warm-up', () => {
  G.phase = 'home';
  for (let i = 0; i < 5; i++) { tick(1 / 60); draw(); }
  warm.bootPrograms = Engine.stats().programs;                        // before the viewmodel has warmed anything
  for (let i = 0; i < 120; i++) { tick(1 / 60); if (i % 20 === 0) draw(); }
  draw(); warm.menuPrograms = Engine.stats().programs;
  POSES.fire('pulse'); draw(); POSES.reload('pulse'); draw(); POSES.fire('scatter'); draw();
  warm.matchPrograms = Engine.stats().programs;
});
safe('first frame', () => { POSES.hip('pulse'); draw(); });
window.__ready = true;
