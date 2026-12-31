// Prism Tag v2 — the training yard: a real place, photographed. An empty asphalt lot of a driving school on a day of sun
// and cloud (one all-round photograph, CC0: polyhaven.com "Driving School" by Sergej Majboroda; tools/range/photo.py).
// The photograph is laid out as the place it shows: its ground on a flat ground, what stands round the lot on a wall
// where it stood, its sky all round at no distance. Inside the yard the ground is the lot's own asphalt, sharp: the
// photograph's slow tone from above (macro) times 12.8 m of its asphalt as grain (tile, micro). The yard stands on the
// exact collision rectangle of core/arena.js; a ball net on steel poles marks its edge. Nothing stands inside.
// The pictures come with range-pack.js (window.PT_RANGE); until they are there a plain grey ground stands in.
import { ARENA } from '../core/arena.js';

let T = null, R = null, CTX = null;
const PACK = 'range-pack.js';
const YW = ARENA.w / 2, YD = ARENA.d / 2;
/** The place and its light (tools/range/photo.py measures them; the pack repeats them). Scene light: 1 = white paper. */
export const PLACE = {
  h: 1.5, c: [0, -6],                 // where the camera of the photograph stood: metres over the ground, and x, z in the yard
  kerb: 20.3,                         // metres north of it the asphalt ends at a kerb
  psi: -22.3, es: -2, e0: -4.5, e1: 18.5, gut: 8, half: 64, tile: 12.8, micro: 1.6, verge: 30,
  far: [42, 60, 85, 85, 46, 56, 85, 60],   // metres from there to the first thing that stands up, every 45 degrees from north
  sun: [-0.2014, 0.5354, 0.8203],     // towards the sun (north is -z)
  sunE: [1.6427, 1.5698, 1.2597],     // the sun on white paper that faces it
  skyE: [0.3818, 0.4858, 0.551],      // the sky on white paper that lies flat
  shade: [0.3027, 0.3663, 0.4496],    // what a shadow leaves of the light on the ground
  ground: [0.3128, 0.2773, 0.2051],   // the asphalt in the sun
};
const KEY_NOW = [1.86, 1.56, 1.161], HEMI_NOW = [0.165, 0.2075, 0.296];        // today's key lamp and hemisphere on the range (engine.js)
const NET = { h: 4, mesh: 0.1, twine: 0.003, sag: 0.1, poleH: 4.25, poleR: 0.045, out: 0.07, spansX: 8, spansZ: 6 };
const A = { group: null, plain: null, place: PLACE, asked: 0, state: 'none', quality: -1, mats: {}, tex: {}, ground: null, other: null, dome: null, tris: 0, buildMs: 0, light: null, U: null };

// ------------------------------------------------------------------ shapes ----
/** Distance from the camera of the photograph to the wall the far things are drawn on, towards bearing b (radians from north). */
function farAt(far, b) {
  const t = (((b / (Math.PI / 4)) % 8) + 8) % 8, i = Math.floor(t), u = t - i, s = u * u * (3 - 2 * u);
  return far[i] * (1 - s) + far[(i + 1) % 8] * s;
}
/** Everything the yard draws, as plain numbers (no three.js): the builder below and test/unit/yard.test.mjs read it.
 *  Each shape: { pos: [x, y, z, ...], idx: [...] } and what its shader needs. */
export function yardShapes(P = PLACE) {
  const N = 96, cx = P.c[0], cz = P.c[1];
  const ground = { pos: [cx, 0, cz], idx: [] }, dome = { pos: [], idx: [] }, RISE = [0, 7, 13, P.e1 + 0.7], K = RISE.length;
  for (let i = 0; i < N; i++) {
    const b = (i / N) * Math.PI * 2, r = farAt(P.far, b), x = cx + Math.sin(b) * r, z = cz - Math.cos(b) * r, j = (i + 1) % N;
    ground.pos.push(x, 0, z); ground.idx.push(0, 1 + j, 1 + i);
    // the wall the far things are drawn on stands as high as the ring of the picture; over it a lid for the sky
    for (let k = 0; k < K; k++) {
      dome.pos.push(x, k ? P.h + r * Math.tan((RISE[k] * Math.PI) / 180) : 0, z);
      if (k) { const a = i * K + k, c = j * K + k; dome.idx.push(a - 1, c - 1, a, c - 1, c, a); }
    }
    dome.idx.push(i * K + K - 1, j * K + K - 1, N * K);
  }
  dome.pos.push(cx, 400, cz);
  // the net: four sides on the yard's edge, hung from a wire that sags a little between the poles
  const net = { pos: [], uv: [], idx: [] }, poles = { pos: [], nor: [], idx: [], at: [] }, SEG = 6;
  const sides = [[-YW, YD, 1, 0, NET.spansX], [YW, YD, 0, -1, NET.spansZ], [YW, -YD, -1, 0, NET.spansX], [-YW, -YD, 0, 1, NET.spansZ]];
  let s0 = 0;
  for (const [x0, z0, dx, dz, spans] of sides) {
    const len = dx ? YW * 2 : YD * 2, n = spans * SEG, v0 = net.pos.length / 3;
    for (let k = 0; k <= n; k++) {
      const f = k / n, s = f * len, g = (k % SEG) / SEG, top = NET.h - NET.sag * 4 * g * (1 - g);
      net.pos.push(x0 + dx * s, 0.03, z0 + dz * s, x0 + dx * s, top, z0 + dz * s); net.uv.push(s0 + s, top - 0.03, s0 + s, 0);
      if (k < n) { const a = v0 + k * 2; net.idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); }
    }
    s0 += len;
  }
  // the poles stand just outside the net
  for (let i = 0; i <= NET.spansX; i++) for (const s of [-1, 1]) poles.at.push([-YW + (i * 2 * YW) / NET.spansX + (i === 0 ? -NET.out : i === NET.spansX ? NET.out : 0), s * (YD + NET.out)]);
  for (let j = 1; j < NET.spansZ; j++) for (const s of [-1, 1]) poles.at.push([s * (YW + NET.out), -YD + (j * 2 * YD) / NET.spansZ]);
  poles.col = [];
  poles.at.forEach(([px, pz], n) => {
    const v0 = poles.pos.length / 3, r = NET.poleR, K = 8, Y = [0, 0.28, NET.poleH], tone = 0.92 + 0.16 * (((n * 7919) % 13) / 12);
    for (let k = 0; k < K; k++) {
      const a = (k / K) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k1 = (k + 1) % K;
      for (let y = 0; y < 3; y++) { poles.pos.push(px + c * r, Y[y], pz + s * r); poles.nor.push(c, 0, s); poles.col.push(...(y ? [tone, tone, tone] : [0.5 * tone, 0.43 * tone, 0.36 * tone])); }   // dirt and rust at the foot
      poles.pos.push(px + c * r, NET.poleH, pz + s * r); poles.nor.push(0, 1, 0); poles.col.push(tone, tone, tone);
      const a0 = v0 + k * 4, a1 = v0 + k1 * 4;
      for (let y = 0; y < 2; y++) poles.idx.push(a0 + y, a0 + y + 1, a1 + y, a1 + y, a0 + y + 1, a1 + y + 1);
      poles.idx.push(v0 + K * 4, a1 + 3, a0 + 3);
    }
    poles.pos.push(px, NET.poleH, pz); poles.nor.push(0, 1, 0); poles.col.push(tone, tone, tone);
  });
  return { ground, dome, net, poles };
}

// ------------------------------------------------------------------ shaders ----
const f1 = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
/** The photograph. The picture holds the whole sky (top half) and, twice as sharp, the ring round the horizon in two rows.
 *  The ring is cut out along the tops of trees and roofs (alpha) and its light is kept times alpha; light is kept as
 *  t = sqrt(L / (L + 1)). The slopes are handed over by hand: no seam where the rows meet or the picture wraps. */
const PANO = `
uniform sampler2D tPano;
vec3 light(vec3 t) { vec3 s = t * t; return s / max(1.0 - s, vec3(0.004)); }
vec4 panoTap(vec2 uv, vec2 gx, vec2 gy) {
  #ifdef TEXTURE_LOD_EXT
  return texture2DGradEXT(tPano, uv, gx, gy);
  #else
  return texture2D(tPano, uv);
  #endif
}
// a direction d (unit; dx, dy: its change over one pixel) -> turns from the picture's left edge, degrees up, and their slopes
void aim(vec3 d, vec3 dx, vec3 dy, out vec2 be, out vec2 gx, out vec2 gy) {
  float h2 = max(d.x * d.x + d.z * d.z, 0.0025), hl = sqrt(h2); vec2 k = vec2(0.15915494 / h2, 57.29578 / hl);
  be = vec2(atan(d.x, -d.z) * 0.15915494 - PSI, degrees(atan(d.y, hl)));
  gx = vec2(d.x * dx.z - d.z * dx.x, dx.y) * k; gy = vec2(d.x * dy.z - d.z * dy.x, dy.y) * k;
}
/** What stands round the horizon, and the ground: light times alpha, and alpha. */
vec4 ring(vec3 d, vec3 dx, vec3 dy) {
  vec2 be, gx, gy; aim(d, dx, dy, be, gx, gy);
  float u = fract(be.x) * 2.0, band = floor(u), f = u - band, wide = 4096.0 - 2.0 * GUT, high = 512.0 - 2.0 * GUT;
  vec2 uv = vec2((GUT + f * wide) / 4096.0, 1.0 - (1024.0 + band * 512.0 + GUT + clamp((E1 - be.y) / (E1 - E0), 0.0, 1.0) * high) / 2048.0);
  vec2 s = vec2(2.0 * wide / 4096.0, high / 2048.0 / (E1 - E0));
  vec4 t = panoTap(uv, gx * s, gy * s);
  return vec4(light(t.rgb), t.a) * step(be.y, E1);
}
/** The sky, also behind what stands before it. */
vec3 sky(vec3 d, vec3 dx, vec3 dy) {
  vec2 be, gx, gy; aim(d, dx, dy, be, gx, gy);
  vec2 s = vec2(1.0, 1016.0 / 2048.0 / (90.0 - ES));
  return light(panoTap(vec2(be.x, 1.0 - (90.0 - max(be.y, ES)) / (90.0 - ES) * (1016.0 / 2048.0)), gx * s, gy * s).rgb);
}`;
const VS = `
varying vec3 vW;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  vec3 objectNormal = vec3(0.0, 1.0, 0.0), transformedNormal = normalMatrix * objectNormal;
  vec4 worldPosition = vec4(position, 1.0);
  vW = position;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
  #include <shadowmap_vertex>
}`;
// The ground (remarks inside a shader ship with the page, so they stand here):
// - tMacro times tTile is the lot's asphalt from above, sharp. tMicro holds only what is finer than the tile: a few metres
//   off its small levels are flat, and it is gone by itself.
// - Beyond the kerb in the north, and (quality 1 up) a few metres outside the net elsewhere, it is the photograph itself (ring).
//   But that was taken low over the ground, 20 m off and more: where the eye is much nearer to it than the lens was
//   (thin < 1), its dots would be streaks, and the ground is its tone and a grain: north of the kerb a rough one without the
//   asphalt's cracks. Far out all round, the photograph.
// - fenceLit: of two sides that face each other only one can throw its shadow on a place: the one towards the sun, or, outside
//   the yard on the shadow's side, the other (there the first would have to be 28 m high). So two sides are asked, not four, and none where the sun comes in over both (h).
const GROUND_FS = `
uniform sampler2D tMacro, tTile;
#ifdef MICRO
uniform sampler2D tMicro;
#endif
uniform vec3 uC, uShade;
uniform float uGain;
varying vec3 vW;
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
${PANO}
// a tap inside an "if": the slopes are handed over, or the picture's level is anybody's guess along the edge
vec3 tapG(sampler2D t, vec2 uv, vec2 gx, vec2 gy) {
  #ifdef TEXTURE_LOD_EXT
  return texture2DGradEXT(t, uv, gx, gy).rgb;
  #else
  return texture2D(t, uv).rgb;
  #endif
}
// The fence's own shadow. Follow the sun back from the ground to one side of the fence: t metres along, it is met at
// height t * SUN.y and at "a" along the side. A pole there leaves a line, the net a thin veil.
float sideShadow(float t, float a, float fw, float span, float half_, float turn, float veil) {
  float h = t * SUN.y, pen = max(t * 0.0093, 0.004) + fw * turn, k = floor(a / span + 0.5) * span, q = abs(a - k) * turn;
  float pole = clamp((POLE_R - q) / pen + 0.5, 0.0, 1.0) * min(1.0, 2.0 * POLE_R / pen) * step(h, POLE_H) * step(abs(k), half_ + 0.2);
  float net = veil * clamp((NET_H - h) * 6.0, 0.0, 1.0) * step(abs(a), half_);
  return step(0.0, t) * max(pole, net);
}
float fenceLit(vec2 p) {
  vec2 s = sign(SUN.xz), e = vec2(YW, YD) * s; e = mix(e, -e, step(vec2(YW, YD), -p * s));
  vec2 t = (e - p) / SUN.xz, a = p.yx + t * SUN.zx, fw = fwidth(p.yx - p * SUN.zx / SUN.xz), turn = abs(SUN.xz) / length(SUN.xz);
  vec2 h = abs(2.0 * t * SUN.y - POLE_H);
  if (min(h.x, h.y) > POLE_H) return 1.0;
  return 1.0 - max(sideShadow(t.y, a.y, fw.y, SPAN_X, YW, turn.y, VEIL_Z), sideShadow(t.x, a.x, fw.x, SPAN_Z, YD, turn.x, VEIL_X));
}
void main() {
  vec2 p = vW.xz;
  vec3 d = vW - uC; float lens = length(d); d /= lens;
  vec3 ddx = dFdx(d), ddy = dFdy(d);
  float dist = length(cameraPosition - vW), kerb = smoothstep(-0.15, 0.2, KERB_Z - p.y), edge = max(abs(p.x) - YW, abs(p.y) - YD), foot = 1.0;
  #ifdef VERGE
  float thin = smoothstep(0.5, 0.8, dist / lens);
  #else
  float thin = 1.0;
  #endif
  float far = kerb;
  #ifdef MICRO
  far = max(far, smoothstep(8.0, 11.0, edge));
  #endif
  far = max(far * thin, smoothstep(HALF - 9.0, HALF - 2.0, max(abs(p.x), abs(p.y))));
  vec3 base = light(texture2D(tMacro, vec2(p.x, -p.y) * MACRO_K + 0.5).rgb);
  if (far > 0.0) base = mix(base, ring(d, ddx, ddy).rgb, far);
  vec2 tuv = vec2(p.x - uC.x, uC.z - p.y) * TILE_K + 0.5, gx = dFdx(tuv), gy = dFdy(tuv);
  vec3 grain = texture2D(tTile, tuv, -0.35).rgb * 2.0;
  #ifdef MICRO
  grain *= texture2D(tMicro, tuv * MICRO_K, -0.3).rgb * 2.0;
  #endif
  if (kerb > 0.0) {
    vec3 rough = vec3(1.0);
    #ifdef VERGE
    if (thin < 1.0) {
      #ifdef MICRO
      rough = tapG(tMicro, tuv * (MICRO_K * 0.41), gx * (MICRO_K * 0.41), gy * (MICRO_K * 0.41)) * tapG(tMicro, tuv.yx * (MICRO_K * 0.11), gx.yx * (MICRO_K * 0.11), gy.yx * (MICRO_K * 0.11)) * 4.0;
      #else
      rough = tapG(tTile, tuv * 2.9, gx * 2.9, gy * 2.9) * 2.0;
      #endif
    }
    #endif
    grain = mix(grain, rough, kerb);
  }
  base *= mix(grain, vec3(1.0), far);
  float lit = fenceLit(p);
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow ds = directionalLightShadows[0];
  lit *= receiveShadow ? getShadow(directionalShadowMap[0], ds.shadowMapSize, ds.shadowBias, ds.shadowRadius, vDirectionalShadowCoord[0]) : 1.0;
  #endif
  // where a pole stands on the ground
  if (abs(edge) < 0.3) {
    vec2 px = vec2(p.x - clamp(floor(p.x / SPAN_X + 0.5) * SPAN_X, -YW, YW), abs(p.y) - YD - POLE_OUT), pz = vec2(abs(p.x) - YW - POLE_OUT, p.y - floor(p.y / SPAN_Z + 0.5) * SPAN_Z);
    foot = smoothstep(POLE_R * 0.8, POLE_R + 0.13, min(length(px), length(pz)));
  }
  vec3 col = base * mix(uShade, vec3(1.0), lit) * (0.5 + 0.5 * foot);
  #if NUM_POINT_LIGHTS > 0
  // the one live lamp (Fx): a muzzle flash or a blast on the ground round it
  if (pointLights[0].color.r > 0.002) {
    vec3 pd = pointLights[0].position - (viewMatrix * vec4(vW, 1.0)).xyz; float pl = length(pd), pf = clamp(1.0 - pl / pointLights[0].distance, 0.0, 1.0);
    col += base * 0.76 * pointLights[0].color * (0.25 + 0.75 * max(dot((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, pd / pl), 0.0)) * pf * pf * 0.55;
  }
  #endif
  gl_FragColor = vec4(col * uGain, 1.0);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;
// The far things and the sky. What stands round the lot is drawn on a wall where it stands, so it stays there when you
// walk; behind it and above it the sky is looked up by the direction you look in: it is at no distance and never moves.
const DOME_VS = `
varying vec3 vW;
void main() { vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`;
const DOME_FS = `
uniform vec3 uC;
uniform float uGain;
varying vec3 vW;
#include <common>
${PANO}
void main() {
  vec3 dA = normalize(vW - uC), dV = normalize(vW - cameraPosition), ax = dFdx(dA), ay = dFdy(dA), vx = dFdx(dV), vy = dFdy(dV);
  vec4 c = dA.y < TOP_SIN ? ring(dA, ax, ay) : vec4(0.0);
  if (c.a < 0.996) c.rgb += (1.0 - c.a) * sky(dV, vx, vy);
  gl_FragColor = vec4(c.rgb * uGain, 1.0);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;
// The same picture all round for the reflections (Engine.setRange): the photograph, and its asphalt below.
const ENV_VS = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const ENV_FS = `
uniform vec3 uGround;
varying vec3 vDir;
#include <common>
${PANO}
void main() {
  vec3 d = normalize(vDir), sx = normalize(cross(d, vec3(0.03, 1.0, 0.0))) * 0.012, sy = cross(d, sx);
  vec4 c = ring(d, sx, sy); c.rgb += (1.0 - c.a) * sky(d, sx, sy);
  gl_FragColor = vec4(mix(c.rgb, uGround, smoothstep(-0.05, -0.075, d.y)), 1.0);
  #include <encodings_fragment>
}`;
const NET_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// A net is thin: near, its twine is drawn; far, only how much of the view it covers is left (no shimmer in between).
const NET_FS = `
uniform vec3 uTwine, uWire;
varying vec2 vUv;
#include <common>
float line(float q, float t, float w) { return clamp((t + 0.5 * w - q) / w, 0.0, min(1.0, 2.0 * t / w)); }
void main() {
  vec2 m = vUv + 0.018 * vec2(sin(vUv.y * 1.9 + vUv.x * 0.7), sin(vUv.x * 1.3 + vUv.y * 0.4));   // it does not hang dead straight
  vec2 c = m / MESH, w = max(fwidth(c), vec2(1e-4)), q = abs(fract(c - 0.5) - 0.5);
  float ax = mix(line(q.x, TWINE, w.x), 2.0 * TWINE, smoothstep(0.5, 1.0, w.x)), ay = mix(line(q.y, TWINE, w.y), 2.0 * TWINE, smoothstep(0.5, 1.0, w.y));
  float wire = line(vUv.y, 0.005, max(fwidth(vUv.y), 1e-4)), a = max(1.0 - (1.0 - ax) * (1.0 - ay), wire);
  gl_FragColor = vec4(mix(uTwine, uWire, wire), a);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;
function defines(P) {
  const s = P.sun, hz = Math.hypot(s[0], s[2]), tw = NET.twine / NET.mesh;       // a net's shadow: its twine as the sun sees it
  const veil = (n) => tw / (Math.abs(n) / Math.hypot(n, s[1])) + tw / (Math.abs(n) / hz);
  return {
    PSI: (P.psi / 360).toFixed(6), ES: f1(P.es), E0: f1(P.e0), E1: f1(P.e1), GUT: f1(P.gut), YW: f1(YW), YD: f1(YD), KERB_Z: f1(P.c[1] - P.kerb), HALF: f1(P.half), TOP_SIN: Math.sin(((P.e1 + 0.2) * Math.PI) / 180).toFixed(4),
    MACRO_K: (0.5 / P.half).toFixed(6), TILE_K: (1 / P.tile).toFixed(6), MICRO_K: f1(P.tile / P.micro), SUN: 'vec3(' + s.map((v) => v.toFixed(4)).join(',') + ')',
    SPAN_X: (2 * YW / NET.spansX).toFixed(4), SPAN_Z: (2 * YD / NET.spansZ).toFixed(4), POLE_R: f1(NET.poleR), POLE_H: f1(NET.poleH), POLE_OUT: f1(NET.out), NET_H: f1(NET.h - NET.sag * 0.5),
    VEIL_Z: veil(s[2]).toFixed(3), VEIL_X: Math.min(0.4, veil(s[0])).toFixed(3), MESH: f1(NET.mesh), TWINE: (tw / 2).toFixed(4),
    ...(P.verge > 0 ? { VERGE: f1(P.verge) } : {}),
  };
}

// ------------------------------------------------------------------ the fence, and the stand-in ----
function geometry(o) {
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(o.pos, 3));
  if (o.uv) g.setAttribute('uv', new T.Float32BufferAttribute(o.uv, 2));
  if (o.nor) g.setAttribute('normal', new T.Float32BufferAttribute(o.nor, 3));
  if (o.col) g.setAttribute('color', new T.Float32BufferAttribute(o.col, 3));
  g.setIndex(o.idx); A.tris += o.idx.length / 3; return g;
}
/** The fence, and a plain ground lit by the Engine's lamps: this much is shown until the pack is there. */
function buildYard() {
  const g = new T.Group(), S = yardShapes(A.place), P = A.place;
  const plain = new T.Mesh(new T.CircleGeometry(170, 24), new T.MeshLambertMaterial({ color: new T.Color(0.21, 0.185, 0.14) }));
  plain.rotation.x = -Math.PI / 2; plain.receiveShadow = true; plain.name = 'yard-plain'; A.plain = plain; g.add(plain);
  const k = 0.45 * (P.sunE[1] * 0.5 + P.skyE[1]);                           // light on twine and wire, more or less
  const nm = new T.ShaderMaterial({ uniforms: { uTwine: { value: new T.Vector3(0.05 * k, 0.085 * k, 0.06 * k) }, uWire: { value: new T.Vector3(0.3 * k, 0.3 * k, 0.31 * k) } }, vertexShader: NET_VS, fragmentShader: NET_FS, defines: defines(P), side: T.DoubleSide, transparent: true, depthWrite: false });
  nm.extensions.derivatives = true;
  const net = new T.Mesh(geometry(S.net), nm); net.name = 'yard-net'; net.renderOrder = -10; net.frustumCulled = false; g.add(net);
  const poles = new T.Mesh(geometry(S.poles), new T.MeshStandardMaterial({ color: new T.Color(0.25, 0.26, 0.265), metalness: 0.35, roughness: 0.7, vertexColors: true })); poles.name = 'yard-poles'; poles.frustumCulled = false; g.add(poles);
  g.name = 'yard'; return g;
}

// ------------------------------------------------------------------ the pack ----
function askPack() {
  if (A.state !== 'none' || typeof document === 'undefined') return;
  A.state = 'asked'; A.asked = performance.now();
  if (window.PT_RANGE) { decode(window.PT_RANGE); return; }
  const s = document.createElement('script'); s.src = PACK; s.async = true;
  s.onload = () => { if (window.PT_RANGE) decode(window.PT_RANGE); else A.state = 'missing'; };
  s.onerror = () => { A.state = 'missing'; };
  document.head.appendChild(s);
}
function decode(p) {
  A.state = 'decoding';
  const names = Object.keys(p.i), left = { n: names.length }, pics = {};
  const done = () => { if (--left.n) return; try { build(p, pics); A.state = 'ready'; } catch (err) { A.state = 'missing'; console.error('[Arena3D] range pack', err); } if (window.PT_RANGE) window.PT_RANGE = null; };
  for (const n of names) {
    const im = new Image(); im.onload = () => { pics[n] = im; done(); }; im.onerror = done;
    im.src = 'data:image/webp;base64,' + p.i[n];
  }
}
/** A weak chip gets the big pictures at half size: a quarter of the memory. */
function fit(im, most) {
  const cap = Math.min(most, R.renderer.capabilities.maxTextureSize || most);
  if (im.width <= cap) return im;
  const k = cap / im.width, c = document.createElement('canvas'); c.width = cap; c.height = Math.round(im.height * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c;
}
function texture(im, o) {
  const t = new T.Texture(im); t.wrapS = o.clampS ? T.ClampToEdgeWrapping : T.RepeatWrapping; t.wrapT = o.clampT ? T.ClampToEdgeWrapping : T.RepeatWrapping;
  t.encoding = T.LinearEncoding;                                     // the shader does its own decoding
  t.anisotropy = Math.min(o.aniso ? (R.chip === 'low' ? 2 : R.chip === 'mid' ? 4 : 8) : 1, R.renderer.capabilities.getMaxAnisotropy());
  t.needsUpdate = true; return t;
}
function build(p, pics) {
  const t0 = performance.now(), P = A.place = Object.assign({}, PLACE, p.m), X = A.tex, low = R.chip === 'low', D = defines(P);
  for (const n of ['pano', 'macro', 'tile', 'micro']) if (!pics[n]) throw new Error('no picture ' + n);
  X.pano = texture(fit(pics.pano, low ? 2048 : 4096), { clampT: 1, aniso: 1 }); X.macro = texture(pics.macro, { clampS: 1, clampT: 1 });
  X.tile = texture(fit(pics.tile, low ? 1024 : 2048), { aniso: 1 }); X.micro = texture(pics.micro, { aniso: 1 });
  A.U = { tPano: { value: X.pano }, tMacro: { value: X.macro }, tTile: { value: X.tile }, tMicro: { value: X.micro }, uC: { value: new T.Vector3(P.c[0], P.h, P.c[1]) }, uShade: { value: new T.Vector3(...P.shade) }, uGain: { value: 1 }, uGround: { value: new T.Vector3(...P.ground) } };
  const S = yardShapes(P), g = A.group;
  const mat = (vs, fs, d, lights) => {
    const u = lights ? Object.assign(T.UniformsUtils.merge([T.UniformsLib.lights, {}]), A.U) : A.U;
    const M = new T.ShaderMaterial({ uniforms: u, vertexShader: vs, fragmentShader: fs, defines: Object.assign({}, D, d), lights: !!lights, fog: false });
    M.extensions.derivatives = true; M.extensions.shaderTextureLOD = true; return M;
  };
  A.mats = { g0: mat(VS, GROUND_FS, {}, true), g1: mat(VS, GROUND_FS, { MICRO: 1 }, true) };
  const ground = new T.Mesh(geometry(S.ground), A.mats.g0); ground.name = 'yard-ground'; ground.receiveShadow = true; ground.renderOrder = 6;
  const dm = mat(DOME_VS, DOME_FS, {}); dm.side = T.DoubleSide; dm.depthWrite = false;
  const dome = new T.Mesh(geometry(S.dome), dm); dome.name = 'yard-sky'; dome.renderOrder = 1000;
  const other = new T.Mesh(ground.geometry, A.mats.g1); other.name = 'yard-ground-step'; other.receiveShadow = true; other.visible = false; other.userData.spare = 1;      // the ground of the other steps of the ladder: never seen, its shader is ready before the match (warm.js)
  for (const m of [ground, dome, other]) { m.frustumCulled = false; m.matrixAutoUpdate = false; g.add(m); }
  A.other = other; A.ground = ground; A.dome = dome;
  if (A.plain) { g.remove(A.plain); A.plain.geometry.dispose(); A.plain.material.dispose(); A.plain = null; }
  applyQuality(R.quality);
  const em = mat(ENV_VS, ENV_FS, {}); em.side = T.BackSide; em.depthWrite = false;
  const es = new T.Mesh(new T.SphereGeometry(10, 32, 16), em); es.frustumCulled = false; const env = new T.Scene(); env.add(es);
  const E = CTX.mods && CTX.mods.Engine; if (E && E.setRange) E.setRange({ env, sun: P.sun, key: A.light.key, fill: A.light.fill });
  A.buildMs = Math.round(performance.now() - t0);
}
function applyQuality(q) { A.quality = q; if (A.ground) { A.ground.material = q > 0 ? A.mats.g1 : A.mats.g0; A.other.material = q > 0 ? A.mats.g0 : A.mats.g1; } }

export const Arena3D = {
  init(ctx, Rin) {
    CTX = ctx; R = Rin;
    if (!R || !R.THREE) return;
    T = R.THREE;
    const P = A.place, E = ctx.mods && ctx.mods.Engine;
    if (E && E.KEYS) for (let i = 0; i < 3; i++) E.KEYS.sim[i] = P.sun[i];            // the sun of the photograph lights and shadows the yard
    // The yard's own light, as shares of the Engine's usual key lamp and hemisphere there. The photograph (the reflections)
    // holds the whole sky, so with it the hemisphere has little left to add (fill); sky is the sky's light alone.
    // The Engine owns the lamps and R.roomLight: it gets these with the photograph (setRange) and everybody reads them there.
    A.light = { key: P.sunE.map((v, i) => v / KEY_NOW[i]), fill: [0.3, 0.3, 0.3], sky: P.skyE.map((v, i) => v / HEMI_NOW[i]) };
    A.tris = 0; A.group = buildYard(); A.group.visible = !R.isAR; R.world.add(A.group);
  },
  /** Ask for the range's pack now. By itself it is asked for once a match there is coming (lobby or later), never by the
   *  menus: they have a still of their own, and most matches are played in the real world. */
  load() { askPack(); },
  update(dt, now) {
    const E = CTX && CTX.mods && CTX.mods.Engine;
    if (E && E.updateCamera) E.updateCamera(dt, now);                         // every render module after this sees this frame's camera
    if (!A.group) return;
    const show = !R.isAR;
    if (A.group.visible !== show) A.group.visible = show;
    if (show && A.state === 'none' && CTX.G.phase !== 'home') askPack();
    if (A.state === 'ready' && R.quality !== A.quality) applyQuality(R.quality);
  },
  /** Share of the sun that reaches a place in the yard: the yard is an open lot, the sun is everywhere. Kept for callers. */
  sunAt() { return 1; },
  /** Lamp light on the ground: there are no lamps in this yard. Kept for callers. */
  lightAt(x, z, out) { const o = out || [0, 0, 0]; o[0] = o[1] = o[2] = 0; return o; },
  get state() { return A.state; },
  info() { return { state: A.state, triangles: Math.round(A.tris), meshes: A.group ? A.group.children.length : 0, buildMs: A.buildMs, light: A.light }; },
};
