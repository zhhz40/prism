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
if (query.get('arm')) Viewmodel._dbg.holdArm = query.get('arm').split('_').map(Number);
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
  if (G.world === 'ar') {
    // test material stays where it is: the page only points at it (served by tools/serve.cjs), nothing is bundled
    document.body.style.background = query.get('bg') === 'room' ? '#000 url(/.tmp/clips/room.jpg) center / cover no-repeat' : 'linear-gradient(115deg,#d9d2c4 0%,#9fb6c8 45%,#7c8f6a 100%)';
    dom.cam.style.background = 'transparent';
  }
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
/** ?pose=px,py,pz,rx,ry,rz pins the rig (staging trials). */
function tryPose() {
  Viewmodel._dbg.pose = null;
  if (!query.has('pose')) return;
  const a = query.get('pose').split(',').map(Number);
  Viewmodel._dbg.pose = { p: a.slice(0, 3), r: a.slice(3, 6) }; run(0.05);
}
const POSES = {
  hip(w) { reset(w, query.get('spot'), query.get('world')); tryPose(); },
  pool(w) { reset(w, 'pool'); },
  lane(w) { reset(w, 'lane'); },
  fire(w) {
    reset(w, query.get('spot') || 'open', query.get('world'));
    const gap = C.WEAPONS[w].gap, shots = C.WEAPONS[w].auto ? 4 : 1;
    for (let i = 0; i < shots; i++) { shoot(w); if (i < shots - 1) run(gap); }
    tick(1 / 60); tick(1 / 60);
  },
  ads(w) { reset(w, query.get('spot'), query.get('world')); G.self.adsOn = true; run(0.6, (t) => { G.self.ads = Math.min(1, t / 0.2); }); },
  reload(w, f) {
    reset(w, query.get('spot'), query.get('world'));
    const dur = C.WEAPONS[w].reload;
    G.self.ammo[w] = 0; run(0.3);
    G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
    bus.emit('reload', { by: 'host', w, dur, mine: true });
    run(dur * +(f || query.get('f') || 0.52));
  },
  /** The frame of the shot itself. */
  shot(w) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); tick(1 / 60); },
  /** The top of the kick. */
  kick(w) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); for (let i = 0; i < 4; i++) tick(1 / 60); },
  ar(w) { reset(w, 'open', 'ar'); },
  arfire(w) { reset(w, 'open', 'ar'); shoot(w); tick(1 / 60); tick(1 / 60); },
};
window.__step = (name) => {
  if (name.startsWith('pose=')) {                       // pose=<weapon>=px_py_pz_rx_ry_rz : a staging trial over the room
    const [, w, nums] = name.split('=');
    reset(w, query.get('spot'), query.get('world') || 'ar');
    const a = nums.split('_').map(Number); Viewmodel._dbg.pose = { p: a.slice(0, 3), r: a.slice(3, 6) }; run(0.05); draw();
    return;
  }
  Viewmodel._dbg.pose = null;
  const [pose, w, x] = name.split('-');
  (POSES[pose] || POSES.hip)(w || 'pulse', x);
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
// ---------- measurements for test/e2e/viewmodel.cjs ----------
let rt = null, buf = null;
/** The weapon layer alone on a small target (RGBA, row 0 at the bottom). hide: part names of the shown blaster left out. */
function grab(hide) {
  const T = R.THREE, r = R.renderer, w = 211, h = Math.max(2, Math.round(w * View.h / View.w));
  if (!rt || rt.width !== w || rt.height !== h) { if (rt) rt.dispose(); rt = new T.WebGLRenderTarget(w, h); rt.texture.encoding = T.sRGBEncoding; buf = new Uint8Array(w * h * 4); }
  const gun = R.viewScene.getObjectByName('vm-' + G.self.weapon), off = [];
  for (const n of hide || []) { const node = gun && gun.getObjectByName(n); if (node && node.visible) { node.visible = false; off.push(node); } }
  const col = new T.Color(), alpha = r.getClearAlpha(); r.getClearColor(col);
  r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(true, true, false); r.render(R.viewScene, R.viewCam);
  r.readRenderTargetPixels(rt, 0, 0, w, h, buf); r.setRenderTarget(null); r.setClearColor(col, alpha);
  for (const node of off) node.visible = true;
  return { w, h, px: buf.slice() };
}
const FLASH = ['flashA', 'flashB'];
/** How the blaster sits in the picture: fractions of the picture's width and height, measured on what is drawn. */
function stage() {
  const all = grab(FLASH), { w, h } = all, a = all.px, noL = grab(['handL', ...FLASH]).px, noR = grab(['handR', ...FLASH]).px, bare = grab(['handL', 'handR', ...FLASH]).px;
  let n = 0, x0 = w, x1 = -1, g0 = w, g1 = -1, top = 0, clear = 9, L = 0, Rn = 0, zone = 0, zoneN = 0, low = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, fx = (x + 0.5) / w, fy = 1 - (y + 0.5) / h, solid = a[i + 3] > 150;
    const diff = (b) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 12;
    if (diff(noL)) L++; if (diff(noR)) Rn++;
    const inZone = Math.abs(fx - 0.5) < 0.15 && fy > 0.15 && fy < 0.62;
    if (inZone) zoneN++;
    if (bare[i + 3] > 150) { if (x < g0) g0 = x; if (x > g1) g1 = x; }
    if (!solid) continue;
    n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (1 - fy > top) top = 1 - fy;
    if (inZone) zone++; if (fy > 0.9) low++;
    clear = Math.min(clear, Math.hypot((fx - 0.5) * w / h, fy - 0.5));
  }
  const c = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4, r3 = (v) => Math.round(v * 1000) / 1000;
  return { area: r3(n / (w * h)), x0: r3(x0 / w), x1: r3((x1 + 1) / w), gun: [r3(g0 / w), r3((g1 + 1) / w)], top: r3(1 - top), clear: r3(clear), centre: a[c + 3], handL: r3(L / (w * h)), handR: r3(Rn / (w * h)), zone: r3(zone / Math.max(1, zoneN)) };
}
/** Mean brightness (0..255) of the pixels that part `name` owns in the picture, flash cards left out. */
function owned(name) {
  const a = grab(FLASH).px, b = grab([name, ...FLASH]).px, list = [];
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 12) list.push(i);
  return list;
}
function brightness(list) {
  const a = grab(FLASH).px; let sum = 0;
  for (const i of list) sum += 0.3 * a[i] + 0.6 * a[i + 1] + 0.1 * a[i + 2];
  return list.length ? sum / list.length : 0;
}
function startReload(w, dur) {
  dur = dur || C.gunAt(w, 1).reload;
  G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
  bus.emit('reload', { by: 'host', w, dur, mine: true });
  return dur;
}
window.__demo = {
  G, bus, C, U, View, R, Engine, Viewmodel, tick, run, draw, reset, shoot, startReload, stage, owned, brightness, grab,
  probe: () => Viewmodel._dbg.probe(), get clock() { return clock; }, set clock(v) { clock = v; }, errors,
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
