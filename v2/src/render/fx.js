// Prism Tag v2 — Fx (SPEC 6.10): tracers, muzzle flashes, impacts, energy splashes, explosions, damage numbers, dust.
// Two instanced meshes draw everything: one premultiplied-alpha particle batch (a particle can go from additive fire
// to occluding smoke inside a single draw call) and one batch of pixel-sized digits. One pooled PointLight.
// Nothing allocates per frame: particles live in flat Float32Array pools and are written into one instance buffer.
// SPEC 13.20: a shot leaves a line from the muzzle to where it lands, a rig that is hit gets a ring, a shot that lands
// on nothing ends in a puff, a rig going down throws debris and smoke; smoke, dust and debris take the room's light
// (R.camLight). On a real person in the real world nothing is drawn where the shot lands.
import { WEAPONS, TEAM, HOSTILE, FRIENDLY, EYE, BEAMS, BOSSES, PERKS } from '../core/const.js';
import { clamp, DEG, makeRng, LONGEST } from '../core/util.js';
import { CALM, calmer } from '../core/calm.js';
import { Lock, markScale } from './lock.js';
import { makePhysics } from './physics.js';
import { makeWorldCases } from './worldcases.js';
import { SHEET_COLOR, SHEET_ALPHA, SHEET_SEQ } from './fxsheet.js';
import { tintShare } from './roomlight.js';
import { Where, SEEN } from '../client/whereis.js';

const TAU = Math.PI * 2;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rgb = (h, k = 1) => [((h >> 16) & 255) / 255 * k, ((h >> 8) & 255) / 255 * k, (h & 255) / 255 * k];

// ---------------------------------------------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------------------------------------------
const INST = 20;                 // floats per instance: iPos, iAxis, iSize, iUv, iColor
const INST_MAX = 2200;
const CAP = { decal: 72, smoke: 230, glow: 1500 };
const SOFT = {                   // soft limits per quality level (0 low, 1 mid, 2 high)
  decal: [26, 44, 64], smoke: [90, 150, 220], glow: [520, 950, 1450], motes: [0, 36, 64], count: [0.5, 0.78, 1],
};
const TRACER_MAX = 72, NUM_MAX = 20, DIGITS_MAX = NUM_MAX * 4;
/** The rounds. Every gun fires bullets: a short, very fast streak, seen for a frame or a few and never a line that stays.
 *  speed m/s, bolt = white-hot streak m, trail = seconds of glow behind the head, core/halo widths m, glow = the head m,
 *  hit = impact scale, every = one shot in so many shows its tracer (a bought colour: one in two), flash = how large
 *  another shooter's flash is, dim = share of the brightness, wake = seconds a bolt rifle's disturbed air hangs. */
const RIFLE = { speed: 300, bolt: 2.6, trail: 0.011, core: 0.016, halo: 0.07, glow: 0.12, hit: 1, every: 4 };
const PELLET = { ...RIFLE, speed: 240, bolt: 0.8, trail: 0.006, core: 0.009, halo: 0.035, glow: 0.05, hit: 0.62, every: 5 };
const HEAVY = { ...RIFLE, speed: 620, bolt: 3.4, trail: 0.0065, core: 0.015, halo: 0.06, hit: 1.45, every: 1, wake: 0.14 };
const SMALL = { ...RIFLE, bolt: 1.8, core: 0.013, halo: 0.055, glow: 0.1, hit: 0.75, every: 5 };
// quiet weapons: next to nothing in the air
const HUSHED = { ...SMALL, bolt: 0.9, hit: 0.6, dim: 0.35, flash: 0, every: 8 };
const TRACER = {
  pulse: RIFLE, scatter: { ...PELLET, flash: 1.25 }, longshot: { ...HEAVY, flash: 1.4 }, volt: { ...SMALL, hit: 0.8, every: 3, flash: 0.85 },
  forge: { ...RIFLE, hit: 1.1, flash: 1.1 }, trident: RIFLE, meridian: { ...RIFLE, bolt: 3.0 },
  wasp: HUSHED, cyclone: { ...SMALL, hit: 0.7, flash: 0.85 }, spark: { ...SMALL, flash: 0.75 }, hush: HUSHED, buzz: { ...SMALL, hit: 0.65, flash: 0.75 }, brute: { ...RIFLE, hit: 1.3, flash: 1.15 },
  skylark: { ...HEAVY, hit: 1.2, flash: 1.15, wake: 0.12 }, cadence: { ...RIFLE, hit: 1.25, flash: 1.25, every: 2 },
  torrent: { ...PELLET, flash: 1.15 }, monsoon: { ...RIFLE, hit: 1.05, flash: 1.3, every: 3 },
};
/** The case a weapon leaves behind (worldcases.js). */
const caseKind = (w) => { const f = WEAPONS[w] && WEAPONS[w].fam; return f === 'shotgun' ? 'shell' : f === 'sidearm' || f === 'smg' ? 'pistol' : 'rifle'; };
/** The flash at somebody else's muzzle, by class (mine is drawn by viewmodel.js). Metres: star = the bright heart, tongue =
 *  [length, width] of the flame ahead, jets = flames out of the sides, jet = [length, width, lean forward 0..1], grains =
 *  burning powder thrown out, smoke = what is left in the air, heat = how much each shot adds to the wisp after a burst. */
const FLASH_LIFE = 0.033, FLASH_SIZE = [1.15, 1, 1];
const FLASH = {
  rifle:   { star: 0.24, tongue: [0.30, 0.13], jets: 3, jet: [0.17, 0.08, 0.62], grains: 0, smoke: 0.30, heat: 1 },
  smg:     { star: 0.19, tongue: [0.20, 0.11], jets: 0, jet: [0, 0, 0], grains: 0, smoke: 0.22, heat: 0.8 },
  sidearm: { star: 0.21, tongue: [0.12, 0.13], jets: 0, jet: [0, 0, 0], grains: 1, smoke: 0.24, heat: 1.2 },
  shotgun: { star: 0.36, tongue: [0.42, 0.34], jets: 2, jet: [0.34, 0.20, 0.93], grains: 5, smoke: 0.62, heat: 3 },
  sniper:  { star: 0.27, tongue: [0.36, 0.12], jets: 2, jet: [0.44, 0.17, -0.12], grains: 2, smoke: 0.55, heat: 3 },
  heavy:   { star: 0.29, tongue: [0.40, 0.17], jets: 4, jet: [0.15, 0.08, 0.35], grains: 1, smoke: 0.36, heat: 1 },
  quiet:   { star: 0, tongue: [0, 0], jets: 0, jet: [0, 0, 0], grains: 0, smoke: 0.16, heat: 0.8 },
};
const flashOf = (w) => { const W = WEAPONS[w]; return !W ? FLASH.rifle : W.quiet ? FLASH.quiet : FLASH[W.fam] || FLASH.rifle; };
const TINT = { turret: [1, 0.86, 0.5] };
const TURRET_GUN_Y = 0.95, TURRET_SPEED = 300;      // where Props' turret round leaves and how fast it flies
for (const id in WEAPONS) TINT[id] = rgb(WEAPONS[id].tint);
// Bought tracer colours (SPEC 12), a tint of the tracer and nothing else. 'stock' (no entry here) is plain hot metal; a fixed tint
// replaces it; 'cycle' walks CYCLE one step per trigger pull. Everything is made once, so a shot allocates nothing.
const BEAM_TINT = {}, CYCLE = [], cycleAt = new Map();
for (const b of BEAMS) if (b.tint === 'cycle') BEAM_TINT[b.id] = CYCLE; else if (typeof b.tint === 'number') BEAM_TINT[b.id] = rgb(b.tint);
for (let i = 0; i < 12; i++) {                               // twelve clear hues, all bright enough to read on a dark yard
  const h = i / 12 * 6, f = (n) => { const k = (n + h) % 6; return 1 - 0.74 * Math.max(0, Math.min(k, 4 - k, 1)); };
  CYCLE.push([f(5), f(3), f(1)]);
}
const HUE = [1, 1, 1], AMBER = [1, 0.80, 0.46], WHITE = [1, 1, 1], HOT = [1, 0.93, 0.78], FIRE = [1, 0.72, 0.38];
const NUM_BODY = [1, 1, 1], NUM_HEAD = [1, 0.88, 0.66], NUM_KILL = NUM_BODY;            // small and white; a head hit is a little warmer

// ---------------------------------------------------------------------------------------------------------------
// Sprite atlas (procedural). Channels: R = body (tinted), G = hot core (drawn near white), A = coverage.
// R and G are stored premultiplied by coverage, so filtering and the premultiplied blend stay correct.
// ---------------------------------------------------------------------------------------------------------------
const AW = 512, AH = 256;
// The second picture (fxsheet.js): sprites 200 and up. One blast in 12 frames that melt into each other, lit from above
// and from the side; marks, chips and dust. Its light is worked out in the shader (uAmb, uSun), so it fits the room.
const SHEET = 200, BURST = 200, PUFF = 201, PUFF2 = 202, BALL = 203, HOLE = 204, STONE = 208, CHIPS = 212, DUSTY = 216, SOOTED = 218, FRAMES = 12;
const isSheet = (s) => s >= SHEET;

const SPR = {};                  // name -> index
let RECT = null;                 // Float32Array, 4 per sprite: u0, v0, du, dv
let ATLAS = null;                // { data, tex }

function makeNoise(rnd) {
  const lat = new Float32Array(64 * 64);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const x0 = xi & 63, x1 = (xi + 1) & 63, y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
    const a = lat[y0 + x0], b = lat[y0 + x1], c = lat[y1 + x0], d = lat[y1 + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, oct) => {
    let s = 0, amp = 0.5, n = 0;
    for (let i = 0; i < oct; i++) { s += amp * noise(x, y); n += amp; x = x * 2.03 + 17.1; y = y * 2.03 + 5.3; amp *= 0.5; }
    return s / n;
  };
  /** Seamless noise around a circle: (cx, sy) = unit vector of the direction, k = features per turn / 2 pi. */
  const ring = (cx, sy, k, s) => noise(cx * k + s, sy * k + s * 1.7 + 31);
  return { noise, fbm, ring };
}

function buildAtlas(THREE) {
  const data = new Uint8Array(AW * AH * 4), rects = [], o = [0, 0, 0, 0];
  const { noise, fbm, ring } = makeNoise(makeRng(0x9e3779b1));
  let sx = 0, sy = 0;
  const shelf = (x, y) => { sx = x; sy = y; };
  /** fn(x, y, o): x, y in [-1, 1] (y up); writes o = [body, core, unused, coverage] in 0..1. */
  const add = (name, w, h, fn) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        o[0] = o[1] = o[2] = o[3] = 0;
        fn((x + 0.5) / w * 2 - 1, (y + 0.5) / h * 2 - 1, o);
        const i = ((sy + y) * AW + sx + x) * 4;
        data[i] = sat(o[0]) * 255; data[i + 1] = sat(o[1]) * 255; data[i + 2] = sat(o[2]) * 255; data[i + 3] = sat(o[3]) * 255;
      }
    }
    SPR[name] = rects.length / 4;
    rects.push((sx + 1) / AW, (sy + 1) / AH, (w - 2) / AW, (h - 2) / AH);
    sx += w; if (sx > AW || sy + h > AH) throw new Error('fx atlas is full: ' + name);
  };
  const glowish = (body, core) => { o[0] = body; o[1] = core; o[3] = Math.max(body, core); };

  const across = (x, w) => Math.exp(-Math.pow(x / w, 2)) * smooth(1, 0.78, Math.abs(x));
  // stretched sprites: +y is the head / far end
  add('glow', 128, 128, (x, y) => {
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    glowish(Math.pow(1 - r, 2.3), Math.exp(-r * r * 52));
  });
  add('muzzle', 128, 128, (x, y) => {                // irregular gas star for other players' muzzles
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const reach = 0.28 + 0.72 * Math.pow(ring(x / (r + 1e-6), y / (r + 1e-6), 1.25, 44), 2.2);
    const body = sat(1 - r / reach);
    glowish(sat(Math.pow(body, 0.9) * 1.1 + Math.exp(-r * r * 10) * 0.6) * smooth(1, 0.86, r), sat(Math.pow(body, 2) + Math.exp(-r * r * 30)));
  });
  add('trail', 64, 128, (x, y) => {                  // coloured body of a bolt: comet head, long thinning tail
    const v = (y + 1) * 0.5, along = (0.14 + 0.86 * Math.pow(v, 1.5)) * smooth(1, 0.9, v) * smooth(0, 0.12, v);
    glowish(across(x, 0.22 + 0.34 * v) * along, 0);
  });
  add('cone', 64, 128, (x, y) => {                   // muzzle flame tongue, base at -y
    const v = (y + 1) * 0.5, n = noise(x * 3 + 9, y * 4 + 1), w = 0.62 * Math.pow(1 - v, 0.75) * (0.65 + 0.35 * n) + 0.02;
    const body = smooth(w, w * 0.25, Math.abs(x)) * Math.pow(1 - v, 0.55) * smooth(0, 0.07, v);
    glowish(body, body * smooth(w * 0.6, 0, Math.abs(x)) * (1 - v));
  });
  add('core', 32, 128, (x, y) => {                   // white-hot streak
    const v = (y + 1) * 0.5, along = Math.pow(v, 0.9) * smooth(1, 0.93, v) * smooth(0, 0.1, v);
    glowish(across(x, 0.62) * along * 0.55, across(x, 0.36) * along);
  });
  add('streak', 32, 128, (x, y) => {                 // spark spindle
    const along = Math.pow(sat(1 - y * y), 1.3);
    glowish(across(x, 0.6) * along * 0.7, across(x, 0.34) * along);
  });
  shelf(0, 128);
  add('dot', 64, 64, (x, y) => {
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    glowish(Math.pow(1 - r, 1.5), Math.exp(-r * r * 7));
  });
  add('line', 32, 64, (x, y) => {                    // beam body with soft ends: peaked glow, never a flat band
    const along = smooth(-1, -0.86, y) * smooth(1, 0.9, y), ax = Math.abs(x);
    glowish((Math.exp(-ax * 4.4) * 0.72 + Math.exp(-x * x * 36) * 0.28) * smooth(1, 0.7, ax) * along, Math.exp(-x * x * 26) * along);
  });

  RECT = new Float32Array(rects);
  const tex = new THREE.DataTexture(data, AW, AH, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { data, tex };
}

// ---------------------------------------------------------------------------------------------------------------
// Digit atlas for damage numbers. Channels: R = fill, G = fill + outline, B = soft shadow.
// ---------------------------------------------------------------------------------------------------------------
const GLYPH_W = 51, GLYPH_H = 128, GLYPH_CAP = 56;        // cell size and digit height in atlas px
const NUM_FONT = '680 80px "Prism UI", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
function drawGlyphs(canvas) {
  const g = canvas.getContext('2d');
  g.globalCompositeOperation = 'source-over'; g.shadowColor = 'transparent';
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'lighter';
  g.font = NUM_FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  for (let i = 0; i < 10; i++) {
    const ch = String(i), x = i * GLYPH_W + GLYPH_W / 2, y = 64 + GLYPH_CAP / 2;
    g.save();
    g.beginPath(); g.rect(i * GLYPH_W, 0, GLYPH_W, GLYPH_H); g.clip();
    g.shadowColor = '#00f'; g.shadowBlur = 6; g.shadowOffsetX = 600; g.shadowOffsetY = 3; g.fillStyle = '#00f';
    g.fillText(ch, x - 600, y);
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
    g.strokeStyle = '#0f0'; g.lineWidth = 10.5; g.strokeText(ch, x, y);        // 1.2 px and more on the stage: white numbers over a white wall (test/e2e/sun.cjs)
    g.fillStyle = '#0f0'; g.fillText(ch, x, y);
    g.fillStyle = '#f00'; g.fillText(ch, x, y);
    g.restore();
  }
}
function buildGlyphs(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = GLYPH_H;
  drawGlyphs(canvas);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  const redraw = () => { drawGlyphs(canvas); tex.needsUpdate = true; };
  try { if (document.fonts && document.fonts.load) document.fonts.load(NUM_FONT, '0123456789').then(redraw, () => {}); } catch (e) { /* fallback font stays */ }
  return tex;
}

// ---------------------------------------------------------------------------------------------------------------
// Colour ramps: RAMP_N samples of [r, g, b, alpha, additive, hot] over a particle's life.
// ---------------------------------------------------------------------------------------------------------------
const RAMP_N = 32, RAMP = {};
let RAMPS = null;
const RAMP_KEYS = {
  //        t    r     g     b     a    add  hot
  fade:   [[0,   1, 1, 1,          1,   1,   1], [0.5, 1, 1, 1, 0.5, 1, 0.5], [1, 1, 1, 1, 0, 1, 0]],
  flash:  [[0,   1, 1, 1,          1,   1,   1], [0.25, 1, 1, 1, 0.9, 1, 1], [1, 1, 1, 1, 0, 1, 0.3]],
  spark:  [[0,   1, 0.95, 0.8,     1,   1,   1], [0.35, 1, 0.7, 0.28, 1, 1, 0.7], [0.75, 0.95, 0.34, 0.08, 0.85, 1, 0.15], [1, 0.5, 0.1, 0.02, 0, 1, 0]],
  smoke:  [[0,   1, 1, 1,          0,   0,   0], [0.08, 1, 1, 1, 1, 0, 0], [0.55, 1, 1, 1, 0.8, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  burst:  [[0,   1, 1, 1,          1,   0,   0], [0.7, 1, 1, 1, 0.9, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  stone:  [[0,   1, 1, 1,          1,   0,   0], [0.8, 1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  decal:  [[0,   1, 1, 1,          1,   0,   0], [0.82, 1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
};
function bakeRamps() {
  const names = Object.keys(RAMP_KEYS);
  RAMPS = new Float32Array(names.length * RAMP_N * 6);
  names.forEach((name, r) => {
    const keys = RAMP_KEYS[name];
    RAMP[name] = r;
    for (let i = 0; i < RAMP_N; i++) {
      const t = i / (RAMP_N - 1);
      let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
      const a = keys[k], b = keys[k + 1], f = sat((t - a[0]) / Math.max(1e-6, b[0] - a[0]));
      for (let c = 0; c < 6; c++) RAMPS[(r * RAMP_N + i) * 6 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------------------------------------------
const VERT = `
attribute vec4 iPos;   // xyz, w = rotation (billboard / plane) or minimum width in px (stretched)
attribute vec4 iAxis;  // xyz = axis (stretched) / normal (plane) / x = ground-soften distance, z = 1: glare (billboard); w = mode
attribute vec4 iSize;  // width, height, additive, hot
attribute vec4 iUv;    // atlas rect
attribute vec4 iColor;
uniform vec2 uView;    // stage size in CSS px
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFx;      // additive, hot, fade, view depth
varying vec2 vGround;  // height above the ground plane, soften distance
varying vec4 vNext;    // the sheet: next frame, share of it, 1 = this sprite is on the sheet (-1: mirrored)
varying vec2 vSunAt;   // the sun as the sprite sees it: to its right, up
uniform vec3 uSunV;    // towards the sun, camera space
void main() {
  vNext = vec4(0.0); vSunAt = vec2(0.0);
  if (iSize.z < -0.5) {
    float left = min(iUv.x, iUv.x + iUv.z), to = left > 0.74 ? -0.75 : 0.25, mir = iUv.z < 0.0 ? -1.0 : 1.0;
    vNext = vec4(iUv.xy + uv * iUv.zw + (to > 0.0 ? vec2(0.25, 0.0) : vec2(-0.75, 0.25)), -iSize.z - 1.0, mir);
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vSunAt = iAxis.w < 0.5 ? vec2(uSunV.x * cs + uSunV.y * sn, uSunV.y * cs - uSunV.x * sn) : vec2(0.0, 0.7);
  }
  vec4 mv = modelViewMatrix * vec4(iPos.xyz, 1.0);
  float pxk = 2.0 / (projectionMatrix[1][1] * uView.y);   // metres per px at depth 1
  vec2 c = position.xy;
  float fade = 1.0;
  vGround = vec2(1.0, 0.0);
  if (iAxis.w < 0.5) {                                    // camera-facing billboard
    float pw = max(-mv.z, 0.05) * pxk;
    vec2 q = c * clamp(iSize.xy, vec2(pw * 1.2), vec2(pw * uView.y * 0.9));
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vec2 r = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
    mv.xy += r;
    vGround = vec2(iPos.y + dot(modelViewMatrix[1].xyz, vec3(r, 0.0)), iAxis.x);
    fade = iAxis.y > 0.5 ? smoothstep(0.10, 0.22, -mv.z) : smoothstep(0.12, 0.9, -mv.z);      // what leaves my own blaster may be close
  } else if (iAxis.w < 1.5) {                             // ribbon stretched along an axis, facing the camera
    vec3 ax = (modelViewMatrix * vec4(iAxis.xyz, 0.0)).xyz;
    mv.xyz += ax * (c.y * iSize.y);
    vec3 side = cross(ax, mv.xyz);
    float sl = length(side);
    side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
    float pw = max(-mv.z, 0.05) * pxk;
    mv.xyz += side * (c.x * clamp(iSize.x, iPos.w * pw, iPos.w * 14.0 * pw));
    fade = smoothstep(0.1, 0.8, -mv.z);
  } else {                                                // quad lying on a surface
    vec3 n = iAxis.xyz;
    vec3 t = abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), n));
    vec3 b = cross(n, t);
    vec2 q = c * iSize.xy;
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vec2 r = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
    mv.xyz += (modelViewMatrix * vec4(t * r.x + b * r.y, 0.0)).xyz;
    mv.xyz *= 0.9985;                                     // pull towards the eye: no z-fighting with the surface
  }
  vUv = iUv.xy + uv * iUv.zw;
  vColor = iColor;
  vFx = vec4(iSize.z, iSize.w, fade, -mv.z);
  gl_Position = projectionMatrix * mv;
  if (iAxis.w < 0.5 && iAxis.z > 0.5) {                   // the glare of a burst lies over what stands round it: floor and walls do not cut it off in a line
    float z = mv.z * 0.4;
    gl_Position.z = (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / -z * gl_Position.w;
  }
}`;
const FRAG = `
uniform sampler2D uMap;
uniform vec2 uOcc;     // x: how much additive sprites also cover what is behind them (AR, bright camera image); y: core tint
uniform sampler2D uSheet;
uniform vec3 uAmb, uSunC;
varying vec4 vNext;
varying vec2 vSunAt;
uniform vec3 uLit;     // the room's light on what is not light itself: smoke, dust, debris, scorch (SPEC 13.20)
#ifdef USE_FOG
uniform vec3 fogColor;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear;
uniform float fogFar;
#endif
#endif
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFx;
varying vec2 vGround;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float op = vColor.a * vFx.z;
  if (vGround.y > 0.0) op *= clamp(vGround.x / vGround.y, 0.0, 1.0);
  if (vNext.w != 0.0) {
    vec4 s = texture2D(uSheet, vUv);
    if (vNext.z > 0.001) { vec4 b = texture2D(uSheet, vNext.xy); s = mix(vec4(s.rgb * s.a, s.a), vec4(b.rgb * b.a, b.a), vNext.z); s.rgb /= max(s.a, 0.004); }
    float da = pow(s.a, 1.0 - 0.35 * min(1.0, vFx.y)) * op, side = (s.g - 0.5) * vNext.w;
    vec3 lit = uAmb * (0.30 + 0.70 * s.r) + uSunC * max(0.0, s.r * (0.55 + 0.45 * vSunAt.y) + side * 1.5 * vSunAt.x);
    float h = s.b * vFx.y * smoothstep(0.12, 0.72, s.a);  // no fire in the thin rim: that is smoke and soot. fire: white-yellow where it is thick, orange, then dull red
    float q = min(1.15, h * (0.35 + 1.15 * h) * (0.72 + 0.5 * s.r));
    vec3 fire = min(vec3(2.5, 1.95, 1.25) * q * q * q + vec3(1.05, 0.50, 0.14) * q * q + vec3(0.30, 0.085, 0.015) * h, vec3(1.0, 0.97, 0.88));
    gl_FragColor = vec4((vColor.rgb * lit * (1.0 - 0.7 * min(h, 1.0)) + fire) * da, da * (1.0 - 0.10 * min(h, 1.0)));
    return;
  }
  vec3 hot = mix(vec3(1.0), vColor.rgb, uOcc.y);
  vec3 col = (vColor.rgb * mix(uLit, vec3(1.0), vFx.x) * t.r + hot * (t.g * vFx.y)) * op;
  float cov = t.a * op;                                   // additive light never hides more than it adds
  float a = cov * (1.0 - vFx.x) + min(cov, max(col.r, max(col.g, col.b))) * uOcc.x * vFx.x;
  #ifdef USE_FOG
  #ifdef FOG_EXP2
  float fog = 1.0 - exp(-fogDensity * fogDensity * vFx.w * vFx.w);
  #else
  float fog = smoothstep(fogNear, fogFar, vFx.w);
  #endif
  col = mix(col, sqrt(fogColor) * a, fog * 0.8);
  #endif
  gl_FragColor = vec4(col, a);
}`;
const NUM_VERT = `
attribute vec4 nPos;   // world anchor, px from this glyph's centre up to the top of its target's stack
attribute vec4 nOff;   // glyph centre offset (px), glyph size (px)
attribute vec4 nUv;
attribute vec4 nColor;
uniform vec2 uView;
varying vec2 vUv;
varying vec4 vColor;
varying float vY;
void main() {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(nPos.xyz, 1.0);
  // a target at the top edge of the view: slide its whole stack down so it stays on screen, below the HUD strip
  float up = clip.y / max(clip.w, 1e-4) * 0.5 * uView.y + nOff.y + nPos.w;
  float over = max(0.0, up - uView.y * 0.33);
  clip.xy += (nOff.xy + position.xy * nOff.zw - vec2(0.0, over)) * 2.0 / uView * clip.w;
  vUv = nUv.xy + uv * nUv.zw;
  vColor = nColor;
  vY = uv.y;
  gl_Position = clip;
}`;
const NUM_FRAG = `
uniform sampler2D uMap;
uniform vec3 uStyle;   // outline strength, shadow strength, ink darkness
varying vec2 vUv;
varying vec4 vColor;
varying float vY;
void main() {
  vec3 m = texture2D(uMap, vUv).rgb;
  vec3 ink = vColor.rgb * uStyle.z;
  vec3 col = mix(ink, vColor.rgb * (0.9 + 0.14 * vY), m.r);
  float a = max(max(m.r, m.g * uStyle.x), m.b * uStyle.y) * vColor.a;
  gl_FragColor = vec4(col * a, a);
}`;

// ---------------------------------------------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------------------------------------------
const S = {
  shots: 3, phys: null, yardPhys: null, roomPhys: null, cases: null,
  ready: false, ctx: null, R: null, G: null, View: null, Arena: null,
  q: 2, ar: false, time: 0.5, dt: 0.5, frame: 0, cam: [0, EYE, 0], count: 0, digits: 0,
  mesh: null, numMesh: null, inst: null, numInst: null, buf: null, numBuf: null, mat: null, numMat: null,
  light: null, lightPeak: 0, lightAge: 9, lightDur: 0.4, lit: 1,
};
// Own mulberry32 with its state in a typed array. core makeRng() keeps its state in a closure variable, which V8 boxes
// as a heap number on almost every call: measured at ~3.5 KB of garbage per frame with a few hundred flickering sparks.
const RNG = new Uint32Array([0x51ab7e]);
function rng() {
  RNG[0] += 0x6D2B79F5;
  const a = RNG[0];
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rnd = (a, b) => a + (b - a) * rng();
let V1 = null;                                           // scratch THREE.Vector3
const A = [0, 0, 0], B = [0, 0, 0], D = [0, 0, 0], TB = [0, 0, 0, 0, 0, 0];   // scratch vectors

// Particle layout (one pool = Float32Array of STRIDE floats per particle).
const PX = 0, PY = 1, PZ = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, S0 = 8, S1 = 9, GROW = 10, ASPECT = 11,
  ROT = 12, SPIN = 13, TR = 14, TG = 15, TBL = 16, ALPHA = 17, GRAV = 18, DRAG = 19, BOUNCE = 20, RAMPI = 21, SPRITE = 22,
  MODE = 23, AX = 24, AY = 25, AZ = 26, STRETCH = 27, FLICK = 28, SOFTG = 29, HOTK = 30, MINPX = 31, STRIDE = 32;
const M_BILL = 0, M_VEL = 1, M_PLANE = 2, M_AXIS = 3;
const P = { decal: null, smoke: null, glow: null };

function makePool(cap, sorted) {
  return { d: new Float32Array((cap + 1) * STRIDE), n: 0, cap, sink: cap * STRIDE, soft: cap, sorted,
    order: sorted ? new Uint16Array(cap) : null, key: sorted ? new Float32Array(cap) : null };
}
/** Start a particle; returns its offset in pool.d (a harmless sink slot when the pool is full). */
function emit(pool, sprite, ramp, x, y, z, life, s0, s1) {
  const d = pool.d, o = pool.n < pool.soft ? pool.n++ * STRIDE : pool.sink;
  d.fill(0, o, o + STRIDE);
  d[o + PX] = x; d[o + PY] = y; d[o + PZ] = z; d[o + LIFE] = life; d[o + S0] = s0; d[o + S1] = s1;
  d[o + GROW] = 1; d[o + ASPECT] = 1; d[o + TR] = 1; d[o + TG] = 1; d[o + TBL] = 1; d[o + ALPHA] = 1;
  d[o + RAMPI] = ramp; d[o + SPRITE] = sprite; d[o + AY] = 1; d[o + HOTK] = 1; d[o + MINPX] = 1.3;
  return o;
}
const tint = (d, o, c, k = 1) => { d[o + TR] = c[0] * k; d[o + TG] = c[1] * k; d[o + TBL] = c[2] * k; };
const vel = (d, o, x, y, z) => { d[o + VX] = x; d[o + VY] = y; d[o + VZ] = z; };
const axis = (d, o, mode, x, y, z) => { d[o + MODE] = mode; d[o + AX] = x; d[o + AY] = y; d[o + AZ] = z; };
/** How many particles to emit for a nominal count, given quality and how full the glow pool is. */
function many(n) {
  const load = P.glow.n / P.glow.soft;
  return Math.max(1, Math.round(n * SOFT.count[S.q] * (load > 0.85 ? 0.35 : load > 0.6 ? 0.65 : 1)));
}

/** Frame scalars are read from S (S.dt), not passed: V8 boxes a float argument on every call that is not inlined. */
function stepPool(pool) {
  const d = pool.d, dt = S.dt;
  let i = 0;
  while (i < pool.n) {
    const o = i * STRIDE, was = d[o + AGE]; let age = was + dt;
    if (was <= 0 && age > d[o + LIFE] * 0.3) age = d[o + LIFE] * 0.3;      // a flash shorter than a frame is still seen for one
    if (age >= d[o + LIFE]) { pool.n--; if (i !== pool.n) d.copyWithin(o, pool.n * STRIDE, pool.n * STRIDE + STRIDE); continue; }
    d[o + AGE] = age; i++;
    if (age < 0 || dt === 0) continue;
    const drag = d[o + DRAG];
    if (d[o + BOUNCE] > 0) {                                // chips, sparks: real bounces off the floor, walls and stones
      const io = S.phys.io; io[0] = dt; io[1] = 0.012; io[2] = d[o + BOUNCE]; io[3] = 0.45; S.phys.run(d, o); const knock = io[4];
      d[o + ROT] += d[o + SPIN] * dt;
      if (knock > 0) { d[o + SPIN] *= -0.55; if (d[o + VX] === 0 && d[o + VZ] === 0 && d[o + VY] === 0) { d[o + BOUNCE] = d[o + GRAV] = d[o + SPIN] = 0; } }
      if (drag > 0) { const k = 1 - Math.min(0.5, drag * 0.12 * dt); d[o + VX] *= k; d[o + VZ] *= k; }
      continue;
    }
    if (drag > 0) { const k = Math.exp(-drag * dt); d[o + VX] *= k; d[o + VY] *= k; d[o + VZ] *= k; }
    d[o + VY] -= d[o + GRAV] * dt;
    d[o + PX] += d[o + VX] * dt; d[o + PY] += d[o + VY] * dt; d[o + PZ] += d[o + VZ] * dt;
    d[o + ROT] += d[o + SPIN] * dt;
  }
}

function sortPool(pool) {                                  // far to near, so alpha-blended puffs layer correctly
  const d = pool.d, n = pool.n, ord = pool.order, key = pool.key, cx = S.cam[0], cy = S.cam[1], cz = S.cam[2];
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE, dx = d[o] - cx, dy = d[o + 1] - cy, dz = d[o + 2] - cz;
    key[i] = dx * dx + dy * dy + dz * dz; ord[i] = i;
  }
  for (let i = 1; i < n; i++) {
    const v = ord[i], kv = key[v];
    let j = i - 1;
    while (j >= 0 && key[ord[j]] < kv) { ord[j + 1] = ord[j]; j--; }
    ord[j + 1] = v;
  }
}

/** Where on the sheet a sprite is at time t of its life: SF = [u, v, width, height, rise, share of the next frame,
 *  t, size, end size]. The last three go in by the array (a number with a fraction handed over is boxed), the size comes back in it. */
const SF = new Float64Array(9);
function sheetFrame(sprite, flip) {
  const t = SF[6], s1 = SF[8]; let size = SF[7];
  SF[4] = SF[5] = 0;
  let u, v, w;
  if (sprite < HOLE) {
    let f;
    if (sprite === BURST || sprite === BALL) {
      let i = 0; while (i < FRAMES - 2 && t > SHEET_SEQ[i + 1][0]) i++;
      const a = SHEET_SEQ[i], b = SHEET_SEQ[i + 1], k = sat((t - a[0]) / (b[0] - a[0]));
      f = Math.min(i + k, FRAMES - 1.001); size = s1 * (a[1] + (b[1] - a[1]) * k) * (0.55 + 0.45 * sat(t * 40)); SF[4] = s1 * (a[2] + (b[2] - a[2]) * k);
    } else f = 4.6 + 6.3 * Math.pow(t, 0.8);
    const i = f | 0; SF[5] = f - i; w = 0.25; u = (i & 3) * 0.25; v = (i >> 2) * 0.25;
  } else { const c = sprite - HOLE; w = 0.125; u = (c & 7) * 0.125; v = 0.75 + (c >> 3) * 0.125; }
  // the picture's rows run downwards; two texels in from the edge of the cell
  const e = 1.5 / 1024;
  SF[0] = flip ? u + w - e : u + e; SF[2] = flip ? 2 * e - w : w - 2 * e; SF[1] = v + w - e; SF[3] = 2 * e - w;
  SF[7] = size;
}
/** Calm light (core/calm.js): flashes, sparks and the fire in a blast are written smaller and dimmer; smoke, dust and marks as ever. */
function calmDown(out, i, ramp, sprite) {
  if (ramp === RAMP.flash || ramp === RAMP.fade) { out[i + 8] *= CALM.size; out[i + 9] *= CALM.size; out[i + 11] *= CALM.light; out[i + 19] *= CALM.light; }
  else if (ramp === RAMP.spark) { out[i + 11] *= CALM.light; out[i + 19] *= CALM.light; }
  else if (sprite === BURST || sprite === BALL) out[i + 11] *= CALM.light * CALM.size;
}
function writePool(pool, out, n) {
  const d = pool.d, cnt = pool.n, sorted = pool.sorted && cnt > 1;
  if (sorted) sortPool(pool);
  for (let k = 0; k < cnt && n < INST_MAX; k++) {
    const o = (sorted ? pool.order[k] : k) * STRIDE, age = d[o + AGE];
    if (age < 0) continue;
    const t = age / d[o + LIFE], rf = t * (RAMP_N - 1), ri = rf | 0, rk = rf - ri;
    const a0 = (d[o + RAMPI] * RAMP_N + ri) * 6, a1 = a0 + 6;
    const grow = d[o + GROW], e = grow === 1 ? t : 1 - Math.pow(1 - t, grow);
    let size = d[o + S0] + (d[o + S1] - d[o + S0]) * e;
    const mode = d[o + MODE];
    let alpha = (RAMPS[a0 + 3] + (RAMPS[a1 + 3] - RAMPS[a0 + 3]) * rk) * d[o + ALPHA];
    if (d[o + FLICK] > 0) alpha *= 1 - d[o + FLICK] * rng();
    const i = n * INST, s = d[o + SPRITE] * 4, sheet = d[o + SPRITE] >= SHEET;
    out[i] = d[o + PX]; out[i + 1] = d[o + PY]; out[i + 2] = d[o + PZ];
    if (sheet) { SF[6] = t; SF[7] = size; SF[8] = d[o + S1]; sheetFrame(d[o + SPRITE], d[o + ROT] < 0); size = SF[7]; out[i + 1] += SF[4]; }
    if (mode === M_BILL) {
      out[i + 3] = d[o + ROT]; out[i + 4] = d[o + SOFTG]; out[i + 5] = d[o + STRETCH]; out[i + 6] = d[o + AZ]; out[i + 7] = 0;
      out[i + 8] = size; out[i + 9] = size * d[o + ASPECT];
    } else if (mode === M_PLANE) {
      out[i + 3] = d[o + ROT]; out[i + 4] = d[o + AX]; out[i + 5] = d[o + AY]; out[i + 6] = d[o + AZ]; out[i + 7] = 2;
      out[i + 8] = size; out[i + 9] = size * d[o + ASPECT];
    } else {
      let len = d[o + STRETCH];
      if (mode === M_VEL) {
        const vx = d[o + VX], vy = d[o + VY], vz = d[o + VZ], sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (sp > 0.05) { d[o + AX] = vx / sp; d[o + AY] = vy / sp; d[o + AZ] = vz / sp; }
        len = size * d[o + ASPECT] + sp * d[o + STRETCH];
      }
      out[i + 3] = d[o + MINPX]; out[i + 4] = d[o + AX]; out[i + 5] = d[o + AY]; out[i + 6] = d[o + AZ]; out[i + 7] = 1;
      out[i + 8] = size; out[i + 9] = len;
    }
    out[i + 10] = sheet ? -1 - SF[5] : RAMPS[a0 + 4] + (RAMPS[a1 + 4] - RAMPS[a0 + 4]) * rk;
    out[i + 11] = (RAMPS[a0 + 5] + (RAMPS[a1 + 5] - RAMPS[a0 + 5]) * rk) * d[o + HOTK];
    if (sheet) { const c = sat((age - 0.03) / 0.17); out[i + 11] = d[o + HOTK] * (1 - 0.8 * c * (2 - c));       // the fire goes out in a fifth of a second, smoke is left
      out[i + 12] = SF[0]; out[i + 13] = SF[1]; out[i + 14] = SF[2]; out[i + 15] = SF[3]; } else { out[i + 12] = RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = RECT[s + 2]; out[i + 15] = RECT[s + 3]; }
    out[i + 16] = (RAMPS[a0] + (RAMPS[a1] - RAMPS[a0]) * rk) * d[o + TR];
    out[i + 17] = (RAMPS[a0 + 1] + (RAMPS[a1 + 1] - RAMPS[a0 + 1]) * rk) * d[o + TG];
    out[i + 18] = (RAMPS[a0 + 2] + (RAMPS[a1 + 2] - RAMPS[a0 + 2]) * rk) * d[o + TBL];
    out[i + 19] = alpha;
    if (S.calm) calmDown(out, i, d[o + RAMPI], d[o + SPRITE]);
    n++;
  }
  return n;
}

/** Write one instance directly (tracers, motes). mode: 0 billboard (w4 = rotation), 1 ribbon (w4 = min px). */
function put(out, n, x, y, z, w4, ax, ay, az, mode, w, h, add, hot, sprite, flip, c, k, alpha) {
  if (n >= INST_MAX) return n;
  const i = n * INST, s = sprite * 4;
  out[i] = x; out[i + 1] = y; out[i + 2] = z; out[i + 3] = w4;
  out[i + 4] = ax; out[i + 5] = ay; out[i + 6] = az; out[i + 7] = mode;
  out[i + 8] = w; out[i + 9] = h; out[i + 10] = add; out[i + 11] = hot;
  out[i + 12] = flip ? RECT[s] + RECT[s + 2] : RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = flip ? -RECT[s + 2] : RECT[s + 2]; out[i + 15] = RECT[s + 3];
  out[i + 16] = c[0] * k; out[i + 17] = c[1] * k; out[i + 18] = c[2] * k; out[i + 19] = alpha;
  return n + 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Small vector helpers (scratch outputs, no allocation)
// ---------------------------------------------------------------------------------------------------------------
/** Tangent basis for a unit normal -> TB = [tx, ty, tz, bx, by, bz]. */
function basis(nx, ny, nz) {
  let tx, ty, tz;
  if (Math.abs(ny) > 0.9) { tx = 1; ty = 0; tz = 0; } else { const l = Math.hypot(nz, nx) || 1; tx = nz / l; ty = 0; tz = -nx / l; }
  TB[0] = tx; TB[1] = ty; TB[2] = tz;
  TB[3] = ny * tz - nz * ty; TB[4] = nz * tx - nx * tz; TB[5] = nx * ty - ny * tx;
}
/** Random unit vector within a cone around n; spread 0 = along n, 1 = hemisphere, 2 = full sphere. Needs basis(n). */
function coneDir(nx, ny, nz, spread, out) {
  const c = 1 - rng() * spread, s = Math.sqrt(Math.max(0, 1 - c * c)), a = rng() * TAU, ca = Math.cos(a) * s, sa = Math.sin(a) * s;
  out[0] = nx * c + TB[0] * ca + TB[3] * sa; out[1] = ny * c + TB[1] * ca + TB[4] * sa; out[2] = nz * c + TB[2] * ca + TB[5] * sa;
}
const vec3of = (v, out) => {
  if (!v) return false;
  if (typeof v.length === 'number') { out[0] = +v[0]; out[1] = +v[1]; out[2] = +v[2]; } else { out[0] = +v.x; out[1] = +v.y; out[2] = +v.z; }
  return out[0] === out[0] && out[1] === out[1] && out[2] === out[2];
};
/** What the camera has seen of the real room (src/room/room.js), once it knows any: chips, sparks and cases land on it. */
function realRoom() { const R = S.ar ? S.ctx.mods.Room : null; return R && R.ready && R.touch ? R : null; }
/** Height of the surface under a point (ground or a box top), or -1 when it is more than `reach` below. */
/** In a real room a grenade that goes off higher than the host tells it on the floor (BLAST_Y, half a metre) lies on the sofa or on a table: it throws up no floor and blackens none. */
const onThing = (kind, y) => S.ar && (kind === 'nade' || kind === 'flash') && y > 0.7;
function floorUnder(x, y, z, reach) {
  if (S.ar || S.G.world !== 'sim') return y <= reach ? 0 : -1;
  const h = S.Arena.ray('sim', x, y + 0.25, z, 0, -1, 0, reach + 0.25);
  if (h.t < 0.02) return y <= reach ? 0 : -1;               // the probe started inside a box (blast on a wall)
  return h.kind === 'none' ? -1 : y + 0.25 - h.t;
}

// ---------------------------------------------------------------------------------------------------------------
// Tracers
// ---------------------------------------------------------------------------------------------------------------
const TRC = [];
let trN = 0;
/** The part of my own round's way that is drawn, out[0] to out[1] metres from the muzzle; false once it is over. Seen from
 *  behind, a round at 300 m/s is under the dot in its second frame, and in the first the gas of the muzzle hides it. So the
 *  streak is measured for the eye: it runs up the way as fast as the eye can tell, a short piece that is never ahead of the
 *  round itself, and is gone after four frames. */
const OWN_T = 0.067, OWN = [0, 0];
function ownStreak(age, head, out) {
  const u = age / 0.05, a = 1.2 * u * u * u; if (age > OWN_T + 1e-6 || a >= head) return false;
  out[0] = a; out[1] = Math.min(head, 4 * a + 0.8); return true;
}
/** My eye is at a sight or a scope: a heavy round then shows nothing but the air it tore, or its light would lie on the target. */
function scoped() { const s = S.G && S.G.self; return !!s && s.ads > 0.5; }
function addTracer(look, c, sx, sy, sz, dx, dy, dz, len, mine) {
  if (trN >= TRACER_MAX) return;
  const t = TRC[trN++], ar = S.ar ? 1.3 : 1;
  t.k = (mine ? 1.3 : 1) * (look.dim || 1); t.dim = look.dim || 1;                                     // my own bolts are seen end-on: a little bolder
  t.x = sx; t.y = sy; t.z = sz; t.dx = dx; t.dy = dy; t.dz = dz; t.len = len; t.head = 0; t.age = 0;
  t.mine = !!mine && t.dim === 1; t.bare = t.mine && !!look.wake && scoped();
  t.speed = look.speed; t.bolt = look.bolt; t.trail = look.trail; t.wake = look.wake || 0;
  t.core = look.core * ar; t.halo = look.halo * (S.ar ? 1.12 : 1); t.glow = look.glow * ar; t.c = c;
}
// Rows of a tracer are staged in LAY and written by one loop, so no float ever travels through a function call.
// Per layer: from, to (metres along the bolt), width, sprite, tint gain, alpha, hot, min px, additive, flags.
const LW = 10, LAY = new Float32Array(7 * LW), L_BILL = 1, L_AIR = 2;   // L_BILL: a billboard at `to`, `width` across; L_AIR: plain air, not the tracer's colour
function flushLayers(t, out, n, end) {
  const L = LAY;
  for (let o = 0; o < end && n < INST_MAX; o += LW, n++) {
    const from = L[o], to = L[o + 1], m = (from + to) * 0.5, flags = L[o + 9], i = n * INST, s = L[o + 3] * 4, k = L[o + 4], c = flags === L_AIR ? WISP : t.c;
    out[i] = t.x + t.dx * m; out[i + 1] = t.y + t.dy * m; out[i + 2] = t.z + t.dz * m;
    if (flags === L_BILL) { out[i + 3] = 0; out[i + 4] = 0; out[i + 5] = 0; out[i + 6] = 0; out[i + 7] = 0; out[i + 8] = L[o + 2]; out[i + 9] = L[o + 2]; }
    else { out[i + 3] = L[o + 7]; out[i + 4] = t.dx; out[i + 5] = t.dy; out[i + 6] = t.dz; out[i + 7] = 1; out[i + 8] = L[o + 2]; out[i + 9] = to - from; }
    out[i + 10] = L[o + 8]; out[i + 11] = L[o + 6];
    out[i + 12] = RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = RECT[s + 2]; out[i + 15] = RECT[s + 3];
    out[i + 16] = c[0] * k; out[i + 17] = c[1] * k; out[i + 18] = c[2] * k; out[i + 19] = S.calm && L[o + 8] ? L[o + 5] * CALM.light : L[o + 5];
  }
  return n;
}
function writeBolt(t, out, n) {
  const L = LAY;
  let o = 0, b = Math.min(t.head, t.len), a = Math.min(b, Math.max(0, t.head - t.trail * t.speed)), a2 = Math.max(0, t.head - t.bolt);
  if (t.wake && t.age < t.wake) {                           // the air a heavy round has torn: faint, thin, wider as it goes
    const u = t.age / t.wake, a0 = Math.min(b * 0.12, 0.5);
    L[o] = a0; L[o + 1] = b; L[o + 2] = 0.018 + 0.05 * u; L[o + 3] = SPR.line; L[o + 4] = 1.15; L[o + 5] = 0.2 * (1 - u) * (1 - u); L[o + 6] = 0; L[o + 7] = 1.6 + 1.6 * u; L[o + 8] = 0; L[o + 9] = L_AIR; o += LW;
  }
  if (t.mine) { if (!t.bare && ownStreak(t.age, b, OWN)) { a = OWN[0]; b = OWN[1]; a2 = a + (b - a) * 0.2; } else a = a2 = b; }
  const thin = t.mine ? 0.4 : 1, px = t.mine ? clamp(1.1 - 0.2 * a, 0.5, 1) : 1;      // mine is a step from the eye: as wide as anybody's it would be a bar; and it gets finer on its way
  if (b - a > 0.02) {
    if (S.ar && t.dim === 1) {                              // dark underlay: the bolt reads on a bright camera image
      L[o] = a; L[o + 1] = b; L[o + 2] = t.halo * 1.25 * thin; L[o + 3] = SPR.trail; L[o + 4] = 0.1; L[o + 5] = 0.55; L[o + 6] = 0; L[o + 7] = 6 * px; L[o + 8] = 0; L[o + 9] = 0; o += LW;
      if (b - a2 > 0.02) {                                  // and a tight dark casing round the hot streak, for pale beams
        L[o] = a2; L[o + 1] = b; L[o + 2] = t.core * 3.4 * thin; L[o + 3] = SPR.core; L[o + 4] = 0.05; L[o + 5] = 0.8; L[o + 6] = 0; L[o + 7] = 5.5 * t.k * px; L[o + 8] = 0; L[o + 9] = 0; o += LW;
      }
    }
    L[o] = a; L[o + 1] = b; L[o + 2] = t.halo * thin; L[o + 3] = SPR.trail; L[o + 4] = 1; L[o + 5] = 0.9 * t.k; L[o + 6] = 0; L[o + 7] = 4.5 * t.k * px; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  }
  if (t.mine && b - a > 0.02) {                             // light alone is lost on pale ground in the sun: a body of its own colour
    L[o] = a; L[o + 1] = b; L[o + 2] = t.core * 2.2 * thin; L[o + 3] = SPR.core; L[o + 4] = 1; L[o + 5] = 0.85; L[o + 6] = 0.35; L[o + 7] = 4 * px; L[o + 8] = 0; L[o + 9] = 0; o += LW;
  }
  if (b - a2 > 0.02) {                                      // white-hot streak
    L[o] = a2; L[o + 1] = b; L[o + 2] = t.core * thin; L[o + 3] = SPR.core; L[o + 4] = 1; L[o + 5] = t.dim < 1 ? 0.55 : 1; L[o + 6] = 1.5; L[o + 7] = 1.8 * t.k; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  }
  if (t.head < t.len && S.q > 0 && t.dim === 1 && !t.mine) {           // head glow while in flight
    L[o] = b; L[o + 1] = b; L[o + 2] = t.glow; L[o + 3] = SPR.glow; L[o + 4] = 1; L[o + 5] = 0.9; L[o + 6] = 1; L[o + 7] = 0; L[o + 8] = 1; L[o + 9] = L_BILL; o += LW;
  }
  return flushLayers(t, out, n, o);
}
function stepTracers(out, n) {
  const dt = S.dt;
  let i = 0;
  while (i < trN) {
    const t = TRC[i];
    const step = t.speed * dt;                              // the first frame never carries it past its mark: a shot at three metres is seen too
    t.head += t.age === 0 ? Math.min(step, t.len * (0.5 + 0.35 * rng())) : step; t.age += dt;
    const done = (t.mine ? t.age > OWN_T : t.head - t.trail * t.speed >= t.len) && t.age >= t.wake;
    if (done) { trN--; TRC[i] = TRC[trN]; TRC[trN] = t; continue; }
    n = writeBolt(t, out, n);
    if (t.mine && t.age >= t.wake && t.age > OWN_T - 0.002) { trN--; TRC[i] = TRC[trN]; TRC[trN] = t; } else i++;      // that was its last frame
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Effect recipes. Positions in arena space. `delay` postpones the effect until its tracer arrives.
// ---------------------------------------------------------------------------------------------------------------
function sparks(pool, n, ramp, x, y, z, nx, ny, nz, spread, v0, v1, life0, life1, size, c, ck, delay, grav, bounce) {
  const d = pool.d;
  if (S.calm) n = Math.ceil(n * CALM.count);
  basis(nx, ny, nz);
  for (let i = 0; i < n; i++) {
    coneDir(nx, ny, nz, spread, D);
    const sp = rnd(v0, v1), o = emit(pool, SPR.streak, ramp, x, y, z, rnd(life0, life1), size * rnd(0.7, 1.3), size * 0.5);
    vel(d, o, D[0] * sp, D[1] * sp, D[2] * sp); axis(d, o, M_VEL, D[0], D[1], D[2]);
    d[o + ASPECT] = 2.2; d[o + STRETCH] = 0.034; d[o + GRAV] = grav; d[o + DRAG] = 1.3; d[o + BOUNCE] = bounce;
    d[o + FLICK] = 0.25; d[o + AGE] = -delay; d[o + MINPX] = 1.3;
    tint(d, o, c, ck);
  }
}

/** Oldest decal out when the decal pool is at its soft limit (small scorches go before blast marks). */
function makeRoomForDecal() {
  const p = P.decal, d = p.d;
  if (p.n < p.soft) return;
  let best = -1, score = -1;
  for (let i = 0; i < p.n; i++) {
    const o = i * STRIDE, sc = d[o + AGE] / d[o + LIFE] + (d[o + S0] < 1 ? 1 : 0);
    if (sc > score) { score = sc; best = i; }
  }
  if (best >= 0) { p.n--; if (best !== p.n) d.copyWithin(best * STRIDE, p.n * STRIDE, p.n * STRIDE + STRIDE); }
}
/** Keep a decal on the face it landed on: FIT = [x, y, z, size], moved and shrunk inside that box face (sim only). */
const FIT = [0, 0, 0, 0];
const fit1 = (v, lo, hi, s) => clamp(v, lo + s * 0.5, hi - s * 0.5);
function fitDecal(x, y, z, nx, ny, nz, size) {
  FIT[0] = x; FIT[1] = y; FIT[2] = z; FIT[3] = size;
  if (S.ar || S.G.world !== 'sim') return;
  const h = S.Arena.ray('sim', x + nx * 0.12, y + ny * 0.12, z + nz * 0.12, -nx, -ny, -nz, 0.3), b = h.box;
  if (h.kind !== 'box' || !b) return;
  if (b.r) {                                                // a round stone: small enough to lie flat against it
    if (ny > 0.7) { const s = Math.min(size, b.r * 1.4), px = x - b.x, pz = z - b.z, l = Math.sqrt(px * px + pz * pz), m = Math.max(0, b.r - s * 0.5); if (l > m) { FIT[0] = b.x + px / l * m; FIT[2] = b.z + pz / l * m; } FIT[3] = s; }
    else { const y0 = b.y || 0, s = Math.min(size, b.r * 0.75, b.h - y0); FIT[1] = fit1(y, y0, b.h, s); FIT[3] = s; }
    return;
  }
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  if (ny > 0.7) { const s = Math.min(size, b.w, b.d); FIT[0] = fit1(x, x0, x1, s); FIT[2] = fit1(z, z0, z1, s); FIT[3] = s; }
  else if (Math.abs(nx) > 0.7) { const s = Math.min(size, b.d, b.h - (b.y || 0)); FIT[2] = fit1(z, z0, z1, s); FIT[1] = fit1(y, b.y || 0, b.h, s); FIT[3] = s; }
  else if (Math.abs(nz) > 0.7) { const s = Math.min(size, b.w, b.h - (b.y || 0)); FIT[0] = fit1(x, x0, x1, s); FIT[1] = fit1(y, b.y || 0, b.h, s); FIT[3] = s; }
}
function decal(sprite, x, y, z, nx, ny, nz, size, life, alpha, delay) {
  makeRoomForDecal();
  fitDecal(x, y, z, nx, ny, nz, size);
  const d = P.decal.d, o = emit(P.decal, sprite, RAMP.decal, FIT[0] + nx * 0.02, FIT[1] + ny * 0.02, FIT[2] + nz * 0.02, life, FIT[3], FIT[3]);
  axis(d, o, M_PLANE, nx, ny, nz); d[o + ROT] = rng() * TAU; d[o + ALPHA] = alpha; d[o + AGE] = -delay; d[o + HOTK] = 0; P.decal.last = o;
}
/** Blast mark on the nearest wall within reach of an explosion (sim only). */
function wallScorch(x, y, z, fb) {
  const reach = fb * 0.9 + 0.3;
  let best = reach, bx = 0, bz = 0, nx = 0, nz = 0;
  for (let i = 0; i < 4; i++) {
    const dx = i === 0 ? 1 : i === 1 ? -1 : 0, dz = i === 2 ? 1 : i === 3 ? -1 : 0;
    const h = S.Arena.ray('sim', x, y, z, dx, 0, dz, reach);
    if (h.kind === 'box' && h.t > 0.02 && h.t < best) { best = h.t; bx = dx; bz = dz; nx = h.nx; nz = h.nz; }
  }
  if (best < reach) decal(SOOTED, x + bx * best, y, z + bz * best, nx, 0, nz, fb * 1.9 * (1 - 0.5 * best / reach), 26, 0.8, 0.03);
}

/** real: the camera saw this thing (SPEC, the real room), its mark is small and lies on it; soft: a sofa or a bed, which gives: no sparks, no chips, a breath of fluff. */
function impactWorld(x, y, z, nx, ny, nz, ix, iy, iz, c, k, delay, real = false, soft = false) {
  // a hole with the face broken off round it, a spit of dust along the surface normal, chips that fall; hardly any light
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, ground = ny > 0.7, sim = !S.ar && S.G.world === 'sim';
  const px = x + nx * 0.03, py = y + ny * 0.03, pz = z + nz * 0.03, sh = shadeAt(px, py, pz);
  const stuff = sim ? (ground || y < 0.95 ? STONEDUST : PLASTER) : ROOMDUST;
  let o = emit(g, SPR.glow, RAMP.flash, px, py, pz, 0.045, 0.17 * k, 0.1 * k); tint(d, o, HOT); d[o + ALPHA] = 0.8; d[o + AGE] = -delay;
  const dn = ix * nx + iy * ny + iz * nz;
  let rx = ix - 2 * dn * nx + nx * 0.9, ry = iy - 2 * dn * ny + ny * 0.9, rz = iz - 2 * dn * nz + nz * 0.9;
  const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
  if (!soft) sparks(g, many(3 * k), RAMP.spark, px, py, pz, rx, ry, rz, 0.8, 3, 9, 0.08, 0.22, 0.012, HOT, 0.9, delay, 9.8, 0);
  const stay = S.ar ? rnd(8, 10) : 24 + rng() * 4;         // the seen room drifts a little under the player's own wall: there a hole is small, short and goes softly
  if (real) { decal(HOLE + (rng() * 4 | 0), x, y, z, nx, ny, nz, (soft ? rnd(0.07, 0.1) : rnd(0.09, 0.13)) * Math.sqrt(k), stay, soft ? 0.8 : 1, delay); tint(P.decal.d, P.decal.last, soft ? DENT : stuff, Math.min(1, S.lit)); }      // a part of that wall: with the shader's root of the room's light it takes all of it
  else if (!S.ar || ground) { decal((sim && !ground && y > 0.95 ? HOLE : STONE) + (rng() * 4 | 0), x, y, z, nx, ny, nz, rnd(0.22, 0.32) * (S.ar ? 0.63 : 1) * Math.sqrt(k), stay, 1, delay); tint(P.decal.d, P.decal.last, stuff, sh * 1.12); }
  if (S.ar && (real || ground)) P.decal.d[P.decal.last + RAMPI] = RAMP.burst;
  basis(nx, ny, nz);
  const chips = soft ? 0 : S.q > 0 ? many(5 * k) : 2;
  for (let i = 0; i < chips; i++) {
    coneDir(nx, ny, nz, 0.95, D); const v = rnd(1.2, 4.2), sz = rnd(0.012, 0.034) * Math.sqrt(k);
    o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, px, py, pz, rnd(0.6, 1.1), sz, sz); vel(sd, o, D[0] * v, D[1] * v + 0.8, D[2] * v);
    sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.3; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-18, 18); sd[o + AGE] = -delay; tint(sd, o, stuff, sh * 1.1);
  }
  const thick = hangs(CLOUD, x, y, z, S.time + delay), jets = S.q > 0 && !thick ? 3 : 1;
  for (let i = 0; i < jets; i++) {                           // a quick narrow jet, then the cloud it leaves
    const v = i === 0 ? 3.4 : i === 1 ? 1.7 : 0.7, big = 0.55 + 0.35 * i;
    o = emit(s, i === 1 ? DUSTY : i & 1 ? PUFF : PUFF2, RAMP.smoke, px + nx * 0.04, py + ny * 0.04, pz + nz * 0.04, rnd(0.5, 0.75) + 0.35 * i, 0.07 * k, big * rnd(0.85, 1.15) * Math.sqrt(k));
    vel(sd, o, nx * v + rnd(-0.3, 0.3), ny * v + rnd(0, 0.35), nz * v + rnd(-0.3, 0.3)); sd[o + DRAG] = 5; sd[o + GROW] = 2.6; sd[o + GRAV] = 0.25;
    sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.5, 0.5); sd[o + AGE] = -delay; sd[o + ALPHA] = i === 0 ? (thick ? 0.36 : 0.72) : 0.5; sd[o + SOFTG] = 0.05; tint(sd, o, stuff, sh);
  }
}
const CLOUD = [0, 0, 0, -9];
/** A burst into one spot: the dust of the round before still hangs there, and each next round only stirs it (three clouds a round stood there as a brown wall that hid the man
 *  behind it). A new cloud half a second after the last one or half a metre from it. at: [x, y, z, when] of the last whole cloud, kept here. */
export function hangs(at, x, y, z, t) { if (t >= at[3] && t - at[3] < 0.5 && Math.hypot(x - at[0], y - at[1], z - at[2]) < 0.5) return true; at[0] = x; at[1] = y; at[2] = z; at[3] = t; return false; }
/** How bright a thing made of plain matter stands there: full in the sun of the range, about a third in its shade. */
function shadeAt(x, y, z) { const m = S.ctx.mods && S.ctx.mods.Arena3D; return S.ar || !m || !m.sunAt ? 1 : 0.42 + 0.58 * m.sunAt(x, z, Math.max(0.05, y)); }
const DENT = [0.42, 0.4, 0.38], PLASTER = [1.12, 1.02, 0.88], STONEDUST = [0.92, 0.80, 0.63], ROOMDUST = [0.92, 0.9, 0.87];
const lerp3 = (a, b, t) => a + (b - a) * t;
const DUST = [0.95, 0.83, 0.66], WISP = [0.7, 0.69, 0.68];

function metalSparks(x, y, z, ix, iy, iz, c, k, delay, head = false) {
  // a round on armour: a hard bright point, sparks back along the shot, a breath of grey dust, a flake or two of paint
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, m = (head ? 1.35 : 1) * k, sh = shadeAt(x, y, z);
  let o = emit(g, SPR.muzzle, RAMP.flash, x, y, z, head ? 0.075 : 0.05, 0.22 * m, 0.1 * m);
  tint(d, o, AMBER, 1.1); d[o + ALPHA] = 0.85; d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.5; d[o + AGE] = -delay;
  if (head) { o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.09, 0.7 * m, 0.3 * m); tint(d, o, HOT); d[o + AGE] = -delay; }
  sparks(g, many((head ? 16 : 9) * k), RAMP.spark, x, y, z, -ix, -iy + 0.25, -iz, 1.05, 3, 10 * Math.sqrt(m), 0.12, 0.42, 0.016, HOT, 1.05, delay, 9.8, 0.3);
  const puffs = S.q > 0 ? 2 : 1;
  for (let i = 0; i < puffs; i++) {
    o = emit(s, i ? PUFF : PUFF2, RAMP.smoke, x - ix * 0.06, y - iy * 0.06, z - iz * 0.06, rnd(0.45, 0.8), 0.08 * m, rnd(0.4, 0.65) * m);
    vel(sd, o, -ix * 1.1 + rnd(-0.3, 0.3), 0.4, -iz * 1.1 + rnd(-0.3, 0.3)); sd[o + DRAG] = 3.5; sd[o + GROW] = 2.2; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.5; sd[o + AGE] = -delay; tint(sd, o, WISP, sh);
  }
  if (S.q > 0) debrisChips(head ? 4 : 2, x, y, z, -ix, -iz, sh, delay);
}
function debrisChips(n, x, y, z, dx, dz, sh, delay) {
  const s = P.smoke, sd = s.d;
  for (let i = 0; i < n; i++) {
    const sz = rnd(0.015, 0.035), o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, x, y, z, rnd(0.6, 1), sz, sz); vel(sd, o, dx * rnd(0.5, 2.5) + rnd(-1.4, 1.4), rnd(0.5, 2.6), dz * rnd(0.5, 2.5) + rnd(-1.4, 1.4));
    sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.35; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-20, 20); sd[o + AGE] = -delay; tint(sd, o, CHIPGREY, sh);
  }
}
const CHIPGREY = [0.42, 0.43, 0.42];

/** A shot that lands on nothing: a small puff where it runs out, bigger the further away, so it can be seen at all. */
function fizzle(x, y, z, dist, c, k, delay) {
  if (S.q === 0) return;
  const s = P.smoke, sd = s.d, m = k * clamp(dist * 0.035, 0.35, 1.5);
  const o = emit(s, rng() < 0.5 ? PUFF : PUFF2, RAMP.smoke, x, y, z, rnd(0.4, 0.7), 0.1 * m, rnd(0.6, 0.85) * m);
  vel(sd, o, rnd(-0.2, 0.2) * m, rnd(0.15, 0.4) * m, rnd(-0.2, 0.2) * m);
  sd[o + DRAG] = 2; sd[o + GROW] = 2; sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.6, 0.6); sd[o + ALPHA] = 0.4; sd[o + AGE] = -delay; tint(sd, o, WISP);
}
/** The spent case of a weapon somebody else fires (worldcases.js), thrown to its right from behind the muzzle at m. My own
 *  weapon throws its case itself (viewmodel.js, from the port of the model in my hands), so never call this for my shots. */
const CASE_FAR = [0, 12, 16];
function casing(e, x, y, z, dx, dy, dz) {
  const c = S.R.camera.position, far = CASE_FAR[S.q], h = Math.hypot(dx, dz) || 1, rx = -dz / h, rz = dx / h, back = WEAPONS[e.w] && WEAPONS[e.w].fam === 'sidearm' ? 0.12 : 0.42;
  if (Math.abs(x - c.x) > far || Math.abs(z - c.z) > far || !drawnBody(e.by)) return;
  const v = rnd(1.5, 2.4);
  S.cases.add(caseKind(e.w), x - dx * back + rx * 0.04, y - dy * back + 0.02, z - dz * back + rz * 0.04, rx * v - dx * rnd(0, 0.5), rnd(0.9, 1.7), rz * v - dz * rnd(0, 0.5), S.q);
}
/** A paused practice match stands still: nothing moves, and nothing new is let off that would burst out on Resume. */
const stopped = () => !!S.G.paused && S.G.role === 'solo';
/** A thread of warm vapour off a hot muzzle after long fire (k: how hot, 0..1). */
const VAPOUR = [0.62, 0.63, 0.65];
function wisp(x, y, z, k) {
  if (!S.ready || S.q < 1 || stopped()) return;
  const s = P.smoke, d = s.d, o = emit(s, PUFF, RAMP.smoke, x, y, z, rnd(0.6, 0.9), 0.012, rnd(0.045, 0.07));
  vel(d, o, rnd(-0.03, 0.03), rnd(0.26, 0.32), rnd(-0.03, 0.03)); tint(d, o, VAPOUR); d[o + ALPHA] = 0.7 * k; d[o + ROT] = rnd(-0.3, 0.3); d[o + SPIN] = rnd(-0.4, 0.4); d[o + GROW] = 1.6; d[o + SOFTG] = 0.05; d[o + ASPECT] = 2.6; d[o + STRETCH] = 1; d[o + DRAG] = 0.8;
}
/** Smoke that hangs for a moment where a rig came apart: n puffs between y0 and y1, rising slowly. */
function wreckSmoke(n, x, y0, y1, z, size) {
  const s = P.smoke, sd = s.d;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, r = rnd(0, 0.3) * size;
    const o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * r, rnd(y0, y1), z + Math.sin(a) * r, rnd(1.1, 1.8), 0.5 * size, rnd(1.3, 1.8) * size);
    vel(sd, o, Math.cos(a) * 0.5, rnd(0.5, 1.3), Math.sin(a) * 0.5);
    sd[o + DRAG] = 1.4; sd[o + GRAV] = -0.5; sd[o + GROW] = 1.8; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-0.6, 0.6);
    sd[o + AGE] = -rnd(0.04, 0.2); sd[o + ALPHA] = 0.5; sd[o + SOFTG] = 0.3 * size; tint(sd, o, WRECK);
  }
}
const WRECK = [0.36, 0.35, 0.345];

/** A round into clothing and webbing: a breath of cloth dust back along the shot, a few fibres, no light and no blood.
 *  On a helmet it rings: the same dust, a hard point of light and a handful of sparks. */
const CLOTH = [0.80, 0.76, 0.68], FIBRE = [0.36, 0.34, 0.30];
function splashPlayer(x, y, z, ix, iy, iz, c, head, delay, k) {
  const s = P.smoke, sd = s.d, m = (head ? 0.8 : 1) * k, sh = shadeAt(x, y, z), puffs = S.q > 0 ? 3 : 2; let o;
  for (let i = 0; i < puffs; i++) {                          // a quick tight jet, then the cloud it leaves
    const v = i === 0 ? 2.6 : 0.9, back = i === 2 ? 1 : -1;  // one of them goes out the far side
    o = emit(s, i & 1 ? DUSTY : i ? PUFF : PUFF2, RAMP.smoke, x + ix * 0.05 * back, y + iy * 0.05 * back, z + iz * 0.05 * back, rnd(0.32, 0.5) + 0.12 * i, 0.05 * m, rnd(0.26, 0.36) * (1 + 0.25 * i) * m);
    vel(sd, o, ix * v * back + rnd(-0.35, 0.35), 0.25 + rnd(-0.1, 0.3), iz * v * back + rnd(-0.35, 0.35)); sd[o + DRAG] = 5; sd[o + GROW] = 2.6; sd[o + GRAV] = 0.5;
    sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.8, 0.8); sd[o + ALPHA] = i ? 0.5 : 0.75; sd[o + AGE] = -delay; tint(sd, o, CLOTH, sh);
  }
  const bits = S.q > 0 ? many(5 * k) : 2;
  for (let i = 0; i < bits; i++) {                           // threads and lint: light things that slow down at once and sink
    const sz = rnd(0.008, 0.018); o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, x, y, z, rnd(0.45, 0.8), sz, sz);
    vel(sd, o, -ix * rnd(0.8, 3) + rnd(-1.2, 1.2), rnd(0.2, 1.8), -iz * rnd(0.8, 3) + rnd(-1.2, 1.2)); sd[o + GRAV] = 5; sd[o + DRAG] = 3.2; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-12, 12); sd[o + AGE] = -delay; tint(sd, o, FIBRE, sh);
  }
  if (!head) return;
  const g = P.glow, d = g.d;
  o = emit(g, SPR.muzzle, RAMP.flash, x - ix * 0.04, y, z - iz * 0.04, 0.05, 0.17 * k, 0.08 * k); tint(d, o, AMBER, 1.1); d[o + ALPHA] = 0.85; d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.4; d[o + AGE] = -delay;
  sparks(g, many(7 * k), RAMP.spark, x, y, z, -ix, -iy + 0.35, -iz, 1.0, 3, 9, 0.08, 0.26, 0.012, HOT, 1.0, delay, 9.8, 0.3);
}

/** A tongue of burning gas from a point, len metres along a direction. */
function flame(x, y, z, dx, dy, dz, len, wide, k) {
  const g = P.glow, d = g.d, o = emit(g, SPR.cone, RAMP.flash, x + dx * len * 0.46, y + dy * len * 0.46, z + dz * len * 0.46, FLASH_LIFE, wide, wide * 0.8);
  axis(d, o, M_AXIS, dx, dy, dz); d[o + STRETCH] = len; d[o + MINPX] = 1.6; tint(d, o, FIRE, k); d[o + HOTK] = 1.4;
}
function muzzleFlash(w, x, y, z, dx, dy, dz, k, bright = true) {
  const f = flashOf(w), g = P.glow, d = g.d, s = P.smoke, sd = s.d, size = k * rnd(0.85, 1.15) * (S.ar ? 1.12 : 1);
  if (bright && f.star > 0) {
    const o = emit(g, SPR.muzzle, RAMP.flash, x + dx * 0.05, y + dy * 0.05, z + dz * 0.05, FLASH_LIFE, f.star * size, f.star * size * 0.7);
    tint(d, o, FIRE, 1.15); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.6;
    flame(x, y, z, dx, dy, dz, f.tongue[0] * size * rnd(0.8, 1.2), f.tongue[1] * size, 1.1);
    basis(dx, dy, dz);
    const level = f.jets === 2, turn = level ? 0 : rng() * TAU, n = S.q > 0 ? f.jets : Math.min(2, f.jets), lean = f.jet[2], out = Math.sqrt(1 - lean * lean);
    for (let i = 0; i < n; i++) {                           // two: a brake's, left and right; more: a flash hider's slots, turned at random
      const a = turn + i / n * TAU, ca = Math.cos(a) * out, sa = Math.sin(a) * out;
      flame(x, y, z, dx * lean + TB[0] * ca + TB[3] * sa, dy * lean + TB[1] * ca + TB[4] * sa, dz * lean + TB[2] * ca + TB[5] * sa, f.jet[0] * size * rnd(0.75, 1.2), f.jet[1] * size, 0.95);
    }
    if (f.grains && S.q > 0) sparks(g, f.grains, RAMP.spark, x + dx * 0.1, y + dy * 0.1, z + dz * 0.1, dx, dy, dz, 0.09, 7, 16, 0.05, 0.13, 0.009, HOT, 0.9, 0, 9.8, 0);
  }
  if (S.q === 0 && f.smoke < 0.3) return;
  const o = emit(s, rng() < 0.5 ? PUFF : PUFF2, RAMP.smoke, x + dx * 0.12, y + dy * 0.12, z + dz * 0.12, rnd(0.35, 0.6) + f.smoke * 0.5, 0.05, f.smoke * rnd(0.85, 1.2) * k);
  vel(sd, o, dx * (1.2 + 2.4 * f.smoke), 0.3, dz * (1.2 + 2.4 * f.smoke)); sd[o + DRAG] = 4; sd[o + GROW] = 2; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.16 + 0.24 * f.smoke; tint(sd, o, WISP, shadeAt(x, y, z));
}
/** A real person fires: is this shot's flame a bright one? Not more than three a second from one of them (SPEC 13.20). */
const BRIGHT = 0.335, litAt = new Map();
function brightNow(id) { const at = litAt.get(id); if (at !== undefined && S.time - at < BRIGHT && S.time >= at) return false; litAt.set(id, S.time); return true; }
/** What his flame throws on him and on the ground before him: no drawn figure is there to take the light, so the light itself is drawn, soft and wide. */
function softLight(w, x, y, z) {
  const k = flashOf(w).star / FLASH.rifle.star * (S.calm ? CALM.light : 1), g = P.glow, d = g.d; if (!(k > 0) || S.q < 1) return;
  let o = emit(g, SPR.glow, RAMP.fade, x, y - 0.1, z, 0.09, 1.5, 1.2); tint(d, o, FIRE); d[o + ALPHA] = 0.3 * k; d[o + HOTK] = 0; d[o + SOFTG] = 0.3;
  o = emit(g, SPR.glow, RAMP.fade, x, 0.03, z, 0.09, 2.6, 2.2); axis(d, o, M_PLANE, 0, 1, 0); tint(d, o, FIRE); d[o + ALPHA] = 0.26 * k; d[o + HOTK] = 0;
}
/** After a burst a barrel smokes: how hot each of the last few shooters' is, and where its muzzle was (8 are remembered). */
const HOTS = Array.from({ length: 8 }, () => ({ id: null, heat: 0, at: -9, x: 0, y: 0, z: 0 }));
function heatUp(id, w, x, y, z) {
  let h = HOTS[0]; for (let i = 0; i < HOTS.length; i++) { const q = HOTS[i]; if (q.id === id) { h = q; break; } if (q.at < h.at) h = q; }
  if (h.id !== id) { h.id = id; h.heat = 0; }
  h.heat = Math.min(8, Math.max(0, h.heat - (S.time - h.at) * 3) + flashOf(w).heat); h.at = S.time; h.x = x; h.y = y; h.z = z;
}
function stepHeat() {
  for (let i = 0; i < HOTS.length; i++) {
    const h = HOTS[i]; if (h.heat < 2.5 || S.time - h.at < 0.12) continue;
    const s = P.smoke, d = s.d, n = S.q > 1 ? 3 : 2, sh = shadeAt(h.x, h.y, h.z);
    for (let k = 0; k < n; k++) {                           // a thread that climbs, one piece after the other
      const o = emit(s, k & 1 ? PUFF : PUFF2, RAMP.smoke, h.x, h.y + 0.02, h.z, rnd(0.8, 1.2), 0.03, rnd(0.16, 0.24));
      vel(d, o, rnd(-0.06, 0.1), rnd(0.32, 0.46), rnd(-0.06, 0.06)); d[o + DRAG] = 0.7; d[o + GROW] = 1.5; d[o + ROT] = rnd(-3, 3); d[o + SPIN] = rnd(-1, 1); d[o + ALPHA] = 0.05 * h.heat + 0.08; d[o + SOFTG] = 0.05; d[o + AGE] = -0.11 * k; tint(d, o, WISP, sh);
    }
    h.heat = 0;
  }
}

/** Someone goes down: the last round knocks dust out of the gear, and the body raises a little more where it falls. */
function killBurst(x, z, c, me) {
  if (me) { dustRing(x, z, S.q > 0 ? 5 : 3, 1.4, 0.5, 0.3, 0.45); return; }
  splashPlayer(x, 1.2, z, 0, 0, 0, c, false, 0, 1.25);
  dustRing(x, z, S.q > 0 ? 7 : 4, 1.7, 0.55, 0.42, 0.55);
}

/** A boss goes down (SPEC 13.7), k = its size: the armour lets go in three places, then the weight of it hits the ground. */
function bossBurst(x, z, c, k) {
  const y = 1.05 * k, end = 0.95;
  splashPlayer(x, y, z, 0, 0, 0, c, false, 0, 1.6 * k);
  for (let i = 0; i < 3; i++) {
    const t = 0.05 + 0.24 * i + rnd(0, 0.06), a = rng() * TAU, ca = Math.cos(a), sa = Math.sin(a), r = 0.3 * k;
    metalSparks(x + ca * r, rnd(0.6, 1.5) * k, z + sa * r, -ca, 0, -sa, c, 1.5, t, true);
  }
  debrisChips(S.q > 0 ? 10 : 4, x, y, z, 0, 0, shadeAt(x, y, z), 0.05);
  wreckSmoke(S.q > 0 ? 4 : 2, x, 0.6 * k, 1.4 * k, z, 0.8 * k);
  dustRing(x, z, S.q > 0 ? 12 : 6, 3.6, 0.85 * k, 0.55, end);
  shake(0.4, x, y, z, 6);
}

/** An upgrade is taken (SPEC 13.4): the canister is hit - metal, a hiss of what was in it, a short warm light. */
function perkBurst(x, y, z, c) {
  metalSparks(x, y, z, 0, 0, 0, c, 1.2, 0, true);
  const s = P.smoke, sd = s.d, n = S.q > 0 ? 5 : 3, sh = shadeAt(x, y, z);
  for (let i = 0; i < n; i++) {
    const a = (i + rng()) / n * TAU, o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x, y, z, rnd(0.7, 1.2), 0.12, rnd(0.6, 0.9));
    vel(sd, o, Math.cos(a) * 1.8, rnd(0.2, 0.9), Math.sin(a) * 1.8); sd[o + DRAG] = 3; sd[o + GROW] = 2.4; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.5; tint(sd, o, WISP, sh);
  }
  pulseLight(x, y, z, HOT, 1.4, 7, 0.22);
}
/** Where an upgrade target is set down: dust off the ground. */
function perkSet(x, z) { dustRing(x, z, S.q > 0 ? 6 : 4, 1.5, 0.5, 0.42); }

function arrive(x, z) { dustRing(x, z, S.q > 0 ? 7 : 4, 2.0, 0.6, 0.5); }

/** A boss arrives (SPEC 13.20), k = its size: heavy boots on the ground, felt as much as seen. */
function bossArrive(x, z, k) {
  dustRing(x, z, S.q > 0 ? 14 : 7, 4.2, 0.9 * k, 0.6);
  debrisChips(S.q > 0 ? 8 : 3, x, 0.1, z, 0, 0, shadeAt(x, 0.1, z), 0);
  shake(0.35, x, 1, z, 7);
}

/** Something is picked up: it is gone from the ground, with a little dust. */
function pickedUp(x, z) { dustRing(x, z, 4, 1.1, 0.34, 0.34); }

/** A blast shoves the smoke that already hangs there: out and up, harder the nearer. */
function pushSmoke(x, y, z, reach, speed) {
  const p = P.smoke, d = p.d;
  for (let i = 0; i < p.n; i++) {
    const o = i * STRIDE, dx = d[o + PX] - x, dy = d[o + PY] - y, dz = d[o + PZ] - z, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l > reach || d[o + BOUNCE] > 0 || d[o + AGE] < 0) continue;
    const f = 1 - l / reach, v = speed * f * f / Math.max(0.3, l); d[o + VX] += dx * v; d[o + VY] += Math.max(0, dy * v) + 0.3 * speed * f * f * 0.3; d[o + VZ] += dz * v; d[o + SPIN] += rnd(-1, 1) * f;
    if (d[o + DRAG] < 1.6) d[o + DRAG] = 1.6;
  }
}

function dustRing(x, z, n, speed, size, alpha, delay = 0) {
  const s = P.smoke, d = s.d;
  for (let i = 0; i < n; i++) {
    const a = (i + rng()) / n * TAU, sp = speed * rnd(0.7, 1.2);
    const o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * size * 0.4, 0.28 * size, z + Math.sin(a) * size * 0.4, rnd(1.3, 2.2), size * 0.5, size * rnd(1.4, 2.0));
    vel(d, o, Math.cos(a) * sp, rnd(0.15, 0.5), Math.sin(a) * sp);
    d[o + DRAG] = 2.6; d[o + GROW] = 2.2; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-0.6, 0.6); d[o + ALPHA] = alpha; d[o + SOFTG] = 0.35 * size; d[o + AGE] = -delay; tint(d, o, S.ar ? ROOMDUST : DUST, shadeAt(x, 0.3, z));
  }
}

/** Shared explosion core. fb = radius of the burst (m, part of the blast's reach), balls = pictures of it, last = how long
 *  it takes to go through them, hang = how long the smoke after it lasts (1 = two seconds, thinning), up = how it climbs. */
const BOOM = {
  nade:   { fb: 0.26, balls: 3, smoke: 5, sparks: 30, rise: 1,   last: 2.1, hang: 1,    light: 6, shake: 0.75, scorch: 1, c: FIRE },
  rocket: { fb: 0.33, balls: 4, smoke: 5, sparks: 36, rise: 1.1, last: 2.5, hang: 1.15, light: 7, shake: 0.85, scorch: 1.15, c: FIRE },
  strike: { fb: 0.29, balls: 5, smoke: 7, sparks: 42, rise: 1.7, last: 3.0, hang: 1.4,  light: 9, shake: 1,    scorch: 1.3, c: FIRE },
  turret: { fb: 0.32, balls: 3, smoke: 3, sparks: 26, rise: 1.1, last: 1.9, hang: 0.9,  light: 4, shake: 0.35, scorch: 0.9, c: FIRE },
};
/** The shock running out along the ground: low dust that starts very fast and stops as fast. */
function groundRing(x, y, z, fb, sh) {
  const s = P.smoke, d = s.d, n = S.q > 1 ? 16 : S.q > 0 ? 12 : 6, size = fb * 0.55;
  for (let i = 0; i < n; i++) {
    const a = (i + rng() * 0.7) / n * TAU, sp = fb * rnd(9, 13), ca = Math.cos(a), sa = Math.sin(a);
    const o = emit(s, i % 3 ? DUSTY : PUFF, RAMP.smoke, x + ca * fb * 0.4, y + 0.1 * size, z + sa * fb * 0.4, rnd(0.55, 0.95), size * 0.5, size * rnd(1.7, 2.3));
    vel(d, o, ca * sp, rnd(0.1, 0.5), sa * sp); d[o + DRAG] = 5.5; d[o + GROW] = 2.4; d[o + ROT] = rnd(-3, 3); d[o + SPIN] = rnd(-0.8, 0.8); d[o + ALPHA] = 0.5; d[o + SOFTG] = 0.35 * size; tint(d, o, S.ar ? ROOMDUST : DUST, sh * 0.9);
  }
}
/** Real world: 1 where a friend stands within two steps, as far as my phone knows (whereis.js); else 0. */
function friendBy(x, z) { if (S.ar) for (const p of S.G.players.values()) { const w = Where.real(p) && p.alive !== false && Where.of(p, S.G.now); if (w && w.sure && Where.hand(w, NEARBY) && Math.hypot(NEARBY[0] - x, NEARBY[2] - z) < 1.6) return 1; } return 0; }
const NEARBY = [0, 0, 0];
function explode(kind, x, y, z, r) {
  if (kind === 'flash') { flashBang(x, y, z, r); return; }
  const b = BOOM[kind] || BOOM.nade, g = P.glow, d = g.d, s = P.smoke, sd = s.d;
  if (kind === 'turret') r = clamp(r || 2.6, 2.2, 3.4);
  else if (!(r > 0)) r = 4;                                 // event without a radius
  const fb = Math.max(0.6, r * b.fb), floor = onThing(kind, y) ? -1 : floorUnder(x, y, z, 1.6), grounded = floor >= 0;
  const cy = grounded ? Math.max(y, floor + fb * 0.5) : y, sh = shadeAt(x, cy, z);
  const by = friendBy(x, z), SMOG = by ? ROOMDUST : SMOKE, thin = by ? 0.5 : 1;      // over somebody real only pale, thin dust
  pushSmoke(x, cy, z, fb * 4, 9);
  // 1. the flash: sixty milliseconds of white light with a ragged heart
  let o = emit(g, SPR.glow, RAMP.flash, x, cy, z, 0.06, fb * 3.8, fb * 2.6); tint(d, o, HOT, 1.2); d[o + HOTK] = 1.6; d[o + AZ] = 1;
  o = emit(g, SPR.muzzle, RAMP.flash, x, cy, z, 0.05, fb * 2.2, fb * 2.8); tint(d, o, HOT, 1.2); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.8; d[o + AZ] = 1;
  // 2. the blast itself: one great ball of the simulated blast and smaller ones round it, each in its own time
  const n = S.q > 0 ? b.balls : 2, size = fb * 3.7;
  for (let i = 0; i < n; i++) {
    const a = (i + 0.3 * rng()) * 2.4, rad = i ? fb * rnd(0.45, 0.8) : 0, k = i ? rnd(0.5, 0.75) : 1;
    o = emit(s, i ? BALL : BURST, RAMP.burst, x + Math.cos(a) * rad, cy - size * k * 0.05 + (i ? rnd(0, 0.4) * fb : 0), z + Math.sin(a) * rad, b.last * rnd(0.85, 1.1) * (i ? 0.85 : 1), size * k, size * k);
    vel(sd, o, Math.cos(a) * (i ? 0.7 : 0) * fb, (i ? 0.45 : 0.3) * b.rise, Math.sin(a) * (i ? 0.7 : 0) * fb); sd[o + DRAG] = 1.2; sd[o + GRAV] = -0.12;
    sd[o + ROT] = (i & 1 ? -1 : 1) * rnd(0.02, 0.35); sd[o + SPIN] = rnd(-0.05, 0.05); sd[o + HOTK] = i ? 0.55 : 0.9; sd[o + SOFTG] = fb * 0.35; sd[o + ALPHA] = by ? 0.7 : 0.97; sd[o + AGE] = i ? -rnd(0, 0.04) : 0; tint(sd, o, SMOG, by || sh * 0.86);
  }
  // the ground thrown up: dirt in jets, quick and steep, that hang for a moment as dust
  if (grounded) for (let i = 0, m = S.q > 0 ? 7 : 3; i < m; i++) {
    const a = (i + rng()) / m * TAU, lean = rnd(0.25, 0.9), v = rnd(4.5, 8) * Math.sqrt(fb / 1.9);
    o = emit(s, i % 3 ? DUSTY : PUFF, RAMP.smoke, x + Math.cos(a) * fb * 0.25, floor + 0.15, z + Math.sin(a) * fb * 0.25, rnd(0.9, 1.7), fb * 0.3, fb * rnd(0.9, 1.4));
    vel(sd, o, Math.cos(a) * v * lean, v * (1.1 - 0.5 * lean), Math.sin(a) * v * lean); sd[o + DRAG] = 4.2; sd[o + GRAV] = 1.2; sd[o + GROW] = 2.6; sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.5, 0.5);
    sd[o + ALPHA] = 0.85 * thin; sd[o + SOFTG] = fb * 0.2; tint(sd, o, S.ar ? ROOMDUST : DUST, by || sh * 0.72);
  }
  // 3. what is left hangs, drifts off on the wind and thins out
  const ns = Math.max(1, Math.round(b.smoke * SOFT.count[S.q]));
  for (let i = 0; i < ns; i++) {
    const a = rng() * TAU, rad = fb * rnd(0.2, 0.8);
    o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * rad, cy + fb * rnd(0.1, 0.9), z + Math.sin(a) * rad, rnd(1.7, 2.6) * b.hang, fb * rnd(1.0, 1.4), fb * rnd(2.8, 3.8));
    vel(sd, o, 0.35 + Math.cos(a) * 0.4, rnd(0.6, 1.1) * b.rise, 0.12 + Math.sin(a) * 0.4);
    sd[o + DRAG] = 0.35; sd[o + GRAV] = -0.08; sd[o + GROW] = 1.7; sd[o + ROT] = rnd(-0.6, 0.6); sd[o + SPIN] = rnd(-0.12, 0.12);
    sd[o + AGE] = -rnd(0.15, 0.4); sd[o + ALPHA] = 0.5 * thin; sd[o + SOFTG] = fb * 0.5; tint(sd, o, SMOG, by || sh * 1.1);
  }
  // 4. sparks, thrown stones, and dust lifted off the floor
  sparks(g, many(b.sparks * 0.7), RAMP.spark, x, cy, z, 0, 1, 0, 1.05, 8, 20 * Math.sqrt(fb / 1.9) + 6, 0.18, 0.55, 0.018, HOT, 1.1, 0, 12, 0.3);
  if (grounded) {
    const big = Math.min(fb * b.scorch * 2, by ? 0.9 : S.ar ? 1.6 : 99);           // in a real room only the spot under the blast is surely floor: a wide mark would lie across a wall
    decal(SOOTED, x, floor, z, 0, 1, 0, big, 26, 1, 0.03); P.decal.d[P.decal.last + HOTK] = 5; tint(P.decal.d, P.decal.last, CHAR);      // HOTK on a cold picture: denser
    groundRing(x, floor, z, fb, sh);
    dustRing(x, z, S.q > 0 ? 6 : 3, fb * 3.4, fb * 0.8, 0.5);
    if (S.q > 1) for (let i = 0; i < 7; i++) {              // where the pieces of its casing hit the ground round it
      const a = rng() * TAU, l = fb * rnd(1.3, 3.2), px = x + Math.cos(a) * l, pz = z + Math.sin(a) * l; if (floorUnder(px, 0.1, pz, 0.4) < 0) continue;
      o = emit(s, DUSTY, RAMP.smoke, px, floor + 0.05, pz, rnd(0.35, 0.6), 0.05, rnd(0.3, 0.5)); vel(sd, o, Math.cos(a) * 0.6, rnd(1.2, 2.2), Math.sin(a) * 0.6); sd[o + DRAG] = 5; sd[o + GROW] = 2.4; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.5; sd[o + AGE] = -l * 0.012; tint(sd, o, S.ar ? ROOMDUST : DUST, sh);
    }
    const chips = many(18), stuff = S.ar ? ROOMDUST : STONEDUST;
    for (let i = 0; i < chips; i++) {
      randSphere(D); const sz = rnd(0.012, 0.05); o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, x, floor + 0.1, z, rnd(0.9, 1.6), sz, sz);
      vel(sd, o, D[0] * rnd(3, 11), Math.abs(D[1]) * 7 + 1.5, D[2] * rnd(3, 11)); sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.35; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-18, 18); tint(sd, o, stuff, sh * 0.9);
    }
  }
  if (!S.ar && S.G.world === 'sim' && S.q > 0) wallScorch(x, Math.max(cy, 0.5), z, fb);
  pulseLight(x, cy + 0.6, z, b.c, b.light * 0.6, r * 3.2 + 6, 0.13);
  shake(b.shake, x, cy, z, r);
}
const SMOKE = [0.55, 0.525, 0.50], CHAR = [0.5, 0.46, 0.42];
function randSphere(out) { const u = rng() * 2 - 1, a = rng() * TAU, s = Math.sqrt(1 - u * u); out[0] = Math.cos(a) * s; out[1] = u; out[2] = Math.sin(a) * s; }

function flashBang(x, y, z, r) {
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, cy = Math.max(y, 0.5);
  r = r || 8; pushSmoke(x, cy, z, 3.5, 5);
  let o = emit(g, SPR.glow, RAMP.flash, x, cy, z, 0.16, r * 1.5, r * 0.9); tint(d, o, WHITE, 1.3); d[o + HOTK] = 2.4; d[o + AZ] = 1;
  o = emit(g, SPR.muzzle, RAMP.flash, x, cy, z, 0.09, r * 0.5, r * 0.7); tint(d, o, WHITE, 1.2); d[o + ROT] = rng() * TAU; d[o + HOTK] = 2; d[o + AZ] = 1;
  o = emit(g, SPR.glow, RAMP.fade, x, cy, z, 0.42, r * 0.8, r * 0.6); tint(d, o, HOT, 0.6); d[o + ALPHA] = 0.4; d[o + HOTK] = 0; d[o + AZ] = 1;
  sparks(g, many(26), RAMP.spark, x, cy, z, 0, 1, 0, 1.6, 5, 15, 0.25, 0.7, 0.022, HOT, 1.2, 0, 9.8, 0.3);
  const n = S.q > 0 ? 6 : 3;
  for (let i = 0; i < n; i++) {
    randSphere(D);
    o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + D[0] * 0.3, cy + D[1] * 0.25, z + D[2] * 0.3, rnd(1.8, 3.2), 0.5, rnd(1.6, 2.4));
    vel(sd, o, D[0] * 1.6 + 0.2, rnd(0.3, 0.8), D[2] * 1.6); sd[o + DRAG] = 1.6; sd[o + GROW] = 2; sd[o + ROT] = rnd(-1, 1); sd[o + SPIN] = rnd(-0.2, 0.2); sd[o + ALPHA] = 0.55; sd[o + SOFTG] = 0.4; tint(sd, o, WISP, shadeAt(x, cy, z));
  }
  if (cy < 2 && !onThing('flash', y)) dustRing(x, z, S.q > 0 ? 6 : 3, 3, 0.7, 0.4);
  pulseLight(x, cy + 0.5, z, WHITE, 2.6, r * 3 + 6, 0.3);
  shake(0.25, x, cy, z, r);
}

// ---------------------------------------------------------------------------------------------------------------
// Light pulse + camera shake
// ---------------------------------------------------------------------------------------------------------------
function pulseLight(x, y, z, c, intensity, dist, dur) {
  const l = S.light;
  if (!l || S.q < 1) return;
  if (S.calm) intensity *= CALM.light;
  const left = S.lightPeak * Math.pow(Math.max(0, 1 - S.lightAge / S.lightDur), 2);
  if (intensity < left) return;
  l.position.set(x, y, z); l.color.setRGB(c[0], c[1], c[2]); l.distance = dist;
  S.lightPeak = intensity; S.lightAge = 0; S.lightDur = dur;
}
function stepLight() {
  const l = S.light;
  if (!l) return;
  const on = S.q >= 1;
  if (l.visible !== on) l.visible = on;
  l.intensity = on ? S.lightPeak * Math.pow(Math.max(0, 1 - S.lightAge / S.lightDur), 2) : 0;      // full on the frame of the shot, however long the frame
  S.lightAge += S.dt;
}
function shake(amount, x, y, z, r) {
  const me = S.G.self, R = S.R;
  if (!me || typeof R.shake !== 'function' || calmer()) return;       // reduce motion: the picture stays where it is
  const dist = Math.hypot(x - me.x, y - EYE, z - me.z), k = sat(1 - dist / (r * 3 + 8));
  const amt = amount * k * k;
  if (amt > 0.02) { try { R.shake(Math.min(1, amt)); } catch (e) { /* engine not ready */ } }
}

// ---------------------------------------------------------------------------------------------------------------
// Damage numbers
// ---------------------------------------------------------------------------------------------------------------
const NUMS = [];
const NUM_STACK = 0.45;                                     // s: hits on one target this close together keep one number counting up
const lastHit = new Map();                                  // target id -> [x, y, z, time] of my latest shot on it
const seenH = new Map(), seenD = new Map();                 // per-frame event counters per target (dedupe)
// Numbers never cover what I am aiming at. Actors shows a nameplate with an hp bar on whoever I hurt (SPEC 6.8), in
// pixels above a point over the head: the number pops up at the right end of that plate (its metrics are mirrored
// here) and its stack grows upwards from there. Targets without a plate get their numbers straight above them.
const N_NONE = 0, N_PLATE = 1, N_MARK = 2, N_FREE = 3, N_BOSS = 4;      // anchor kinds: actor with a plate, AR marker, no plate, boss
const BOSS_NUM_Y = 1.5, BOSS_NUM_X = 0.66;                  // a boss's numbers hang beside its shoulder (x its size): its card can be off the stage
const PLATE_Y = 2.0, MARK_Y = 2.15, PL = new Float32Array(2), NK = new Float64Array(1);      // NK = size of the boss anchorOf just found
/** Nameplate of a target `dist` metres away -> PL = [half width, height of its centre line], px from the anchor. */
function plateBox(kind, dist) {
  let sc;
  if (kind === N_PLATE) { sc = clamp(1.12 - dist / 70, 0.78, 1.12) * (dist < 4 ? Math.min(1.3, 4 / Math.max(2, dist)) : 1); PL[1] = 18.4 * sc + 2; }
  else { sc = markScale(dist); PL[1] = 24.4 * sc + 2; }
  PL[0] = 69 * sc;
}
const PLACED = {};
/** Where a number for this target hangs -> anchor kind (0 = unknown target). */
function anchorOf(id, out) {
  const G = S.G, p = G.players.get(id);
  if (p) {
    const mark = S.ar && !(p.bot > 0);                      // a real person in AR is a floating marker
    out[0] = p.rx !== undefined ? p.rx : p.x; out[1] = mark ? MARK_Y : PLATE_Y; out[2] = p.rz !== undefined ? p.rz : p.z;
    if (mark) {
      const w = Where.place(p, G.now, PLACED), on = Lock.on(id); if (!w.sure && !on) return N_NONE;      // nobody knows where they stand: where my shot went
      out[0] = w.x; out[2] = w.z; if (on) Lock.anchor(id, w.x, MARK_Y, w.z, w.sure > 0, out);              // the camera has them: beside the plate over the person (SPEC 13.10)
    }
    if (p.bot > 0 && own(BOSS_K, p.boss)) { NK[0] = BOSS_K[p.boss]; out[1] = BOSS_NUM_Y * NK[0]; return N_BOSS; }
    return mark ? N_MARK : N_PLATE;
  }
  const ts = G.ents && G.ents.turrets;
  if (ts) for (let i = 0; i < ts.length; i++) if (ts[i].id === id) { out[0] = ts[i].x; out[1] = 1.3; out[2] = ts[i].z; return N_FREE; }
  return N_NONE;
}
/** Numbers ride along with a moving target until it is gone or respawns somewhere else. */
function follow(m) {
  if (!m.follow) return;
  if (!anchorOf(m.id, A)) { m.follow = false; return; }
  const dx = A[0] - m.x, dz = A[2] - m.z;
  if (dx * dx + dz * dz > 9) { m.follow = false; return; }
  m.x = A[0]; m.y = A[1]; m.z = A[2];
}
/** Numbers jump off whoever I hit on the Pro screen only. The simple screen tells a hit once, close to the dot: the mark, the thin line of what is left and
 *  OUT with what it paid (SPEC 13.18, "every fact once"); a number over the fight would say it a second time, large, and in the way. */
const numbersOn = () => { const c = S.G && S.G.cfg; return !!c && c.controls === 'pro'; };
function addNumber(id, amount, head, kill) {
  if (!numbersOn()) return;
  amount = Math.round(amount);
  if (!(amount > 0) && !kill) return;
  let m = null;
  for (let i = 0; i < NUM_MAX && !m; i++) { const q = NUMS[i]; if (q.on && q.id === id && S.time - q.t0 < NUM_STACK) m = q; }
  if (m) {                                                  // rapid hits on one target keep ticking up one number
    m.val = Math.min(9999, m.val + Math.max(0, amount)); m.head = m.head || head; m.kill = m.kill || kill;
    if (kill) m.follow = false;
    m.t0 = S.time; m.pop = 0.03; m.life = Math.max(m.life, m.age + (kill ? 0.9 : 0.65));
    return;
  }
  let kind = anchorOf(id, A);
  if (!kind) {                                              // not in my state (yet): hang it over my last hit on it
    const h = lastHit.get(id);
    if (!h || S.time - h[3] > 0.6) return;
    A[0] = h[0]; A[1] = h[1] + 0.3; A[2] = h[2]; kind = N_NONE;
  }
  m = NUMS[0];
  for (let i = 0; i < NUM_MAX; i++) { const q = NUMS[i]; if (!q.on) { m = q; break; } if (q.age > m.age) m = q; }
  for (let i = 0; i < NUM_MAX; i++) {                       // older ones step up a line; the fourth one up bows out
    const q = NUMS[i];
    if (!q.on || q === m || q.id !== id) continue;
    q.lift += 1;
    if (q.lift >= 3) q.life = Math.min(q.life, q.age + 0.22);
  }
  m.on = true; m.id = id; m.val = clamp(amount, 1, 9999); m.head = head; m.kill = kill; m.t0 = S.time; m.age = 0; m.pop = 0;
  m.lift = 0; m.shown = 0; m.jx = rnd(-0.32, 0.32);
  m.x = A[0]; m.y = A[1]; m.z = A[2]; m.kind = kind; m.k = kind === N_BOSS ? NK[0] : 1; m.follow = kind !== N_NONE && !kill;
  m.life = kill ? 0.95 : 0.75;
}
const DIG = new Int8Array(4), NF = new Float64Array(3);    // NF = [digit height in px, stack easing, px per unit of view tangent] of this frame
/** Age one number and work out where it hangs this frame (m.h, m.rise, m.top in px above its anchor).
 *  The frame's scalars come from NF, not as arguments: V8 boxes a float argument of a call it does not inline. */
function placeNumber(m) {
  const dt = S.dt, base = NF[0], ease = NF[1];
  m.age += dt; m.pop += dt; m.shown += (m.lift - m.shown) * ease;
  if (m.age >= m.life) { m.on = false; return; }
  follow(m);
  const ex = m.x - S.cam[0], ey = m.y - S.cam[1], ez = m.z - S.cam[2], dist = Math.sqrt(ex * ex + ey * ey + ez * ez);
  const pop = m.pop < 0.04 ? 0.8 + m.pop / 0.04 * 0.35 : 1 + 0.15 * Math.exp(-(m.pop - 0.04) * 15);
  const h0 = base * (1.2 - 0.32 * smooth(4, 30, dist)) * (m.kill || m.head ? 1.08 : 1);
  const drift = h0 * 1.1 * (1 - Math.exp(-m.age * 3.2)) + m.shown * base * 1.5;
  m.h0 = h0; m.h = h0 * pop;
  if (m.kind === N_PLATE || m.kind === N_MARK) { plateBox(m.kind, dist); m.side = PL[0] + 7; m.rise = PL[1] + drift; }
  else if (m.kind === N_BOSS) { m.side = BOSS_NUM_X * m.k / Math.max(1, dist) * NF[2] + 6; m.rise = drift; }
  else { m.side = -1; m.rise = h0 * 0.6 + drift; }
  m.top = m.rise + h0 * 0.75; m.hid = (m.kind === N_PLATE || m.kind === N_BOSS) && behind(m);
}
/** A bot behind a real wall or sofa has no plate (SPEC, the real room): its number would say where it is all the same. */
const MAN = { x: 0, z: 0 };
function behind(m) { const R = S.ar && S.ctx.mods.Room; if (!R || !R.ready) return false; MAN.x = m.x; MAN.z = m.z; return R.share(MAN, m.kind === N_BOSS ? m.k : 1) < 0.2; }
function writeNumbers() {
  const out = S.numBuf.array;
  NF[0] = clamp(S.View.h * 0.036, 13, 26);               // digit height in CSS px before distance / emphasis
  NF[1] = 1 - Math.exp(-S.dt * 16);
  NF[2] = S.R.camera ? 0.5 * S.View.h * S.R.camera.projectionMatrix.elements[5] : S.View.h;
  const shown = numbersOn();                               // the buttons were changed in a pause: what hung in the air goes with them
  for (let i = 0; i < NUM_MAX; i++) if (NUMS[i].on) { if (shown) placeNumber(NUMS[i]); else NUMS[i].on = false; }
  let n = 0;
  for (let i = 0; i < NUM_MAX; i++) {
    const m = NUMS[i];
    if (!m.on) continue;
    let top = m.top;                                        // top of this target's whole stack
    for (let k = 0; k < NUM_MAX; k++) { const q = NUMS[k]; if (q.on && q.id === m.id && q.top > top) top = q.top; }
    if (m.hid) continue;
    const h = m.h, adv = h * 0.77, c = m.kill ? NUM_KILL : m.head ? NUM_HEAD : NUM_BODY, alpha = sat((m.life - m.age) / 0.28);
    let v = m.val, nd = 0;
    do { DIG[nd++] = v % 10; v = (v / 10) | 0; } while (v > 0 && nd < 4);
    const x0 = m.side >= 0 ? m.side + adv * 0.5 : m.jx * m.h0 - (nd - 1) * adv * 0.5;
    for (let k = 0; k < nd && n < DIGITS_MAX; k++, n++) {
      const j = n * 16, digit = DIG[nd - 1 - k];
      out[j] = m.x; out[j + 1] = m.y; out[j + 2] = m.z; out[j + 3] = top - m.rise;
      out[j + 4] = x0 + k * adv; out[j + 5] = m.rise; out[j + 6] = h * (GLYPH_W / GLYPH_CAP); out[j + 7] = h * (GLYPH_H / GLYPH_CAP);
      out[j + 8] = (digit * GLYPH_W + 0.5) / 512; out[j + 9] = 0; out[j + 10] = (GLYPH_W - 1) / 512; out[j + 11] = 1;
      out[j + 12] = c[0]; out[j + 13] = c[1]; out[j + 14] = c[2]; out[j + 15] = alpha;
    }
  }
  S.digits = n;
  S.numInst.instanceCount = n; S.numMesh.visible = n > 0;
  if (n > 0) { S.numBuf.updateRange.offset = 0; S.numBuf.updateRange.count = n * 16; S.numBuf.needsUpdate = true; }
}
/** Both 'hitconfirm' and 'damage (mine)' can describe the same hit; show max(count) numbers per target per frame. */
function countEvent(mine, other, id) {
  const n = (mine.get(id) || 0) + 1;
  mine.set(id, n);
  return n > (other.get(id) || 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Ambient dust motes around the camera (sim only)
// ---------------------------------------------------------------------------------------------------------------
const MOTES = 64, MOTE = new Float32Array(MOTES * 6), BOXW = 11, BOXH = 5;
const wrapC = (v, size) => v - size * Math.round(v / size);
const MOTE_DUST = [1, 0.84, 0.6], MOTE_EMBER = [1, 0.5, 0.16];
function writeAmbient(out, n) {
  const count = S.ar || S.G.world === 'ar' ? 0 : SOFT.motes[S.q];
  const t = S.time, cx = S.cam[0], cy = S.cam[1], cz = S.cam[2];
  for (let i = 0; i < count; i++) {
    const m = i * 6, ember = false, ph = MOTE[m + 3];
    const x = cx + wrapC(MOTE[m] * BOXW + t * 0.2 + Math.sin(t * 0.33 + ph) * 0.4 - cx, BOXW);
    const z = cz + wrapC(MOTE[m + 2] * BOXW + t * 0.09 + Math.cos(t * 0.27 + ph * 1.7) * 0.4 - cz, BOXW);
    const yy = MOTE[m + 1] * BOXH + t * (ember ? 0.3 : 0.035) + Math.sin(t * 0.5 + ph * 2.3) * 0.12;
    const y = 0.25 + (yy - BOXH * Math.floor(yy / BOXH));
    const dx = x - cx, dy = y - cy, dz = z - cz, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const edge = smooth(BOXW * 0.5, BOXW * 0.36, Math.max(Math.abs(dx), Math.abs(dz))) * smooth(0, 0.6, y - 0.25) * smooth(BOXH, BOXH - 1.2, y - 0.25);
    const a = edge * smooth(0.7, 2.4, dist) * (0.55 + 0.45 * Math.sin(t * (ember ? 5 : 1.3) + ph * 9)) * (ember ? 0.9 : 0.05);      // dust in the air of a photographed place: hardly there, never white dots on its sky
    if (a < 0.01) continue;
    const size = (ember ? 0.045 : 0.03) * (0.5 + MOTE[m + 4]);
    n = put(out, n, x, y, z, 0, 0, 0, 0, 0, size, size, 1, ember ? 0.9 : 0.4, SPR.dot, false, ember ? MOTE_EMBER : MOTE_DUST, 1, a);
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Bus events
// ---------------------------------------------------------------------------------------------------------------
/** Display colour of a player relative to me (SPEC 2). */
function colourOf(p) {
  if (!p) return HOSTILE_C;
  if (own(BOSS_C, p.boss)) return BOSS_C[p.boss];
  if (p.team) return TEAM_C[p.team] || HOSTILE_C;
  return p.foe ? HOSTILE_C : FRIEND_C;
}
const HOSTILE_C = rgb(HOSTILE.int), FRIEND_C = rgb(FRIENDLY.int), TEAM_C = { 1: rgb(TEAM[1].int), 2: rgb(TEAM[2].int) };
const BOSS_C = {}, BOSS_K = {}, PERK_C = {};                // Last Stand (SPEC 13): a boss and an upgrade keep their own colour; BOSS_K = a boss's size
for (const b of BOSSES) { BOSS_C[b.id] = rgb(b.tint); BOSS_K[b.id] = clamp(+b.size || 1.8, 1, 3); }
for (const id of Object.keys(PERKS)) PERK_C[id] = rgb(PERKS[id].tint);
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

/** Where my own bolts start: the viewmodel muzzle, else just below-right of the eye. */
function myMuzzle(e, out) {
  const R = S.R, me = S.G.self;
  if (typeof R.muzzle === 'function') {
    try {
      const v = R.muzzle(V1) || V1;
      R.world.worldToLocal(v);
      out[0] = v.x; out[1] = v.y; out[2] = v.z;
      if (out[0] === out[0] && Math.hypot(out[0] - e.o[0], out[1] - e.o[1], out[2] - e.o[2]) < 3) return;
    } catch (err) { /* fall through */ }
  }
  let fx = e.d[0], fy = e.d[1], fz = e.d[2], ads = 0;
  if (me && typeof me.yaw === 'number') {
    const yw = me.yaw * DEG, pt = me.pitch * DEG, cp = Math.cos(pt);
    fx = Math.sin(yw) * cp; fy = Math.sin(pt); fz = -Math.cos(yw) * cp; ads = sat(me.ads || 0);
  }
  const hl = Math.hypot(fx, fz) || 1, rx = -fz / hl, rz = fx / hl;          // right, horizontal
  const ux = -fx * fy / hl, uy = hl, uz = -fz * fy / hl;                     // up, perpendicular to forward
  const side = 0.17 * (1 - ads), down = 0.13 - 0.07 * ads;
  out[0] = e.o[0] + fx * 0.6 + rx * side - ux * down;
  out[1] = e.o[1] + fy * 0.6 - uy * down;
  out[2] = e.o[2] + fz * 0.6 + rz * side - uz * down;
}
/** Where another shooter's bolts start: the muzzle Actors drew, else about 0.4 m ahead of their eye, lowered to the gun at 1.4 m. */
function gunOf(e, out) {
  if (e.sure !== undefined) { out[0] = e.o[0]; out[1] = e.o[1]; out[2] = e.o[2]; return; }      // a friend: the phone in his hands (whereis.js)
  const actors = S.ctx.mods && S.ctx.mods.Actors;
  if (actors && typeof actors.muzzle === 'function') {
    try {
      if (actors.muzzle(e.by, V1) && Math.hypot(V1.x - e.o[0], V1.y - e.o[1], V1.z - e.o[2]) < 2.5) { out[0] = V1.x; out[1] = V1.y; out[2] = V1.z; return; }
    } catch (err) { /* fall through */ }
  }
  const p = S.G.players.get(e.by), hl = Math.hypot(e.d[0], e.d[2]) || 1, fx = e.d[0] / hl, fz = e.d[2] / hl;
  const bx = p && p.rx !== undefined ? p.rx : e.o[0], bz = p && p.rz !== undefined ? p.rz : e.o[2];
  const eye = p ? Math.min(e.o[1], EYE) : e.o[1];
  out[0] = bx + fx * 0.4 - fz * 0.13; out[1] = eye - 0.22 + e.d[1] * 0.4; out[2] = bz + fz * 0.4 + fx * 0.13;
}

/** The colour of this shot: the shooter's beam (mine from the profile, others from their player record). */
function beamColor(e) {
  const G = S.G, p = e.mine ? G.profile : G.players && G.players.get(e.by), t = p && p.beam ? BEAM_TINT[p.beam] : null;
  if (!t) return TINT[e.w] || TINT.pulse;
  if (t !== CYCLE) return t;
  const who = e.mine ? 'me' : e.by;                         // 'me': the viewmodel walks the same hues for its muzzle flash
  let i = cycleAt.get(who) | 0;
  if (!e.pellet) { i = (i + 1) % CYCLE.length; cycleAt.set(who, i); }      // the pellets of one pull share its hue
  return CYCLE[i];
}
function onShot(e) {
  if (!S.ready || !e || !vec3of(e.o, A) || !vec3of(e.d, D)) return;
  const G = S.G, look = TRACER[e.w] || TRACER.pulse, c = beamColor(e);
  let hit = e.hit, len = +e.len || 0, kind = hit ? hit.kind : '', nx = 0, ny = 1, nz = 0;
  let ex = A[0] + D[0] * len, ey = A[1] + D[1] * len, ez = A[2] + D[2] * len;
  if (hit && vec3of(hit.p, B)) { ex = B[0]; ey = B[1]; ez = B[2]; }
  if (hit && vec3of(hit.n, B)) { nx = B[0]; ny = B[1]; nz = B[2]; } else if (kind === 'world') { if (ey < 0.08) { nx = nz = 0; ny = 1; } else { nx = -D[0]; ny = -D[1]; nz = -D[2]; } }
  if (!hit && !e.mine && G.world === 'sim' && !S.ar) {       // others' misses: never draw a bolt through a box
    const h = S.Arena.ray('sim', A[0], A[1], A[2], D[0], D[1], D[2], Math.max(len, 1) + 0.3);
    if (h.kind !== 'none') { len = h.t; ex = A[0] + D[0] * len; ey = A[1] + D[1] * len; ez = A[2] + D[2] * len; kind = 'world'; nx = h.nx; ny = h.ny; nz = h.nz; }
  }
  // a friend (SPEC 13.24): nobody knows where he is: nothing is drawn. Worked out only: his tracer and its light, and no flame in empty air as long as the camera could show him there
  const friend = e.sure !== undefined, pose = G.pose, near = !friend || e.sure === SEEN || pose.vision !== 'on' || pose.blind === true; if (friend && !e.sure) return;
  if (e.mine) myMuzzle(e, B); else gunOf(e, B);
  const sx = B[0], sy = B[1], sz = B[2];
  let dx = ex - sx, dy = ey - sy, dz = ez - sz;
  const L = Math.hypot(dx, dy, dz);
  if (L > 1e-3) { dx /= L; dy /= L; dz /= L; } else { dx = D[0]; dy = D[1]; dz = D[2]; }
  if (e.mine && !e.pellet && look.flash !== 0) pulseLight(sx + dx * 0.4, sy + dy * 0.4 + 0.1, sz + dz * 0.4, FIRE, 1.1 * (look.flash || 1), 6, 0.05);      // on the walls and people round me; the hands have their own
  const bright = !friend || (!e.pellet && brightNow(e.by));
  if (!e.mine && !e.pellet && look.flash !== 0 && bright) pulseLight(sx + dx * 0.3, sy + 0.1, sz + dz * 0.3, FIRE, 1.2 * (look.flash || 1), 6, 0.05);
  if (S.q > 0 && !e.mine && !e.pellet && WEAPONS[e.w]) casing(e, sx, sy, sz, dx, dy, dz);
  if (friend && near && bright && look.flash !== 0) softLight(e.w, sx, sy, sz);
  if (!e.mine && !e.pellet && near) { muzzleFlash(e.w, sx, sy, sz, dx, dy, dz, FLASH_SIZE[S.q], bright); if (S.q > 0) heatUp(e.by, e.w, sx, sy, sz); }
  const bought = Array.isArray(c) && (CYCLE.includes(c) || Object.values(BEAM_TINT).includes(c)), every = bought ? Math.min(2, look.every) : look.every;
  if (L > 1.2 && (S.shots = (S.shots + 1) % 5040) % every === 0) addTracer(look, bought ? c : AMBER, sx, sy, sz, dx, dy, dz, L, !!e.mine);
  const delay = L > 1.2 ? Math.min(L / look.speed, 0.45) : 0, k = look.hit;
  if (kind === 'player') {
    if (drawnBody(hit.id)) splashPlayer(ex, ey, ez, dx, dy, dz, c, hit.zone === 'head', delay, k);
    if (e.mine && hit.id != null) rememberHit(hit.id, ex, ey, ez);
  } else if (kind === 'turret') {
    metalSparks(ex, ey, ez, dx, dy, dz, c, k, delay);
    if (e.mine && hit.id != null) rememberHit(hit.id, ex, ey, ez);
  } else if (hit && hit.bare) return;                         // somebody may stand there (SPEC 18.2): nothing at all
  else if (kind === 'world') impactWorld(ex, ey, ez, nx, ny, nz, dx, dy, dz, c, k, delay, !!(hit && hit.real), !!(hit && hit.soft));
  else if (L > 1.2 && (e.mine || S.q > 0)) fizzle(ex, ey, ez, L, c, k, delay);
}
/** A friend's round went past me, as their camera saw it (SPEC 6.1.3): the bolt of this shot (the last one drawn, if it drew one) passes where the whistle is, and not where GPS put it. In held fire that shows no bolt just now: one of its own, three a second. */
let pastAt = -9;
function onNear(e) {
  if (!S.ready || !e || !vec3of(e.d, D) || !S.G.self) return;
  const me = S.G.self, last = trN ? TRC[trN - 1] : null, own = last && !last.mine && last.age === 0 ? last : null; if (!own && S.time - pastAt < 0.33) return; pastAt = S.time;
  let sx = me.x - D[0] * e.far, sy = EYE - 0.2, sz = me.z - D[2] * e.far; if (vec3of(e.o, A)) { sx = A[0]; sy = A[1]; sz = A[2]; }      // where they shoot from: the phone in their hand, or the gun that is drawn if that lies there
  if (own) { const ax = own.x - me.x, az = own.z - me.z, far = Math.hypot(ax, az); if (far > 0.8 && -(ax * D[0] + az * D[2]) > far * 0.77) { sx = own.x; sy = own.y; sz = own.z; } }
  const dx = e.x - sx, dy = EYE - 0.1 - sy, dz = e.z - sz, L = Math.hypot(dx, dy, dz) || 1;
  if (own) { own.x = sx; own.y = sy; own.z = sz; own.dx = dx / L; own.dy = dy / L; own.dz = dz / L; own.len = L; } else addTracer(TRACER[e.w] || TRACER.pulse, AMBER, sx, sy, sz, dx / L, dy / L, dz / L, L, false);      // it ends beside me, where it leaves my sight: a slow frame shows it too
}
/** A look has shown that nobody stands where a shot of mine went in a moment ago (SPEC 18.2): its hole and its dust now, a little smaller. */
function onMark(e) {
  if (!S.ready || !e || !vec3of(e.p, A) || !vec3of(e.n, B) || !vec3of(e.d, D)) return;
  impactWorld(A[0], A[1], A[2], B[0], B[1], B[2], D[0], D[1], D[2], AMBER, 0.7 * (TRACER[e.w] || TRACER.pulse).hit, 0, true, !!e.soft);
}
/** Is whoever was hit something this game draws (a rig, a body on the range)? In the real world a real person is the
 *  person in the camera picture: nothing is ever drawn on them where a shot lands or when they are tagged out - the
 *  Hud's X and the number are all there is (SPEC 13.20). */
function drawnBody(id) {
  if (!S.ar) return true;
  const p = id == null ? undefined : S.G.players.get(id);
  return !!p && p.bot > 0;
}
/** The first beat (SPEC 13.20), all that is ever drawn at the dot on a real person: a breath of pale dust and a few short sparks, gone in 0.15 s. Nothing red, nothing dark, no mark. Held fire shares one burst of
 *  sparks (never more than three a second) over thin dust that hangs on until two or three more rounds have come, fast weapon or slow, so that it does not blink. "Reduce motion": dust that stands still, no sparks. */
const BEAT = { life: 0.15, near: 0.16, far: 0.5, wide: 0.08, gap: 0.36 };      // seconds; metres at least and at most, and metres for every metre away: a little wider than the dot, which would hide less; seconds from burst to burst
let beatAt = -9, shotOn = -9;
function onMaybe(e) {
  if (!S.ready || !e || stopped()) return;
  const c = S.R.camera.position, dx = e.x - c.x, dy = e.y - c.y, dz = e.z - c.z, d = Math.hypot(dx, dy, dz) || 1, m = clamp(BEAT.wide * d, BEAT.near, BEAT.far), calm = S.calm, since = S.time - shotOn, on = since < BEAT.gap, s = P.smoke, sd = s.d; shotOn = S.time;
  const o = emit(s, rng() < 0.5 ? PUFF : PUFF2, RAMP.smoke, e.x, e.y, e.z, on ? BEAT.life + 2.4 * since : BEAT.life, calm ? m : m * 0.45, m); tint(sd, o, ROOMDUST); sd[o + ALPHA] = on ? 0.15 : 0.7; sd[o + ROT] = rnd(-3, 3); sd[o + GROW] = 2;
  if (calm || S.time - beatAt < BEAT.gap) return; beatAt = S.time;
  sparks(P.glow, 3 + Math.round(2 * (e.k || 0)), RAMP.flash, e.x, e.y, e.z, -dx / d, -dy / d + 0.3, -dz / d, 1.1, m * 4, m * 9, 0.06, 0.12, 0.011, HOT, 0.9, 0, 4, 0);
}
/** Real world: does a real person other than me stand within 1.5 m of this spot? (A turret's event names a place, not a player.) */
function personAt(x, z) {
  if (!S.ar) return false;
  for (const p of S.G.players.values()) {
    if (p.bot > 0 || p.isMe || p.alive === false) continue;
    const dx = (p.rx !== undefined ? p.rx : p.x) - x, dz = (p.rz !== undefined ? p.rz : p.z) - z;
    if (dx * dx + dz * dz < 2.25) return true;
  }
  return false;
}
function rememberHit(id, x, y, z) {
  let h = lastHit.get(id);
  if (!h) { h = [0, 0, 0, 0]; lastHit.set(id, h); }
  h[0] = x; h[1] = y; h[2] = z; h[3] = S.time;
}
/** The blade landing on something this game draws: sparks where it went in. Never on a real person. */
function onSwing(e) {
  if (!S.ready || !e || !e.hit || !vec3of(e.hit.p, B) || (e.hit.kind === 'player' && !drawnBody(e.hit.id))) return;
  const me = S.G.self, p = e.mine || !S.G.players ? me : S.G.players.get(e.by), yw = ((p && (p.yaw || 0)) || 0) * DEG, dx = Math.sin(yw), dz = -Math.cos(yw), c = TINT.edge || TINT.pulse;
  if (e.hit.kind === 'player') { splashPlayer(B[0], B[1], B[2], dx, 0, dz, c, e.hit.zone === 'head', 0, e.heavy ? 1.2 : 0.8); if (e.mine && e.hit.id != null) rememberHit(e.hit.id, B[0], B[1], B[2]); }
  else metalSparks(B[0], B[1], B[2], dx, 0, dz, c, e.heavy ? 1 : 0.7, 0);
}
function onHitConfirm(e) {
  if (!S.ready || !e || e.to == null) return;
  if (countEvent(seenH, seenD, e.to)) addNumber(e.to, +e.dmg || 0, !!e.head || e.zone === 'head', !!e.kill);
  else upgradeNumber(e.to, !!e.head || e.zone === 'head', !!e.kill);
}
function onDamage(e) {
  if (!S.ready || !e || !e.mine || e.to == null || e.me) return;
  if (countEvent(seenD, seenH, e.to)) addNumber(e.to, +e.amt > 0 ? +e.amt : +e.absorbed || 0, e.zone === 'head', false);
}
function upgradeNumber(id, head, kill) {
  let best = null;
  for (let i = 0; i < NUM_MAX; i++) { const m = NUMS[i]; if (m.on && m.id === id && (!best || m.t0 > best.t0)) best = m; }
  if (!best || S.time - best.t0 > 0.5) return;
  if (kill && !best.kill) { best.kill = true; best.follow = false; best.pop = 0.02; best.life = Math.max(best.life, best.age + 0.9); }
  if (head) best.head = true;
}
function onKill(e) {
  if (!S.ready || !e || e.to == null) return;
  const p = S.G.players.get(e.to), me = S.G.self;
  if (e.mine) upgradeNumber(e.to, !!e.head, true);
  if (!p) { if (e.me && me) killBurst(me.x, me.z, FRIEND_C, true); return; }
  if (p.perk) return;                                       // an upgrade target is taken, not tagged out (SPEC 13.4)
  if (!e.me && !drawnBody(e.to)) return;                    // a real person in the camera picture: no burst on them
  const x = p.rx !== undefined ? p.rx : p.x, z = p.rz !== undefined ? p.rz : p.z, boss = !e.me && own(BOSS_C, p.boss);
  if (boss) bossBurst(x, z, BOSS_C[p.boss], BOSS_K[p.boss]); else killBurst(x, z, colourOf(p), !!e.me);
}
const PEND = [null, null, null, null], PD = new Float64Array(1);      // offered targets not in my state yet, and how long to keep looking
/** Dust under every pending target that has arrived; true while some are still missing. */
function offerPending() {
  const ps = S.G.players;
  let left = false;
  for (let i = 0; i < PEND.length; i++) {
    const id = PEND[i], p = id === null ? undefined : ps.get(id);
    if (id === null) continue;
    if (!p) { left = true; continue; }
    PEND[i] = null;
    if (own(PERK_C, p.perk)) perkSet(p.rx !== undefined ? p.rx : p.x, p.rz !== undefined ? p.rz : p.z);
  }
  return left;
}
/** Upgrades (SPEC 13.4): {op: 'offer', ids} -> dust where each target is set down; {op: 'take', id, at} -> it is knocked apart. */
function onPerk(e) {
  if (!S.ready || !e) return;
  if (e.op === 'take') { if (own(PERK_C, e.id) && vec3of(e.at, A)) perkBurst(A[0], clamp(A[1], 0.3, 3), A[2], PERK_C[e.id]); return; }
  if (e.op !== 'offer' || !Array.isArray(e.ids)) return;
  for (let i = 0; i < PEND.length; i++) PEND[i] = i < e.ids.length && typeof e.ids[i] === 'string' ? e.ids[i] : null;
  PD[0] = offerPending() ? S.time + 0.6 : 0;
}
function onSpawn(e) {
  if (!S.ready || !e || typeof e.x !== 'number') return;
  const p = S.G.players.get(e.id);
  if (p && p.perk) return;                                  // an upgrade target is set down (see onPerk)
  if (!e.me && p && own(BOSS_C, p.boss)) { bossArrive(e.x, e.z, BOSS_K[p.boss]); return; }
  if (!e.me && (!p || drawnBody(e.id))) arrive(e.x, e.z);      // somebody real walks back in: nothing stirs the ground
}
function onDrop(e) {
  if (!S.ready || !e || typeof e.x !== 'number') return;
  if (e.op === 'pick') pickedUp(e.x, e.z);
  else if (e.op === 'land') dustRing(e.x, e.z, S.q > 0 ? 8 : 5, 3.4, 0.8, 0.46);
}
function onBoom(e) {
  if (!S.ready || !e || !vec3of(e.p, A)) return;
  explode(e.kind, A[0], Math.max(0, A[1]), A[2], +e.r || 0);
}
/** Props draws the turret's flash and bolt (SPEC 6.11); Fx adds the splash on whoever it hits and the last sparks. */
function onTurret(e) {
  if (!S.ready || !e) return;
  const G = S.G, ts = (G.ents && G.ents.turrets) || [];
  let t = null;
  for (let i = 0; i < ts.length; i++) if (ts[i].id === e.id) t = ts[i];
  if (!t) return;
  if (e.op === 'fire' && e.hit) {
    let ok = vec3of(typeof e.to === 'string' ? null : e.to, B);
    if (!ok) { const p = G.players.get(e.to); if (p) { B[0] = p.rx !== undefined ? p.rx : p.x; B[1] = 1.1; B[2] = p.rz !== undefined ? p.rz : p.z; ok = true; } }
    if (!ok || (typeof e.to === 'string' ? !drawnBody(e.to) : personAt(B[0], B[2]))) return;
    let dx = B[0] - t.x, dy = B[1] - TURRET_GUN_Y, dz = B[2] - t.z;
    const L = Math.hypot(dx, dy, dz); if (L < 0.5) return;
    dx /= L; dy /= L; dz /= L;
    splashPlayer(B[0] - dx * 0.25, B[1] - dy * 0.25, B[2] - dz * 0.25, dx, dy, dz, t.team ? TEAM_C[t.team] || TINT.turret : TINT.turret, false, L / TURRET_SPEED, 0.7);
  } else if (e.op === 'expire') {
    sparks(P.glow, many(8), RAMP.spark, t.x, 0.8, t.z, 0, 1, 0, 1.1, 2, 7, 0.4, 1.1, 0.04, HOT, 1, 0, 11, 0.4);
  }
}
function clearAll() {
  P.decal.n = P.smoke.n = P.glow.n = 0; trN = 0; S.cases.clear();
  for (let i = 0; i < HOTS.length; i++) { HOTS[i].id = null; HOTS[i].heat = 0; HOTS[i].at = -9; }
  for (let i = 0; i < NUM_MAX; i++) NUMS[i].on = false;
  lastHit.clear(); seenH.clear(); seenD.clear(); litAt.clear();
  PEND.fill(null); PD[0] = 0;
  S.lightPeak = 0; S.light.intensity = 0;
  S.count = S.digits = 0; S.inst.instanceCount = 0; S.numInst.instanceCount = 0; S.mesh.visible = S.numMesh.visible = false;
}

// ---------------------------------------------------------------------------------------------------------------
// Setup + frame
// ---------------------------------------------------------------------------------------------------------------
function quadGeometry(THREE, buffer, names) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  names.forEach((name, i) => geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
  geo.instanceCount = 0;
  return geo;
}
/** The sheet's two pictures (colour, density) put together into one texture; empty until they are decoded. */
function sheetTexture(THREE) {
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat); tex.needsUpdate = true;
  if (typeof document === 'undefined') return tex;
  const pics = [SHEET_COLOR, SHEET_ALPHA].map((src) => { const im = new Image(); im.onload = join; im.src = src; return im; });
  function join() {
    if (!pics.every((p) => p.complete && p.naturalWidth)) return;
    const n = pics[0].naturalWidth, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(pics[0], 0, 0); const a = g.getImageData(0, 0, n, n); g.drawImage(pics[1], 0, 0); const b = g.getImageData(0, 0, n, n).data;
    for (let i = 3; i < b.length; i += 4) a.data[i] = b[i - 3];
    tex.image = { data: new Uint8Array(a.data.buffer), width: n, height: n };
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  }
  return tex;
}
function buildMeshes(THREE, R) {
  const blend = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };
  S.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(INST_MAX * INST), INST, 1);
  S.buf.setUsage(THREE.DynamicDrawUsage);
  S.inst = quadGeometry(THREE, S.buf, ['iPos', 'iAxis', 'iSize', 'iUv', 'iColor']);
  S.mat = new THREE.ShaderMaterial({ ...blend, vertexShader: VERT, fragmentShader: FRAG, fog: true, depthTest: true,
    uniforms: { uMap: { value: ATLAS.tex }, uView: { value: new THREE.Vector2(844, 390) }, uOcc: { value: new THREE.Vector2(0, 0.3) }, uLit: { value: new THREE.Vector3(1, 1, 1) }, uSheet: { value: sheetTexture(THREE) }, uSunV: { value: new THREE.Vector3(0, 1, 0) }, uAmb: { value: new THREE.Vector3(1, 1, 1) }, uSunC: { value: new THREE.Vector3(0, 0, 0) },
      fogColor: { value: new THREE.Color(0) }, fogNear: { value: 1 }, fogFar: { value: 1000 }, fogDensity: { value: 0.0001 } } });
  S.mesh = new THREE.Mesh(S.inst, S.mat);
  S.numBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(DIGITS_MAX * 16), 16, 1);
  S.numBuf.setUsage(THREE.DynamicDrawUsage);
  S.numInst = quadGeometry(THREE, S.numBuf, ['nPos', 'nOff', 'nUv', 'nColor']);
  S.numMat = new THREE.ShaderMaterial({ ...blend, vertexShader: NUM_VERT, fragmentShader: NUM_FRAG, depthTest: false,
    uniforms: { uMap: { value: buildGlyphs(THREE) }, uView: S.mat.uniforms.uView, uStyle: { value: new THREE.Vector3(0.85, 0.5, 0.1) } } });
  S.numMesh = new THREE.Mesh(S.numInst, S.numMat);
  // Draw order among the transparent batches: after Props' ground decals and sprites, before Actors' shield bubbles and
  // nameplates (smoke must never paint over a nameplate); damage numbers last of all.
  for (const [m, order, name] of [[S.mesh, 8, 'fx-particles'], [S.numMesh, 40, 'fx-numbers']]) {
    m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false; m.name = name; m.visible = false;
    R.world.add(m);
  }
  S.light = new THREE.PointLight(0xffb070, 0, 30, 2);
  S.light.name = 'fx-light'; S.light.visible = S.q >= 1;
  R.world.add(S.light);
}

function syncEnv() {
  const R = S.R, G = S.G, View = S.View;
  S.q = clamp(R.quality == null ? 2 : R.quality | 0, 0, 2); S.calm = calmer();
  S.ar = !!R.isAR; S.phys = S.ar || G.world !== 'sim' ? S.roomPhys : S.yardPhys;
  P.decal.soft = SOFT.decal[S.q]; P.smoke.soft = SOFT.smoke[S.q]; P.glow.soft = SOFT.glow[S.q];
  if (R.camera) {
    V1.setFromMatrixPosition(R.camera.matrixWorld); R.world.worldToLocal(V1);
    S.cam[0] = V1.x; S.cam[1] = V1.y; S.cam[2] = V1.z;
  } else if (G.self) { S.cam[0] = G.self.x; S.cam[1] = EYE; S.cam[2] = G.self.z; }
  S.mat.uniforms.uView.value.set(Math.max(1, View.w), Math.max(1, View.h));
  // The room's light (Engine.camLight, real world only): what is not light itself takes its tint and the root of its
  // level (smoke in a dark room is dim, not black); light covers more of a bright picture and less of a dark one.
  const cl = S.ar ? R.camLight : null, lv = cl && cl.level > 0 ? +cl.level : 1, lk = S.lit = Math.sqrt(lv);
  S.mat.uniforms.uLit.value.set(lk * (cl && cl.r > 0 ? +cl.r : 1), lk * (cl && cl.g > 0 ? +cl.g : 1), lk * (cl && cl.b > 0 ? +cl.b : 1));
  S.mat.uniforms.uOcc.value.set(S.ar ? clamp(0.45 + 0.3 * lv, 0.5, 0.95) : 0, S.ar ? 0.5 : 0.3);
  // what lights smoke, dust, marks and chips: the sun of the range (as bright as where I stand), or the room
  const u = S.mat.uniforms, KY = S.ctx.mods && S.ctx.mods.Engine && S.ctx.mods.Engine.KEYS, sd = KY ? KY[S.ar ? 'ar' : 'sim'] : null;
  if (sd && R.camera) { V1.set(sd[0], sd[1], sd[2]).transformDirection(R.camera.matrixWorldInverse); u.uSunV.value.copy(V1); }
  if (S.ar) { const l = tintShare(u.uLit.value.toArray(HUE), 0.45, HUE); u.uAmb.value.fromArray(l).multiplyScalar(0.62); u.uSunC.value.fromArray(l).multiplyScalar(0.36); }      // the picture's mean hue is half the hue of its things (warm wood): grey dust in all of it was orange before a grey wall
  else { u.uAmb.value.set(0.42, 0.47, 0.55); u.uSunC.value.set(0.66, 0.60, 0.50); }
  const cu = S.cases.uniforms; cu.uSunV.value.copy(u.uSunV.value); cu.uAmb.value.copy(u.uAmb.value); cu.uSunC.value.copy(u.uSunC.value); if (R.camera) cu.uUpV.value.set(0, 1, 0).transformDirection(R.camera.matrixWorldInverse);
  S.numMat.uniforms.uStyle.value.set(S.ar ? 1 : 0.9, S.ar ? 0.85 : 0.5, S.ar ? 0.03 : 0.1);
}

export const Fx = {
  init(ctx, R) {
    if (S.ready || !ctx || !R || !R.world || typeof THREE === 'undefined') return;
    S.ctx = ctx; S.R = R; S.G = ctx.G; S.View = ctx.View; S.Arena = ctx.Arena;
    RNG[0] = S.G.test ? 0x51ab7e : (Date.now() ^ 0x51ab7e) >>> 0;
    V1 = new THREE.Vector3();
    bakeRamps();
    ATLAS = buildAtlas(THREE);
    P.decal = makePool(CAP.decal, false); P.smoke = makePool(CAP.smoke, true); P.glow = makePool(CAP.glow, false);
    for (let i = 0; i < TRACER_MAX; i++) TRC.push({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, len: 0, head: 0, age: 0, speed: 0, bolt: 0, trail: 0, wake: 0, core: 0, halo: 0, glow: 0, k: 1, dim: 1, mine: false, bare: false, c: WHITE });
    for (let i = 0; i < NUM_MAX; i++) NUMS.push({ on: false, id: null, val: 0, head: false, kill: false, t0: 0, age: 0, pop: 0, life: 1, lift: 0, shown: 0, x: 0, y: 0, z: 0, jx: 0, kind: 0, k: 1, follow: false, h: 0, h0: 0, rise: 0, top: 0, side: -1 });
    const mr = makeRng(0x0d057);
    for (let i = 0; i < MOTE.length; i++) MOTE[i] = mr();
    S.q = clamp(R.quality == null ? 2 : R.quality | 0, 0, 2);
    buildMeshes(THREE, R);
    const yard = S.Arena.ARENA; S.roomPhys = makePhysics([], null, realRoom); S.yardPhys = yard ? makePhysics(yard.boxes, yard) : S.roomPhys; S.phys = S.roomPhys;
    S.cases = makeWorldCases(THREE, R.world);
    const bus = ctx.bus;
    bus.on('shot', onShot); bus.on('maybe', onMaybe); bus.on('mark', onMark); bus.on('near', onNear); bus.on('swing', onSwing); bus.on('hitconfirm', onHitConfirm); bus.on('damage', onDamage); bus.on('kill', onKill);
    bus.on('spawn', onSpawn); bus.on('drop', onDrop); bus.on('boom', onBoom); bus.on('turret', onTurret); bus.on('perk', onPerk);
    bus.on('phase', (e) => { if (e && (e.to === 'countdown' || e.to === 'home' || e.to === 'lobby')) clearAll(); });
    S.ready = true;
  },

  update(dt, now) {
    if (!S.ready) return;
    const G = S.G, frozen = stopped(), sdt = frozen ? 0 : Math.min(dt, LONGEST);
    syncEnv();
    if (seenH.size) seenH.clear();                            // Map.clear() allocates a fresh table even when empty
    if (seenD.size) seenD.clear();
    if (frozen && S.frame > 0) return;                        // a paused practice match stands still, flicker and all
    S.dt = sdt; S.time += sdt; S.frame++;
    if (PD[0] > 0 && (!offerPending() || S.time > PD[0])) PD[0] = 0;
    stepHeat();
    if (S.cases.busy) { S.cases.step[0] = sdt; S.cases.update(S.phys, S.q); }
    stepPool(P.decal); stepPool(P.smoke); stepPool(P.glow);
    const out = S.buf.array;
    let n = writePool(P.decal, out, 0);
    n = writePool(P.smoke, out, n);
    n = writeAmbient(out, n);
    n = writePool(P.glow, out, n);
    n = stepTracers(out, n);
    S.count = n;
    S.inst.instanceCount = n; S.mesh.visible = n > 0;
    if (n > 0) { S.buf.updateRange.offset = 0; S.buf.updateRange.count = n * INST; S.buf.needsUpdate = true; }
    writeNumbers();
    stepLight();
  },

  wisp,
  /** Remove every live effect (also done automatically when a match starts). */
  clear() { if (S.ready) clearAll(); },
  /** Counters for tests and budget checks. */
  stats() {
    return S.ready ? { instances: S.count, digits: S.digits, decals: P.decal.n, smoke: P.smoke.n, glow: P.glow.n, tracers: trN, cases: S.cases.count,
      drawCalls: (S.mesh.visible ? 1 : 0) + (S.numMesh.visible ? 1 : 0) + (S.cases.count ? 1 : 0), triangles: (S.count + S.digits) * 2 + S.cases.count * S.cases.triangles, quality: S.q, ar: S.ar } : null;
  },
  _debug: { TRACER, TRC, tracers: () => trN, nums: () => NUMS, ownStreak, OWN_T, caseKind, flashOf, FLASH_LIFE, S, P, SPR, atlas: () => ATLAS, rect: () => RECT, AW, AH, F: { PX, PY, PZ, AGE, S0, S1, TR, TG, TBL, SPRITE, STRIDE } },
};
