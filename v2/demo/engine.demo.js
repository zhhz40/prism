// Engine + Arena3D demo: the real modules with a fake ctx, fake G state and a few 1.86 m stand-in figures.
//   node tools/shot.cjs demo/engine.demo.js --steps spawn,centre,north,container,tower,flight1,flight2,flight3,q0,q2,ar
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice() };
resetSelf();
const mods = { Engine, Arena3D };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
let lostFrames = -1, restored = null;
let R = null;
try { R = ctx.R = Engine.init(ctx); Arena3D.init(ctx, R); } catch (err) { errors.push(String(err && err.stack || err)); console.error(err); }

// ---- stand-in figures: cylinder + sphere, 1.86 m tall, to judge scale and exposure for the actors engineer ----
const figures = [];
function figure(x, z, team) {
  const T = R.THREE, g = new T.Group();
  const body = new T.Mesh(new T.CylinderGeometry(0.3, 0.26, 1.46, 14), new T.MeshStandardMaterial({ color: 0x7d838a, roughness: 0.6, metalness: 0.35, envMapIntensity: 0.6 }));
  body.position.y = 0.73;
  const head = new T.Mesh(new T.SphereGeometry(0.23, 16, 12), new T.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.45, metalness: 0.5, envMapIntensity: 0.6 }));
  head.position.y = 1.63;
  const band = new T.Mesh(new T.CylinderGeometry(0.31, 0.31, 0.16, 14), new T.MeshBasicMaterial({ color: C.TEAM[team].int }));
  band.position.y = 1.2;
  for (const m of [body, head, band]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
  const blob = new T.Mesh(new T.CircleGeometry(0.55, 20), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02; g.add(blob);
  g.position.set(x, 0, z); R.world.add(g); figures.push(g);
}
if (R) for (const [x, z, t] of [[-20, 1.2, 1], [-6.5, -1.2, 2], [2.5, -13, 2], [12, 2.2, 1], [0.8, 0.6, 2], [-17.5, -13, 1], [24, 4, 2], [-27, -7.5, 1]]) figure(x, z, t);

function eye(x, z, yaw, pitch = 0) {
  G.phase = 'play'; G.world = 'sim'; Engine.setWorld('sim'); document.body.classList.remove('ar');
  resetSelf(); Object.assign(G.self, { x, z, yaw, pitch });
}
const STEPS = {
  spawn: () => eye(-29.5, 0, 90, -2),
  centre: () => eye(-13.5, 0.8, 86, -3),
  north: () => eye(-2.2, -17.1, 118, -4),
  container: () => eye(-7.6, -3.25, 84, 2),
  tower: () => eye(-20.6, -15.0, 320, 40),
  apron: () => eye(26.5, -9, 262, -6),
  sandbag: () => eye(-10.2, 4.6, 12, -12),
  crates: () => eye(-20.5, 7.6, 235, -4),
  plywood: () => eye(-8.6, -9.6, 78, 0),
  wall: () => eye(-11.2, -7.5, 262, 2),
  east: () => eye(29.5, 0, 270, -2),
  doors: () => eye(8.6, -3.1, 250, 0),
  towerbase: () => eye(-20.2, -15.6, 300, 4),
  twenty: () => eye(-22.4, -7.4, 318, 0),
  southlane: () => eye(-12, 16.4, 78, -3),
  ember: () => eye(-22.5, 4.2, 262, -9),
  frost: () => eye(22.5, -4.2, 82, -9),
  barrier: () => eye(-6.9, -2.6, 52, -10),
  longbarrier: () => eye(-2.4, 12.4, 150, -8),
  stack: () => eye(13.2, -9.4, 52, 14),
  gate: () => eye(-26.2, 0.2, 270, 4),
  flight1: () => { G.phase = 'home'; Engine.setWorld('sim'); Engine.flightAt(4); },
  flight2: () => { G.phase = 'home'; Engine.setWorld('sim'); Engine.flightAt(37); },
  flight3: () => { G.phase = 'home'; Engine.setWorld('sim'); Engine.flightAt(86); },
  down: () => { eye(-13.5, 0.8, 86, -3); frame(); G.self.alive = false; },
  lost: async () => {                                           // WebGL context loss and restore, then the same view again
    eye(-13.5, 0.8, 86, -3); frame();
    const ext = R.renderer.getContext().getExtension('WEBGL_lose_context');
    if (!ext) { errors.push('WEBGL_lose_context is not available'); return; }
    ext.loseContext(); await new Promise((r) => setTimeout(r, 200));
    lostFrames = 0; frame(); frame();
    ext.restoreContext(); await new Promise((r) => setTimeout(r, 500));
    restored = !R.renderer.getContext().isContextLost();
  },
  ar: () => {
    G.phase = 'play'; G.world = 'ar'; Engine.setWorld('ar'); resetSelf(); Object.assign(G.self, { x: -24, z: 0.4, yaw: 86, pitch: -2 });
    G.pose.roll = 4; document.body.classList.add('ar');
    document.body.style.background = 'linear-gradient(115deg,#f6d743 0%,#35c6f4 38%,#ff5fa2 70%,#7be36b 100%)';
    dom.cam.style.background = 'transparent';
  },
};
function setQuality(q) {
  const u = new URLSearchParams(window.location.search); u.set('q', q);
  ctx.query = u; bus.emit('cfg', { key: 'quality', value: G.cfg.quality });
}
let clock = 0, last = performance.now();
function frame(extra = 0) {
  const t = performance.now(), dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)) + extra; last = t;
  clock += dt; G.now = clock; G.dt = dt;
  if (!R) return;
  try { Arena3D.update(dt, clock); Engine.render(dt, clock); } catch (err) { if (errors.length < 5) errors.push(String(err && err.stack || err)); console.error(err); }
}
let hold = null;                                   // a debug view that replaces the game camera (top, orbit)
function loop() { window.requestAnimationFrame(loop); if (hold) hold(); else frame(); }
function debugView(px, py, pz, lx, ly, lz, fov) {
  eye(0, 0, 0, 0); frame();
  hold = () => {
    const cam = R.camera, r = R.renderer;
    cam.position.set(px, py, pz); cam.up.set(0, 1, 0); cam.lookAt(lx, ly, lz); cam.fov = fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    r.info.reset(); r.clear(true, true, false); r.render(R.scene, cam);
  };
  hold();
}
const baseQ = query.get('q');
let pinned = false;
window.__step = (name) => {
  const m = /^(q[012])?[-_]?(.*)$/.exec(name), q = m && m[1] ? +m[1][1] : null, rest = m ? m[2] : name;
  if (q !== null) { setQuality(q); pinned = true; }
  else if (pinned) { pinned = false; ctx.query = query; bus.emit('cfg', { key: 'quality', value: G.cfg.quality }); }   // back to the page default
  Engine.flightAt(null); hold = null;
  if (rest === 'top') { debugView(0, 62, 0.01, 0, 0, 0, 40); return; }
  if (rest === 'topw') { debugView(-16, 34, 0.01, -16, 0, 0, 44); return; }
  if (rest === 'tope') { debugView(16, 34, 0.01, 16, 0, 0, 44); return; }
  const ob = /^orbit(-?\d+)$/.exec(rest);
  if (ob) { const a = +ob[1] * Math.PI / 180; debugView(Math.sin(a) * 46, 20, -Math.cos(a) * 46, 0, 0, 0, 46); return; }
  const menu = /^t\d+/.test(rest) || /^flight/.test(rest);
  for (const f of figures) f.visible = !menu;                   // nobody stands in the yard behind the menus
  if (/^t\d+/.test(rest)) { G.phase = 'home'; Engine.setWorld('sim'); Engine.flightAt(+rest.slice(1)); }
  else { const p = (STEPS[rest] || STEPS.spawn)(); if (p && p.then) return p.then(() => { frame(); frame(); }); }
  frame(); frame(rest === 'down' ? 0.9 : 0); frame();
};
/** Draw calls and triangles per quality level: whole frame, and yard + sky alone (stand-in figures hidden). */
function measure() {
  const out = {};
  for (const q of [0, 1, 2]) {
    setQuality(q); STEPS.spawn(); frame(); frame();
    const all = Engine.stats();
    for (const f of figures) f.visible = false;
    frame();
    const yard = Engine.stats();
    for (const f of figures) f.visible = true;
    out['q' + q] = { yardCalls: yard.calls, yardTriangles: yard.triangles, yardLines: yard.lines, withFigures: [all.calls, all.triangles], pixelRatio: yard.pixelRatio };
  }
  ctx.query = query; bus.emit('cfg', { key: 'quality', value: G.cfg.quality });
  return out;
}
window.__info = () => {
  const probe = (x, z) => (Arena3D.lightAt ? Arena3D.lightAt(x, z, [0, 0, 0]).map((v) => +v.toFixed(2)) : null);
  return {
    stats: R ? Engine.stats() : null, errors, arena: Arena3D.info ? Arena3D.info() : null, view: [View.w, View.h], baseQ,
    restored, lightAt: { westPool: probe(-25.4, -7), centre: probe(0, 0), darkSpot: probe(-20, 14) },
    perQuality: query.get('measure') ? measure() : 'add --query measure=1',
  };
};
window.__demo = { G, R, Engine, Arena3D, ctx, frame };
STEPS.spawn(); frame(); frame();
loop();
window.__ready = true;
