// Demo for src/render/props.js — a stand-in Engine (SPEC 6.7 lighting, dusk yard) with fake G state and bus events.
//   node tools/shot.cjs demo/props.demo.js --steps turret-idle,drop-land-energy,zone-half,all --w 844 --h 390
// Steps: see STEPS below. Prefix a step with "ar-" to draw it over a bright fake camera image. --query "q=0|1|2" sets R.quality.
import { Props } from '../src/render/props.js';
import { G, resetSelf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';

const query = new URLSearchParams(window.location.search);
const dom = { stage: document.getElementById('stage'), gl: document.getElementById('gl'), hud: document.getElementById('hud'), screens: document.getElementById('screens'), cam: document.getElementById('cam'), toasts: document.getElementById('toasts') };
View.init(dom.stage);

// ---------- stand-in engine ----------
const renderer = new THREE.WebGLRenderer({ canvas: dom.gl, antialias: true, alpha: true });
renderer.setPixelRatio(1); renderer.setSize(View.w, View.h, false);
renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene(), world = new THREE.Group(), yard = new THREE.Group();
const camera = new THREE.PerspectiveCamera(62, View.w / View.h, 0.08, 500); camera.rotation.order = 'YXZ';
scene.add(world, yard, camera);
scene.add(new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8));
const key = new THREE.DirectionalLight(0xffd9a8, 1.15); key.position.set(-40, 55, -35); scene.add(key);

if (query.get('shadow') === '1') {                        // what a high-quality Engine may do: a shadow map from the key light
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 160 }); key.shadow.bias = -0.0006;
}
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec3 vD; void main(){ float h = normalize(vD).y;
    vec3 c = mix(vec3(0.98, 0.55, 0.24), vec3(0.42, 0.24, 0.42), smoothstep(0.0, 0.1, h));
    c = mix(c, vec3(0.13, 0.12, 0.3), smoothstep(0.05, 0.3, h)); c = mix(c, vec3(0.03, 0.045, 0.13), smoothstep(0.25, 0.8, h));
    c = mix(c, vec3(0.03, 0.03, 0.05), smoothstep(0.0, -0.04, h)); gl_FragColor = vec4(c, 1.0); }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 16), skyMat); scene.add(sky);
const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(sky.geometry, skyMat));
const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(envScene, 0.04).texture;
scene.environment = env; scene.fog = new THREE.FogExp2(0x1f2140, 0.011);

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
const rng = U.makeRng(7);
const asphalt = canvasTex(512, 512, (x, w, h) => {
  x.fillStyle = '#2a2b2f'; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) { const v = 20 + rng() * 60 | 0; x.fillStyle = `rgba(${v},${v},${v + 4},${0.25 + rng() * 0.4})`; x.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2); }
  for (let i = 0; i < 14; i++) { const g = x.createRadialGradient(rng() * w, rng() * h, 0, rng() * w, rng() * h, 60 + rng() * 90); g.addColorStop(0, 'rgba(8,8,12,0.5)'); g.addColorStop(1, 'rgba(8,8,12,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h); }
}, [14, 10]);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 120), new THREE.MeshStandardMaterial({ map: asphalt, color: 0x9a9aa2, roughness: 0.46, metalness: 0, envMapIntensity: 0.6 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; yard.add(ground);
const pool = canvasTex(128, 128, (x) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,170,90,0.16)'); g.addColorStop(0.5, 'rgba(255,150,70,0.06)'); g.addColorStop(1, 'rgba(255,140,60,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); });
for (const [px, pz] of [[-12, -4], [10, 6], [-2, 14], [20, -12], [-24, 10], [2, -16]]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshBasicMaterial({ map: pool, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(px, 0.012, pz); yard.add(m);
}
const boxes = new THREE.Group(), stage = new THREE.Group(); yard.add(boxes, stage);
const KIND_COL = { container: 0x7a3f33, crate: 0x8a6f47, barrier: 0x9a9a92, wall: 0x85857e, sandbag: 0x9c8a62, tower: 0x3b4046, plywood: 0xb89662 };
for (const b of Arena.ARENA.boxes) {
  const col = b.kind === 'container' ? [0x7a3f33, 0x33506f, 0x41604a][b.id % 3] : KIND_COL[b.kind];
  const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), new THREE.MeshStandardMaterial({ color: new THREE.Color(col).convertSRGBToLinear(), roughness: 0.75, metalness: b.kind === 'container' ? 0.4 : 0, envMapIntensity: 0.6 }));
  m.position.set(b.x, b.h / 2, b.z); boxes.add(m);
}
function prop(w, h, d, x, z, col, metal) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: new THREE.Color(col).convertSRGBToLinear(), roughness: 0.75, metalness: metal || 0, envMapIntensity: 0.6 }));
  m.position.set(x, h / 2, z); stage.add(m); return m;
}
prop(12.2, 2.6, 2.5, -7, -11, 0x7a3f33, 0.4); prop(6.1, 2.6, 2.5, 9, -12, 0x33506f, 0.4); prop(3.2, 1.1, 0.6, 5.5, -6.5, 0x9a9a92); prop(1.4, 1.4, 1.4, -6.5, -6.5, 0x8a6f47);
for (let i = 0; i < 40; i++) {                            // skyline
  const a = (i / 40) * Math.PI * 2, h = 8 + rng() * 26, m = new THREE.Mesh(new THREE.BoxGeometry(10 + rng() * 14, h, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x191a2c).convertSRGBToLinear(), fog: false }));
  m.position.set(Math.cos(a) * 150, h / 2, Math.sin(a) * 150); m.lookAt(0, h / 2, 0); yard.add(m);
}
// a 1.8 m figure for scale
const dummy = new THREE.Group(), dMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0x5a6068).convertSRGBToLinear(), roughness: 0.8, envMapIntensity: 0.6 });
const dBody = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 1.46, 10), dMat); dBody.position.y = 0.73;
const dHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), dMat); dHead.position.y = 1.64; dummy.add(dBody, dHead); yard.add(dummy); dummy.visible = false;

// bright fake camera image for the AR variant
const fake = document.createElement('div');
fake.style.cssText = 'position:fixed;inset:0;display:none;background-size:cover;background-position:center';
document.body.insertBefore(fake, dom.stage);
(function paintFakeCamera() {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'), r = U.makeRng(3);
  let g = x.createLinearGradient(0, 0, 0, 380); g.addColorStop(0, '#9fc8f2'); g.addColorStop(1, '#f3f7fb'); x.fillStyle = g; x.fillRect(0, 0, 1280, 380);
  x.fillStyle = '#fffef6'; x.beginPath(); x.arc(980, 110, 70, 0, 7); x.fill();
  for (let i = 0; i < 9; i++) { x.fillStyle = ['#e9e2d2', '#d9d3c6', '#efe9dc'][i % 3]; const bw = 110 + r() * 120, bh = 90 + r() * 170, bx = i * 150 - 30; x.fillRect(bx, 372 - bh, bw, bh); x.fillStyle = 'rgba(90,110,130,0.55)'; for (let wy = 372 - bh + 14; wy < 350; wy += 30) for (let wx = bx + 12; wx < bx + bw - 20; wx += 28) x.fillRect(wx, wy, 14, 16); }
  for (let i = 0; i < 14; i++) { x.fillStyle = ['#5d8a4a', '#6c9a55', '#4f7a42'][i % 3]; x.beginPath(); x.arc(r() * 1280, 350 + r() * 26, 30 + r() * 34, 0, 7); x.fill(); }
  g = x.createLinearGradient(0, 360, 0, 720); g.addColorStop(0, '#d9d5c9'); g.addColorStop(1, '#f2eee4'); x.fillStyle = g; x.fillRect(0, 366, 1280, 354);
  x.strokeStyle = 'rgba(120,116,104,0.35)'; x.lineWidth = 2; for (let i = -14; i <= 14; i++) { x.beginPath(); x.moveTo(640 + i * 30, 366); x.lineTo(640 + i * 240, 720); x.stroke(); }
  for (let y = 380, s = 8; y < 720; y += s, s *= 1.35) { x.beginPath(); x.moveTo(0, y); x.lineTo(1280, y); x.stroke(); }
  x.fillStyle = 'rgba(60,70,60,0.22)'; x.beginPath(); x.ellipse(260, 560, 240, 46, 0, 0, 7); x.fill();
  fake.style.backgroundImage = 'url(' + c.toDataURL('image/jpeg', 0.9) + ')';
})();

const R = { THREE, renderer, scene, camera, world, viewScene: new THREE.Scene(), viewCam: new THREE.PerspectiveCamera(50, View.w / View.h, 0.01, 10), quality: query.has('q') ? +query.get('q') : 1, isAR: false, env, shake() {}, toScreen() {}, muzzle: null };
const ctx = { G, bus, View, Store: null, C, Arena, U, Flow: null, dom, mods: {}, query, R };
bus.on('resize', ({ w, h }) => { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); });

// ---------- fake match state ----------
G.profile = { slots: C.DEFAULT_SLOTS, cfg: {} }; G.cfg = {};
function player(id, team, bot, x, z) { G.players.set(id, { id, name: id, team, bot, x, z, rx: x, rz: z, alive: true, hp: 100 }); }
function baseState(mode) {
  bus.emit('phase', { from: 'play', to: 'countdown' });               // clears the props
  G.phase = 'play'; G.world = 'sim'; G.role = 'solo'; G.paused = false; G.meId = 'host'; G.set.mode = mode || 'team';
  const teams = C.MODES[G.set.mode].teams;
  G.players.clear(); player('host', teams ? 1 : 0, 0, 0, 0); player('p2', teams ? 1 : 0, 0, 3, 3); player('b1', teams ? 2 : 0, 2, 8, -8); player('b2', teams ? 2 : 0, 3, -6, -10);
  G.ents = { turrets: [], drops: [], zone: null, wave: null };
  resetSelf(); G.self.energy = 6; G.self.aim.ok = false;
  dummy.visible = false; boxes.visible = false; stage.visible = true; R.muzzle = null;
}
function arena() { boxes.visible = true; stage.visible = false; }
function scale(x, z) { dummy.visible = true; dummy.position.set(x, 0, z); }
let clock = 50, frozen = false, ar = false;
function tick(dt) { clock += dt; G.now = clock; G.dt = dt; Props.update(dt, clock); }
function ff(sec) { for (let t = 0; t < sec - 1e-6; t += 1 / 60) tick(1 / 60); }
function eye(x, y, z, tx, ty, tz, fov) {
  camera.fov = fov || 62; camera.updateProjectionMatrix(); camera.position.set(x, y, z); camera.lookAt(tx, ty, tz); camera.updateMatrixWorld(true);
  G.self.x = x; G.self.z = z;
}
function setAR(on) {
  ar = on; R.isAR = on; yard.visible = !on; sky.visible = !on; scene.fog = on ? null : new THREE.FogExp2(0x1f2140, 0.011);
  renderer.setClearColor(0x000000, on ? 0 : 1); fake.style.display = on ? 'block' : 'none'; G.world = on ? 'ar' : 'sim';
}
const turret = (id, owner, team, x, z, yaw, hp) => ({ id, owner, team, x, z, yaw, hp: hp == null ? 90 : hp });
const drop = (id, kind, x, z, state) => ({ id, kind, x, z, state });

// ---------- steps
const T4 = () => eye(2.6, 1.45, 3.1, 0, 0.62, 0);        // 4 m from the origin, standing
const STEPS = {
  // turret, 4 m
  'turret-deploy'() { T4(); G.ents.turrets = [turret('t1', 'host', 1, 0, 0, 30)]; ff(0.4); },
  'turret-idle'() { T4(); G.ents.turrets = [turret('t1', 'host', 1, 0, 0, 30)]; ff(1.6); },
  'turret-fire'() {
    eye(3.9, 1.45, 0.9, -0.6, 0.75, -0.6); G.ents.turrets = [turret('t1', 'host', 1, 0, 0, 340)]; ff(1.4);
    bus.emit('turret', { op: 'fire', id: 't1', to: [-4.2, 1.1, -11.5], hit: true }); ff(0.25);
    bus.emit('turret', { op: 'fire', id: 't1', to: [-4.2, 1.1, -11.5], hit: true }); ff(0.02);
  },
  'turret-fire-at-me'() {
    eye(1.2, 1.5, 5.6, 0, 0.8, 0); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 170)]; ff(1.4);
    bus.emit('turret', { op: 'fire', id: 't1', to: [1.5, 1.2, 6.2], hit: false }); ff(0.022);
  },
  'turret-damaged'() { T4(); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 100, 90)]; ff(1.3); G.ents.turrets[0].hp = 22; ff(1.32); },
  'turret-wreck'() { T4(); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 100)]; ff(1.3); bus.emit('turret', { op: 'die', id: 't1' }); G.ents.turrets = []; ff(0.8); },
  'turret-expire'() { T4(); G.ents.turrets = [turret('t1', 'host', 1, 0, 0, 30)]; ff(1.3); bus.emit('turret', { op: 'expire', id: 't1' }); G.ents.turrets = []; ff(0.62); },
  // turret, detail and other sides
  'turret-close'() { eye(1.05, 1.0, 1.5, 0, 0.66, 0); G.ents.turrets = [turret('t1', 'host', 1, 0, 0, 20)]; ff(1.6); },
  'turret-front'() { eye(0.5, 1.0, -1.9, 0, 0.66, 0); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 0)]; ff(1.6); },
  'turret-side'() { eye(-2.2, 0.9, 0.5, 0, 0.62, 0); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 0)]; ff(1.6); },
  'turret-back'() { eye(-1.2, 1.5, 2.6, 0, 0.62, 0); G.ents.turrets = [turret('t1', 'b1', 2, 0, 0, 0)]; ff(1.6); },
  'turret-ffa'() { baseState('ffa'); eye(0, 1.5, 5.2, 0, 0.7, 0); G.ents.turrets = [turret('t1', 'host', 0, -1.4, 0, 20), turret('t2', 'b1', 0, 1.4, 0, 340)]; scale(0, -1.6); ff(1.6); },
  // turret, 25 m: deploying, idle, firing, damaged, wreck (left to right)
  'turret-far'() {
    eye(0, 1.62, 21, 0, 1.1, -4);
    G.ents.turrets = [turret('t2', 'host', 1, -3, -4, 140), turret('t3', 'b1', 2, 0, -4, 175), turret('t4', 'b2', 2, 3, -4, 200), turret('t5', 'b2', 2, 6, -4, 90)]; ff(1.3);
    G.ents.turrets[2].hp = 22; bus.emit('turret', { op: 'die', id: 't5' }); G.ents.turrets.pop(); ff(0.9);
    G.ents.turrets.unshift(turret('t1', 'host', 1, -6, -4, 150)); ff(0.42);
    bus.emit('turret', { op: 'fire', id: 't3', to: [-1.5, 1.2, 14], hit: false }); ff(0.03);
  },
  // supply drops
  'drop-fall'() { eye(9, 1.62, 16, 0, 7.5, 0); bus.emit('drop', { op: 'call', id: 'd1', kind: 'energy', x: 0, z: 0, eta: 6 }); G.ents.drops = [drop('d1', 'energy', 0, 0, 'falling')]; ff(4.25); },
  'drop-near'() { eye(4, 1.62, 7, 0, 3.2, 0); bus.emit('drop', { op: 'call', id: 'd1', kind: 'overcharge', x: 0, z: 0, eta: 6 }); G.ents.drops = [drop('d1', 'overcharge', 0, 0, 'falling')]; ff(5.45); },
  'chute-close'() { eye(3.2, 1.62, 5.2, 0, 4.6, 0); bus.emit('drop', { op: 'call', id: 'd1', kind: 'health', x: 0, z: 0, eta: 6 }); G.ents.drops = [drop('d1', 'health', 0, 0, 'falling')]; ff(5.1); },
  'drop-touchdown'() { eye(4, 1.62, 7, 0, 1.4, 0); bus.emit('drop', { op: 'call', id: 'd1', kind: 'health', x: 0, z: 0, eta: 6 }); G.ents.drops = [drop('d1', 'health', 0, 0, 'falling')]; ff(6); bus.emit('drop', { op: 'land', id: 'd1' }); G.ents.drops[0].state = 'ground'; ff(0.5); },
  'drop-land-energy'() { landed('energy'); },
  'drop-land-health'() { landed('health'); },
  'drop-land-overcharge'() { landed('overcharge'); },
  'crate-close'() { eye(1.5, 1.25, 1.9, 0, 0.5, 0); G.ents.drops = [drop('d1', 'health', 0, 0, 'ground')]; ff(2); },
  'drop-all'() { eye(0, 1.62, 26, 0, 2.5, 0); G.ents.drops = [drop('d1', 'energy', -6, -3, 'ground'), drop('d2', 'health', 0, -4, 'ground'), drop('d3', 'overcharge', 6, -3, 'ground')]; ff(2); },
  'drop-expire'() { eye(3.2, 1.62, 5.4, 0, 1, 0); G.ents.drops = [drop('d1', 'energy', 0, 0, 'ground')]; ff(2); G.ents.drops = []; ff(0.6 + 0.4); },
  'drop-pick'() { eye(3.2, 1.62, 5.4, 0, 1, 0); G.ents.drops = [drop('d1', 'health', 0, 0, 'ground')]; ff(2); bus.emit('drop', { op: 'pick', id: 'd1', by: 'host', me: true }); G.ents.drops = []; ff(0.14); },
  // zone
  'zone-neutral'() { zone({ owner: 0, cap: 0, prog: 0 }); },
  'zone-mine'() { zone({ owner: 1, cap: 0, prog: 0 }); },
  'zone-enemy'() { zone({ owner: 2, cap: 0, prog: 0 }); },
  'zone-half'() { zone({ owner: 1, cap: 2, prog: 0.55 }); },
  'zone-contested'() { zone({ owner: 1, cap: 0, prog: 0.3, contested: true }); },
  'zone-top'() { eye(0, 15, 9, 0, 0, -0.5); G.ents.zone = { x: 0, z: 0, r: 5, owner: 0, cap: 1, prog: 0.4, contested: false }; ff(2.2); },
  'zone-inside'() { eye(1.5, 1.62, 2.5, -3, 1.2, -6); G.ents.zone = { x: 0, z: 0, r: 5, owner: 2, cap: 1, prog: 0.7, contested: false }; ff(2); },
  'zone-far'() { eye(0, 1.62, 32, 0, 2, 0); G.ents.zone = { x: 0, z: 0, r: 5, owner: 2, cap: 1, prog: 0.35, contested: false }; ff(2.2); },
  'zone-move'() { eye(4, 4.5, 24, 2, 0.5, 0); G.ents.zone = { x: -6, z: 0, r: 5, owner: 2, cap: 0, prog: 0, contested: false }; ff(2); bus.emit('zone', { op: 'move', team: 0, x: 8, z: -2 }); G.ents.zone = { x: 8, z: -2, r: 5, owner: 0, cap: 0, prog: 0, contested: false }; ff(0.45); },
  'zone-cap'() { eye(6, 3.2, 15, 0, 1.2, 0); G.ents.zone = { x: 0, z: 0, r: 5, owner: 0, cap: 1, prog: 0.98, contested: false }; ff(2); G.ents.zone.owner = 1; G.ents.zone.cap = 0; G.ents.zone.prog = 0; bus.emit('zone', { op: 'cap', team: 1, x: 0, z: 0, mine: true }); ff(0.2); },
  // thrown gadgets
  'nade-arc'() { eye(5, 1.62, 6, -1.5, 1.8, -1); bus.emit('gadget', { by: 'b1', g: 'nade', from: [-7, 1.5, 3], to: [3, 0, -4], dur: 0.8 }); ff(0.42); },
  'nade-rest'() { eye(1.3, 1.5, 1.8, 0, 0.1, 0); bus.emit('gadget', { by: 'b1', g: 'nade', from: [-7, 1.5, 3], to: [0, 0, 0], dur: 0.8 }); ff(1.33); },
  'flash-rest'() { eye(1.3, 1.5, 1.8, 0, 0.1, 0); bus.emit('gadget', { by: 'host', g: 'flash', from: [-7, 1.5, 3], to: [0, 0, 0], dur: 0.7, mine: true }); ff(0.87); },
  'nade-close'() { eye(0.5, 0.5, 0.7, 0, 0.07, 0); bus.emit('gadget', { by: 'b1', g: 'nade', from: [-3, 1.5, 3], to: [-0.14, 0, 0], dur: 0.8 }); bus.emit('gadget', { by: 'b1', g: 'flash', from: [3, 1.5, 3], to: [0.14, 0, 0], dur: 0.8 }); ff(1.42); },
  'nade-far'() { eye(0, 1.62, 30, 0, 1, 0); bus.emit('gadget', { by: 'b1', g: 'nade', from: [-7, 1.5, 3], to: [-2, 0, 0], dur: 0.8 }); bus.emit('gadget', { by: 'b1', g: 'flash', from: [7, 1.5, 3], to: [2, 0, 0], dur: 0.7 }); ff(0.92); },
  // rocket
  'rocket'() { eye(2, 1.62, 13, -1, 1.9, 0); bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-17, 1.5, 1.5], d: [0.995, 0.03, -0.09], speed: 30, maxT: 2.3 }); ff(0.6); },
  'rocket-close'() { eye(1.2, 1.5, 3.2, -0.6, 1.5, 0); bus.emit('gadget', { by: 'p2', g: 'rocket', from: [-9, 1.45, 0], d: [1, 0.004, 0], speed: 30, maxT: 2.3 }); ff(0.3); },
  // my own rocket and grenade, first person (the host launches both from my eye line)
  'rocket-mine-go'() { mine('rocket', 0.05, true); },
  'rocket-mine'() { mine('rocket', 0.3, false); },
  'rocket-mine-far'() { mine('rocket', 1.0, true); },
  'nade-mine-go'() { mine('nade', 0.1); },
  'nade-mine'() { mine('nade', 0.45); },
  'rocket-incoming'() { eye(0, 1.62, 14, 0, 1.6, 0); bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-1.5, 1.5, -22], d: [0.05, 0.004, 1], speed: 30, maxT: 2.3 }); ff(0.75); },
  // airstrike
  'strike-mark'() { eye(-10, 1.62, 24, 0, 0.8, 0); bus.emit('gadget', { by: 'b1', g: 'strike', to: [0, 0, 0], dur: 3 }); ff(1.75); },
  'strike-top'() { eye(0, 16, 15, 0, 0, 0); bus.emit('gadget', { by: 'b1', g: 'strike', to: [0, 0, 0], dur: 3 }); ff(1.9); },
  'strike-inside'() { eye(3, 1.62, 5, -2, 1.1, -3); bus.emit('gadget', { by: 'b1', g: 'strike', to: [0, 0, 0], dur: 3 }); ff(2.35); },
  'strike-friendly'() { eye(3, 1.62, 5, -2, 1.1, -3); bus.emit('gadget', { by: 'p2', g: 'strike', to: [0, 0, 0], dur: 3 }); ff(2.35); },
  'strike-streak'() {
    eye(-10, 1.62, 26, 0, 6, 0); bus.emit('gadget', { by: 'b1', g: 'strike', to: [0, 0, 0], dur: 3 }); ff(3);
    bus.emit('boom', { kind: 'strike', p: [2.5, 0, -1.5], r: 9 }); ff(0.4); bus.emit('boom', { kind: 'strike', p: [-3, 0, 2], r: 9 }); ff(0.06);
  },
  // my aim marker (only the pro layout on the range has one)
  'aim'() { G.cfg.controls = 'pro'; eye(0, 1.62, 9, 0.6, 0.2, 0); G.self.aim = { ok: true, x: 0.6, z: 0.5, dist: 8.6 }; G.self.energy = 5; ff(1); },
  'aim-far'() { G.cfg.controls = 'pro'; eye(0, 1.62, 26, 0.6, 1.2, 0); G.self.aim = { ok: true, x: 0.6, z: 0.5, dist: 25.5 }; G.self.energy = 5; ff(1); },
  // everything
  'far30'() {                                            // what can I read from 30 m?
    eye(0, 1.62, 30, 0, 1.5, 0);
    G.ents.turrets = [turret('t1', 'host', 1, -9, 0, 150), turret('t2', 'b1', 2, -6, 0, 200)];
    G.ents.drops = [drop('d1', 'health', 9, 0, 'ground')];
    G.ents.zone = { x: 0, z: -4, r: 5, owner: 2, cap: 0, prog: 0, contested: false };
    bus.emit('gadget', { by: 'b1', g: 'nade', from: [-2, 1.5, 6], to: [3.5, 0, 2], dur: 0.8 }); ff(1.2);
  },
  'all'() { busy(false); },
  'arena'() { busy(true); },
};
/** Me, standing at (0, 12) looking north over the stage, using a gadget. `hand` fakes the view model's muzzle. */
function mine(g, after, hand) {
  eye(0, 1.62, 12, 0.4, 1.2, -6); scale(3.5, -3);
  if (hand) R.muzzle = (out) => out.set(0.25, -0.2, -0.62).applyMatrix4(camera.matrixWorld);
  const d = new THREE.Vector3(); camera.getWorldDirection(d);
  if (g === 'rocket') bus.emit('gadget', { by: 'host', g, from: [0, 1.5, 12], d: [d.x, d.y, d.z], speed: 30, maxT: 2.3, mine: true });
  else bus.emit('gadget', { by: 'host', g, from: [0, 1.42, 12], to: [0.8, 0, -1], dur: 0.8, mine: true });
  ff(after);
}
function landed(kind) { eye(4.6, 1.62, 7.6, 0, 1.9, 0); bus.emit('drop', { op: 'call', id: 'd1', kind, x: 0, z: 0, eta: 6 }); G.ents.drops = [drop('d1', kind, 0, 0, 'falling')]; ff(6.02); bus.emit('drop', { op: 'land', id: 'd1' }); G.ents.drops[0].state = 'ground'; ff(2.4); }
function zone(z) { eye(7, 2.4, 13.5, 0, 1.3, 0); G.ents.zone = { x: 0, z: 0, r: 5, contested: false, ...z }; ff(2.2); }
/** SPEC budget scene: 2 turrets, 2 drops, zone, 3 projectiles, strike. `real` puts it in the arena blockout. */
function busy(real) {
  if (real) { arena(); eye(-9, 9.5, 27, 0, 0.5, 1); } else eye(-3, 1.62, 21, 1, 2.6, -2);
  G.ents.zone = { x: 0, z: 0, r: 5, owner: 2, cap: 1, prog: 0.4, contested: false };
  G.ents.turrets = [turret('t1', 'host', 1, -6, 9, 30), turret('t2', 'b1', 2, 6.5, 6.5, 250, 30)];
  bus.emit('drop', { op: 'call', id: 'd2', kind: 'overcharge', x: 12, z: -9, eta: 6 });
  G.ents.drops = [drop('d1', 'health', -10.5, 5.5, 'ground'), drop('d2', 'overcharge', 12, -9, 'falling')];
  ff(1.2);
  bus.emit('gadget', { by: 'b2', g: 'strike', to: [-16, 0, -14], dur: 3 });
  ff(1.9);
  bus.emit('gadget', { by: 'b1', g: 'nade', from: [8, 1.5, -6], to: [-1.5, 0, 11], dur: 0.8 });
  bus.emit('gadget', { by: 'host', g: 'flash', from: [-3, 1.5, 20], to: [3.5, 0, 10], dur: 0.7, mine: true });
  ff(0.3);
  bus.emit('gadget', { by: 'b1', g: 'rocket', from: [22, 2.2, 5], d: [-0.99, 0.01, 0.1], speed: 30, maxT: 2.3 });
  bus.emit('turret', { op: 'fire', id: 't1', to: [3, 1.1, -2], hit: true });
  ff(0.42);
  bus.emit('turret', { op: 'fire', id: 't1', to: [3, 1.1, -2], hit: true }); ff(0.03);
}

const log = {};
function measure(name) {
  const root = world.getObjectByName('props');
  renderer.render(scene, camera); const all = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
  root.visible = false; renderer.render(scene, camera); const rest = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
  root.visible = true;
  log[name] = { propsCalls: all.calls - rest.calls, propsTris: all.tris - rest.tris, sceneCalls: all.calls };
}
window.__step = (name) => {
  const wantAR = name.startsWith('ar-'), key2 = wantAR ? name.slice(3) : name;
  if (!STEPS[key2]) throw new Error('unknown step ' + name);
  setAR(wantAR); baseState('team'); frozen = false;
  STEPS[key2]();
  if (wantAR) G.world = 'ar';
  tick(1e-4); frozen = true; measure(name);
};
window.__info = () => ({ quality: R.quality, size: [View.w, View.h], steps: log, programs: renderer.info.programs.length, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures });
/** Instances drawn per batch right now (0 when the batch is hidden). */
function counts() {
  const out = {};
  for (const m of world.getObjectByName('props').children) out[m.name.replace('props-', '')] = m.visible ? (m.isInstancedMesh ? m.count : m.geometry.instanceCount) : 0;
  return out;
}
/** Draw calls and triangles of the props alone, in the main pass. */
function cost() { measure('_'); const c = log._; delete log._; return c; }
window.__demo = { G, bus, R, Props, tick, ff, eye, baseState, setAR, STEPS, world, renderer, scene, camera, counts, cost, turret, drop, freeze(on) { frozen = on; } };

Props.init(ctx, R);
baseState('team'); setAR(false); eye(2.5, 1.25, 3.1, 0, 0.55, 0);
let last = performance.now();
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t;
  if (frozen) Props.update(0, clock); else tick(dt);
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
window.__ready = true;
