// Viewmodel demo: a minimal Engine stand-in (renderer, dusk yard backdrop, standard lighting, env map) that drives
// the real module through G state and bus events with a manual clock, so every step is a repeatable still.
//   node tools/shot.cjs demo/viewmodel.demo.js --steps hip-pulse,fire-pulse,ads-pulse,reload1-pulse --w 844 --h 390
// Steps: <pose>-<weapon> with pose in hip|fire|ads|reload1|reload2|reload3|swap|walk|gadget|down|lefty|side|top|q|rear|front,
// plus: skins-<weapon> (all twelve finishes), styles-<weapon> (one finish per style: plain, stripes, camo, weave, metal, glow,
// flow, holo), marks-<weapon> (Mk I, II, III side by side), hand, info.
// Any pose takes a finish, an upgrade mark and a beam: hip-pulse-neon-3-violet, fire-volt-stock-1-prism.
import { Viewmodel } from '../src/render/viewmodel.js';
import { G, resetSelf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { ARENA } from '../src/core/arena.js';
import * as C from '../src/core/const.js';
import { newProfile } from '../src/core/store.js';
import { DEG, dirFrom } from '../src/core/util.js';

const T = window.THREE;
const dom = { stage: document.getElementById('stage'), gl: document.getElementById('gl') };
View.init(dom.stage);
dom.stage.dataset.phase = 'play';
const query = new URLSearchParams(window.location.search);

// ---------- engine stand-in ----------
const renderer = new T.WebGLRenderer({ canvas: dom.gl, antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.outputEncoding = T.sRGBEncoding;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.autoClear = false;
renderer.setPixelRatio(+(query.get('dpr') || 1));

const lin = (hex) => new T.Color(hex).convertSRGBToLinear();
const bright = query.get('bg') === 'bright';
const scene = new T.Scene(), world = new T.Group();
scene.add(world);
scene.fog = new T.FogExp2(lin(bright ? 0x6a6480 : 0x241f33).getHex(), 0.016);
const camera = new T.PerspectiveCamera(62, 1, 0.08, 400);
camera.rotation.order = 'YXZ';
const viewScene = new T.Scene();
const viewCam = new T.PerspectiveCamera(50, 1, 0.01, 20);

function skyDome(radius) {
  const g = new T.SphereGeometry(radius, 32, 16), col = [], p = g.attributes.position;
  const top = lin(0x10123a), mid = lin(0x35285e), hor = lin(0xf28a4c), low = lin(0x17130f), c = new T.Color();
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i) / radius;
    if (h > 0.22) c.copy(mid).lerp(top, Math.min(1, (h - 0.22) / 0.6));
    else if (h > 0.02) c.copy(hor).lerp(mid, Math.pow((h - 0.02) / 0.2, 0.6));
    else c.copy(low).lerp(hor, Math.max(0, (h + 0.04) / 0.06));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  return new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, toneMapped: false }));
}

function buildEnv() {
  const s = new T.Scene();
  s.add(skyDome(50));
  const lamp = new T.MeshBasicMaterial({ color: 0xffd9a0 });
  for (const [x, y, z, w] of [[-18, 16, -12, 5], [20, 18, 6, 5], [4, 22, 24, 6], [-8, 14, 20, 4]]) {
    const m = new T.Mesh(new T.PlaneGeometry(w, w * 0.5), lamp); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  }
  const pm = new T.PMREMGenerator(renderer), rt = pm.fromScene(s, 0.03);
  pm.dispose();
  return rt.texture;
}
const env = buildEnv();

function buildYard() {
  scene.add(skyDome(300));
  scene.add(new T.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8));
  const key = new T.DirectionalLight(0xffd9a8, 1.15); key.position.set(-30, 50, -20); scene.add(key);
  const ground = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshStandardMaterial({ color: lin(bright ? 0x8a8c90 : 0x33353a), roughness: 0.38, metalness: 0.2, envMap: env, envMapIntensity: 0.7 }));
  ground.rotation.x = -Math.PI / 2; world.add(ground);
  const tone = { container: [0x9a4a30, 0x2f6a78, 0x5a6e44, 0x8a7436], crate: [0x7a6444], barrier: [0xa8a8a0], wall: [0x6a6c72], sandbag: [0x8a7c5e], tower: [0x4a4d54], plywood: [0xa8845a] };
  ARENA.boxes.forEach((b, i) => {
    const hex = tone[b.kind][i % tone[b.kind].length];
    const m = new T.Mesh(new T.BoxGeometry(b.w, b.h, b.d), new T.MeshStandardMaterial({ color: lin(hex), roughness: 0.7, metalness: 0.2, envMap: env, envMapIntensity: 0.5 }));
    m.position.set(b.x, b.h / 2, b.z); world.add(m);
  });
  const wall = new T.MeshStandardMaterial({ color: lin(0x4a4c52), roughness: 0.8 });
  for (const [x, z, w, d] of [[0, -22.3, 65, 0.6], [0, 22.3, 65, 0.6], [-32.3, 0, 0.6, 45], [32.3, 0, 0.6, 45]]) {
    const m = new T.Mesh(new T.BoxGeometry(w, ARENA.wallH, d), wall); m.position.set(x, ARENA.wallH / 2, z); world.add(m);
  }
  const pool = new T.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.10, blending: T.AdditiveBlending, depthWrite: false });
  for (const [x, z] of [[-14, 4], [8, -6], [18, 12], [-2, 14], [-24, -12], [26, -8]]) {
    const m = new T.Mesh(new T.CircleGeometry(7, 24), pool); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); world.add(m);
    const post = new T.Mesh(new T.BoxGeometry(0.25, 9, 0.25), wall); post.position.set(x + 3, 4.5, z - 3); world.add(post);
    const lamp = new T.Mesh(new T.BoxGeometry(1.2, 0.3, 0.6), new T.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false })); lamp.position.set(x + 2.6, 9, z - 2.8); world.add(lamp);
  }
}
buildYard();
viewScene.add(new T.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8));
const vKey = new T.DirectionalLight(0xffd9a8, 1.15); vKey.position.set(-0.55, 1, 0.5); viewScene.add(vKey);

const R = {
  THREE: T, renderer, scene, camera, world, viewScene, viewCam, quality: +(query.get('q') || 2), isAR: false, env,
  shake() {}, toScreen() {}, muzzle: null,
};

// ---------- fake game state ----------
G.test = true;
G.profile = newProfile(); G.cfg = G.profile.cfg;
G.profile.skin = query.get('skin') || 'stock';
resetSelf(['pulse', 'scatter']);
G.phase = 'play'; G.world = 'sim'; G.meId = 'host';
Object.assign(G.self, { x: -22, z: 5, yaw: 78, pitch: -3 });
const ctx = { G, bus, View, C, U: { DEG }, dom, mods: {}, query, R };
Viewmodel.init(ctx, R);

// ---------- frame ----------
let clock = 10, inspect = null, tracer = null, fovNow = 62;
const tracerMesh = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5),
  new T.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
tracerMesh.visible = false; world.add(tracerMesh);
const studio = new T.Scene(); studio.background = new T.Color(0x2b2f36);
const inspectCam = new T.PerspectiveCamera(30, 1, 0.01, 20);

function resize() {
  renderer.setSize(View.w, View.h, false);
  for (const c of [camera, viewCam, inspectCam]) { c.aspect = View.w / View.h; c.updateProjectionMatrix(); }
}
function setCamera() {
  const s = G.self, w = C.WEAPONS[s.weapon];
  fovNow = 62 / (1 + (w.zoom - 1) * s.ads);
  camera.fov = fovNow; camera.updateProjectionMatrix();
  camera.position.set(s.x, C.EYE, s.z); camera.rotation.set(s.pitch * DEG, -s.yaw * DEG, 0); camera.updateMatrixWorld(true);
}
function draw() {
  renderer.setRenderTarget(null);
  if (inspect) {
    renderer.setClearColor(0x2b2f36, 1); renderer.clear();
    renderer.render(viewScene, inspectCam);
    return;
  }
  renderer.clear();
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.render(viewScene, viewCam);
}
function tick(dt) {
  clock += dt; G.now = clock; G.dt = dt;
  setCamera();
  Viewmodel.update(dt, clock);
}
function run(seconds, each) {
  const n = Math.max(1, Math.round(seconds * 60));
  for (let i = 0; i < n; i++) { if (each) each(i / 60); tick(1 / 60); }
}

// ---------- scripted poses ----------
const dbg = () => Viewmodel._dbg;
function reset(w, opts = {}) {
  const other = w === 'pulse' ? 'scatter' : 'pulse';
  resetSelf([w, other], [LOOK.mk, 1]);
  Object.assign(G.self, { x: -22, z: 5, yaw: 78, pitch: -3 });
  G.phase = 'play'; G.cfg.lefty = !!opts.lefty; G.paused = false;
  inspect = null; tracerMesh.visible = false;
  dbg().pose = null;
  bus.emit('spawn', { id: 'host', x: G.self.x, z: G.self.z, yaw: G.self.yaw, me: true });
  run(1.5);
}
function shoot(w) {
  const s = G.self, d = dirFrom(s.yaw, s.pitch), o = [s.x, C.EYE, s.z], n = C.WEAPONS[w].pellets;
  s.ammo[w] = Math.max(0, s.ammo[w] - 1); s.lastShot = clock;
  for (let i = 0; i < n; i++) bus.emit('shot', { by: 'host', w, o, d, len: 40, pellet: i, mine: true, hit: null });
}
function showTracer() {
  const v = new T.Vector3(); if (!R.muzzle) return;
  R.muzzle(v);
  const s = G.self, d = dirFrom(s.yaw, s.pitch), end = new T.Vector3(s.x + d[0] * 40, C.EYE + d[1] * 40, s.z + d[2] * 40);
  tracerMesh.position.copy(v); tracerMesh.lookAt(end); tracerMesh.scale.set(1, 1, v.distanceTo(end)); tracerMesh.visible = true;
}
const POSES = {
  hip(w) { reset(w); if (query.has('pose')) { const a = query.get('pose').split(',').map(Number); dbg().pose = { p: a.slice(0, 3), r: a.slice(3, 6) }; run(0.05); } },
  fire(w) {
    reset(w);
    const gap = C.WEAPONS[w].gap, shots = C.WEAPONS[w].auto ? 4 : 1;
    for (let i = 0; i < shots; i++) { shoot(w); if (i < shots - 1) run(gap); }
    tick(1 / 60); tick(1 / 60);
    showTracer();
  },
  fire2(w) { POSES.fire(w); tracerMesh.visible = false; run(0.07); },
  ads(w) { reset(w); G.self.adsOn = true; run(0.6, (t) => { G.self.ads = Math.min(1, t / 0.2); }); },
  adsfire(w) { POSES.ads(w); shoot(w); tick(1 / 60); tick(1 / 60); showTracer(); },
  adshalf(w) { reset(w); run(0.3, () => { G.self.ads = 0.5; }); },
  ads8(w) { reset(w); run(0.3, () => { G.self.ads = 0.8; }); },
  reload(w, f) {
    reset(w);
    const dur = C.WEAPONS[w].reload;
    G.self.ammo[w] = 0; run(0.3);
    G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
    bus.emit('reload', { by: 'host', w, dur, mine: true });
    run(dur * f);
    if (f >= 1) { G.self.ammo[w] = C.WEAPONS[w].mag; run(0.05); }
  },
  reload1(w) { POSES.reload(w, 0.16); }, reload2(w) { POSES.reload(w, 0.34); }, reload3(w) { POSES.reload(w, 0.52); },
  reload4(w) { POSES.reload(w, 0.68); }, reload5(w) { POSES.reload(w, 0.8); }, reload6(w) { POSES.reload(w, 0.92); },
  swap(w) {
    const other = w === 'pulse' ? 'scatter' : 'pulse';
    reset(other); resetSelf([other, w]); Object.assign(G.self, { x: -22, z: 5, yaw: 78, pitch: -3 }); run(0.5);
    G.self.weapon = w; bus.emit('swap', { by: 'host', w, mine: true });
    run(+(query.get('t') || 0.24));
  },
  swap1(w) { query.set('t', '0.1'); POSES.swap(w); query.delete('t'); },
  walk(w) { reset(w); run(0.92, () => { G.self.speed = 4.4; G.self.vx = 4.4; }); },
  turn(w) { reset(w); run(0.25, () => { G.self.yaw += 4; }); },
  gadget(w) { reset(w); bus.emit('gadget', { by: 'host', g: 'nade', mine: true, dur: 0.8 }); run(+(query.get('t') || 0.3)); },
  down(w) { reset(w); G.self.alive = false; run(0.12); },
  empty(w) { reset(w); G.self.ammo[w] = 0; run(0.4); },
  low(w) { reset(w); G.self.ammo[w] = Math.ceil(C.WEAPONS[w].mag * 0.25); run(0.4); },
  lefty(w) { reset(w, { lefty: true }); },
  // studio views of the model alone
  side(w) { studioView(w, [-0.9, 0.05, -0.02], [0, -0.01, -0.02], 30); },
  right(w) { studioView(w, [0.9, 0.05, -0.02], [0, -0.01, -0.02], 30); },
  top(w) { studioView(w, [0.001, 0.9, -0.03], [0, 0, -0.03], 30); },
  q(w) { studioView(w, [-0.55, 0.3, 0.5], [0, -0.01, -0.03], 30); },
  q2(w) { studioView(w, [-0.5, 0.25, -0.75], [0, -0.01, -0.05], 30); },
  rear(w) { studioView(w, [-0.12, 0.12, 0.75], [0, 0, -0.05], 24); },
  under(w) { studioView(w, [-0.45, -0.45, 0.2], [0, -0.03, -0.05], 30); },
  close(w) { studioView(w, [-0.3, 0.14, 0.12], [0, 0.01, -0.08], 26); },
  hands(w) { studioView(w, [-0.42, 0.2, -0.32], [0, -0.04, -0.1], 26); },
};
function studioView(w, eye, at, fov) {
  reset(w);
  dbg().pose = { p: [0, 0, 0], r: [0, 0, 0] };
  run(0.1);
  const span = Math.abs(dbg().info(w).muzzle[2]) + 0.3, k = Math.max(1, span / 0.85);
  inspect = true; inspectCam.fov = fov; inspectCam.updateProjectionMatrix();
  inspectCam.position.set(eye[0] * k, eye[1] * k, eye[2] * k + (at[2] - 0.02) * (k - 1)); inspectCam.lookAt(at[0], at[1], at[2] * k); inspectCam.updateMatrixWorld(true);
}

// ---------- measurements ----------
function coverage() {
  const w = 211, h = 98, rt = new T.WebGLRenderTarget(w, h), buf = new Uint8Array(w * h * 4);
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(viewScene, viewCam); renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  renderer.setRenderTarget(null); rt.dispose();
  let n = 0, near = 1e9;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (buf[(y * w + x) * 4 + 3] < 8) continue;
    n++; near = Math.min(near, Math.hypot((x + 0.5) / w - 0.5, ((y + 0.5) / h - 0.5) * (h / w)));
  }
  return { area: +(n / (w * h)).toFixed(3), clear: +(near * View.w).toFixed(0) };
}
function cost() {
  renderer.info.autoReset = false; renderer.info.reset();
  renderer.setRenderTarget(null); renderer.clearDepth(); renderer.render(viewScene, viewCam);
  const out = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
  renderer.info.autoReset = true;
  return out;
}
function muzzleError() {
  if (!R.muzzle) return null;
  const a = new T.Vector3(), b = new T.Vector3();
  R.muzzle(a); a.project(camera);
  const i = dbg().info(G.self.weapon); b.fromArray(i.muzzleView).applyMatrix4(viewCam.projectionMatrix);
  return +(Math.hypot((a.x - b.x) * View.w / 2, (a.y - b.y) * View.h / 2)).toFixed(2);
}
window.__info = () => {
  const out = { size: [View.w, View.h], errors: [], soak: soakResult };
  for (const w of C.WEAPON_IDS) {
    try {
      POSES.hip(w); draw();
      const hip = { ...cost(), ...coverage(), muzzlePx: muzzleError() };
      POSES.fire(w); draw();
      const fire = { ...cost(), muzzlePx: muzzleError() };
      POSES.ads(w); draw();
      const ads = { ...coverage(), muzzlePx: muzzleError() };
      POSES.reload(w, 0.3); draw();
      const reload = cost(), inf = dbg().info(w);
      reset(w, { lefty: true }); draw(); const lefty = { ...coverage(), muzzlePx: muzzleError() };
      reset(w); G.self.alive = false; run(0.6); const downHidden = !dbg().info(w).visible;
      reset(w); G.phase = 'lobby'; run(0.1); const menuHidden = !dbg().info(w).visible; G.phase = 'play';
      out[w] = { hip, fire, ads, reload, lefty, downHidden, menuHidden, tris: inf.tris, parts: inf.parts, buildMs: inf.buildMs };
    } catch (e) { out.errors.push(w + ': ' + e.message); }
  }
  return out;
};

// ---------- soak: a long random match (shots, reloads, swaps, gadgets, downs, lefty, quality, phases) ----------
let soakResult = null;
function soak(frames) {
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const ids = C.WEAPON_IDS, res = { frames, errors: [], bad: 0, shots: 0, reloads: 0, swaps: 0, gadgets: 0, downs: 0, maxCalls: 0, heapMB: null };
  const rig = viewScene.getObjectByName('vm-rig'), heap0 = performance.memory ? performance.memory.usedJSHeapSize : 0;
  reset('pulse');
  for (const id of ids) G.self.ammo[id] = C.WEAPONS[id].mag;
  let nextFire = 0, downUntil = 0;
  for (let f = 0; f < frames; f++) {
    try {
      const s = G.self, w = s.weapon, W = C.WEAPONS[w], r = rnd();
      s.yaw = (s.yaw + Math.sin(f * 0.013) * 2.2 + 360) % 360; s.pitch = Math.sin(f * 0.007) * 25;
      s.speed = r < 0.5 ? 4.4 : 0; s.vx = s.speed; s.vz = 0;
      s.ads = Math.max(0, Math.min(1, s.ads + (Math.sin(f * 0.004) > 0.3 && !s.reloadUntil ? 0.09 : -0.09)));
      if (s.reloadUntil && clock >= s.reloadUntil) { s.ammo[w] = W.mag; s.reloadUntil = 0; }
      if (!s.alive && clock >= downUntil) { s.alive = true; bus.emit('spawn', { id: 'host', x: s.x, z: s.z, yaw: s.yaw, me: true }); }
      if (s.alive && G.phase === 'play') {
        if (!s.reloadUntil && clock >= nextFire && r < 0.35) {
          if (s.ammo[w] > 0) { shoot(w); nextFire = clock + W.gap; res.shots++; } else { bus.emit('dry', {}); nextFire = clock + 0.3; }
        }
        if (!s.reloadUntil && s.ammo[w] < W.mag && (s.ammo[w] === 0 || r > 0.995)) {
          s.reloadUntil = clock + W.reload; s.reloadDur = W.reload; bus.emit('reload', { by: 'host', w, dur: W.reload, mine: true }); res.reloads++;
        }
        if (r > 0.35 && r < 0.357) {                          // swap, sometimes in the middle of a reload or another swap
          const to = ids[(rnd() * ids.length) | 0];
          if (to !== w) { s.weapon = to; s.reloadUntil = 0; s.reloadDur = 0; bus.emit('swap', { by: 'host', w: to, mine: true }); res.swaps++; }
        }
        if (r > 0.36 && r < 0.364) { bus.emit('gadget', { by: 'host', g: ['nade', 'flash', 'shield', 'turret', 'strike', 'rocket'][(rnd() * 6) | 0], mine: true }); res.gadgets++; }
        if (r > 0.37 && r < 0.3712) { s.alive = false; downUntil = clock + 1.2; res.downs++; }
      }
      if (f % 997 === 0) G.cfg.lefty = !G.cfg.lefty;
      if (f % 1499 === 0) { R.quality = (R.quality + 1) % 3; bus.emit('quality', { level: R.quality }); }
      if (f % 2503 === 0) { G.phase = 'lobby'; bus.emit('phase', { from: 'play', to: 'lobby' }); }
      if (f % 2503 === 30) { G.phase = 'countdown'; bus.emit('phase', { from: 'lobby', to: 'countdown' }); }
      if (f % 2503 === 90) { G.phase = 'play'; bus.emit('phase', { from: 'countdown', to: 'play' }); }
      G.profile.skin = C.SKINS[((f / 3001) | 0) % C.SKINS.length].id;
      tick(rnd() < 0.02 ? 0.05 : 1 / 60);
      const e = rig.matrix.elements;
      for (let i = 0; i < 16; i++) if (!(e[i] === e[i]) || Math.abs(e[i]) > 50) { res.bad++; break; }
      if (f % 250 === 0) { const c = cost(); if (c.calls > res.maxCalls) res.maxCalls = c.calls; }
    } catch (err) { if (res.errors.length < 5) res.errors.push('frame ' + f + ': ' + String(err && err.stack || err).slice(0, 300)); }
  }
  if (performance.memory) res.heapMB = +((performance.memory.usedJSHeapSize - heap0) / 1048576).toFixed(2);
  R.quality = +(query.get('q') || 2); bus.emit('quality', { level: R.quality });
  G.profile.skin = query.get('skin') || 'stock';
  return res;
}

const LOOK = { mk: 1 };          // what the next pose wears: set from the step name
const STYLES = ['stock', 'hazard', 'digital', 'carbon', 'gold', 'neon', 'magma', 'prism'];
window.__step = (name) => {
  const [pose, w, skin, mk, beam] = name.split('-');
  if (pose === 'soak') { soakResult = soak(+(w || 6000)); POSES.hip('pulse'); draw(); return; }
  G.profile.skin = skin || query.get('skin') || 'stock'; G.profile.beam = beam || query.get('beam') || 'stock'; LOOK.mk = +mk || 1;
  if (pose === 'skins') { skins(w || 'pulse', C.SKINS.map((k) => k.id), 3); draw(); return; }
  if (pose === 'styles') { skins(w || 'pulse', STYLES, 3); draw(); return; }
  if (pose === 'marks') { skins(w || 'pulse', [G.profile.skin, G.profile.skin, G.profile.skin], 3, [1, 2, 3], [0.62, -0.42, 0.05]); draw(); return; }
  (POSES[pose] || POSES.hip)(w || 'pulse');
  draw();
};
/** A grid of copies of blaster `w`, one per finish id (and upgrade mark), seen from the left rear quarter. */
function skins(w, ids, cols, mks, rot) {
  reset(w);
  dbg().pose = { p: [0, -9, 0], r: [0, 0, 0] };
  run(0.1); tick(1.7);                                       // let the moving finishes show a mid-cycle frame
  inspect = true;
  const rows = Math.ceil(ids.length / cols), mz = Math.abs(dbg().info(w).muzzle[2]), span = mz + 0.34, dx = span * (rot ? 0.62 : 0.96), r = rot || [0.2, -1.12, 0.1];
  const dy = Math.min(0.3, Math.max(0.215, cols * dx / inspectCam.aspect / rows));
  dbg().lineup(w, ids, (g, i) => {
    const col = i % cols, row = Math.floor(i / cols), n = row === rows - 1 ? ids.length - row * cols : cols;      // a short last row is centred
    g.position.set((col - (n - 1) / 2) * dx - (rot ? 0 : (mz - 0.3) * 0.42), ((rows - 1) / 2 - row) * dy + 0.025, 0); g.rotation.set(r[0], r[1], r[2]);
  }, mks);
  const fov = 30, needW = cols * dx + 0.04, needH = rows * dy + 0.02, tan = Math.tan(fov * DEG / 2);
  inspectCam.fov = fov; inspectCam.updateProjectionMatrix();
  inspectCam.position.set(0, 0, Math.max(needH / (2 * tan), needW / (2 * tan * inspectCam.aspect))); inspectCam.lookAt(0, 0, 0); inspectCam.updateMatrixWorld(true);
}

bus.on('resize', () => { resize(); draw(); });
resize();
try { POSES.hip('pulse'); draw(); } catch (e) { console.error(e); window.__err = String(e && e.stack || e); }
if (query.has('live')) {
  let last = performance.now();
  const loop = (t) => { requestAnimationFrame(loop); const dt = Math.min(0.05, (t - last) / 1000); last = t; tick(dt); draw(); };
  requestAnimationFrame(loop);
}
window.__ready = true;
