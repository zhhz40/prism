// Prism Tag v2 - the kit every blaster is modelled with (SPEC 6.9, 13.19): surfaces, chamfered profiles, lathes, rails,
// gauges, decals, the gloved hands and the anchors that put them on a gun. Pure building: no scene, no animation.
// Gun space: metres, +x right, +y up, -z forward (muzzle), origin on the bore axis above the trigger.
// Profiles are written as [u, v, cornerRadius?] with u = forward and v = up.
import { clamp, lerp, DEG, makeRng } from '../core/util.js';
import { WEAPON_IDS } from '../core/const.js';

/* global THREE */

/** Staging trials (Viewmodel._dbg.holdArm): another bend for the support arm. */
export const KIT_DBG = { holdArm: null };

// ---------------------------------------------------------------- maths
export const sat = (t) => clamp(t, 0, 1);
export const smooth = (t) => { t = sat(t); return t * t * (3 - 2 * t); };
export const seg = (t, a, b) => sat((t - a) / (b - a));
export const easeOut = (t) => { t = sat(t); return 1 - (1 - t) * (1 - t) * (1 - t); };
export const easeIn = (t) => { t = sat(t); return t * t * t; };
export const pulse01 = (t, a, b, c, d) => smooth(seg(t, a, b)) * (1 - smooth(seg(t, c, d)));

// ---------------------------------------------------------------- surfaces
// c: sRGB albedo (a shade multiplier when mask is set), r: roughness, m: metalness,
// mask: 1 = skin body colour, 2 = skin accent colour, wear: how much chamfers burnish.
const SURF = {
  poly:   { c: 0xffffff, r: 0.58, m: 0.0, mask: 1, wear: 0.6 },
  polyDk: { c: 0x9a9a9a, r: 0.70, m: 0.0, mask: 1, wear: 0.4 },
  paint:  { c: 0xffffff, r: 0.40, m: 0.1, mask: 2, wear: 0.5 },
  steel:  { c: 0xb9bdc4, r: 0.28, m: 1.0, wear: 0.2 },
  gun:    { c: 0x41454b, r: 0.46, m: 0.7, wear: 0.9 },
  black:  { c: 0x18191c, r: 0.50, m: 0.45, wear: 0.9 },
  hole:   { c: 0x040405, r: 0.95, m: 0.0, wear: 0 },
  rubber: { c: 0x171817, r: 0.86, m: 0.0, wear: 0.2 },
  copper: { c: 0xd0803e, r: 0.28, m: 1.0, wear: 0.2 },
  lens:   { c: 0x0b2030, r: 0.06, m: 0.7, wear: 0 },
  glove:  { c: 0x3a3d40, r: 0.82, m: 0.0, wear: 0 },
  pad:    { c: 0x141516, r: 0.40, m: 0.0, wear: 0.3 },
  shell:  { c: 0x30343a, r: 0.48, m: 0.1, wear: 0.4 },
  palm:   { c: 0x55574f, r: 0.74, m: 0.0, wear: 0 },
  sleeve: { c: 0x2c3033, r: 0.92, m: 0.0, wear: 0 },
  strap:  { c: 0xffffff, r: 0.70, m: 0.0, mask: 2, wear: 0 },
  ink:    { c: 0xe9eee4, r: 0.65, m: 0.0, wear: 0 },
  inkA:   { c: 0xffffff, r: 0.60, m: 0.0, mask: 2, wear: 0 },
  inkDim: { c: 0x7d837a, r: 0.70, m: 0.0, wear: 0 },
  lit:    { c: 0xffffff, r: 1, m: 0, wear: 0 },
};
export function linear(hex) { const c = new THREE.Color(hex).convertSRGBToLinear(); return [c.r, c.g, c.b]; }

// ---------------------------------------------------------------- geometry kit
const GRID = 20000;                  // weld grid for normals: 0.05 mm
const UV_TILE = 1 / 0.128;           // grain texture repeats every 12.8 cm

function faceNormals(pos) {          // per triangle, length = 2 * area
  const n = pos.length / 9, fn = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const i = t * 9, ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, uz = pos[i + 5] - az;
    const vx = pos[i + 6] - ax, vy = pos[i + 7] - ay, vz = pos[i + 8] - az;
    fn[t * 3] = uy * vz - uz * vy; fn[t * 3 + 1] = uz * vx - ux * vz; fn[t * 3 + 2] = ux * vy - uy * vx;
  }
  return fn;
}
/** Smooth normals across edges flatter than the crease angle, weighted by face area (and faceW when given, so
 *  chamfer faces borrow the normals of the flats they join and read as rounded edges). */
function creaseNormals(pos, fn, cosT, faceW) {
  const nv = pos.length / 3, out = new Float32Array(pos.length), keys = new Float64Array(nv), next = new Int32Array(nv), head = new Map();
  for (let v = 0; v < nv; v++) {
    const k = Math.round(pos[v * 3] * GRID) + 65536 + (Math.round(pos[v * 3 + 1] * GRID) + 65536) * 131072 + (Math.round(pos[v * 3 + 2] * GRID) + 65536) * 17179869184;
    keys[v] = k; const h = head.get(k); next[v] = h === undefined ? -1 : h; head.set(k, v);
  }
  const nf = nv / 3, len = new Float64Array(nf); for (let t = 0; t < nf; t++) { const x = fn[t * 3], y = fn[t * 3 + 1], z = fn[t * 3 + 2]; len[t] = Math.sqrt(x * x + y * y + z * z); }
  for (let v = 0; v < nv; v++) {
    const t = (v / 3) | 0, f = t * 3, ax = fn[f], ay = fn[f + 1], az = fn[f + 2], al = len[t] || 1;
    let x = 0, y = 0, z = 0;
    for (let u = head.get(keys[v]); u >= 0; u = next[u]) {
      const ft = (u / 3) | 0, g = ft * 3, bx = fn[g], by = fn[g + 1], bz = fn[g + 2], bl = len[ft];
      if (bl < 1e-13 || ax * bx + ay * by + az * bz < cosT * al * bl) continue;
      const w = faceW ? faceW[ft] : 1; x += bx * w; y += by * w; z += bz * w;
    }
    const l = Math.sqrt(x * x + y * y + z * z);
    if (l > 1e-13) { out[v * 3] = x / l; out[v * 3 + 1] = y / l; out[v * 3 + 2] = z / l; } else { out[v * 3] = ax / al; out[v * 3 + 1] = ay / al; out[v * 3 + 2] = az / al; }
  }
  return out;
}
function boxUV(pos, fn) {            // project along the dominant face axis so the grain never stretches
  const nv = pos.length / 3, uv = new Float32Array(nv * 2);
  for (let v = 0; v < nv; v++) {
    const f = ((v / 3) | 0) * 3, ax = Math.abs(fn[f]), ay = Math.abs(fn[f + 1]), az = Math.abs(fn[f + 2]);
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    if (ax >= ay && ax >= az) { uv[v * 2] = z * UV_TILE; uv[v * 2 + 1] = y * UV_TILE; }
    else if (ay >= az) { uv[v * 2] = x * UV_TILE; uv[v * 2 + 1] = z * UV_TILE; }
    else { uv[v * 2] = x * UV_TILE; uv[v * 2 + 1] = y * UV_TILE; }
  }
  return uv;
}
function flipWinding(arr, size) {
  const out = new Float32Array(arr);
  for (let i = 0; i < arr.length; i += size * 3) for (let c = 0; c < size; c++) { out[i + size + c] = arr[i + size * 2 + c]; out[i + size * 2 + c] = arr[i + size + c]; }
  return out;
}
export function xform(p, r, s) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  if (r) q.setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'YXZ'));
  const sc = s === undefined ? [1, 1, 1] : (typeof s === 'number' ? [s, s, s] : s);
  return m.compose(new THREE.Vector3(p ? p[0] : 0, p ? p[1] : 0, p ? p[2] : 0), q, new THREE.Vector3(sc[0], sc[1], sc[2]));
}
/** Closed outline from [[x, y, cornerRadius?], ...]; corners with a radius become short curves. */
function outline(path, pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], r = p[2] || 0;
    if (r <= 0) { if (i) path.lineTo(p[0], p[1]); else path.moveTo(p[0], p[1]); continue; }
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la * 0.48) / la, rb = Math.min(r, lb * 0.48) / lb;
    const sx = p[0] + (a[0] - p[0]) * ra, sy = p[1] + (a[1] - p[1]) * ra;
    if (i) path.lineTo(sx, sy); else path.moveTo(sx, sy);
    path.quadraticCurveTo(p[0], p[1], p[0] + (b[0] - p[0]) * rb, p[1] + (b[1] - p[1]) * rb);
  }
  return path;
}
/** Chamfered slab: the outline is extruded to `width` (centred on z = 0) with a 45 degree bevel `b` on both faces. */
function slab(pts, width, b, holes, cs) {
  const shape = outline(new THREE.Shape(), pts);
  for (const h of holes || []) shape.holes.push(outline(new THREE.Path(), h));
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(1e-4, width - 2 * b), steps: 1, curveSegments: cs || 3, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1 });
  g.translate(0, 0, b - width / 2);
  return g;
}
const ORIENT = {};
function orient(plane) {
  if (!ORIENT.side) {
    ORIENT.side = new THREE.Matrix4().makeRotationY(Math.PI / 2);      // (u, v, w) -> x = w, y = v, z = -u
    ORIENT.top = new THREE.Matrix4().makeRotationX(-Math.PI / 2);      // (x, u, t) -> x, y = t, z = -u
    ORIENT.front = new THREE.Matrix4();                                // (x, y) extruded along z
    ORIENT.z = new THREE.Matrix4().makeRotationX(-Math.PI / 2);        // +Y of a primitive -> forward
    ORIENT.x = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);        // +Y -> +x
    ORIENT.y = new THREE.Matrix4();
  }
  return ORIENT[plane];
}
export function ringSoup(rings, S, capA, capB) {
  // rings: [{c, ex, ez, rx, rz, pw}] -> triangle soup of the lofted tube (outward winding, optional end caps)
  const R = rings.length, pt = new Float32Array(R * S * 3), tri = [];
  for (let i = 0; i < R; i++) {
    const g = rings[i], e = 2 / (g.pw || 2);
    for (let j = 0; j < S; j++) {
      const a = (j / S) * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
      const fx = Math.sign(cs) * Math.pow(Math.abs(cs), e) * g.rx, fz = Math.sign(sn) * Math.pow(Math.abs(sn), e) * g.rz, o = (i * S + j) * 3;
      pt[o] = g.c.x + g.ex.x * fx + g.ez.x * fz; pt[o + 1] = g.c.y + g.ex.y * fx + g.ez.y * fz; pt[o + 2] = g.c.z + g.ex.z * fx + g.ez.z * fz;
    }
  }
  const put = (a, b, c) => { for (const k of [a, b, c]) tri.push(pt[k * 3], pt[k * 3 + 1], pt[k * 3 + 2]); };
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < S; j++) {
    const a = i * S + j, b = i * S + ((j + 1) % S), c = (i + 1) * S + ((j + 1) % S), d = (i + 1) * S + j;
    put(a, c, b); put(a, d, c);
  }
  const fan = (i, flip) => {
    const g = rings[i];
    for (let j = 0; j < S; j++) {
      const a = i * S + (flip ? (j + 1) % S : j), b = i * S + (flip ? j : (j + 1) % S);
      tri.push(g.c.x, g.c.y, g.c.z, pt[a * 3], pt[a * 3 + 1], pt[a * 3 + 2], pt[b * 3], pt[b * 3 + 1], pt[b * 3 + 2]);
    }
  };
  if (capA) fan(0, false);
  if (capB) fan(R - 1, true);
  return new Float32Array(tri);
}

export class Kit {
  /** lite: the plain model of the lowest quality: no chamfer on small parts, rounder things with fewer sides. */
  constructor(seed, lite) { this.lite = !!lite; this.out = {}; this.group = 'body'; this.stack = [new THREE.Matrix4()]; this.rng = makeRng(seed); this.tris = 0; }
  to(group) { this.group = group; return this; }
  push(p, r, s) { this.stack.push(this.top().clone().multiply(xform(p, r, s))); return this; }
  pushM(m) { this.stack.push(this.top().clone().multiply(m)); return this; }
  pop() { this.stack.pop(); return this; }
  top() { return this.stack[this.stack.length - 1]; }
  seg(n) { return this.lite && n > 8 ? Math.max(8, Math.round(n * 0.7)) : n; }
  pre(o, m) { return o.pre ? o.pre.clone().multiply(m) : m; }

  /** Bake a triangle soup into the current group. o: {p, r, s (local placement), pre (matrix applied first),
   *  bucket, crease, wear (per vertex 0/1), uv (per vertex), mirror (also add the x-mirrored copy), jitter}. */
  soup(src, surf, o = {}) {
    let m = this.top().clone().multiply(xform(o.p, o.r, o.s));
    if (o.pre) m.multiply(o.pre);
    this.bake(src, m, surf, o);
    if (o.mirror) this.bake(src, new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m), surf, o);
    return this;
  }
  put(geom, surf, o = {}) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    const uv = o.keepUv && g.attributes.uv ? g.attributes.uv.array : undefined;
    this.soup(g.attributes.position.array, surf, uv ? { ...o, uv } : o);
    geom.dispose(); if (g !== geom) g.dispose();
    return this;
  }
  bake(src, m, surf, o) {
    const S = SURF[surf], nv = src.length / 3, e = m.elements;
    let pos = new Float32Array(src.length), wear = o.wear || null, uvIn = o.uv || null;
    for (let i = 0; i < src.length; i += 3) {
      const x = src[i], y = src[i + 1], z = src[i + 2];
      pos[i] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    if (m.determinant() < 0) { pos = flipWinding(pos, 3); if (wear) wear = flipWinding(wear, 1); if (uvIn) uvIn = flipWinding(uvIn, 2); }
    const fn = faceNormals(pos);
    let faceW = null;
    if (wear) { faceW = new Float32Array(nv / 3); for (let t = 0; t < faceW.length; t++) faceW[t] = wear[t * 3] > 0.5 ? 0.02 : 1; }
    const nrm = creaseNormals(pos, fn, Math.cos((o.crease === undefined ? 55 : o.crease) * DEG), faceW);
    const uv = uvIn ? new Float32Array(uvIn) : boxUV(pos, fn);
    const col = new Float32Array(nv * 3), srf = new Float32Array(nv * 4), wr = new Float32Array(nv);
    const c = S.lin || (S.lin = linear(S.c)), j = 1 + (this.rng() - 0.5) * (o.jitter === undefined ? 0.1 : o.jitter);
    const mb = S.mask === 1 ? 1 : 0, ma = S.mask === 2 ? 1 : 0;
    for (let v = 0; v < nv; v++) {
      const w = wear ? wear[v] * S.wear : 0, lift = S.mask ? 1 + w * 0.45 : 1;
      wr[v] = w;
      col[v * 3] = lerp(c[0] * j * lift, 0.42, S.mask ? 0 : w * 0.16); col[v * 3 + 1] = lerp(c[1] * j * lift, 0.43, S.mask ? 0 : w * 0.16); col[v * 3 + 2] = lerp(c[2] * j * lift, 0.45, S.mask ? 0 : w * 0.16);
      srf[v * 4] = S.r * (1 - w * 0.35); srf[v * 4 + 1] = S.m; srf[v * 4 + 2] = mb * (1 - w * 0.05); srf[v * 4 + 3] = ma;
    }
    const g = this.out[this.group] || (this.out[this.group] = {}), b = o.bucket || 'pbr';
    (g[b] || (g[b] = [])).push({ pos, nrm, uv, col, srf, wr });
    this.tris += nv / 3;
  }

  // ---- shapes (profiles use u = forward, v = up) ----
  /** Side-profile slab of `width` centred on x (o.x). */
  ex(pts, width, surf, o = {}) { return this.slabPut(pts, width, surf, o, 'side', [o.x || 0, 0, 0]); }
  /** Cross-section (x, y) extruded forward from u0 over len. */
  exF(pts, u0, len, surf, o = {}) { return this.slabPut(pts, len, surf, o, 'front', [0, 0, -(u0 + len / 2)]); }
  /** Plan view (x, u) with thickness t, bottom at y0. */
  exT(pts, y0, t, surf, o = {}) { return this.slabPut(pts, t, surf, o, 'top', [0, y0 + t / 2, 0]); }
  slabPut(pts, width, surf, o, plane, at) {
    let b = o.b === undefined ? 0.0012 : o.b; if (this.lite && b < 0.0024) b = 0;
    const g = slab(pts, width, b, o.holes, this.lite ? Math.min(2, o.cs || 2) : o.cs), pos = g.attributes.position.array;
    if (b >= 0.0032) return this.put(g, surf, { crease: 36, ...o, pre: this.pre(o, new THREE.Matrix4().makeTranslation(at[0], at[1], at[2]).multiply(orient(plane))) });
    const fn = faceNormals(pos), wear = new Float32Array(pos.length / 3);
    for (let t = 0; t < fn.length / 3; t++) {
      const l = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]) || 1, nz = Math.abs(fn[t * 3 + 2]) / l;
      if (nz > 0.2 && nz < 0.98) { wear[t * 3] = wear[t * 3 + 1] = wear[t * 3 + 2] = 1; }
    }
    const pre = this.pre(o, new THREE.Matrix4().makeTranslation(at[0], at[1], at[2]).multiply(orient(plane)));
    return this.put(g, surf, { ...o, pre, wear });
  }
  /** Lathe around the bore axis. pts: [[u, radius], ...] walked rear to front along the outside. */
  lathe(pts, surf, o = {}) {
    const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[1], 1e-5), p[0])), this.seg(o.seg || 16));
    return this.put(g, surf, { crease: 40, ...o, pre: this.pre(o, orient('z')) });
  }
  /** Cylinder along axis 'x' | 'y' | 'z' centred on o.p; r1 is the forward / right / upper end. */
  cyl(axis, r0, len, surf, o = {}) {
    const g = new THREE.CylinderGeometry(o.r1 === undefined ? r0 : o.r1, r0, len, this.seg(o.seg || 12), 1, !!o.open);
    return this.put(g, surf, { crease: 50, ...o, pre: this.pre(o, orient(axis)) });
  }
  /** Box with every edge chamfered (w along x, h along y, d along z). */
  box(w, h, d, surf, o = {}) {
    const b = o.b === undefined ? 0.001 : o.b, c = Math.min(b, w / 2 - 1e-5, h / 2 - 1e-5), x = w / 2, y = h / 2;
    const pts = c > 0 ? [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]] : [[-x, -y], [x, -y], [x, y], [-x, y]];
    return this.slabPut(pts, d, surf, { ...o, b: Math.min(b, d / 2 - 1e-5) }, 'front', [0, 0, 0]);
  }
  torus(R, r, surf, o = {}) {
    return this.put(new THREE.TorusGeometry(R, r, this.lite ? 4 : o.rs || 6, this.seg(o.seg || 16), o.arc || Math.PI * 2), surf, { crease: 70, ...o });
  }
  ball(r, surf, o = {}) { return this.put(new THREE.SphereGeometry(r, o.ws || 10, o.hs || 7), surf, { crease: 80, ...o }); }
  /** Hex bolt head; axis 'x' heads sit on the sides (mirror for both), 'y' on top. */
  bolt(p, surf = 'steel', o = {}) {
    const ax = o.axis || 'x', r = o.rad || 0.0026;
    this.cyl(ax, r, 0.0024, surf, { p, seg: 6, crease: 30, mirror: o.mirror, jitter: 0.25 });
    const q = p.slice(); q[ax === 'x' ? 0 : ax === 'y' ? 1 : 2] += (ax === 'x' && p[0] < 0 ? -1 : 1) * 0.0008;
    return this.cyl(ax, r * 0.5, 0.0012, 'hole', { p: q, seg: 4, mirror: o.mirror });
  }
  /** Picatinny-style rail from u0 to u1 with its base at v0. */
  rail(u0, u1, v0, surf = 'gun', o = {}) {
    const hb = 0.0045, ht = 0.0095, pitch = 0.0104, tooth = 0.0056, pts = [[u0, v0], [u0, v0 + hb]];
    for (let u = u0 + 0.004; u + tooth < u1 - 0.002; u += pitch) pts.push([u, v0 + hb], [u, v0 + ht], [u + tooth, v0 + ht], [u + tooth, v0 + hb]);
    pts.push([u1, v0 + hb], [u1, v0]);
    return this.ex(pts, o.w || 0.0212, surf, { b: 0.0011, ...o });
  }
  /** Flat quad carrying part of a texture. face: left | right | top | rear | front; w = size along the text. */
  quad(rect, wm, hm, face, surf, o = {}) {
    const g = new THREE.PlaneGeometry(wm, hm).toNonIndexed(), uv = g.attributes.uv.array, flip = new Float32Array(uv.length);
    for (let i = 0; i < uv.length; i += 2) {
      const u = uv[i], v = uv[i + 1];
      uv[i] = rect[0] + rect[2] * u; uv[i + 1] = rect[1] + rect[3] * v; flip[i] = rect[0] + rect[2] * (1 - u); flip[i + 1] = uv[i + 1];
    }
    const rot = { left: [0, -90, 0], right: [0, 90, 0], top: [-90, 0, 0], rear: [0, 0, 0], front: [0, 180, 0], bottom: [90, 0, 0] }[face] || [0, 0, 0];
    const pre = this.pre(o, xform(null, rot)), pos = g.attributes.position.array;
    this.soup(pos, surf, { jitter: 0, ...o, pre, uv });
    if (o.flipBucket) this.soup(pos, surf, { jitter: 0, ...o, pre, uv: flip, bucket: o.flipBucket });
    g.dispose();
    return this;
  }
  decal(name, wm, face, o = {}) {
    const d = DECALS[name], rect = [d[0] / ATLAS_W, 1 - (d[1] + d[3]) / ATLAS_H, d[2] / ATLAS_W, d[3] / ATLAS_H];
    return this.quad(rect, wm, wm * d[3] / d[2], face, o.surf || 'ink', { ...o, bucket: 'decal', flipBucket: 'decalM' });
  }
  /** Additive sprite cell from the fx atlas (glints, reticles, halos). A reticle is only asked for here: the runtime
   *  draws it itself, on def.sight, crisp and as large as the sight's kind wants it on screen (SPEC 14.10). */
  fx(cell, wm, hm, face, o = {}) {
    if (cell === 'reticle' && !o.bucket) { this.reticle = true; return this; }
    return this.quad(fxRect(cell), wm, hm, face, 'lit', { ...o, bucket: o.bucket || 'add' });
  }
  /** Emissive ammo gauge piece: g0..g1 is the part of the magazine it shows along `axis` (in local space). */
  gauge(geom, g0, g1, axis, o = {}) {
    const g = geom.index ? geom.toNonIndexed() : geom, pos = g.attributes.position.array, uv = new Float32Array(pos.length / 3 * 2);
    let lo = 1e9, hi = -1e9;
    for (let i = axis; i < pos.length; i += 3) { lo = Math.min(lo, pos[i]); hi = Math.max(hi, pos[i]); }
    for (let v = 0; v < pos.length / 3; v++) { uv[v * 2] = lerp(g0, g1, hi > lo ? (pos[v * 3 + axis] - lo) / (hi - lo) : 0.5); uv[v * 2 + 1] = 0.5; }
    this.soup(pos, 'lit', { jitter: 0, ...o, uv, bucket: o.bucket || 'glow' });
    geom.dispose(); if (g !== geom) g.dispose();
    return this;
  }

  /** Everything of the blaster in at most five meshes, however many groups move: { names, geo, tris, ends } (see fuse). */
  fuse(skip) { return fuse(this.out, skip); }
  /** Merge every bucket of every group into BufferGeometries. */
  finish() {
    const res = {};
    for (const gName of Object.keys(this.out)) {
      res[gName] = {};
      for (const bName of Object.keys(this.out[gName])) res[gName][bName] = mergeParts(this.out[gName][bName]);
    }
    return res;
  }
}
function mergeParts(parts) {
  let n = 0; for (const p of parts) n += p.pos.length / 3;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), srf = new Float32Array(n * 4);
  let o = 0;
  for (const p of parts) { pos.set(p.pos, o * 3); nrm.set(p.nrm, o * 3); uv.set(p.uv, o * 2); col.set(p.col, o * 3); srf.set(p.srf, o * 4); o += p.pos.length / 3; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('surf', new THREE.BufferAttribute(srf, 4));
  g.computeBoundingSphere();
  return g;
}

// Which mesh a bucket is drawn in, and the kind its vertices carry (gunskin.js knows what each kind looks like).
const SLOT = {
  pbr: ['solid', 0], glow: ['solid', 1], pip: ['solid', 3], decal: ['decal', 0], decalM: ['decalM', 0], glass: ['glass', 0],
  heat: ['light', 0], add: ['light', 1], halo: ['light', 2], pipGlow: ['light', 3], star: ['light', 4], hot: ['light', 5], flash: ['light', 6], aim: ['light', 7],
};
export const TONE = 1.8;             // colours are stored as sqrt(c / TONE) in a byte
/** Fuse a kit's output: every vertex carries the number of the group it belongs to (names[i]), and the shader moves it
 *  with that group's matrix, so a blaster with a dozen moving groups is one draw call. Attributes are packed (44 bytes a
 *  vertex) and equal corners are shared. handLopen becomes the open pose of handL. skip: groups left out. */
function fuse(out, skip) {
  const names = [], lists = {}, parts = {}; let tris = 0;
  for (const g of Object.keys(out)) {
    if (g === 'handLopen' || (skip && skip.includes(g))) continue;
    const at = names.length < MAX_PARTS ? names.push(g) - 1 : 0;
    for (const b of Object.keys(out[g])) {
      const [mesh, kind] = SLOT[b] || SLOT.add, open = g === 'handL' && b === 'pbr' && out.handLopen ? out.handLopen.pbr : null;
      out[g][b].forEach((s, i) => {
        (lists[mesh] || (lists[mesh] = [])).push({ s, at, kind: b === 'glow' && g === 'cell' ? 2 : kind, open: open && open[i] });
        const n = s.pos.length / 9; if (b !== 'decalM') { tris += n; parts[g] = (parts[g] || 0) + n; }
      });
    }
  }
  const geo = {};
  for (const m of Object.keys(lists)) geo[m] = pack(lists[m]);
  return { names, geo, tris, parts };
}
const i8 = (v) => Math.max(-127, Math.min(127, Math.round(v * 127))), u8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
export const OPEN_R = 0.25;          // metres an open-hand offset can span
export const MAX_PARTS = 20;         // moving groups a blaster may have; further ones stay with the body
function pack(list) {
  const W = 12; let n = 0; for (const l of list) n += l.s.pos.length / 3;
  const words = new Uint32Array(n * W), F = new Float32Array(words.buffer), B = new Int8Array(words.buffer), U = new Uint8Array(words.buffer), H = new Int16Array(words.buffer);
  let o = 0;
  for (const { s, at, kind, open } of list) for (let v = 0, c = s.pos.length / 3; v < c; v++, o++) {
    const w = o * W, b = w * 4, i = v * 3, j = v * 2, k = v * 4;
    F[w] = s.pos[i]; F[w + 1] = s.pos[i + 1]; F[w + 2] = s.pos[i + 2]; F[w + 3] = s.uv[j]; F[w + 4] = s.uv[j + 1];
    for (let a = 0; a < 3; a++) { B[b + 20 + a] = i8(s.nrm[i + a]); U[b + 24 + a] = u8(Math.sqrt(s.col[i + a] / TONE)); }
    U[b + 27] = u8(s.wr[v]);
    for (let a = 0; a < 4; a++) U[b + 28 + a] = u8(s.srf[k + a]);
    U[b + 32] = at; U[b + 33] = kind;
    if (open) for (let a = 0; a < 3; a++) { H[(b >> 1) + 18 + a] = Math.round((open.pos[i + a] - s.pos[i + a]) / OPEN_R * 32767); B[b + 44 + a] = i8((open.nrm[i + a] - s.nrm[i + a]) / 2); }
  }
  // share equal corners
  let size = 1024; while (size < n * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), index = new Uint32Array(n); let m = 0;
  for (let v = 0; v < n; v++) {
    const w = v * W; let h = 0x811c9dc5; for (let a = 0; a < W; a++) { h = Math.imul(h ^ words[w + a], 0x01000193); h ^= h >>> 15; }
    let slot = h & (size - 1);
    for (;;) {
      const u = table[slot];
      if (u < 0) { table[slot] = m; if (m !== v) words.copyWithin(m * W, w, w + W); index[v] = m++; break; }
      let same = true; for (let a = 0; a < W && same; a++) same = words[u * W + a] === words[w + a];
      if (same) { index[v] = u; break; }
      slot = (slot + 1) & (size - 1);
    }
  }
  const pos = new Float32Array(m * 3), uv = new Float32Array(m * 2), nrm = new Int8Array(m * 4), tone = new Uint8Array(m * 4), surf = new Uint8Array(m * 4), part = new Uint8Array(m * 4), od = new Int16Array(m * 4), on = new Int8Array(m * 4);
  for (let v = 0; v < m; v++) {
    const w = v * W, b = w * 4; for (let a = 0; a < 3; a++) pos[v * 3 + a] = F[w + a]; uv[v * 2] = F[w + 3]; uv[v * 2 + 1] = F[w + 4];
    for (let a = 0; a < 4; a++) { const t = v * 4 + a; nrm[t] = B[b + 20 + a]; tone[t] = U[b + 24 + a]; surf[t] = U[b + 28 + a]; part[t] = U[b + 32 + a]; od[t] = H[(b >> 1) + 18 + a]; on[t] = B[b + 44 + a]; }
  }
  const g = new THREE.BufferGeometry(), put = (name, arr, size, norm) => g.setAttribute(name, new THREE.BufferAttribute(arr, size, norm));
  put('position', pos, 3); put('uv', uv, 2); put('normal', nrm, 4, true); put('tone', tone, 4, true); put('surf', surf, 4, true); put('part', part, 4); put('openD', od, 4, true); put('openN', on, 4, true);
  g.setIndex(new THREE.BufferAttribute(m < 65536 ? new Uint16Array(index) : index, 1));
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- atlas places (viewmodel.js draws the pictures)
export const ATLAS_W = 512, ATLAS_H = 512;
export const DECALS = {              // px rects in the stencil atlas
  pulse: [4, 4, 190, 58], scatter: [200, 4, 190, 58], longshot: [4, 66, 190, 58], volt: [200, 66, 190, 58],
  maker: [4, 130, 250, 34], serial: [4, 168, 250, 26], hot: [262, 130, 126, 40],
  safe: [396, 48, 112, 36], stripe: [396, 90, 112, 44], ticks: [262, 174, 126, 26], arrow: [396, 140, 112, 34],
  num: [4, 198, 120, 54],
};
// every blaster's code (WEAPONS[].code) is stencilled in the lower half, except the four that have a big place above
WEAPON_IDS.filter((id) => !DECALS[id]).forEach((id, i) => { DECALS[id] = [4 + (i % 4) * 127, 262 + ((i / 4) | 0) * 46, 119, 38]; });
export const FX_CELLS = { dot: 0, burstA: 1, burstB: 2, jet: 3, ring: 4, glint: 5, reticle: 6, arc: 7, halo: 8, aimdot: 9, aimring: 10, fan: 11, star: 12 };   // star: four of them, 12 to 15
export function fxRect(cell) { const i = FX_CELLS[cell], x = i % 4, y = (i / 4) | 0; return [x / 4 + 0.004, 1 - (y + 1) / 4 + 0.004, 0.242, 0.242]; }

// ---------------------------------------------------------------- gloved hands
// Right hand space: +Y wrist to fingers, +Z back of the hand, +X little-finger side (thumb at -X).
const FINGERS = [
  { x: -0.0305, y: 0.092, z: 0.001, len: [0.044, 0.026, 0.021], r: 0.0108 },
  { x: -0.0100, y: 0.097, z: 0.002, len: [0.049, 0.030, 0.022], r: 0.0112 },
  { x: 0.0105, y: 0.093, z: 0.001, len: [0.045, 0.028, 0.021], r: 0.0106 },
  { x: 0.0295, y: 0.084, z: -0.001, len: [0.035, 0.021, 0.018], r: 0.0094 },
];
const HAND_POSE = {
  // curl: per finger [knuckle, middle, tip] degrees; spread: per finger sideways; thumb: base rotation + three bends
  grip: { curl: [[38, 62, 30], [74, 92, 46], [78, 96, 48], [80, 98, 50]], spread: [-3, 0, 3, 7], thumb: { rot: [-30, -62, 52], bend: [[0, 0, 0], [-22, 0, 8], [-30, 0, 0]] }, arm: [4, 0, 34] },
  hold: { curl: [[58, 66, 34], [62, 70, 36], [64, 72, 38], [66, 74, 40]], spread: [-5, -1, 3, 8], thumb: { rot: [-18, -50, 44], bend: [[0, 0, 0], [-14, 0, 6], [-22, 0, 0]] }, arm: [-6, 0, 30] },
  open: { curl: [[12, 18, 10], [14, 20, 10], [16, 22, 12], [20, 24, 12]], spread: [-9, -2, 5, 13], thumb: { rot: [-8, -30, 62], bend: [[0, 0, 0], [-6, 0, 0], [-10, 0, 0]] }, arm: [-8, 0, 6] },
  wrap: { curl: [[70, 88, 44], [74, 92, 46], [78, 96, 48], [80, 98, 50]], spread: [-3, 0, 3, 6], thumb: { rot: [-30, -62, 52], bend: [[0, 0, 0], [-26, 0, 8], [-34, 0, 0]] }, arm: [4, 0, 40] },
  fist: { curl: [[82, 98, 60], [84, 100, 62], [86, 102, 62], [88, 102, 64]], spread: [-2, 0, 2, 5], thumb: { rot: [-36, -70, 46], bend: [[0, 0, 0], [-34, 0, 10], [-40, 0, 0]] }, arm: [-8, 0, 6] },
};
function tubeRings(start, quat, joints, K) {
  const rings = [], p = new THREE.Vector3(start[0], start[1], start[2]), q = quat.clone(), up = new THREE.Vector3(), e = new THREE.Euler();
  const ring = (rx, rz, pw) => rings.push({ c: p.clone(), ex: new THREE.Vector3(1, 0, 0).applyQuaternion(q), ez: new THREE.Vector3(0, 0, 1).applyQuaternion(q), rx, rz, pw });
  for (const j of joints) {
    if (j.start) { ring(j.rx, j.rz === undefined ? j.rx : j.rz, j.pw); continue; }
    const b = j.bend, ang = b ? Math.hypot(b[0], b[1], b[2]) * DEG : 0, steps = b ? (K || 2) : 0;
    const rho = j.rho || j.rx * 0.95, rz = j.rz === undefined ? j.rx : j.rz;
    let used = 0;
    for (let k = 0; k < steps; k++) {
      const half = new THREE.Quaternion().setFromEuler(e.set(b[0] * DEG / steps / 2, b[1] * DEG / steps / 2, b[2] * DEG / steps / 2));
      q.multiply(half); const chord = Math.max(0.0005, 2 * rho * Math.sin(ang / steps / 2));
      p.addScaledVector(up.set(0, 1, 0).applyQuaternion(q), chord); used += chord; q.multiply(half);
      const bulge = k < steps - 1 ? (j.knuckle || 1.06) : 1;
      ring((j.r0 === undefined ? j.rx : j.r0) * bulge, (j.rz0 === undefined ? rz : j.rz0) * bulge, j.pw);
    }
    p.addScaledVector(up.set(0, 1, 0).applyQuaternion(q), Math.max(0.0015, j.len - used));
    ring(j.rx, rz, j.pw);
  }
  return rings;
}
function domeTip(rings, r) {          // round the end of a finger
  const last = rings[rings.length - 1], dir = new THREE.Vector3().crossVectors(last.ez, last.ex).normalize();
  for (const [adv, k] of [[0.45, 0.86], [0.32, 0.55]]) {
    const c = rings[rings.length - 1].c.clone().addScaledVector(dir, r * adv);
    rings.push({ c, ex: last.ex, ez: last.ez, rx: last.rx * k, rz: last.rz * k, pw: 2 });
  }
}
/** A chamfered plate lying on a limb between two of its rings `a` and `b`: `lift` from the centre line along the
 *  ring's back (ez), `wide` across, `along` of the gap long, `thick` (its sign says which side it sits on).
 *  `band` adds a thin stripe of that surface across its far end. */
function plate(k, a, b, lift, wide, along, thick, surf, band) {
  const y = new THREE.Vector3().subVectors(b.c, a.c), len = y.length(); y.normalize();
  const x = a.ex.clone(), z = new THREE.Vector3().crossVectors(x, y).normalize(); x.crossVectors(y, z).normalize();
  const at = a.c.clone().lerp(b.c, 0.5).addScaledVector(z, lift + thick * 0.3), t = Math.abs(thick);
  k.pushM(new THREE.Matrix4().makeBasis(x, y, z).setPosition(at));
  k.box(wide, len * along, t, surf, { b: band ? Math.min(0.0014, t * 0.4) : 0 });      // only the forearm shells are big enough for a chamfer to show
  if (band) k.box(wide * 0.86, 0.0045, t * 0.5, band, { p: [0, len * along * 0.32, Math.sign(thick) * t * 0.5], b: 0 });
  k.pop();
}
const HANDS = {};                    // finished hands by pose: the same few serve every blaster, so they are shaped once
/** Build one gloved hand with forearm into kit group `group` (right hand; `left` mirrors it). */
export function buildHand(k, group, poseName, left, lod, armBend) {
  const key = [poseName, left, lod, k.lite, armBend || ''].join(), first = k.stack.length === 1 && !k.out[group];
  if (first && HANDS[key]) { k.out[group] = { pbr: HANDS[key].list.slice() }; k.tris += HANDS[key].tris; return { fore: HANDS[key].arm.fore.slice(), end: HANDS[key].arm.end.slice() }; }
  const t0 = k.tris, arm = shapeHand(k, group, poseName, left, lod, armBend);
  if (first) HANDS[key] = { list: k.out[group].pbr.slice(), tris: k.tris - t0, arm };
  return arm;
}
function shapeHand(k, group, poseName, left, lod, armBend) {
  const P = HAND_POSE[poseName], I = new THREE.Quaternion(), e = new THREE.Euler(), FS = lod ? 6 : 8, FK = 3, AS = lod ? 12 : 14;
  k.to(group); if (left) k.pushM(new THREE.Matrix4().makeScale(-1, 1, 1));
  // palm: boxy loft from the wrist to the knuckle line
  const palm = tubeRings([0, -0.008, 0], I, [
    { start: 1, rx: 0.0285, rz: 0.0195, pw: 2.6 }, { len: 0.024, rx: 0.0350, rz: 0.0190, pw: 3 }, { len: 0.030, rx: 0.0420, rz: 0.0170, pw: 3.2 },
    { len: 0.030, rx: 0.0440, rz: 0.0150, pw: 3.4 }, { len: 0.020, rx: 0.0432, rz: 0.0128, pw: 3.2 }, { len: 0.008, rx: 0.0400, rz: 0.0080, pw: 2.6 },
  ]);
  k.soup(ringSoup(palm, 14, true, true), 'glove', { crease: 80 });
  k.soup(ringSoup(tubeRings([0.001, 0.020, -0.0125], I, [{ start: 1, rx: 0.030, rz: 0.006, pw: 3 }, { len: 0.066, rx: 0.038, rz: 0.006, pw: 3 }]), 12, true, true), 'palm', { crease: 80 });
  // back-of-hand plate and moulded knuckle guards
  k.soup(ringSoup(tubeRings([0.002, 0.030, 0.0128], I, [{ start: 1, rx: 0.021, rz: 0.0052, pw: 4 }, { len: 0.012, rx: 0.027, rz: 0.0062, pw: 4 }, { len: 0.026, rx: 0.029, rz: 0.0058, pw: 4 }, { len: 0.008, rx: 0.025, rz: 0.004, pw: 4 }]), 12, true, true), 'pad', { crease: 50 });
  for (const f of FINGERS) k.ball(1, 'pad', { p: [f.x, f.y - 0.004, f.z + 0.009], s: [f.r * 0.98, 0.012, 0.0062], ws: lod ? 6 : 8, hs: lod ? 4 : 6 });
  // fingers
  FINGERS.forEach((f, i) => {
    const c = P.curl[i], q = new THREE.Quaternion().setFromEuler(e.set(0, 0, -P.spread[i] * DEG));
    const rings = tubeRings([f.x, f.y - 0.014, f.z], q, [
      { start: 1, rx: f.r * 1.02 }, { len: 0.014, rx: f.r * 1.04 },
      { bend: [-c[0], 0, 0], len: f.len[0], rx: f.r * 0.98, rho: f.r * 1.1 },
      { bend: [-c[1], 0, 0], len: f.len[1], rx: f.r * 0.93, rho: f.r * 0.95, knuckle: 1.1 },
      { bend: [-c[2], 0, 0], len: f.len[2], rx: f.r * 0.86, rho: f.r * 0.85, knuckle: 1.07 },
    ], FK);
    domeTip(rings, f.r * 0.86);
    k.soup(ringSoup(rings, FS, false, true), 'glove', { crease: 80 });
    // moulded guards on the backs of the first two finger bones (they follow the curl)
    plate(k, rings[4], rings[5], f.r * 0.93, f.r * 1.5, 0.62, 0.0036, 'pad');
    plate(k, rings[8], rings[9], f.r * 0.86, f.r * 1.32, 0.58, 0.0030, 'pad');
  });
  // thumb: thick base (thenar), two phalanges
  const t = P.thumb, tq = new THREE.Quaternion().setFromEuler(e.set(t.rot[0] * DEG, t.rot[1] * DEG, t.rot[2] * DEG, 'ZYX'));
  const thumb = tubeRings([-0.020, 0.020, -0.004], tq, [
    { start: 1, rx: 0.0175, rz: 0.0150 }, { bend: t.bend[0], len: 0.042, rx: 0.0142, rz: 0.0130 },
    { bend: t.bend[1], len: 0.033, rx: 0.0122, rho: 0.012, knuckle: 1.08 }, { bend: t.bend[2], len: 0.026, rx: 0.0108, rho: 0.010, knuckle: 1.06 },
  ], FK);
  domeTip(thumb, 0.0108);
  k.soup(ringSoup(thumb, FS, true, true), 'glove', { crease: 80 });
  // wrist strap, cuff and forearm sleeve (bent at the wrist by P.arm)
  const back = new THREE.Quaternion().setFromEuler(e.set(0, 0, Math.PI, 'XYZ'));
  k.soup(ringSoup(tubeRings([0, 0.010, 0.0005], back, [{ start: 1, rx: 0.0318, rz: 0.0222, pw: 2.6 }, { len: 0.004, rx: 0.0330, rz: 0.0232, pw: 2.6 }, { len: 0.016, rx: 0.0325, rz: 0.0236, pw: 2.5 }, { len: 0.004, rx: 0.031, rz: 0.0225, pw: 2.5 }]), 14, false, false), 'pad', { crease: 40 });
  k.box(0.016, 0.014, 0.004, 'strap', { p: [0.004, 0.0, 0.0235], b: 0.001 });
  // seams and trim in the finish's accent colour: across the back plate, and a tab on the inside of the wrist
  k.box(0.036, 0.0030, 0.0018, 'strap', { p: [0.002, 0.0405, 0.0186], b: 0 });
  k.box(0.0026, 0.024, 0.0016, 'pad', { p: [0.002, 0.056, 0.0192], b: 0 });
  k.box(0.026, 0.0050, 0.0030, 'strap', { p: [-0.003, 0.0, -0.0232], b: 0 });
  const fold = (len, rx, rz, d) => [{ len: len - 0.015, rx, rz, pw: 2.1 }, { len: 0.007, rx: rx + d, rz: rz + d, pw: 2.1 }, { len: 0.008, rx: rx - d * 0.6, rz: rz - d * 0.6, pw: 2.1 }];
  const arm = tubeRings([0, 0.004, 0], back, [
    { start: 1, rx: 0.0285, rz: 0.0200, pw: 2.5 }, { bend: armBend || P.arm, len: 0.024, rx: 0.0292, rz: 0.0218, pw: 2.4 },
    { len: 0.003, rx: 0.0340, rz: 0.0272, pw: 2.3 }, { len: 0.015, rx: 0.0346, rz: 0.0280, pw: 2.3 }, { len: 0.003, rx: 0.0326, rz: 0.0262, pw: 2.2 },
    ...fold(0.034, 0.0348, 0.0298, 0.0013), ...fold(0.058, 0.0380, 0.0332, 0.0017), ...fold(0.054, 0.0408, 0.0362, 0.0012),
    { len: 0.190, rx: 0.0462, rz: 0.0420, pw: 2 },
  ], 3);
  k.soup(ringSoup(arm, AS, false, true), 'sleeve', { crease: 60 });
  // forearm guard: a hard shell on the outside of the sleeve and a slimmer one inside, each with an accent band
  for (const side of [1, -1]) {
    const a = arm[arm.length - 8], b = arm[arm.length - 5], w = side > 0 ? 0.036 : 0.026;
    plate(k, a, b, a.rz * side + 0.0010 * side, w, 0.78, 0.0036 * side, 'shell', 'strap');
  }
  if (left) k.pop();
  const m = left ? -1 : 1, fore = arm[arm.length - 8].c, end = arm[arm.length - 1].c;
  return { fore: [m * fore.x, fore.y, fore.z], end: [m * end.x, end.y, end.z] };  // a hand's length up the forearm, and its far end
}

// ---------------------------------------------------------------- shared gun parts
/** Orientation for a hand from the direction its fingers point (`y`) and where the back of the hand faces (`z`). */
export function handQuat(y, z) {
  const vy = new THREE.Vector3(y[0], y[1], y[2]).normalize(), vz = new THREE.Vector3(z[0], z[1], z[2]);
  const vx = new THREE.Vector3().crossVectors(vy, vz).normalize(); vz.crossVectors(vx, vy).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vx, vy, vz));
}
/** Anchor: put hand-space point `on` at gun-space point `at`, fingers along `y`, back of the hand towards `z`. */
export function anchor(at, on, y, z) {
  const q = handQuat(y, z), p = new THREE.Vector3(on[0], on[1], on[2]).applyQuaternion(q);
  return { p: new THREE.Vector3(at[0] - p.x, at[1] - p.y, at[2] - p.z), q };
}
export const PALM = [0, 0.058, -0.014];        // centre of the palm in hand space
/** Support-hand anchors for a reload, authored in view space for the blaster held in its reload stance `pose`:
 *  the hand always comes up from the lower left with its palm towards the cell. */
export function reloadHands(pose, cellAt, chargeAt, rackAt, grab) {
  const inv = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.r[0] * DEG, pose.r[1] * DEG, pose.r[2] * DEG, 'YXZ')).invert();
  const dir = (v) => new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(inv).toArray();
  const pos = (v) => new THREE.Vector3(v[0] - pose.p[0], v[1] - pose.p[1], v[2] - pose.p[2]).applyQuaternion(inv).toArray();
  const gy = dir(grab ? grab[0] : [0.2, 0.6, -0.75]), gz = dir(grab ? grab[1] : [-0.85, -0.3, 0.3]);
  const out = { cellAt, cell: anchor(cellAt, PALM, gy, gz), away: anchor(pos([-0.10, -0.40, -0.24]), PALM, gy, gz) };
  if (chargeAt) out.charge = anchor(chargeAt, [-0.004, 0.098, -0.026], dir([0.55, 0.62, -0.56]), dir([-0.62, 0.70, 0.35]));
  if (rackAt) out.rack = anchor(rackAt, PALM, dir([0.45, 0.55, -0.70]), dir([-0.70, -0.55, 0.45]));
  return out;
}

/** Muzzle flash: how large it is (burst: width of the star, len and wid: the tongue ahead of it, side: jets out of a
 *  brake, ring: a ring round it). The cards are made by flashCards once the blaster's muzzleStyle is known. */
export function buildFlash(k, f) { k.flash = f; }
/** The cards of a flash around the origin (its node sits on the muzzle). Small and sharp: a star with a hot heart and
 *  a tongue, tinted by the shot; the runtime turns, stretches and swaps the star for every shot. */
export function flashCards(k, style) {
  const f = k.flash; if (!f || style === 'quiet') return;
  const S = f.burst * (style === 'wide' ? 0.52 : style === 'long' ? 0.46 : 0.60), L = f.len * (style === 'wide' ? 0.62 : style === 'long' ? 0.72 : 0.60), wd = f.wid * (style === 'wide' ? 0.72 : 0.50);
  k.to('flash');
  k.fx('star', S, S, 'rear', { p: [0, 0, -0.010], bucket: 'star' });
  k.fx('dot', S * 0.36, S * 0.36, 'rear', { p: [0, 0, -0.006], bucket: 'hot' });
  for (const a of [0, 60, 120]) k.quad(fxRect(style === 'wide' ? 'fan' : 'jet'), L, wd, 'right', 'lit', { p: [0, 0, -L * 0.47], r: [0, 0, a], bucket: 'flash' });
  if (f.side || style === 'long') { const s = f.side || f.burst * 0.8; for (const x of [-1, 1]) k.fx('jet', s * 0.62, s * 0.22, 'rear', { p: [x * s * 0.30, 0, 0.012], r: [0, 0, x > 0 ? 0 : 180], bucket: 'flash' }); }
}
export function buildHands(k, gripPose, holdPose) {
  const R = buildHand(k, 'handR', gripPose || 'grip', false, true);           // the trigger hand sits behind the blaster: fewer sides
  const bend = KIT_DBG.holdArm || HAND_POSE[holdPose || 'hold'].arm;
  const L = buildHand(k, 'handL', holdPose || 'hold', true, k.lite, bend);
  buildHand(k, 'handLopen', 'open', true, k.lite, bend);
  return { R, L };
}

/** Upgrade tell (SPEC 12): a small dark plate behind the sight, tipped toward the eye, with one lit bar per mark
 *  ("II", "III"). Two groups, 'mk2' and 'mk3'; the runtime shows the one that fits. Mk I has no plate. */
export function buildMarks(k, at) {
  if (!at) return;
  const pitch = 0.0058, bw = 0.0032, bh = 0.0092, ph = 0.0136, pt = 0.0026;
  for (const n of [2, 3]) {
    k.to('mk' + n);
    k.push(at.p, at.r || [-38, 0, 0]);
    const pw = n * pitch + 0.0052;
    k.box(pw, ph, pt, 'black', { p: [0, ph / 2, 0], b: 0.0009 });
    k.box(pw - 0.0022, ph - 0.0022, 0.0006, 'hole', { p: [0, ph / 2, pt / 2 + 0.0001], b: 0 });
    for (let i = 0; i < n; i++) k.box(bw, bh, 0.0008, 'lit', { p: [(i - (n - 1) / 2) * pitch, ph / 2, pt / 2 + 0.0006], b: 0, bucket: 'pip' });
    k.fx('halo', pw * 2.1, ph * 2.0, 'rear', { p: [0, ph / 2, pt / 2 + 0.0016], bucket: 'pipGlow' });
    k.pop();
  }
  k.to('body');
}

/** Pistol grip, trigger and guard shared by the three conventional layouts; (du, dv) shifts the set.
 *  Returns the trigger-hand anchor. */
export function gripSet(k, du = 0, dv = 0) {
  k.push([0, dv, -du]);
  k.ex([[0.012, -0.029], [-0.046, -0.029], [-0.052, -0.050, 0.008], [-0.078, -0.126, 0.007], [-0.034, -0.131, 0.007], [-0.016, -0.074, 0.01], [-0.006, -0.052, 0.006]], 0.031, 'rubber', { b: 0.006, cs: 4 });
  for (let i = 0; i < 5; i++) k.box(0.0316, 0.0016, 0.026, 'hole', { p: [0, -0.066 - i * 0.012, 0.047 + i * 0.0042], r: [16, 0, 0], b: 0 });
  k.ex([[-0.020, -0.073], [0.058, -0.073, 0.010], [0.076, -0.047], [0.070, -0.047], [0.055, -0.0685, 0.008], [-0.018, -0.0685]], 0.015, 'polyDk', { b: 0.002 });
  k.ex([[0.008, -0.030], [0.016, -0.030], [0.0125, -0.046, 0.004], [0.019, -0.059, 0.002], [0.015, -0.061, 0.002], [0.0055, -0.047, 0.004]], 0.0065, 'steel', { b: 0.001 });
  k.pop();
  return anchor([0.0165, -0.078 + dv, 0.046 - du], [0.002, 0.052, -0.016], [-0.34, -0.20, -0.92], [0.92, -0.05, -0.36]);
}
export const UNDER = [0.80, 0.30, -0.52], BACK = [0.10, -0.95, -0.30];
export const hexSlot = (u0, u1, h) => [[u0, 0], [u0 + h, h], [u1 - h, h], [u1, 0], [u1 - h, -h], [u0 + h, -h]];
