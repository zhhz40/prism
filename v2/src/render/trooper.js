// Prism Tag v2 - the armed figures: opponents, the five who lead them, and the players of the training yard. The model, its two
// pictures and the bind pose are in assets/trooper-pack.js (made by tools/trooper, loaded beside the page, see figuresDue in actors.js);
// until it is there Actors draws its stand-ins. This module owns the pack, the geometry (one set of vertices; every level,
// weapon and leader is only a list of triangles, so a figure is one draw call), the materials and the colours.
// render/troopmove.js moves the bones, render/actors.js says what happens to whom.
/* global THREE */
import { clamp, lerp } from '../core/util.js';
import { setBind, move, memory, stride, shapeOf, HOLD, BUILD, bones, count, pose, shot, shove, reload, reset, pickWay, breakPlate, bindPlace, B } from './troopmove.js';

const S = { state: 0, at: null, idx: null, sets: null, geo: new Map(), tex: [], err: '', ms: 0, onReady: [], tile: null };
export const LEVELS = 4;

// ------------------------------------------------------------------------------------------------ colours (linear)
// slot: 0 cloth, 1 webbing, 2 hard shell, 3 polymer, 4 leather (boots and gloves: dark, or they read as bare feet and hands), 5 lens, 6 team patch, 7 knit, 8 gun metal, 9 lamp, 10 gun furniture,
// 11 gun accent; 12 and 13 are the second colours of cloth and webbing, 14 the mask (else a hard shell like the helmet)
const DARK = [0.034, 0.034, 0.036], GUN = [0.058, 0.060, 0.064], FURN = [0.036, 0.037, 0.040], ACC = [0.30, 0.17, 0.060], LENS = [0.016, 0.018, 0.022];
/** Three kinds of glass before the eyes: smoke, amber, sea green. */
const GLASS = [LENS, [0.029, 0.019, 0.010], [0.011, 0.021, 0.023]];
const DUST = [0.30, 0.255, 0.19], BARE = [0.27, 0.27, 0.26, 0];
/** Uniforms as cloth is really dyed. a: the ground colour of the camouflage, b: its large shapes, c: the small dark ones, d: pale flecks; gear: nylon webbing, shell: painted helmet,
 *  mask and pads, skin: leather, knit: the wrap round the neck. cut: how much of the pattern shows (a plain uniform has little). */
export const LOOKS = [
  { id: 'olive', a: [0.118, 0.128, 0.064], b: [0.082, 0.056, 0.033], c: [0.022, 0.021, 0.017], d: [0.300, 0.246, 0.140], gear: [0.105, 0.098, 0.058], gearB: [0.084, 0.076, 0.046], shell: [0.066, 0.072, 0.044], skin: [0.046, 0.036, 0.027], knit: [0.050, 0.052, 0.043], cut: 1 },
  { id: 'sand', a: [0.385, 0.305, 0.196], b: [0.235, 0.170, 0.102], c: [0.105, 0.074, 0.046], d: [0.500, 0.430, 0.310], gear: [0.215, 0.160, 0.094], gearB: [0.180, 0.132, 0.078], shell: [0.285, 0.228, 0.150], skin: [0.056, 0.043, 0.031], knit: [0.150, 0.122, 0.088], cut: 0.9 },
  { id: 'grey', a: [0.196, 0.204, 0.210], b: [0.098, 0.104, 0.112], c: [0.027, 0.029, 0.033], d: [0.340, 0.350, 0.355], gear: [0.046, 0.048, 0.052], gearB: [0.036, 0.038, 0.042], shell: [0.082, 0.086, 0.092], skin: [0.034, 0.034, 0.037], knit: [0.042, 0.043, 0.046], cut: 1 },
  { id: 'navy', a: [0.046, 0.057, 0.088], b: [0.028, 0.035, 0.055], c: [0.012, 0.015, 0.021], d: [0.074, 0.088, 0.124], gear: [0.033, 0.036, 0.043], gearB: [0.025, 0.028, 0.034], shell: [0.036, 0.042, 0.055], skin: [0.027, 0.027, 0.031], knit: [0.034, 0.038, 0.048], cut: 0.8 },
];
/** The five: their own cloth and armour, so nobody mistakes one for another across a room. Their plates are painted steel: where the paint is chipped (bare) it shines. */
const STEEL = [0.25, 0.25, 0.26, 1];
export const BOSS_LOOKS = {
  anvil: { a: [0.095, 0.082, 0.078], b: [0.055, 0.047, 0.045], gear: [0.070, 0.062, 0.058], gearB: [0.055, 0.050, 0.047], shell: [0.128, 0.040, 0.031], skin: [0.032, 0.027, 0.024], knit: [0.045, 0.040, 0.038], bare: STEEL, cut: 0.6 },
  mauler: { a: [0.190, 0.155, 0.110], b: [0.110, 0.086, 0.060], gear: [0.105, 0.072, 0.046], gearB: [0.085, 0.058, 0.038], shell: [0.205, 0.094, 0.034], skin: [0.052, 0.039, 0.029], knit: [0.080, 0.060, 0.045], bare: STEEL, cut: 0.8 },
  lancer: { a: [0.105, 0.092, 0.135], b: [0.060, 0.052, 0.080], gear: [0.075, 0.066, 0.092], gearB: [0.060, 0.054, 0.074], shell: [0.128, 0.116, 0.166], skin: [0.032, 0.028, 0.036], knit: [0.125, 0.070, 0.205], bare: STEEL, cut: 0.6 },
  tempest: { a: [0.150, 0.185, 0.225], b: [0.080, 0.105, 0.135], gear: [0.085, 0.100, 0.120], gearB: [0.070, 0.083, 0.100], shell: [0.235, 0.270, 0.305], skin: [0.038, 0.041, 0.046], knit: [0.080, 0.095, 0.115], bare: STEEL, cut: 0.7 },
  colossus: { a: [0.075, 0.072, 0.066], b: [0.045, 0.043, 0.040], gear: [0.085, 0.074, 0.054], gearB: [0.068, 0.060, 0.046], shell: [0.176, 0.138, 0.076], skin: [0.036, 0.031, 0.025], knit: [0.050, 0.047, 0.042], bare: STEEL, cut: 0.6 },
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
  { const k = D.bones.indexOf('neck'), r = D.bind.neck; S.mid = [k * 3, k * 3 + 1, k * 3 + 2, r[3].toFixed(4), r[7].toFixed(4), r[11].toFixed(4)]; }   // where the neck is, for the middle tier's line
  const raw = inflate(bytesOf(D.geo), D.raw), n = D.verts, un = (v) => (v & 1 ? -(v + 1) / 2 : v / 2); let o = 0;
  const c16 = () => { const a = new Uint16Array(n); let v = 0; for (let i = 0; i < n; i++) a[i] = v += un(raw[o + i] | raw[o + n + i] << 8); o += 2 * n; return a; };
  const c8 = () => { const a = new Uint8Array(n); let v = 0; for (let i = 0; i < n; i++) a[i] = v = (v + raw[o + i]) & 255; o += n; return a; }, r8 = () => { const a = raw.subarray(o, o + n); o += n; return a; };
  const P3 = [c16(), c16(), c16()], U = [c16(), c16()], nx = c8(), ny = c8(), tx = c8(), ty = c8(), slot = r8(), J = [r8(), r8(), r8()], w0 = r8(), w1 = r8();
  const pm = (1 << D.bits[0]) - 1, um = 65535 / ((1 << D.bits[1]) - 1), pos = new Float32Array(n * 3), uv = new Uint16Array(n * 2), jo = new Uint8Array(n * 4), we = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = D.lo[k] + (D.hi[k] - D.lo[k]) * P3[k][i] / pm; jo[i * 4 + k] = J[k][i]; }
    uv[i * 2] = Math.round(U[0][i] * um); uv[i * 2 + 1] = Math.round(U[1][i] * um); jo[i * 4 + 3] = slot[i] & 127;
    if (jo[i * 4 + 3] === 2 && pos[i * 3 + 2] < -0.12 && pos[i * 3 + 1] > 1.57 && pos[i * 3 + 1] < 1.7) jo[i * 4 + 3] = 14;
    const a = Math.round(w0[i] * 255 / 31), b = Math.round(w1[i] * 255 / 31); we[i * 4] = a; we[i * 4 + 1] = Math.min(b, 255 - a); we[i * 4 + 2] = w0[i] + w1[i] >= 31 ? 0 : Math.max(0, 255 - a - b); if (!we[i * 4 + 2]) we[i * 4 + 1] = 255 - a;
  }
  const idx = new Uint16Array(D.idx), full = D.sets, end = Math.max(...Object.values(full).map((r) => r[0][0] + r[0][1])); let top = 0, prev = 0;
  for (let i = 0; i < D.idx; i++) { const c = raw[o + i] | raw[o + D.idx + i] << 8; if (i < end) { prev = top - c; if (!c) top++; } else prev += un(c); idx[i] = prev; }
  S.at = {
    position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(octa(nx, ny, 63, n, null), 4, true), aTan: new THREE.BufferAttribute(octa(tx, ty, 31, n, slot), 4, true),
    uv: new THREE.BufferAttribute(uv, 2, true), aJoint: new THREE.BufferAttribute(jo, 4), aWeight: new THREE.BufferAttribute(we, 4, true),
  };
  S.at.aHull = new THREE.BufferAttribute(smooth(pos, S.at.normal.array, n), 3, true);
  // every corner of the last level once more, marked by a side of the relief of 0: the ring round a far man on the middle tier (lightVert)
  const far = S.far = new Uint16Array(n), own = []; for (const k in full) { const r = full[k][3]; for (let i = r[0]; i < r[0] + r[1]; i++) if (!far[idx[i]]) far[idx[i]] = n + own.push(idx[i]) - 1; }
  for (const k in S.at) { const q = S.at[k], c = q.itemSize, a = new q.array.constructor((n + own.length) * c); a.set(q.array); own.forEach((v, i) => { for (let e = 0; e < c; e++) a[(n + i) * c + e] = k === 'aTan' && e > 2 ? 0 : q.array[v * c + e]; }); S.at[k] = new THREE.BufferAttribute(a, c, q.normalized); }
  S.idx = idx; S.sets = full; S.geo.clear();
}
/** One direction for every corner that lies at the same point: the mean of their normals. The outline is pushed out along it and stays closed at hard edges. */
function smooth(pos, nrm, n) {
  const at = new Map(), sum = [], own = new Int32Array(n), out = new Int8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = Math.round(pos[i * 3] * 4000) + ':' + Math.round(pos[i * 3 + 1] * 4000) + ':' + Math.round(pos[i * 3 + 2] * 4000); let j = at.get(k);
    if (j === undefined) { j = sum.length / 3; at.set(k, j); sum.push(0, 0, 0); }
    own[i] = j; for (let c = 0; c < 3; c++) sum[j * 3 + c] += nrm[i * 4 + c];
  }
  for (let i = 0; i < n; i++) { const j = own[i] * 3, l = 127 / (Math.hypot(sum[j], sum[j + 1], sum[j + 2]) || 1); for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(sum[j + c] * l); }
  return out;
}
const HEAVY = { anvil: 1, colossus: 1 };
/** Kit that not everybody wears (lists of their own in the pack) and the four ways a man is fitted out: all of it, light, for the long way, for the door. */
const BODY_KIT = ['hol', 'radio', 'knee', 'mags', 'belt'];
export const KITS = [['wrap', 'pack', 'ears', ...BODY_KIT], ['ears', 'hol', 'radio', 'mags', 'belt'], ['wrap', 'pack', 'knee', 'mags', 'belt'], ['pack', 'ears', 'hol', 'radio', 'knee', 'belt']];
/** One figure: body, what it carries, and either the common helmet and one of the kits or a leader's own. Built when first asked for. ring: with the ring of a far man (the last level alone has one). */
export function geometry(lod, gun, boss, kit, ring) {
  const own = boss && S.sets['b:' + boss], k = own ? 0 : (kit | 0) % KITS.length, two = ring && lod > 2, id = lod + gun + (boss || '') + k + (two ? 'o' : ''); let g = S.geo.get(id);
  if (g) return g;
  const wears = (own ? [...BODY_KIT.map((n) => 'k:' + n), 'b:' + boss] : ['std', ...KITS[k].map((n) => 'k:' + n)]).filter((n) => S.sets[n]); if (HEAVY[boss]) wears.push('hv');
  const parts = ['base', ...wears, 'g:' + (S.sets['g:' + gun] ? gun : 'rifle')].map((n) => S.sets[n][lod]), n = parts.reduce((s, r) => s + r[1], 0), a = new Uint16Array(two ? 2 * n : n); let o = 0;
  for (const r of parts) { a.set(S.idx.subarray(r[0], r[0] + r[1]), o); o += r[1]; }
  if (two) for (; o < 2 * n; o++) a[o] = S.far[a[o - n]];
  g = new THREE.BufferGeometry(); for (const k2 in S.at) g.setAttribute(k2, S.at[k2]);
  g.setIndex(new THREE.BufferAttribute(a, 1)); g.userData.tris = a.length / 3; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.45); S.geo.set(id, g); return g;
}
/** A patch of weave that repeats (58 mm): rg = the relief of ripstop cloth, threads of 2.4 mm with a stronger one every 7 mm (a little coarser than life: a phone shows no finer); ba = that of ribbed nylon webbing.
 *  Drawn here, so it costs no download; the small copies of it are flat, so nothing flickers at a distance. */
function weave() {
  const N = 256, a = new Uint8Array(N * N * 4), h = new Float32Array(N * N), g = new Float32Array(N * N), W = 24; let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const jx = Array.from({ length: W }, () => rnd()), jy = Array.from({ length: W }, () => rnd()), jr = Array.from({ length: 16 }, () => rnd());
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * W, v = y / N * W, i = Math.floor(u), j = Math.floor(v), over = (i + j) & 1, fu = Math.abs(u - i - 0.5) * 2, fv = Math.abs(v - j - 0.5) * 2, rip = i % 3 === 0 || j % 3 === 0;
    h[y * N + x] = (over ? (1 - fu * fu) * (0.7 + 0.3 * (1 - fv * fv)) : (1 - fv * fv) * (0.7 + 0.3 * (1 - fu * fu))) * (rip ? 1.8 : 1) * (0.8 + 0.4 * (over ? jx[i] : jy[j]));
    const q = y / N * 16, k = Math.floor(q), fq = Math.abs(q - k - 0.5) * 2, t = x / N * 64 + (k & 1) * 0.5, ft = Math.abs(t - Math.floor(t) - 0.5) * 2;
    g[y * N + x] = Math.sqrt(Math.max(0, 1 - fq * fq)) * (0.82 + 0.18 * (1 - ft * ft)) * (0.85 + 0.3 * jr[k]);
  }
  const at = (f, x, y) => f[((y + N) % N) * N + (x + N) % N];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = (y * N + x) * 4;
    a[o] = clamp(128 - (at(h, x + 1, y) - at(h, x - 1, y)) * 150, 0, 255); a[o + 1] = clamp(128 - (at(h, x, y + 1) - at(h, x, y - 1)) * 150, 0, 255);
    a[o + 2] = clamp(128 - (at(g, x + 1, y) - at(g, x - 1, y)) * 170, 0, 255); a[o + 3] = clamp(128 - (at(g, x, y + 1) - at(g, x, y - 1)) * 170, 0, 255);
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
uniform vec4 uB[${ROWS}];
uniform vec4 uWear;
vec4 tr0, tr1, tr2;
void trSkin() {
 int a = int(aJoint.x + 0.5)*3, b = int(aJoint.y + 0.5)*3, c = int(aJoint.z + 0.5)*3;
 tr0 = uB[a]*aWeight.x + uB[b]*aWeight.y + uB[c]*aWeight.z;
 tr1 = uB[a + 1]*aWeight.x + uB[b + 1]*aWeight.y + uB[c + 1]*aWeight.z;
 tr2 = uB[a + 2]*aWeight.x + uB[b + 2]*aWeight.y + uB[c + 2]*aWeight.z;
}
vec3 trDir(vec3 v) { return vec3(dot(tr0.xyz, v), dot(tr1.xyz, v), dot(tr2.xyz, v)); }
vec3 trPos(vec3 v) { vec4 p = vec4(v, 1.0); return vec3(dot(tr0, p), dot(tr1, p), dot(tr2, p)); }`;
// What a slot is made of. vTa: first colour, metal. vTb: second colour, roughness. vTr: place in the pictures, height above the sole (standing as modelled),
// kind: 0 camouflage cloth, 1 plain woven (webbing, knit; 1.25 the team patch), 2 leather, 3 hard (paint, polymer, steel), 4 lens, 5 lamp. vTm: the weave, how strong and which.
const VERT_VARY = `
varying vec4 vTr;
varying vec4 vTa;
varying vec4 vTb;
varying vec2 vTm;
#ifdef TR_MORE
varying vec3 vTp;
#endif`;
const VERT_SET = `
 int trS = int(aJoint.w + 0.5);
 vTa.rgb = uTint[trS]; if (trS > 13) trS = 2; vTb.rgb = trS < 2 ? uTint[trS + 12] : vTa.rgb;
 vTa.a = trS == 8 ? 0.66 : trS == 11 ? 0.35 : 0.0;
 vTb.a = trS == 0 ? 0.94 : trS == 1 ? 0.78 : trS == 2 ? 0.50 : trS == 3 ? 0.40 : trS == 4 ? 0.62 : trS == 5 ? 0.05 : trS == 6 ? 0.90 : trS == 7 ? 0.96 : trS == 8 ? 0.36 : trS == 10 ? 0.46 : 0.42;
 vTr = vec4(uv, position.y, trS == 0 ? 0.0 : trS == 1 || trS == 7 ? 1.0 : trS == 6 ? 1.25 : trS == 4 ? 2.0 : trS == 5 ? 4.0 : trS == 9 ? 5.0 : 3.0);
 vTm = vec2(trS == 0 || trS == 6 ? 0.6 : trS == 1 ? 0.7 : trS == 7 ? 0.8 : trS == 4 ? 0.14 : 0.0, trS == 1 || trS == 7 ? 1.0 : 0.0);
#ifdef TR_MORE
 float trU = clamp(position.y*0.6, 0.0, 1.0); trU *= trU; vTp = vec3(position.xz, trU*trU);
#endif`;
const FADE = `
 #ifdef TR_FADE
 { float trG = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); if (trG > uFade) discard; }
 #endif`;
// TR_MORE: what the two upper tiers have and the lowest leaves out. vTp: with vTr.z the place on the figure as it was modelled; z: how much of the veil (uVeil) lies there.
// uFx: a hit's light, armour, the lamp, the patch in the dark. uCut: how soft the printed edges are at this distance, how far the edges of the print are bent near by (middle tier), and how much of a hit's light
// falls on the whole man: evenly, along his edge. uMark: where he was hit (as modelled) and how fresh the dust there is.
// uWear: dust, how much of the pattern is left, how faded; w: how much of the line may fall inside the figure (LINE_LOW). uCloth: the small dark shapes and the pale flecks. uBare: what shows where paint is chipped (a = how much metal).
// uKeyHue, uAllHue: what the lamp's light and the light from all round are multiplied by, so that in a dim place only a part of their colour stays on a figure.
const FRAG_UNI = `
uniform sampler2D uMapA;
uniform sampler2D uMapB;
uniform float uFade;
uniform vec4 uFx;
uniform vec4 uCut;
uniform vec4 uWear;
uniform vec3 uCloth[2];
uniform vec4 uBare;
uniform vec3 uDust;
uniform vec3 uTeam;
uniform vec4 uFill;
uniform vec3 uKeyHue;
uniform vec3 uAllHue;
#ifdef TR_MORE
uniform vec4 uMark;
uniform vec4 uVeil;
#endif`;
// A hit: light on the spot (a hand wide) and a smudge of pale dust that stays for two seconds. Dust, never a dark or a red spot: that would be a wound.
const mark = (col, g) => ` float trHit = 0.0;
 #ifdef TR_MORE
 if (uMark.w > 0.0) {
  vec3 trQ = vec3(vTp.x, vTr.z, vTp.y) - uMark.xyz; float trR = dot(trQ, trQ); trHit = saturate(1.0 - trR*31.0); trHit *= trHit;
  ${col} = mix(${col}, uDust, uMark.w*0.6*saturate(0.57 - trR*357.0 + ${g}*1.14));
 }
 #endif`;
// uVeil: before a bright window, what the lens lays over a dark man, most at his head, and how much more of it gets round his outer edge.
const VEIL = (f) => `uVeil.rgb*(vTp.z*(1.0 + uVeil.w*${f}*max(vEdge.y, 0.0)))`;
const HIT_LIGHT = 'uFx.x * (uCut.z + 0.12 * trHit + uCut.w * ';
// The outline drawn in the figure's own shader. Vertex: x = how far the smoothed normal has turned away from the eye, y = whether it points away from
// the body's middle line (neck to feet) in the picture (the outer edge) or towards it, as the underside of an arm does (an edge inside the figure); and nothing on the trunk close to that line is an outer edge (a leg may stand on it). mv: the corner in view space, nv: the smoothed normal in view space.
const lineVert = (mv, nv) => ` { vec4 trC = vec4(${S.mid[3]}, ${S.mid[4]}, ${S.mid[5]}, 1.0); vec3 trNv = ${nv};
  vec2 trA = (modelViewMatrix*vec4(dot(uB[${S.mid[0]}], trC), dot(uB[${S.mid[1]}], trC), dot(uB[${S.mid[2]}], trC), 1.0)).xy, trD = modelViewMatrix[3].xy - trA;
  vec2 trO = ${mv}.xy - trA; float trT = clamp(dot(trO, trD)/max(dot(trD, trD), 1e-4), 0.0, 1.0); trO -= trD*trT; trT = length(trO)*(1.0 + trT) + (trT > 0.0 ? 0.17*saturate(trT*5.0 - 2.5) : 0.07);
  vEdge = vec2(dot(trNv, normalize(- ${mv}.xyz)), dot(trNv.xy, trO)/max(length(trNv.xy)*length(trO), 1e-4)*max(uWear.w, saturate(trT*12.5 - 1.1))); }`;
// Fragment: a line uHull.w px wide where x passes zero. abs(): on a hard edged part (gun, pouch) a whole face can have x below zero; it gets a thin line, not a red face.
// Laid flat behind the figure and pushed out: mv: the corner in view space, nv: the smoothed normal there, w: how far, in dots.
const flat = (mv, nv, w) => ` vec4 trI = projectionMatrix*${mv}, trZ = projectionMatrix*vec4(${mv}.xy, min(${mv}.z, modelViewMatrix[3].z - uHull.z*length(modelViewMatrix[0].xyz)), 1.0);
 vec2 trY = (projectionMatrix*vec4(${nv}, 0.0)).xy*uHull.xy; trY /= max(length(trY), 1e-6);
 gl_Position = vec4(trI.xy + trY/uHull.xy*(2.0*${w}*trI.w), trZ.z/trZ.w*trI.w, trI.w);`;
export const LINE_FRAG = 'uRim.a * smoothstep( uHull.w + 0.7, uHull.w - 0.7, abs( vEdge.x ) / max( fwidth( vEdge.x ), 0.004 ) ) * smoothstep( 0.6, 0.35, vEdge.x ) * smoothstep( 0.1, 0.4, vEdge.y )';
// The two lower tiers have no second figure for a far man, and there a dot covers a hand of him: so the line leaves out folds (the picture of the folds says so), faces that look at
// the camera, and most of the weapon (vTm.y). Not where he is so small that nobody sees a fold any more (uWear.w): there all of it helps to find him.
const FOLDS = (occ, v) => `saturate(${occ}*2.5 - 0.5)*saturate(3.4 - ${v}*4.0)`, LINE_LOW = LINE_FRAG + `*max(uWear.w, vTm.y*${FOLDS('a.b', 'v.z')})`;
/** The key light that reaches a dot: occ = how open it is (the picture of the folds, 1 = nothing near by), read as a cone round its normal; ndl = how the light stands to it. -> trSeen. */
export const KEY_SEEN = (occ, ndl) => ` float trQ = saturate(${ndl} * inversesqrt(max(1.0 - ${occ}, 0.0025))), trSeen = trQ*trQ;`;
const KEY = (occ, ndl) => KEY_SEEN(occ, ndl) + ` float trKey = 0.19 + 0.155 * ${occ} + 0.805*trSeen;`;            // three parts in ten do not mind where the light stands; as bright on the whole as before
/** How wide the line is, in dots of the picture, for a picture of `ratio` dots a point of the screen: about three quarters of a point. */
export const lineDots = (ratio) => Math.max(1.2, 0.78 * ratio);
// (trE1, trE2: printed edges are sharp, but never finer than a dot of the screen)
function bodyCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${SKIN_PARS}
attribute vec4 aTan;
attribute vec3 aHull;
uniform vec3 uTint[15];
varying vec2 vEdge;
varying vec4 vTan;${VERT_VARY}`)
    .replace('#include <beginnormal_vertex>', ' trSkin();\n vec3 objectNormal = trDir(normal);')
    .replace('#include <begin_vertex>', ` vec3 transformed = trPos(position);
 vTan = vec4(normalize(normalMatrix*trDir(aTan.xyz)), aTan.w);${VERT_SET}
 vec4 trMv = modelViewMatrix*vec4(transformed, 1.0);
${lineVert('trMv', 'normalize(normalMatrix * trDir(aHull))')}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${FRAG_UNI}
uniform sampler2D uTile;
uniform vec4 uRim;
uniform vec4 uHull;
varying vec2 vEdge;
varying vec4 vTan;${VERT_VARY}`)
    .replace('#include <tonemapping_fragment>', ` if (gl_FrontFacing) gl_FragColor.rgb = mix(gl_FragColor.rgb, uRim.rgb, ${LINE_FRAG}*max(uWear.w, ${FOLDS('trA.b', 'trV')}));      // not in the folds: a red line between vest and arm is no outline
#include <tonemapping_fragment>`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + FADE + `
 vec3 trA = texture2D(uMapA, vTr.xy).rgb, trB = texture2D(uMapB, vTr.xy).rgb; vec4 trD = texture2D(uTile, vTr.xy*72.0);
 vec2 trW = (mix(trD.rg, trD.ba, vTm.y)*2.0 - 1.0)*vTm.x;
 float trK = vTr.w, trC = step(trK, 0.5), trLe = step(1.5, trK)*step(trK, 2.5), trH = step(2.5, trK)*step(trK, 3.5), trLens = step(3.5, trK)*step(trK, 4.5);
 float trE1 = max(uCut.x, 0.8*fwidth(trB.b)), trE2 = max(uCut.x, 0.8*fwidth(trA.g));
 float tr1 = mix(trB.b, smoothstep(0.5 - trE1, 0.5 + trE1, trB.b), trC), tr2 = smoothstep(0.62 - trE2, 0.62 + trE2, trA.g), tr3 = 1.0 - smoothstep(0.30 - trE2, 0.30 + trE2, trA.g), trChip = smoothstep(0.5 - trE2, 0.5 + trE2, trA.g);
 if (! gl_FrontFacing) trA.rb *= vec2(0.7, 0.9);
 vec3 trCol = mix(vTa.rgb, vTb.rgb, tr1*uWear.y); trCol = mix(trCol, uCloth[0], tr2*trC*uWear.y); trCol = mix(trCol, uCloth[1], tr3*trC*uWear.y);
 trCol = mix(trCol, mix(trCol*1.45 + 0.012, uBare.rgb, uBare.a), trChip*trH*mix(0.5, 1.0, uBare.a)); trCol = mix(trCol, trCol*1.6 + 0.01, trChip*trLe*0.4);
 float trDust = uWear.x*min(1.0, trH*smoothstep(0.5, 0.95, trB.b) + trLe*smoothstep(0.62, 1.0, trB.b)*0.5 + (1.0 - trH - trLe - trLens)*smoothstep(0.46, 0.03, vTr.z)*smoothstep(0.40, 0.62, trA.r)*0.8);
 trCol = mix(trCol, uDust, trDust);
${mark('trCol', 'trA.g')}`)
    .replace('#include <color_fragment>', ' diffuseColor.rgb = trCol * (trA.r * 2.0 * uWear.z) * (1.0 - 0.6 * dot(trW, trW));')
    .replace('#include <roughnessmap_fragment>', ' float roughnessFactor = clamp(vTb.a + trH * ((trB.b - 0.3) * 0.45 - trChip * 0.12 - 0.12 * uBare.a) + trLe * trChip * 0.2 + trDust * 0.3, 0.04, 1.0);')
    .replace('#include <metalnessmap_fragment>', ' float metalnessFactor = max(vTa.a, uBare.a * 0.9 * trChip * trH);')
    .replace('#include <normal_fragment_maps>', `
 vec3 trGeo = normal;
 vec2 trN = trB.rg*2.0 - 1.0 + trW; vec3 trT = normalize(vTan.xyz - normal*dot(normal, vTan.xyz));
 normal = normalize(trT*trN.x + cross(normal, trT)*(vTan.w > 0.0 ? trN.y : -trN.y) + normal*sqrt(max(0.04, 1.0 - dot(trN, trN))));`)
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n material.specularColor = mix(material.specularColor, trCol * 4.7, trLens);')            // dark glass with a coat: it mirrors twice what plain glass does
    .replace('#include <aomap_fragment>', `
 #if NUM_DIR_LIGHTS > 0
${KEY('trA.b', 'dot(normal, directionalLights[0].direction)')}
 #else
 float trKey = 0.55 + 0.45*trA.b;
 #endif
 reflectedLight.indirectDiffuse *= trA.b; reflectedLight.indirectSpecular *= mix(trA.b*trA.b, 2.6, trLens); reflectedLight.directDiffuse *= trKey*uKeyHue; reflectedLight.directSpecular *= trA.b*uKeyHue;
 reflectedLight.indirectDiffuse *= uAllHue; reflectedLight.indirectSpecular *= uAllHue;`)
    .replace('#include <emissivemap_fragment>', `
 float trV = dot(trGeo, normalize(vViewPosition)), trF = 1.0 - saturate(trV); trF *= trF; trF *= trF;
 totalEmissiveRadiance += uTeam*(step(4.5, trK)*uFx.z) + diffuseColor.rgb*(step(1.1, trK)*step(trK, 1.4)*uFx.w)
   + diffuseColor.rgb*uFill.rgb*((0.35 + 0.65*saturate(dot(normal, normalize(vViewPosition))))*trA.b*uFill.a)
   + ${VEIL('trF')} + vec3(${HIT_LIGHT}trF)) + uTeam*(uFx.y*(0.01 + 0.25*trF));`);
}
// The light one, for the two lower tiers: the same pictures and the same light, but the light is gathered at the corners and
// only bent by the relief in between. Two lookups a pixel, no shadow lookups, one highlight. In place of a weave, which no phone shows from
// further than a step and a half, two sines (trW, gone by 5 m) bend the edges of the print: a dot of the pictures is 4 mm on the man, and an edge between two of them is a stair of straight pieces.
// bilinearCubeUV: one copy of the light map, the most blurred (-2: exactly what a roughness of 1 reads) for the soft light and a sharp one for the lens, where textureCubeUV works out two and mixes them.
const DECODE = { 3000: 'return v;', 3001: 'return vec4(pow(v.rgb, vec3(2.2)), 1.0);', 3002: 'return vec4(v.rgb * exp2(v.a * 255.0 - 128.0), 1.0);', 3007: 'return vec4(pow(v.rgb, vec3(2.2)), 1.0);' };
const cube = (enc) => `
#define ENVMAP_TYPE_CUBE_UV
uniform sampler2D uEnv;
uniform float uEnvI;
vec4 envMapTexelToLinear(vec4 v) { ${DECODE[enc] || DECODE[3000]} }
${THREE.ShaderChunk.cube_uv_reflection_fragment}`;
const lightVert = (enc) => `
#include <common>
#include <fog_pars_vertex>${SKIN_PARS}
attribute vec4 aTan;
uniform vec3 uTint[15];
uniform vec3 uSunDir;
uniform vec3 uSky;
uniform vec3 uGround;
uniform vec3 uAllHue;${VERT_VARY}
varying vec3 vSun;
varying vec3 vUp;
varying vec3 vView;
varying vec3 vAmb;
varying vec3 vRef;
attribute vec3 aHull;
varying vec2 vEdge;
#ifdef TR_MORE
uniform vec4 uHull;
uniform float uRing;
#endif
${cube(enc)}
void main() {
 trSkin();
 mat3 trM = mat3(modelMatrix); vec3 n = normalize(trM*trDir(normal)), t = normalize(trM*trDir(aTan.xyz)), b = cross(n, t)*(aTan.w > 0.0 ? 1.0 : -1.0);
 vec4 wp = modelMatrix*vec4(trPos(position), 1.0), mvPosition = viewMatrix*wp; gl_Position = projectionMatrix*mvPosition;
 vec3 v = normalize(cameraPosition - wp.xyz);
 vSun = vec3(dot(uSunDir, t), dot(uSunDir, b), dot(uSunDir, n)); vUp = vec3(t.y, b.y, n.y); vView = vec3(dot(v, t), dot(v, b), dot(v, n)); vRef = reflect(-v, n);
 vAmb = (bilinearCubeUV(uEnv, n, -2.0)*uEnvI + mix(uGround, uSky, 0.5 + 0.5*n.y))*uAllHue;${VERT_SET}
 vTm = vec2(trS == 0 ? 0.04 : 0.0, trS == 8 || trS > 9 ? 0.35 : 1.0);
${lineVert('mvPosition', 'normalize((viewMatrix * vec4(trM * trDir(aHull), 0.0)).xyz)')}
#ifdef TR_MORE
 if (aTan.w == 0.0) { vEdge = vec2(9.0, 0.0);
${flat('mvPosition', '(viewMatrix*vec4(trM*trDir(aHull), 0.0)).xyz', 'uHull.w*uRing')} }
#endif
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
#define trCut(x, at) saturate(((x) - (at)) * trIe + 0.5)
uniform vec4 uRim;
uniform vec4 uHull;
varying vec2 vEdge;
void main() {
 ${FADE}
 vec3 trSun = uSunCol*uKeyHue;
 vec3 a = texture2D(uMapA, vTr.xy).rgb, b = texture2D(uMapB, vTr.xy).rgb;
 #ifdef TR_MORE
 vec2 trW = sin(mat2(950.0, 620.0, -700.0, 1010.0)*vTr.xy + b.b*6.0); float trM = trW.x*trW.y*vTm.x*uCut.y; a.g += trM; b.b += trM;
 #endif
 float trIe = 0.5/uCut.x, k = vTr.w, kC = step(k, 0.5)*uWear.y, kH = step(2.5, k)*step(k, 3.5), chip = trCut(a.g, 0.5);
 vec3 col = mix(vTa.rgb, vTb.rgb, mix(b.b*uWear.y, trCut(b.b, 0.5), kC)); col = mix(col, uCloth[0], trCut(a.g, 0.62)*kC); col = mix(col, uCloth[1], kC - trCut(a.g, 0.30)*kC);
 col = mix(col, mix(col*1.45 + 0.012, uBare.rgb, uBare.a), chip*kH*(0.5 + 0.5*uBare.a)); float dust = uWear.x*saturate(kH*(b.b*2.2 - 1.1) + (1.0 - kH)*(1.0 - 0.6*step(1.5, k))*saturate(1.0 - vTr.z*2.3)*(a.r*4.5 - 1.8));
 col = mix(col, uDust, dust)*(a.r*2.0*uWear.z);
${mark('col', 'a.g')}
 float gl = clamp(vTb.a + kH*((b.b - 0.3)*0.45 - chip*0.12 - 0.12*uBare.a) + dust*0.3, 0.05, 1.0), me = max(vTa.a, uBare.a*0.9*chip*kH);
 vec2 r = b.rg*2.0 - 1.0;
 vec3 n = vec3(r, sqrt(max(0.04, 1.0 - dot(r, r)))), v = normalize(vView);
 float ndl = saturate(dot(n, vSun)), nv = saturate(dot(n, v)), f = 1.0 - nv; f *= f; f *= f;
 vec3 amb = vAmb*(1.0 + 0.55*(dot(n, vUp) - vUp.z))*a.b, F0 = mix(vec3(0.04), col, me);
 #ifdef TR_MORE
${KEY('a.b', 'ndl')}
 #else
 float trKey = 0.55 + 0.45*a.b;
 #endif
 vec3 o = col*(1.0 - me)*(trSun*ndl*trKey + amb + uFill.rgb*(uFill.a*a.b*(0.35 + 0.65*nv)));
 vec3 h = normalize(vSun + v); float al = max(gl*gl, 0.03), nh = saturate(dot(n, h)), q = al*al, d = nh*nh*(q - 1.0) + 1.0;
 o += trSun*F0*(ndl*a.b*min(6.0, q/(d*d*4.0*max(al, 0.12)))) + amb*(F0 + f*0.5*(1.0 - gl))*(1.25 - gl);
 if (k > 3.5 && k < 4.5) o = bilinearCubeUV(uEnv, vRef, 7.0)*vTa.rgb*uAllHue*(uEnvI*(10.7 + 128.0*f)) + vAmb*vTa.rgb + trSun*pow(saturate(h.z), 260.0)*1.5;
 #ifdef TR_MORE
 o += ${VEIL('f')};
 #endif
 o = mix(o, uRim.rgb, ${LINE_LOW});
 o += uTeam*(step(4.5, k)*uFx.z + uFx.y*(0.01 + 0.25*f)) + col*(step(1.1, k)*step(k, 1.4)*uFx.w) + vec3(${HIT_LIGHT}f));
 #ifdef TR_MORE
 if (vEdge.x > 5.0) o = uRim.rgb;
 #endif
 gl_FragColor = vec4(o, 1.0);
 #include <tonemapping_fragment>
 #include <encodings_fragment>
 #include <fog_fragment>
}`;
// The outline of a far figure, top tier: the figure once more, a dot and a bit larger and turned inside out, and laid flat on a plane half a metre behind
// the figure's own axis: so it shows only round the whole of it, never between an arm and the chest, and a wall a step behind does not take it away.
// One colour, no light, no pictures. It costs every triangle a second time (on a machine without a graphics chip about as much as the figure itself),
// so the top tier has it only from the third level of detail on (hullShare), where a figure is a few hundred
// triangles and the shader's line would break up. The middle tier must not make more draws than it did (12 for nine figures): there the last level alone has it, in the same list and
// the same shader (geometry ring, lightVert; uRing 0..1: how much of its width). Everything else draws its line in the figure's own shader (lineVert, LINE_FRAG).
const HULL_VERT = `
#include <common>${SKIN_PARS}
attribute vec3 aHull;
uniform vec4 uHull;
void main() {
 trSkin();
 vec4 mv = modelViewMatrix*vec4(trPos(position), 1.0);
${flat('mv', 'normalMatrix*trDir(aHull)', 'uHull.w')}
}`;
const HULL_FRAG = `
uniform vec4 uRim;
uniform float uFade;
void main() {
 gl_FragColor = vec4(uRim.rgb, uRim.a*uFade);
 #include <tonemapping_fragment>
 #include <encodings_fragment>
}`;
function depthCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + SKIN_PARS).replace('#include <begin_vertex>', ' trSkin();\n vec3 transformed = trPos(position);');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFade;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if (uFade < 0.5) discard;');
}
/** The light all figures share (the light material's own; the full one takes the scene's). Actors fills it once a frame. uHull: the picture's size in dots, how far behind the figure's axis the outline lies (metres), its width in dots. */
export const LIGHT = {};
const lightUp = () => { if (!LIGHT.uFill) Object.assign(LIGHT, { uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(0, 0, 0) }, uSky: { value: new THREE.Color(0, 0, 0) }, uGround: { value: new THREE.Color(0, 0, 0) }, uEnv: { value: null }, uEnvI: { value: 1 }, uFill: { value: new THREE.Vector4(1, 1, 1, 0.3) }, uHull: { value: new THREE.Vector4(1688, 780, 0.5, 2) }, uKeyHue: { value: new THREE.Vector3(1, 1, 1) }, uAllHue: { value: new THREE.Vector3(1, 1, 1) } }); };
let black = null;
/** One figure: a mesh with its own uniforms, and its outline. tier 2 = the full material, 1 and 0 = the light one (0 leaves the weave out). */
export function make(env, tier) {
  const u = {
    uB: { value: new Float32Array(ROWS * 4) }, uTint: { value: Array.from({ length: 15 }, () => new THREE.Vector3(0.05, 0.05, 0.05)) }, uMapA: { value: S.tex[0] }, uMapB: { value: S.tex[1] }, uFade: { value: 1 },
    uRim: { value: new THREE.Vector4() }, uFx: { value: new THREE.Vector4(0, 0, 0, 0) }, uCut: { value: new THREE.Vector4(0.006, 1, 0.007, 0.35) }, uWear: { value: new THREE.Vector4(0.4, 1, 1, 0) },
    uCloth: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uBare: { value: new THREE.Vector4(0.27, 0.27, 0.26, 0) }, uDust: { value: new THREE.Vector3(0.3, 0.255, 0.19) }, uTeam: { value: new THREE.Color() }, uFill: LIGHT.uFill,
  };
  if (tier > 0) { u.uMark = { value: new THREE.Vector4() }; u.uVeil = { value: new THREE.Vector4() }; u.uRing = { value: 0 }; }
  if (tier > 1) { S.tile = S.tile || weave(); u.uTile = { value: S.tile }; u.uHull = LIGHT.uHull; u.uKeyHue = LIGHT.uKeyHue; u.uAllHue = LIGHT.uAllHue; } else Object.assign(u, LIGHT);
  if (!black) { black = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat); black.needsUpdate = true; }
  const own = (fade) => {
    if (tier > 1) {
      const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, envMapIntensity: 0.9, side: THREE.DoubleSide });
      mat.extensions = { derivatives: true }; mat.defines = { STANDARD: '', TR_MORE: '' }; if (fade) mat.defines.TR_FADE = '';
      mat.onBeforeCompile = bodyCompile; if (env) mat.envMap = env; mat.userData.u = u; return mat;
    }
    const enc = env ? env.encoding : 3000, mat = new THREE.ShaderMaterial({ vertexShader: lightVert(enc), fragmentShader: lightFrag(enc), uniforms: Object.assign({ fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1e4 }, fogDensity: { value: 0 } }, u), fog: true });
    mat.extensions = { derivatives: true }; if (tier > 0) mat.defines.TR_MORE = ''; if (fade) mat.defines.TR_FADE = '';
    mat.userData.u = u; if (!LIGHT.uEnv.value) LIGHT.uEnv.value = env || black; return mat;
  };
  // the discard of a fade switches a phone's hidden-surface removal off: only a figure that is fading wears that program
  const mat = own(false), soft = own(true), mesh = new THREE.Mesh(geometry(1, 'rifle', ''), mat); let hull = null;
  if (tier > 1) { const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); dm.userData.u = { uB: u.uB, uFade: u.uFade }; dm.onBeforeCompile = depthCompile; mesh.customDepthMaterial = dm; mesh.receiveShadow = true; }
  if (tier > 1) {
    hull = new THREE.Mesh(mesh.geometry, new THREE.ShaderMaterial({ vertexShader: HULL_VERT, fragmentShader: HULL_FRAG, uniforms: { uB: u.uB, uRim: { value: new THREE.Vector4() }, uFade: u.uFade, uHull: LIGHT.uHull }, side: THREE.BackSide, transparent: true, depthWrite: false }));
    hull.renderOrder = 3; hull.matrixAutoUpdate = false; mesh.add(hull);
  }
  return { mesh, mat, soft, hull, u, tier };
}
/** Clothes, team colour and the finish of the weapon (fin: body, second, accent as colours; none = service colours). wear: dust 0..1, how much of the pattern is left, how faded. tints: which of three glasses, masks and helmets. */
export function dress(u, look, team, fin, wear, tints = [0, 0, 0]) {
  const t = u.uTint.value, set = (i, c) => t[i].set(c[0], c[1], c[2]), col = (i, c, k, m) => t[i].set(c.r * k + m, c.g * k + m, c.b * k + m), g = 0.2126 * team.r + 0.7152 * team.g + 0.0722 * team.b;
  set(0, look.a); set(12, look.b); set(1, look.gear); set(13, look.gearB); set(2, [look.shell, look.b, look.gear][tints[2]]); set(14, [look.shell, look.knit, look.gear][tints[1]]); set(3, DARK); set(4, look.skin); set(5, GLASS[tints[0]]);
  t[6].set(lerp(team.r, g, 0.3) * 0.40 + 0.008, lerp(team.g, g, 0.3) * 0.40 + 0.008, lerp(team.b, g, 0.3) * 0.40 + 0.008);                  // dyed cloth: the team's colour, as dark and dull as a sewn patch is
  set(7, look.knit); set(9, [0.012, 0.012, 0.012]);
  if (fin) { col(8, fin.body, 0.9, 0.012); col(10, fin.second, 0.8, 0.008); col(11, fin.accent, 0.8, 0.01); } else { set(8, GUN); set(10, FURN); set(11, ACC); }
  const c = look.c || look.b.map((v) => v * 0.42), d = look.d || look.a.map((v) => v * 1.35 + 0.01), bare = look.bare || BARE, w = wear || [0.4, 1, 1];
  u.uCloth.value[0].set(c[0], c[1], c[2]); u.uCloth.value[1].set(d[0], d[1], d[2]); u.uBare.value.set(bare[0], bare[1], bare[2], bare[3]); u.uDust.value.set(DUST[0], DUST[1], DUST[2]);
  u.uWear.value.set(w[0], w[1] * (look.cut === undefined ? 1 : look.cut), w[2], 0); u.uTeam.value.copy(team);
}
/** How fine a figure has to be drawn: metres away, seen through the scope or not (zoom), 3 = the coarsest. */
const REACH = [[1.3, 2.8, 7], [1.8, 4.4, 10.5], [2.5, 6, 14]];
/** How much of the outline is the second figure (0 near: the line in the shader does it; 1 from a little beyond where the third level begins, on the middle tier the last: there the second figure is cheap and the shader's line would break up). Not on the lowest tier. */
export function hullShare(dist, zoom, tier) { if (!tier) return 0; const r = REACH[tier][tier > 1 ? 1 : 2]; return clamp((dist / Math.max(0.2, zoom) - 1.08 * r) / (0.12 * r), 0, 1); }
export function levelFor(dist, zoom, tier, was) {
  const r = REACH[tier], d = dist / Math.max(0.2, zoom); let l = d > r[2] ? 3 : d > r[1] ? 2 : d > r[0] ? 1 : 0;
  if (was >= 0 && l !== was) { const edge = r[Math.min(l, was)]; if (Math.abs(l - was) === 1 && Math.abs(d - edge) < edge * 0.08) l = was; }     // no flicker on the border
  return l;
}

export const Trooper = {
  want, make, dress, stride, move, memory, geometry, levelFor, hullShare, lineDots, shapeOf, shot, shove, reload, reset, pickWay, breakPlate, bindPlace, HOLD, BUILD, LIGHT,
  ready: () => S.state === 2,
  onReady: (f) => { if (S.state === 2) f(); else S.onReady.push(f); },
  _inflate: inflate, _bones: bones, _pose: pose, _count: count, _b: B, _load: (D) => { lightUp(); setBind(D); readGeometry(D); return S; },
  info: () => ({ state: ['idle', 'loading', 'ready', 'failed'][S.state], err: S.err, ms: S.ms, tris: S.sets ? [0, 1, 2, 3].map((l) => ['base', 'std', 'g:rifle'].reduce((s, k) => s + S.sets[k][l][1] / 3, 0)) : [] }),
};
