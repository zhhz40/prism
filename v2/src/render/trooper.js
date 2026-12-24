// Prism Tag v2 - the armed figures: opponents, the five who lead them, and the players of the training yard. The model, its two
// pictures and the bind pose are in assets/trooper-pack.js (made by tools/trooper, loaded beside the page, see figuresDue in actors.js);
// until it is there Actors draws its stand-ins. This module owns the pack, the geometry (one set of vertices; every level,
// weapon and leader is only a list of triangles, so a figure is one draw call), the materials and the colours.
// render/troopmove.js moves the bones, render/actors.js says what happens to whom.
/* global THREE */
import { clamp } from '../core/util.js';
import { setBind, move, memory, stride, shapeOf, HOLD, BUILD, bones, count, pose, shot, shove, reload, reset, pickWay, breakPlate, B } from './troopmove.js';

const S = { state: 0, at: null, idx: null, sets: null, geo: new Map(), tex: [], err: '', ms: 0, onReady: [], tile: null };
export const LEVELS = 4;

// ------------------------------------------------------------------------------------------------ colours (linear)
// slot: 0 cloth, 1 webbing, 2 hard shell, 3 polymer, 4 leather (boots and gloves: dark, or they read as bare feet and hands), 5 lens, 6 team patch, 7 knit, 8 gun metal, 9 lamp, 10 gun furniture,
// 11 gun accent; 12 and 13 are the second colours of cloth and webbing
const DARK = [0.034, 0.034, 0.036], GUN = [0.066, 0.067, 0.071], FURN = [0.040, 0.041, 0.043], ACC = [0.30, 0.17, 0.060];
export const LOOKS = [
  { id: 'olive', a: [0.205, 0.184, 0.128], b: [0.098, 0.095, 0.068], gear: [0.150, 0.141, 0.106], gearB: [0.118, 0.112, 0.083], shell: [0.128, 0.126, 0.102], skin: [0.046, 0.038, 0.030], knit: [0.085, 0.085, 0.080] },
  { id: 'sand', a: [0.430, 0.344, 0.228], b: [0.262, 0.200, 0.130], gear: [0.310, 0.240, 0.156], gearB: [0.250, 0.195, 0.130], shell: [0.335, 0.270, 0.184], skin: [0.056, 0.043, 0.031], knit: [0.205, 0.170, 0.128] },
  { id: 'grey', a: [0.222, 0.229, 0.236], b: [0.108, 0.114, 0.120], gear: [0.126, 0.129, 0.136], gearB: [0.098, 0.102, 0.110], shell: [0.140, 0.145, 0.151], skin: [0.034, 0.034, 0.037], knit: [0.084, 0.084, 0.088] },
  { id: 'navy', a: [0.078, 0.099, 0.150], b: [0.044, 0.056, 0.085], gear: [0.080, 0.086, 0.103], gearB: [0.066, 0.072, 0.086], shell: [0.066, 0.074, 0.092], skin: [0.027, 0.027, 0.031], knit: [0.072, 0.077, 0.088] },
];
/** The five: their own cloth and armour, so nobody mistakes one for another across a room. */
export const BOSS_LOOKS = {
  anvil: { a: [0.095, 0.082, 0.078], b: [0.055, 0.047, 0.045], gear: [0.070, 0.062, 0.058], gearB: [0.055, 0.050, 0.047], shell: [0.128, 0.040, 0.031], skin: [0.032, 0.027, 0.024], knit: [0.045, 0.040, 0.038] },
  mauler: { a: [0.190, 0.155, 0.110], b: [0.110, 0.086, 0.060], gear: [0.105, 0.072, 0.046], gearB: [0.085, 0.058, 0.038], shell: [0.205, 0.094, 0.034], skin: [0.052, 0.039, 0.029], knit: [0.080, 0.060, 0.045] },
  lancer: { a: [0.105, 0.092, 0.135], b: [0.060, 0.052, 0.080], gear: [0.075, 0.066, 0.092], gearB: [0.060, 0.054, 0.074], shell: [0.128, 0.116, 0.166], skin: [0.032, 0.028, 0.036], knit: [0.125, 0.070, 0.205] },
  tempest: { a: [0.150, 0.185, 0.225], b: [0.080, 0.105, 0.135], gear: [0.085, 0.100, 0.120], gearB: [0.070, 0.083, 0.100], shell: [0.235, 0.270, 0.305], skin: [0.038, 0.041, 0.046], knit: [0.080, 0.095, 0.115] },
  colossus: { a: [0.075, 0.072, 0.066], b: [0.045, 0.043, 0.040], gear: [0.085, 0.074, 0.054], gearB: [0.068, 0.060, 0.046], shell: [0.176, 0.138, 0.076], skin: [0.036, 0.031, 0.025], knit: [0.050, 0.047, 0.042] },
};

// ------------------------------------------------------------------------------------------------ the pack
const bytesOf = (s) => { const b = atob(s), n = b.length, a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = b.charCodeAt(i); return a; };
function picture(src) {
  const t = new THREE.Texture(); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 2; t.flipY = true;
  return new Promise((ok, no) => { const im = new Image(); im.onload = () => { t.image = im; t.needsUpdate = true; ok(t); }; im.onerror = () => no(new Error('picture')); im.src = src; });
}
/** Raw deflate -> n bytes (RFC 1951). Small on purpose: DecompressionStream is missing on the older phones. */
function inflate(src, n) {
  const out = new Uint8Array(n); let o = 0, p = 0, bit = 0, hold = 0;
  const bits = (k) => { while (bit < k) { hold |= src[p++] << bit; bit += 8; } const v = hold & ((1 << k) - 1); hold >>>= k; bit -= k; return v; };
  const table = (len) => {
    const count = new Uint16Array(16), at = new Uint16Array(16), sym = new Uint16Array(len.length);
    for (const l of len) count[l]++;
    count[0] = 0; for (let i = 1; i < 16; i++) at[i] = at[i - 1] + count[i - 1];
    len.forEach((l, i) => { if (l) sym[at[l]++] = i; });
    return { count, sym };
  };
  const read = (t) => { let code = 0, first = 0, at = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = t.count[l]; if (code - c < first) return t.sym[at + code - first]; at += c; first = (first + c) << 1; code <<= 1; } throw new Error('deflate'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  for (let last = 0; !last;) {
    last = bits(1); const type = bits(2); let lt, dt;
    if (type === 0) { bit = hold = 0; const k = src[p] | src[p + 1] << 8; p += 4; out.set(src.subarray(p, p + k), o); o += k; p += k; continue; }
    if (type === 1) { lt = table(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))); dt = table(new Array(30).fill(5)); } else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array(19).fill(0), len = [];
      for (let i = 0; i < nc; i++) cl[ORDER[i]] = bits(3);
      const ct = table(cl);
      while (len.length < nl + nd) { const s = read(ct); if (s < 16) len.push(s); else { const v = s === 16 ? len[len.length - 1] : 0; for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k > 0; k--) len.push(v); } }
      lt = table(len.slice(0, nl)); dt = table(len.slice(nl));
    }
    for (;;) {
      const s = read(lt);
      if (s < 256) { out[o++] = s; continue; }
      if (s === 256) break;
      const i = s - 257, l = LB[i] + (i < 8 || i === 28 ? 0 : bits((i >> 2) - 1)), d = read(dt), from = o - DB[d] - (d < 4 ? 0 : bits((d >> 1) - 1));
      for (let k = 0; k < l; k++) out[o + k] = out[from + k];
      o += l;
    }
  }
  if (o !== n) throw new Error('size');
  return out;
}
/** Two signed bytes a direction -> four (the fourth = the side of the relief, from the slot byte, or 0). */
function octa(ax, ay, m, n, w) {
  const out = new Int8Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x = (ax[i] << 24 >> 24) / m, y = (ay[i] << 24 >> 24) / m; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const u = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1), v = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); x = u; y = v; }
    const l = 127 / Math.sqrt(x * x + y * y + z * z);
    out[i * 4] = Math.round(x * l); out[i * 4 + 1] = Math.round(y * l); out[i * 4 + 2] = Math.round(z * l); out[i * 4 + 3] = w ? (w[i] & 128 ? 127 : -127) : 0;
  }
  return out;
}
/** All vertices, all triangles: columns of steps (deflate does the rest). */
function readGeometry(D) {
  const raw = inflate(bytesOf(D.geo), D.raw), n = D.verts, un = (v) => (v & 1 ? -(v + 1) / 2 : v / 2); let o = 0;
  const c16 = () => { const a = new Uint16Array(n); let v = 0; for (let i = 0; i < n; i++) a[i] = v += un(raw[o + i] | raw[o + n + i] << 8); o += 2 * n; return a; };
  const c8 = () => { const a = new Uint8Array(n); let v = 0; for (let i = 0; i < n; i++) a[i] = v = (v + raw[o + i]) & 255; o += n; return a; }, r8 = () => { const a = raw.subarray(o, o + n); o += n; return a; };
  const P3 = [c16(), c16(), c16()], U = [c16(), c16()], nx = c8(), ny = c8(), tx = c8(), ty = c8(), slot = r8(), J = [r8(), r8(), r8()], w0 = r8(), w1 = r8();
  const pm = (1 << D.bits[0]) - 1, um = 65535 / ((1 << D.bits[1]) - 1), pos = new Float32Array(n * 3), uv = new Uint16Array(n * 2), jo = new Uint8Array(n * 4), we = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = D.lo[k] + (D.hi[k] - D.lo[k]) * P3[k][i] / pm; jo[i * 4 + k] = J[k][i]; }
    uv[i * 2] = Math.round(U[0][i] * um); uv[i * 2 + 1] = Math.round(U[1][i] * um); jo[i * 4 + 3] = slot[i] & 127;
    const a = Math.round(w0[i] * 255 / 31), b = Math.round(w1[i] * 255 / 31); we[i * 4] = a; we[i * 4 + 1] = Math.min(b, 255 - a); we[i * 4 + 2] = w0[i] + w1[i] >= 31 ? 0 : Math.max(0, 255 - a - b); if (!we[i * 4 + 2]) we[i * 4 + 1] = 255 - a;
  }
  const idx = new Uint16Array(D.idx), full = D.sets, end = Math.max(...Object.values(full).map((r) => r[0][0] + r[0][1])); let top = 0, prev = 0;
  for (let i = 0; i < D.idx; i++) { const c = raw[o + i] | raw[o + D.idx + i] << 8; if (i < end) { prev = top - c; if (!c) top++; } else prev += un(c); idx[i] = prev; }
  S.at = {
    position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(octa(nx, ny, 63, n, null), 4, true), aTan: new THREE.BufferAttribute(octa(tx, ty, 31, n, slot), 4, true),
    uv: new THREE.BufferAttribute(uv, 2, true), aJoint: new THREE.BufferAttribute(jo, 4), aWeight: new THREE.BufferAttribute(we, 4, true),
  };
  S.idx = idx; S.sets = full; S.geo.clear();
}
const HEAVY = { anvil: 1, colossus: 1 };
/** One figure: body, what it carries, and either the common helmet and pack or a leader's own. Built when first asked for. */
export function geometry(lod, gun, boss) {
  const id = lod + gun + (boss || ''); let g = S.geo.get(id);
  if (g) return g;
  const kit = boss && S.sets['b:' + boss] ? ['b:' + boss] : ['std']; if (HEAVY[boss]) kit.push('hv');
  const parts = ['base', ...kit, 'g:' + (S.sets['g:' + gun] ? gun : 'rifle')].map((k) => S.sets[k][lod]), n = parts.reduce((s, r) => s + r[1], 0), a = new Uint16Array(n); let o = 0;
  for (const r of parts) { a.set(S.idx.subarray(r[0], r[0] + r[1]), o); o += r[1]; }
  g = new THREE.BufferGeometry(); for (const k in S.at) g.setAttribute(k, S.at[k]);
  g.setIndex(new THREE.BufferAttribute(a, 1)); g.userData.tris = n / 3; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.45); S.geo.set(id, g); return g;
}
/** The weave of cloth and webbing, a hand's breadth of it that repeats: rg = relief, b = tone. Drawn here, so it costs no download. */
function weave() {
  const N = 256, a = new Uint8Array(N * N * 4), h = new Float32Array(N * N), W = 32; let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const jx = Array.from({ length: W }, () => rnd()), jy = Array.from({ length: W }, () => rnd());
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * W, v = y / N * W, i = Math.floor(u), j = Math.floor(v), over = (i + j) & 1, fu = Math.abs(u - i - 0.5) * 2, fv = Math.abs(v - j - 0.5) * 2, rip = i % 8 === 0 || j % 8 === 0;
    h[y * N + x] = (over ? (1 - fu * fu) * (0.75 + 0.25 * (1 - fv * fv)) : (1 - fv * fv) * (0.75 + 0.25 * (1 - fu * fu))) * (rip ? 1.35 : 1) * (0.8 + 0.4 * (over ? jx[i] : jy[j]));
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x, dx = h[y * N + (x + 1) % N] - h[y * N + (x + N - 1) % N], dy = h[(y + 1) % N * N + x] - h[(y + N - 1) % N * N + x];
    a[o * 4] = clamp(128 - dx * 90, 0, 255); a[o * 4 + 1] = clamp(128 - dy * 90, 0, 255); a[o * 4 + 2] = clamp(108 + h[o] * 34 + (rnd() - 0.5) * 26 - (h[o] < 0.25 ? 36 : 0) + (x % 64 < 8 || y % 64 < 8 ? 24 : 0), 0, 255); a[o * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(a, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
async function take() {
  const D = window.PT_TROOPER, t0 = performance.now();
  if (!D || D.v !== 2) throw new Error('no pack');
  const pics = await Promise.all([picture(D.a), picture(D.b)]);
  lightUp(); setBind(D); readGeometry(D); S.tex = pics; S.ms = Math.round(performance.now() - t0);
  window.PT_TROOPER = null; S.state = 2; S.onReady.forEach((f) => f());
}
/** Ask for the pack (once). Nothing waits for it. */
function want() {
  if (S.state) return;
  S.state = 1;
  const go = () => take().catch((e) => { S.state = 3; S.err = String(e && e.message || e); });
  if (window.PT_TROOPER) { go(); return; }
  const s = document.createElement('script'); s.src = 'trooper-pack.js'; s.async = true; s.onload = go; s.onerror = () => { S.state = 3; S.err = 'missing'; };
  document.head.appendChild(s);
}

// ------------------------------------------------------------------------------------------------ materials
const ROWS = 96;                                // 32 bones, 3 x vec4 each
const SKIN_PARS = `
attribute vec4 aJoint;
attribute vec4 aWeight;
uniform vec4 uB[ ${ROWS} ];
vec4 tr0, tr1, tr2;
void trSkin() {
 int a = int( aJoint.x + 0.5 ) * 3, b = int( aJoint.y + 0.5 ) * 3, c = int( aJoint.z + 0.5 ) * 3;
 tr0 = uB[ a ] * aWeight.x + uB[ b ] * aWeight.y + uB[ c ] * aWeight.z;
 tr1 = uB[ a + 1 ] * aWeight.x + uB[ b + 1 ] * aWeight.y + uB[ c + 1 ] * aWeight.z;
 tr2 = uB[ a + 2 ] * aWeight.x + uB[ b + 2 ] * aWeight.y + uB[ c + 2 ] * aWeight.z;
}
vec3 trDir( vec3 v ) { return vec3( dot( tr0.xyz, v ), dot( tr1.xyz, v ), dot( tr2.xyz, v ) ); }
vec3 trPos( vec3 v ) { vec4 p = vec4( v, 1.0 ); return vec3( dot( tr0, p ), dot( tr1, p ), dot( tr2, p ) ); }`;
// vTa: first colour and metal; vTb: second colour; vTr: place in the pictures, lamp, lens; vTe: how much of the edge line it takes
const VERT_VARY = `
varying vec4 vTr;
varying vec4 vTa;
varying vec4 vTb;`;
const VERT_SET = `
 int trS = int( aJoint.w + 0.5 );
 vTa.rgb = uTint[ trS ]; vTb.rgb = trS < 2 ? uTint[ trS + 12 ] : vTa.rgb;
 vTa.a = trS == 8 ? 0.62 : trS == 5 ? 0.80 : trS == 11 ? 0.35 : 0.0; vTb.a = trS == 8 || trS == 3 || trS == 5 || trS > 9 ? 0.05 : trS < 2 || trS == 7 || trS == 6 ? 2.0 : 1.0;
 vTr = vec4( uv, trS == 9 ? 1.0 : 0.0, trS == 5 ? 1.0 : 0.0 );`;
const FADE = `
 #ifdef TR_FADE
 { float trG = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ); if ( trG > uFade ) discard; }
 #endif`;
const FRAG_UNI = `
uniform sampler2D uMapA;
uniform sampler2D uMapB;
uniform float uFade;
uniform vec4 uRim;
uniform vec4 uFx;
uniform vec3 uTeam;
uniform vec4 uFill;`;
function bodyCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${SKIN_PARS}
attribute vec4 aTan;
uniform vec3 uTint[ 14 ];
varying vec4 vTan;${VERT_VARY}`)
    .replace('#include <beginnormal_vertex>', ' trSkin();\n vec3 objectNormal = trDir( normal );')
    .replace('#include <begin_vertex>', ` vec3 transformed = trPos( position );
 vTan = vec4( normalize( normalMatrix * trDir( aTan.xyz ) ), aTan.w );${VERT_SET}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${FRAG_UNI}
uniform sampler2D uTile;
varying vec4 vTan;${VERT_VARY}`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + FADE + `
 vec3 trA = texture2D( uMapA, vTr.xy ).rgb, trB = texture2D( uMapB, vTr.xy ).rgb;
 float trSoft = step( 1.5, vTb.a );
 vec3 trD = mix( vec3( 0.5 ), texture2D( uTile, vTr.xy * 72.0 ).rgb, trSoft );
 if ( ! gl_FrontFacing ) trA.rb *= vec2( 0.25, 0.4 );`)
    .replace('#include <color_fragment>', ' diffuseColor.rgb = mix( vTa.rgb, vTb.rgb, trB.b ) * ( trA.r * 2.0 ) * ( 0.62 + 0.76 * trD.b );')
    .replace('#include <roughnessmap_fragment>', ' float roughnessFactor = vTr.w > 0.5 ? 0.17 + 0.2 * abs( trA.r - 0.5 ) : trA.g;')
    .replace('#include <metalnessmap_fragment>', ' float metalnessFactor = vTa.a;')
    .replace('#include <normal_fragment_maps>', `
 vec3 trGeo = normal;
 vec2 trN = trB.rg * 2.0 - 1.0 + ( trD.rg * 2.0 - 1.0 ) * 0.55; vec3 trT = normalize( vTan.xyz - normal * dot( normal, vTan.xyz ) );
 normal = normalize( trT * trN.x + cross( normal, trT ) * ( vTan.w > 0.0 ? trN.y : -trN.y ) + normal * sqrt( max( 0.04, 1.0 - dot( trN, trN ) ) ) );`)
    .replace('#include <aomap_fragment>', `
 reflectedLight.indirectDiffuse *= trA.b; reflectedLight.indirectSpecular *= mix( trA.b * trA.b, 1.0, vTr.w ); reflectedLight.directDiffuse *= 0.55 + 0.45 * trA.b; reflectedLight.directSpecular *= trA.b;`)
    .replace('#include <emissivemap_fragment>', `
 float trV = dot( trGeo, normalize( vViewPosition ) ), trF = 1.0 - saturate( trV ); trF *= trF; trF *= trF;
 float trL = ( 1.0 - smoothstep( 0.4, uFx.w, trV / max( fwidth( trV ), 0.004 ) ) ) * smoothstep( 0.55, 0.3, trV ) * min( vTb.a, 1.0 );      // a line of constant width along the outline
 totalEmissiveRadiance += uRim.rgb * ( trL * uRim.a ) + uTeam * ( vTr.z * uFx.z ) + diffuseColor.rgb * uFill.rgb * ( ( 0.35 + 0.65 * saturate( dot( normal, normalize( vViewPosition ) ) ) ) * trA.b * uFill.a )
   + vec3( uFx.x * ( 0.035 + 0.35 * trF ) ) + uTeam * ( uFx.y * ( 0.01 + 0.25 * trF ) );`);
}
// The light one, for the two lower tiers: the same pictures and the same light, but the light is gathered at the corners and
// only bent by the relief in between. Two lookups a pixel, no shadow lookups, one highlight.
const DECODE = { 3000: 'return v;', 3001: 'return vec4( pow( v.rgb, vec3( 2.2 ) ), 1.0 );', 3002: 'return vec4( v.rgb * exp2( v.a * 255.0 - 128.0 ), 1.0 );', 3007: 'return vec4( pow( v.rgb, vec3( 2.2 ) ), 1.0 );' };
const cube = (enc) => `
#define ENVMAP_TYPE_CUBE_UV
uniform sampler2D uEnv;
uniform float uEnvI;
vec4 envMapTexelToLinear( vec4 v ) { ${DECODE[enc] || DECODE[3000]} }
${THREE.ShaderChunk.cube_uv_reflection_fragment}`;
const lightVert = (enc) => `
#include <common>
#include <fog_pars_vertex>${SKIN_PARS}
attribute vec4 aTan;
uniform vec3 uTint[ 14 ];
uniform vec3 uSunDir;
uniform vec3 uSky;
uniform vec3 uGround;${VERT_VARY}
varying vec3 vSun;
varying vec3 vUp;
varying vec3 vView;
varying vec3 vAmb;
varying vec3 vRef;
${cube(enc)}
void main() {
 trSkin();
 mat3 trM = mat3( modelMatrix ); vec3 n = normalize( trM * trDir( normal ) ), t = normalize( trM * trDir( aTan.xyz ) ), b = cross( n, t ) * ( aTan.w > 0.0 ? 1.0 : -1.0 );
 vec4 wp = modelMatrix * vec4( trPos( position ), 1.0 ), mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
 vec3 v = normalize( cameraPosition - wp.xyz );
 vSun = vec3( dot( uSunDir, t ), dot( uSunDir, b ), dot( uSunDir, n ) ); vUp = vec3( t.y, b.y, n.y ); vView = vec3( dot( v, t ), dot( v, b ), dot( v, n ) ); vRef = reflect( -v, n );
 vAmb = textureCubeUV( uEnv, n, 1.0 ).rgb * uEnvI + mix( uGround, uSky, 0.5 + 0.5 * n.y );${VERT_SET}
 #include <fog_vertex>
}`;
const lightFrag = (enc) => `
#include <common>
#include <fog_pars_fragment>${FRAG_UNI}
uniform vec3 uSunCol;${VERT_VARY}
varying vec3 vSun;
varying vec3 vUp;
varying vec3 vView;
varying vec3 vAmb;
varying vec3 vRef;
${cube(enc)}
void main() {
 ${FADE}
 vec3 a = texture2D( uMapA, vTr.xy ).rgb, b = texture2D( uMapB, vTr.xy ).rgb, col = mix( vTa.rgb, vTb.rgb, b.b ) * ( a.r * 2.0 );
 vec2 r = b.rg * 2.0 - 1.0; vec3 n = vec3( r, sqrt( max( 0.04, 1.0 - dot( r, r ) ) ) ), v = normalize( vView );
 float ndl = saturate( dot( n, vSun ) ), nv = saturate( dot( n, v ) ), f = 1.0 - nv; f *= f; f *= f;
 vec3 amb = vAmb * ( 1.0 + 0.55 * ( dot( n, vUp ) - vUp.z ) ) * a.b, F0 = mix( vec3( 0.04 ), col, vTa.a );
 vec3 o = col * ( 1.0 - vTa.a ) * ( uSunCol * ndl * ( 0.55 + 0.45 * a.b ) + amb + uFill.rgb * ( uFill.a * a.b * ( 0.35 + 0.65 * nv ) ) );
 vec3 h = normalize( vSun + v ); float al = max( a.g * a.g, 0.03 ), nh = saturate( dot( n, h ) ), q = al * al, d = nh * nh * ( q - 1.0 ) + 1.0;
 o += uSunCol * F0 * ( ndl * a.b * min( 6.0, q / ( d * d * 4.0 * max( al, 0.12 ) ) ) ) + amb * ( F0 + f * 0.5 * ( 1.0 - a.g ) ) * ( 1.25 - a.g );
 if ( vTr.w > 0.5 ) o = textureCubeUV( uEnv, normalize( vRef ), 0.2 ).rgb * uEnvI * ( vTa.rgb * 0.8 + 0.2 * f + 0.02 ) + vAmb * vec3( 0.030, 0.034, 0.040 ) + uSunCol * pow( saturate( dot( normalize( v + vSun ), vec3( 0.0, 0.0, 1.0 ) ) ), 260.0 ) * 1.5;
 float vz = saturate( v.z ), rim = 1.0 - vz; rim *= rim; rim *= rim;
 #ifdef TR_LINE
  float line = ( 1.0 - smoothstep( 0.4, uFx.w, vz / max( fwidth( vz ), 0.004 ) ) ) * smoothstep( 0.55, 0.3, vz );
 #else
  float line = rim * rim * 0.9;
 #endif
 o += uRim.rgb * ( line * uRim.a * min( vTb.a, 1.0 ) ) + uTeam * ( vTr.z * uFx.z ) + vec3( uFx.x * ( 0.035 + 0.35 * rim ) ) + uTeam * ( uFx.y * ( 0.01 + 0.25 * rim ) );
 gl_FragColor = vec4( o, 1.0 );
 #include <tonemapping_fragment>
 #include <encodings_fragment>
 #include <fog_fragment>
}`;
function depthCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + SKIN_PARS).replace('#include <begin_vertex>', ' trSkin();\n vec3 transformed = trPos( position );');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFade;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if ( uFade < 0.5 ) discard;');
}
/** The light all figures share (the light material's own; the full one takes the scene's). Actors fills it once a frame. */
export const LIGHT = {};
const lightUp = () => { if (!LIGHT.uFill) Object.assign(LIGHT, { uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(0, 0, 0) }, uSky: { value: new THREE.Color(0, 0, 0) }, uGround: { value: new THREE.Color(0, 0, 0) }, uEnv: { value: null }, uEnvI: { value: 1 }, uFill: { value: new THREE.Vector4(1, 1, 1, 0.3) } }); };
let black = null;
/** One figure: a mesh with its own uniforms. tier 2 = the full material, 1 and 0 = the light one (0 without the fine edge line). */
export function make(env, tier) {
  const u = {
    uB: { value: new Float32Array(ROWS * 4) }, uTint: { value: Array.from({ length: 14 }, () => new THREE.Vector3(0.05, 0.05, 0.05)) }, uMapA: { value: S.tex[0] }, uMapB: { value: S.tex[1] }, uFade: { value: 1 },
    uRim: { value: new THREE.Vector4() }, uFx: { value: new THREE.Vector4(0, 0, 1, 3) }, uTeam: { value: new THREE.Color() }, uFill: LIGHT.uFill,
  };
  if (tier > 1) { S.tile = S.tile || weave(); u.uTile = { value: S.tile }; } else Object.assign(u, LIGHT);
  if (!black) { black = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat); black.needsUpdate = true; }
  const own = (fade) => {
    if (tier > 1) {
      const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, envMapIntensity: 0.9, side: THREE.DoubleSide });
      mat.extensions = { derivatives: true }; mat.defines = { STANDARD: '' }; if (fade) mat.defines.TR_FADE = '';
      mat.onBeforeCompile = bodyCompile; if (env) mat.envMap = env; mat.userData.u = u; return mat;
    }
    const enc = env ? env.encoding : 3000, mat = new THREE.ShaderMaterial({ vertexShader: lightVert(enc), fragmentShader: lightFrag(enc), uniforms: Object.assign({ fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1e4 }, fogDensity: { value: 0 } }, u), fog: true });
    mat.extensions.derivatives = tier > 0; if (tier > 0) mat.defines.TR_LINE = ''; if (fade) mat.defines.TR_FADE = '';
    mat.userData.u = u; if (!LIGHT.uEnv.value) LIGHT.uEnv.value = env || black; return mat;
  };
  // the discard of a fade switches a phone's hidden-surface removal off: only a figure that is fading wears that program
  const mat = own(false), soft = own(true), mesh = new THREE.Mesh(geometry(1, 'rifle', ''), mat);
  if (tier > 1) { const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); dm.userData.u = { uB: u.uB, uFade: u.uFade }; dm.onBeforeCompile = depthCompile; mesh.customDepthMaterial = dm; mesh.receiveShadow = true; }
  return { mesh, mat, soft, u, tier };
}
/** Clothes, team colour and the finish of the weapon (fin: body, second, accent as colours; none = service colours). */
export function dress(u, look, team, fin) {
  const t = u.uTint.value, set = (i, c) => t[i].set(c[0], c[1], c[2]), col = (i, c, k, m) => t[i].set(c.r * k + m, c.g * k + m, c.b * k + m);
  set(0, look.a); set(12, look.b); set(1, look.gear); set(13, look.gearB); set(2, look.shell); set(3, DARK); set(4, look.skin); set(5, look.lens || [0.34, 0.37, 0.42]);
  set(6, [team.r * 0.62 + 0.01, team.g * 0.62 + 0.01, team.b * 0.62 + 0.01]); set(7, look.knit); set(9, [0.01, 0.01, 0.01]);
  if (fin) { col(8, fin.body, 0.9, 0.012); col(10, fin.second, 0.8, 0.008); col(11, fin.accent, 0.8, 0.01); } else { set(8, GUN); set(10, FURN); set(11, ACC); }
  u.uTeam.value.copy(team);
}
/** How fine a figure has to be drawn: metres away, seen through the scope or not (zoom), 3 = the coarsest. */
const REACH = [[1.3, 2.8, 7], [1.8, 4.4, 10.5], [2.5, 6, 14]];
export function levelFor(dist, zoom, tier, was) {
  const r = REACH[tier], d = dist / Math.max(0.2, zoom); let l = d > r[2] ? 3 : d > r[1] ? 2 : d > r[0] ? 1 : 0;
  if (was >= 0 && l !== was) { const edge = r[Math.min(l, was)]; if (Math.abs(l - was) === 1 && Math.abs(d - edge) < edge * 0.08) l = was; }     // no flicker on the border
  return l;
}

export const Trooper = {
  want, make, dress, stride, move, memory, geometry, levelFor, shapeOf, shot, shove, reload, reset, pickWay, breakPlate, HOLD, BUILD, LIGHT,
  ready: () => S.state === 2,
  onReady: (f) => { if (S.state === 2) f(); else S.onReady.push(f); },
  _inflate: inflate, _bones: bones, _pose: pose, _count: count, _b: B, _load: (D) => { lightUp(); setBind(D); readGeometry(D); return S; },
  info: () => ({ state: ['idle', 'loading', 'ready', 'failed'][S.state], err: S.err, ms: S.ms, tris: S.sets ? [0, 1, 2, 3].map((l) => ['base', 'std', 'g:rifle'].reduce((s, k) => s + S.sets[k][l][1] / 3, 0)) : [] }),
};
