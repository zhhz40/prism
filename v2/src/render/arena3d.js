// Prism Tag v2 — the training range: "Salt Quay", a walled yard at an old harbour, in the sun. Our own place.
// It stands on the exact collision rectangle of core/arena.js. Shapes, surfaces and light come from range-pack.js
// (window.PT_RANGE, made in Blender: see tools/range/README in the pilot's notes): one mesh a surface, light baked into
// two pictures (sun with its shadows; sky and bounce light with a wear mask in alpha), so a phone draws it with one
// small shader and about a dozen draw calls. Until the pack is there (or if it never comes) four plain walls stand in.
import { ARENA } from '../core/arena.js';

let T = null, R = null, CTX = null;
const PACK = 'range-pack.js', LIGHT = 1.62;             // LIGHT: baked light (sky light = 1/pi on white) -> scene light
const A = { group: null, plain: null, pack: null, asked: 0, state: 'none', quality: -1, mats: {}, meshes: {}, tex: {}, shade: null, sun: [-0.42, 0.743, 0.52], tris: 0, bytes: 0, buildMs: 0, proxy: null, sky: null, U: null };
const YW = ARENA.w, YD = ARENA.d;

// ------------------------------------------------------------------ shaders ----
const VS = `
attribute vec2 uv2;
attribute vec3 tint;
varying vec2 vUv, vLm;
varying vec3 vTint, vN, vW;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  vUv = uv * UVK; vLm = uv2; vTint = tint * tint * 2.0;
  vec3 objectNormal = normalize(normal), transformedNormal = normalMatrix * objectNormal;
  vN = objectNormal;
  vec4 worldPosition = vec4(position * POSK, 1.0);
  vW = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
  #include <shadowmap_vertex>
}`;
const FS = `
uniform sampler2D map, tSun, tInd;
uniform vec3 uSun, uSunC, uHaze, uEye;
uniform float uLight;
varying vec2 vUv, vLm;
varying vec3 vTint, vN, vW;
#ifdef LAYER
uniform sampler2D map2;
#endif
#ifdef NORMAL
uniform sampler2D tNormal;
#endif
#ifdef GLASS
uniform sampler2D tSky;
#endif
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
vec3 lin(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
void main() {
  #ifdef CUT
  vec4 a4 = texture2D(map, vUv, -0.6);
  float cut = (a4.a - 0.42) / max(fwidth(a4.a), 0.001) + 0.5;
  if (cut < 0.35) discard;
  vec3 a = lin(a4.rgb) * vec3(1.42, 1.36, 1.2);
  #else
  vec3 a = lin(texture2D(map, vUv, -0.35).rgb);
  #endif
  vec4 ind4 = texture2D(tInd, vLm);
  vec3 ind = ind4.rgb * ind4.rgb * INDK;
  float sun = texture2D(tSun, vLm).g; sun = sun * sun * (SUNK / 0.85);
  float grey = dot(a, vec3(0.3, 0.6, 0.1));
  a *= vTint;
  vec3 N = vN, G = vN;
  #ifndef CUT
  #ifdef NORMAL
  {
    vec3 q0 = dFdx(vW), q1 = dFdy(vW); vec2 s0 = dFdx(vUv), s1 = dFdy(vUv);
    vec3 q1p = cross(q1, G), q0p = cross(G, q0);
    vec3 tg = q1p * s0.x + q0p * s1.x, bt = q1p * s0.y + q0p * s1.y;
    float k = inversesqrt(max(max(dot(tg, tg), dot(bt, bt)), 1e-12));
    vec3 n = texture2D(tNormal, vUv, -0.4).xyz * 2.0 - 1.0;
    N = normalize(tg * k * n.x + bt * k * n.y + G * n.z);
  }
  #endif
  #endif
  float gloss = GLOSS;
  #ifdef LAYER
  float m = ind4.a;
  #if LAYER == 1
  // sand and dust: fills the joints first, then the stones
  float g1 = texture2D(map2, vUv * 0.61).g, g2 = texture2D(map2, vUv.yx * 2.3).g;
  float k = clamp((m * 1.75 + (g1 - 0.74) * 2.2 - sqrt(grey) * 0.95) * 3.2, 0.0, 1.0) * 0.86;
  vec3 b = vec3(0.37, 0.29, 0.19) * (0.25 + 0.45 * g1 + 0.62 * g2);
  a = mix(a, b, k); gloss *= 1.0 - k; N = normalize(mix(N, G, k * 0.7));
  #else
  // plaster fallen off the rubble behind it
  float e = m + (sqrt(grey) - 0.72) * 1.3;
  float k = smoothstep(0.46, 0.54, e), rim = smoothstep(0.36, 0.48, e) * (1.0 - smoothstep(0.5, 0.62, e));
  vec3 b = lin(texture2D(map2, vUv * (3.0 / 2.2)).rgb) * vec3(1.12, 1.04, 0.94);
  a = mix(a, b, k) * (1.0 - 0.28 * rim); N = normalize(mix(N, G, k));
  #endif
  #endif
  #ifdef NORMAL
  #ifndef CUT
  float nl = dot(N, uSun), gl = max(dot(G, uSun), 0.0);
  sun *= clamp((nl + 0.02) / (gl + 0.06), 0.0, 1.8);
  ind *= 0.45 + 0.55 * dot(N, G);
  #endif
  #endif
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow ds = directionalLightShadows[0];
  float sh = receiveShadow ? getShadow(directionalShadowMap[0], ds.shadowMapSize, ds.shadowBias, ds.shadowRadius, vDirectionalShadowCoord[0]) : 1.0;
  sun *= sh; ind *= 0.86 + 0.14 * sh;
  #endif
  vec3 col = a * (ind + uSunC * sun);
  #if NUM_POINT_LIGHTS > 0
  // the one live lamp (Fx): a muzzle flash or a blast on the stones round it
  if (pointLights[0].color.r > 0.002) {
    vec3 pd = pointLights[0].position - (viewMatrix * vec4(vW, 1.0)).xyz; float pl = length(pd), pf = clamp(1.0 - pl / pointLights[0].distance, 0.0, 1.0);
    col += a * pointLights[0].color * (0.25 + 0.75 * max(dot((viewMatrix * vec4(N, 0.0)).xyz, pd / pl), 0.0)) * pf * pf * 0.55;
  }
  #endif
  vec3 V = uEye - vW; float dist = length(V); V /= dist;
  #ifdef NORMAL
  float nv = clamp(dot(N, V), 0.0, 1.0), fr = pow(1.0 - nv, 5.0);
  vec3 Hv = normalize(V + uSun);
  col += (uSunC * sun * pow(max(dot(N, Hv), 0.0), 26.0) * 1.1 + uHaze * fr * 0.55) * gloss * (0.3 + sqrt(grey));
  #ifdef GLASS
  float g = smoothstep(0.022, 0.008, grey);
  if (g > 0.01) {
    vec3 r = reflect(-V, normalize(mix(G, N, 0.5)) + 0.02 * sin(vW.zxy * vec3(3.1, 2.3, 2.7)));
    vec2 suv = vec2(atan(r.z, r.x) * 0.15915494 + 0.5, (degrees(asin(clamp(r.y, -1.0, 1.0))) + 3.75) / 93.75);
    vec3 sk = texture2D(tSky, suv, -8.0).rgb; sk *= sk * 2.6;
    if (r.y < 0.0) sk = a * 0.0 + vec3(0.16, 0.13, 0.10);
    col += sk * g * (0.07 + 0.9 * pow(1.0 - clamp(dot(G, V), 0.0, 1.0), 4.0)) * (0.35 + 0.65 * min(1.0, dot(ind, vec3(1.4))));
  }
  #endif
  #endif
  col = mix(uHaze, col, exp(-dist * 0.0013));
  gl_FragColor = vec4(col * uLight, 1.0);
  #ifdef CUT
  gl_FragColor.a = clamp(cut, 0.0, 1.0);
  #endif
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;
const SKY_VS = `
varying vec3 vDir;
void main() { vDir = position; vec4 p = projectionMatrix * vec4((viewMatrix * vec4(position, 0.0)).xyz, 1.0); gl_Position = p.xyww; }`;
const SKY_FS = `
uniform sampler2D tSky; uniform float uLight, uGround;
varying vec3 vDir;
#include <common>
void main() {
  vec3 d = normalize(vDir);
  vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, (degrees(asin(clamp(d.y, -1.0, 1.0))) + 3.75) / 93.75);
  vec3 c = texture2D(tSky, uv).rgb; c *= c * 2.6;
  vec3 sd = SUNDIR; float s = max(dot(d, sd), 0.0);
  c += vec3(1.0, 0.86, 0.66) * (pow(s, 40.0) * 0.35 + pow(s, 900.0) * 6.0);
  if (uGround > 0.0) c = mix(c + vec3(1.0, 0.9, 0.75) * smoothstep(0.9975, 0.9985, s) * 60.0, vec3(0.30, 0.25, 0.185), smoothstep(0.015, -0.03, d.y));
  gl_FragColor = vec4(c * uLight, 1.0);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;

// ------------------------------------------------------------------ stand-in ----
/** Four walls and a floor in the colours of the place, lit by the Engine's lamps: shown until the pack is there. */
function buildPlain() {
  const g = new T.Group(), add = (w, h, d, x, y, z, c) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshLambertMaterial({ color: c })); m.position.set(x, y, z); m.receiveShadow = true; g.add(m);
  };
  add(YW + 60, 0.2, YD + 60, 0, -0.1, 0, 0x9a8a72);
  for (const s of [-1, 1]) { add(YW + 1, ARENA.wallH, 0.5, 0, ARENA.wallH / 2, s * (YD / 2 + 0.25), 0xc9b594); add(0.5, ARENA.wallH, YD + 1, s * (YW / 2 + 0.25), ARENA.wallH / 2, 0, 0xd2c3a6); }
  return g;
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
function bytes(b64) { const s = atob(b64), n = s.length, a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = s.charCodeAt(i); return a; }
function decode(p) {
  A.state = 'decoding';
  const names = Object.keys(p.i), left = { n: names.length }, pics = {};
  const done = () => { if (--left.n) return; try { build(p, pics); A.state = 'ready'; } catch (err) { A.state = 'missing'; console.error('[Arena3D] range pack', err); } if (window.PT_RANGE) window.PT_RANGE = null; };
  for (const n of names) {
    const im = new Image(); im.onload = () => { pics[n] = im; done(); }; im.onerror = done;
    im.src = 'data:image/webp;base64,' + p.i[n];
  }
}
function texture(im, o) {
  if (!im) return null;
  const t = new T.Texture(im); t.wrapS = t.wrapT = o && o.clamp ? T.ClampToEdgeWrapping : T.RepeatWrapping;
  t.encoding = T.LinearEncoding;                                     // the shader does its own decoding
  if (o && o.flat) { t.generateMipmaps = false; t.minFilter = T.LinearFilter; }
  t.anisotropy = o && o.aniso ? Math.min(R.chip === 'low' ? 2 : R.chip === 'mid' ? 4 : 8, R.renderer.capabilities.getMaxAnisotropy()) : 1;
  t.needsUpdate = true; return t;
}
const LOOK = {     // surface -> picture, normals, second layer, gloss
  paving: { n: 1, layer: 1, gloss: 0.42 }, setts: { n: 1, layer: 1, gloss: 0.5 }, plaster: { n: 1, layer: 2, map2: 'rubble', gloss: 0.05 },
  rubble: { gloss: 0.05 }, ashlar: { n: 1, gloss: 0.12 }, roof: { gloss: 0.05 }, planks: { gloss: 0.08 }, atlas: { n: 1, gloss: 0.25, glass: 1 }, leaves: { cut: 1, gloss: 0 },
};
function material(name, q) {
  const L = LOOK[name], X = A.tex, m = A.pack, d = { POSK: m.pr.toFixed(1), UVK: (32767 / m.mesh[name].uk).toFixed(6), INDK: m.im.toFixed(3), SUNK: m.sk.toFixed(4), GLOSS: L.gloss.toFixed(3) };
  if (L.layer) d.LAYER = L.layer;
  if (L.cut) d.CUT = 1;
  if (q > 0 && L.n) d.NORMAL = 1;
  if (q > 0 && L.glass) d.GLASS = 1;
  const u = T.UniformsUtils.merge([T.UniformsLib.lights, {}]);
  Object.assign(u, A.U, { map: { value: X[name] }, map2: { value: L.map2 ? X[L.map2] : X.plaster }, tNormal: { value: X[name + '_n'] || null } });
  const M = new T.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS, defines: d, lights: true, fog: false, side: L.cut ? T.DoubleSide : T.FrontSide });
  M.extensions.derivatives = true; if (L.cut) M.alphaToCoverage = true;
  return M;
}
function build(p, pics) {
  const t0 = performance.now(), m = A.pack = p.m, raw = bytes(p.b), X = A.tex, buf = raw.buffer;
  for (const n of Object.keys(pics)) X[n] = texture(pics[n], { clamp: n === 'sun' || n === 'ind' || n === 'leaves', flat: n === 'sun' || n === 'ind' || n === 'sky', aniso: n === 'paving' || n === 'setts' || n === 'plaster' || n === 'paving_n' || n === 'setts_n' });
  X.sky.wrapT = T.ClampToEdgeWrapping; A.sun = m.sun;
  A.U = {
    tSun: { value: X.sun }, tInd: { value: X.ind }, tSky: { value: X.sky }, uSun: { value: new T.Vector3(...m.sun) }, uSunC: { value: new T.Vector3(1.1, 1.0, 0.86) },
    uHaze: { value: new T.Vector3(0.36, 0.44, 0.56) }, uEye: { value: new T.Vector3() }, uLight: { value: LIGHT },
  };
  const g = new T.Group(); g.name = 'yard'; g.matrixAutoUpdate = false; A.tris = 0;
  const box = new T.Sphere(new T.Vector3(0, 0, 0), 2);
  for (const n of Object.keys(m.mesh)) {
    const o = m.mesh[n], geo = new T.BufferGeometry(), at = (name, Ty, off, k, pad) => {
      // three-part attributes are padded to four: chips want them on whole words
      const src = new Ty(buf, off, o.nv * k); let a = src, size = k;
      if (pad) { a = new Ty(o.nv * 4); size = 4; for (let i = 0; i < o.nv; i++) for (let j = 0; j < 3; j++) a[i * 4 + j] = src[i * 3 + j]; }
      geo.setAttribute(name, new T.BufferAttribute(a, size, true));
    };
    const pal = (name, Ty, off, table) => {                          // few different normals and tints: a byte points into a table
      const ix = new Uint8Array(buf, off, o.nv), tb = new Ty(buf, table), a = new Ty(o.nv * 4);
      for (let i = 0; i < o.nv; i++) for (let j = 0; j < 3; j++) a[i * 4 + j] = tb[ix[i] * 3 + j];
      geo.setAttribute(name, new T.BufferAttribute(a, 4, true));
    };
    at('position', Int16Array, o.p, 3, true); pal('normal', Int8Array, o.n, o.np); pal('tint', Uint8Array, o.t, o.tp); at('uv', Int16Array, o.uv, 2); at('uv2', Uint16Array, o.lm, 2);
    geo.setIndex(new T.BufferAttribute(new (o.nv < 65536 ? Uint16Array : Uint32Array)(buf, o.i, o.ni), 1));
    geo.boundingSphere = box; A.tris += o.ni / 3;
    const M = new T.Mesh(geo, null); M.name = 'yard-' + n; M.frustumCulled = false; M.matrixAutoUpdate = false; M.receiveShadow = true; M.renderOrder = n === 'paving' || n === 'setts' ? 6 : n === 'leaves' ? 7 : 5;
    A.meshes[n] = M; g.add(M);
  }
  // what stands between the sun and the yard, as a few boxes in the live shadow map: figures in the shade are in the shade
  const v = []; const quad = (a, b, c, d) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const b of m.occ) {
    if (b.length === 9) { v.push(...b); continue; }
    const [x0, y0, z0, x1, y1, z1] = b;
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]); quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
  }
  const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  const pm = new T.Mesh(pg, new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: T.DoubleSide })); pm.castShadow = true; pm.name = 'yard-shade'; pm.visible = false; A.proxy = pm; g.add(pm);
  A.shade = new Uint8Array(buf, m.shade, 128 * 88);
  const sg = new T.SphereGeometry(10, 32, 16), sm = (env) => new T.ShaderMaterial({ uniforms: { tSky: A.U.tSky, uLight: { value: LIGHT }, uGround: { value: env } }, vertexShader: SKY_VS, fragmentShader: SKY_FS, defines: { SUNDIR: 'vec3(' + m.sun.map((s) => s.toFixed(4)).join(',') + ')' }, side: T.BackSide, depthWrite: false });
  A.sky = new T.Mesh(sg, sm(0)); A.sky.frustumCulled = false; A.sky.renderOrder = 1000; A.sky.name = 'yard-sky'; g.add(A.sky);
  const es = new T.Mesh(sg, sm(1)); es.frustumCulled = false; const env = new T.Scene(); env.add(es);
  applyQuality(R.quality, true);
  if (A.group) { R.world.remove(A.group); }
  A.group = g; R.world.add(g); g.visible = !R.isAR;
  const E = CTX.mods && CTX.mods.Engine; if (E && E.setRange) E.setRange({ env, sun: m.sun, light: LIGHT, sunC: [1.1, 1.0, 0.86], sk: m.sk });
  A.buildMs = Math.round(performance.now() - t0);
}
function applyQuality(q, first) {
  A.quality = q;
  for (const n of Object.keys(A.meshes)) { const k = n + (q > 0 ? 1 : 0); A.meshes[n].material = A.mats[k] || (A.mats[k] = material(n, q)); }
  if (first && A.proxy) A.proxy.castShadow = true;
}

export const Arena3D = {
  init(ctx, Rin) {
    CTX = ctx; R = Rin;
    if (!R || !R.THREE) return;
    T = R.THREE;
    A.group = buildPlain(); A.group.name = 'yard'; A.group.visible = !R.isAR; R.world.add(A.group);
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
    if (A.state !== 'ready') return;
    if (R.quality !== A.quality) applyQuality(R.quality);
    if (show) { A.U.uEye.value.copy(R.camera.position); A.proxy.visible = R.quality > 1; }
  },
  /** Share of the sun that reaches (x, y, z) in the yard, 0 shade .. 1 sun, from the baked light on the floor. */
  sunAt(x, z, y = 1.2) {
    const d = A.shade; if (!d) return 1;
    const s = A.sun, k = y / s[1], fx = Math.min(126.999, Math.max(0, (x - s[0] * k + YW / 2) * 2 - 0.5)), fz = Math.min(86.999, Math.max(0, (z - s[2] * k + YD / 2) * 2 - 0.5)), ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * 128 + ix;
    return ((d[i] * (1 - tx) + d[i + 1] * tx) * (1 - tz) + (d[i + 128] * (1 - tx) + d[i + 129] * tx) * tz) / 255;
  },
  /** Lamp light on the ground: there are no lamps in this yard. Kept for callers. */
  lightAt(x, z, out) { const o = out || [0, 0, 0]; o[0] = o[1] = o[2] = 0; return o; },
  get state() { return A.state; },
  info() { return { state: A.state, triangles: Math.round(A.tris), meshes: Object.keys(A.meshes).length, buildMs: A.buildMs }; },
};
