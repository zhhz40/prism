// Prism Tag v2 — renderer, cameras, lights, reflections, the film (tone curve and grade), adaptive quality, the camera rig.
// Contract: SPEC.md 6.7. The training range itself, with its sky, is drawn by arena3d.js.
import { EYE, END_MOMENT, WEAPONS } from '../core/const.js';
import { clamp, lerp, damp, DEG } from '../core/util.js';
import { ray as castRay } from '../core/arena.js';
import { Vision } from '../client/vision.js';
import { selfZoom } from '../client/zoom.js';
import { makeGovernor, ladderFor, gpuClass, LADDER, ratioOf } from './governor.js';
import { makeOrder } from './order.js';
import { makeWarmer } from './warm.js';
import { ROOM_ENV } from './roomenv.js';
import { makeSoftShadows, makeShadowRest } from './floor.js';
import { makeFinish } from './finish.js';
import { FILM, filmSoft, filmSlot, filmBlack, filmLift } from './film.js';
import { reflect } from './reflect.js';
import { makeLightMap, clearLightMap, makeLight, lightLook, lightSolve, lightView, lightCells, makeLightEnv, viewStep, tintShare, handHue, keyWant, makeKeyHold, glareStep, glareAt } from './roomlight.js';
import { makeNight, makeGlow, makeDusk, shown } from './night.js';
import { calmer } from '../core/calm.js';

const FOV_HIP = 62, FOV_VIEW = 50, FOV_MENU = 46, NEAR = 0.12, FAR = 1500;
const SKY_CLEAR = 0x9fb3c6;                    // behind the range until its sky is there
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
/** Directions towards the key light: a high window in the real world, the afternoon sun on the range (as it was baked). */
const KEYS = { ar: unit([-0.42, 0.86, -0.3]), sim: unit([-0.42, 0.743, 0.52]) };
const KEY_DIR = KEYS.ar;

const GONE_MS = 6000;                     // the phone took the 3D view away and has not given it back for so long: say so
const WARM_MS = 6, WARM_GO = 8;        // ms a frame for getting things onto the graphics chip: in the menus, and in the 3-2-1
const FIRST_MAX = 5;                   // s the first picture may wait for its shaders (the menu's own page is up meanwhile)

// ---------------------------------------------------------------- light from the camera picture (SPEC 13.20) ----
// What is drawn over the camera picture is lit like the room the picture shows. About once a second Vision.tone() gives
// the mean brightness and colour of the picture (8 x 8 px, four numbers); lightFor() turns them into a light and
// lightStep() moves the light there over about a second, so nothing flickers. On the range the light is neutral.
const CAM_MIN = 0.35, CAM_MAX = 1.6;   // a dark room .. sunlight; 1 = neutral (a picture that averages mid-grey)
const CAM_TAU = 0.6;                   // seconds: about four fifths of the way to a new sample after one second
const CAM_TINT = 0.85;                 // how much of the picture's colour cast the light takes on: in a yellow room what is drawn is yellow too
const TINT_MIN = 0.6, TINT_MAX = 1.5;
const CAM_EXPO = 0.4;                  // share of `level` (as an exponent) applied as exposure; the rest goes to the lamps
const BASES = {
  ar: { exposure: 1, hemi: 0.42, key: 1.25, vHemi: 0.38, vKey: 1.35, env: 0.5, sky: 0xe6ebf2, ground: 0x6b6258, lamp: 0xfff1de },
  sim: { exposure: 1, hemi: 0.34, key: 1.86, vHemi: 0.34, vKey: 1.86, env: 1, sky: 0xb9cdf0, ground: 0x8a7455, lamp: 0xffeccf,
    vGround: 0xe6cda2 },                 // the weapon hangs over sunlit stone: facing the sun it is lit from below, not black
};
let BASE = BASES.ar;
/** The light everything over the camera picture is lit with. One object for good: read it, never replace it.
 *  level: 1 neutral, CAM_MIN in a dark room .. CAM_MAX in sunlight; r, g, b: a tint around 1 (TINT_MIN .. TINT_MAX). */
const CAM = { level: 1, r: 1, g: 1, b: 1 }, CAM_TO = { level: 1, r: 1, g: 1, b: 1 };
/** Camera sample -> light. luma, r, g, b = means of the picture (0..255, as displayed). Pure; writes and returns out. */
function lightFor(luma, r, g, b, out) {
  out.level = 1; out.r = 1; out.g = 1; out.b = 1;
  if (!(luma >= 0) || !(luma <= 255)) return out;
  const lin = Math.pow(luma / 255, 2.2);                              // about linear light; 0.18 is a mid-grey picture
  out.level = clamp(Math.round(Math.cbrt(lin / 0.18) * 1000) / 1000, CAM_MIN, CAM_MAX);
  const u = clamp((luma - 10) / 35, 0, 1), k = CAM_TINT * u * u * (3 - 2 * u);   // a black picture has only colour noise
  if (!(k > 0) || !(r >= 0 && g >= 0 && b >= 0)) return out;
  let tr = clamp(1 + k * (r / luma - 1), TINT_MIN, TINT_MAX), tg = clamp(1 + k * (g / luma - 1), TINT_MIN, TINT_MAX), tb = clamp(1 + k * (b / luma - 1), TINT_MIN, TINT_MAX);
  for (let i = 0; i < 3; i++) {                                       // a tint changes the colour, not how bright things are
    const y = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;
    tr = clamp(tr / y, TINT_MIN, TINT_MAX); tg = clamp(tg / y, TINT_MIN, TINT_MAX); tb = clamp(tb / y, TINT_MIN, TINT_MAX);
  }
  out.r = tr; out.g = tg; out.b = tb;
  return out;
}
/** The lamps' share of a light level; the exposure carries the rest, so lamps x exposure = level. Whatever a module
 *  lights by itself over the camera picture (what its materials mirror, lamps of its own) takes this share and then
 *  comes out at the room's level like everything the Engine's lamps light. 1 for anything that is not a level. Pure. */
function lampShare(level) { return typeof level === 'number' && level > 0 && level < Infinity ? Math.pow(level, 1 - CAM_EXPO) : 1; }
/** One frame of smoothing (dt seconds): cur moves towards target, frame rate independent, never past it. Pure. */
function lightStep(cur, target, dt) {
  if (!(dt > 0)) return cur;
  const k = 1 - Math.exp(-dt / CAM_TAU);
  cur.level += (target.level - cur.level) * k; cur.r += (target.r - cur.r) * k; cur.g += (target.g - cur.g) * k; cur.b += (target.b - cur.b) * k;
  return cur;
}

// ---------------------------------------------------------------- the light of the place (SPEC 13.20, roomlight.js) ----
// The same sample as 64 coarse dots (Vision.grid) and the way the phone points, laid into a sphere of directions while the player
// looks round. From it: where the key light is, how strong against the rest, the colours of key, ceiling and floor, how soft the
// shadows are, and what the reflections show. All of it fades in as the sphere fills (`k`) and moves over about a second.
const RL_TAU = 1.0, RL_TURN = 0.5, KEY_LOW = 0.34;      // seconds; radians a second the key lamp walks; the lowest it stands (sine)
const ENV_MEAN = 0.5, ENV_CAST = [1.083, 0.987, 0.883];  // mean brightness and colour of the fixed room picture as the reflections show it (roomenv.js, BASES.ar.env)
const RL = {
  map: makeLightMap(), to: makeLight(), k: 0, aim: 0, keyK: 1, fillK: 1, soft: 0.12, sky: 0, share: 0.25, view: 1, viewNow: 1, hand: [1, 1, 1], stamp: 0,
  tints: [[1, 1, 1], [1, 1, 1], [1, 1, 1]],                // light from above, from below, key: what the lamps' own colours are multiplied by
  fill: [1, 1, 1], cam: [1, 1, 1], cells: new Float32Array(32 * 16 * 4), rest: [1, 1, 1], env: null, envN: 0, fwd: [0, 0, -1], spin: 0, move: [0, 0], turning: false, want: [0, 0, 0], axis: [0, 1, 0], hold: makeKeyHold(), black: 0, film: 0, glareC: [1, 1, 1],
};
const FILM_U = { noise: 0, soft: 0, chroma: 0, black: 0, sent: [-1, -1, -1, -1], at: 0, progs: -1, seed: 0, open: 0.01, cell: 1, cam: { known: false, noise: 0, soft: 0, chroma: 0, cell: 1, move: [0, 0] }, locs: typeof WeakMap === 'function' ? new WeakMap() : null };

// ---------------------------------------------------------------- menu flight ----
// Closed loop of [camera x, y, z, look x, y, z]. One key every FLIGHT_STEP seconds (uniform Catmull-Rom, so key
// spacing is pacing): a slow walk round the yard at about eye height, the sunlit side first.
const FLIGHT_STEP = 7;
const FLIGHT = [
  [-15, 2.0, 7, 6, 2.6, -14],
  [-6, 2.0, 0.6, 14, 2.4, -14],
  [3.4, 1.9, -3.4, 24, 2.4, -18],
  [13, 2.2, -5.6, 30, 2.4, -17],
  [22, 2.6, -6.5, 32, 3.0, 4],
  [26, 3.0, -0.5, 24, 3.2, 14],
  [23.5, 3.1, 6.6, 6, 3.0, 14],
  [15, 3.0, 7.2, -8, 2.8, 0],
  [4, 2.7, 7.6, -18, 3.2, -10],
  [-7.5, 2.4, 8.2, -24, 3.6, -14],
  [-16, 2.1, 9, -18, 2.8, -16],
];
function spline(a, b, c, d, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
}
/** Flight pose at time t (seconds): writes [x, y, z, lookX, lookY, lookZ] into out. No three.js needed. */
function flightPose(t, out) {
  const n = FLIGHT.length, f = (((t / FLIGHT_STEP) % n) + n) % n, i = Math.floor(f), u = f - i;
  const a = FLIGHT[(i + n - 1) % n], b = FLIGHT[i], c = FLIGHT[(i + 1) % n], d = FLIGHT[(i + 2) % n];
  for (let k = 0; k < 6; k++) out[k] = spline(a[k], b[k], c[k], d[k], u);
  return out;
}
const FLIGHT_SECONDS = FLIGHT.length * FLIGHT_STEP;

const S = {            // private engine state
  ctx: null, lost: false, world: 'sim', gov: null, order: makeOrder(), last: 0, camStamp: -1,
  flightT: 0, flightFixed: false, trauma: 0, wasAlive: true, downAt: 0, downYaw: 0, downMax: 2.8,
  matchAt: -9, wasMatch: false, hemi: null, key: null, envRoom: null, envSim: null, roomPic: null, range: null, soft: null, finish: null,
  viewSun: 1, shadowMode: '', shadowOff: false, hurry: false, restTo: 0, mobile: false, cls: 'high', chip: '', ladder: null, warm: null, first: 0, wait: false, scanAt: 0, lostAt: 0, fightAt: -99, nightDown: false, pose: [0, 0, 0, 0, 0, 0],
  vHemi: null, vKey: null, tints: null, camHave: false, camN: -1, camPin: false, camLift: 0, night: null, glow: null, dusk: makeDusk(), nightOn: false, unlit: 0, unlitN: -1, nightCalm: 0, lit: [0, 0, 0, 0, 0], pageZoom: 1, expo: 1,
};
let R = null, T = null, V3 = null;

// ---------------------------------------------------------------- reflections ----
const ENV_VS = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const ENV_FS = `uniform sampler2D tEnv; uniform float uK; varying vec3 vDir;
void main() { vec3 d = normalize(vDir); vec3 v = texture2D(tEnv, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5)).rgb; v *= v; gl_FragColor = vec4(uK * v / max(1.0 - v, 0.03), 1.0);
#include <encodings_fragment>
}`;
const filterEnv = (scene) => reflect(R.renderer, scene, 0.012, 0.1, 100);
/** The room: a small photograph of a lit room (roomenv.js). Until it is decoded a plain bright ceiling and dark floor. */
function buildRoomEnv() {
  const tex = new T.Texture(S.roomPic || undefined); tex.minFilter = T.LinearFilter; tex.generateMipmaps = false; tex.wrapS = T.RepeatWrapping;
  if (S.roomPic) tex.needsUpdate = true;
  const es = new T.Scene(), g = new T.SphereGeometry(10, 32, 16);
  const m = S.roomPic ? new T.ShaderMaterial({ uniforms: { tEnv: { value: tex }, uK: { value: BASES.ar.env } }, vertexShader: ENV_VS, fragmentShader: ENV_FS, side: T.BackSide, depthWrite: false })
    : new T.MeshBasicMaterial({ color: 0x8c8a86, side: T.BackSide });
  es.add(new T.Mesh(g, m));
  const rt = filterEnv(es); g.dispose(); m.dispose(); tex.dispose();
  return rt;
}
/** Which reflections are on: the room's over the camera picture, the sunny yard's on the range. */
function useEnv() {
  const e = (!R.isAR && S.envSim) || S.envRoom; if (!e) return;
  const tex = R.isAR && RL.env ? RL.env.texture : e.texture; R.roomLight.env = R.isAR && RL.env ? tex : null; if (R.env === tex) return;
  R.env = tex; R.scene.environment = R.env; R.viewScene.environment = R.env;
}

// ---------------------------------------------------------------- quality ----
const pixelRatio = () => ratioOf(S.ladder, S.gov, S.ctx.View.w * S.ctx.View.h, S.order.picture);
function resize() {
  const View = S.ctx.View, w = Math.max(1, View.w | 0), h = Math.max(1, View.h | 0);
  R.renderer.setPixelRatio(pixelRatio());
  R.renderer.setSize(w, h, false);
  R.camera.aspect = w / h; R.viewCam.aspect = w / h;
  R.viewCam.updateProjectionMatrix();
  S.fovNow = -1;
}
const playing = () => { const p = S.ctx.G.phase; return p === 'countdown' || p === 'play' || p === 'end'; };
/** Shadows on or off. Turning the lamp's shadow off changes every shader in the scene (a long stall), so in a match the
 *  shadow map is only emptied and left alone; the shaders change when nobody is playing. */
function setShadows() {
  const want = R.quality >= 2, r = R.renderer;
  if (!playing() || want) S.key.castShadow = want;
  const off = S.key.castShadow && !want;
  if (off && !S.shadowOff && S.key.shadow.map) {
    const was = r.getRenderTarget(); r.setRenderTarget(S.key.shadow.map); r.setClearColor(0xffffff, 1); r.clear(); r.setRenderTarget(was);
    r.setClearColor(SKY_CLEAR, R.isAR ? 0 : 1);
  }
  S.shadowOff = off; S.rest.wake(!off);
}
function applyTier(announce) {
  const q = S.ladder[S.gov.tier][1], changed = q !== R.quality;
  R.quality = q;
  setShadows();
  resize();
  Vision.calm = S.order.finder;
  if (changed && announce) S.ctx.bus.emit('quality', { level: q });
}
function chipName(gl) {
  try { const x = gl.getExtension('WEBGL_debug_renderer_info'); return String((x && gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ''); } catch (e) { return ''; }
}
function setupGovernor(now) {
  const { G, query } = S.ctx, dpr = window.devicePixelRatio || 1, mode = (G.cfg && G.cfg.quality) || 'auto';
  const forced = query && query.get ? query.get('q') : null;           // ?q=0|1|2 pins the level (demos, tests)
  const pin = forced !== null && forced !== '' && !isNaN(+forced);
  S.ladder = pin ? [[Math.min(dpr, [1, 1, 2][clamp(+forced | 0, 0, 2)]), clamp(+forced | 0, 0, 2)]] : ladderFor(dpr, S.cls, mode);
  R.steps = [...new Set(S.ladder.map((l) => l[1]))];                   // what R.quality may become on this phone: figures and weapons have the shaders of every step ready
  // A phone that is not fast starts without shadows and earns them in the menus; there the change costs nothing.
  const start = pin || mode !== 'auto' ? 0 : !S.mobile || S.cls === 'high' ? 0 : S.cls === 'mid' ? 3 : 4;
  S.gov = makeGovernor({ qualities: S.ladder.map((l) => l[1]), start, frozen: !!G.test || pin || mode === 'high', asks: mode === 'high' && !G.test && !pin, tries: S.mobile ? 1 : 2 });
  S.gov.settle(now, 3);
}
/** Is this a moment in which nobody would mind half a second of a softer picture? Not while he shoots or is hit, and not in the seconds after. */
const FIGHT = 3;
const quiet = (now) => { const G = S.ctx.G; return G.phase !== 'play' || !!G.paused || !(G.self && G.self.alive) || now - S.fightAt > FIGHT; };
/** In a match the effects may be taken away but not added: new effects mean new shaders. */
function holdEffects(on) {
  const q = S.ladder[S.gov.tier][1];
  S.gov.lo = on ? S.ladder.findIndex((l) => l[1] === q) : 0;
}

// ---------------------------------------------------------------- shadows ----
function setShadowBox(ext) {
  const cam = S.key.shadow.camera;
  cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = 20; cam.far = 190;
  cam.updateProjectionMatrix();
}
const LR = [0, 0, 0], LU = [0, 0, 0];
/** Unit vectors spanning the light's view plane (they snap the shadow box to whole texels). */
function lightAxes(k) {
  const lx = k[2], lz = -k[0], ll = Math.hypot(lx, lz); LR[0] = lx / ll; LR[1] = 0; LR[2] = lz / ll;
  LU[0] = k[1] * LR[2]; LU[1] = k[2] * LR[0] - k[0] * LR[2]; LU[2] = -k[1] * LR[0];
}
function aimShadow() {
  if (!S.key.castShadow || S.shadowOff) return;
  const mode = R.isAR ? 'ar' : 'sim', KD = KEYS[mode], ext = R.isAR ? 13 : 21;
  if (mode !== S.shadowMode) { S.shadowMode = mode; setShadowBox(ext); lightAxes(KD); }
  let cx = 0, cz = 0;
  {                                                                   // the fixed things have their shadows baked: a tight box round the player is enough
    const texel = (2 * ext) / S.key.shadow.mapSize.x, p = R.camera.position, fw = R.camera.matrixWorld.elements, hl = Math.hypot(fw[8], fw[10]) || 1, px = p.x - fw[8] / hl * ext * 0.62, pz = p.z - fw[10] / hl * ext * 0.62;
    const a = Math.round((px * LR[0] + pz * LR[2]) / texel) * texel, b = Math.round((px * LU[0] + pz * LU[2]) / texel) * texel;
    const det = LR[0] * LU[2] - LR[2] * LU[0];
    cx = (a * LU[2] - b * LR[2]) / det; cz = (b * LR[0] - a * LU[0]) / det;
  }
  S.key.target.position.set(cx, 0, cz); S.key.target.updateMatrixWorld();
  S.key.position.set(cx + KD[0] * 100, KD[1] * 100, cz + KD[2] * 100);
}

// ---------------------------------------------------------------- camera rig ----
function setFov(vfov) {
  if (Math.abs(vfov - S.fovNow) < 0.005) return;
  S.fovNow = vfov; R.camera.fov = vfov; R.camera.updateProjectionMatrix();
}
const vfovFor = (hfov, aspect) => 2 * Math.atan(Math.tan(hfov * DEG / 2) / aspect) / DEG;

function poseFlight(dt) {
  const cam = R.camera, p = S.pose;
  if (!S.flightFixed) S.flightT += dt;
  flightPose(S.flightT, p);
  cam.position.set(p[0], p[1], p[2]);
  cam.up.set(0, 1, 0); cam.lookAt(p[3], p[4], p[5]);
  setFov(cam.aspect >= 1.25 ? FOV_MENU : clamp(vfovFor(56, cam.aspect), FOV_MENU, 98));
}
function poseMatch(s, dt, now) {
  const G = S.ctx.G, cam = R.camera;
  const down = (G.phase === 'play' || G.phase === 'end') && s.alive === false;   // tagged out stays the view while the end moment plays
  if (down && S.wasAlive) {
    S.downAt = now; S.downYaw = s.yaw;
    const y = s.yaw * DEG, hit = castRay('sim', s.x, 1.3, s.z, -Math.sin(y), 0, Math.cos(y), 3.2);
    S.downMax = Math.max(0, hit.t - 0.4);
  }
  S.wasAlive = !down;
  let fov = cam.aspect >= 1.25 ? FOV_HIP : clamp(vfovFor(78, cam.aspect), FOV_HIP, 92);
  if (down) {                                                         // short pull-back over the spot where you went down
    const k = clamp((now - S.downAt) / 0.75, 0, 1), e = 1 - Math.pow(1 - k, 3), y = S.downYaw * DEG;
    const back = Math.min(2.8 * e, S.downMax);
    cam.position.set(s.x - Math.sin(y) * back, lerp(EYE, 2.3, e), s.z + Math.cos(y) * back);
    cam.rotation.set(lerp(s.pitch, -22, e) * DEG, -y, 0.06 * e, 'YXZ');
  } else {
    cam.position.set(s.x, EYE, s.z);
    cam.rotation.set(s.pitch * DEG, -s.yaw * DEG, 0, 'YXZ');
    fov /= selfZoom(s);
    if (!G.test) fov += 9 * Math.pow(clamp(1 - (now - S.matchAt) / 0.55, 0, 1), 2);   // settle in when the match view opens
  }
  setFov(fov);
}
function poseAR(s) {
  const G = S.ctx.G, cam = R.camera, pose = G.pose || {};
  const hfov = clamp((G.cfg && G.cfg.arFov) || 66, 30, 120);
  const inMatch = G.phase === 'countdown' || G.phase === 'play', lens = pose.camera && pose.lens > 1 ? pose.lens : 1;
  // The lens cannot follow a thumb: while it still magnifies more than is asked for, the view waits for it, so what is
  // drawn stays glued to the picture (SPEC 14.13).
  const zoom = Math.max(lens, s && inMatch && s.alive !== false ? selfZoom(s) : 1);
  cam.position.set(s ? s.x : 0, EYE, s ? s.z : 0);
  cam.rotation.set((s ? s.pitch : 0) * DEG, -(s ? s.yaw : 0) * DEG, -(pose.roll || 0) * DEG, 'YXZ');
  setFov(2 * Math.atan(Math.tan(vfovFor(hfov, cam.aspect) * DEG / 2) / zoom) / DEG);
  setCamZoom(zoom, lens);
}
/** The scope in the real world: the camera picture is magnified about its centre by the same factor as the 3D view,
 *  so everything virtual stays glued to what the camera shows. The lens does `lens` of it (Sensors, where the phone can),
 *  the page the rest. R.camZoom = the whole magnification. */
function setCamZoom(zoom, lens = 1) {
  const z = zoom > 1.001 ? zoom : 1, page = z / lens > 1.001 ? z / lens : 1;
  R.camZoom = z;
  if (Math.abs(page - S.pageZoom) < 0.0005) return;
  S.pageZoom = page;
  const video = S.ctx.dom && S.ctx.dom.cam;
  const how = page > 1 ? 'scale(' + page.toFixed(4) + ')' : '';
  if (video) video.style.transform = how;
  if (S.night) S.night.zoom(how);
}
/** The shake of a blast: R.jolt tells how strong it is just now, 0..1. In the real world it moves only what is in the hands (viewmodel.js): the camera's picture stands
 *  still, so must what is drawn into it. */
function applyShake(dt, now) {
  const k = R.jolt = S.trauma * S.trauma, t = now * 31, rot = R.camera.rotation;
  S.trauma = Math.max(0, S.trauma - dt * 1.7); if (!k || R.isAR) return;
  rot.x += k * 0.032 * Math.sin(t * 1.31 + 1.0);
  rot.y += k * 0.032 * Math.sin(t * 1.73 + 4.1);
  rot.z += k * 0.05 * Math.sin(t * 2.17 + 2.3);
  R.camera.position.y += k * 0.035 * Math.sin(t * 2.9);
}
/** The win or lose moment (SPEC 13.5): for END_MOMENT s after the result the view stays where the player stands. */
const endMoment = (G, now) => G.phase === 'end' && G.endAt > 0 && now >= G.endAt && now - G.endAt < END_MOMENT;
function updateCamera(dt, now) {
  const G = S.ctx.G, s = G.self, cam = R.camera;
  const inMatch = G.phase === 'countdown' || G.phase === 'play' || endMoment(G, now);
  if (inMatch && !S.wasMatch) { S.matchAt = now; S.wasAlive = true; }
  S.wasMatch = inMatch;
  if (R.isAR) poseAR(s); else if (inMatch && s) poseMatch(s, dt, now); else poseFlight(dt);
  if (inMatch || R.isAR) applyShake(dt, now); else S.trauma = R.jolt = 0;
  cam.updateMatrixWorld();
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  S.camStamp = now;
}
/** The blaster in hand stands in the same sun and shade as the player: on the range the key of the weapon layer follows
 *  the light baked into the yard, and comes from where the sun is seen from the eye. */
function updateViewLight(dt) {
  const A = S.ctx.mods && S.ctx.mods.Arena3D, cam = R.camera, ar = R.isAR;
  const sun = !ar && A && A.sunAt ? A.sunAt(cam.position.x, cam.position.z, 1.45) : 1;
  S.viewSun = damp(S.viewSun, sun, 7, dt);
  const lamps = lampShare(CAM.level);
  S.vKey.intensity = BASE.vKey * lamps * (ar ? RL.keyK : 0.06 + 0.94 * S.viewSun);
  const k = KEYS[ar ? 'ar' : 'sim'];
  V3.set(k[0], k[1], k[2]).transformDirection(cam.matrixWorldInverse);
  if (ar) { const m = 0.8 * RL.k * RL.aim, f = 1 - m; V3.set((V3.x * 0.45 - 0.42) * f + V3.x * m, Math.max(0.45, V3.y) * f + Math.max(0.15, V3.y) * m, (V3.z * 0.45 + 0.35) * f + V3.z * m); }   // a place not known yet: light from all over, above and a little to the left; known: from where its window or lamp is
  S.vKey.position.copy(V3).multiplyScalar(3);
  V3.copy(S.hemi.position).transformDirection(cam.matrixWorldInverse); if (ar) S.vHemi.position.set(V3.x, Math.max(0.3, V3.y), V3.z); else S.vHemi.position.set(0, 1, 0);
}

// ---------------------------------------------------------------- the picture at night (SPEC 13.13, night.js) ----
const UNLIT = 38;                      // a picture darker than this on average: a street without lamps (0..255)
const NO_TONE = { luma: -1, r: 0, g: 0, b: 0, n: 0 }, SPOT = { x: 0, y: 0, behind: false };
const NIGHT = { lag: 0, tanX: 0.65, rot: 0, lens: 1, ms: 0, rate: 60, heat: 0, spare: null, wide: 2, glow: { u: 0.5, v: 0.6, k: 0, was: false } };
/** Once a frame, before anything is drawn: the camera picture is lifted when it is dark. Costs nothing by day. */
function updateNight(dt, now, ms) {
  const N = S.night, G = S.ctx.G, p = G.phase; if (!N) return;
  if (!R.isAR || !(p === 'countdown' || p === 'play' || p === 'end')) { nightOff(); return; }
  const o = NIGHT, View = S.ctx.View, pose = G.pose || {}, video = S.ctx.dom.cam, t = Vision.tone(video) || NO_TONE, glow = o.glow;
  glow.was = glow.k > 0; glow.k = S.glow.on ? S.glow.step(now, dt) : 0;
  if (pose.camera) {
    const W = View.rot ? View.h : View.w, H = View.rot ? View.w : View.h, cut = Math.max(1, (video.videoWidth / video.videoHeight || 1) / (W / H));   // a screen narrower than the picture shows only its middle
    const lens = pose.lens > 1 ? pose.lens : 1;
    o.lag = pose.lag || 0.1; o.rot = View.rot; o.lens = lens; o.thin = pose.thin || 1; o.wide = video.videoWidth / video.videoHeight || 1.78;
    o.tanX = Math.tan(clamp((G.cfg && G.cfg.arFov) || 66, 30, 120) * DEG / 2) * (View.rot ? H && W / H : 1) * cut / lens;
    o.ms = S.gov.frozen || (p === 'countdown' && S.warm.left) || Vision.warming || now < S.nightCalm || !S.order.own ? 0 : ms;     // while things are made ready (never in play: what is left over then costs nothing), the person finder too, or the depth network works, a late frame is not the night picture's fault
    o.rate = S.gov.aim; o.heat = S.order.picture > 0 ? 2 : 0; o.spare = S.order.canvas; o.easy = S.gov.easy; o.down = S.nightDown; S.nightDown = false; const how = N.how;
    N.step(now, dt, t.luma, o); S.gov.other = N.can; if (N.how !== how && how !== 'off' && N.how !== 'off') S.order.stepped(S.gov, S.ctx.mods.Room || null, performance.now() / 1000); if (S.unlit < 2 && p !== 'end') careful(t);
  } else { N.off(); S.gov.other = false; }
  R.camLate = N.late; calmScreen(S.dusk.step(now, N.how === 'off' ? 0 : N.lift));
}
function calmScreen(on) { if (on !== S.nightOn) { S.nightOn = on; document.body.classList.toggle('night', on); } }
/** Out of the match (also from its middle, where a page covers everything and no frame is drawn any more): nothing of it stays. */
function nightOff() { const N = S.night; if (!N) return; S.gov.other = false; if (N.how !== 'off' || N.lift) N.stop(); R.camLate = 0; S.dusk.stop(); calmScreen(false); }
/** Once a match, when the place is really dark (two looks in a row): a line about the ground. */
function careful(t) {
  if (t.n === S.unlitN || !(t.luma >= 0) || (S.ctx.G.phase === 'countdown' && S.ctx.mods.Room && S.ctx.mods.Room.ask)) return;      // one line at a time: while the 3-2-1 waits for the look at the floor, this one comes right after it
  S.unlitN = t.n; S.unlit = t.luma < UNLIT ? S.unlit + 1 : 0;
  if (S.unlit === 2) S.ctx.bus.emit('toast', { text: 'It is dark here. Play only where you can see the ground.', kind: 'info', ground: true });
}
/** Where on the camera picture a place in the world is (0..1, v down), for the light of a shot. */
function glowAt(x, y, z) {
  const View = S.ctx.View, v = S.ctx.dom.cam, g = NIGHT.glow; R.toScreen(x, y, z, SPOT);
  if (SPOT.behind) { g.u = 0.5; g.v = 1.1; return false; }
  const px = View.rot ? View.h - SPOT.y : SPOT.x, py = View.rot ? SPOT.x : SPOT.y, W = View.rot ? View.h : View.w, H = View.rot ? View.w : View.h, k = Math.max(W / (v.videoWidth || W), H / (v.videoHeight || H)) * S.pageZoom;
  g.u = clamp(0.5 + (px - W / 2) / ((v.videoWidth || W) * k), -0.5, 1.5); g.v = clamp(0.5 + (py - H / 2) / ((v.videoHeight || H) * k), -0.5, 1.5); return true;
}
function onShotLight(e) {
  if (!R.isAR || !S.night || !S.night.dark || !e.mine || e.pellet || !R.muzzle) return;
  const w = WEAPONS[e.w]; if (!w || w.quiet || w.melee) return;
  R.muzzle(V3); glowAt(V3.x, V3.y, V3.z); S.glow.shot(S.ctx.G.now, 0.7, calmer());
}
function onBoomLight(e) {
  if (!R.isAR || !S.night || !S.night.dark || !e.p || /smoke|scan|heal/.test(e.kind || '')) return;
  S.glow.shot(S.ctx.G.now, glowAt(e.p[0], e.p[1], e.p[2]) ? 1.2 : 0.5, calmer());
}

/** Follow the camera picture (real world) or go back to neutral (range). dt = real seconds since the last frame. */
function updateCamLight(dt) {
  if (!R.isAR) {
    if (S.camHave || CAM.level !== 1) { S.camHave = false; S.camN = -1; lightFor(NaN, 0, 0, 0, CAM_TO); lightFor(NaN, 0, 0, 0, CAM); }
  } else {
    const video = S.ctx.dom && S.ctx.dom.cam, e = R.camera.matrixWorld.elements, f = RL.fwd;
    if (video && video.videoWidth) { const View = S.ctx.View; FILM_U.cell = Math.max((View.rot ? View.h : View.w) / video.videoWidth, (View.rot ? View.w : View.h) / video.videoHeight) * R.renderer.getPixelRatio() * S.pageZoom; }      // pixels of ours to one of the camera picture
    if (dt > 0) {                                                       // how fast the phone turns (radians a second), and which way across the picture
      const d = Math.hypot(-e[8] - f[0], -e[9] - f[1], -e[10] - f[2]) / dt, q = Math.min(1, dt * 12), mx = (f[0] * e[0] + f[1] * e[1] + f[2] * e[2]) / dt, my = (f[0] * e[4] + f[1] * e[5] + f[2] * e[6]) / dt;
      RL.spin += (Math.min(d, 6) - RL.spin) * q; RL.move[0] += (clamp(mx, -6, 6) - RL.move[0]) * q; RL.move[1] += (clamp(my, -6, 6) - RL.move[1]) * q;
    }
    f[0] = -e[8]; f[1] = -e[9]; f[2] = -e[10];
    const t = S.camPin ? null : Vision.tone(video);
    if (t && t.n !== S.camN) { S.camN = t.n; S.camLift = -1; lookRound(video, e); }
    const lift = S.night ? S.night.lift : 0;                          // what is drawn stands in the light the player sees: that of the lifted picture
    if (t && Math.abs(lift - S.camLift) > 0.01) {
      const y = shown(t.luma, lift), k = t.luma > 0 ? y / t.luma : 1; S.camLift = lift; lightFor(y, t.r * k, t.g * k, t.b * k, CAM_TO);
      CAM_TO.level = clamp(CAM_TO.level * Math.pow(RL.view, 0.7), CAM_MIN, CAM_MAX);      // the camera looks at the window and shows the room dark: what stands in the room is as dark
    }
    if (t || S.camPin) {
      if (S.camHave) lightStep(CAM, CAM_TO, dt);
      else { S.camHave = true; CAM.level = CAM_TO.level; CAM.r = CAM_TO.r; CAM.g = CAM_TO.g; CAM.b = CAM_TO.b; }   // the first look at a room is not faded in
    }
  }
  stepRoomLight(dt); stepFilm(dt);
  applyCamLight();
}
/** One new sample of the whole picture: into the sphere, and the place's light is worked out again. Not through the scope, and not while the phone swings round. */
function lookRound(video, e) {
  const g = Vision.grid(), me = S.ctx.G.self, cam = R.camera;
  if (!g || !video || !video.videoWidth || (me && me.ads > 0.2) || S.pageZoom > 1.01 || RL.spin > 1.2) return;
  const View = S.ctx.View, W = View.rot ? View.h : View.w, H = View.rot ? View.w : View.h, wide = video.videoWidth / video.videoHeight, tanY = Math.tan(cam.fov * DEG / 2);
  const tanX = (View.rot ? tanY : tanY * cam.aspect) * Math.max(1, wide / (W / H));       // a screen narrower than the picture shows only its middle
  lightLook(RL.map, g, e, tanX, tanX / wide, !!View.rot); lightSolve(RL.map, RL.to);
  RL.view = lightView(RL.map, e, tanY * cam.aspect, tanY);
  if (RL.env) { const r = RL.rest, k = RL.to.sure; lightCells(RL.map, RL.cells, r); RL.env.show(RL.cells, [1 + (r[0] / ENV_CAST[0] - 1) * k, 1 + (r[1] / ENV_CAST[1] - 1) * k, 1 + (r[2] / ENV_CAST[2] - 1) * k], k); }
}
const mixTo = (cur, to, f) => cur + (to - cur) * f;
/** Once a frame: the lamps' share of the place's light moves towards what the sphere says, and the key lamp walks to where the light comes from.
 *  KEYS.ar is changed in place: shadows, the weapon's light and the effects all read it from there. Neutral on the range and under a pinned light. */
function stepRoomLight(dt) {
  const moved = RL.ar !== R.isAR; RL.ar = R.isAR;                     // from the yard into a room or back: the light of the other place is there at once, not eased in over a second
  const to = RL.to, on = R.isAR && !S.camPin, sure = on ? to.sure : 0, f = on && !moved ? 1 - Math.exp(-Math.max(0, dt) / RL_TAU) : 1, T3 = RL.tints, L = R.roomLight;
  const dir = on ? keyWant(RL.hold, to, S.ctx.G.pose, Date.now(), dt) : to.dir; if (on) glareStep(RL.map, dt);
  RL.k = mixTo(RL.k, sure, f); RL.aim = mixTo(RL.aim, on ? to.aim : 0, f);
  const k = RL.k, s = sure > 0 ? 1 : 0;                              // while nothing is known the targets are today's lamps
  RL.keyK = mixTo(RL.keyK, 1 + (to.keyK - 1) * sure, f); RL.fillK = mixTo(RL.fillK, 1 + (to.fillK - 1) * sure, f);
  RL.soft = mixTo(RL.soft, s ? to.soft : 0.12, f); RL.sky = mixTo(RL.sky, s ? to.sky : 0, f); RL.share = mixTo(RL.share, s ? to.share : 0.25, f);
  const upK = 1 + (to.skyK - 1) * sure, downK = 1 + (to.groundK - 1) * sure, yard = !R.isAR && S.range && S.envSim ? S.range : null, c = RL.cam, ck = (yard && yard.key) || c, cf = (yard && yard.fill) || c, X = RL.axis; c[0] = CAM.r; c[1] = CAM.g; c[2] = CAM.b;      // the yard is a photographed place with a light of its own
  X[0] = mixTo(X[0], to.axis[0] * sure, f); X[1] = mixTo(X[1], 1 + (to.axis[1] - 1) * sure, f); X[2] = mixTo(X[2], to.axis[2] * sure, f);
  const hue = on && to.known > 0.12 ? Math.max(sure, 0.8) : sure;      // the colour of a place is known long before its sides are
  for (let i = 0; i < 3; i++) {
    T3[0][i] = mixTo(T3[0][i], (cf[i] + (to.up[i] - cf[i]) * hue) * upK, f); T3[1][i] = mixTo(T3[1][i], (cf[i] + (to.down[i] - cf[i]) * hue) * downK, f);
    T3[2][i] = mixTo(T3[2][i], ck[i] + (to.key[i] - ck[i]) * hue, f); RL.fill[i] = mixTo(RL.fill[i], cf[i] + (to.fill[i] - cf[i]) * hue, f);
  }
  if (on && sure * to.aim > 0.35 && dt > 0) {                         // the key lamp walks round, slowly, once it is clear where the light comes from
    const K = KEYS.ar, w = RL.want, y = Math.max(KEY_LOW, dir[1]), h = Math.hypot(dir[0], dir[2]) || 1, g = Math.sqrt(1 - y * y) / h;
    w[0] = dir[0] * g; w[1] = y; w[2] = dir[2] * g;
    const ang = Math.acos(clamp(K[0] * w[0] + K[1] * w[1] + K[2] * w[2], -1, 1));
    if (ang > 0.09 || RL.turning) {                                   // near enough: a shadow that keeps creeping is worse than one that is five degrees out
      RL.turning = ang > 0.01;
      const q = Math.min(1, RL_TURN * dt / Math.max(ang, 1e-4)); let x = K[0] + (w[0] - K[0]) * q, yy = K[1] + (w[1] - K[1]) * q, z = K[2] + (w[2] - K[2]) * q, l = Math.hypot(x, yy, z);
      if (l < 0.05) { x = K[2]; yy = 0.5; z = -K[0]; l = Math.hypot(x, yy, z); }                 // straight across: go round, not through
      K[0] = x / l; K[1] = yy / l; K[2] = z / l; S.shadowMode = '';
      if (!S.key.castShadow) S.key.position.set(K[0] * 100, K[1] * 100, K[2] * 100);
    }
  }
  S.hemi.position.set(X[0], Math.max(0.3, X[1]), X[2]).normalize(); L.axis.copy(S.hemi.position);      // a window lights the half of everything that faces it: the fill leans that way
  RL.stamp = RL.keyK + 2 * RL.fillK + 3 * T3[0][0] + 5 * T3[0][2] + 7 * T3[1][0] + 11 * T3[1][2] + 13 * T3[2][0] + 17 * T3[2][2];
  // what the others read (R.roomLight): told only when it has moved enough to see
  const D = KEYS[R.isAR ? 'ar' : 'sim'], kc = T3[2], fc = RL.fill, envN = RL.env && R.isAR ? RL.env.count : 0;
  const far = Math.abs(L.dir.x - D[0]) + Math.abs(L.dir.y - D[1]) + Math.abs(L.dir.z - D[2]) > 0.03 || Math.abs(L.key.r - kc[0] * RL.keyK) + Math.abs(L.key.g - kc[1] * RL.keyK) + Math.abs(L.key.b - kc[2] * RL.keyK) > 0.03
    || Math.abs(L.fill.r - fc[0] * RL.fillK) + Math.abs(L.fill.g - fc[1] * RL.fillK) + Math.abs(L.fill.b - fc[2] * RL.fillK) > 0.03 || envN !== RL.envN || Math.abs(L.soft - RL.soft) > 0.01;
  RL.viewNow = R.isAR ? (moved ? RL.view : viewStep(RL.viewNow, RL.view, dt)) : 1;      // a new look comes about once a second: eased, or every figure would jump with it
  L.view = RL.viewNow; L.sky = R.isAR ? RL.sky : 0;                   // view below 1: the camera looks against the light (a window fills the picture); sky 1: open sky by day
  if (far) { L.dir.set(D[0], D[1], D[2]); L.key.setRGB(kc[0] * RL.keyK, kc[1] * RL.keyK, kc[2] * RL.keyK); L.fill.setRGB(fc[0] * RL.fillK, fc[1] * RL.fillK, fc[2] * RL.fillK); L.soft = RL.soft; L.share = RL.share; RL.envN = envN; L.v++; }
  if (RL.env && R.isAR && !S.gov.trial) RL.env.step();                 // the reflections: at most one small tile a frame
}
/** How the camera draws (Vision.grain) -> what is drawn gets the same noise, softness and black (film.js, finish.js). Real world only. */
function stepFilm(dt) {
  const U = FILM_U, g = R.isAR && !S.camPin ? Vision.grain() : null, N = S.night, f = 1 - Math.exp(-Math.max(0, dt) / 0.5);
  let noise = 0, soft = 0;
  if (g) {
    const lift = N && N.how !== 'off' ? N.lift : 0, t = lift > 0 ? Vision.tone(null) : null, gain = t && t.luma > 1 ? clamp(shown(t.luma, lift) / t.luma, 1, 6) * (N.how === 'filter' ? 1 : 0.45) : 1;   // the lifted night picture: its noise is lifted too, and calmed where pictures are laid over each other
    const z = U.cell > 0 ? U.cell : 1;                              // the camera's pixels are measured one by one; on the screen they are z of ours wide
    noise = g.noise >= 0 ? clamp(g.noise * gain * (z < 1 ? z : 0.85), 0, 0.09) : 0;
    soft = filmSoft(g.sharp, z);                                    // a picture shown smaller than it is looks sharper, one shown larger softer
  }
  U.noise = mixTo(U.noise, noise, f); U.chroma = mixTo(U.chroma, g ? 0.45 : 0, f); U.softTo = soft;
  U.black = g ? filmBlack(U.black, g.black, dt) : 0;
  U.soft = clamp(mixTo(U.soft, soft, f), 0, 1); RL.black = U.black / 0.8; RL.film = U.soft;      // the shade on the floor ends on the camera's black (floor.js)
  // the finishing pass (best tier): the same numbers, and how far a turn smears the picture while the shutter is open (long in a dark room, where the noise is high)
  const C = U.cam, open = clamp(0.004 + U.noise * 1.2, 0.004, 0.033), tanY = Math.tan(R.camera.fov * DEG / 2), sx = RL.spin > 0.35 ? RL.move[0] * open / (2 * tanY * R.camera.aspect) : 0, sy = RL.spin > 0.35 ? RL.move[1] * open / (2 * tanY) : 0;
  C.known = !!g; C.noise = U.noise; C.soft = U.soft; C.chroma = U.chroma; C.cell = clamp(U.cell, 1, 4); C.move[0] = clamp(sx, -0.012, 0.012); C.move[1] = clamp(sy, -0.02, 0.02); U.open = open;
}
/** Put the film's numbers on every shader that has the film in it (film.js). Rarely: when they have moved, or new shaders came. */
function sendFilm(now) {
  const U = FILM_U, r = R.renderer, ps = r.info.programs, fin = R.quality >= 2 && S.finish.on && R.chip === 'high', turn = R.isAR && !fin ? clamp((RL.spin - 0.5) * 0.5, 0, 0.7) * clamp(U.open / 0.02, 0.3, 1) : 0; if (!ps || !U.locs) return;
  const v = [fin ? 0 : U.noise, clamp(U.soft * (fin ? 0.4 : 1) + turn, 0, fin ? 0.4 : 0.45), clamp(U.cell, 1, 4), filmLift(U.black, RL.sky)], q = U.sent;      // where the finishing pass runs, it softens first and lays the grain on top
  const moved = Math.abs(v[0] - q[0]) > 0.0006 || Math.abs(v[1] - q[1]) > 0.03 || Math.abs(v[2] - q[2]) > 0.05 || Math.abs(v[3] - q[3]) > 0.0015;
  if (!(ps.length !== U.progs || (moved && now - U.at > 0.1) || now - U.at > 2)) return;
  U.at = now; U.progs = ps.length; q[0] = v[0]; q[1] = v[1]; q[2] = v[2]; q[3] = v[3];
  const gl = r.getContext(); if (U.ext === undefined) U.ext = gl.getExtension('KHR_parallel_shader_compile') || null;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]; let loc = U.locs.get(p);
    if (loc === undefined) { loc = filmSlot(gl, U.ext, p.program); if (loc === undefined) { U.progs = -1; continue; } U.locs.set(p, loc); }      // still being built: asked again with the next frame
    if (loc) { r.state.useProgram(p.program); gl.uniform4f(loc, v[0], v[1], v[2], v[3]); }
  }
}
/** Put CAM on the lamps of both layers and on the exposure. Lit colour = lamps x exposure = level; whatever glows by
 *  itself or mirrors the environment map only sees the exposure share, so visors and strips stay readable in the dark.
 *  The place's light (RL) shares the lamps out between key and fill and gives each its colour. */
function applyCamLight() {
  const l = S.lit;
  if (l[0] === CAM.level && l[1] === CAM.r && l[2] === CAM.g && l[3] === CAM.b && l[4] === RL.stamp) return;
  l[0] = CAM.level; l[1] = CAM.r; l[2] = CAM.g; l[3] = CAM.b; l[4] = RL.stamp;
  const lamps = lampShare(CAM.level), expo = CAM.level / lamps;
  S.expo = Math.round(BASE.exposure * expo * 1024) / 1024;             // in 1024ths: the film reads a counter for its grain from what is left over (film.js)
  R.renderer.toneMappingExposure = S.expo;
  S.hemi.intensity = BASE.hemi * lamps * RL.fillK; S.key.intensity = BASE.key * lamps * RL.keyK;
  S.vHemi.intensity = BASE.vHemi * lamps * RL.fillK;
  // the weapon and gloves (the second three) take a part of the place's hue
  const hue = handHue(CAM.level);
  for (let i = 0; i < S.tints.length; i += 2) { const c = S.tints[i], b = S.tints[i + 1], t = i < 6 || !R.isAR ? RL.tints[(i >> 1) % 3] : tintShare(RL.tints[(i >> 1) % 3], hue, RL.hand); c.setRGB(b.r * t[0], b.g * t[1], b.b * t[2]); }
}

function onLost(e) { e.preventDefault(); S.lost = true; S.lostAt = performance.now(); }
/** three.js rebuilds its GL state on restore (new shadow map, info and background objects), so every renderer
 *  setting that lives on those objects is applied again, and the environment map is rendered afresh. */
function onRestored() {
  S.lost = false;
  try {
    const r = R.renderer;
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap; r.info.autoReset = false;
    r.setClearColor(SKY_CLEAR, R.isAR ? 0 : 1);
    S.lit[0] = -1; applyCamLight();                                   // the exposure lives on the renderer
    if (S.key.shadow.map) { S.key.shadow.map.dispose(); S.key.shadow.map = null; }
    S.envRoom = buildRoomEnv(); if (S.range) S.envSim = filterEnv(S.range.env);
    if (RL.env) { RL.env.renew(); RL.env.setPrior(S.envRoom.texture); } FILM_U.progs = -1;
    R.env = null; useEnv(); if (S.finish) S.finish.reset();
    S.warm.reset(); S.scanAt = 0; S.shadowOff = false; setShadows();
    resize();
    S.gov.settle(performance.now() / 1000, 3); S.last = performance.now();
    S.nightCalm = performance.now() / 1000 + 3; if (S.night) S.night.back();
    S.ctx.bus.emit('quality', { level: R.quality });                  // lets other modules refresh anything GPU-side
  } catch (err) { console.error('[Engine] restore', err); }
}

/** What is made ready is drawn with the lamp's shadow too: the shadow map holds it afterwards. */
const warmStep = (ms) => { S.rest.wake(!S.shadowOff); S.warm.step(ms); };
/** Once a frame before it is cleared: put what is new onto the graphics chip, a slice at a time. False: the very first
 *  picture is not ready to be drawn yet. In a test everything is done at once. */
function warmUp(t) {
  const { G } = S.ctx, p = G.phase, W = S.warm;
  if (p === 'play' || p === 'end') return true;
  if (S.wait) { R.renderer.clear(true, true, false); return false; }  // main.js is still bringing the modules up
  if (!S.first) { S.first = t; W.scan(R.scene, R.camera, true); }
  if (S.first > 0) {                                                  // first what is on show, before anything is drawn
    if (G.test) { while (W.left && performance.now() - t < 20000) warmStep(1000); } else warmStep(WARM_MS);
    if (W.left && t - S.first < FIRST_MAX * 1000) { R.renderer.clear(true, true, false); return false; }
    S.first = -1; S.scanAt = t + 500; S.gov.settle(t / 1000, 2);
    return true;
  }
  if (t >= S.scanAt && W.free) { S.scanAt = t + (p === 'countdown' ? 300 : 1500); W.scan(R.viewScene, R.viewCam); W.scan(R.scene, R.camera, false, R.world, p === 'countdown'); }
  if (p === 'countdown' && !S.hurry) W.hurry();
  S.hurry = p === 'countdown';
  const eyes = S.ctx.mods && S.ctx.mods.Sensors;
  if (W.left && t >= S.restTo && !(eyes && eyes.opening)) {                                      // one step can take far longer than asked for (a slow driver): rest as long, so taps and the camera get their turn
    warmStep(S.hurry ? WARM_GO : WARM_MS);
    const took = performance.now() - t; S.restTo = took > 24 ? t + took * (S.hurry ? 1.5 : 2.5) : 0;
  }
  return true;
}

export const Engine = {
  R: null,

  init(ctx) {
    T = window.THREE;
    if (!T || !T.WebGLRenderer) throw new Error('3D engine did not load (three.js is missing).');
    const { G, bus, dom } = ctx, canvas = dom && dom.gl;
    if (!canvas) throw new Error('The game canvas is missing.');
    S.ctx = ctx; V3 = new T.Vector3();
    S.mobile = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', FILM);
    let renderer = null;
    try {
      renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: !(G.cfg && G.cfg.quality === 'low'), powerPreference: 'high-performance', stencil: false });
    } catch (err) { renderer = null; }
    if (!renderer || !renderer.getContext()) throw new Error('WebGL is not available on this device, so the 3D view cannot start.');
    renderer.outputEncoding = T.sRGBEncoding;
    renderer.toneMapping = T.CustomToneMapping; renderer.toneMappingExposure = 1;
    renderer.autoClear = false; renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.setClearColor(SKY_CLEAR, 1);
    renderer.debug.checkShaderErrors = !!G.test;                       // asking after each shader makes the page wait for it
    S.chip = chipName(renderer.getContext());
    S.cls = S.mobile ? gpuClass(S.chip, navigator.hardwareConcurrency || 4, navigator.deviceMemory || 4) : 'high';
    S.warm = makeWarmer(T, renderer); S.rest = makeShadowRest(renderer);

    const scene = new T.Scene(), world = new T.Group(), viewScene = new T.Scene();
    world.name = 'world'; scene.add(world);
    const camera = new T.PerspectiveCamera(FOV_HIP, 2, NEAR, FAR); camera.rotation.order = 'YXZ';
    const viewCam = new T.PerspectiveCamera(FOV_VIEW, 2, 0.01, 10);
    scene.add(camera); viewScene.add(viewCam);
    // Standard lighting (SPEC 6.7): the light all round comes mostly from the reflection map; a soft fill and one key.
    S.hemi = new T.HemisphereLight(0xffffff, 0xffffff, BASE.hemi); scene.add(S.hemi);
    S.key = new T.DirectionalLight(0xffffff, BASE.key);
    S.key.position.set(KEY_DIR[0] * 100, KEY_DIR[1] * 100, KEY_DIR[2] * 100);
    { const n = !S.mobile ? 2048 : S.cls === 'low' ? 1024 : 1536; S.key.shadow.mapSize.set(n, n); }
    S.key.shadow.bias = -0.0004; S.key.shadow.normalBias = 0.035;
    scene.add(S.key); scene.add(S.key.target);

    // Weapon layer: its own fill and key; the key follows the sun or the room (updateViewLight).
    S.vHemi = new T.HemisphereLight(0xffffff, 0xffffff, BASE.vHemi); viewScene.add(S.vHemi);
    S.vKey = new T.DirectionalLight(0xffffff, BASE.vKey); viewScene.add(S.vKey);
    // the lamp colours the camera picture tints (SPEC 13.20), each with its own untinted colour
    S.tints = [S.hemi.color, S.hemi.groundColor, S.key.color, S.vHemi.color, S.vHemi.groundColor, S.vKey.color].reduce((a, c) => { a.push(c, c.clone()); return a; }, []);
    S.lit[0] = -1;

    R = this.R = {
      chip: S.cls,                                                      // 'high' | 'mid' | 'low': what this phone's graphics can carry
      camZoom: 1,                                                       // real world: how far the scope magnifies the camera picture
      camLate: 0,                                                       // at night: seconds the lifted picture reaches the glass later than the video would (Sensors adds them to the camera's delay)
      camLight: CAM,                                                    // the room's light, as Engine.camLight (SPEC 13.20)
      THREE: T, renderer, scene, camera, world, viewScene, viewCam, quality: 1, isAR: false, env: null,
      jolt: 0,                                                          // how strong the shake of a blast is in this frame, 0..1 (applyShake)
      shake(amount) { S.trauma = Math.min(1, S.trauma + Math.max(0, +amount || 0)); },
      toScreen(x, y, z, out) {
        const o = out || {}, View = S.ctx.View;
        V3.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        o.behind = V3.z > -NEAR;
        V3.applyMatrix4(camera.projectionMatrix);
        o.x = (V3.x * 0.5 + 0.5) * View.w; o.y = (0.5 - V3.y * 0.5) * View.h;
        return o;
      },
      muzzle: null,
      /** The light of the place (SPEC 13.20): v goes up when anything of it has moved enough to see; dir: unit, world, from the scene towards the
       *  brightest light; key, fill: linear, 1 = the usual key lamp and the usual light from all round; env: what the place looks like all round,
       *  for envMap (the same texture for good), null on the range; soft: blur of the key's shadow per metre of height; share: the key's part of all light;
       *  axis: unit, where the fill comes from most (straight up, or leaning towards the window).
       *  glare(x, y, z): how far the camera picture outshines the place in that direction (from the eye, world, any length), 0 (as bright as the rest, not known, or on the
       *  range) to 1 (a window or the white sky behind somebody), eased over a second; glareCol: the colour there, unit brightness, of the last call. */
      roomLight: { v: 0, dir: new T.Vector3(KEYS.sim[0], KEYS.sim[1], KEYS.sim[2]), key: new T.Color(1, 1, 1), fill: new T.Color(1, 1, 1), env: null, soft: 0.12, share: 0.25, view: 1, sky: 0, axis: new T.Vector3(0, 1, 0), glareCol: new T.Color(1, 1, 1),
        glare(x, y, z) { if (!R.isAR || S.camPin) return 0; const c = RL.glareC, g = glareAt(RL.map, x, y, z, c); this.glareCol.setRGB(c[0], c[1], c[2]); return g; } },
    };

    try { S.envRoom = buildRoomEnv(); RL.env = makeLightEnv(T, renderer, ENV_MEAN); RL.env.setPrior(S.envRoom.texture); } catch (err) { console.error('[Engine] reflections', err); if (!S.envRoom) S.envRoom = null; RL.env = null; }
    useEnv();
    { const im = new Image(); im.onload = () => { S.roomPic = im; try { S.envRoom = buildRoomEnv(); if (RL.env) RL.env.setPrior(S.envRoom.texture); useEnv(); } catch (err) { console.error('[Engine] reflections', err); } }; im.src = ROOM_ENV; }
    S.soft = makeSoftShadows(T); R.world.add(S.soft.mesh);
    S.finish = makeFinish(T, renderer, S.mobile);
    S.glow = makeGlow();
    if (dom.cam) S.night = makeNight({ video: dom.cam, pose: (t, out) => { const eyes = ctx.mods && ctx.mods.Sensors; return !!(eyes && eyes.poseAt && eyes.poseAt(t, out)); }, log: (why) => { S.nightWhy = why; } });

    S.last = performance.now();
    setupGovernor(S.last / 1000);
    applyTier(false);
    S.flightT = 0;
    S.world = 'sim'; this.setWorld('sim');

    bus.on('resize', () => { if (R) { resize(); S.gov.settle(performance.now() / 1000, 1.5); } });
    bus.on('phase', (e) => {
      if (!S.gov) return;
      S.nightCalm = performance.now() / 1000 + 2; S.gov.settle(performance.now() / 1000, 2); S.scanAt = 0;
      const on = e && e.to !== 'home' && e.to !== 'lobby'; holdEffects(on); if (!on) { setShadows(); nightOff(); }
      if (e && (e.to === 'countdown' || (e.to === 'play' && e.from !== 'countdown'))) {      // a new match for this phone, or one that was running when it joined
        S.order.start(); S.gov.begin(); S.fightAt = -99; S.unlit = 0; clearLightMap(RL.map); RL.hold = makeKeyHold(); RL.to.sure = RL.to.known = RL.to.aim = 0; RL.view = RL.viewNow = 1; if (RL.env) RL.env.clear(); if (S.night) S.night.start(S.cls === 'low' || S.order.picture > 0 || (G.cfg && G.cfg.quality === 'low') ? 1 : 2);
      }
    });
    bus.on('cfg', (e) => {
      if (!e || e.key !== 'quality') return;
      setupGovernor(performance.now() / 1000); holdEffects(playing()); applyTier(true);
    });
    bus.on('shot', onShotLight); bus.on('boom', onBoomLight);
    const fight = (e) => { if (e && (e.mine || e.me)) S.fightAt = performance.now() / 1000; }; bus.on('shot', fight); bus.on('damage', fight);
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);
    return R;
  },

  setWorld(world) {
    S.world = world === 'ar' ? 'ar' : 'sim';
    if (!R) return;
    R.isAR = S.world === 'ar';
    if (!R.isAR) setCamZoom(1);
    BASE = BASES[S.world]; S.shadowMode = ''; useEnv();
    const t = S.tints, sky = [BASE.sky, BASE.ground, BASE.lamp, BASE.sky, BASE.vGround || BASE.ground, BASE.lamp];
    for (let i = 0; i < 6; i++) t[i * 2 + 1].setHex(sky[i]).convertSRGBToLinear();
    S.lit[0] = -1; applyCamLight();
    R.renderer.setClearColor(SKY_CLEAR, R.isAR ? 0 : 1);
    S.fovNow = -1;
  },

  /** Arena3D hands over the range's sky (a scene all round) for the reflections there, once its pack is in, and with it the
   *  yard's own light: key and fill, each three shares of the usual key lamp and light from all round there (the sky is in the reflections). */
  setRange(o) { S.range = o; try { S.envSim = filterEnv(o.env); } catch (err) { console.error('[Engine] reflections', err); } if (R) useEnv(); },

  /** Arena3D calls this first in the frame so every later module sees this frame's camera; render() covers the rest. */
  updateCamera(dt, now) { if (R && !S.lost) updateCamera(dt, now); },

  /** Nothing is drawn while on is true (main.js: the modules are coming up one by one behind the home page). */
  wait(on) { S.wait = !!on; },
  /** Every animation frame first (t = its time stamp, ms): the governor hears how they come. Every one of them is drawn: how many there are the phone and its browser decide, nobody else. */
  beat(t) { if (S.gov && !S.lost) { S.gov.quiet = quiet(t / 1000); S.gov.beat(t); } },
  /** Tells how long the script worked on the frame just made (ms): what the governor sees heat and a slow phone by. */
  worked(ms) { S.work = ms; },

  render(dt, now) {
    if (R && S.lost && S.lostAt && !document.hidden && performance.now() - S.lostAt > GONE_MS) { S.lostAt = 0; S.ctx.bus.emit('toast', { text: 'The 3D picture stopped. Reload the page.', kind: 'warn' }); }
    if (!R || S.lost || R.renderer.getContext().isContextLost()) return;      // taken away since the last frame: the page is told a moment later, and three.js would stumble over it
    const t = performance.now(), ms = t - S.last; S.last = t;
    const what = S.order.frame(S.gov, S.ctx.mods.Room || null, ms, t / 1000, S.work); if (what) applyTier(true); if (what === 'other') S.nightDown = true;      // the night picture alone makes the frames late
    if (!warmUp(t)) return;
    if (S.ctx.G.still) { R.renderer.info.reset(); return; }             // a menu that covers the whole screen (ui/stage.js): nothing to draw, the phone stays cool
    if (S.camStamp !== now) updateCamera(dt, now);
    updateNight(ms > 0 ? Math.min(ms, 250) / 1000 : 0, now, ms);
    updateCamLight(ms > 0 ? Math.min(ms, 250) / 1000 : 0);
    updateViewLight(dt);
    aimShadow();
    const r = R.renderer;
    r.info.reset();
    r.clear(true, true, false);
    sendFilm(t / 1000); if (R.isAR && FILM_U.sent[0] > 0) { FILM_U.seed = Math.floor((now > 0 ? now : t / 1000) * 60) & 63; r.toneMappingExposure = S.expo + FILM_U.seed / 65536; }      // the grain moves, as a camera's does (by the game's clock: the same moment drawn twice is the same picture)
    S.rest.frame(R.scene, S.key.castShadow && !S.shadowOff, R.isAR); S.soft.update(R, S.ctx, KEYS[R.isAR ? 'ar' : 'sim'], CAM.level, RL);
    r.render(R.scene, R.camera);
    r.clearDepth();
    r.render(R.viewScene, R.viewCam);
    S.finish.on = !(R.isAR && S.order.plain) && !S.gov.trial; S.finish.draw(R, now, FILM_U.cam);
  },

  // ---- helpers for the yard, demos and tests (not part of the SPEC contract) ----
  /** Pin the menu flight to time t (seconds); pass null to let it run again. */
  flightAt(t) { S.flightFixed = t !== null && t !== undefined; if (S.flightFixed) S.flightT = +t || 0; },
  flightPose, FLIGHT_SECONDS, makeGovernor, KEY_DIR, KEYS, LADDER,
  /** The room's light (SPEC 13.20): { level, r, g, b }, smoothed, neutral on the range. Also R.camLight. Read only. */
  camLight: CAM, lightFor, lightStep, lampShare,
  /** Tools and tests: the light of the place in numbers. */
  roomLight() {
    const f = (a) => a.map((x) => +x.toFixed(3)), to = RL.to, g = Vision.grain();
    return { v: R ? R.roomLight.v : 0, known: +to.known.toFixed(3), sure: +RL.k.toFixed(3), aim: +RL.aim.toFixed(3), share: +RL.share.toFixed(3), keyK: +RL.keyK.toFixed(3), fillK: +RL.fillK.toFixed(3), dir: f(KEYS.ar), found: f(to.dir), up: f(RL.tints[0]), down: f(RL.tints[1]), key: f(RL.tints[2]),
      soft: +RL.soft.toFixed(3), sky: +RL.sky.toFixed(2), clear: +to.clear.toFixed(2), view: +RL.view.toFixed(2), looks: RL.map.n, env: RL.env ? RL.env.count : -1, film: f([FILM_U.noise, FILM_U.soft, FILM_U.cell, FILM_U.sent[3]]), cam: g ? f([g.noise, g.sharp, g.black]) : null };
  },
  /** Demos and tests without a camera: light the real world as a picture of this mean brightness and colour (0..255)
   *  would; pass nothing to follow the camera again. Takes effect with the next frame, at once. */
  pinCamLight(luma, r, g, b) {
    S.camPin = luma !== undefined && luma !== null; S.camHave = false; S.camN = -1;
    if (S.camPin) lightFor(+luma, r === undefined ? +luma : +r, g === undefined ? +luma : +g, b === undefined ? +luma : +b, CAM_TO);
  },
  /** How the camera picture is drawn at night: how ('off' | 'full' | 'half' | 'filter'), lift (0 = as it is), why it stepped down. */
  night() { return S.night ? { how: S.night.how, lift: +S.night.lift.toFixed(2), late: S.night.late, why: S.nightWhy || '' } : null; },
  /** Tests and picture tools: 2 the whole night picture, 1 the simple one, 0 the plain filter. */
  nightLevel(n) { if (S.night) S.night.start(n); },
  /** The calmed and lifted camera picture as a canvas, or null: by day, on a phone that only has the filter, and until it is up. Its
   *  buffer is not kept: copy from it in the same task as Engine.render, or it is blank. */
  get nightPicture() { return S.night ? S.night.canvas : null; },
  /** What WebGL calls the graphics chip, '' when it does not say (the phone check shows it). */
  chip() { return S.chip || ''; },
  /** Tests only (?test=1): put the quality ladder on step n (0 is the best), the way the governor takes a step. True when it took. */
  tier(n) { if (!S.gov || !S.ctx.G.test || !S.ladder[n]) return false; S.gov.tier = n; applyTier(true); return true; },
  stats() {
    if (!R) return null;
    const i = R.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, lines: i.render.lines, points: i.render.points, quality: R.quality, tier: S.gov.tier, comes: Math.round(S.gov.comes), screen: S.gov.screen, heat: S.gov.heat, held: S.gov.held, trial: S.gov.trial, chip: S.cls, warming: S.warm.left, pixelRatio: +R.renderer.getPixelRatio().toFixed(2), textures: i.memory.textures, geometries: i.memory.geometries, programs: i.programs ? i.programs.length : 0 };
  },
};
