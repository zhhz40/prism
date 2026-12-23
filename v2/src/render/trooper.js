// Prism Tag v2 - the training androids: full-height armed operators (model, textures and bind pose in trooper-pack.js,
// made by real/enemy/scripts; loaded beside the page when a match starts). Until the pack is there Actors draws the
// hovering drones. This module owns: the pack, the geometry (three levels, with and without the heavy one's plates),
// the material (one program, one draw call a figure) and the pose solver. Actors tells it what happens (the actor record).
// Space: actor space, feet at y 0, facing -z, right hand +x. A bone is a position and a rotation in actor space; the
// shader gets 24 rows of 3 x vec4 (current pose x inverse bind). Every limb bone runs down its own -y.
/* global THREE */
import { DEG, clamp, lerp } from '../core/util.js';

const N = 24, B = {}, BIND_P = [], BIND_Q = [], OFF = [];
let L_UARM = 0.265, L_FARM = 0.265, L_THIGH = 0.437, L_SHIN = 0.446;
let T = null, H = null;               // scratch; H = hand frames and grips relative to the gun
const S = { state: 0, geo: [], tex: [], err: '', bytes: 0, ms: 0, onReady: [] };
const POLE = { L: [-0.45, -0.85, 0.15], R: [0.72, -0.62, 0.28] };
const BORE_Y = 0.0345, MUZZLE_Z = -0.475, BUTT_Z = 0.25, FOOT_YAW = 0.14;

// ------------------------------------------------------------------------------------------------ colours (linear)
// slot: 0 cloth, 1 webbing, 2 hard shell, 3 polymer, 4 leather, 5 lens, 6 team patch, 7 knit, 8 gun metal, 9 lamp
const DARK = [0.032, 0.032, 0.033], GUN = [0.055, 0.056, 0.06];
export const LOOKS = [
  { id: 'olive', a: [0.160, 0.142, 0.096], b: [0.072, 0.070, 0.049], gear: [0.114, 0.107, 0.079], gearB: [0.088, 0.084, 0.061], shell: [0.096, 0.095, 0.076], skin: [0.079, 0.062, 0.045], knit: [0.065, 0.065, 0.062] },
  { id: 'sand', a: [0.380, 0.297, 0.191], b: [0.217, 0.162, 0.102], gear: [0.263, 0.200, 0.126], gearB: [0.206, 0.158, 0.102], shell: [0.285, 0.225, 0.150], skin: [0.143, 0.096, 0.058], knit: [0.170, 0.140, 0.104] },
  { id: 'grey', a: [0.174, 0.180, 0.186], b: [0.081, 0.086, 0.091], gear: [0.096, 0.098, 0.104], gearB: [0.072, 0.075, 0.082], shell: [0.105, 0.109, 0.114], skin: [0.058, 0.058, 0.061], knit: [0.064, 0.064, 0.067] },
  { id: 'navy', a: [0.055, 0.072, 0.113], b: [0.030, 0.039, 0.061], gear: [0.059, 0.064, 0.078], gearB: [0.048, 0.053, 0.064], shell: [0.045, 0.051, 0.065], skin: [0.048, 0.048, 0.053], knit: [0.054, 0.058, 0.067] },
];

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
function octa(ax, ay, n, w) {
  const out = new Int8Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x = (ax[i] << 24 >> 24) / 127, y = (ay[i] << 24 >> 24) / 127; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const u = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1), v = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); x = u; y = v; }
    const l = 127 / Math.sqrt(x * x + y * y + z * z);
    out[i * 4] = Math.round(x * l); out[i * 4 + 1] = Math.round(y * l); out[i * 4 + 2] = Math.round(z * l); out[i * 4 + 3] = w ? (w[i] & 128 ? 127 : -127) : 0;
  }
  return out;
}
function readGeometry(D) {
  const raw = inflate(bytesOf(D.geo), D.raw); let o = 0;
  const c16 = (n) => { const a = new Uint16Array(n); let v = 0; for (let i = 0; i < n; i++) a[i] = v = (v + raw[o + i] + (raw[o + n + i] << 8)) & 65535; o += 2 * n; return a; };
  const c8 = (n) => { const a = raw.subarray(o, o + n); for (let i = 1; i < n; i++) a[i] += a[i - 1]; o += n; return a; };
  for (const m of D.lods) {
    const n = m.verts, P3 = [c16(n), c16(n), c16(n)], U = [c16(n), c16(n)], idx = c16(m.idx), nx = c8(n), ny = c8(n), tx = c8(n), ty = c8(n), slot = c8(n), J = [c8(n), c8(n), c8(n)], w0 = c8(n), w1 = c8(n);
    const pos = new Float32Array(n * 3), uv = new Uint16Array(n * 2), jo = new Uint8Array(n * 4), we = new Uint8Array(n * 4), nor = octa(nx, ny, n, null);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = D.lo[k] + (D.hi[k] - D.lo[k]) * P3[k][i] / 65535; jo[i * 4 + k] = J[k][i]; }
      uv[i * 2] = U[0][i]; uv[i * 2 + 1] = U[1][i];
      jo[i * 4 + 3] = slot[i] & 127; we[i * 4] = w0[i]; we[i * 4 + 1] = w1[i]; we[i * 4 + 2] = Math.max(0, 255 - w0[i] - w1[i]);
    }
    const at = {
      position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 4, true), aTan: new THREE.BufferAttribute(octa(tx, ty, n, slot), 4, true),
      uv: new THREE.BufferAttribute(uv, 2, true), aJoint: new THREE.BufferAttribute(jo, 4), aWeight: new THREE.BufferAttribute(we, 4, true),
    }, index = new THREE.BufferAttribute(idx, 1);
    const make = (count, bulk) => {
      const g = new THREE.BufferGeometry();
      for (const k in at) g.setAttribute(k, at[k]);
      if (bulk) {                       // the heavy one is thicker all over: cloth, webbing and plates pushed out
        const q = pos.slice();
        for (let i = 0; i < n; i++) { const s = jo[i * 4 + 3], h = pos[i * 3 + 1], k = s === 0 ? 0.013 : s === 1 || s === 2 || s === 3 ? 0.010 : s === 4 ? 0.006 : 0; if (jo[i * 4] !== B.gun && h < 1.6 && k) for (let c = 0; c < 3; c++) q[i * 3 + c] += nor[i * 4 + c] / 127 * k * clamp(h / 0.3, 0.3, 1); }
        g.setAttribute('position', new THREE.BufferAttribute(q, 3));
      }
      g.setIndex(index); g.setDrawRange(0, count); g.userData.tris = count / 3;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.35);
      return g;
    };
    S.geo.push([make(m.plain, false), make(m.idx, true)]);
  }
}
function readBind(D) {
  D.bones.forEach((b, i) => { B[b] = i; });
  const m = new THREE.Matrix4();
  D.bones.forEach((b, i) => {
    const r = D.bind[b]; m.set(r[0], r[1], r[2], 0, r[4], r[5], r[6], 0, r[8], r[9], r[10], 0, 0, 0, 0, 1);
    BIND_Q[i] = new THREE.Quaternion().setFromRotationMatrix(m); BIND_P[i] = new THREE.Vector3(r[3], r[7], r[11]);
  });
  D.parent.forEach((p, i) => { const k = B[p]; OFF[i] = p ? BIND_P[i].clone().sub(BIND_P[k]).applyQuaternion(BIND_Q[k].clone().conjugate()) : BIND_P[i].clone(); });
  L_UARM = D.len.uarm; L_FARM = D.len.farm; L_THIGH = D.len.thigh; L_SHIN = D.len.shin;
  const gi = BIND_Q[B.gun].clone().conjugate(), rel = (b) => ({ q: gi.clone().multiply(BIND_Q[b]), p: BIND_P[b].clone().sub(BIND_P[B.gun]).applyQuaternion(gi) });
  H = { L: rel(B.handL), R: rel(B.handR), rest: ['L', 'R'].map((s) => BIND_Q[B['farm' + s]].clone().conjugate().multiply(BIND_Q[B['hand' + s]])), butt: new THREE.Vector3(0, 0, BUTT_Z).applyQuaternion(BIND_Q[B.gun]).add(BIND_P[B.gun]).sub(BIND_P[B.chest]), gunYaw: 0.33 };
  H.twist = H.rest.map((r) => 2 * Math.atan2(r.y, r.w));
}
async function take() {
  const D = window.PT_TROOPER, t0 = performance.now();
  if (!D || D.v !== 1) throw new Error('no pack');
  const pics = await Promise.all([picture(D.a), picture(D.b)]);
  scratch(); readBind(D); readGeometry(D); S.tex = pics; S.ms = Math.round(performance.now() - t0);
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

// ------------------------------------------------------------------------------------------------ material
const SKIN_PARS = `
attribute vec4 aJoint;
attribute vec4 aWeight;
uniform vec4 uB[ 72 ];
vec4 tr0, tr1, tr2;
void trSkin() {
 int a = int( aJoint.x + 0.5 ) * 3, b = int( aJoint.y + 0.5 ) * 3, c = int( aJoint.z + 0.5 ) * 3;
 tr0 = uB[ a ] * aWeight.x + uB[ b ] * aWeight.y + uB[ c ] * aWeight.z;
 tr1 = uB[ a + 1 ] * aWeight.x + uB[ b + 1 ] * aWeight.y + uB[ c + 1 ] * aWeight.z;
 tr2 = uB[ a + 2 ] * aWeight.x + uB[ b + 2 ] * aWeight.y + uB[ c + 2 ] * aWeight.z;
}
vec3 trDir( vec3 v ) { return vec3( dot( tr0.xyz, v ), dot( tr1.xyz, v ), dot( tr2.xyz, v ) ); }
vec3 trPos( vec3 v ) { vec4 p = vec4( v, 1.0 ); return vec3( dot( tr0, p ), dot( tr1, p ), dot( tr2, p ) ); }`;
const FADE = `
 #ifdef TR_FADE
 { float trG = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ); if ( trG > uFade ) discard; }
 #endif`;
function bodyCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${SKIN_PARS}
attribute vec4 aTan;
uniform vec3 uTint[ 12 ];
varying vec4 vTr;
varying vec4 vTan;
varying vec4 vTa;
varying vec3 vTb;
varying float vTe;`)
    .replace('#include <beginnormal_vertex>', ' trSkin();\n vec3 objectNormal = trDir( normal );')
    .replace('#include <begin_vertex>', ` vec3 transformed = trPos( position );
 vTan = vec4( normalize( normalMatrix * trDir( aTan.xyz ) ), aTan.w );
 int trS = int( aJoint.w + 0.5 );
 vTa.rgb = uTint[ trS ]; vTb = trS < 2 ? uTint[ trS + 10 ] : vTa.rgb;
 vTa.a = trS == 8 ? 0.62 : 0.0; vTe = trS == 8 || trS == 3 || trS == 5 ? 0.05 : 1.0;
 vTr = vec4( uv, trS == 9 ? 1.0 : 0.0, trS == 5 ? 1.0 : 0.0 );`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform sampler2D uMapA;
uniform sampler2D uMapB;
uniform float uFade;
uniform vec4 uRim;
uniform vec4 uFx;
uniform vec3 uTeam;
varying vec4 vTr;
varying vec4 vTan;
varying vec4 vTa;
varying vec3 vTb;
varying float vTe;`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + FADE + `
 vec3 trA = texture2D( uMapA, vTr.xy ).rgb, trB = texture2D( uMapB, vTr.xy ).rgb;
 if ( ! gl_FrontFacing ) trA.rb *= vec2( 0.25, 0.4 );`)
    .replace('#include <color_fragment>', ' diffuseColor.rgb = mix( vTa.rgb, vTb, trB.b ) * ( trA.r * 2.0 );')
    .replace('#include <roughnessmap_fragment>', ' float roughnessFactor = trA.g;')
    .replace('#include <metalnessmap_fragment>', ' float metalnessFactor = vTa.a;')
    .replace('#include <normal_fragment_maps>', `
 vec3 trGeo = normal;
 #ifdef TR_RELIEF
  vec2 trN = trB.rg * 2.0 - 1.0; vec3 trT = normalize( vTan.xyz - normal * dot( normal, vTan.xyz ) );
  normal = normalize( trT * trN.x + cross( normal, trT ) * ( vTan.w > 0.0 ? trN.y : -trN.y ) + normal * sqrt( max( 0.0, 1.0 - dot( trN, trN ) ) ) );
 #endif`)
    .replace('#include <aomap_fragment>', `
 reflectedLight.indirectDiffuse *= trA.b; reflectedLight.indirectSpecular *= trA.b * trA.b; reflectedLight.directDiffuse *= 0.55 + 0.45 * trA.b; reflectedLight.directSpecular *= trA.b;`)
    .replace('#include <emissivemap_fragment>', `
 float trV = dot( trGeo, normalize( vViewPosition ) ), trF = 1.0 - saturate( trV ); trF *= trF; trF *= trF;
 float trL = ( 1.0 - smoothstep( 0.6, uFx.w, trV / max( fwidth( trV ), 0.004 ) ) ) * smoothstep( 0.55, 0.3, trV ) * vTe;      // a line of constant width along the outline
 totalEmissiveRadiance += uRim.rgb * ( trL * uRim.a ) + uTeam * ( vTr.z * uFx.z )
   + vec3( uFx.x * ( 0.035 + 0.35 * trF ) ) + uTeam * ( uFx.y * ( 0.01 + 0.25 * trF ) );`);
}
function depthCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + SKIN_PARS).replace('#include <begin_vertex>', ' trSkin();\n vec3 transformed = trPos( position );');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFade;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if ( uFade < 0.5 ) discard;');
}
/** One figure: a mesh with its own uniforms. relief = false on the lowest tier (no relief picture lookups in the light). */
function make(env, relief) {
  const own = (fade) => {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, envMapIntensity: 0.9, side: relief ? THREE.DoubleSide : THREE.FrontSide });
  mat.extensions = { derivatives: true };
  mat.defines = { STANDARD: '' }; if (relief) mat.defines.TR_RELIEF = ''; if (fade) mat.defines.TR_FADE = '';
  mat.onBeforeCompile = bodyCompile; if (env) mat.envMap = env;
  return mat;
  };
  // the discard of a fade switches a phone's hidden-surface removal off: only a figure that is fading wears that program
  const mat = own(false), soft = own(true);
  const tint = []; for (let i = 0; i < 12; i++) tint.push(new THREE.Vector3(0.05, 0.05, 0.05));
  mat.userData.u = {
    uB: { value: new Float32Array(288) }, uTint: { value: tint }, uMapA: { value: S.tex[0] }, uMapB: { value: S.tex[1] }, uFade: { value: 1 },
    uRim: { value: new THREE.Vector4() }, uFx: { value: new THREE.Vector4(0, 0, 1, 3) }, uTeam: { value: new THREE.Color() },
  };
  soft.userData.u = mat.userData.u;
  const mesh = new THREE.Mesh(S.geo[1][0], mat), dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  dm.userData.u = { uB: mat.userData.u.uB, uFade: mat.userData.u.uFade }; dm.onBeforeCompile = depthCompile;
  mesh.customDepthMaterial = dm; mesh.receiveShadow = true;
  return { mesh, mat, soft, u: mat.userData.u, relief };
}
/** Clothes and team colour of a figure. */
function dress(u, look, team) {
  const t = u.uTint.value, set = (i, c) => t[i].set(c[0], c[1], c[2]);
  set(0, look.a); set(10, look.b); set(1, look.gear); set(11, look.gearB); set(2, look.shell); set(3, DARK); set(4, look.skin); set(5, [0.012, 0.013, 0.015]);
  set(6, [team.r * 0.62 + 0.01, team.g * 0.62 + 0.01, team.b * 0.62 + 0.01]); set(7, look.knit); set(8, GUN); set(9, [0.01, 0.01, 0.01]);
  u.uTeam.value.copy(team);
}

// ------------------------------------------------------------------------------------------------ pose
const P = {}, FA = { u: 0, h: 0, fp: 0 }, FB = { u: 0, h: 0, fp: 0 };
function scratch() {
  const q = () => new THREE.Quaternion(), v = () => new THREE.Vector3();
  T = { q: [], p: [], e: new THREE.Euler(), m: new THREE.Matrix4(), vx: v(), vy: v(), vz: v(), a: v(), b: v(), c: v(), d: v(), A: q(), B: q(), C: q(), F: q(), G: q(), X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };
  for (let i = 0; i < N; i++) { T.q.push(q()); T.p.push(v()); }
}
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const fall = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x);
/** Two-bone IK in actor space: root o, end t, pole p. qa, qb: rotations of the two bones. flip: +z of the bones towards the pole (arms). */
function ik2(qa, qb, o, t, p, l1, l2, flip) {
  let dx = t.x - o.x, dy = t.y - o.y, dz = t.z - o.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-5) { dy = -1; d = 1e-5; } else { dx /= d; dy /= d; dz /= d; }
  const dc = clamp(d, Math.abs(l1 - l2) + 0.03, (l1 + l2) * 0.998), k = p.x * dx + p.y * dy + p.z * dz;
  let ex = p.x - k * dx, ey = p.y - k * dy, ez = p.z - k * dz, el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (el < 1e-4) { ex = 1; ey = 0; ez = 0; el = 1; }
  ex /= el; ey /= el; ez /= el;
  const ca = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1), sa = Math.sqrt(1 - ca * ca), f = flip ? 1 : -1;
  T.vy.set(-(dx * ca + ex * sa), -(dy * ca + ey * sa), -(dz * ca + ez * sa));
  T.vz.set((ex * ca - dx * sa) * f, (ey * ca - dy * sa) * f, (ez * ca - dz * sa) * f);
  T.vx.crossVectors(T.vy, T.vz);
  qa.setFromRotationMatrix(T.m.makeBasis(T.vx, T.vy, T.vz));
  const flex = (Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - dc * dc) / (2 * l1 * l2), -1, 1))) * f;
  qb.setFromAxisAngle(T.X, flex).premultiply(qa);
  return d - dc;
}
function footCycle(ph, duty, len, lift, fwd, out) {
  const a = len * 0.46, toe = fwd >= 0 ? 1 : 0.35;
  if (ph < duty) {
    const k = ph / duty;
    out.u = a - len * k; out.h = 0;
    out.fp = (0.30 * Math.max(0, 1 - k / 0.18) - 0.85 * ease((k - 0.58) / 0.42)) * fwd * toe;
  } else {
    const k = (ph - duty) / (1 - duty), e = ease(k);
    out.u = a - len + len * e;
    out.h = lift * Math.pow(Math.sin(Math.PI * Math.pow(k, 0.72)), 1.15);
    out.fp = lerp(-0.85, 0.30, ease(k * 1.15)) * fwd * toe;
  }
}
/** Metres covered by one full cycle (two steps) at a speed. */
const stride = (sp) => Math.max(0.42, sp / (0.62 + 0.80 * (1 - Math.exp(-sp / 1.7))));

/** Standing, walking, aiming, hurt. */
function poseStand(a, now, ts) {
  const t = now + a.seed * 40, mv = a.moveW, sp = a.spd, tw = a.tw, heavy = a.boss ? 1 : 0;
  const ct = Math.cos(tw), st = Math.sin(tw), mx = a.dirX, mz = a.dirZ, lx = mx * ct + mz * st, lz = -mx * st + mz * ct, fwd = -lz;
  const lam = stride(sp), duty = clamp(0.64 - 0.085 * sp, 0.32, 0.62), run = clamp((sp - 1.7) / 2.4, 0, 1), lift = 0.035 + 0.05 * sp;
  footCycle(a.phase, duty, duty * lam, lift, fwd, FA); footCycle((a.phase + 0.5) % 1, duty, duty * lam, lift, fwd, FB);
  const tl = a.turn > 0 ? Math.max(0, Math.sin(Math.PI * clamp(a.turn * 2, 0, 1))) : 0, tr = a.turn > 0 ? Math.max(0, Math.sin(Math.PI * clamp(a.turn * 2 - 1, 0, 1))) : 0;
  const idle = 1 - mv, brace = Math.max(a.hurt * 0.75, a.brace || 0), w = lerp(0.165, 0.105, mv) + 0.03 * brace * idle + 0.02 * heavy;
  let bx = -w + lx * FA.u * mv, bz = lerp(-0.30, -0.145, mv) + lz * FA.u * mv;
  P.fLx = bx * ct - bz * st; P.fLz = bx * st + bz * ct; P.fLy = FA.h * mv + tl * 0.06 * idle; P.fLp = FA.fp * mv - tl * 0.2 * idle;
  bx = w + lx * FB.u * mv; bz = lerp(0.04, -0.145, mv) + lz * FB.u * mv;
  P.fRx = bx * ct - bz * st; P.fRz = bx * st + bz * ct; P.fRy = FB.h * mv + tr * 0.06 * idle; P.fRp = FB.fp * mv - tr * 0.2 * idle;
  const aim = Math.max(a.ads, a.alert), sway = Math.sin(t * 0.55) * idle, breath = Math.sin(t * 1.7), c2 = Math.cos(4 * Math.PI * (a.phase - duty * 0.5)), s1 = Math.sin(2 * Math.PI * a.phase), c1 = Math.cos(2 * Math.PI * a.phase);
  const lean = (0.03 + 0.045 * sp) * mv * (fwd < 0 ? 0.4 : 1) + a.accLean;
  P.tw = tw; P.k = 0; P.lie = 0; P.toe = -0.5; P.fx = 0; P.fy = 0; P.fz = 0;
  P.hipX = 0.016 * sway - mx * lean * 0.2 + 0.016 * mv * s1 * ct;
  P.hipY = 1.006 - 0.032 - 0.028 * aim * idle - 0.085 * brace - mv * (0.018 + 0.045 * run) + lerp(0.014, -0.034, run) * c2 * mv + breath * 0.0025;
  P.hipZ = -mz * lean * 0.2 - 0.075 * idle + 0.02 * brace;
  P.hipYaw = -0.14 * mv * c1 * fwd; P.hipPitch = (-0.05 - 0.10 * brace) - 0.05 * mv * Math.max(0, fwd);
  P.hipRoll = 0.02 * sway + 0.05 * mv * s1;
  P.leanX = mz * lean - 0.075 - 0.055 * aim - 0.10 * brace; P.leanZ = -mx * lean;
  P.chestYaw = -0.33 - P.hipYaw * 0.55 + 0.02 * Math.sin(t * 0.4) * idle;
  P.chestPitch = a.pitch * 0.42 + breath * 0.010 * (1 + brace); P.chestRoll = -0.03 * mv * s1;
  const scan = 0.22 * (ease(0.5 + Math.sin(t * 0.42) * 1.3) * 2 - 1) * idle * (1 - aim);
  P.headYaw = scan + 0.02 * Math.sin(t * 0.9); P.headPitch = a.pitch * 0.92 - 0.05 - 0.05 * aim - 0.05 * brace; P.headRoll = -0.10 * aim - 0.02; P.neck = 0.012 * aim;
  // the weapon: level with the eye line when it means it, muzzle a hand lower while it only watches or runs
  const low = (1 - aim) * (0.55 + 0.45 * mv * run);
  P.gunYaw = 0.10 * low + 0.018 * mv * s1; P.gunPitch = a.pitch - 0.40 * low + 0.010 * breath * (1 - 0.5 * aim); P.gunRoll = -0.05 + 0.10 * low;
  P.gunBack = 0; P.gunUp = 0.03 * aim - 0.045 * low + 0.006 * mv * Math.sin(4 * Math.PI * a.phase + 0.6) + breath * 0.002; P.gunSide = 0.004 * mv * s1;
  P.drop = 0; P.limp = 0; { const s = 0.075 * idle; P.hipZ += s; P.fLz += s * ct; P.fRz += s * ct; P.fLx -= s * st; P.fRx -= s * st; }
  // recoil: into the shoulder, the muzzle climbs, the chest gives a little
  const k = a.kick, r = a.rec, amp = a.recAmp;
  P.gunBack += 0.026 * k * amp + 0.008 * r; P.gunPitch += 0.030 * k * amp + 0.012 * r; P.gunYaw += 0.008 * k * a.kickSide;
  P.chestPitch += 0.014 * k * amp + 0.010 * r; P.headPitch += 0.008 * k * amp; P.hipZ += 0.006 * r; P.chestYaw -= 0.012 * k * amp;
  // a hit: the zone decides what gives
  const f = a.flinch, fk = a.flinchK, z = a.hitZone;
  if (f > 0.002) {
    const head = z === 'head', leg = z === 'legs', belly = z === 'belly', body = head ? 0.4 : leg ? 0.35 : 1;
    P.leanX += a.pushZ * f * 0.26 * body - (belly ? 0.34 * f : 0); P.leanZ -= a.pushX * f * 0.26 * body;
    P.hipX += a.pushX * fk * 0.05; P.hipZ += a.pushZ * fk * 0.05 + (belly ? 0.07 * fk : 0); P.hipY -= (leg ? 0.17 : belly ? 0.08 : 0.035) * f;
    if (leg) { P.hipRoll += 0.22 * f * a.kickSide; P.leanX -= 0.16 * f; }
    P.chestYaw += (head ? 0.05 : 0.24) * f * (a.pushX >= 0 ? -1 : 1);
    P.headPitch += (head ? 0.62 * (a.pushZ >= 0 ? 1 : -0.7) : -0.14) * f; P.headRoll -= a.pushX * fk * (head ? 0.4 : 0.12); P.headYaw -= a.pushX * fk * (head ? 0.35 : 0.1);
    P.gunPitch -= (leg || belly ? 0.26 : 0.10) * f; P.gunYaw -= a.pushX * fk * 0.14; P.gunUp -= 0.03 * f;
  }
  if (a.hurt > 0.05) { const g = a.hurt * mv * Math.max(0, s1); P.hipY -= 0.035 * g; P.leanZ += 0.05 * g; }        // it favours one leg
  if (ts < 0.8) { const d = 1 - ease(ts / 0.8); P.hipY -= 0.30 * d; P.leanX -= 0.30 * d; P.headPitch -= 0.25 * d; P.gunPitch -= 0.5 * d; P.hipZ += 0.04 * d; }   // arriving: up out of a crouch
}
/** Shut down. way 0: knees, then forward; 1: knees, then onto its side; 2: straight over backwards (a head hit). */
function poseDown(a, t) {
  const way = a.downWay, side = a.seed > 0.5 ? 1 : -1, ct = Math.cos(P.tw), st = Math.sin(P.tw), l = (n, v, k) => { P[n] = lerp(P[n], v, k); };
  const foot = (s, x, z, y, p, k) => { const L = s < 0 ? 'fL' : 'fR'; l(L + 'x', x * ct - z * st, k); l(L + 'z', x * st + z * ct, k); l(L + 'y', y, k); l(L + 'p', p, k); };
  const dead = ease(t / 0.18); P.chestPitch *= 1 - dead; P.leanX = lerp(P.leanX, -0.12, dead); P.leanZ *= 1 - dead; P.hipYaw *= 1 - dead;
  P.limp = ease((t - 0.10) / 0.45); P.drop = Math.max(0, t - 0.16);
  if (way < 2) {
    const k1 = fall(t / 0.46), k2 = fall((t - 0.42) / 0.50), set = Math.max(0, Math.sin(Math.PI * clamp((t - 0.92) / 0.28, 0, 1)));
    l('hipY', 0.50, k1); l('hipZ', -0.02, k1); l('hipPitch', 0.10, k1); l('headPitch', -0.55, k1);
    foot(-1, -0.15, 0.30, 0.02, -1.25, k1); foot(1, 0.15, 0.36, 0.02, -1.25, k1);
    if (way === 0) {
      l('hipY', 0.165 + 0.012 * set, k2); l('hipZ', -0.34, k2); P.fx = -1.47 * k2; P.fz = side * 0.16 * k2; l('leanX', 0.03, k2); l('chestYaw', -0.1 * side, k2); l('headPitch', 0.12, k2); l('headYaw', side * 0.9, k2); l('headRoll', 0, k2);
      P.lie = k2; P.toe = -1.15; foot(-1, -0.17, 0.52, 0.095, -1.45, k2); foot(1, 0.21, 0.40, side > 0 ? 0.13 : 0.095, -1.45, k2);
    } else {
      l('hipY', 0.20 + 0.010 * set, k2); l('hipZ', -0.12, k2); l('hipX', side * 0.24, k2); P.fz = -side * 1.42 * k2; P.fx = -0.18 * k2; l('chestYaw', side * 0.25, k2); l('leanX', -0.30, k2); l('headRoll', -side * 0.18, k2); l('headPitch', -0.30, k2);
      P.lie = k2; P.toe = -0.45; foot(-1, side * (side < 0 ? -0.50 : -0.42), side < 0 ? 0.12 : -0.04, side < 0 ? 0.075 : 0.13, -0.5, k2); foot(1, side * (side < 0 ? -0.42 : -0.50), side < 0 ? -0.04 : 0.12, side < 0 ? 0.13 : 0.075, -0.5, k2);
    }
  } else {
    const k1 = fall(t / 0.36), k2 = fall((t - 0.26) / 0.52), set = Math.max(0, Math.sin(Math.PI * clamp((t - 0.78) / 0.28, 0, 1)));
    l('headPitch', 0.7 * (1 - 0.5 * k2), ease(t / 0.09)); l('hipY', 0.62, k1); l('hipZ', 0.16, k1); l('leanX', 0.24, k1);
    l('hipY', 0.195 + 0.014 * set, k2); l('hipZ', 0.42, k2); P.fx = 1.46 * k2; P.fz = side * 0.10 * k2; l('leanX', 0.02, k2); l('chestYaw', side * 0.12, k2); l('headYaw', side * 0.5, k2); l('headPitch', 0.05, k2);
    P.lie = k2; P.toe = -0.42; foot(-1, -0.17, side > 0 ? -0.24 : -0.42, 0.08, 0.2, k2); foot(1, 0.20, side > 0 ? -0.42 : -0.26, 0.08, 0.2, k2);
  }
  P.k = 1;
}
const out3 = (a, v, o, c, s) => { const k = a.size; a.pt[o] = a.x + (v.x * c + v.z * s) * k; a.pt[o + 1] = v.y * k; a.pt[o + 2] = a.z + (v.z * c - v.x * s) * k; };
const local = (i, parent) => T.p[i].copy(OFF[i]).applyQuaternion(T.q[parent]).add(T.p[parent]);

/** P -> bone rows in u.uB; leaves face, muzzle, chest and feet (arena space) on the actor. */
function solve(a, u) {
  const q = T.q, p = T.p, e = T.e;
  T.F.setFromEuler(e.set(P.fx, P.fy, P.fz, 'YXZ'));
  // trunk
  q[B.hips].setFromEuler(e.set(P.hipPitch, -P.tw * (1 - 0.7 * P.k) + P.hipYaw, P.hipRoll, 'YXZ')).premultiply(T.F);
  const lean = Math.hypot(P.leanX, P.leanZ);
  T.C.setFromEuler(e.set(P.chestPitch, P.chestYaw, P.chestRoll, 'XYZ'));
  if (lean > 1e-4) T.C.premultiply(T.A.setFromAxisAngle(T.a.set(P.leanX / lean, 0, P.leanZ / lean), lean));
  q[B.chest].copy(T.C).premultiply(T.F); q[B.spine].copy(q[B.hips]).slerp(q[B.chest], 0.5);
  p[B.hips].set(P.hipX, P.hipY, P.hipZ); local(B.spine, B.hips); local(B.chest, B.spine);
  q[B.head].setFromEuler(e.set(P.headPitch, P.headYaw, P.headRoll, 'YXZ')).premultiply(T.F);
  q[B.neck].copy(q[B.chest]).slerp(q[B.head], 0.5); local(B.neck, B.chest); local(B.head, B.neck); p[B.head].z -= P.neck;
  // the weapon hangs on the shoulder pocket and points along the aim, whatever the trunk does; let go, it falls and lies
  const g = B.gun; q[g].setFromEuler(e.set(P.gunPitch, P.gunYaw, P.gunRoll, 'YXZ')).premultiply(T.F);
  T.a.copy(H.butt).applyQuaternion(q[B.chest]).add(p[B.chest]);
  p[g].set(P.gunSide, P.gunUp, P.gunBack - BUTT_Z).applyQuaternion(q[g]).add(T.a);
  if (P.drop > 0) {
    const s = a.seed > 0.5 ? 1 : -1, y0 = p[g].y, t = P.drop, land = Math.sqrt(Math.max(0.05, a.gunY - 0.05) / 4.6), k = clamp(t / land, 0, 1);
    T.G.setFromEuler(e.set(0.02, 0.5 * s + a.seed, 1.50 * s, 'YXZ')); q[g].copy(a.gunQ).slerp(T.G, ease(k * 1.05));
    p[g].set(a.gunX + 0.20 * s * k, Math.max(0.045, a.gunY - 4.6 * t * t), a.gunZ - 0.10 * k);
    if (k >= 1) p[g].y = 0.045 + 0.02 * Math.max(0, Math.sin(Math.PI * clamp((t - land) / 0.16, 0, 1)));
    if (y0 < -9) p[g].y = y0;
  } else { a.gunX = p[g].x; a.gunY = p[g].y; a.gunZ = p[g].z; if (!a.gunQ) a.gunQ = new THREE.Quaternion(); a.gunQ.copy(q[g]); }
  // arms
  a.reach = 0;
  for (let i = 0; i < 2; i++) {
    const S_ = i ? 'R' : 'L', s = i ? 1 : -1, cl = B['clav' + S_], ua = B['uarm' + S_], fa = B['farm' + S_], tw = B['ftw' + S_], ha = B['hand' + S_], h = H[S_];
    q[cl].copy(q[B.chest]).multiply(BIND_Q[cl]); local(cl, B.chest); local(ua, cl);
    q[ha].copy(q[g]).multiply(h.q); p[ha].copy(h.p).applyQuaternion(q[g]).add(p[g]);
    if (P.limp > 0) {                   // the hands let go: out to the sides, on the floor, never through it
      T.a.set(s * (0.30 + 0.06 * a.seed), -0.02 - 0.20 * (i ? a.seed : 1 - a.seed), -0.16 + 0.10 * P.fx).applyQuaternion(q[B.chest]).add(p[B.chest]);
      if (P.k) T.a.y = Math.max(0.055, Math.min(T.a.y - 0.25 * P.limp, 0.6));
      T.b.copy(p[ha]); if (P.drop > 0 && a.handP) T.b.copy(a.handP[i]);
      p[ha].copy(T.b).lerp(T.a, P.limp);
    } else { if (!a.handP) { a.handP = [new THREE.Vector3(), new THREE.Vector3()]; a.handQ = [new THREE.Quaternion(), new THREE.Quaternion()]; } a.handP[i].copy(p[ha]); a.handQ[i].copy(q[ha]); }
    const po = POLE[S_]; T.c.set(po[0], po[1], po[2]).applyQuaternion(q[B.chest]); if (P.k) {                  // lying: the elbow goes out along the floor
      T.d.set(s * 0.8, 0, -0.55).applyQuaternion(q[B.chest]); T.d.y = 0; T.d.normalize(); T.d.y = 0.25; T.c.lerp(T.d, P.limp);
      if (p[ua].y < 0.12) p[ua].y = 0.12;
    }
    a.reach = Math.max(a.reach, ik2(q[ua], q[fa], p[ua], p[ha], T.c, L_UARM, L_FARM, true));
    p[fa].set(0, -L_UARM, 0).applyQuaternion(q[ua]).add(p[ua]); p[ha].set(0, -L_FARM, 0).applyQuaternion(q[fa]).add(p[fa]);
    // half of the hand's turn goes into the forearm
    if (P.limp > 0) q[ha].slerp(T.A.copy(q[fa]).multiply(H.rest[i]), P.limp);          // a loose hand hangs as it was built
    T.A.copy(q[fa]).conjugate().multiply(q[ha]); let d = 2 * Math.atan2(T.A.y, T.A.w) - H.twist[i]; d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
    const half = (H.twist[i] + clamp(d, -2.4, 2.4)) / 2;
    q[tw].copy(q[fa]).multiply(T.B.setFromAxisAngle(T.Y, half)); p[tw].copy(p[fa]).add(p[ha]).multiplyScalar(0.5);
  }
  // legs: the ball of the foot is planted, the ankle follows, the toes stay flat while the heel lifts
  a.legReach = 0;
  for (let i = 0; i < 2; i++) {
    const L = !i, S_ = i ? 'R' : 'L', s = i ? 1 : -1, th = B['thigh' + S_], sh = B['shin' + S_], fo = B['foot' + S_], to = B['toe' + S_];
    const fx = L ? P.fLx : P.fRx, fy = L ? P.fLy : P.fRy, fz = L ? P.fLz : P.fRz, fp = L ? P.fLp : P.fRp, yaw = -P.tw - s * FOOT_YAW;
    q[fo].setFromEuler(e.set(fp, yaw, 0, 'YXZ')); q[to].setFromEuler(e.set(Math.max(fp, P.k ? fp * 0.8 : 0), yaw, 0, 'YXZ'));
    T.a.set(OFF[to].x, -0.102, OFF[to].z).applyQuaternion(q[fo]);
    const heel = fp > 0 && !P.k ? 0.22 * Math.sin(fp) : 0;
    p[fo].set(fx - T.a.x, fy + heel - T.a.y, fz - T.a.z);
    if (P.lie > 0) { T.d.set(fx, fy, fz); p[fo].lerp(T.d, P.lie); }
    local(th, B.hips);
    T.c.set(s * 0.20, 0.0, -1).applyQuaternion(q[B.hips]); T.d.set(0, 0, -0.9).applyQuaternion(T.A.setFromEuler(e.set(0, yaw, 0))); T.c.add(T.d); if (P.k) { T.d.set(s * 0.5, 0, -0.6).applyQuaternion(q[B.hips]); T.d.y = Math.max(T.d.y, 0.1); T.c.lerp(T.d, P.lie); }
    a.legReach = Math.max(a.legReach, ik2(q[th], q[sh], p[th], p[fo], T.c, L_THIGH, L_SHIN, false));
    p[sh].set(0, -L_THIGH, 0).applyQuaternion(q[th]).add(p[th]); p[fo].set(0, -L_SHIN, 0).applyQuaternion(q[sh]).add(p[sh]);
    if (P.lie > 0) { T.B.copy(q[sh]).multiply(T.A.setFromAxisAngle(T.X, P.toe)); q[fo].slerp(T.B, P.lie); q[to].slerp(T.B, P.lie); }
    local(to, fo);
  }
  // rows
  const M = u.uB.value;
  for (let i = 0; i < N; i++) {
    T.A.copy(BIND_Q[i]).conjugate().premultiply(q[i]); const x = T.A.x, y = T.A.y, z = T.A.z, w = T.A.w, b = BIND_P[i], o = i * 12;
    const r0 = 1 - 2 * (y * y + z * z), r1 = 2 * (x * y - w * z), r2 = 2 * (x * z + w * y), r4 = 2 * (x * y + w * z), r5 = 1 - 2 * (x * x + z * z), r6 = 2 * (y * z - w * x), r8 = 2 * (x * z - w * y), r9 = 2 * (y * z + w * x), r10 = 1 - 2 * (x * x + y * y);
    M[o] = r0; M[o + 1] = r1; M[o + 2] = r2; M[o + 3] = p[i].x - (r0 * b.x + r1 * b.y + r2 * b.z);
    M[o + 4] = r4; M[o + 5] = r5; M[o + 6] = r6; M[o + 7] = p[i].y - (r4 * b.x + r5 * b.y + r6 * b.z);
    M[o + 8] = r8; M[o + 9] = r9; M[o + 10] = r10; M[o + 11] = p[i].z - (r8 * b.x + r9 * b.y + r10 * b.z);
  }
  // points in arena space
  const yaw = -a.bodyYaw * DEG, c = Math.cos(yaw), sn = Math.sin(yaw);
  out3(a, T.a.set(0, 0.04, -0.13).applyQuaternion(q[B.head]).add(p[B.head]), 0, c, sn);
  out3(a, T.a.set(0, BORE_Y, MUZZLE_Z).applyQuaternion(q[g]).add(p[g]), 3, c, sn);
  out3(a, p[B.chest], 6, c, sn);
  T.a.set(0, 0, -1).applyQuaternion(q[B.head]); a.pt[9] = T.a.x * c + T.a.z * sn; a.pt[10] = T.a.y; a.pt[11] = -T.a.x * sn + T.a.z * c;
  for (let i = 0; i < 2; i++) { const fo = B[i ? 'footR' : 'footL']; out3(a, T.a.set(0, -0.06, -0.06).applyQuaternion(q[fo]).add(p[fo]), 12 + i * 3, c, sn); }
  out3(a, p[B.hips], 18, c, sn);
}

export const Trooper = {
  want, make, dress, poseStand, poseDown, solve, stride,
  ready: () => S.state === 2,
  onReady: (f) => { if (S.state === 2) f(); else S.onReady.push(f); },
  geometry: (lod, heavy) => S.geo[lod][heavy ? 1 : 0],
  _inflate: inflate, _p: () => T && T.p, _b: B,
  info: () => ({ state: ['idle', 'loading', 'ready', 'failed'][S.state], err: S.err, ms: S.ms, tris: S.geo.map((g) => g.map((x) => x.userData.tris)) }),
};
