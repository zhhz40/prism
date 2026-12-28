// Fx demo: photographs effects mid-life with a fake clock (SPEC 1.2).
//   node tools/shot.cjs demo/fx.demo.js --steps fp_pulse,side,boom_nade_150 --w 844 --h 390
// Step names: see STEPS below. A suffix after '@' is ignored (lets one run keep shots of several sizes apart).
import { Fx } from '../src/render/fx.js';
import { G, resetSelf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, loadProfile } from '../src/core/store.js';
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';

const { DEG } = U;
const $ = (id) => document.getElementById(id);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const query = new URLSearchParams(window.location.search);
const rng = U.makeRng(77);

// ---------------------------------------------------------------------------------------------------------------
// Minimal engine: renderer on #gl, scene, camera, world group, weapon layer, standard lighting (SPEC 6.7)
// ---------------------------------------------------------------------------------------------------------------
View.init(dom.stage);
G.test = true; G.profile = loadProfile(); G.cfg = G.profile.cfg; G.cfg.controls = 'pro'; G.world = 'sim'; G.phase = 'play'; G.role = 'solo'; G.meId = 'host';      // the Pro screen: this page shows everything Fx can draw, hit numbers too (the simple screen has none, SPEC 13.18)
G.set.mode = 'ffa';
resetSelf(['pulse', 'scatter']);

const renderer = new THREE.WebGLRenderer({ canvas: dom.gl, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, +new URLSearchParams(location.search).get("pr") || 1));
renderer.setSize(View.w, View.h, false);
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.autoClear = false;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const FOG = new THREE.FogExp2(0x2b2540, 0.011);
scene.fog = FOG;
const camera = new THREE.PerspectiveCamera(62, View.w / View.h, 0.08, 600);
camera.rotation.order = 'YXZ';
const world = new THREE.Group();
scene.add(world, camera);
scene.add(new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8));
const key = new THREE.DirectionalLight(0xffd9a8, 1.15);
key.position.set(-30, 42, -26);
scene.add(key);
const viewScene = new THREE.Scene(), viewCam = new THREE.PerspectiveCamera(50, View.w / View.h, 0.01, 10);
viewScene.add(new THREE.HemisphereLight(0x8f9fc8, 0x3a2f28, 0.9));
const vkey = new THREE.DirectionalLight(0xffe2c0, 1.1); vkey.position.set(-1, 2, 1); viewScene.add(vkey);

let shakeLog = [];
const R = {
  THREE, renderer, scene, camera, world, viewScene, viewCam, quality: 2, isAR: false, env: null,
  shake(a) { shakeLog.push(+a.toFixed(3)); },
  toScreen(x, y, z, out) { return out; },
  muzzle: null,
};

// ---------------------------------------------------------------------------------------------------------------
// A rough Foundry Yard built from ARENA.boxes so scale, cover and Arena.ray agree with what is drawn
// ---------------------------------------------------------------------------------------------------------------
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
function speckle(g, w, h, n, a) {
  for (let i = 0; i < n; i++) { const v = rng() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2); }
}
const yard = new THREE.Group(), yardBoxes = new THREE.Group();
world.add(yard); yard.add(yardBoxes);
function buildYard() {
  const S = 16;   // px per metre for the ground paint
  const ground = canvasTex(64 * S, 44 * S, (g, w, h) => {
    g.fillStyle = '#1d1f23'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 90000, 0.035);
    const pool = (x, z, r, c) => { const gr = g.createRadialGradient(x * S + w / 2, z * S + h / 2, 0, x * S + w / 2, z * S + h / 2, r * S); gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
    g.globalCompositeOperation = 'lighter';
    [[-23, -14, 13], [23, 14, 13], [0, 0, 12], [-12, 12, 10], [12, -12, 10], [-27, 4, 11], [27, -4, 11], [-20, -5, 10]].forEach(([x, z, r]) => pool(x, z, r, 'rgba(255,160,80,0.075)'));
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = 'rgba(233,238,228,0.32)'; g.lineWidth = 2.5;
    g.strokeRect(2, 2, w - 4, h - 4);
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 5 * S, 0, 7); g.stroke();
    g.setLineDash([S * 1.5, S]); g.strokeStyle = 'rgba(233,238,228,0.18)';
    for (const z of [-11, 11]) { g.beginPath(); g.moveTo(0, h / 2 + z * S); g.lineTo(w, h / 2 + z * S); g.stroke(); }
    g.setLineDash([]);
    g.strokeStyle = 'rgba(255,122,46,0.45)'; g.strokeRect(1 * S, 4 * S, 4 * S, 36 * S);
    g.strokeStyle = 'rgba(60,200,255,0.45)'; g.strokeRect(w - 5 * S, 4 * S, 4 * S, 36 * S);
  });
  const gm = new THREE.Mesh(new THREE.PlaneGeometry(64, 44), new THREE.MeshStandardMaterial({ map: ground, roughness: 0.5, metalness: 0.08 }));
  gm.rotation.x = -Math.PI / 2; yard.add(gm);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.85 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02; yard.add(apron);
  const tex = {
    container: (hue) => canvasTex(256, 128, (g, w, h) => {
      g.fillStyle = hue; g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, 0, 5, h); g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(x + 8, 0, 3, h); }
      speckle(g, w, h, 1500, 0.06);
    }),
    concrete: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#414442'; g.fillRect(0, 0, w, h); speckle(g, w, h, 3000, 0.05); }),
    plywood: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#8a6c44'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 5) { g.fillStyle = `rgba(60,35,15,${0.05 + rng() * 0.12})`; g.fillRect(0, y, w, 2); } }),
    crate: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#4f4230'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2d241a'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.stroke(); }),
  };
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const mats = { concrete: std({ map: tex.concrete, roughness: 0.9 }), plywood: std({ map: tex.plywood, roughness: 0.8 }), sandbag: std({ color: 0x38321f, roughness: 1 }),
    crate: std({ map: tex.crate, roughness: 0.85 }), tower: std({ color: 0x2c3035, roughness: 0.5, metalness: 0.6 }) };
  const hues = ['#6e3226', '#27495e', '#55602f', '#5e4725'];
  const boxes = Arena.ARENA.boxes.concat([
    { x: 0, z: -22.25, w: 65, d: 0.5, h: 4, kind: 'wall' }, { x: 0, z: 22.25, w: 65, d: 0.5, h: 4, kind: 'wall' },
    { x: -32.25, z: 0, w: 0.5, d: 45, h: 4, kind: 'wall' }, { x: 32.25, z: 0, w: 0.5, d: 45, h: 4, kind: 'wall' }]);
  boxes.forEach((b, i) => {
    const mat = b.kind === 'container' ? std({ map: tex.container(hues[i % hues.length]), roughness: 0.6, metalness: 0.35 }) : b.kind === 'barrier' || b.kind === 'wall' ? mats.concrete : mats[b.kind] || mats.concrete;
    const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mat);
    m.position.set(b.x, b.h / 2, b.z); yardBoxes.add(m);
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, toneMapped: false, map: canvasTex(16, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#0b0d20'); gr.addColorStop(0.34, '#1a1938'); gr.addColorStop(0.455, '#3d2a48'); gr.addColorStop(0.492, '#a85a36'); gr.addColorStop(0.505, '#31222e'); gr.addColorStop(1, '#101014');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }) }));
  yard.add(sky);
}

// Stand-in drones: same proportions as the hit volumes (BODY_R / BODY_H / HEAD_Y).
const dummies = new Map();
function makeDummy(colour) {
  const g = new THREE.Group(), dark = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.55, metalness: 0.5 });
  const trim = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5, metalness: 0.3, emissive: colour, emissiveIntensity: 0.35 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.CylinderGeometry(0.2, 0.26, 0.62, 12), dark, 0, 1.13, 0);
  add(new THREE.CylinderGeometry(0.25, 0.2, 0.24, 12), trim, 0, 0.72, 0);
  add(new THREE.SphereGeometry(0.2, 16, 12), dark, 0, 1.64, 0);
  add(new THREE.BoxGeometry(0.26, 0.07, 0.06), new THREE.MeshBasicMaterial({ color: colour }), 0, 1.66, -0.19);
  add(new THREE.CylinderGeometry(0.085, 0.07, 0.72, 8), dark, -0.13, 0.36, 0);
  add(new THREE.CylinderGeometry(0.085, 0.07, 0.72, 8), dark, 0.13, 0.36, 0);
  add(new THREE.BoxGeometry(0.1, 0.12, 0.62), dark, 0.16, 1.34, -0.34);
  add(new THREE.BoxGeometry(0.62, 0.14, 0.2), dark, 0, 1.36, -0.04);
  return g;
}
function addPlayer(id, x, z, yaw, team, bot = 2) {
  const foe = true, colour = team ? C.TEAM[team].int : C.HOSTILE.int;
  const p = { id, name: id, team, bot, skin: 'stock', w: 'pulse', x, z, yaw, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false,
    energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, rx: x, rz: z, ryaw: yaw, rpitch: 0, speed: 0, isMe: false, foe, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9 };
  G.players.set(id, p);
  const m = makeDummy(colour); m.position.set(x, 0, z); m.rotation.y = -yaw * DEG; world.add(m); dummies.set(id, m);
  return p;
}
function clearPlayers() { for (const m of dummies.values()) world.remove(m); dummies.clear(); G.players.clear(); G.ents.turrets = []; for (const m of props) world.remove(m); props.length = 0; }
/** Stand-in for Actors.muzzle(id, out): the front of the dummy's gun box, arena space. */
const fakeActors = {
  muzzle(id, out) {
    const p = G.players.get(id); if (!p || !p.alive) return false;
    const a = -p.yaw * DEG, lx = 0.16, lz = -0.66, c = Math.cos(a), sn = Math.sin(a);
    out.x = p.x + lx * c + lz * sn; out.y = 1.34; out.z = p.z - lx * sn + lz * c;
    return true;
  },
};
// Stand-ins for what Props draws (turret, supply crate): only there to give the effects something to land on.
const props = [];
function addTurret(id, x, z, yaw, team) {
  const g = new THREE.Group(), dark = new THREE.MeshStandardMaterial({ color: 0x30353b, roughness: 0.5, metalness: 0.6 }), col = team ? C.TEAM[team].int : C.HOSTILE.int;
  for (let i = 0; i < 3; i++) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.72, 6), dark), a = i * 2.094; leg.position.set(Math.sin(a) * 0.22, 0.3, Math.cos(a) * 0.22); leg.rotation.set(Math.cos(a) * 0.6, 0, -Math.sin(a) * 0.6); g.add(leg); }
  const head = new THREE.Group(); head.position.y = 0.78; head.rotation.y = -yaw * DEG; g.add(head);
  const add = (geo, mat, x2, y2, z2, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x2, y2, z2); m.rotation.x = rx; head.add(m); };
  add(new THREE.BoxGeometry(0.34, 0.26, 0.42), dark, 0, 0, 0);
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 8), dark, -0.08, 0.02, -0.42, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 8), dark, 0.08, 0.02, -0.42, Math.PI / 2);
  add(new THREE.BoxGeometry(0.3, 0.04, 0.04), new THREE.MeshBasicMaterial({ color: col }), 0, 0.15, -0.18);
  g.position.set(x, 0, z); world.add(g); props.push(g);
  G.ents.turrets.push({ id, owner: 'b1', team, x, z, yaw, hp: 60 });
}
function addCrate(x, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), new THREE.MeshStandardMaterial({ color: 0x4a5a3a, roughness: 0.7, metalness: 0.2 }));
  m.position.set(x, 0.35, z); m.rotation.y = 0.4; world.add(m); props.push(m);
}

// First-person blaster stand-in + R.muzzle the way the Viewmodel will provide it.
const gun = new THREE.Group();
(function buildGun() {
  const body = new THREE.MeshStandardMaterial({ color: 0x2a2e29, roughness: 0.42, metalness: 0.65 }), dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7, metalness: 0.3 });
  const hot = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
  const add = (w, h, d, x, y, z, m = body, rx = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.rotation.x = rx; gun.add(b); };
  add(0.052, 0.07, 0.34, 0, 0, 0);                       // receiver
  add(0.044, 0.05, 0.26, 0, -0.004, -0.29, dark);        // handguard
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.2, 10), body); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.006, -0.5); gun.add(barrel);
  add(0.04, 0.12, 0.055, 0, -0.085, 0.09, dark, 0.3);    // grip
  add(0.036, 0.09, 0.05, 0, -0.075, -0.1, dark, -0.12);  // cell
  add(0.054, 0.009, 0.2, 0, 0.027, -0.06, hot);          // glow strip
  add(0.014, 0.03, 0.014, 0, 0.05, -0.38, dark);         // front sight
  add(0.03, 0.026, 0.05, 0, 0.048, 0.06, dark);          // rear sight
  gun.position.set(0.17, -0.155, -0.46); gun.rotation.set(0.03, 0.1, 0);
  viewScene.add(gun);
})();
const MUZZLE_VIEW = new THREE.Vector3(0.11, -0.138, -1.05);
function viewmodelMuzzle(out) {
  const k = Math.tan(camera.fov * DEG / 2) / Math.tan(viewCam.fov * DEG / 2);
  out.set(MUZZLE_VIEW.x * k, MUZZLE_VIEW.y * k, MUZZLE_VIEW.z);
  camera.updateMatrixWorld();
  return out.applyMatrix4(camera.matrixWorld);
}

// Bright fake camera image for the AR variant.
const fakeCam = document.createElement('canvas');
fakeCam.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:none';
dom.stage.insertBefore(fakeCam, dom.gl);
function paintFakeCamera() {
  const w = fakeCam.width = View.w, h = fakeCam.height = View.h, g = fakeCam.getContext('2d'), hz = h * 0.47;
  let gr = g.createLinearGradient(0, 0, 0, hz); gr.addColorStop(0, '#8fc4ee'); gr.addColorStop(1, '#eef4f6'); g.fillStyle = gr; g.fillRect(0, 0, w, hz);
  gr = g.createLinearGradient(0, hz, 0, h); gr.addColorStop(0, '#cfcabd'); gr.addColorStop(1, '#e9e4d6'); g.fillStyle = gr; g.fillRect(0, hz, w, h - hz);
  const r2 = U.makeRng(5);
  for (let i = 0; i < 9; i++) { const bw = w * (0.06 + r2() * 0.1), bh = h * (0.1 + r2() * 0.26), x = i * w / 8.5 - 20; g.fillStyle = ['#d8d2c4', '#c9c0ae', '#e6e1d6', '#b9b2a2'][i % 4]; g.fillRect(x, hz - bh, bw, bh); g.fillStyle = 'rgba(90,110,130,0.5)'; for (let y = hz - bh + 8; y < hz - 10; y += 14) for (let xx = x + 6; xx < x + bw - 8; xx += 12) g.fillRect(xx, y, 6, 8); }
  for (let i = 0; i < 7; i++) { const x = r2() * w, r = h * (0.05 + r2() * 0.06); g.fillStyle = ['#7fa35a', '#93b56a', '#6f9650'][i % 3]; g.beginPath(); g.arc(x, hz - r * 0.6, r, 0, 7); g.fill(); g.fillStyle = '#6a5a44'; g.fillRect(x - 3, hz - r * 0.3, 6, r * 0.5); }
  g.strokeStyle = 'rgba(150,145,130,0.55)'; g.lineWidth = 2;
  for (let i = -8; i <= 8; i++) { g.beginPath(); g.moveTo(w / 2 + i * w * 0.03, hz); g.lineTo(w / 2 + i * w * 0.32, h); g.stroke(); }
  for (let k = 1; k < 7; k++) { const y = hz + (h - hz) * Math.pow(k / 7, 1.8); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  gr = g.createRadialGradient(w * 0.78, h * 0.1, 0, w * 0.78, h * 0.1, h * 0.5); gr.addColorStop(0, 'rgba(255,255,240,0.95)'); gr.addColorStop(1, 'rgba(255,255,240,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
}

// ---------------------------------------------------------------------------------------------------------------
// Fake clock, camera, a tiny "client" that ray-casts shots, render + stats
// ---------------------------------------------------------------------------------------------------------------
let now = 10, atlasMs = 0, stepName = '', stepNote = '';
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods: { Actors: fakeActors }, query, R };
function tick(seconds) { const n = Math.max(1, Math.round(seconds * 60)); for (let i = 0; i < n; i++) { now += 1 / 60; G.now = now; G.dt = 1 / 60; Fx.update(1 / 60, now); } }
function place(x, z, yaw, pitch = 0, y = C.EYE, fov = 62) {
  G.self.x = x; G.self.z = z; G.self.yaw = yaw; G.self.pitch = pitch;
  camera.position.set(x, y, z); camera.rotation.y = -yaw * DEG; camera.rotation.x = pitch * DEG; camera.rotation.z = 0;
  camera.fov = fov; camera.aspect = View.w / View.h; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  viewCam.aspect = View.w / View.h; viewCam.updateProjectionMatrix();
}
/** Spectator camera: G.self stays where it is. */
function watch(px, py, pz, tx, ty, tz, fov = 62) {
  camera.position.set(px, py, pz); camera.fov = fov; camera.aspect = View.w / View.h; camera.updateProjectionMatrix();
  const a = U.anglesFrom(tx - px, ty - py, tz - pz);
  camera.rotation.y = -a.yaw * DEG; camera.rotation.x = a.pitch * DEG; camera.rotation.z = 0; camera.updateMatrixWorld(true);
}
function raySphere(o, d, cx, cy, cz, r) {
  const mx = o[0] - cx, my = o[1] - cy, mz = o[2] - cz, b = mx * d[0] + my * d[1] + mz * d[2], c = mx * mx + my * my + mz * mz - r * r, disc = b * b - c;
  if (disc < 0) return Infinity; const t = -b - Math.sqrt(disc); return t > 0 ? t : Infinity;
}
function rayBody(o, d, cx, cz) {
  const mx = o[0] - cx, mz = o[2] - cz, a = d[0] * d[0] + d[2] * d[2]; if (a < 1e-9) return Infinity;
  const b = mx * d[0] + mz * d[2], c = mx * mx + mz * mz - C.BODY_R * C.BODY_R, disc = b * b - a * c; if (disc < 0) return Infinity;
  const t = (-b - Math.sqrt(disc)) / a, y = o[1] + d[1] * t; return t > 0 && y >= 0 && y <= C.BODY_H ? t : Infinity;
}
/** One trigger pull: emits the bus 'shot' events a Client would. Returns the hits. */
function fire(by, w, yaw, pitch, opts = {}) {
  const mine = by === G.meId, p = mine ? G.self : G.players.get(by), wd = C.WEAPONS[w], hits = [];
  const o = [p.x, C.EYE, p.z];
  for (let i = 0; i < wd.pellets; i++) {
    const sp = opts.spread != null ? opts.spread : wd.pellets > 1 ? wd.spreadHip : 0;
    const d = U.dirFrom(yaw + (rng() * 2 - 1) * sp, pitch + (rng() * 2 - 1) * sp * 0.7);
    let len = wd.range, hit = null;
    const h = Arena.ray(G.world, o[0], o[1], o[2], d[0], d[1], d[2], wd.range);
    if (h.kind !== 'none') { len = h.t; hit = { kind: 'world', id: null, zone: null, p: [o[0] + d[0] * h.t, o[1] + d[1] * h.t, o[2] + d[2] * h.t], n: [h.nx, h.ny, h.nz] }; }
    for (const q of G.players.values()) {
      if (q.id === by || !q.alive) continue;
      const th = raySphere(o, d, q.rx, C.HEAD_Y, q.rz, C.HEAD_R), tb = rayBody(o, d, q.rx, q.rz), t = Math.min(th, tb);
      if (t < len) { len = t; hit = { kind: 'player', id: q.id, zone: th <= tb ? 'head' : 'body', p: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], n: [-d[0], -d[1], -d[2]] }; }
    }
    for (const t of G.ents.turrets) { const tt = raySphere(o, d, t.x, 0.7, t.z, 0.5); if (tt < len) { len = tt; hit = { kind: 'turret', id: t.id, zone: 'body', p: [o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt], n: [-d[0], -d[1], -d[2]] }; } }
    if (opts.noHit && !mine) hit = hit && hit.kind === 'world' ? null : hit;
    bus.emit('shot', { by, w, o, d, len, pellet: i, mine, hit });
    if (hit) hits.push(hit);
  }
  return hits;
}
function confirm(to, dmg, head, kill) {
  bus.emit('hitconfirm', { to, zone: head ? 'head' : 'body', dmg, kill, head });
  bus.emit('damage', { to, by: G.meId, amt: dmg, src: 'pulse', zone: head ? 'head' : 'body', hp: 50, absorbed: 0, me: false, mine: true, fromYaw: 0 });
  if (kill) bus.emit('kill', { by: G.meId, to, src: 'pulse', head, streak: 1, assists: [], first: false, mine: true, me: false, byName: 'You', toName: to });
}

const label = document.createElement('div');
label.style.cssText = 'position:absolute;left:10px;top:8px;font:600 13px var(--mono);color:#e9eee4;text-shadow:0 1px 2px #000,0 0 6px #000;letter-spacing:.04em;white-space:pre;pointer-events:none';
dom.stage.appendChild(label);
const last = { calls: 0, triangles: 0, baseCalls: 0, baseTriangles: 0 };
let fpGun = false;
function render() {
  const ar = R.isAR;
  renderer.setClearColor(0x000000, ar ? 0 : 1);
  const fxObjs = world.children.filter((o) => /^fx-/.test(o.name)), vis = fxObjs.map((o) => o.visible);
  // pass 1 (not shown): everything except Fx, to separate its cost
  fxObjs.forEach((o) => { o.visible = false; });
  renderer.info.reset(); renderer.clear(); renderer.render(scene, camera);
  last.baseCalls = renderer.info.render.calls; last.baseTriangles = renderer.info.render.triangles;
  fxObjs.forEach((o, i) => { o.visible = vis[i]; });
  renderer.info.reset(); renderer.clear(); renderer.render(scene, camera);
  last.calls = renderer.info.render.calls; last.triangles = renderer.info.render.triangles;
  if (fpGun) { renderer.clearDepth(); renderer.render(viewScene, viewCam); }
  label.textContent = stepName + (stepNote ? '   ' + stepNote : '');
}
/** ar: camera AR look. studio: the bare ground of the yard without boxes (clean comparisons). */
function setWorld(ar, studio) {
  R.isAR = ar; G.world = ar || studio ? 'ar' : 'sim';
  yard.visible = !ar; yardBoxes.visible = !studio; scene.fog = ar ? null : FOG;
  fakeCam.style.display = ar ? 'block' : 'none';
  if (ar) paintFakeCamera();
}
function reset(opts = {}) {
  setWorld(!!opts.ar, !!opts.studio); R.quality = opts.q == null ? 2 : opts.q; R.muzzle = null; fpGun = false; shakeLog = [];
  clearPlayers(); Fx.clear(); stepNote = '';
  G.paused = false; ctx.mods.Actors = opts.noActors ? null : fakeActors;
  tick(1 / 60);
}

// ---------------------------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------------------------
/** yaw / pitch that aim from an eye at (x, EYE, z) to a point. */
function aim(x, z, tx, ty, tz) { const a = U.anglesFrom(tx - x, ty - C.EYE, tz - z); return [a.yaw, a.pitch]; }
const FP = { x: -28, z: -6.1 };                       // looks east down a clear lane to the concrete wall at x = -14.2
function fpSetup(opts) {
  reset(opts);
  place(FP.x, FP.z, 90, -1.5);
  fpGun = true; R.muzzle = opts && opts.noMuzzle ? null : viewmodelMuzzle;
}
function firstPerson(w, t, opts = {}) {
  fpSetup(opts);
  const p = addPlayer('b1', -17.4, -6.5, 270, 0);
  G.self.weapon = w;
  const [yaw, pitch] = opts.miss ? aim(FP.x, FP.z, -14.2, 1.5, -5.2) : aim(FP.x, FP.z, p.x, 1.2, p.z);
  fire('host', w, yaw, pitch);
  tick(t);
  stepNote = `${C.WEAPONS[w].name}  t=${Math.round(t * 1000)} ms`;
}
function sideView(t) {
  reset();
  place(-24.5, -6.5, 180, 0);
  // four lanes running east to west, seen from above the north side: shots travel left to right
  [['pulse', 6.6], ['scatter', 4.6], ['longshot', 2.6], ['volt', 0.6]].forEach(([w, z], i) => {
    const p = addPlayer('s' + i, -19, z, 270, 1); p.w = w;
    addPlayer('t' + i, -30, z, 90, 2);
    fire('s' + i, w, 270, -0.8, { spread: w === 'scatter' ? C.WEAPONS.scatter.spreadHip : 0 });
  });
  tick(t);
  watch(-24.5, 5.2, -6.2, -24.5, 1.1, 3.6, 62);
  stepNote = `far to near: pulse / scatter / longshot / volt   t=${Math.round(t * 1000)} ms`;
}
function worldImpacts() {
  reset();
  place(-9.6, -9.2, 75, -3);
  // hits on the plywood wall (x = -5.15) and on the ground in front of it, oldest on the left
  const ages = [1.6, 0.6, 0.3, 0.14, 0.06, 0.02], ws = ['pulse', 'volt', 'longshot', 'pulse', 'scatter', 'pulse'];
  ages.forEach((age, i) => {
    const z = -12 + i * 0.62;
    let [yaw, pitch] = aim(G.self.x, G.self.z, -5.15, 1.25 + (i % 2) * 0.35, z);
    fire('host', ws[i], yaw, pitch, { spread: ws[i] === 'scatter' ? 2.2 : 0 });
    [yaw, pitch] = aim(G.self.x, G.self.z, -6.6, 0, z + 0.2);
    if (i % 2 === 0) fire('host', ws[i], yaw, pitch, { spread: 0 });
    tick(i < ages.length - 1 ? age - ages[i + 1] : age);
  });
  watch(-8.9, 1.5, -9.3, -5.2, 0.95, -10.5, 56);
  stepNote = 'wall + ground hits: 1.6 s old (left) to 20 ms (right)';
}
function playerHits(opts = {}) {
  fpSetup(opts);
  const a = addPlayer('b1', -21.6, -7.3, 270, 0), b = addPlayer('b2', -21.2, -4.9, 270, 0);
  const hit = (p, w, head, dmg, kill) => {
    const [yaw, pitch] = aim(G.self.x, G.self.z, p.x, head ? C.HEAD_Y : 1.12, p.z);
    fire('host', w, yaw, pitch); confirm(p.id, dmg, head, kill);
  };
  hit(a, 'pulse', false, 11, false);
  tick(0.07);
  hit(b, 'longshot', true, 140, opts.kill);
  tick(opts.t == null ? 0.07 : opts.t);
  stepNote = opts.kill ? 'body hit (white) + head tag (red)' : 'body hit 11 (white), head hit 140 (yellow)';
}
function numbersFar() {
  reset({ studio: true });
  place(-30, 0, 90, 0);
  [6, 14, 26, 40].forEach((dist, i) => {
    const p = addPlayer('n' + i, -30 + dist, (i - 1.5) * (0.5 + dist * 0.16), 270, 0);
    bus.emit('hitconfirm', { to: p.id, zone: i === 1 ? 'head' : 'body', dmg: [11, 18, 70, 140][i], kill: i === 3, head: i === 1 || i === 3 });
  });
  tick(0.2);
  stepNote = 'numbers at 6 m, 14 m (head), 26 m, 40 m (tag)';
}
function numbersStack() {
  fpSetup();
  const p = addPlayer('b1', -22.2, -7.3, 270, 0), q = addPlayer('b2', -21.8, -5.2, 270, 0);
  // 0.72 s of fire: Volt on the left drone (80 ms apart: one running total), Pulse on the right one (150 ms apart: a stack)
  for (let f = 0; f < 43; f++) {
    const t = f / 60;
    if (f % 5 === 0) {
      const [yaw, pitch] = aim(G.self.x, G.self.z, p.x, 1.05 + (rng() - 0.5) * 0.4, p.z + (rng() - 0.5) * 0.25);
      fire('host', 'volt', yaw, pitch); confirm(p.id, 7, f === 20, false);
    }
    if (f % 9 === 0) {
      const head = f === 27, [yaw, pitch] = aim(G.self.x, G.self.z, q.x, head ? C.HEAD_Y : 1.1 + (rng() - 0.5) * 0.3, q.z + (rng() - 0.5) * 0.2);
      fire('host', 'pulse', yaw, pitch); confirm(q.id, head ? 18 : 11, head, false);
    }
    tick(1 / 60);
  }
  stepNote = 'left: Volt hits 80 ms apart tick up one total; right: Pulse hits 150 ms apart stack upwards';
}
function killShot(t) {
  fpSetup();
  const p = addPlayer('b1', -20.4, -6.6, 270, 0); addPlayer('b2', -17, -8.2, 300, 0);
  const [yaw, pitch] = aim(G.self.x, G.self.z, p.x, 1.2, p.z);
  fire('host', 'pulse', yaw, pitch); tick(0.05); confirm(p.id, 22, false, true); p.alive = false; dummies.get('b1').visible = false;
  tick(t);
  stepNote = `tag burst  t=${Math.round(t * 1000)} ms`;
}
function boom(kind, t, opts = {}) {
  reset(opts);
  const bx = opts.ar ? 0.5 : -19.8, bz = opts.ar ? -9 : -6.7;
  if (opts.ar) place(0, 0, 0, 3); else place(-29.4, -7.4, U.bearing(-29.4, -7.4, bx, bz), 5);
  addPlayer('b1', bx + 2.9, bz - 1.9, 250, 0); addPlayer('b2', bx - 1.6, bz + 1.6, 300, 0);
  const g = C.GADGETS[kind], r = kind === 'turret' ? 2 : (g && g.radius) || 2.6;   // the host sends r 2 with a turret's blast
  if (kind === 'turret') G.ents.turrets = [{ id: 't1', owner: 'b1', team: 0, x: bx, z: bz, yaw: 0, hp: 0 }];
  bus.emit('boom', { kind, p: [bx, kind === 'turret' ? 0.7 : kind === 'rocket' ? 0.5 : 0.15, bz], r });
  tick(t);
  stepNote = `${kind}  t=${t.toFixed(2)} s  r=${r} m  shake=${shakeLog[0] || 0}`;
}
function lifecycle(kind) {
  reset({ studio: true });
  place(0, 17, 0, 0);
  const g = C.GADGETS[kind], r = kind === 'turret' ? 2 : (g && g.radius) || 2.6, ages = [1.5, 0.5, 0.15, 0.03];
  ages.forEach((age, i) => {
    bus.emit('boom', { kind, p: [-16.5 + i * 11, kind === 'rocket' ? 0.5 : 0.15, 0], r });
    addPlayer('m' + i, -16.5 + i * 11 + 3.2, 1.5, 180, 0);
    tick(i < ages.length - 1 ? age - ages[i + 1] : age);
  });
  watch(0, 3.6, 19.5, 0, 2.2, 0, 60);
  stepNote = `${kind}: 1.5 s, 0.5 s, 0.15 s, 0.03 s (left to right)`;
}
function others(opts) {
  reset(opts);
  place(-23.2, -4.2, 180, 0);
  const a = addPlayer('b1', -24.6, -7.6, 90, 1), b = addPlayer('b2', -20.6, -8.6, 320, 2), c = addPlayer('b3', -18.6, -6.4, 270, 1);
  a.w = 'pulse'; b.w = 'volt'; c.w = 'scatter';
  fire('b1', 'pulse', 90, 0); fire('b2', 'volt', U.bearing(b.x, b.z, -23.8, -4), 1); fire('b3', 'scatter', 268, -1);
  tick(0.018);
  watch(-23.3, 1.62, -4.3, -22.4, 1.36, -7.6, 60);
  stepNote = `muzzle flashes of other players: Pulse from the side, Volt from the front, Scatter  t=18 ms${opts && opts.noActors ? '  (no Actors.muzzle: estimated gun position)' : ''}`;
}
function spawnAndPickup(t) {
  reset();
  place(-25.5, -2.9, 140, 0);
  const a = addPlayer('b1', -23.6, -7.6, 300, 1), b = addPlayer('b2', -21, -6.4, 300, 2);
  bus.emit('spawn', { id: 'b1', x: a.x, z: a.z, yaw: 300, me: false });
  bus.emit('spawn', { id: 'b2', x: b.x, z: b.z, yaw: 300, me: false });
  bus.emit('drop', { op: 'pick', id: 'd1', kind: 'health', x: -25.2, z: -5.6, by: 'b1', me: false });
  bus.emit('drop', { op: 'pick', id: 'd2', kind: 'energy', x: -23.2, z: -5.0, by: 'b1', me: false });
  bus.emit('drop', { op: 'pick', id: 'd3', kind: 'overcharge', x: -21.2, z: -4.4, by: 'b1', me: false });
  tick(t);
  watch(-25.4, 1.9, -2.2, -22.6, 1.7, -6.6, 62);
  stepNote = `respawn beams (Ember, Frost) + pickup sparkles (health, energy, overcharge)  t=${Math.round(t * 1000)} ms`;
}
function budget(opts = {}) {
  reset(opts);
  place(-30, -3, 90, -2);
  const ids = [];
  for (let i = 0; i < 8; i++) { const p = addPlayer('b' + i, -30.5 + (i % 2) * 1.6, -8.6 + i * 1.3, 90, 1 + (i % 2)); ids.push(p.id); }
  [[-19.5, -7, 'nade', 6.5], [-17.5, 0.2, 'rocket', 4.5], [-23.5, -1, 'strike', 9]].forEach(([x, z, kind, r]) => bus.emit('boom', { kind, p: [x, 0.2, z], r }));
  tick(0.12);
  const ws = ['pulse', 'volt', 'longshot', 'pulse', 'volt', 'pulse'];
  for (let k = 0; k < 30; k++) fire(ids[k % ids.length], ws[k % ws.length], 70 + rng() * 40, rng() * 5 - 1.5);
  tick(0.03);
  watch(-31.2, 3.4, 4.6, -20, 1.2, -4, 66);
  stepNote = `30 tracers + 3 explosions  (q=${R.quality})`;
}
function ambient() {
  reset();
  place(-23, -5, 100, 6);
  tick(2);
  stepNote = 'ambient dust motes + embers (quality 2)';
}
function arShots(t) {
  reset({ ar: true });
  place(0, 0, 0, -2);
  fpGun = true; R.muzzle = viewmodelMuzzle;
  const a = addPlayer('b1', -2.6, -9, 180, 0), b = addPlayer('b2', 3.4, -13, 180, 0), c = addPlayer('b3', 9, -10, 220, 0);
  let [yaw, pitch] = aim(0, 0, a.x, 1.1, a.z); fire('host', 'pulse', yaw, pitch); confirm('b1', 11, false, false);
  tick(0.06);
  [yaw, pitch] = aim(0, 0, b.x, C.HEAD_Y, b.z); fire('host', 'longshot', yaw, pitch); confirm('b2', 140, true, false);
  fire('b3', 'volt', U.bearing(c.x, c.z, 1.5, 0), 0);
  [yaw, pitch] = aim(0, 0, -1.5, 0, -7); fire('host', 'scatter', yaw, pitch);
  tick(t);
  stepNote = `AR over a bright camera image  t=${Math.round(t * 1000)} ms`;
}
function decalFit() {
  reset();
  place(-24.6, -5.4, 10, -8);
  // shots walked across the edges of the sandbag (h 1) and onto the container wall behind me, then a rocket on that wall
  const pts = [[-21.42, 0.95, -3.6], [-21.42, 0.5, -2.2], [-21.3, 1.0, -4.5], [-21.0, 1.0, -1.5], [-20.7, 1.0, -3.2], [-21.44, 0.08, -1.6]];
  pts.forEach(([x, y, z], i) => { const [yaw, pitch] = aim(G.self.x, G.self.z, x, y, z); fire('host', i % 2 ? 'pulse' : 'longshot', yaw, pitch); tick(0.05); });
  bus.emit('boom', { kind: 'rocket', p: [-21.75, 0.6, -2.6], r: 4.5 });
  tick(4.2);
  watch(-24.9, 2.3, -3.4, -21, 0.6, -2.9, 52);
  stepNote = 'decals stay on their face: scorches near box edges, a rocket mark on the side of the sandbags (4 s later)';
}
function turretFx() {
  fpSetup();
  addTurret('t1', -22.3, -7.2, 270, 0);                       // hostile turret I am shooting at
  addTurret('t2', -24.2, -3.9, 120, 1);                       // a turret firing at the drone on the right
  const q = addPlayer('b1', -20.6, -5.2, 270, 0);
  [0.22, 0.09, 0.03].forEach((age, i, all) => {
    const [yaw, pitch] = aim(G.self.x, G.self.z, -22.3 - 0.1, 0.62 + i * 0.12, -7.2 + (i - 1) * 0.16);
    fire('host', 'pulse', yaw, pitch); confirm('t1', 11, false, false);
    if (i === 1) bus.emit('turret', { op: 'fire', id: 't2', to: [q.x, 1.15, q.z], hit: true });
    tick(i < all.length - 1 ? age - all[i + 1] : age);
  });
  stepNote = 'metal sparks on a turret (3 hits: 220, 90, 30 ms old) + splash where a turret bolt lands (Props draws the bolt)';
}
function dropLand(t) {
  reset();
  place(-25.5, -2.9, 140, 0);
  addCrate(-23.4, -6.4); addPlayer('b1', -21.2, -7.4, 300, 1);
  bus.emit('drop', { op: 'land', id: 'd1', kind: 'energy', x: -23.4, z: -6.4 });
  tick(t);
  watch(-25.4, 1.9, -2.2, -23, 0.9, -6.6, 56);
  stepNote = `supply drop lands: dust ring  t=${Math.round(t * 1000)} ms`;
}
function own(kind, t) {
  fpSetup();
  addPlayer('b1', -19.5, -6.4, 270, 0);
  G.players.set('host', { id: 'host', x: G.self.x, z: G.self.z, rx: G.self.x, rz: G.self.z, team: 0, alive: kind === 'spawn', foe: false, isMe: true });
  if (kind === 'spawn') bus.emit('spawn', { id: 'host', x: G.self.x, z: G.self.z, yaw: 90, me: true });
  else bus.emit('kill', { by: 'b1', to: 'host', src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: false, me: true, byName: 'b1', toName: 'You' });
  tick(t);
  stepNote = kind === 'spawn' ? `my own respawn: motes around me, nothing in my face  t=${Math.round(t * 1000)} ms` : `my own tag: a low ring and sparks at my feet  t=${Math.round(t * 1000)} ms`;
}
function boomWall(t) {
  reset();
  place(-27.5, -3.2, 120, -4);
  addPlayer('b1', -22.6, -6.4, 300, 0);
  bus.emit('boom', { kind: 'nade', p: [-22.1, 0.15, -3.6], r: 6.5 });          // beside the sandbags (x -21.45..-20.55, z -4.6..-1.4, h 1)
  bus.emit('boom', { kind: 'rocket', p: [-21, 1.0, -2.2], r: 4.5 });           // on top of them
  tick(t);
  watch(-26.6, 4.2, -1.2, -21.2, 0.6, -3.3, 56);
  stepNote = `nade beside the sandbags + rocket on top of them  t=${t.toFixed(2)} s`;
}
function atlas() {
  reset();
  place(0, 0, 0, 0);
  const a = Fx._debug.atlas(), W = Fx._debug.AW, H = Fx._debug.AH;
  let c = document.getElementById('atlasView');
  if (!c) { c = document.createElement('canvas'); c.id = 'atlasView'; c.style.cssText = 'position:absolute;left:0;top:0;height:100%;background:#000'; dom.stage.appendChild(c); }
  c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = (y * W + x) * 4, d = ((H - 1 - y) * W + x) * 4;     // show it the right way up
    img.data[d] = a.data[s]; img.data[d + 1] = a.data[s + 1]; img.data[d + 2] = a.data[s + 3] * 0.6; img.data[d + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  stepNote = `atlas: red = body, green = hot core, blue = coverage   built in ${atlasMs.toFixed(0)} ms`;
}

// ---- Last Stand (SPEC 13.7): what the client supplies is faked here (boss, hpMax, perk on the records; bus 'perk')
/** A boss dummy at its size, standing where the lane is clear. */
function addBoss(id, x, z, yaw) {
  const b = C.bossOf(id), p = addPlayer(id, x, z, yaw, 0, 3);
  Object.assign(p, { name: b.name.toUpperCase(), wave: true, boss: id, hpMax: b.hp, hp: b.hp });
  const m = dummies.get(id); m.scale.setScalar(b.size);
  m.traverse((o) => { if (o.material && o.material.emissive && o.material.emissiveIntensity > 0) { o.material.color.setHex(b.tint); o.material.emissive.setHex(b.tint); } else if (o.material && o.material.isMeshBasicMaterial) o.material.color.setHex(b.tint); });
  return p;
}
function addPerk(id, x, z) {
  const p = addPlayer('u_' + id, x, z, 0, 0, 1);
  Object.assign(p, { name: C.PERKS[id].name.toUpperCase(), wave: true, perk: id, hp: 1 });
  dummies.get(p.id).visible = false;                         // Actors draws the canister; here only the effects are judged
  return p;
}
/** A boss (left) and an ordinary drone (right) go down in the same frame: the boss's burst has to be the bigger one. */
function bossDown(t, opts = {}) {
  reset(opts);
  const id = opts.id || 'colossus', bx = opts.ar ? -2 : -21.5, bz = opts.ar ? -11 : -8.2;
  if (opts.ar) place(0, 0, 0, 6); else place(-29.6, -5.2, U.bearing(-29.6, -5.2, bx + 1.5, bz + 0.6), 7);
  const boss = addBoss(id, bx, bz, 270), drone = addPlayer('b2', bx + 4.6, bz + (opts.ar ? 0 : 3), 280, 0);
  drone.wave = true;
  confirm(boss.id, 34, false, true); boss.alive = false; boss.hp = 0;
  confirm(drone.id, 22, false, true); drone.alive = false; dummies.get('b2').visible = false;
  if (t > 0.9) dummies.get(id).visible = false;
  tick(t);
  stepNote = `boss down: ${boss.name} (left) beside an ordinary drone (right)  t=${Math.round(t * 1000)} ms`;
}
/** Three upgrade targets 24 degrees apart around me; the middle one is taken. */
function perkFx(op, t, opts = {}) {
  reset(opts);
  const r = opts.r || 3.5, ids = ['medic', 'overclock', 'plating'], me = opts.ar ? [0, 0] : [-27, -6.1], face = opts.ar ? 0 : 90;
  place(me[0], me[1], face, -4);
  const ps = ids.map((id, i) => { const a = (face + (i - 1) * 24) * DEG; return addPerk(id, me[0] + Math.sin(a) * r, me[1] - Math.cos(a) * r); });
  if (op === 'offer') bus.emit('perk', { op: 'offer', ids: ps.map((p) => p.id), id: null, by: null, at: null, mine: false });
  else {
    const p = ps[1];
    for (const q of ps) G.players.delete(q.id);              // all three leave in the same tick (SPEC 13.4)
    bus.emit('perk', { op: 'take', ids: [], id: p.perk, by: G.meId, at: [p.x, 1.1, p.z], mine: true });
  }
  tick(t);
  stepNote = op === 'offer' ? `upgrades appear: a shimmer where each one hangs  t=${Math.round(t * 1000)} ms` : `upgrade taken (${ids[1]}): ring burst in its colour  t=${Math.round(t * 1000)} ms`;
}
function bossNumbers() {
  reset();
  place(-29.6, -5.2, U.bearing(-29.6, -5.2, -22, -7.4), 9);
  const boss = addBoss('tempest', -22, -7.4, 270);
  confirm(boss.id, 24, false, false); tick(0.2); confirm(boss.id, 61, true, false); tick(0.25);
  stepNote = 'numbers on a boss hang beside its shoulder, clear of its head and its card';
}

/** Room distances (SPEC 13.20): two rigs 3.6 m and 6 m ahead; one shot of every blaster on the near one, a Pulse miss past them. */
function shotsRoom(t, opts = {}) {
  reset(opts);
  const me = opts.ar ? [0, 0] : [FP.x, FP.z], face = opts.ar ? 0 : 90, at = (d, off) => { const a = (face + off) * DEG; return [me[0] + Math.sin(a) * d, me[1] - Math.cos(a) * d]; };
  place(me[0], me[1], face, -2);
  fpGun = true; R.muzzle = viewmodelMuzzle;
  const n = at(3.6, -8), f = at(6, 13), a = addPlayer('b1', n[0], n[1], face + 180, 0), b = addPlayer('b2', f[0], f[1], face + 180, 0);
  const w = opts.w || 'pulse';
  let [yaw, pitch] = aim(me[0], me[1], a.x, 1.2, a.z); if (fire('host', w, yaw, pitch, { spread: w === 'scatter' ? 2.2 : 0 }).length) confirm('b1', C.WEAPONS[w].dmg, false, false);
  [yaw, pitch] = aim(me[0], me[1], b.x, C.HEAD_Y, b.z); if (w === 'pulse') fire('host', 'volt', yaw, pitch, { spread: 0 });
  fire('b2', 'pulse', U.bearing(b.x, b.z, me[0] + 0.8, me[1]), -4, { spread: 0, noHit: true });
  tick(t);
  stepNote = `room distances: ${C.WEAPONS[w].name} on the near rig, the far one fires back  t=${Math.round(t * 1000)} ms`;
}
/** A rig going down 7 m away, as it has to read across a yard. */
function droneDown(t, opts = {}) {
  reset(opts);
  const me = opts.ar ? [0, 0] : [FP.x, FP.z], face = opts.ar ? 0 : 90, a = (face + 4) * DEG, d = opts.d || 7;
  place(me[0], me[1], face, -1);
  const p = addPlayer('b1', me[0] + Math.sin(a) * d, me[1] - Math.cos(a) * d, face + 180, 0);
  confirm(p.id, 22, false, true); p.alive = false; dummies.get('b1').visible = false;
  tick(t);
  stepNote = `a rig goes down ${d} m away  t=${Math.round(t * 1000)} ms`;
}
/** A boss arrives 7 m away, an ordinary rig beside it for scale. */
function bossIn(t, opts = {}) {
  reset(opts);
  const me = opts.ar ? [0, 0] : [FP.x, FP.z], face = opts.ar ? 0 : 90, at = (d, off) => { const a = (face + off) * DEG; return [me[0] + Math.sin(a) * d, me[1] - Math.cos(a) * d]; };
  place(me[0], me[1], face, 3);
  const bp = at(7, -6), dp = at(7, 22), boss = addBoss(opts.id || 'mauler', bp[0], bp[1], face + 180), drone = addPlayer('b2', dp[0], dp[1], face + 180, 0);
  for (const p of [boss, drone]) bus.emit('spawn', { id: p.id, x: p.x, z: p.z, yaw: p.yaw, me: false });
  tick(t);
  stepNote = `a boss arrives (left), a rig beside it (right)  t=${Math.round(t * 1000)} ms`;
}

const STEPS = {
  shots_room: () => shotsRoom(0.034), shots_room_late: () => shotsRoom(0.1), shots_room_q0: () => shotsRoom(0.034, { q: 0 }), ar_shots_room: () => shotsRoom(0.034, { ar: true }),
  shots_room_scatter: () => shotsRoom(0.034, { w: 'scatter' }), shots_room_longshot: () => shotsRoom(0.05, { w: 'longshot' }), shots_room_volt: () => shotsRoom(0.034, { w: 'volt' }),
  drone_down: () => droneDown(0.07), drone_down_mid: () => droneDown(0.25), drone_down_late: () => droneDown(0.7), drone_down_q0: () => droneDown(0.07, { q: 0 }),
  ar_drone_down: () => droneDown(0.07, { ar: true }), ar_drone_down_mid: () => droneDown(0.25, { ar: true }), ar_drone_down_late: () => droneDown(0.7, { ar: true }),
  boss_in: () => bossIn(0.4), boss_in_early: () => bossIn(0.15), ar_boss_in: () => bossIn(0.4, { ar: true }),
  atlas,
  boss_down: () => bossDown(0.08), boss_down_mid: () => bossDown(0.5), boss_down_end: () => bossDown(1.05), boss_down_late: () => bossDown(1.4),
  boss_down_q0: () => bossDown(0.08, { q: 0 }), boss_numbers: bossNumbers,
  perk_take: () => perkFx('take', 0.08), perk_take_late: () => perkFx('take', 0.3), perk_offer: () => perkFx('offer', 0.22),
  ar_boss_down: () => bossDown(0.08, { ar: true, id: 'mauler' }), ar_boss_down_end: () => bossDown(1.05, { ar: true, id: 'mauler' }),
  ar_perk_take: () => perkFx('take', 0.1, { ar: true }), ar_perk_take_late: () => perkFx('take', 0.3, { ar: true }), ar_perk_offer: () => perkFx('offer', 0.22, { ar: true }),
  fp_pulse: () => firstPerson('pulse', 0.034), fp_scatter: () => firstPerson('scatter', 0.034), fp_longshot: () => firstPerson('longshot', 0.05), fp_volt: () => firstPerson('volt', 0.034),
  fp_pulse_first: () => firstPerson('pulse', 0.0167), fp_pulse_miss: () => firstPerson('pulse', 0.05, { miss: true }), fp_nomuzzle: () => firstPerson('pulse', 0.034, { noMuzzle: true }),
  fp_longshot_late: () => firstPerson('longshot', 0.3),
  side: () => sideView(0.034), side_late: () => sideView(0.067), side_linger: () => sideView(0.3),
  impact: worldImpacts,
  hits: () => playerHits(), hits_late: () => playerHits({ t: 0.4 }), hits_kill: () => playerHits({ kill: true }),
  numbers_far: numbersFar, numbers_stack: numbersStack,
  kill: () => killShot(0.08), kill_late: () => killShot(0.3),
  others: () => others(), others_fallback: () => others({ noActors: true }), spawn: () => spawnAndPickup(0.22), spawn_late: () => spawnAndPickup(0.6),
  budget: () => budget(), budget_q0: () => budget({ q: 0 }), budget_q1: () => budget({ q: 1 }),
  ambient, decal_fit: decalFit, turret: turretFx, drop_land: () => dropLand(0.25), own_spawn: () => own('spawn', 0.2), own_spawn_early: () => own('spawn', 0.07), own_spawn_late: () => own('spawn', 0.5), own_tag: () => own('tag', 0.15), own_tag_late: () => own('tag', 0.4),
  wallboom: () => boomWall(0.15), wallboom_late: () => boomWall(3.5),
  ar_shots: () => arShots(0.05), ar_boom: () => boom('nade', 0.15, { ar: true }), ar_boom_late: () => boom('nade', 0.6, { ar: true }), ar_flash: () => boom('flash', 0.05, { ar: true }),
};
function runStep(raw) {
  const name = String(raw).split('@')[0];
  const av = document.getElementById('atlasView'); if (av) av.remove();
  stepName = name;
  const m = /^(boom|life)_([a-z]+)(?:_(\d+))?$/.exec(name);
  if (m && m[1] === 'boom') boom(m[2], (+m[3] || 150) / 1000);
  else if (m && m[1] === 'life') lifecycle(m[2]);
  else if (STEPS[name]) STEPS[name]();
  else { stepNote = 'unknown step'; }
  render();
}

window.__step = runStep;
window.__info = () => ({ step: stepName, calls: last.calls, triangles: last.triangles, fxCalls: last.calls - last.baseCalls, fxTriangles: last.triangles - last.baseTriangles,
  fx: Fx.stats(), shake: shakeLog.slice(0, 4), atlasMs: Math.round(atlasMs), view: [View.w, View.h] });
window.__fx = { Fx, G, bus, R, tick, render, fire, confirm, reset, place, watch, addPlayer, addBoss, addPerk, C };

buildYard();
const t0 = performance.now();
Fx.init(ctx, R);
atlasMs = performance.now() - t0;
const fontsReady = document.fonts && document.fonts.load ? document.fonts.load('700 80px "Barlow Condensed"', '0123456789').catch(() => {}) : Promise.resolve();
fontsReady.then(() => new Promise((r) => setTimeout(r, 60))).then(() => { runStep(query.get('step') || 'fp_pulse'); window.__ready = true; });
