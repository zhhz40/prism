// Prism Tag v2 — renderer, cameras, lights, dusk sky, fog, environment map, adaptive quality and the camera rig.
// Contract: SPEC.md 6.7. The Foundry Yard itself is built in arena3d.js.
import { EYE, WEAPONS, END_MOMENT } from '../core/const.js';
import { clamp, lerp, damp, DEG } from '../core/util.js';
import { ray as castRay } from '../core/arena.js';
import { Vision } from '../client/vision.js';

const FOV_HIP = 62, FOV_VIEW = 50, FOV_MENU = 46, NEAR = 0.12, FAR = 1500;
const FOG_DENSITY = 0.0105;
/** Dusk palette (display-space hex). The sky meets the fog colour exactly at the horizon, all the way round. */
const SKY = {
  fog: 0x4a4159, bandW: 0xf48a48, bandE: 0x86627f, lowW: 0xb2506f, lowE: 0x3f3a6c,
  midW: 0x45306e, midE: 0x232a5d, zen: 0x0a0f2c, glow: 0xffb468, cloudW: 0xffa06c, cloudE: 0x24233f,
};
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const GLOW_DIR = unit([-0.9, 0.02, -0.43]);   // afterglow sits west-north-west, behind the Ember side
const KEY_DIR = unit([-0.5, 0.8, -0.36]);     // direction towards the key light: high north-west

/** Quality ladder, best first: [pixel ratio cap, R.quality]. */
const TIERS = [[2, 2], [1.5, 2], [1.5, 1], [1, 1], [1, 0], [0.75, 0]];

/** Frame-time governor. Pure logic (unit-tested): feed it real frame times, it moves `tier` with hysteresis.
 *  lo/hi = best/worst tier allowed, maxFails = failed step-ups tolerated before a tier is given up for good. */
function makeGovernor(lo, hi, start, frozen, maxFails = 3) {
  return {
    tier: clamp(start, lo, hi), lo, hi, frozen: !!frozen, maxFails,
    ema: 16.7, slow: 0, fast: 0, hold: 0, lastUp: -99, ceil: lo, ceilUntil: 0, fails: 0, same: 0, emaAtDrop: 0, capped: false,
    settle(now, secs) { this.hold = Math.max(this.hold, now + secs); this.slow = 0; this.fast = 0; },
    /** ms = time since the previous frame, now in seconds. Returns true when `tier` changed. */
    sample(ms, now) {
      if (this.frozen || !(ms > 0) || ms > 250) return false;      // long gaps are tab switches, not load
      this.ema += (ms - this.ema) * 0.1;
      if (now < this.hold) return false;
      const dt = ms / 1000, slowAt = this.capped ? 46 : 24, fastAt = this.capped ? 35.5 : 17.8;
      this.slow = this.ema > slowAt ? this.slow + dt : Math.max(0, this.slow - dt * 2);
      this.fast = this.ema < fastAt ? this.fast + dt : 0;
      if (this.slow > 1.5 && this.tier < this.hi) return this.drop(now);
      const mayClimb = this.tier - 1 >= this.ceil || now >= this.ceilUntil;
      if (this.fast > 6 && this.tier > this.lo && mayClimb) { this.tier--; this.lastUp = now; this.settle(now, 1.5); return true; }
      return false;
    },
    drop(now) {
      // A browser that caps frames at 30 Hz never gets faster: notice that and stop sacrificing quality.
      const flat = Math.abs(this.ema - this.emaAtDrop) < 1.6 && this.ema > 30 && this.ema < 37;
      this.same = flat ? this.same + 1 : 0; this.emaAtDrop = this.ema;
      if (this.same >= 2 && !this.capped) {
        this.capped = true; this.tier = Math.max(this.lo, this.tier - 2); this.settle(now, 2); return true;
      }
      if (now - this.lastUp < 10) {                                  // the last step up did not hold: back off
        this.fails++; this.ceil = this.tier + 1; this.lastUp = -99;
        this.ceilUntil = this.fails >= this.maxFails ? Infinity : now + 30 * Math.pow(2, this.fails);
      }
      this.tier++; this.settle(now, 1.5); return true;
    },
  };
}

// ---------------------------------------------------------------- light from the camera picture (SPEC 13.20) ----
// What is drawn over the camera picture is lit like the room the picture shows. About once a second Vision.tone() gives
// the mean brightness and colour of the picture (8 x 8 px, four numbers); lightFor() turns them into a light and
// lightStep() moves the light there over about a second, so nothing flickers. On the range the light is neutral.
const CAM_MIN = 0.35, CAM_MAX = 1.6;   // a dark room .. sunlight; 1 = neutral (a picture that averages mid-grey)
const CAM_TAU = 0.6;                   // seconds: about four fifths of the way to a new sample after one second
const CAM_TINT = 0.5;                  // how much of the picture's colour cast the light takes on
const CAM_EXPO = 0.4;                  // share of `level` (as an exponent) applied as exposure; the rest goes to the lamps
const BASE = { exposure: 1.05, hemi: 0.8, key: 1.15, vHemi: 0.85, vKey: 1.1 };
/** The light everything over the camera picture is lit with. One object for good: read it, never replace it.
 *  level: 1 neutral, CAM_MIN in a dark room .. CAM_MAX in sunlight; r, g, b: a gentle tint around 1. */
const CAM = { level: 1, r: 1, g: 1, b: 1 }, CAM_TO = { level: 1, r: 1, g: 1, b: 1 };
/** Camera sample -> light. luma, r, g, b = means of the picture (0..255, as displayed). Pure; writes and returns out. */
function lightFor(luma, r, g, b, out) {
  out.level = 1; out.r = 1; out.g = 1; out.b = 1;
  if (!(luma >= 0) || !(luma <= 255)) return out;
  const lin = Math.pow(luma / 255, 2.2);                              // about linear light; 0.18 is a mid-grey picture
  out.level = clamp(Math.round(Math.cbrt(lin / 0.18) * 1000) / 1000, CAM_MIN, CAM_MAX);
  const u = clamp((luma - 10) / 35, 0, 1), k = CAM_TINT * u * u * (3 - 2 * u);   // a black picture has only colour noise
  if (!(k > 0) || !(r >= 0 && g >= 0 && b >= 0)) return out;
  let tr = clamp(1 + k * (r / luma - 1), 0.8, 1.2), tg = clamp(1 + k * (g / luma - 1), 0.8, 1.2), tb = clamp(1 + k * (b / luma - 1), 0.8, 1.2);
  for (let i = 0; i < 3; i++) {                                       // a tint changes the colour, not how bright things are
    const y = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;
    tr = clamp(tr / y, 0.8, 1.2); tg = clamp(tg / y, 0.8, 1.2); tb = clamp(tb / y, 0.8, 1.2);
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

// ---------------------------------------------------------------- menu flight ----
// Closed loop of [camera x, y, z, look x, y, z]. One key every FLIGHT_STEP seconds (uniform Catmull-Rom, so key
// spacing is pacing). Low passes along the lanes, a rise past each watchtower, a high establishing arc.
const FLIGHT_STEP = 5.4;
const FLIGHT = [
  [-27.5, 1.45, 1.4, -10, 1.5, 0.2],
  [-18.5, 1.3, 1.0, -2, 1.5, -0.2],
  [-9.6, 1.75, 0.3, 8, 1.6, 0.6],
  [-1.5, 2.3, 0.2, 14, 2.4, 3.5],
  [7.5, 3.3, 1.6, 21, 4.6, 12.5],
  [14.6, 5.2, 8.8, 23, 5.8, 18],
  [18.3, 7.4, 13.8, 21, 4.2, 19.5],
  [19.6, 9.6, 19.4, 8, 3, 9],
  [24.5, 11.8, 16.5, -2, 0.5, 1],
  [28, 11.5, 6.5, -6, 0, -4],
  [26.5, 9.2, -4.5, -2, 0.5, -10],
  [21.5, 6.4, -9.8, 0, 1.2, -12.8],
  [13, 3.3, -12.4, -6, 1.4, -13.4],
  [4.8, 1.65, -13.4, -12, 2.2, -14.5],
  [-3.6, 1.7, -13.7, -19, 4, -16.5],
  [-11.5, 3.2, -13.2, -23, 5.6, -18],
  [-17.6, 6.1, -13.6, -23.4, 4.4, -18.6],
  [-22.6, 9.3, -11.2, -12, 2, -6],
  [-27.5, 9.6, -4.5, -4, 0.5, 2],
  [-29, 6.2, 2.2, -8, 1, 3],
  [-29.6, 3, 3.6, -12, 1.4, 2],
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

// ---------------------------------------------------------------- sky ----
const SKY_VS = `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = viewMatrix * vec4(position, 0.0);
  gl_Position = projectionMatrix * vec4(p.xyz, 1.0);
  gl_Position.z = gl_Position.w;
}`;
const SKY_FS = `
uniform vec3 uFog, uBandW, uBandE, uLowW, uLowE, uMidW, uMidE, uZen, uGlow, uCloudW, uCloudE, uGlowDir;
uniform sampler2D tCloud;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float w = 0.5 + 0.5 * dot(normalize(d.xz + vec2(1e-5)), normalize(uGlowDir.xz));
  w = w * w * (3.0 - 2.0 * w);
  vec3 col = uFog;
  col = mix(col, mix(uBandE, uBandW, w), smoothstep(0.0, 0.06, h));
  col = mix(col, mix(uLowE, uLowW, w), smoothstep(0.035, 0.19, h));
  col = mix(col, mix(uMidE, uMidW, w), smoothstep(0.13, 0.43, h));
  col = mix(col, uZen, smoothstep(0.34, 0.93, h));
  float g = max(dot(d, uGlowDir), 0.0);
  col += uGlow * (pow(g, 9.0) * 0.30 + pow(g, 70.0) * 0.42) * (1.0 - smoothstep(0.0, 0.34, h));
  if (h > 0.012 && h < 0.52) {
    // a flat deck of streaky cloud, in perspective: bands run across the afterglow and bunch up towards the horizon
    vec2 cp = d.xz / (h + 0.13);
    vec2 ax = normalize(uGlowDir.xz);
    vec2 cuv = vec2(cp.x * ax.y - cp.y * ax.x, dot(cp, ax));
    float c = texture2D(tCloud, cuv * vec2(0.021, 0.083)).r;
    c *= 0.5 + 1.1 * texture2D(tCloud, cuv * vec2(0.0063, 0.019) + 0.37).r;
    c *= smoothstep(0.012, 0.06, h) * (1.0 - smoothstep(0.2, 0.52, h));
    vec3 lit = mix(uCloudE, uCloudW, pow(w, 1.4) * (1.0 - 1.7 * h));
    col = mix(col, lit, clamp(c, 0.0, 1.0) * 0.86);
  }
  col = mix(col, uFog, 1.0 - smoothstep(-0.05, 0.0, h));
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) * (1.6 / 255.0);
  gl_FragColor = linearToOutputTexel(sRGBToLinear(vec4(max(col, 0.0), 1.0)));
}`;

const S = {            // private engine state
  ctx: null, lost: false, world: 'sim', gov: null, last: 0, camStamp: -1,
  flightT: 0, flightFixed: false, trauma: 0, wasAlive: true, downAt: 0, downYaw: 0, downMax: 2.8,
  matchAt: -9, wasMatch: false, fog: null, sky: null, stars: null, hemi: null, key: null,
  viewPool: null, pool: [0, 0, 0], shadowMode: '', mobile: false, pose: [0, 0, 0, 0, 0, 0],
  vHemi: null, vKey: null, tints: null, camHave: false, camN: -1, camPin: false, lit: [0, 0, 0, 0],
};
let R = null, T = null, V3 = null;

function hexUniform(h) { return { value: new T.Color(h) }; }

function cloudTexture() {
  const n = 256, c = document.createElement('canvas'); c.width = n; c.height = n;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
  let seed = 9173; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 150; i++) {                                       // long soft streaks, wrapped so the tile repeats
    const x = rnd() * n, y = rnd() * n, len = 26 + rnd() * 90, th = 2.2 + rnd() * 7, a = 0.1 + rnd() * 0.3;
    for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) {
      if (x + ox + len < 0 || x + ox - len > n || y + oy + th < 0 || y + oy - th > n) continue;
      g.save(); g.translate(x + ox, y + oy); g.scale(len, th);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      gr.addColorStop(0, 'rgba(255,255,255,' + a + ')'); gr.addColorStop(0.5, 'rgba(255,255,255,' + a * 0.5 + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill(); g.restore();
    }
  }
  const t = new T.CanvasTexture(c);
  t.wrapS = T.RepeatWrapping; t.wrapT = T.RepeatWrapping; t.anisotropy = Math.min(4, R.renderer.capabilities.getMaxAnisotropy());
  return t;
}

function buildSky() {
  const uniforms = {
    uFog: hexUniform(SKY.fog), uBandW: hexUniform(SKY.bandW), uBandE: hexUniform(SKY.bandE), uLowW: hexUniform(SKY.lowW),
    uLowE: hexUniform(SKY.lowE), uMidW: hexUniform(SKY.midW), uMidE: hexUniform(SKY.midE), uZen: hexUniform(SKY.zen),
    uGlow: hexUniform(SKY.glow), uCloudW: hexUniform(SKY.cloudW), uCloudE: hexUniform(SKY.cloudE),
    uGlowDir: { value: new T.Vector3(GLOW_DIR[0], GLOW_DIR[1], GLOW_DIR[2]) }, tCloud: { value: cloudTexture() },
  };
  S.skyGeo = new T.SphereGeometry(10, 40, 20);
  S.skyMat = new T.ShaderMaterial({ uniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: T.BackSide, depthWrite: false, fog: false });
  const sky = new T.Mesh(S.skyGeo, S.skyMat);
  sky.frustumCulled = false; sky.renderOrder = 1000; sky.matrixAutoUpdate = false;   // drawn after the opaque yard: only visible sky is shaded
  return sky;
}

function buildStars() {
  const n = 190, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let seed = 4421; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < n; i++) {
    const y = 0.2 + 0.8 * rnd(), a = rnd() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    pos[i * 3] = x * 900; pos[i * 3 + 1] = y * 900; pos[i * 3 + 2] = z * 900;
    // early stars: few, faint towards the afterglow and the horizon
    const west = 0.5 + 0.5 * (x * GLOW_DIR[0] + z * GLOW_DIR[2]) / Math.max(0.2, r);
    const b = Math.pow(rnd(), 2.4) * (0.25 + 0.75 * clamp((y - 0.2) / 0.5, 0, 1)) * (1 - 0.75 * west * (1 - y));
    const warm = rnd();
    col[i * 3] = b * (0.8 + 0.2 * warm); col[i * 3 + 1] = b * 0.86; col[i * 3 + 2] = b * (1 - 0.25 * warm);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('color', new T.BufferAttribute(col, 3));
  const mat = new T.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false });
  const pts = new T.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = -900;
  return pts;
}

/** Environment map: the dusk sky plus sodium emitters where the floodlights hang, so metal picks up warm glints. */
function buildEnv() {
  const es = new T.Scene(), tmp = [];
  const sky = new T.Mesh(S.skyGeo, S.skyMat); sky.frustumCulled = false; es.add(sky);
  const disc = (r, color, x, y, z, flat) => {
    const geo = new T.CircleGeometry(r, 20), mat = new T.MeshBasicMaterial({ color, side: T.DoubleSide, fog: false });
    const m = new T.Mesh(geo, mat); m.position.set(x, y, z);
    if (flat) m.rotation.x = -Math.PI / 2; else m.lookAt(0, 0, 0);
    es.add(m); tmp.push(geo, mat);
  };
  disc(70, new T.Color(0.034, 0.03, 0.033), 0, -1.6, 0, true);                       // wet asphalt below
  for (const [x, z] of [[-9, -7], [10, 6], [2, 11], [-4, -13]]) disc(4.2, new T.Color(0.42, 0.24, 0.085), x, -1.55, z, true);   // lit pools bounce warm
  disc(4.4, new T.Color(2.6, 2.0, 1.35), KEY_DIR[0] * 20, KEY_DIR[1] * 20, KEY_DIR[2] * 20);   // the big floodlight bank
  for (const [az, el] of [[18, 17], [72, 13], [128, 20], [196, 15], [251, 22], [318, 14]]) {
    const a = az * DEG, e = el * DEG, c = Math.cos(e);
    disc(1.15, new T.Color(9.5, 4.9, 1.6), Math.sin(a) * c * 20, Math.sin(e) * 20, -Math.cos(a) * c * 20);
  }
  const pm = new T.PMREMGenerator(R.renderer), auto = R.renderer.autoClear;
  R.renderer.autoClear = true;
  const rt = pm.fromScene(es, 0.03, 0.1, 100);
  R.renderer.autoClear = auto; pm.dispose();
  for (const o of tmp) o.dispose();
  return rt;
}

// ---------------------------------------------------------------- quality ----
function pixelRatio() {
  const View = S.ctx.View, cap = TIERS[S.gov.tier][0];
  let pr = Math.min(window.devicePixelRatio || 1, cap);
  const px = View.w * View.h * pr * pr, max = 3.4e6;                 // never shade more than ~3.4 MP
  if (px > max) pr *= Math.sqrt(max / px);
  return Math.max(0.5, pr);
}
function resize() {
  const View = S.ctx.View, w = Math.max(1, View.w | 0), h = Math.max(1, View.h | 0);
  R.renderer.setPixelRatio(pixelRatio());
  R.renderer.setSize(w, h, false);
  R.camera.aspect = w / h; R.viewCam.aspect = w / h;
  R.viewCam.updateProjectionMatrix();
  S.fovNow = -1;
}
function applyTier(announce) {
  const q = TIERS[S.gov.tier][1], changed = q !== R.quality;
  R.quality = q;
  S.key.castShadow = q >= 2;
  resize();
  if (changed && announce) S.ctx.bus.emit('quality', { level: q });
}
function setupGovernor(now) {
  const { G, query } = S.ctx, mode = (G.cfg && G.cfg.quality) || 'auto';
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
  let lo = 0, hi = TIERS.length - 1, start = S.mobile ? (cores <= 4 || mem <= 2 ? 3 : 2) : 0, frozen = !!G.test;
  if (mode === 'low') { lo = 4; start = 4; }
  if (mode === 'high') { hi = 0; start = 0; frozen = true; }
  const forced = query && query.get ? query.get('q') : null;           // ?q=0|1|2 pins the level (demos, tests)
  if (forced !== null && forced !== '' && !isNaN(+forced)) { start = [4, 3, 0][clamp(+forced | 0, 0, 2)]; lo = 0; hi = 5; frozen = true; }
  S.gov = makeGovernor(lo, hi, start, frozen, S.mobile ? 1 : 3);        // phones get one try at each better tier
  S.gov.settle(now, 3);
}

// ---------------------------------------------------------------- shadows ----
function setShadowBox(ext) {
  const cam = S.key.shadow.camera;
  cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = 20; cam.far = 190;
  cam.updateProjectionMatrix();
}
const LR = [0, 0, 0], LU = [0, 0, 0];
function aimShadow() {
  if (!S.key.castShadow) return;
  const mode = R.isAR ? 'ar' : 'sim';
  if (mode !== S.shadowMode) { S.shadowMode = mode; setShadowBox(mode === 'ar' ? 15 : 41); }
  let cx = 0, cz = 0;
  if (R.isAR) {                                                       // open ground: keep a tight box under the player
    const ext = 15, texel = (2 * ext) / S.key.shadow.mapSize.x, p = R.camera.position;
    const a = Math.round((p.x * LR[0] + p.z * LR[2]) / texel) * texel, b = Math.round((p.x * LU[0] + p.z * LU[2]) / texel) * texel;
    const det = LR[0] * LU[2] - LR[2] * LU[0];
    cx = (a * LU[2] - b * LR[2]) / det; cz = (b * LR[0] - a * LU[0]) / det;
  }
  S.key.target.position.set(cx, 0, cz); S.key.target.updateMatrixWorld();
  S.key.position.set(cx + KEY_DIR[0] * 100, KEY_DIR[1] * 100, cz + KEY_DIR[2] * 100);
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
  const G = S.ctx.G, cam = R.camera, wpn = WEAPONS[s.weapon] || WEAPONS.pulse;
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
    fov /= lerp(1, wpn.zoom, clamp(s.ads || 0, 0, 1));
    if (!G.test) fov += 9 * Math.pow(clamp(1 - (now - S.matchAt) / 0.55, 0, 1), 2);   // settle in when the match view opens
  }
  setFov(fov);
}
function poseAR(s) {
  const G = S.ctx.G, cam = R.camera, pose = G.pose || {};
  const hfov = clamp((G.cfg && G.cfg.arFov) || 66, 30, 120);
  const wpn = s ? WEAPONS[s.weapon] || WEAPONS.pulse : null, inMatch = G.phase === 'countdown' || G.phase === 'play';
  const zoom = wpn && inMatch && s.alive !== false ? lerp(1, wpn.zoom, clamp(s.ads || 0, 0, 1)) : 1;
  cam.position.set(s ? s.x : 0, EYE, s ? s.z : 0);
  cam.rotation.set((s ? s.pitch : 0) * DEG, -(s ? s.yaw : 0) * DEG, -(pose.roll || 0) * DEG, 'YXZ');
  setFov(2 * Math.atan(Math.tan(vfovFor(hfov, cam.aspect) * DEG / 2) / zoom) / DEG);
  setCamZoom(zoom);
}
/** The scope in the real world: the camera picture is magnified about its centre by the same factor as the 3D view,
 *  so everything virtual stays glued to what the camera shows. R.camZoom tells the other modules (person detector). */
function setCamZoom(zoom) {
  const z = zoom > 1.001 ? zoom : 1;
  if (Math.abs(z - R.camZoom) < 0.0005) return;
  R.camZoom = z;
  const video = S.ctx.dom && S.ctx.dom.cam;
  if (video) video.style.transform = z > 1 ? 'scale(' + z.toFixed(4) + ')' : '';
}
function applyShake(dt, now) {
  if (S.trauma <= 0) return;
  const k = S.trauma * S.trauma, t = now * 31, rot = R.camera.rotation;
  rot.x += k * 0.032 * Math.sin(t * 1.31 + 1.0);
  rot.y += k * 0.032 * Math.sin(t * 1.73 + 4.1);
  rot.z += k * 0.05 * Math.sin(t * 2.17 + 2.3);
  R.camera.position.y += k * 0.035 * Math.sin(t * 2.9);
  S.trauma = Math.max(0, S.trauma - dt * 1.7);
}
/** The win or lose moment (SPEC 13.5): for END_MOMENT s after the result the view stays where the player stands. */
const endMoment = (G, now) => G.phase === 'end' && G.endAt > 0 && now >= G.endAt && now - G.endAt < END_MOMENT;
function updateCamera(dt, now) {
  const G = S.ctx.G, s = G.self, cam = R.camera;
  const inMatch = G.phase === 'countdown' || G.phase === 'play' || endMoment(G, now);
  if (inMatch && !S.wasMatch) { S.matchAt = now; S.wasAlive = true; }
  S.wasMatch = inMatch;
  if (R.isAR) poseAR(s); else if (inMatch && s) poseMatch(s, dt, now); else poseFlight(dt);
  if (inMatch || R.isAR) applyShake(dt, now); else S.trauma = 0;
  cam.updateMatrixWorld();
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  if (S.stars) S.stars.position.copy(cam.position);
  S.camStamp = now;
}
/** Warm the weapon layer when the player stands in a sodium pool (Arena3D bakes the lamp light). */
function updateViewLight(dt) {
  const A = S.ctx.mods && S.ctx.mods.Arena3D, cam = R.camera;
  let lum = 0;
  if (!R.isAR && A && A.lightAt) { A.lightAt(cam.position.x, cam.position.z, S.pool); lum = S.pool[0] * 0.5 + S.pool[1] * 0.4 + S.pool[2] * 0.1; }
  S.viewPool.intensity = damp(S.viewPool.intensity, clamp(lum * 0.55, 0, 1.25), 6, dt);
}

/** Follow the camera picture (real world) or go back to neutral (range). dt = real seconds since the last frame. */
function updateCamLight(dt) {
  if (!R.isAR) {
    if (S.camHave || CAM.level !== 1) { S.camHave = false; S.camN = -1; lightFor(NaN, 0, 0, 0, CAM_TO); lightFor(NaN, 0, 0, 0, CAM); }
  } else {
    const t = S.camPin ? null : Vision.tone(S.ctx.dom && S.ctx.dom.cam);
    if (t && t.n !== S.camN) { S.camN = t.n; lightFor(t.luma, t.r, t.g, t.b, CAM_TO); }
    if (t || S.camPin) {
      if (S.camHave) lightStep(CAM, CAM_TO, dt);
      else { S.camHave = true; CAM.level = CAM_TO.level; CAM.r = CAM_TO.r; CAM.g = CAM_TO.g; CAM.b = CAM_TO.b; }   // the first look at a room is not faded in
    }
  }
  applyCamLight();
}
/** Put CAM on the lamps of both layers and on the exposure. Lit colour = lamps x exposure = level; whatever glows by
 *  itself or mirrors the environment map only sees the exposure share, so visors and strips stay readable in the dark. */
function applyCamLight() {
  const l = S.lit;
  if (l[0] === CAM.level && l[1] === CAM.r && l[2] === CAM.g && l[3] === CAM.b) return;
  l[0] = CAM.level; l[1] = CAM.r; l[2] = CAM.g; l[3] = CAM.b;
  const lamps = lampShare(CAM.level), expo = CAM.level / lamps;
  R.renderer.toneMappingExposure = BASE.exposure * expo;
  S.hemi.intensity = BASE.hemi * lamps; S.key.intensity = BASE.key * lamps;
  S.vHemi.intensity = BASE.vHemi * lamps; S.vKey.intensity = BASE.vKey * lamps;
  for (let i = 0; i < S.tints.length; i += 2) { const c = S.tints[i], b = S.tints[i + 1]; c.setRGB(b.r * CAM.r, b.g * CAM.g, b.b * CAM.b); }
}

function onLost(e) { e.preventDefault(); S.lost = true; }
/** three.js rebuilds its GL state on restore (new shadow map, info and background objects), so every renderer
 *  setting that lives on those objects is applied again, and the environment map is rendered afresh. */
function onRestored() {
  S.lost = false;
  try {
    const r = R.renderer;
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap; r.info.autoReset = false;
    r.setClearColor(SKY.fog, R.isAR ? 0 : 1);
    S.lit[0] = -1; applyCamLight();                                   // the exposure lives on the renderer
    if (S.key.shadow.map) { S.key.shadow.map.dispose(); S.key.shadow.map = null; }
    const old = R.env, rt = buildEnv();
    if (old) {                                                        // keep R.env's identity: other modules hold it
      const props = r.properties, src = props.get(rt.texture), dst = props.get(old);
      dst.__webglTexture = src.__webglTexture; dst.__webglInit = true;
    } else { R.env = rt.texture; R.scene.environment = R.env; R.viewScene.environment = R.env; }
    resize();
    S.gov.settle(performance.now() / 1000, 3);
    S.ctx.bus.emit('quality', { level: R.quality });                  // lets other modules refresh anything GPU-side
  } catch (err) { console.error('[Engine] restore', err); }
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
    let renderer = null;
    try {
      renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: !(G.cfg && G.cfg.quality === 'low'), powerPreference: 'high-performance', stencil: false });
    } catch (err) { renderer = null; }
    if (!renderer || !renderer.getContext()) throw new Error('WebGL is not available on this device, so the 3D view cannot start.');
    renderer.outputEncoding = T.sRGBEncoding;
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    renderer.autoClear = false; renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.setClearColor(SKY.fog, 1);

    const scene = new T.Scene(), world = new T.Group(), viewScene = new T.Scene();
    world.name = 'world'; scene.add(world);
    const camera = new T.PerspectiveCamera(FOV_HIP, 2, NEAR, FAR); camera.rotation.order = 'YXZ';
    const viewCam = new T.PerspectiveCamera(FOV_VIEW, 2, 0.01, 10);
    scene.add(camera); viewScene.add(viewCam);
    S.fog = new T.FogExp2(SKY.fog, FOG_DENSITY); scene.fog = S.fog;

    // Standard lighting (SPEC 6.7): cool hemisphere fill + one warm key from high north-west.
    S.hemi = new T.HemisphereLight(0x6f7fa8, 0x3a2f28, BASE.hemi); scene.add(S.hemi);
    S.key = new T.DirectionalLight(0xffd9a8, BASE.key);
    S.key.position.set(KEY_DIR[0] * 100, KEY_DIR[1] * 100, KEY_DIR[2] * 100);
    S.key.shadow.mapSize.set(S.mobile ? 1536 : 2048, S.mobile ? 1536 : 2048);
    S.key.shadow.bias = -0.0004; S.key.shadow.normalBias = 0.035;
    scene.add(S.key); scene.add(S.key.target);
    // unit vectors spanning the light's view plane (used to snap the AR shadow box to whole texels)
    const lx = KEY_DIR[2], lz = -KEY_DIR[0], ll = Math.hypot(lx, lz); LR[0] = lx / ll; LR[1] = 0; LR[2] = lz / ll;
    LU[0] = KEY_DIR[1] * LR[2]; LU[1] = KEY_DIR[2] * LR[0] - KEY_DIR[0] * LR[2]; LU[2] = -KEY_DIR[1] * LR[0];

    // Weapon layer: its own fill + key from the upper left, plus a warm top light driven by the yard's lamp pools.
    S.vHemi = new T.HemisphereLight(0x8c9bc4, 0x40342c, BASE.vHemi); viewScene.add(S.vHemi);
    const vKey = S.vKey = new T.DirectionalLight(0xffdcb0, BASE.vKey); vKey.position.set(-1.3, 1.7, 0.9); viewScene.add(vKey);
    S.viewPool = new T.DirectionalLight(0xffa860, 0); S.viewPool.position.set(0.25, 2, -0.5); viewScene.add(S.viewPool);
    // the lamp colours the camera picture tints (SPEC 13.20), each with its own untinted colour
    S.tints = [S.hemi.color, S.hemi.groundColor, S.key.color, S.vHemi.color, S.vHemi.groundColor, vKey.color].reduce((a, c) => { a.push(c, c.clone()); return a; }, []);
    S.lit[0] = 1; S.lit[1] = 1; S.lit[2] = 1; S.lit[3] = 1;

    R = this.R = {
      camZoom: 1,                                                       // real world: how far the scope magnifies the camera picture
      camLight: CAM,                                                    // the room's light, as Engine.camLight (SPEC 13.20)
      THREE: T, renderer, scene, camera, world, viewScene, viewCam, quality: 1, isAR: false, env: null,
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
    };

    S.sky = buildSky(); scene.add(S.sky);
    S.stars = buildStars(); scene.add(S.stars);
    try { R.env = buildEnv().texture; } catch (err) { console.error('[Engine] environment map', err); R.env = null; }
    scene.environment = R.env; viewScene.environment = R.env;

    S.last = performance.now();
    setupGovernor(S.last / 1000);
    applyTier(false);
    S.flightT = 41;                                                    // open on the high establishing arc
    S.world = 'sim'; this.setWorld('sim');

    bus.on('resize', () => { if (R) { resize(); S.gov.settle(performance.now() / 1000, 1.5); } });
    bus.on('phase', () => { if (S.gov) S.gov.settle(performance.now() / 1000, 2); });
    bus.on('cfg', (e) => {
      if (!e || e.key !== 'quality') return;
      setupGovernor(performance.now() / 1000); applyTier(true);
    });
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);
    return R;
  },

  setWorld(world) {
    S.world = world === 'ar' ? 'ar' : 'sim';
    if (!R) return;
    R.isAR = S.world === 'ar';
    if (!R.isAR) setCamZoom(1);
    S.sky.visible = !R.isAR; S.stars.visible = !R.isAR;
    S.fog.density = R.isAR ? 0 : FOG_DENSITY;                          // density 0 instead of removing fog: no shader rebuild
    R.renderer.setClearColor(SKY.fog, R.isAR ? 0 : 1);
    S.fovNow = -1;
  },

  /** Arena3D calls this first in the frame so every later module sees this frame's camera; render() covers the rest. */
  updateCamera(dt, now) { if (R && !S.lost) updateCamera(dt, now); },

  render(dt, now) {
    if (!R || S.lost) return;
    const t = performance.now(), ms = t - S.last; S.last = t;
    if (S.gov.sample(ms, t / 1000)) applyTier(true);
    if (S.camStamp !== now) updateCamera(dt, now);
    updateCamLight(ms > 0 ? Math.min(ms, 250) / 1000 : 0);
    updateViewLight(dt);
    aimShadow();
    const r = R.renderer;
    r.info.reset();
    r.clear(true, true, false);
    r.render(R.scene, R.camera);
    r.clearDepth();
    r.render(R.viewScene, R.viewCam);
  },

  // ---- helpers for the yard, demos and tests (not part of the SPEC contract) ----
  /** Pin the menu flight to time t (seconds); pass null to let it run again. */
  flightAt(t) { S.flightFixed = t !== null && t !== undefined; if (S.flightFixed) S.flightT = +t || 0; },
  flightPose, FLIGHT_SECONDS, makeGovernor, KEY_DIR, GLOW_DIR, SKY, TIERS,
  /** The room's light (SPEC 13.20): { level, r, g, b }, smoothed, neutral on the range. Also R.camLight. Read only. */
  camLight: CAM, lightFor, lightStep, lampShare,
  /** Demos and tests without a camera: light the real world as a picture of this mean brightness and colour (0..255)
   *  would; pass nothing to follow the camera again. Takes effect with the next frame, at once. */
  pinCamLight(luma, r, g, b) {
    S.camPin = luma !== undefined && luma !== null; S.camHave = false; S.camN = -1;
    if (S.camPin) lightFor(+luma, r === undefined ? +luma : +r, g === undefined ? +luma : +g, b === undefined ? +luma : +b, CAM_TO);
  },
  /** Sky colour (display space, 0..1) for a unit direction — same maths as the shader, without clouds. */
  skyAt(dx, dy, dz, out) {
    const c = (h, i) => ((h >> (16 - 8 * i)) & 255) / 255, mix = (a, b, t) => a + (b - a) * t;
    const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const hl = Math.hypot(dx, dz) || 1, gl = Math.hypot(GLOW_DIR[0], GLOW_DIR[2]);
    let w = 0.5 + 0.5 * ((dx * GLOW_DIR[0] + dz * GLOW_DIR[2]) / (hl * gl)); w = w * w * (3 - 2 * w);
    const g = Math.max(0, dx * GLOW_DIR[0] + dy * GLOW_DIR[1] + dz * GLOW_DIR[2]);
    const glow = (Math.pow(g, 9) * 0.3 + Math.pow(g, 70) * 0.42) * (1 - ss(0, 0.34, dy));
    for (let i = 0; i < 3; i++) {
      let v = c(SKY.fog, i);
      v = mix(v, mix(c(SKY.bandE, i), c(SKY.bandW, i), w), ss(0, 0.06, dy));
      v = mix(v, mix(c(SKY.lowE, i), c(SKY.lowW, i), w), ss(0.035, 0.19, dy));
      v = mix(v, mix(c(SKY.midE, i), c(SKY.midW, i), w), ss(0.13, 0.43, dy));
      v = mix(v, c(SKY.zen, i), ss(0.34, 0.93, dy));
      v += c(SKY.glow, i) * glow;
      out[i] = mix(v, c(SKY.fog, i), 1 - ss(-0.05, 0, dy));
    }
    return out;
  },
  stats() {
    if (!R) return null;
    const i = R.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, lines: i.render.lines, points: i.render.points, quality: R.quality, tier: S.gov.tier, pixelRatio: +R.renderer.getPixelRatio().toFixed(2), textures: i.memory.textures, geometries: i.memory.geometries, programs: i.programs ? i.programs.length : 0 };
  },
};
