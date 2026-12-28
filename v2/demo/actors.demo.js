// Actors demo (SPEC 1.2): the real module on its own minimal engine, with fake G state and fake bus events.
//   node tools/shot.cjs demo/actors.demo.js --steps lineup,lineup34,walk,death,crowd,ar --w 844 --h 390
// Last Stand (SPEC 13.7): boss6, boss12, bosses, bosshurt, bossdown, perks, perks6, perks9, laststand and the same
// with "ar" in front (arboss6, arperks, ...) over the fake camera picture; hover = the real world's drones up close.
// Step names: see STEPS at the bottom. Prefix a step with q0_ / q1_ / q2_ to pin R.quality. A suffix after '@' is
// ignored (keeps shots of several sizes apart). Time is simulated: every step replays its own little scene.
import { Actors } from '../src/render/actors.js';
import { Trooper } from '../src/render/trooper.js';
import { Lock } from '../src/render/lock.js';
import { G, resetSelf, isFoe } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';

const { DEG, clamp } = U;
const $ = (id) => document.getElementById(id);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const query = new URLSearchParams(window.location.search);
const rng = U.makeRng(20261);
Math.random = rng;                       // sparks and per-actor seeds repeat from run to run
const errors = [];

// ------------------------------------------------------------------------------------------------ minimal engine
View.init(dom.stage);
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.world = 'sim'; G.phase = 'play'; G.role = 'solo'; G.meId = 'me'; G.set.mode = 'team';
resetSelf();

const renderer = new THREE.WebGLRenderer({ canvas: dom.gl, antialias: true, alpha: true, stencil: false });
renderer.setPixelRatio(Math.min(2, +query.get('pr') || 1));
renderer.setSize(View.w, View.h, false);
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.autoClear = false;
renderer.info.autoReset = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const FOG_HEX = 0x4a4159, FOG_DENSITY = 0.0105;
renderer.setClearColor(FOG_HEX, 1);

const scene = new THREE.Scene(), world = new THREE.Group(), viewScene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG_HEX, FOG_DENSITY);
const camera = new THREE.PerspectiveCamera(62, View.w / View.h, 0.12, 1500);
camera.rotation.order = 'YXZ';
const viewCam = new THREE.PerspectiveCamera(50, View.w / View.h, 0.01, 10);
scene.add(world, camera);
// standard lighting (SPEC 6.7)
scene.add(new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8));
const KEY_DIR = new THREE.Vector3(-0.5, 0.8, -0.36).normalize();
const key = new THREE.DirectionalLight(0xffd9a8, 1.15);
key.position.copy(KEY_DIR).multiplyScalar(100);
key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.035;
{ const c = key.shadow.camera; c.left = -41; c.right = 41; c.top = 41; c.bottom = -41; c.near = 20; c.far = 190; c.updateProjectionMatrix(); }
scene.add(key, key.target);

const R = {
  THREE, renderer, scene, camera, world, viewScene, viewCam, quality: 2, isAR: false, env: null,
  shake() {}, muzzle: null,
  /** As the engine's: a point of the arena -> stage px, and whether it lies behind the camera. */
  toScreen(x, y, z, out) { const o = out || {}; camera.updateMatrixWorld(); V3.set(x, y, z).applyMatrix4(camera.matrixWorldInverse); o.behind = V3.z > -camera.near; V3.applyMatrix4(camera.projectionMatrix); o.x = (V3.x * 0.5 + 0.5) * View.w; o.y = (0.5 - V3.y * 0.5) * View.h; return o; },
};
const V3 = new THREE.Vector3();

// ---- dusk sky (same palette as the engine) ----
const hexRgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const SKY = { fog: hexRgb(0x4a4159), bandW: hexRgb(0xf48a48), bandE: hexRgb(0x705879), lowW: hexRgb(0xb2506f), lowE: hexRgb(0x3c3868),
  midW: hexRgb(0x45306e), midE: hexRgb(0x232a5d), zen: hexRgb(0x0a0f2c), glow: hexRgb(0xffb468) };
const GLOW = new THREE.Vector3(-0.9, 0.02, -0.43).normalize();
function skyAt(dx, dy, dz, out) {
  const mix = (a, b, t) => a + (b - a) * t, ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hl = Math.hypot(dx, dz) || 1, gl = Math.hypot(GLOW.x, GLOW.z);
  let w = 0.5 + 0.5 * ((dx * GLOW.x + dz * GLOW.z) / (hl * gl)); w = w * w * (3 - 2 * w);
  const g = Math.max(0, dx * GLOW.x + dy * GLOW.y + dz * GLOW.z), glow = (Math.pow(g, 9) * 0.3 + Math.pow(g, 70) * 0.42) * (1 - ss(0, 0.34, dy));
  for (let i = 0; i < 3; i++) {
    let v = SKY.fog[i];
    v = mix(v, mix(SKY.bandE[i], SKY.bandW[i], w), ss(0, 0.06, dy));
    v = mix(v, mix(SKY.lowE[i], SKY.lowW[i], w), ss(0.035, 0.19, dy));
    v = mix(v, mix(SKY.midE[i], SKY.midW[i], w), ss(0.13, 0.43, dy));
    v = mix(v, SKY.zen[i], ss(0.34, 0.93, dy));
    v += SKY.glow[i] * glow;
    out[i] = mix(v, SKY.fog[i], 1 - ss(-0.05, 0, dy));
  }
  return out;
}
function skyTexture() {
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), o = [0, 0, 0];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const th = (j + 0.5) / H * Math.PI, ph = (i + 0.5) / W * Math.PI * 2, st = Math.sin(th);
    skyAt(-Math.cos(ph) * st, Math.cos(th), Math.sin(ph) * st, o);
    const k = (j * W + i) * 4;
    img.data[k] = clamp(o[0], 0, 1) * 255; img.data[k + 1] = clamp(o[1], 0, 1) * 255; img.data[k + 2] = clamp(o[2], 0, 1) * 255; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  return t;
}
const skyTex = skyTexture();
const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
sky.frustumCulled = false; scene.add(sky);

// ---- environment map: the sky plus sodium emitters, as in the engine ----
function buildEnv() {
  const es = new THREE.Scene();
  es.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })));
  const disc = (r, col, x, y, z, flat) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 20), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, fog: false }));
    m.position.set(x, y, z); if (flat) m.rotation.x = -Math.PI / 2; else m.lookAt(0, 0, 0); es.add(m);
  };
  disc(70, new THREE.Color(0.034, 0.03, 0.033), 0, -1.6, 0, true);
  for (const [x, z] of [[-9, -7], [10, 6], [2, 11], [-4, -13]]) disc(4.2, new THREE.Color(0.42, 0.24, 0.085), x, -1.55, z, true);
  disc(4.4, new THREE.Color(2.6, 2.0, 1.35), KEY_DIR.x * 20, KEY_DIR.y * 20, KEY_DIR.z * 20);
  for (const [az, el] of [[18, 17], [72, 13], [128, 20], [196, 15], [251, 22], [318, 14]]) {
    const a = az * DEG, e = el * DEG, c = Math.cos(e);
    disc(1.15, new THREE.Color(9.5, 4.9, 1.6), Math.sin(a) * c * 20, Math.sin(e) * 20, -Math.cos(a) * c * 20);
  }
  const pm = new THREE.PMREMGenerator(renderer), auto = renderer.autoClear;
  renderer.autoClear = true;
  const rt = pm.fromScene(es, 0.03, 0.1, 100);
  renderer.autoClear = auto; pm.dispose();
  return rt.texture;
}
try { R.env = buildEnv(); scene.environment = R.env; } catch (err) { errors.push('env: ' + err.message); }

// ---- a stretch of yard: wet asphalt with paint and sodium pools, containers and a concrete wall behind ----
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
function speckle(g, w, h, n, a) {
  for (let i = 0; i < n; i++) { const v = (rng() * 255) | 0; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2); }
}
const yard = new THREE.Group(); world.add(yard);
{
  const S = 20, GW = 96, GH = 96;      // px per metre, ground size in metres
  const ground = canvasTex(GW * S, GH * S, (g, w, h) => {
    g.fillStyle = '#25262b'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 160000, 0.04);
    g.globalCompositeOperation = 'lighter';
    for (const [x, z, r] of [[-3, -6, 11], [9, -22, 13], [-14, -30, 12], [4, 6, 9], [16, -4, 9], [-18, -8, 10]]) {
      const gr = g.createRadialGradient(x * S + w / 2, z * S + h / 2, 0, x * S + w / 2, z * S + h / 2, r * S);
      gr.addColorStop(0, 'rgba(255,170,90,0.13)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 2;
    for (let x = 0; x <= GW; x += 4) { g.beginPath(); g.moveTo(x * S, 0); g.lineTo(x * S, h); g.stroke(); }
    for (let z = 0; z <= GH; z += 4) { g.beginPath(); g.moveTo(0, z * S); g.lineTo(w, z * S); g.stroke(); }
    g.strokeStyle = 'rgba(233,238,228,0.3)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, h / 2 - 9 * S); g.lineTo(w, h / 2 - 9 * S); g.stroke();
    g.setLineDash([S * 1.5, S]); g.strokeStyle = 'rgba(244,190,80,0.3)';
    g.beginPath(); g.moveTo(0, h / 2 - 2 * S); g.lineTo(w, h / 2 - 2 * S); g.stroke(); g.setLineDash([]);
  });
  const gm = new THREE.Mesh(new THREE.PlaneGeometry(GW, GH), new THREE.MeshStandardMaterial({ map: ground, roughness: 0.62, metalness: 0.06, envMapIntensity: 0.5 }));
  gm.rotation.x = -Math.PI / 2; gm.receiveShadow = true; yard.add(gm);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: 0x1c1d21, roughness: 0.9 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.03; yard.add(apron);
  const corr = (hue) => canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = hue; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, 0, 5, h); g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(x + 8, 0, 3, h); }
    speckle(g, w, h, 1500, 0.06);
  });
  const concrete = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#4a4c4a'; g.fillRect(0, 0, w, h); speckle(g, w, h, 3000, 0.05); }, [6, 1]);
  const box = (x, z, w, d, h, mat, ry) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, h / 2, z); m.rotation.y = ry || 0; m.castShadow = true; m.receiveShadow = true; yard.add(m); };
  const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ envMapIntensity: 0.6 }, o));
  box(-17, -21, 12.2, 2.44, 2.6, std({ map: corr('#6e3226'), roughness: 0.6, metalness: 0.35 }), 0.5);
  box(19, -31, 12.2, 2.44, 2.6, std({ map: corr('#27495e'), roughness: 0.6, metalness: 0.35 }), -0.35);
  box(19.3, -31, 6.1, 2.44, 5.2, std({ map: corr('#55602f'), roughness: 0.6, metalness: 0.35 }), -0.35);
  box(0, -46, 96, 0.5, 4, std({ map: concrete, roughness: 0.9 }));
  box(12, -8.5, 2.6, 0.7, 1.0, std({ map: concrete, roughness: 0.9 }), 0.5);
}

// ---- AR: no yard, transparent canvas over a bright fake camera picture ----
function cameraPicture() {
  const W = 1280, H = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), hz = H * 0.47;
  let gr = g.createLinearGradient(0, 0, 0, hz);
  gr.addColorStop(0, '#6fb4ee'); gr.addColorStop(0.7, '#cfe6f7'); gr.addColorStop(1, '#f4f6f2'); g.fillStyle = gr; g.fillRect(0, 0, W, hz);
  g.fillStyle = 'rgba(255,255,255,0.9)';
  for (const [x, y, r] of [[180, 90, 70], [260, 80, 90], [350, 100, 60], [900, 60, 80], [990, 75, 60], [1150, 140, 50]]) { g.beginPath(); g.ellipse(x, y, r * 1.6, r * 0.5, 0, 0, 7); g.fill(); }
  g.fillStyle = '#d9d2c4'; g.fillRect(760, hz - 150, 300, 150); g.fillStyle = '#c6beae'; g.fillRect(1060, hz - 110, 220, 110);
  g.fillStyle = 'rgba(70,90,110,0.55)'; for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) g.fillRect(780 + i * 46, hz - 135 + j * 42, 26, 24);
  g.fillStyle = '#4c7a3a'; for (let i = 0; i < 26; i++) { const x = rng() * 760, r = 30 + rng() * 46; g.beginPath(); g.arc(x, hz - r * 0.55, r, 0, 7); g.fill(); }
  g.fillStyle = '#3d6a30'; for (let i = 0; i < 14; i++) { const x = rng() * 760, r = 22 + rng() * 30; g.beginPath(); g.arc(x, hz - r * 0.3, r, 0, 7); g.fill(); }
  gr = g.createLinearGradient(0, hz, 0, H); gr.addColorStop(0, '#9ac46a'); gr.addColorStop(1, '#7fb04e'); g.fillStyle = gr; g.fillRect(0, hz, W, H - hz);
  g.fillStyle = '#e4ddd0'; g.beginPath(); g.moveTo(W * 0.52, hz); g.lineTo(W * 0.57, hz); g.lineTo(W * 0.95, H); g.lineTo(W * 0.25, H); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,240,0.25)'; g.fillRect(0, hz, W, 26);
  for (let i = 0; i < 5000; i++) { const y = hz + rng() * (H - hz), v = rng(); g.fillStyle = v > 0.5 ? 'rgba(255,255,220,0.07)' : 'rgba(20,60,10,0.07)'; g.fillRect(rng() * W, y, 2 + (y - hz) / 60, 1 + (y - hz) / 90); }
  return c.toDataURL('image/jpeg', 0.9);
}
let camUrl = null;
function setWorld(ar) {
  G.world = ar ? 'ar' : 'sim'; R.isAR = !!ar;
  yard.visible = !ar; sky.visible = !ar;
  scene.fog.density = ar ? 0 : FOG_DENSITY;
  renderer.setClearColor(FOG_HEX, ar ? 0 : 1);
  if (ar && !camUrl) camUrl = cameraPicture();
  document.body.style.background = ar ? `#888 url(${camUrl}) center / cover no-repeat` : '';
  dom.stage.style.background = ar ? 'transparent' : '';
}

// ------------------------------------------------------------------------------------------------ fake match
const mods = { Actors, Lock };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R };
Trooper.want = () => {};                       // this page is about the stand-ins, which are drawn until the figures' pack arrives (demo/actors-room.demo.js shows those)
try { Actors.init(ctx, R); } catch (err) { errors.push('init: ' + (err && err.stack || err)); console.error(err); }

let clock = 10, meView = null;
function reset(mode, myTeam) {
  G.players.clear(); G.set.mode = mode || 'team'; G.phase = 'play';
  resetSelf(); G.self.target = null;
  meView = { id: 'me', name: 'You', team: myTeam === undefined ? 1 : myTeam, bot: 0, isMe: true, alive: true, hp: 100, x: 0, z: 0, rx: 0, rz: 0 };
  G.players.set('me', meView);
}
let serial = 0;
function add(o) {
  const id = o.id || 'p' + (++serial);
  const p = Object.assign({ id, name: C.BOT_NAMES[serial % C.BOT_NAMES.length], team: 2, bot: 2, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 180, pitch: 0, ads: false,
    hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 0, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 5,
    speed: 0, isMe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9, vx: 0, vz: 0, script: null }, o);
  p.id = id; p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch; p.foe = isFoe(meView, p);
  G.players.set(id, p);
  return p;
}
function eye(x, y, z, yaw, pitch, fov) {
  camera.position.set(x, y, z); camera.rotation.set((pitch || 0) * DEG, -yaw * DEG, 0, 'YXZ');
  const aspect = View.w / View.h;
  camera.fov = fov || (R.isAR ? 2 * Math.atan(Math.tan(33 * DEG) / aspect) / DEG : 62);
  camera.aspect = aspect; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  Object.assign(G.self, { x, z, yaw, pitch: pitch || 0 }); meView.x = meView.rx = x; meView.z = meView.rz = z;
}
/** Advance the fake match. events: [{t, fn}] relative to the start of this call. */
function sim(seconds, events) {
  const dt = 1 / 60, n = Math.max(1, Math.round(seconds * 60)), t0 = clock, ev = (events || []).map((e) => ({ t: e.t, fn: e.fn, done: false }));
  for (let i = 0; i < n; i++) {
    clock += dt; G.now = clock; G.dt = dt;
    for (const e of ev) if (!e.done && clock - t0 >= e.t - 1e-6) { e.done = true; e.fn(); }
    G.players.forEach((p) => {
      if (p.isMe) return;
      if (p.script) p.script(p, clock - t0, dt);
      p.x += p.vx * dt; p.z += p.vz * dt; p.speed = Math.hypot(p.vx, p.vz);
      p.rx = p.x; p.rz = p.z; p.ryaw = p.yaw; p.rpitch = p.pitch;
    });
    try { Actors.update(dt, clock); } catch (err) { if (errors.length < 6) errors.push('update: ' + (err && err.stack || err)); }
  }
}
const shot = (p) => { p.lastShot = clock; bus.emit('shot', { by: p.id, w: p.w, o: [p.x, 1.4, p.z], d: [0, 0, -1], len: 30, pellet: 0, mine: false, hit: null }); };
const hurt = (p, o) => { const e = Object.assign({ to: p.id, by: 'me', amt: 24, src: 'pulse', zone: 'body', hp: p.hp, absorbed: 0, me: false, mine: true, fromYaw: 0 }, o); p.lastHurt = clock; bus.emit('damage', e); if (e.mine) bus.emit('hitconfirm', { to: p.id, zone: e.zone, dmg: e.amt, kill: false, head: e.zone === 'head' }); };
const down = (p, head) => { p.alive = false; p.hp = 0; p.diedAt = clock; bus.emit('kill', { by: 'me', to: p.id, src: 'pulse', head: !!head, streak: 1, assists: [], first: false, mine: true, me: false }); };
const spawn = (p) => { p.alive = true; p.hp = 100; p.spawnedAt = clock; bus.emit('spawn', { id: p.id, x: p.x, z: p.z, yaw: p.yaw, me: false }); };

let base = { calls: 0, tris: 0 }, last = { calls: 0, tris: 0 };
const baseByQuality = {};       // the empty yard costs less without the shadow pass
function render() {
  renderer.info.reset();
  key.castShadow = R.quality >= 2 && !R.isAR ? true : R.quality >= 2;
  renderer.clear(true, true, false);
  try { renderer.render(scene, camera); } catch (err) { if (errors.length < 6) errors.push('render: ' + (err && err.stack || err)); }
  last = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
}

// ------------------------------------------------------------------------------------------------ steps
const FIVE = [
  { name: 'Rook', bot: 1, team: 2, w: 'pulse' }, { name: 'Kestrel', bot: 2, team: 2, w: 'scatter' }, { name: 'Onyx', bot: 3, team: 2, w: 'longshot' },
  { name: 'Mara', bot: 0, team: 1, w: 'pulse' }, { name: 'Jonas', bot: 0, team: 2, w: 'volt' },
];
function lineup(turn, dist, gap, camY, pitch) {
  reset('team', 1); setWorld(false);
  FIVE.forEach((f, i) => add(Object.assign({ x: (i - 2) * gap, z: -dist, yaw: 180 + turn }, f)));
  eye(0, camY, 0, 0, pitch, 30);      // long lens: judge the models without wide-angle stretch
  sim(1.2);
}
const row = (n, gap, i) => (i - (n - 1) / 2) * gap;
function finishRow(skins, guns) {
  reset('team', 1); setWorld(false);
  skins.forEach((skin, i) => add({ name: (C.SKINS.find((k) => k.id === skin) || C.SKINS[0]).name, bot: 0, team: i % 2 ? 1 : 2, w: guns[i], skin, x: row(skins.length + 1, 1.0, i), z: -2.5, yaw: 180 - 64 }));
  add({ name: 'Drone', bot: 2, team: 2, w: 'pulse', skin: 'gold', x: row(skins.length + 1, 1.0, skins.length), z: -2.5, yaw: 180 - 64 });
  eye(0, 1.3, 1.9, 0, -2, 46); sim(1.2);
}
const STEPS = {
  empty() { reset('team', 1); setWorld(false); eye(0, 1.5, 0, 0, -4); sim(0.1); },
  lineup() { lineup(0, 7.2, 1.3, 1.2, -1.6); },
  lineup34() { lineup(-42, 7.2, 1.3, 1.2, -1.6); },
  lineupside() { lineup(-90, 7.2, 1.3, 1.2, -1.6); },
  lineupback() { lineup(150, 7.2, 1.3, 1.2, -1.6); },
  top() { lineup(0, 7.2, 1.3, 1.2, -1.6); eye(0, 6.2, -7.2, 0, -89.9, 50); sim(1 / 60); },
  // big, for judging the modelling: elite drone and an operator, three-quarter
  close() {
    reset('team', 1); setWorld(false);
    add({ name: 'Onyx', bot: 3, team: 2, w: 'pulse', x: -0.62, z: -2.15, yaw: 180 - 32 });
    add({ name: 'Mara', bot: 0, team: 1, w: 'pulse', x: 0.62, z: -2.15, yaw: 180 + 28 });
    eye(0, 1.18, 0, 0, -1); sim(1.2);
  },
  closeback() {
    reset('team', 1); setWorld(false);
    add({ name: 'Onyx', bot: 3, team: 2, w: 'pulse', x: -0.62, z: -2.15, yaw: 20 });
    add({ name: 'Mara', bot: 0, team: 1, w: 'pulse', x: 0.62, z: -2.15, yaw: -30 });
    eye(0, 1.18, 0, 0, -1); sim(1.2);
  },
  head() {
    reset('team', 1); setWorld(false);
    add({ name: 'Onyx', bot: 3, team: 2, w: 'pulse', x: -0.4, z: -2.6, yaw: 180 - 30 });
    add({ name: 'Mara', bot: 0, team: 1, w: 'pulse', x: 0.4, z: -2.6, yaw: 180 + 26 });
    eye(0, 1.5, 0, 0, 0, 22); sim(1.2);
  },
  guns() {
    reset('team', 1); setWorld(false);
    ['pulse', 'scatter', 'longshot', 'volt'].forEach((w, i) => add({ name: w, bot: 2, team: 2, w, x: row(4, 1.05, i), z: -2.3, yaw: 180 - 62 }));
    eye(0, 1.3, 0, 0, -3); sim(1.2);
  },
  /** Finishes on the blasters other people carry (SPEC 12): six players, six finishes; a drone keeps service grey. */
  finishes() { finishRow(['stock', 'hazard', 'arctic', 'tiger', 'neon', 'gold'], ['pulse', 'pulse', 'longshot', 'scatter', 'volt', 'pulse']); },
  finishes2() { finishRow(['range', 'frost', 'carbon', 'digital', 'magma', 'prism'], ['pulse', 'volt', 'pulse', 'longshot', 'pulse', 'scatter']); },
  // run at 4.4 m/s seen from the side, four phases of the cycle
  walk() { gaitShot(4.4, 90, 0, 0, 4.6); },
  walkslow() { gaitShot(2.2, 90, 0, 0, 4.6); },
  walkfront() { gaitShot(4.4, 180, 180, 0, 5.2); },
  walkop() { gaitShot(4.4, 90, 0, 0, 4.6, 0); },
  strafe() {
    reset('team', 1); setWorld(false);
    const ps = [add({ name: 'Left', bot: 2, x: -2.4, z: -4.6, yaw: 180, vx: 3.2 }), add({ name: 'Right', bot: 0, team: 2, x: -0.8, z: -4.6, yaw: 180, vx: -3.2 }),
      add({ name: 'Back', bot: 3, x: 0.8, z: -4.6, yaw: 180, vz: -3 }), add({ name: 'Diag', bot: 1, x: 2.4, z: -4.6, yaw: 180, vx: 2.4, vz: 2.4 })];
    eye(0, 1.3, 0, 0, -4); sim(1.63);
    ps.forEach((p, i) => { const dx = row(4, 1.6, i) - p.x, dz = -4.6 - p.z; p.x += dx; p.z += dz; teleportKeep(p, dx, dz); });
    sim(1 / 60);
  },
  aim() {
    reset('team', 1); setWorld(false);
    [55, 0, -55].forEach((pt, i) => add({ name: 'Aim ' + pt, bot: i + 1, x: row(6, 1.15, i), z: -3.9, yaw: 180 - 70, pitch: pt }));
    [55, 0, -55].forEach((pt, i) => add({ name: 'Aim ' + pt, bot: 0, team: 1, x: row(6, 1.15, i + 3), z: -3.9, yaw: 180 - 70, pitch: pt }));
    eye(0, 1.3, 0, 0, -3); sim(1.2);
  },
  recoil() {
    reset('team', 1); setWorld(false);
    const a = add({ name: 'Idle', bot: 2, x: -1.8, z: -3.2, yaw: 180 - 80 }), b = add({ name: 'Fire', bot: 2, x: -0.6, z: -3.2, yaw: 180 - 80 });
    const c = add({ name: 'Fire', bot: 0, team: 1, x: 0.6, z: -3.2, yaw: 180 - 80, w: 'longshot' }), d = add({ name: 'Front', bot: 3, x: 1.8, z: -3.2, yaw: 180, w: 'scatter' });
    eye(0, 1.3, 0, 0, -3);
    sim(1.2, [{ t: 0.9, fn: () => { shot(b); shot(c); shot(d); } }, { t: 1.03, fn: () => { shot(b); } }, { t: 1.165, fn: () => { shot(b); shot(c); shot(d); } }]);
    void a;
  },
  flinch() {
    reset('team', 1); setWorld(false);
    const ps = [add({ name: 'Front', bot: 2, x: -2.1, z: -3.6, yaw: 180 - 80 }), add({ name: 'Behind', bot: 2, x: -0.7, z: -3.6, yaw: 180 - 80 }),
      add({ name: 'Head', bot: 3, x: 0.7, z: -3.6, yaw: 180 - 50 }), add({ name: 'Side', bot: 0, team: 2, x: 2.1, z: -3.6, yaw: 180 })];
    const src = [add({ id: 's0', bot: 1, team: 1, x: -40, z: -80, name: 's' }), add({ id: 's1', bot: 1, team: 1, x: 40, z: 80, name: 's' }), add({ id: 's2', bot: 1, team: 1, x: 40, z: -3.6, name: 's' })];
    eye(0, 1.3, 0, 0, -3);
    // yaw 100 looks east: 'Front' is hit from the east, 'Behind' from the west, 'Side' from its left
    src[0].x = 30; src[0].z = -3.6; src[1].x = -30; src[1].z = -3.6; src[2].x = 30; src[2].z = -3.6;
    sim(1.2, [{ t: 1.13, fn: () => { hurt(ps[0], { by: 's0', mine: false }); hurt(ps[1], { by: 's1', mine: false }); hurt(ps[2], { zone: 'head', amt: 40 }); hurt(ps[3], { by: 's2', mine: false, amt: 34 }); } }]);
  },
  death() { deathShot(1, false); },
  deathhead() { deathShot(3, true); },
  deathop() { deathShot(0, false); },
  spawn() {
    reset('team', 1); setWorld(false);
    const ps = [0.06, 0.16, 0.26, 0.38].map((t, i) => add({ name: 'T+' + t, bot: i < 3 ? i + 1 : 0, team: 2, x: row(4, 1.4, i), z: -3.6, yaw: 180 - 25, alive: false }));
    eye(0, 1.3, 0, 0, -3);
    sim(1.0, ps.map((p, i) => ({ t: 1.0 - [0.06, 0.16, 0.26, 0.38][i], fn: () => spawn(p) })));
  },
  shield() {
    reset('team', 1); setWorld(false);
    const a = add({ name: 'Shield', bot: 2, x: -2.9, z: -4.2, yaw: 180 - 20, shield: 60 }), b = add({ name: 'Shield hit', bot: 3, x: -1.45, z: -4.2, yaw: 180 + 15, shield: 60 });
    const c = add({ name: 'Shield', bot: 0, team: 1, x: 0, z: -4.2, yaw: 180, shield: 60 }), d = add({ name: 'Guard', bot: 1, x: 1.45, z: -4.2, yaw: 180 - 20, guard: true });
    const e = add({ name: 'Overcharge', bot: 2, x: 2.9, z: -4.2, yaw: 180 + 20, over: true });
    eye(0, 1.3, 0, 0, -3);
    sim(1.3, [{ t: 1.23, fn: () => hurt(b, { amt: 0, absorbed: 24 }) }]);
    void a; void c; void d; void e;
  },
  // team match, I am Ember: friends always carry a plate, foes only while targeted or freshly hurt by me
  friendfoe() {
    reset('team', 1); setWorld(false);
    add({ name: 'Mara', bot: 0, team: 1, x: -3.3, z: -5.4, yaw: 180 + 30, hp: 100 });
    add({ name: 'Brick', bot: 2, team: 1, x: -1.9, z: -5.0, yaw: 180 + 10, hp: 64 });
    const tgt = add({ name: 'Viper', bot: 3, team: 2, x: -0.2, z: -5.2, yaw: 180, hp: 72 });
    const hit = add({ name: 'Jonas', bot: 0, team: 2, x: 1.5, z: -5.2, yaw: 180 - 15, hp: 22 });
    add({ name: 'Talon', bot: 1, team: 2, x: 3.2, z: -5.6, yaw: 180 - 30, hp: 100 });
    eye(0, 1.45, 0, 0, -3); G.self.target = { id: tgt.id, dist: 5.2, zone: 'body' };
    sim(1.2, [{ t: 0.7, fn: () => hurt(hit, { amt: 24 }) }]);
  },
  // free-for-all: every foe is hostile red, whatever its team number
  ffa() {
    reset('ffa', 0); setWorld(false);
    const a = add({ name: 'Echo', bot: 2, team: 0, x: -2.2, z: -4.8, yaw: 180 + 20 }), b = add({ name: 'Nova', bot: 0, team: 0, x: -0.7, z: -4.6, yaw: 180 });
    add({ name: 'Flint', bot: 3, team: 0, x: 0.8, z: -4.8, yaw: 180 - 10 }); add({ name: 'Sable', bot: 1, team: 0, x: 2.3, z: -5.0, yaw: 180 - 25 });
    eye(0, 1.45, 0, 0, -3); G.self.target = { id: b.id, dist: 4.6, zone: 'body' };
    sim(1.2, [{ t: 0.8, fn: () => hurt(a, { amt: 30 }) }]);
  },
  crowd() { crowd(false); sim(2.2); },
  crowdfire() {
    crowd(false);
    const ps = [...G.players.values()].filter((p) => !p.isMe);
    sim(2.2, [{ t: 2.15, fn: () => { shot(ps[1]); shot(ps[4]); shot(ps[8]); } }, { t: 2.0, fn: () => { hurt(ps[2], { amt: 30 }); } }]);
  },
  ar() { arScene(); sim(1.4); },
  arfar() { arScene(true); sim(1.4); },
  // ---- Last Stand (SPEC 13.7); what the client will supply is faked here: boss, hpMax, hp, perk
  boss6() { bossScene(false, 6, 'anvil'); sim(1.4); },
  boss12() { bossScene(false, 12, 'colossus'); sim(1.4); },
  bosses() { bossRow(false, 0); sim(1.4); },
  bosses2() { bossRow(false, 3); sim(1.4); },
  bosshurt() { const b = bossScene(false, 6, 'tempest', 0.36); sim(1.4, [{ t: 1.34, fn: () => hurt(b, { amt: 34, hp: b.hp }) }]); },
  bossdown() { bossDown(false); },
  perks() { perkScene(false, 3.5); sim(1.4); },
  perks6() { perkScene(false, 6); sim(1.4); },
  perks9() { perkScene(false, 9, ['overclock', 'siphon', 'medic']); sim(1.4); },
  perkspawn() { perkScene(false, 3.5); sim(0.24); },
  laststand() { lastStand(false); sim(1.4); },
  arboss6() { bossScene(true, 6, 'mauler'); sim(1.4); },
  arboss12() { bossScene(true, 12, 'lancer'); sim(1.4); },
  arbosses() { bossRow(true, 0); sim(1.4); },
  arbosses2() { bossRow(true, 3); sim(1.4); },
  arbosshurt() { const b = bossScene(true, 6, 'anvil', 0.15); sim(1.4, [{ t: 1.34, fn: () => hurt(b, { amt: 34, hp: b.hp }) }]); },
  arbossdown() { bossDown(true); },
  arperks() { perkScene(true, 3.5); sim(1.4); },
  arperks6() { perkScene(true, 6, ['plating', 'siphon', 'overclock']); sim(1.4); },
  arperks9() { perkScene(true, 9, ['overclock', 'siphon', 'medic']); sim(1.4); },
  arlaststand() { lastStand(true); sim(1.4); },
  bossclose() { bossClose(false, 180 - 24); },
  bossback() { bossClose(false, 30); },
  arbossclose() { bossClose(true, 180 + 20); },
  perkclose() { perkScene(false, 2.2, ['medic', 'siphon', 'overclock']); eye(0, 1.25, 0, 0, -3, 40); sim(1.4); },
  hover() {
    reset('team', 1); setWorld(true);
    add({ name: 'Rook', bot: 1, team: 2, x: -1.5, z: -3.4, yaw: 180 - 30 });
    add({ name: 'Kestrel', bot: 2, team: 2, x: -0.5, z: -3.4, yaw: 180 + 10, w: 'scatter', vx: 2.4 });
    add({ name: 'Onyx', bot: 3, team: 2, x: 0.5, z: -3.4, yaw: 180 - 80, w: 'longshot' });
    add({ name: 'Brick', bot: 2, team: 1, x: 1.5, z: -3.4, yaw: 150, vz: 2.2 });
    eye(0, 1.3, 0, 0, -6, 44);
    sim(1.4);
    const P = [...G.players.values()].filter((p) => !p.isMe);
    [P[1], P[3]].forEach((p) => { const dx = (p === P[1] ? -0.5 : 1.5) - p.x, dz = -3.4 - p.z; p.x += dx; p.z += dz; teleportKeep(p, dx, dz); });
    sim(1 / 60);
  },
  gait() { gaitTest(); },
};
const bossRec = (id, o) => { const b = C.bossOf(id); return add(Object.assign({ name: b.name.toUpperCase(), bot: 3, team: 2, wave: true, boss: id, hpMax: b.hp, hp: b.hp, w: 'pulse' }, o)); };
const perkRec = (id, o) => add(Object.assign({ name: C.PERKS[id].name.toUpperCase(), bot: 1, team: 2, wave: true, perk: id, hp: 1, hpMax: C.RULES.hp, yaw: 0 }, o));
function bossClose(ar, yaw) {
  reset('horde', 0); setWorld(ar);
  bossRec('lancer', { x: -1.0, z: -6.4, yaw, hp: 700 });
  add({ name: 'Elite', bot: 3, team: 2, x: 1.9, z: -6.4, yaw });
  eye(0, 1.9, 0, 0, 0, 36); sim(1.4);
}
/** A boss with its escorts dist metres ahead, seen from standing height. hpK = how much of its health is left. */
function bossScene(ar, dist, id, hpK) {
  reset('horde', 0); setWorld(ar);
  const b = C.bossOf(id), boss = bossRec(id, { x: 0.3, z: -dist, yaw: 180 + 8, hp: Math.round(b.hp * (hpK === undefined ? 0.72 : hpK)) });
  const k = ar ? 0.62 : 1;            // the camera's view is narrower than the range's
  [[-4.3, 1.4, 1, 'pulse'], [-2.0, -1.5, 2, 'scatter'], [2.4, -1.2, 3, 'longshot'], [4.6, 1.6, 2, 'volt']].forEach(([dx, dz, bot, w], i) =>
    add({ name: C.BOT_NAMES[i], bot, team: 2, wave: true, w, x: dx * k * (dist > 8 ? 1.5 : 1), z: -dist - dz, yaw: 180 + dx * 5 }));
  const aim = Math.atan2((ar && dist < 8 ? 1.64 : 1.42) * b.size - C.EYE, dist) / DEG;      // as a player holds it: on the boss's chest (close up in the narrow camera view: its head)
  eye(0, C.EYE, 0, 0, aim);
  return boss;
}
function bossRow(ar, from) {
  reset('horde', 0); setWorld(ar);
  const list = C.BOSSES.slice(from, from + 3), gap = ar ? 5 : 7.4;
  list.forEach((b, i) => bossRec(b.id, { x: row(list.length, gap, i), z: -11, yaw: 180 + (i - 1) * 14, hp: Math.round(b.hp * (1 - (from + i) * 0.2)) }));
  add({ name: 'Elite', bot: 3, team: 2, x: row(list.length, gap, 0) + 2, z: -10.2, yaw: 180 });       // an ordinary drone for scale
  eye(0, C.EYE, 0, 0, 7);
}
function bossDown(ar) {
  reset('horde', 0); setWorld(ar);
  const times = [0.15, 0.6, 1.15, 1.7];
  const ps = times.map((t, i) => bossRec(['anvil', 'mauler', 'lancer', 'tempest'][i], { x: row(4, 3.6, i), z: -9, yaw: 180 - 40, hp: 40 }));
  eye(0, C.EYE, 0, 0, 2);
  sim(2.2, ps.map((p, i) => ({ t: 2.2 - times[i], fn: () => down(p, false) })));
}
/** Three upgrade targets 24 degrees apart on a circle around me (SPEC 13.4). */
function perkScene(ar, radius, ids) {
  reset('horde', 0); setWorld(ar);
  (ids || ['medic', 'overclock', 'plating']).forEach((id, i) => { const a = (i - 1) * 24 * DEG; perkRec(id, { x: Math.sin(a) * radius, z: -Math.cos(a) * radius }); });
  eye(0, C.EYE, 0, 0, radius < 5 ? -6 : -2);
}
/** The busiest Last Stand picture there is to pay for: a boss, four escorts and three upgrade targets on screen. */
function lastStand(ar) {
  bossScene(ar, 9, 'colossus');
  ['siphon', 'overclock', 'plating'].forEach((id, i) => { const a = (i - 1) * 24 * DEG; perkRec(id, { x: Math.sin(a) * 4.5, z: -Math.cos(a) * 4.5 }); });
  eye(0, C.EYE, 0, 0, 0);
}
function teleportKeep(p, dx, dz) {
  // move an actor without the module seeing a jump: shift its remembered position by the same amount
  const a = Actors.debug().byId.get(p.id);
  if (a) { a.x += dx; a.z += dz; }
  p.rx = p.x; p.rz = p.z;
}
/** n runners moving the same way, frozen at evenly spaced phases of the cycle. bot: undefined = drones 1..3 + op. */
function gaitShot(speed, heading, faceYaw, _unused, dist, bot) {
  reset('team', 1); setWorld(false);
  const h = heading * DEG, vx = Math.sin(h) * speed, vz = -Math.cos(h) * speed, n = 4;
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(add({ name: 'Phase ' + (i * 25), bot: bot === undefined ? (i < 3 ? i + 1 : 0) : bot, team: 2, x: 0, z: -dist, yaw: heading === faceYaw ? heading : heading, vx, vz }));
  eye(0, 1.25, 0, 0, -4);
  sim(1.5);
  const S = Actors.debug();
  ps.forEach((p, i) => { const a = S.byId.get(p.id); if (a) a.phase = (0.02 + i / n) % 1; const dx = row(n, 1.75, i) - p.x, dz = -dist - p.z; p.x += dx; p.z += dz; teleportKeep(p, dx, dz); });
  sim(1 / 60);
}
function deathShot(bot, head) {
  reset('team', 1); setWorld(false);
  const times = [0.1, 0.38, 0.72, 1.0];
  const ps = times.map((t, i) => add({ name: 'T+' + t, bot: bot === 0 ? 0 : (bot === 3 ? 3 : i % 3 + 1), team: 2, x: row(4, 1.75, i), z: -4.3, yaw: 180 - 62 + (bot === 0 ? 30 : 0) }));
  eye(0, 1.3, 0, 0, -6);
  sim(1.6, ps.map((p, i) => ({ t: 1.6 - times[i], fn: () => down(p, head) })));
}
function crowd(ar) {
  reset('team', 1); setWorld(ar);
  const spots = [[-8.5, -10.5, 1], [-4.2, -12, 2], [0.6, -10, 3], [5.2, -11.5, 0], [9.5, -13.5, 2], [-11.5, -18, 1], [-3.5, -19.5, 0], [4.5, -17, 3], [12.5, -21, 2], [-12, -29, 1], [-1.5, -32, 2], [7, -38, 3]];
  spots.forEach(([x, z, bot], i) => {
    const team = i % 3 === 0 ? 1 : 2, moving = i % 4 === 1 || i % 4 === 2;
    const yaw = 180 + (i * 37 % 70) - 35;
    const p = add({ name: C.BOT_NAMES[i], bot, team, w: C.WEAPON_IDS[i % 4], x, z, yaw, hp: 100 - (i * 13 % 60) });
    if (moving) { const dir = (i % 2 ? 90 : 270) * DEG; p.vx = Math.sin(dir) * 3.4; p.vz = -Math.cos(dir) * 0.4; p.x -= p.vx * 2.2; p.z -= p.vz * 2.2; p.rx = p.x; p.rz = p.z; }
  });
  eye(0, C.EYE, 0, 0, -3);
  const ps = [...G.players.values()].filter((p) => !p.isMe);
  G.self.target = { id: ps[2].id, dist: 10, zone: 'body' };
}
function arScene(far) {
  reset('team', 1); setWorld(true);
  const k = far ? 2.4 : 1;
  add({ name: 'Mara', bot: 0, team: 1, x: -2.6 * k, z: -6.5 * k, acc: 4, hp: 100 });
  const foe = add({ name: 'Jonas', bot: 0, team: 2, x: 3.4 * k, z: -9 * k, acc: 22, hp: 46 });
  add({ name: 'Priya', bot: 0, team: 1, x: -9 * k, z: -30, acc: 9, hp: 80 });
  add({ name: 'Viper', bot: 3, team: 2, x: 0.5 * k, z: -5.2 * k, yaw: 180 + 12 });
  add({ name: 'Rook', bot: 1, team: 2, x: -5.5 * k, z: -11 * k, yaw: 180 - 25, vx: 2.6, w: 'scatter' });
  add({ name: 'Brick', bot: 2, team: 1, x: 6.2 * k, z: -7 * k, yaw: 180 + 40, shield: 60 });
  eye(0, C.EYE, 0, 0, -2);
  G.self.target = { id: foe.id, dist: 9, zone: 'body' };
}
/** Numbers for the report: how far a planted foot slides at a run, and how far the limbs overreach. */
let gaitInfo = null;
function gaitTest() {
  reset('team', 1); setWorld(false);
  const out = {};
  // [label, speed, heading (deg), facing (deg)]
  for (const [label, speed, heading, facing] of [['walk2.6', 2.6, 90, 90], ['run4.4', 4.4, 90, 90], ['strafe3.2', 3.2, 90, 180], ['back3.0', 3.0, 0, 180], ['diag3.4', 3.4, 135, 180]]) {
    G.players.forEach((p, id) => { if (!p.isMe) G.players.delete(id); });
    const h = heading * DEG, p = add({ name: 'Runner', bot: 0, team: 2, x: -8, z: -6, yaw: facing, vx: Math.sin(h) * speed, vz: -Math.cos(h) * speed });
    eye(0, 1.3, 0, 0, -4); sim(1.0);
    const S = Actors.debug(), a = S.byId.get(p.id), v = new THREE.Vector3(), prev = [null, null];
    let slide = 0, planted = 0, maxStep = 0, reach = 0, arm = 0;
    for (let f = 0; f < 240; f++) {
      sim(1 / 60); scene.updateMatrixWorld();
      reach = Math.max(reach, a.legReach); arm = Math.max(arm, a.reach);
      [11, 14].forEach((bi, k) => {
        v.set(0, -0.1, -0.14).applyMatrix4(a.rig.bones[bi].matrixWorld);
        if (v.y < 0.012 && prev[k] && prev[k].y < 0.012) { const d = Math.hypot(v.x - prev[k].x, v.z - prev[k].z); slide += d; planted++; maxStep = Math.max(maxStep, d); }
        prev[k] = prev[k] || new THREE.Vector3(); prev[k].copy(v);
      });
    }
    out[label] = { plantedFrames: planted, slidePerFrame_mm: +(slide / Math.max(1, planted) * 1000).toFixed(2), worstFrame_mm: +(maxStep * 1000).toFixed(2), bodyPerFrame_mm: +(speed / 60 * 1000).toFixed(1), legOverreach_mm: +(reach * 1000).toFixed(1), armOverreach_mm: +(arm * 1000).toFixed(1) };
  }
  gaitInfo = out;
}

function resize() {
  renderer.setSize(View.w, View.h, false);
  camera.aspect = View.w / View.h; camera.updateProjectionMatrix();
}
bus.on('resize', resize);

let current = 'lineup';
window.__step = (name) => {
  const raw = String(name).split('@')[0], m = /^(?:q([012])_)?(.*)$/.exec(raw);
  R.quality = m[1] !== undefined ? +m[1] : 2;
  current = m[2];
  resize();
  if (!baseByQuality[R.quality]) { STEPS.empty(); render(); baseByQuality[R.quality] = last; }
  base = baseByQuality[R.quality];
  (STEPS[current] || STEPS.lineup)();
  render();
};
window.__info = () => ({
  step: current, quality: R.quality, view: [View.w, View.h], calls: last.calls, tris: last.tris, backdropCalls: base.calls, backdropTris: base.tris,
  actorCalls: last.calls - (R.isAR ? 0 : base.calls), actorTris: last.tris - (R.isAR ? 0 : base.tris), stats: Actors.stats(), gait: gaitInfo, errors,
  programs: renderer.info.programs ? renderer.info.programs.length : 0,
});
window.__demo = { G, R, Actors, bus, sim, render, STEPS, add, reset, eye, setWorld, C, mods, ctx, pose: () => scene.updateMatrixWorld() };
function loop() {
  window.requestAnimationFrame(loop);
  if (query.get('live')) { sim(1 / 60); }
  render();
}
window.__step(query.get('step') || 'lineup');
loop();
window.__ready = true;
