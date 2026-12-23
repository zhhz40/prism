// Prism Tag v2 — first-person blasters (SPEC 6.9). Owner: viewmodel agent.
// The four blasters are modelled in code: chamfered side-profile extrusions, lathed barrels and lofted gloves are
// baked into a few merged meshes per weapon. One patched MeshStandardMaterial reads roughness, metalness and the
// skin masks per vertex, so a whole gun body is a single draw call and a finish change is two uniforms.
// Gun space: metres, +x right, +y up, -z forward (muzzle), origin on the bore axis above the trigger.
import { WEAPONS, WEAPON_IDS, SKINS, BEAMS, RULES, END_MOMENT, gunAt } from '../core/const.js';
import { clamp, lerp, damp, DEG, angDiff, makeRng } from '../core/util.js';

/* global THREE */

// ---------------------------------------------------------------- maths
const sat = (t) => clamp(t, 0, 1);
const smooth = (t) => { t = sat(t); return t * t * (3 - 2 * t); };
const seg = (t, a, b) => sat((t - a) / (b - a));
const easeOut = (t) => { t = sat(t); return 1 - (1 - t) * (1 - t) * (1 - t); };
const easeIn = (t) => { t = sat(t); return t * t * t; };
const pulse01 = (t, a, b, c, d) => smooth(seg(t, a, b)) * (1 - smooth(seg(t, c, d)));

// ---------------------------------------------------------------- staging and feel (plain numbers, tested in Node)
/** Where each blaster is held at the hip, in view space (metres right, up, forward; degrees pitch, yaw, roll).
 *  The same in both worlds. */
export const HIP = {
  pulse:    { p: [0.150, -0.125, -0.460], r: [7, 11, -4] },
  scatter:  { p: [0.150, -0.135, -0.490], r: [7, 9, -6] },
  longshot: { p: [0.180, -0.122, -0.520], r: [2.5, 6, -4] },
  volt:     { p: [0.150, -0.115, -0.500], r: [7, 10, -8] },
};
/** Recoil per blaster: back (m) and rise, roll, yaw (degrees) of one shot, climb (degrees each shot of held fire
 *  leaves behind for a moment), spring frequency w (rad/s) and damping z, heat per shot, light thrown by the flash. */
const CLIMB_FALL = 5;                            // per second: how fast the climb of held fire eases off
export const FEEL = {
  pulse:    { back: 0.018, rise: 2.3, climb: 0.5, roll: 1.1, yaw: 0.45, w: 23, z: 0.7, heat: 0.11, light: 2.6 },
  scatter:  { back: 0.058, rise: 8.5, roll: 2.4, yaw: 1.4, w: 15, z: 0.62, heat: 0.55, light: 3.8 },
  longshot: { back: 0.062, rise: 6.5, roll: 1.4, yaw: 0.7, w: 12, z: 0.7, heat: 0.85, light: 3.4 },
  volt:     { back: 0.011, rise: 1.35, climb: 0.22, roll: 1.8, yaw: 0.8, w: 30, z: 0.62, heat: 0.14, light: 2.0 },
};
const VIEW_TAN = Math.tan(25 * DEG);            // the weapon camera: 50 degrees top to bottom (SPEC 6.7)
/** Narrow screens pull the blaster in a little, wide ones let it out. */
const edgeFor = (aspect) => lerp(1, clamp((aspect || 2.16) / 2.164, 0.72, 1.12), 0.6);
/** Where a point of a blaster held in `pose` lands on screen: [x, y, depth], x and y from -1 to 1 (y up). */
export function stagePoint(pose, pt, aspect, out = [0, 0, 0]) {
  const cx = Math.cos(pose.r[0] * DEG), sx = Math.sin(pose.r[0] * DEG), cy = Math.cos(pose.r[1] * DEG), sy = Math.sin(pose.r[1] * DEG), cz = Math.cos(pose.r[2] * DEG), sz = Math.sin(pose.r[2] * DEG);
  const x1 = pt[0] * cz - pt[1] * sz, y1 = pt[0] * sz + pt[1] * cz, z1 = pt[2];               // roll
  const y2 = y1 * cx - z1 * sx, z2 = y1 * sx + z1 * cx;                                        // pitch
  const x3 = x1 * cy + z2 * sy, z3 = -x1 * sy + z2 * cy;                                       // yaw
  const x = pose.p[0] * edgeFor(aspect) + x3, y = pose.p[1] + y2, z = pose.p[2] + z3;
  out[0] = x / (-z * VIEW_TAN * aspect); out[1] = y / (-z * VIEW_TAN); out[2] = -z;
  return out;
}
/** Held feel: how the blaster trails the view. gain: seconds of trail; max: degrees; w: spring frequency (rad/s). */
export const HELD = { gain: 0.011, maxYaw: 3.2, maxPitch: 2.4, w: 13, calm: 0.3 };
/** Critically damped follower, stepped exactly for any dt: x chases `target` and never swings past a steady one. */
export function critStep(s, target, w, dt) {
  const e = Math.exp(-w * dt), d = s.x - target, c = s.v + w * d;
  s.x = target + (d + c * dt) * e; s.v = (s.v - c * w * dt) * e;
  return s;
}
/** Degrees the blaster trails behind a turn of `speed` degrees a second. */
export function lagTarget(speed, max, calm) { return clamp(speed * HELD.gain, -max, max) * (calm ? HELD.calm : 1); }
/** The room's light as the engine reads it from the camera picture (level about 0.35 in a dark room to 1.6 in
 *  sunlight, r g b a gentle tint around 1) as one multiplier per channel. Neutral when there is none. */
export function roomLight(cam, out = [1, 1, 1]) {
  const ok = cam && typeof cam === 'object' && typeof cam.level === 'number' && cam.level === cam.level;
  const lv = ok ? clamp(cam.level, 0.3, 1.7) : 1, ch = (v) => (ok && typeof v === 'number' && v === v ? clamp(v, 0.8, 1.2) : 1);
  out[0] = lv * ch(cam && cam.r); out[1] = lv * ch(cam && cam.g); out[2] = lv * ch(cam && cam.b);
  return out;
}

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
let WHITE = null;
function linear(hex) { const c = new THREE.Color(hex).convertSRGBToLinear(); return [c.r, c.g, c.b]; }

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
  for (let v = 0; v < nv; v++) {
    const f = ((v / 3) | 0) * 3, ax = fn[f], ay = fn[f + 1], az = fn[f + 2], al = Math.hypot(ax, ay, az) || 1;
    let x = 0, y = 0, z = 0;
    for (let u = head.get(keys[v]); u >= 0; u = next[u]) {
      const ft = (u / 3) | 0, g = ft * 3, bx = fn[g], by = fn[g + 1], bz = fn[g + 2], bl = Math.hypot(bx, by, bz);
      if (bl < 1e-13 || ax * bx + ay * by + az * bz < cosT * al * bl) continue;
      const w = faceW ? faceW[ft] : 1; x += bx * w; y += by * w; z += bz * w;
    }
    const l = Math.hypot(x, y, z);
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
function xform(p, r, s) {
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
function ringSoup(rings, S, capA, capB) {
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

class Kit {
  constructor(seed) { this.out = {}; this.group = 'body'; this.stack = [new THREE.Matrix4()]; this.rng = makeRng(seed); this.tris = 0; }
  to(group) { this.group = group; return this; }
  push(p, r, s) { this.stack.push(this.top().clone().multiply(xform(p, r, s))); return this; }
  pushM(m) { this.stack.push(this.top().clone().multiply(m)); return this; }
  pop() { this.stack.pop(); return this; }
  top() { return this.stack[this.stack.length - 1]; }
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
    const col = new Float32Array(nv * 3), srf = new Float32Array(nv * 4);
    const c = S.lin || (S.lin = linear(S.c)), j = 1 + (this.rng() - 0.5) * (o.jitter === undefined ? 0.1 : o.jitter);
    const mb = S.mask === 1 ? 1 : 0, ma = S.mask === 2 ? 1 : 0;
    for (let v = 0; v < nv; v++) {
      const w = wear ? wear[v] * S.wear : 0, lift = S.mask ? 1 + w * 0.45 : 1;
      col[v * 3] = lerp(c[0] * j * lift, 0.42, S.mask ? 0 : w * 0.16); col[v * 3 + 1] = lerp(c[1] * j * lift, 0.43, S.mask ? 0 : w * 0.16); col[v * 3 + 2] = lerp(c[2] * j * lift, 0.45, S.mask ? 0 : w * 0.16);
      srf[v * 4] = S.r * (1 - w * 0.35); srf[v * 4 + 1] = S.m; srf[v * 4 + 2] = mb * (1 - w * 0.05); srf[v * 4 + 3] = ma;
    }
    const g = this.out[this.group] || (this.out[this.group] = {}), b = o.bucket || 'pbr';
    (g[b] || (g[b] = [])).push({ pos, nrm, uv, col, srf });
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
    const b = o.b === undefined ? 0.0012 : o.b, g = slab(pts, width, b, o.holes, o.cs), pos = g.attributes.position.array;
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
    const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[1], 1e-5), p[0])), o.seg || 16);
    return this.put(g, surf, { crease: 40, ...o, pre: this.pre(o, orient('z')) });
  }
  /** Cylinder along axis 'x' | 'y' | 'z' centred on o.p; r1 is the forward / right / upper end. */
  cyl(axis, r0, len, surf, o = {}) {
    const g = new THREE.CylinderGeometry(o.r1 === undefined ? r0 : o.r1, r0, len, o.seg || 12, 1, !!o.open);
    return this.put(g, surf, { crease: 50, ...o, pre: this.pre(o, orient(axis)) });
  }
  /** Box with every edge chamfered (w along x, h along y, d along z). */
  box(w, h, d, surf, o = {}) {
    const b = o.b === undefined ? 0.001 : o.b, c = Math.min(b, w / 2 - 1e-5, h / 2 - 1e-5), x = w / 2, y = h / 2;
    const pts = c > 0 ? [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]] : [[-x, -y], [x, -y], [x, y], [-x, y]];
    return this.slabPut(pts, d, surf, { ...o, b: Math.min(b, d / 2 - 1e-5) }, 'front', [0, 0, 0]);
  }
  torus(R, r, surf, o = {}) {
    return this.put(new THREE.TorusGeometry(R, r, o.rs || 6, o.seg || 16, o.arc || Math.PI * 2), surf, { crease: 70, ...o });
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
  /** Additive sprite cell from the fx atlas (glints, reticles, halos). */
  fx(cell, wm, hm, face, o = {}) {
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

// ---------------------------------------------------------------- textures (all drawn in code)
const ATLAS_W = 512, ATLAS_H = 256;
const DECALS = {              // px rects in the stencil atlas
  pulse: [4, 4, 190, 58], scatter: [200, 4, 190, 58], longshot: [4, 66, 190, 58], volt: [200, 66, 190, 58],
  maker: [4, 130, 250, 34], serial: [4, 168, 250, 26], hot: [262, 130, 126, 40],
  safe: [396, 48, 112, 36], stripe: [396, 90, 112, 44], ticks: [262, 174, 126, 26], arrow: [396, 140, 112, 34],
  num: [4, 198, 120, 54],
};
const FX_CELLS = { dot: 0, burstA: 1, burstB: 2, jet: 3, ring: 4, glint: 5, reticle: 6, arc: 7, halo: 8 };
function fxRect(cell) { const i = FX_CELLS[cell], x = i % 4, y = (i / 4) | 0; return [x / 4 + 0.004, 1 - (y + 1) / 4 + 0.004, 0.242, 0.242]; }

function grainTexture(aniso) {
  const N = 256, d = new Uint8Array(N * N * 4), rng = makeRng(77);
  const layer = (cells) => {
    const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rng();
    return (x, y) => {
      const fx = x / N * cells, fy = y / N * cells, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
      const a = g[(y0 % cells) * cells + (x0 % cells)], b = g[(y0 % cells) * cells + ((x0 + 1) % cells)], c = g[((y0 + 1) % cells) * cells + (x0 % cells)], e = g[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
      return lerp(lerp(a, b, tx), lerp(c, e, tx), ty);
    };
  };
  const blotch = layer(5), mid = layer(20), fine = layer(128);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, b = blotch(x, y), m = mid(x, y), f = fine(x, y);
    d[i] = Math.round(255 * (0.5 + 0.34 * (f - 0.5) + 0.16 * (m - 0.5)));           // R: bump height (fine grain)
    d[i + 1] = Math.round(255 * clamp(0.80 + 0.16 * b + 0.07 * m - 0.03 * f, 0, 1));  // G: roughness mottling
    d[i + 2] = 255; d[i + 3] = 255;
  }
  for (let s = 0; s < 46; s++) {                                           // handling marks: slightly shinier hairlines
    let x = rng() * N, y = rng() * N; const a = (rng() - 0.5) * 0.7 + (rng() < 0.2 ? 1.57 : 0), len = 6 + rng() * 34, k = 0.80 + rng() * 0.12;
    for (let t = 0; t < len; t++) { const i = ((Math.floor(y) & 255) * N + (Math.floor(x) & 255)) * 4; d[i + 1] = Math.round(d[i + 1] * k); x += Math.cos(a); y += Math.sin(a); }
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}

function fxTexture() {
  const N = 512, C = 128, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d'), rng = makeRng(31);
  const cell = (name, draw) => { const i = FX_CELLS[name]; g.save(); g.translate((i % 4) * C + C / 2, ((i / 4) | 0) * C + C / 2); g.beginPath(); g.rect(-C / 2, -C / 2, C, C); g.clip(); draw(); g.restore(); };
  const glow = (r, stops) => { const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); for (const [o, a] of stops) gr.addColorStop(o, 'rgba(255,255,255,' + a + ')'); g.fillStyle = gr; g.fillRect(-C / 2, -C / 2, C, C); };
  const spikes = (n, r0, r1, wd, jit) => {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rng() - 0.5) * jit, len = lerp(r0, r1, rng());
      g.save(); g.rotate(a); const gr = g.createLinearGradient(0, 0, len, 0); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.moveTo(0, -wd); g.quadraticCurveTo(len * 0.5, -wd * 0.5, len, 0); g.quadraticCurveTo(len * 0.5, wd * 0.5, 0, wd); g.fill(); g.restore();
    }
    g.globalCompositeOperation = 'source-over';
  };
  cell('dot', () => glow(60, [[0, 1], [0.25, 0.55], [0.6, 0.12], [1, 0]]));
  cell('burstA', () => { glow(34, [[0, 1], [0.4, 0.7], [1, 0]]); spikes(7, 30, 60, 9, 0.5); glow(16, [[0, 1], [1, 0]]); });
  cell('burstB', () => { glow(28, [[0, 1], [0.5, 0.55], [1, 0]]); spikes(5, 38, 62, 11, 0.9); spikes(9, 14, 30, 5, 0.6); });
  cell('jet', () => {
    g.globalCompositeOperation = 'lighter';
    for (const [len, wd, a] of [[118, 22, 0.55], [92, 13, 0.8], [60, 7, 1]]) {
      const gr = g.createLinearGradient(-60, 0, -60 + len, 0); gr.addColorStop(0, 'rgba(255,255,255,' + a + ')'); gr.addColorStop(0.5, 'rgba(255,255,255,' + a * 0.5 + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.moveTo(-60, 0); g.quadraticCurveTo(-60 + len * 0.18, -wd, -60 + len * 0.45, -wd * 0.55); g.lineTo(-60 + len, 0); g.lineTo(-60 + len * 0.45, wd * 0.55); g.quadraticCurveTo(-60 + len * 0.18, wd, -60, 0); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  });
  cell('ring', () => { g.lineWidth = 7; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.shadowColor = '#fff'; g.shadowBlur = 12; g.beginPath(); g.arc(0, 0, 42, 0, 7); g.stroke(); });
  cell('glint', () => {
    g.shadowColor = '#fff'; g.shadowBlur = 10; g.lineCap = 'round';
    g.lineWidth = 9; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.beginPath(); g.arc(0, 0, 40, Math.PI * 1.08, Math.PI * 1.5); g.stroke();
    g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,0.4)'; g.beginPath(); g.arc(0, 0, 30, Math.PI * 0.12, Math.PI * 0.4); g.stroke();
  });
  cell('reticle', () => {
    g.shadowColor = '#fff'; g.shadowBlur = 6; g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 3.2;
    g.beginPath(); g.arc(0, 0, 34, 0, 7); g.stroke(); g.beginPath(); g.arc(0, 0, 3.4, 0, 7); g.fill();
    for (let i = 0; i < 4; i++) { g.save(); g.rotate(i * Math.PI / 2); g.fillRect(-1.6, 34, 3.2, 12); g.restore(); }
  });
  cell('arc', () => {
    g.strokeStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 8; g.lineJoin = 'round';
    for (let k = 0; k < 6; k++) {
      const a = rng() * 7; let r = 4; g.lineWidth = 1.5 + rng() * 2.5; g.beginPath(); g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      for (let s = 0; s < 6; s++) { r += 6 + rng() * 6; const b = a + (rng() - 0.5) * 1.1; g.lineTo(Math.cos(b) * r, Math.sin(b) * r); }
      g.stroke();
    }
    glow(20, [[0, 0.9], [1, 0]]);
  });
  cell('halo', () => { g.save(); g.scale(1, 0.34); glow(62, [[0, 0.9], [0.35, 0.4], [1, 0]]); g.restore(); });
  const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 2;
  return t;
}

function decalTexture(onRedraw) {
  const cv = document.createElement('canvas'); cv.width = ATLAS_W; cv.height = ATLAS_H;
  const g = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv);
  const draw = () => {
    g.clearRect(0, 0, ATLAS_W, ATLAS_H); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.textBaseline = 'middle';
    const disp = '"Big Shoulders Stencil Display", "Saira Stencil One", "Arial Narrow", Impact, sans-serif', mono = '"Chivo Mono", ui-monospace, Menlo, Consolas, monospace';
    const text = (key, str, font, align) => {
      const d = DECALS[key]; g.save(); g.beginPath(); g.rect(d[0], d[1], d[2], d[3]); g.clip(); g.font = font; g.textAlign = align || 'left';
      g.fillText(str, align === 'center' ? d[0] + d[2] / 2 : d[0] + 2, d[1] + d[3] / 2 + 2); g.restore();
    };
    text('pulse', 'PR-' + WEAPONS.pulse.mag, '900 64px ' + disp); text('scatter', 'SC-0' + WEAPONS.scatter.mag, '900 64px ' + disp);
    text('longshot', 'LS-0' + WEAPONS.longshot.mag, '900 64px ' + disp); text('volt', 'VT-' + WEAPONS.volt.mag, '900 64px ' + disp);
    text('maker', 'PRISM RANGE EQUIPMENT', '700 26px ' + disp); text('serial', 'SER 2-04417 / FY', '500 17px ' + mono);
    text('safe', 'S   F', '700 34px ' + disp); text('num', '07', '900 60px ' + disp);
    let d = DECALS.hot; g.lineWidth = 4; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(d[0] + 20, d[1] + 6); g.lineTo(d[0] + 36, d[1] + 34); g.lineTo(d[0] + 4, d[1] + 34); g.closePath(); g.stroke(); g.fillRect(d[0] + 18.5, d[1] + 16, 3, 10); g.fillRect(d[0] + 18.5, d[1] + 28, 3, 3);
    g.font = '900 34px ' + disp; g.textAlign = 'left'; g.fillText('HOT', d[0] + 46, d[1] + d[3] / 2 + 2);
    d = DECALS.stripe; g.save(); g.beginPath(); g.rect(d[0], d[1], d[2], d[3]); g.clip(); for (let x = -40; x < d[2] + 40; x += 28) { g.beginPath(); g.moveTo(d[0] + x, d[1] + d[3]); g.lineTo(d[0] + x + 14, d[1] + d[3]); g.lineTo(d[0] + x + 14 + d[3], d[1]); g.lineTo(d[0] + x + d[3], d[1]); g.fill(); } g.restore();
    d = DECALS.ticks; for (let i = 0; i <= 20; i++) g.fillRect(d[0] + 3 + i * 6, d[1] + 2, 2, i % 5 ? 10 : 22);
    d = DECALS.arrow; g.lineWidth = 6; g.lineJoin = 'miter'; for (let i = 0; i < 4; i++) { const x = d[0] + 10 + i * 26; g.beginPath(); g.moveTo(x, d[1] + 5); g.lineTo(x + 12, d[1] + d[3] / 2); g.lineTo(x, d[1] + d[3] - 5); g.stroke(); }
    tex.needsUpdate = true; if (onRedraw) onRedraw();
  };
  draw();
  try { if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('900 64px "Big Shoulders Stencil Display"'), document.fonts.load('500 17px "Chivo Mono"')]).then(draw, () => {}); } catch (e) { /* font loading is optional */ }
  tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
  return tex;
}

function gaugeTexture(cells) {
  const w = cells * 4, t = new THREE.DataTexture(new Uint8Array(w * 4), w, 1, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.userData = { cells, key: -999 };
  return t;
}
/** Light the first `lit` cells (the rest stay as dim outlines); `all` forces every cell to one level (0..1). */
function setGauge(t, lit, all) {
  const key = all === undefined ? lit : -1 - Math.round(all * 20);
  if (t.userData.key === key) return;
  t.userData.key = key;
  const d = t.image.data, n = t.userData.cells;
  for (let c = 0; c < n; c++) for (let k = 0; k < 4; k++) {
    const v = k === 3 ? 0 : (all !== undefined ? all : (c < lit ? 1 : 0.07)), i = (c * 4 + k) * 4;
    d[i] = d[i + 1] = d[i + 2] = Math.round(255 * v); d[i + 3] = 255;
  }
  t.needsUpdate = true;
}

// ---------------------------------------------------------------- materials
// Finish styles (SKINS[].style). The pattern is drawn by the shader on the body-masked surfaces, in gun space, so one
// material serves every blaster and a finish change is a handful of uniforms.
const STYLE = { plain: 0, stripes: 1, camo: 2, weave: 3, metal: 4, glow: 5, flow: 6, holo: 7 };
const VM_TIME = { value: 0 };          // seconds, shared by every finish that moves
const FINISH_PARS = `
varying vec4 vSurf;
varying vec3 vObj;
varying vec3 vObjN;
uniform vec3 uBody;
uniform vec3 uAccent;
uniform vec3 uAlt;
uniform float uInk;
uniform float uStyle;
uniform float uTime;
uniform vec3 uRoom;
float vmHash( vec3 p ) { p = fract( p * 0.3183099 + vec3( 0.71, 0.113, 0.419 ) ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float vmNoise( vec3 x ) {
  vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( vmHash( i ), vmHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( vmHash( i + vec3( 0.0, 1.0, 0.0 ) ), vmHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( vmHash( i + vec3( 0.0, 0.0, 1.0 ) ), vmHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( vmHash( i + vec3( 0.0, 1.0, 1.0 ) ), vmHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ), f.z );
}`;
const FINISH_MAIN = `
{
  float vmB = vSurf.z, vmA = vSurf.w;
  vec3 vmBody = uBody, vmGlow = vec3( 0.0 );
  float vmShade = dot( diffuseColor.rgb, vec3( 0.3333 ) );
  if ( uStyle > 0.5 && vmB + vmA > 0.01 ) {
    vec3 q = vObj, an = abs( vObjN );
    vec2 uv = an.x > max( an.y, an.z ) ? vec2( q.z, q.y ) : ( an.y > an.z ? vec2( q.z, q.x ) : vec2( q.x, q.y ) );
    vec3 vmV = normalize( vViewPosition );
    float ndv = saturate( dot( normal, vmV ) );
    if ( uStyle < 1.5 ) {                                    // stripes: diagonal bands of alt
      float s = dot( q, vec3( 0.45, 1.0, 1.0 ) ) / 0.027, w = fwidth( s ) * 0.75;
      vmBody = mix( uBody, uAlt, smoothstep( 0.25 - w, 0.25 + w, abs( fract( s ) - 0.5 ) ) );
    } else if ( uStyle < 2.5 ) {                             // camo: square blocks in three tones
      vec2 c = floor( uv / 0.0056 );
      float n = vmNoise( vec3( c * 0.2, 1.7 ) ) * 0.62 + vmNoise( vec3( c * 0.57, 7.3 ) ) * 0.38;
      float n2 = vmNoise( vec3( c * 0.31 + 31.7, 4.1 ) );
      vmBody = n > 0.55 ? uAlt : ( n2 > 0.63 ? mix( uBody, uAccent, 0.42 ) : ( n < 0.4 ? uBody * 1.5 : uBody ) );
    } else if ( uStyle < 3.5 ) {                             // weave: 2 x 2 carbon twill under a clear coat
      vec2 c = uv / 0.0036, ci = floor( c ), cf = fract( c );
      float over = step( 2.0, mod( ci.x + ci.y, 4.0 ) );
      float tow = mix( sin( 3.14159 * cf.x ), sin( 3.14159 * cf.y ), over );
      float sheen = mix( over, 1.0 - over, smoothstep( 0.35, 0.8, ndv ) );       // the two tow directions trade places as the view tilts
      float keep = saturate( 1.8 - fwidth( c.x ) * 1.8 - fwidth( c.y ) * 1.8 );  // too small to draw: fade to the mean
      vmBody = mix( uBody, uAlt, mix( 1.1, ( 0.2 + 2.5 * sheen ) * ( 0.35 + 0.65 * tow ), keep ) );
      roughnessFactor = mix( roughnessFactor, 0.16 + 0.2 * sheen, vmB ); metalnessFactor = mix( metalnessFactor, 0.45, vmB );
    } else if ( uStyle < 4.5 ) {                             // metal: polished, with a studio horizon in the reflection
      vec3 r = reflect( -vmV, normal );
      float sky = smoothstep( -0.2, 0.4, r.y );
      vmBody = uBody * 2.6;
      metalnessFactor = mix( metalnessFactor, 1.0, vmB ); roughnessFactor = mix( roughnessFactor, clamp( roughnessFactor * 0.3, 0.06, 1.0 ), vmB );
      float band = smoothstep( 0.0, 0.12, r.y ) * ( 1.0 - smoothstep( 0.12, 0.5, r.y ) );        // the bright strip just above the horizon
      vmGlow = vmBody * vmB * ( 0.13 + 0.38 * sky + 0.9 * band + 1.4 * pow( saturate( r.y ), 20.0 ) );
    } else if ( uStyle < 5.5 ) {                             // glow: accent parts shine, thin traces run along the body
      float pitch = 0.0125, row = floor( uv.y / pitch ), off = abs( fract( uv.y / pitch ) - 0.5 ) * pitch;
      float lw = 0.0006 + fwidth( uv.y ) * 0.6;
      float line = 1.0 - smoothstep( lw * 0.6, lw * 1.5, off );
      float dash = step( 0.4, vmHash( vec3( row, floor( uv.x / 0.034 + row * 0.37 ), 3.0 ) ) );
      float run = 0.5 + 0.5 * sin( uv.x * 42.0 + uTime * 2.6 + row * 1.7 );
      float tr = line * dash * vmB;
      vmBody = mix( uBody, uAccent * 0.4, tr );
      vmGlow = uAccent * ( tr * ( 0.7 + 1.5 * run * run ) + vmA * ( 1.15 + 0.25 * sin( uTime * 2.0 ) ) );
    } else if ( uStyle < 6.5 ) {                             // flow: veins of alt drift slowly along the body
      vec3 p = q * vec3( 34.0, 44.0, 27.0 ) + vec3( 0.0, 0.0, uTime * 0.5 );
      float n = vmNoise( p ) * 0.62 + vmNoise( p * 2.3 + 5.1 ) * 0.38;
      float vein = 1.0 - smoothstep( 0.0, 0.09, abs( n - 0.5 ) ), heat = vein * vein;
      vec3 lava = mix( uAccent, uAlt, heat );
      vmBody = mix( uBody * ( 0.5 + 1.0 * n ), lava, heat * 0.8 );
      vmGlow = lava * ( heat * vmB * ( 1.2 + 0.3 * sin( uTime * 1.3 + n * 9.0 ) ) );
      roughnessFactor = mix( roughnessFactor, 0.78, vmB );
    } else {                                                 // holo: the colour depends on the angle you look from
      float hue = ndv * 1.2 + dot( q, vec3( 2.0, 5.5, 3.2 ) ) + vmNoise( q * 55.0 ) * 0.07;
      vec3 rain = 0.5 + 0.5 * cos( 6.28318 * ( hue + vec3( 0.0, 0.33, 0.67 ) ) );
      vmBody = mix( uBody, rain, 0.85 );
      metalnessFactor = mix( metalnessFactor, 0.8, vmB ); roughnessFactor = mix( roughnessFactor, 0.2, vmB );
      vmGlow = rain * ( vmB * ( 0.1 + 0.4 * pow( 1.0 - ndv, 2.0 ) ) );
    }
  }
  diffuseColor.rgb *= mix( vec3( 1.0 ), vmBody, vmB ) * mix( vec3( 1.0 ), uAccent, vmA );
  totalEmissiveRadiance += vmGlow * vmShade;
}`;
/** Standard material that takes roughness, metalness and the skin masks from the `surf` vertex attribute. */
const ROOM = { value: null }, ROOM_ONE = { value: null };      // light of the real room on the blaster in hand; menus use the neutral one
/** false, because the engine lights the weapon layer with the room's light itself (its lamps and the exposure, SPEC
 *  13.20): only what is the viewmodel's own follows the room here (what the blaster and the glass mirror, stand-in
 *  lights). true would have the blaster's shader take the room's light on all the light it reflects, and is only
 *  right over an engine that leaves the weapon layer's lights alone: with this engine the room would count twice. */
const ROOM_ALL = false;
function pbrMaterial(skin, opts = {}, ink = false, room = ROOM_ONE) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: PBR_ENV, ...opts });
  m.userData.skin = skin;
  m.extensions = { derivatives: true };                    // fwidth for the finish patterns (WebGL 1)
  m.customProgramCacheKey = () => (ink ? 'vm3-ink' : 'vm3');
  m.onBeforeCompile = (sh) => {
    const u = m.userData.skin;
    sh.uniforms.uBody = u.uBody; sh.uniforms.uAccent = u.uAccent; sh.uniforms.uAlt = u.uAlt; sh.uniforms.uInk = u.uInk; sh.uniforms.uStyle = u.uStyle; sh.uniforms.uTime = VM_TIME; sh.uniforms.uRoom = room;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surf;\nvarying vec4 vSurf;\nvarying vec3 vObj;\nvarying vec3 vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf; vObj = position; vObjN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + FINISH_PARS)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vSurf.x, 0.045, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vSurf.y;')
      .replace('#include <normal_fragment_maps>', '#ifdef USE_BUMPMAP\nnormal = perturbNormalArb( -vViewPosition, normal, dHdxy_fwd() * ( 1.0 - 0.8 * vSurf.y ), faceDirection );\n#endif')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + FINISH_MAIN
        + (ink ? '\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), uInk * (1.0 - vSurf.w));' : ''))   // stencils turn dark on a pale finish
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.directDiffuse *= uRoom; reflectedLight.indirectDiffuse *= uRoom; reflectedLight.directSpecular *= uRoom; reflectedLight.indirectSpecular *= uRoom;');   // its own glow is not the room's
  };
  return m;
}
function skinUniforms(id) {
  const s = SKINS.find((k) => k.id === id) || SKINS[0];
  const u = { uBody: { value: new THREE.Color() }, uAccent: { value: new THREE.Color() }, uAlt: { value: new THREE.Color() }, uInk: { value: 0 }, uStyle: { value: 0 }, id: null };
  return applySkin(u, s);
}
function applySkin(u, s) {
  // Finishes are stored as sRGB swatches; lift the darkest bodies a little so the blaster still reads at dusk.
  u.uBody.value.setHex(s.body).convertSRGBToLinear(); u.uAccent.value.setHex(s.accent).convertSRGBToLinear();
  u.uAlt.value.setHex(s.alt === undefined ? s.accent : s.alt).convertSRGBToLinear(); u.uStyle.value = STYLE[s.style] || 0;
  const b = u.uBody.value, lum = 0.2126 * b.r + 0.7152 * b.g + 0.0722 * b.b, k = lum < 0.035 ? 0.035 / Math.max(lum, 0.004) : 1;
  b.multiplyScalar(Math.min(k, 2.4)); u.uInk.value = lum > 0.3 ? 1 : 0; u.id = s.id;
  return u;
}
/** Light that only adds: colour is summed and the canvas alpha is left alone, so in AR a glow never dims the camera
 *  picture behind it (plain additive blending also raises alpha, which shows as dark fringes over the video). */
function additive(m) {
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}
/** The material set for one skin. Shared by all four blasters of that skin. */
function materialSet(S, skinId, tintHex, room) {
  const skin = skinUniforms(skinId), q = S.R.quality;
  WHITE = WHITE || new THREE.Color(1, 1, 1);
  const grain = { roughnessMap: S.tex.grain, bumpMap: q > 0 ? S.tex.grain : null, bumpScale: 0.00006, envMap: S.R.env || null };
  const set = {
    skin,
    pbr: pbrMaterial(skin, grain, false, room),
    hand: pbrMaterial(skin, { ...grain, bumpScale: 0.0001, morphTargets: true, morphNormals: true }, false, room),
    decal: pbrMaterial(skin, { map: S.tex.decal, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMap: S.R.env || null, opacity: 0.86 }, true, room),
    glass: new THREE.MeshStandardMaterial({ color: 0x0d1c26, roughness: 0.03, metalness: 0.9, transparent: true, opacity: 0.16, depthWrite: false, envMap: S.R.env || null, envMapIntensity: GLASS_ENV, side: THREE.DoubleSide }),
    glow: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    heat: additive(new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, transparent: true, depthWrite: false })),
    add: additive(new THREE.MeshBasicMaterial({ map: S.tex.fx, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
    halo: additive(new THREE.MeshBasicMaterial({ map: S.tex.fx, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
    flash: additive(new THREE.MeshBasicMaterial({ map: S.tex.fx, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    pip: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.86, 0.2), toneMapped: false }),           // upgrade bars: lit amber
    pipGlow: additive(new THREE.MeshBasicMaterial({ map: S.tex.fx, color: new THREE.Color(0.5, 0.3, 0.07), transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
  };
  if (tintHex !== undefined) setTint(set, tintHex);
  for (const k of FADE_MATS) { set[k].userData.base = set[k].opacity; set[k].userData.wasTransparent = set[k].transparent; }
  return set;
}
const GLASS_ENV = 1.6, PBR_ENV = 0.6;
const FADE_MATS = ['pbr', 'hand', 'decal', 'glass', 'glow', 'heat', 'add', 'halo', 'lamp', 'pip', 'pipGlow'];
function setTint(set, hex) {
  set.tint = new THREE.Color(hex).convertSRGBToLinear();
  set.add.color.copy(set.tint).lerp(WHITE, 0.25);
  set.flash.color.copy(set.tint).lerp(WHITE, 0.35);
}
// Beams (SPEC 12): the colour my shots leave in. Fx draws the tracer and the sparks; the flash at my own muzzle is
// drawn here, so both walk the same twelve hues for the 'cycle' beam, one step per trigger pull.
const BEAM = {}, HUES = [];
function beamColours() {
  for (const b of BEAMS) BEAM[b.id] = typeof b.tint === 'number' ? new THREE.Color(b.tint).convertSRGBToLinear() : b.tint === 'cycle' ? HUES : null;
  for (let i = 0; i < 12; i++) {
    const h = i / 12 * 6, f = (n) => { const k = (n + h) % 6; return 1 - 0.74 * Math.max(0, Math.min(k, 4 - k, 1)); };
    HUES.push(new THREE.Color(f(5), f(3), f(1)).convertSRGBToLinear());
  }
}
/** Colour of the flash and the muzzle light for the shown blaster: my beam, or the blaster's own tint for 'stock'. */
function syncBeam() {
  const id = (S.G.profile && S.G.profile.beam) || 'stock', b = BEAM[id] || null, w = S.cur ? S.cur.w : '';
  const key = b === HUES ? A.hue : -1;
  if (S.beam === id && S.beamW === w && S.beamHue === key) return;
  S.beam = id; S.beamW = w; S.beamHue = key;
  const c = b === HUES ? HUES[A.hue] : b || S.mats.tint;
  S.mats.flash.color.copy(c).lerp(WHITE, 0.35); S.light.color.copy(c).lerp(WHITE, 0.3);
}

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
/** Build one gloved hand with forearm into kit group `group` (right hand; `left` mirrors it). */
function buildHand(k, group, poseName, left, lod, armBend) {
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

// ---------------------------------------------------------------- blasters
/** Orientation for a hand from the direction its fingers point (`y`) and where the back of the hand faces (`z`). */
function handQuat(y, z) {
  const vy = new THREE.Vector3(y[0], y[1], y[2]).normalize(), vz = new THREE.Vector3(z[0], z[1], z[2]);
  const vx = new THREE.Vector3().crossVectors(vy, vz).normalize(); vz.crossVectors(vx, vy).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vx, vy, vz));
}
/** Anchor: put hand-space point `on` at gun-space point `at`, fingers along `y`, back of the hand towards `z`. */
function anchor(at, on, y, z) {
  const q = handQuat(y, z), p = new THREE.Vector3(on[0], on[1], on[2]).applyQuaternion(q);
  return { p: new THREE.Vector3(at[0] - p.x, at[1] - p.y, at[2] - p.z), q };
}
const PALM = [0, 0.058, -0.014];        // centre of the palm in hand space
/** Support-hand anchors for a reload, authored in view space for the blaster held in its reload stance `pose`:
 *  the hand always comes up from the lower left with its palm towards the cell. */
function reloadHands(pose, cellAt, chargeAt, rackAt, grab) {
  const inv = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.r[0] * DEG, pose.r[1] * DEG, pose.r[2] * DEG, 'YXZ')).invert();
  const dir = (v) => new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(inv).toArray();
  const pos = (v) => new THREE.Vector3(v[0] - pose.p[0], v[1] - pose.p[1], v[2] - pose.p[2]).applyQuaternion(inv).toArray();
  const gy = dir(grab ? grab[0] : [0.2, 0.6, -0.75]), gz = dir(grab ? grab[1] : [-0.85, -0.3, 0.3]);
  const out = { cellAt, cell: anchor(cellAt, PALM, gy, gz), away: anchor(pos([-0.10, -0.40, -0.24]), PALM, gy, gz) };
  if (chargeAt) out.charge = anchor(chargeAt, [-0.004, 0.098, -0.026], dir([0.55, 0.62, -0.56]), dir([-0.62, 0.70, 0.35]));
  if (rackAt) out.rack = anchor(rackAt, PALM, dir([0.45, 0.55, -0.70]), dir([-0.70, -0.55, 0.45]));
  return out;
}

/** Muzzle flash cards for both variants, modelled around the origin (the node sits on the muzzle). */
function buildFlash(k, f) {
  for (const [group, cell] of [['flashA', f.cellA || 'burstA'], ['flashB', f.cellB || 'burstB']]) {
    k.to(group);
    k.fx('dot', f.burst * 1.7, f.burst * 1.7, 'rear', { p: [0, 0, -0.010], bucket: 'flash' });
    k.fx(cell, f.burst, f.burst, 'rear', { p: [0, 0, -0.016], bucket: 'flash' });
    k.fx('jet', f.len, f.wid, 'top', { p: [0, 0, -f.len * 0.45], r: [0, 90, 0], bucket: 'flash' });
    k.fx('jet', f.len, f.wid, 'right', { p: [0, 0, -f.len * 0.45], bucket: 'flash' });
    if (f.ring) k.fx('ring', f.ring, f.ring, 'rear', { p: [0, 0, -0.05], bucket: 'flash' });
    if (f.side) for (const s of [-1, 1]) k.fx('jet', f.side, f.side * 0.42, 'rear', { p: [s * f.side * 0.46, 0, 0.012], r: [0, 0, s > 0 ? 0 : 180], bucket: 'flash' });
  }
}
function buildHands(k, gripPose, holdPose) {
  const R = buildHand(k, 'handR', gripPose || 'grip', false, true);           // the trigger hand sits behind the blaster: fewer sides
  const bend = Viewmodel._dbg.holdArm || HAND_POSE[holdPose || 'hold'].arm;
  const L = buildHand(k, 'handL', holdPose || 'hold', true, false, bend);
  buildHand(k, 'handLopen', 'open', true, false, bend);
  return { R, L };
}

/** Upgrade tell (SPEC 12): a small dark plate behind the sight, tipped toward the eye, with one lit bar per mark
 *  ("II", "III"). Two groups, 'mk2' and 'mk3'; the runtime shows the one that fits. Mk I has no plate. */
function buildMarks(k, at) {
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

function buildPulse(k) {
  // integrated shell: stock, receiver and shroud in one stepped silhouette
  k.to('body');
  k.ex([[-0.292, -0.082, 0.006], [-0.292, 0.022, 0.006], [-0.268, 0.040, 0.008], [-0.116, 0.040, 0.004], [-0.098, 0.031], [0.170, 0.031], [0.208, 0.012, 0.004], [0.208, -0.030, 0.005], [0.178, -0.047, 0.008], [0.072, -0.047, 0.004], [0.058, -0.031], [-0.060, -0.031], [-0.068, -0.042], [-0.178, -0.042], [-0.206, -0.068, 0.008]],
    0.040, 'polyDk', { b: 0.003, holes: [[[-0.272, -0.062, 0.005], [-0.220, -0.048, 0.005], [-0.220, -0.008, 0.005], [-0.272, 0.000, 0.005]]] });
  // upper cover with long canted shoulders (the ammo strip lives on the left one)
  k.ex([[-0.100, -0.004], [-0.092, 0.0325, 0.003], [0.168, 0.0325, 0.003], [0.2095, 0.0125, 0.003], [0.2095, -0.004], [0.150, -0.004], [0.142, -0.012], [-0.020, -0.012], [-0.028, -0.004]], 0.050, 'poly', { b: 0.0075 });
  // cheek piece and butt pad
  k.ex([[-0.264, 0.006, 0.004], [-0.262, 0.0425, 0.006], [-0.120, 0.0425, 0.004], [-0.106, 0.006, 0.004]], 0.048, 'poly', { b: 0.007 });
  k.ex([[-0.305, -0.084, 0.005], [-0.305, 0.024, 0.005], [-0.290, 0.024], [-0.290, -0.084]], 0.044, 'rubber', { b: 0.005 });
  for (const v of [-0.06, -0.04, -0.02, 0.0]) k.box(0.0452, 0.002, 0.004, 'hole', { p: [0, v, 0.2975], b: 0 });
  // lower handguard with hand stop
  k.ex([[0.064, -0.016], [0.2095, -0.016], [0.2095, -0.031, 0.004], [0.180, -0.0485, 0.006], [0.150, -0.0485], [0.142, -0.056, 0.003], [0.126, -0.056, 0.003], [0.118, -0.0485], [0.076, -0.0485, 0.004], [0.064, -0.034]], 0.047, 'poly', { b: 0.005 });
  // vents on both handguard flanks: dark slots with a hot core behind them
  for (const u of [0.100, 0.124, 0.148, 0.172]) {
    k.ex([[u, -0.004, 0.002], [u + 0.012, -0.004, 0.002], [u + 0.004, -0.0128, 0.002], [u - 0.008, -0.0128, 0.002]], 0.0478, 'hole', { b: 0 });
    k.ex([[u + 0.001, -0.006], [u + 0.009, -0.006], [u + 0.003, -0.0112], [u - 0.005, -0.0112]], 0.0486, 'lit', { b: 0, bucket: 'heat' });
  }
  // magazine well and grip frame
  k.ex([[-0.176, -0.038], [-0.074, -0.038], [-0.072, -0.060, 0.003], [-0.178, -0.066, 0.003]], 0.046, 'poly', { b: 0.004 });
  k.ex([[0.012, -0.029], [-0.046, -0.029], [-0.052, -0.050, 0.008], [-0.078, -0.126, 0.007], [-0.034, -0.131, 0.007], [-0.016, -0.074, 0.01], [-0.006, -0.052, 0.006]], 0.031, 'rubber', { b: 0.006, cs: 4 });
  for (let i = 0; i < 5; i++) k.box(0.0316, 0.0016, 0.026, 'hole', { p: [0, -0.066 - i * 0.012, 0.047 + i * 0.0042], r: [16, 0, 0], b: 0 });
  // trigger guard and trigger
  k.ex([[-0.020, -0.073], [0.058, -0.073, 0.010], [0.076, -0.047], [0.070, -0.047], [0.055, -0.0685, 0.008], [-0.018, -0.0685]], 0.015, 'polyDk', { b: 0.002 });
  k.ex([[0.008, -0.030], [0.016, -0.030], [0.0125, -0.046, 0.004], [0.019, -0.059, 0.002], [0.015, -0.061, 0.002], [0.0055, -0.047, 0.004]], 0.0065, 'steel', { b: 0.001 });
  // barrel with cooling rings, shroud collar and the finned emitter
  k.lathe([[0.190, 0.0001], [0.190, 0.0112], [0.224, 0.0112], [0.226, 0.0150], [0.230, 0.0150], [0.232, 0.0118], [0.236, 0.0118], [0.238, 0.0150], [0.242, 0.0150], [0.244, 0.0118], [0.248, 0.0118], [0.250, 0.0150], [0.254, 0.0150], [0.256, 0.0112], [0.300, 0.0112]], 'gun', { seg: 16 });
  k.lathe([[0.2075, 0.0112], [0.2075, 0.0195], [0.2140, 0.0195], [0.2180, 0.0160], [0.2180, 0.0112]], 'black', { seg: 16 });
  k.lathe([[0.290, 0.0112], [0.290, 0.0158], [0.299, 0.0170], [0.302, 0.0132], [0.3075, 0.0132], [0.3095, 0.0170], [0.316, 0.0170], [0.318, 0.0132], [0.3235, 0.0132], [0.3255, 0.0180], [0.3460, 0.0190], [0.3500, 0.0168], [0.3500, 0.0098], [0.3320, 0.0082], [0.3320, 0.0001]], 'black', { seg: 16 });
  k.lathe([[0.3015, 0.0125], [0.3015, 0.0142], [0.3085, 0.0142], [0.3085, 0.0125]], 'lit', { seg: 12, bucket: 'heat' });
  k.lathe([[0.3175, 0.0125], [0.3175, 0.0142], [0.3245, 0.0142], [0.3245, 0.0125]], 'lit', { seg: 12, bucket: 'heat' });
  for (let i = 0; i < 4; i++) k.box(0.0024, 0.0110, 0.044, 'gun', { p: [0, 0, -0.324], r: [0, 0, 45 + i * 90], pre: new THREE.Matrix4().makeTranslation(0, 0.0215, 0), b: 0.0008 });
  // top rail, backup sights
  k.rail(-0.060, 0.166, 0.0318);
  k.ex([[0.142, 0.041], [0.160, 0.041], [0.160, 0.0465, 0.001], [0.146, 0.0485, 0.001]], 0.012, 'black', { b: 0.001 });
  // open reflex sight: base, window frame, wedge side plates
  k.box(0.030, 0.0100, 0.056, 'gun', { p: [0, 0.0463, 0.026], b: 0.0015 });
  const fo = [[-0.0205, 0.0513, 0.003], [0.0205, 0.0513, 0.003], [0.0205, 0.0900, 0.007], [-0.0205, 0.0900, 0.007]], fi = [[-0.0170, 0.0560, 0.002], [0.0170, 0.0560, 0.002], [0.0170, 0.0862, 0.005], [-0.0170, 0.0862, 0.005]];
  k.exF(fo, -0.006, 0.0075, 'gun', { holes: [fi], b: 0.0012 });
  for (const x of [-0.0188, 0.0188]) k.ex([[-0.052, 0.0513], [-0.006, 0.0513], [-0.006, 0.0885], [-0.013, 0.0885, 0.003], [-0.050, 0.0585, 0.003]], 0.0034, 'gun', { x, b: 0.0008, holes: [[[-0.040, 0.0548, 0.0015], [-0.0125, 0.0548, 0.0015], [-0.0125, 0.0775, 0.0015]]] });
  k.box(0.014, 0.0060, 0.011, 'black', { p: [0, 0.0541, 0.046], b: 0.001 });
  k.gauge(new THREE.CylinderGeometry(0.0011, 0.0011, 0.002, 6), 0.02, 0.02, 1, { p: [0, 0.0541, 0.0518], r: [90, 0, 0] });
  for (const z of [0.012, 0.038]) k.cyl('x', 0.0058, 0.007, 'black', { p: [-0.0185, 0.0463, z], seg: 10 });
  for (const z of [0.020, 0.030]) k.box(0.0016, 0.004, 0.006, 'rubber', { p: [0.0155, 0.0470, z], b: 0.0005 });
  k.quad([0, 0, 1, 1], 0.0340, 0.0302, 'rear', 'lit', { p: [0, 0.0711, 0.0022], bucket: 'glass' });
  k.fx('reticle', 0.0165, 0.0165, 'rear', { p: [0, 0.0711, 0.0026] });
  // selector, bolts, sling loop
  k.cyl('x', 0.0062, 0.003, 'paint', { p: [-0.0212, -0.020, 0.018], seg: 10 });
  k.box(0.0026, 0.004, 0.016, 'paint', { p: [-0.0222, -0.020, 0.011], b: 0.0008 });
  for (const [u, v] of [[-0.088, 0.020], [-0.008, 0.020], [0.196, 0.004], [0.082, -0.040], [0.196, -0.024]]) k.bolt([0.0252, v, -u], 'steel', { mirror: true });
  for (const [u, v] of [[-0.250, 0.030], [-0.130, 0.030]]) k.bolt([0.0242, v, -u], 'black', { mirror: true });
  k.torus(0.0085, 0.0018, 'steel', { p: [0, -0.0905, 0.262], r: [0, 90, 0], seg: 12, rs: 5 });
  // charging handle slot (left) and ejection port (right)
  k.box(0.0006, 0.007, 0.078, 'hole', { p: [-0.0252, 0.010, -0.058], b: 0 });
  k.box(0.0006, 0.015, 0.044, 'hole', { p: [0.0252, 0.010, 0.060], b: 0 });
  k.box(0.0012, 0.012, 0.040, 'gun', { p: [0.0248, 0.010, 0.062], b: 0.0004 });
  // ammo strip along the left shoulder, with a twin on the right
  k.gauge(new THREE.BoxGeometry(0.0046, 0.0012, 0.150), 1, 0, 2, { p: [-0.0214, 0.0289, -0.060], r: [0, 0, 45] });
  k.gauge(new THREE.BoxGeometry(0.0046, 0.0012, 0.150), 1, 0, 2, { p: [0.0214, 0.0289, -0.060], r: [0, 0, -45] });
  k.fx('halo', 0.045, 0.21, 'top', { p: [-0.0232, 0.0305, -0.060], r: [0, 0, 45], bucket: 'halo' });
  // markings
  k.decal('pulse', 0.052, 'left', { p: [-0.02415, 0.022, 0.186] });
  k.decal('maker', 0.060, 'left', { p: [-0.0252, -0.0005, -0.052], surf: 'inkDim' });
  k.decal('safe', 0.020, 'left', { p: [-0.0203, -0.0085, 0.016], surf: 'inkDim' });
  k.decal('arrow', 0.024, 'top', { p: [0, 0.0329, 0.076], surf: 'inkA', r: [0, 90, 0] });
  k.decal('serial', 0.046, 'right', { p: [0.0252, -0.002, -0.050], surf: 'inkDim' });
  k.decal('stripe', 0.030, 'left', { p: [-0.0237, -0.033, -0.168], surf: 'inkA' });

  // reciprocating charging handle
  k.to('bolt');
  k.box(0.004, 0.006, 0.010, 'gun', { p: [-0.0262, 0.010, -0.090], b: 0.001 });
  k.cyl('x', 0.0046, 0.011, 'steel', { p: [-0.0325, 0.010, -0.090], seg: 10 });
  k.cyl('x', 0.0054, 0.003, 'paint', { p: [-0.0385, 0.010, -0.090], seg: 10 });

  // energy cell behind the grip
  k.to('cell');
  k.ex([[-0.166, -0.022], [-0.084, -0.022], [-0.080, -0.112, 0.004], [-0.168, -0.120, 0.004]], 0.033, 'gun', { b: 0.003 });
  k.ex([[-0.174, -0.110], [-0.076, -0.101], [-0.074, -0.118, 0.004], [-0.176, -0.130, 0.004]], 0.039, 'paint', { b: 0.004 });
  for (let i = 0; i < 3; i++) k.box(0.0336, 0.0014, 0.070, 'hole', { p: [0, -0.066 - i * 0.012, 0.125], r: [-5, 0, 0], b: 0 });
  k.gauge(new THREE.BoxGeometry(0.0342, 0.016, 0.052), 0, 1, 2, { p: [0, -0.0885, 0.125], r: [-5, 0, 0] });

  buildFlash(k, { burst: 0.20, len: 0.20, wid: 0.08 });
  const arms = buildHands(k);
  const stance = { p: [0.200, -0.040, -0.620], r: [10, 12, -58] };
  return {
    arms,
    muzzle: [0, 0, -0.352], sight: [0, 0.0711, 0.0022], relief: 0.19, gaugeCells: 12, vent: [0.03, 0.012, 0.06],
    mark: { p: [0, 0.0322, 0.083] },
    hip: HIP.pulse, feel: FEEL.pulse,
    bolt: { travel: 0.034, auto: 1 },
    hands: {
      R: anchor([0.0165, -0.078, 0.046], [0.002, 0.052, -0.016], [-0.34, -0.20, -0.92], [0.92, -0.05, -0.36]),
      hold: anchor([0.004, -0.0495, -0.118], PALM, [0.80, 0.30, -0.52], [0.10, -0.95, -0.30]),
      ...reloadHands(stance, [0, -0.128, 0.126], [-0.0345, 0.010, -0.090]),
    },
    reload: { pose: stance, out: [0, -0.985, 0.17], pull: 0.085, charge: 'bolt', grab: 0.25 },
  };
}

/** Pistol grip, trigger and guard shared by the three conventional layouts; (du, dv) shifts the set.
 *  Returns the trigger-hand anchor. */
function gripSet(k, du = 0, dv = 0) {
  k.push([0, dv, -du]);
  k.ex([[0.012, -0.029], [-0.046, -0.029], [-0.052, -0.050, 0.008], [-0.078, -0.126, 0.007], [-0.034, -0.131, 0.007], [-0.016, -0.074, 0.01], [-0.006, -0.052, 0.006]], 0.031, 'rubber', { b: 0.006, cs: 4 });
  for (let i = 0; i < 5; i++) k.box(0.0316, 0.0016, 0.026, 'hole', { p: [0, -0.066 - i * 0.012, 0.047 + i * 0.0042], r: [16, 0, 0], b: 0 });
  k.ex([[-0.020, -0.073], [0.058, -0.073, 0.010], [0.076, -0.047], [0.070, -0.047], [0.055, -0.0685, 0.008], [-0.018, -0.0685]], 0.015, 'polyDk', { b: 0.002 });
  k.ex([[0.008, -0.030], [0.016, -0.030], [0.0125, -0.046, 0.004], [0.019, -0.059, 0.002], [0.015, -0.061, 0.002], [0.0055, -0.047, 0.004]], 0.0065, 'steel', { b: 0.001 });
  k.pop();
  return anchor([0.0165, -0.078 + dv, 0.046 - du], [0.002, 0.052, -0.016], [-0.34, -0.20, -0.92], [0.92, -0.05, -0.36]);
}
const UNDER = [0.80, 0.30, -0.52], BACK = [0.10, -0.95, -0.30];
const hexSlot = (u0, u1, h) => [[u0, 0], [u0 + h, h], [u1 - h, h], [u1, 0], [u1 - h, -h], [u0 + h, -h]];

function buildScatter(k) {
  k.to('body');
  // receiver with canted shoulders, front trunnion carrying barrel and coil tube
  k.ex([[-0.112, -0.032], [-0.112, 0.026, 0.006], [-0.072, 0.038, 0.005], [0.130, 0.038, 0.004], [0.150, 0.024, 0.004], [0.150, -0.058, 0.006], [0.128, -0.058, 0.004], [0.122, -0.034]], 0.050, 'poly', { b: 0.007 });
  k.ex([[-0.108, -0.034], [0.118, -0.034], [0.118, -0.020], [-0.108, -0.020]], 0.044, 'polyDk', { b: 0.003 });
  // thumbhole stock and butt pad
  k.ex([[-0.108, 0.024], [-0.300, 0.012, 0.006], [-0.300, -0.092, 0.006], [-0.262, -0.094, 0.006], [-0.180, -0.046, 0.010], [-0.108, -0.030]], 0.040, 'poly',
    { b: 0.005, holes: [[[-0.278, -0.068, 0.005], [-0.212, -0.038, 0.006], [-0.152, -0.024, 0.004], [-0.152, 0.000, 0.004], [-0.278, -0.008, 0.005]]] });
  k.ex([[-0.314, -0.094, 0.005], [-0.314, 0.014, 0.005], [-0.299, 0.014], [-0.299, -0.094]], 0.044, 'rubber', { b: 0.005 });
  for (const v of [-0.07, -0.05, -0.03, -0.01]) k.box(0.0452, 0.002, 0.004, 'hole', { p: [0, v, 0.3065], b: 0 });
  k.ex([[-0.288, 0.0112], [-0.288, 0.0172, 0.002], [-0.126, 0.0274, 0.002], [-0.126, 0.0214]], 0.032, 'rubber', { b: 0.003, cs: 1 });
  for (let i = 0; i < 4; i++) k.box(0.0255, 0.0012, 0.0024, 'hole', { p: [0, 0.0256 - i * 0.00187, 0.158 + i * 0.030], b: 0 });
  // wide-bore barrel with a crenellated crown
  k.lathe([[0.140, 0.0001], [0.140, 0.0190], [0.156, 0.0190], [0.159, 0.0172], [0.384, 0.0172], [0.388, 0.0206], [0.404, 0.0222], [0.406, 0.0204], [0.406, 0.0134], [0.378, 0.0130], [0.378, 0.0001]], 'gun', { seg: 14 });
  k.cyl('z', 0.0128, 0.001, 'hole', { p: [0, 0, -0.3792], seg: 12 });
  k.cyl('z', 0.0105, 0.001, 'lit', { p: [0, 0, -0.3804], seg: 12, bucket: 'heat' });
  for (let i = 0; i < 6; i++) k.box(0.0078, 0.0046, 0.012, 'gun', { p: [0, 0, -0.4095], r: [0, 0, i * 60], pre: new THREE.Matrix4().makeTranslation(0, 0.0195, 0), b: 0.001 });
  // faceted heat shield: five slotted plates between two collars, the barrel glows through the slots
  const slots = [0, 1, 2, 3, 4].map((i) => hexSlot(0.178 + i * 0.038, 0.206 + i * 0.038, 0.0042));
  for (let i = 0; i < 5; i++) k.ex([[0.166, -0.0112], [0.372, -0.0112], [0.372, 0.0112], [0.166, 0.0112]], 0.002, 'black', { x: 0.0262, r: [0, 0, i * 45], holes: slots, b: 0, crease: 30 });
  for (const u of [0.160, 0.371]) k.lathe([[u, 0.0172], [u, 0.0292], [u + 0.007, 0.0292], [u + 0.007, 0.0172]], 'gun', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  k.lathe([[0.168, 0.0178], [0.370, 0.0178]], 'lit', { seg: 12, bucket: 'heat' });
  // coil tube under the barrel: copper windings with six charge rings
  k.lathe([[0.150, 0.0001], [0.150, 0.0105], [0.380, 0.0105], [0.380, 0.0135], [0.393, 0.0135], [0.396, 0.0110], [0.396, 0.0001]], 'steel', { seg: 12, p: [0, -0.040, 0] });
  k.lathe([[0.314, 0.0105], [0.314, 0.0116], [0.380, 0.0116]], 'copper', { seg: 12, p: [0, -0.040, 0] });
  for (let i = 0; i < 6; i++) k.gauge(new THREE.TorusGeometry(0.0128, 0.0024, 5, 10), (i + 0.5) / 6, (i + 0.5) / 6, 0, { p: [0, -0.040, -(0.321 + i * 0.0105)] });
  k.box(0.012, 0.016, 0.010, 'gun', { p: [0, -0.0205, -0.3855], b: 0.002 });
  // rail, ghost ring and bead
  k.rail(-0.088, 0.108, 0.038);
  k.box(0.018, 0.0075, 0.016, 'gun', { p: [0, 0.0500, 0.070], b: 0.0015 });
  k.torus(0.0078, 0.0021, 'gun', { p: [0, 0.0610, 0.070], seg: 14, rs: 6 });
  k.ex([[0.346, 0.0290], [0.378, 0.0290], [0.376, 0.0585, 0.002], [0.366, 0.0585, 0.002]], 0.0042, 'gun', { b: 0.0008 });
  k.ball(0.0030, 'paint', { p: [0, 0.0566, -0.3705], ws: 8, hs: 6 });
  // charge lamps along both shoulders
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) {
    k.cyl('y', 0.0056, 0.0012, 'black', { p: [s * 0.0212, 0.0342, -(-0.050 + i * 0.027)], r: [0, 0, -s * 45], seg: 6 });
    k.gauge(new THREE.CylinderGeometry(0.0042, 0.0042, 0.0012, 6), (i + 0.5) / 6, (i + 0.5) / 6, 0, { p: [s * 0.0216, 0.0346, -(-0.050 + i * 0.027)], r: [0, 0, -s * 45] });
  }
  k.fx('halo', 0.050, 0.22, 'top', { p: [-0.0236, 0.0366, -0.018], r: [0, 0, 45], bucket: 'halo' });
  // ejection port, selector, bolts, sling loop, panel lines
  k.box(0.0006, 0.018, 0.050, 'hole', { p: [0.0252, 0.008, -0.040], b: 0 });
  k.box(0.0012, 0.015, 0.046, 'gun', { p: [0.0248, 0.008, -0.038], b: 0.0004 });
  k.cyl('x', 0.0062, 0.003, 'paint', { p: [-0.0262, -0.010, 0.030], seg: 10 });
  k.box(0.0026, 0.004, 0.016, 'paint', { p: [-0.0272, -0.010, 0.023], b: 0.0008 });
  for (const [u, v] of [[-0.094, 0.006], [0.136, 0.004], [0.136, -0.044], [0.020, 0.018]]) k.bolt([0.0252, v, -u], 'steel', { mirror: true });
  for (const [u, v] of [[-0.286, -0.004], [-0.286, -0.078]]) k.bolt([0.0202, v, -u], 'black', { mirror: true });
  k.box(0.0506, 0.0008, 0.0008, 'hole', { p: [0, 0.012, -0.118], s: [1, 60, 1], b: 0 });
  k.torus(0.0085, 0.0018, 'steel', { p: [0, -0.1015, 0.280], r: [0, 90, 0], seg: 12, rs: 5 });
  k.decal('scatter', 0.056, 'left', { p: [-0.0252, 0.004, -0.076] });
  k.decal('maker', 0.060, 'left', { p: [-0.0252, -0.012, 0.052], surf: 'inkDim' });
  k.decal('hot', 0.034, 'top', { p: [0, 0.0432, -0.128], surf: 'inkA', r: [0, 90, 0] });
  k.decal('stripe', 0.026, 'left', { p: [-0.0202, 0.000, 0.289], surf: 'inkA', r: [90, 0, 0] });
  k.decal('serial', 0.046, 'right', { p: [0.0252, -0.014, 0.050], surf: 'inkDim' });
  const R = gripSet(k, 0, -0.003);

  // pump: ribbed sleeve riding the coil tube on two action bars
  k.to('pump');
  const sleeve = [[-0.0235, -0.0215, 0.004], [0.0235, -0.0215, 0.004], [0.0270, -0.050, 0.008], [0.0160, -0.0645, 0.006], [-0.0160, -0.0645, 0.006], [-0.0270, -0.050, 0.008]];
  k.exF(sleeve.map((p) => [p[0] * 0.93, -0.043 + (p[1] + 0.043) * 0.93, p[2]]), 0.196, 0.118, 'rubber', { b: 0.002, cs: 1 });
  for (let i = 0; i < 4; i++) k.exF(sleeve, 0.200 + i * 0.0290, 0.0225, 'poly', { b: 0.0024, cs: 1 });
  for (const x of [-0.0205, 0.0205]) k.cyl('z', 0.0028, 0.082, 'steel', { p: [x, -0.0300, -0.158], seg: 6 });

  // energy canister: a drum hanging under the receiver
  k.to('cell');
  k.box(0.030, 0.014, 0.030, 'gun', { p: [0, -0.0395, -0.096], b: 0.002 });
  k.cyl('x', 0.0268, 0.034, 'gun', { p: [0, -0.066, -0.096], seg: 16 });
  for (const x of [-0.0185, 0.0185]) k.cyl('x', 0.0236, 0.005, 'paint', { p: [x, -0.066, -0.096], seg: 16 });
  for (const x of [-0.0215, 0.0215]) k.cyl('x', 0.0090, 0.003, 'steel', { p: [x, -0.066, -0.096], seg: 8 });
  k.gauge(new THREE.CylinderGeometry(0.0274, 0.0274, 0.006, 16, 1, true), 0, 1, 1, { p: [0, -0.066, -0.096], r: [0, 0, 90] });

  buildFlash(k, { burst: 0.30, len: 0.18, wid: 0.18, ring: 0.16 });
  const arms = buildHands(k);
  const stance = { p: [0.170, -0.090, -0.500], r: [8, 6, -22] };
  return {
    arms,
    muzzle: [0, 0, -0.412], sight: [0, 0.0610, 0.070], relief: 0.15, gaugeCells: 6, vent: [0.03, 0.012, -0.04],
    mark: { p: [0, 0.0476, 0.046], r: [-60, 0, 0] },
    hip: HIP.scatter, feel: FEEL.scatter,
    pump: { travel: 0.046 },
    hands: {
      R,
      hold: anchor([0.002, -0.0655, -0.262], PALM, UNDER, BACK),
      ...reloadHands(stance, [0, -0.094, -0.096], null, [0.002, -0.0655, -0.262]),
    },
    reload: { pose: stance, out: [0, -1, 0.05], pull: 0.10, charge: 'pump', grab: 0.3 },
  };
}

function buildLongshot(k) {
  k.to('body');
  // slim receiver and tall keyhole handguard under one long rail
  k.ex([[-0.115, -0.031], [-0.115, 0.022, 0.005], [-0.096, 0.033, 0.004], [0.140, 0.033], [0.140, -0.024, 0.004], [0.128, -0.031]], 0.040, 'poly', { b: 0.0055 });
  k.exF([[-0.012, 0.033], [0.012, 0.033], [0.0205, 0.022], [0.0205, -0.010], [0.011, -0.024], [-0.011, -0.024], [-0.0205, -0.010], [-0.0205, 0.022]], 0.140, 0.222, 'poly', { b: 0.002, crease: 30 });
  for (let i = 0; i < 4; i++) {
    k.box(0.0416, 0.0075, 0.034, 'hole', { p: [0, 0.008, -(0.178 + i * 0.048)], b: 0 });
    for (const s of [-1, 1]) k.box(0.0008, 0.0065, 0.030, 'hole', { p: [s * 0.0158, -0.0172, -(0.178 + i * 0.048)], r: [0, 0, s * 54.5], b: 0 });
  }
  k.box(0.036, 0.004, 0.196, 'lit', { p: [0, 0.008, -0.250], b: 0, bucket: 'heat' });
  k.rail(-0.100, 0.356, 0.033);
  k.ex([[0.078, -0.031], [0.134, -0.031], [0.136, -0.044, 0.003], [0.078, -0.048, 0.003]], 0.038, 'poly', { b: 0.003 });
  // skeleton stock with cheek riser
  k.ex([[-0.108, 0.020], [-0.325, 0.020, 0.005], [-0.325, -0.092, 0.006], [-0.290, -0.092, 0.005], [-0.200, -0.036, 0.010], [-0.108, -0.030]], 0.034, 'poly',
    { b: 0.004, holes: [[[-0.305, 0.004, 0.005], [-0.305, -0.072, 0.006], [-0.214, -0.018, 0.006], [-0.150, -0.014, 0.004], [-0.150, 0.004, 0.004]]] });
  k.ex([[-0.282, 0.018], [-0.274, 0.046, 0.006], [-0.150, 0.046, 0.006], [-0.138, 0.018]], 0.038, 'polyDk', { b: 0.007 });
  k.ex([[-0.340, -0.094, 0.005], [-0.340, 0.022, 0.005], [-0.324, 0.022], [-0.324, -0.094]], 0.038, 'rubber', { b: 0.005 });
  for (const u of [-0.250, -0.176]) { k.cyl('x', 0.0052, 0.004, 'steel', { p: [-0.0205, 0.030, -u], seg: 8 }); k.cyl('x', 0.0030, 0.002, 'paint', { p: [-0.0232, 0.030, -u], seg: 8 }); }
  // barrel: stepped root, fluted run, baffle-stack brake
  k.lathe([[0.350, 0.0001], [0.350, 0.0132], [0.386, 0.0132], [0.392, 0.0100], [0.552, 0.0100]], 'gun', { seg: 12 });
  const flutes = [];
  for (let i = 0; i < 6; i++) for (const [da, r] of [[-12, 0.0128], [12, 0.0128], [20, 0.0102], [40, 0.0102]]) { const a = (i * 60 + da) * DEG; flutes.push([Math.cos(a) * r, Math.sin(a) * r]); }
  k.exF(flutes, 0.398, 0.146, 'gun', { b: 0.0012, crease: 30 });
  k.lathe([[0.550, 0.0100], [0.550, 0.0172], [0.566, 0.0172], [0.566, 0.0118], [0.574, 0.0118], [0.574, 0.0192], [0.582, 0.0192], [0.582, 0.0118], [0.590, 0.0118], [0.590, 0.0192], [0.598, 0.0192], [0.598, 0.0118], [0.606, 0.0118], [0.606, 0.0192], [0.6205, 0.0180], [0.6235, 0.0150], [0.6235, 0.0080], [0.600, 0.0072], [0.600, 0.0001]], 'black', { seg: 14 });
  for (const u of [0.5665, 0.5825, 0.5985]) k.lathe([[u, 0.0124], [u + 0.007, 0.0124]], 'lit', { seg: 10, bucket: 'heat' });
  // bipod stub folded back under the handguard
  k.box(0.030, 0.012, 0.026, 'gun', { p: [0, -0.0295, -0.338], b: 0.002 });
  k.cyl('x', 0.0042, 0.036, 'steel', { p: [0, -0.0320, -0.338], seg: 8 });
  for (const x of [-0.0115, 0.0115]) {
    k.cyl('z', 0.0050, 0.098, 'black', { p: [x, -0.0345, -0.288], seg: 8 });
    k.cyl('z', 0.0066, 0.016, 'rubber', { p: [x, -0.0345, -0.236], seg: 8 });
  }
  // scope: one lathed body, saddle with turrets, two ring mounts, coated lenses
  const sy = 0.0705;
  k.lathe([[-0.108, 0.0172], [-0.121, 0.0172], [-0.121, 0.0200], [-0.117, 0.0218], [-0.080, 0.0218], [-0.068, 0.0150], [0.092, 0.0150], [0.122, 0.0262], [0.186, 0.0262], [0.190, 0.0246], [0.190, 0.0234], [0.172, 0.0234]], 'black', { seg: 16, p: [0, sy, 0] });
  k.lathe([[-0.064, 0.0150], [-0.064, 0.0168], [-0.046, 0.0168], [-0.046, 0.0150]], 'rubber', { seg: 12, p: [0, sy, 0] });
  k.cyl('z', 0.0172, 0.001, 'lens', { p: [0, sy, 0.1085], seg: 14 });
  k.cyl('z', 0.0234, 0.001, 'lens', { p: [0, sy, -0.1725], seg: 14 });
  k.fx('glint', 0.033, 0.033, 'rear', { p: [0, sy, 0.1094] });
  k.fx('glint', 0.046, 0.046, 'front', { p: [0, sy, -0.1734] });
  k.box(0.036, 0.036, 0.030, 'black', { p: [0, sy, -0.014], b: 0.0065 });
  k.cyl('y', 0.0090, 0.012, 'black', { p: [0, sy + 0.0235, -0.014], seg: 12 });
  k.cyl('y', 0.0096, 0.003, 'paint', { p: [0, sy + 0.0305, -0.014], seg: 12 });
  for (const s of [-1, 1]) { k.cyl('x', 0.0090, 0.011, 'black', { p: [s * 0.0232, sy, -0.014], seg: 12 }); k.cyl('x', 0.0096, 0.003, 'steel', { p: [s * 0.0298, sy, -0.014], seg: 12 }); }
  for (const u of [-0.030, 0.062]) {
    k.lathe([[u - 0.007, 0.0150], [u - 0.007, 0.0190], [u + 0.007, 0.0190], [u + 0.007, 0.0150]], 'gun', { seg: 12, p: [0, sy, 0] });
    k.box(0.022, 0.016, 0.014, 'gun', { p: [0, 0.0490, -u], b: 0.002 });
    k.box(0.030, 0.007, 0.016, 'gun', { p: [0, 0.0440, -u], b: 0.0015 });
    k.cyl('x', 0.0040, 0.006, 'steel', { p: [-0.0178, 0.0440, -u], seg: 6 });
  }
  // charge lamps on both flanks, bolt slot, bolts, markings
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
    k.box(0.0008, 0.0200, 0.0125, 'hole', { p: [s * 0.0201, 0.006, -(0.062 + i * 0.0165)], b: 0 });
    k.gauge(new THREE.BoxGeometry(0.0010, 0.0160, 0.0095), (i + 0.5) / 4, (i + 0.5) / 4, 0, { p: [s * 0.0205, 0.006, -(0.062 + i * 0.0165)] });
  }
  k.fx('halo', 0.11, 0.055, 'left', { p: [-0.0212, 0.006, -0.087], bucket: 'halo' });
  k.box(0.0006, 0.008, 0.084, 'hole', { p: [-0.0202, 0.014, 0.002], b: 0 });
  for (const [u, v] of [[-0.100, -0.016], [0.128, 0.022], [0.128, -0.012]]) k.bolt([0.0202, v, -u], 'steel', { mirror: true });
  for (const [u, v] of [[0.160, 0.026], [0.346, 0.026]]) k.bolt([0.0207, v, -u], 'black', { mirror: true });
  k.torus(0.0085, 0.0018, 'steel', { p: [0, -0.0995, 0.306], r: [0, 90, 0], seg: 12, rs: 5 });
  k.decal('longshot', 0.046, 'left', { p: [-0.0202, -0.004, 0.080] });
  k.decal('maker', 0.056, 'left', { p: [-0.0207, -0.004, -0.300], surf: 'inkDim' });
  k.decal('ticks', 0.040, 'left', { p: [-0.0202, -0.022, 0.030], surf: 'inkDim' });
  k.decal('serial', 0.046, 'right', { p: [0.0202, -0.004, 0.060], surf: 'inkDim' });
  k.decal('num', 0.022, 'left', { p: [-0.0192, 0.032, 0.212], surf: 'inkA' });
  const R = gripSet(k);

  // straight-pull bolt handle on the left
  k.to('bolt');
  k.cyl('x', 0.0042, 0.020, 'steel', { p: [-0.0300, 0.014, -0.028], seg: 8 });
  k.ball(0.0092, 'steel', { p: [-0.0440, 0.014, -0.028], ws: 10, hs: 8 });
  k.cyl('x', 0.0060, 0.003, 'paint', { p: [-0.0362, 0.014, -0.028], seg: 10 });

  // box cell ahead of the trigger guard
  k.to('cell');
  k.ex([[0.082, -0.026], [0.130, -0.026], [0.134, -0.098, 0.004], [0.086, -0.104, 0.004]], 0.030, 'gun', { b: 0.003 });
  k.ex([[0.080, -0.095], [0.138, -0.089], [0.140, -0.105, 0.004], [0.080, -0.113, 0.004]], 0.036, 'paint', { b: 0.004 });
  k.gauge(new THREE.BoxGeometry(0.0308, 0.030, 0.012), 0, 1, 1, { p: [0, -0.066, -0.108], r: [4, 0, 0] });
  for (let i = 0; i < 2; i++) k.box(0.0312, 0.0014, 0.046, 'hole', { p: [0, -0.046 - i * 0.040, -0.108], r: [5, 0, 0], b: 0 });

  buildFlash(k, { burst: 0.24, len: 0.36, wid: 0.11, side: 0.20 });
  const arms = buildHands(k);
  const stance = { p: [0.185, -0.100, -0.540], r: [5, 6, -26] };
  return {
    arms,
    muzzle: [0, 0, -0.626], sight: [0, sy, 0.121], relief: 0.070, gaugeCells: 4, vent: [0.03, 0.016, 0.0],
    mark: { p: [0, sy + 0.0148, 0.030] },
    hip: HIP.longshot, feel: FEEL.longshot,
    bolt: { travel: 0.050, auto: 2, delay: 0.34, rise: 0.11, slow: 0.20 },
    hands: {
      R,
      hold: anchor([0.002, -0.0250, -0.225], PALM, UNDER, BACK),
      ...reloadHands(stance, [0, -0.112, -0.108], [-0.0440, 0.014, -0.028]),
    },
    reload: { pose: stance, out: [0, -1, -0.04], pull: 0.10, charge: 'bolt', grab: 0.25 },
  };
}

function buildVolt(k) {
  k.to('body');
  // tube receiver over a slim lower frame
  k.lathe([[-0.150, 0.0001], [-0.150, 0.0190], [-0.146, 0.0216], [0.090, 0.0216], [0.096, 0.0188], [0.096, 0.0001]], 'poly', { seg: 16 });
  k.lathe([[-0.160, 0.0001], [-0.160, 0.0205], [-0.157, 0.0228], [-0.146, 0.0228], [-0.146, 0.0216]], 'gun', { seg: 16 });
  for (const u of [-0.096, 0.040]) k.lathe([[u, 0.0216], [u, 0.0226], [u + 0.010, 0.0226], [u + 0.010, 0.0216]], 'gun', { seg: 16 });
  k.ex([[-0.122, -0.010], [0.098, -0.010], [0.098, -0.034, 0.004], [0.070, -0.040, 0.004], [-0.060, -0.036, 0.004], [-0.120, -0.030, 0.004]], 0.034, 'polyDk', { b: 0.004 });
  // stubby foregrip
  k.ex([[0.058, -0.036], [0.096, -0.036], [0.092, -0.088, 0.007], [0.062, -0.092, 0.007]], 0.031, 'rubber', { b: 0.006, cs: 3 });
  for (let i = 0; i < 3; i++) k.box(0.0316, 0.0016, 0.030, 'hole', { p: [0, -0.052 - i * 0.012, -0.077], r: [-3, 0, 0], b: 0 });
  // exposed capacitor: glowing core, copper windings, three-rod cage and front plate
  k.gauge(new THREE.CylinderGeometry(0.0088, 0.0088, 0.104, 10, 1, true), 0, 1, 1, { p: [0, 0, -0.148], r: [-90, 0, 0] });
  for (let i = 0; i < 5; i++) k.torus(0.0132, 0.0043, 'copper', { p: [0, 0, -(0.108 + i * 0.0195)], seg: 14, rs: 6 });
  for (let i = 0; i < 4; i++) k.lathe([[0.1135 + i * 0.0195, 0.0096], [0.1220 + i * 0.0195, 0.0096]], 'lit', { seg: 10, bucket: 'heat' });
  for (const a of [90, 210, 330]) k.cyl('z', 0.0024, 0.112, 'steel', { p: [Math.cos(a * DEG) * 0.0200, Math.sin(a * DEG) * 0.0200, -0.150], seg: 6 });
  k.lathe([[0.198, 0.0092], [0.198, 0.0228], [0.206, 0.0228], [0.206, 0.0092]], 'gun', { seg: 16 });
  // pronged emitter
  for (const a of [0, 120, 240]) {
    k.ex([[0.204, 0.0100], [0.204, 0.0200], [0.238, 0.0200, 0.003], [0.258, 0.0140], [0.258, 0.0100]], 0.0052, 'gun', { r: [0, 0, a], b: 0.001 });
    k.box(0.0056, 0.0030, 0.012, 'copper', { p: [0, 0, -0.2525], r: [0, 0, a], pre: new THREE.Matrix4().makeTranslation(0, 0.0102, 0), b: 0.0006 });
  }
  k.lathe([[0.206, 0.0092], [0.232, 0.0074], [0.232, 0.0044], [0.210, 0.0044]], 'black', { seg: 10 });
  k.cyl('z', 0.0042, 0.001, 'lit', { p: [0, 0, -0.2115], seg: 8, bucket: 'heat' });
  // side cell housing on the left
  k.box(0.016, 0.036, 0.054, 'polyDk', { p: [-0.0265, 0.0, -0.036], b: 0.003 });
  // folding stock: hinge block, two struts and the shoulder plate folded along the right side
  k.lathe([[-0.1665, 0.0001], [-0.1665, 0.0192], [-0.1645, 0.0212], [-0.160, 0.0212]], 'gun', { seg: 16 });
  k.lathe([[-0.1668, 0.0124], [-0.1668, 0.0180]], 'hole', { seg: 16 });
  for (let i = 0; i < 16; i++) {                                         // charge dial: sweeps from lower left over the top
    const a = -150 + 300 * (i + 0.5) / 16;
    k.gauge(new THREE.BoxGeometry(0.0040, 0.0029, 0.0010), (i + 0.5) / 16, (i + 0.5) / 16, 0, { p: [Math.sin(a * DEG) * 0.0151, Math.cos(a * DEG) * 0.0151, 0.1672], r: [0, 0, -a] });
  }
  k.cyl('z', 0.0082, 0.0030, 'steel', { p: [0, 0, 0.1676], seg: 12 });
  k.cyl('z', 0.0040, 0.0010, 'hole', { p: [0, 0, 0.1693], seg: 6 });
  k.box(0.010, 0.026, 0.008, 'gun', { p: [0.0225, -0.004, 0.1625], b: 0.002 });
  k.cyl('y', 0.0042, 0.036, 'black', { p: [0.0280, -0.004, 0.1630], seg: 8 });
  for (const y of [0.0105, -0.0185]) k.cyl('z', 0.0030, 0.226, 'black', { p: [0.0290, y, 0.051], seg: 6 });
  k.box(0.0065, 0.064, 0.024, 'rubber', { p: [0.0300, -0.004, -0.070], b: 0.002 });
  k.box(0.0100, 0.012, 0.010, 'paint', { p: [0.0240, 0.0105, -0.030], b: 0.002 });
  // ring and post sights
  k.box(0.014, 0.0190, 0.014, 'gun', { p: [0, 0.0300, 0.118], b: 0.002 });
  k.torus(0.0060, 0.0019, 'gun', { p: [0, 0.0450, 0.118], seg: 12, rs: 6 });
  k.box(0.014, 0.0150, 0.014, 'gun', { p: [0, 0.0280, -0.078], b: 0.002 });
  k.torus(0.0082, 0.0019, 'gun', { p: [0, 0.0450, -0.078], seg: 12, rs: 6 });
  k.box(0.0020, 0.0100, 0.0020, 'paint', { p: [0, 0.0405, -0.078], b: 0.0004 });
  // charge strips on both upper quarters of the tube, bolt slot, selector, bolts, markings
  for (const s of [-1, 1]) k.gauge(new THREE.BoxGeometry(0.0044, 0.0012, 0.150), 1, 0, 2, { p: [s * 0.0157, 0.0157, 0.020], r: [0, 0, -s * 45] });
  k.fx('halo', 0.045, 0.20, 'top', { p: [-0.0172, 0.0172, 0.020], r: [0, 0, 45], bucket: 'halo' });
  k.box(0.0006, 0.006, 0.060, 'hole', { p: [0.0216, 0.004, 0.030], b: 0 });
  k.cyl('x', 0.0058, 0.003, 'paint', { p: [-0.0182, -0.022, 0.016], seg: 10 });
  k.box(0.0026, 0.004, 0.014, 'paint', { p: [-0.0192, -0.022, 0.010], b: 0.0008 });
  for (const [u, v] of [[-0.108, -0.020], [0.088, -0.020], [0.020, -0.028]]) k.bolt([0.0172, v, -u], 'steel', { mirror: true });
  k.torus(0.0070, 0.0016, 'steel', { p: [0, -0.0265, 0.160], r: [0, 90, 0], seg: 10, rs: 5 });
  k.decal('volt', 0.044, 'left', { p: [-0.0172, -0.0225, 0.090] });
  k.decal('hot', 0.028, 'left', { p: [-0.0172, -0.0215, -0.036], surf: 'inkA' });
  k.decal('serial', 0.040, 'right', { p: [0.0172, -0.0225, 0.060], surf: 'inkDim' });
  const R = gripSet(k, 0.004, -0.003);

  // reciprocating knob on the right
  k.to('bolt');
  k.cyl('x', 0.0040, 0.010, 'steel', { p: [0.0262, 0.004, 0.012], seg: 8 });
  k.cyl('x', 0.0054, 0.004, 'paint', { p: [0.0322, 0.004, 0.012], seg: 10 });

  // side-mounted cell
  k.to('cell');
  k.box(0.084, 0.028, 0.044, 'gun', { p: [-0.066, 0.0, -0.036], b: 0.003 });
  k.box(0.010, 0.033, 0.049, 'paint', { p: [-0.1095, 0.0, -0.036], b: 0.003 });
  k.gauge(new THREE.BoxGeometry(0.044, 0.0012, 0.022), 0, 1, 0, { p: [-0.072, 0.0142, -0.036] });
  for (const x of [-0.046, -0.098]) k.box(0.0014, 0.0284, 0.0444, 'hole', { p: [x, 0, -0.036], b: 0 });

  buildFlash(k, { burst: 0.13, len: 0.16, wid: 0.07, cellA: 'arc', cellB: 'burstB' });
  const arms = buildHands(k, 'grip', 'wrap');
  const stance = { p: [0.170, -0.115, -0.500], r: [6, 11, -14] };
  return {
    arms,
    muzzle: [0, 0, -0.260], sight: [0, 0.0450, 0.118], relief: 0.18, gaugeCells: 16, vent: [0.03, 0.006, 0.01],
    mark: { p: [0, 0.0214, 0.090] },
    hip: HIP.volt, feel: FEEL.volt,
    bolt: { travel: 0.030, auto: 1 },
    hands: {
      R,
      hold: anchor([-0.0160, -0.062, -0.077], [-0.002, 0.052, -0.016], [0.34, -0.10, -0.93], [-0.92, -0.05, -0.36]),
      ...reloadHands(stance, [-0.086, -0.0145, -0.036], null, null, [[0.62, 0.30, -0.72], [0.10, -0.95, -0.30]]),
    },
    reload: { pose: stance, out: [-1, 0, 0], pull: 0.10, charge: 'slap', grab: 0.3 },
  };
}

const BUILDERS = { pulse: buildPulse, scatter: buildScatter, longshot: buildLongshot, volt: buildVolt };

// ---------------------------------------------------------------- runtime
// Reload timeline (fractions of the real reload time): reach the cell, pull it, let it drop, fetch a fresh one,
// bring it up, seat it, move to the charging control, work it, return to the handguard.
export const RL = { reach: 0.11, pull: 0.20, away: 0.33, back: 0.46, ready: 0.58, seat: 0.66, toCharge: 0.76, charge: 0.88 };
/** Where the energy cell is at reload progress t (0..1). */
export function reloadCell(t) {
  if (!(t >= RL.reach) || t >= RL.seat) return 'seated';
  if (t <= RL.pull) return 'old in hand';
  if (t < RL.away) return 'falling';
  if (t < RL.back) return 'fetching';
  return 'new in hand';
}
const RL_KEYS = [[0, 'hold'], [RL.reach, 'cell'], [RL.pull, 'cellOut'], [RL.away, 'away'], [RL.back, 'away'], [RL.ready, 'cellOut'], [RL.seat, 'cell'], [RL.toCharge, 'pre'], [RL.charge, 'post'], [1, 'hold']];
const RL_OPEN = [0.7, 0, 0.4, 0, 0, 0, 0.6, 0, 0.6];       // how far the hand opens while travelling each leg
const RL_ARC = [0.030, 0, 0, 0, 0, 0, 0.032, 0, 0.028];    // how far it swings clear of the gun on each leg
const GD_KEYS = [[0, 'hold'], [0.24, 'wind'], [0.50, 'throw'], [0.66, 'throw'], [1, 'hold']];
const SWAP_T = 0.35, SWAP_DOWN = 0.15, FLASH_T = 0.045, PUFFS = 10;

const S = { ctx: null, R: null, G: null, ok: false, tex: {}, mats: null, root: null, rig: null, light: null, puff: null, guns: {}, cur: null, lineup: null, env: undefined, fade: 1, lefty: false, lit: false, warm: false, queue: [], frame: 0, previews: {}, room: [1, 1, 1], roomSet: false, flashDiv: 1, rm: null, fill: null };
const spring = () => ({ x: 0, v: 0 });
const A = {
  rng: null, look: false, calm: false, yaw: 0, pitch: 0, lagX: spring(), lagY: spring(), bobT: 0, bobAmt: 0, strafe: 0, fwd: 0, ads: 0, adsRaw: 0,
  climb: 0, kz: spring(), kp: spring(), kr: spring(), ky: spring(), jx: spring(), jy: spring(), jr: spring(), kw: 28, kzeta: 0.55,
  shotAt: -9, shotW: '', hue: 0, flash: 0, glare: 0, flashRoll: 0, flashAlt: false, flashSize: 1, heat: 0, boltT: 9, pumpAt: -1, pumpT: 9, pumpX: 0, boltX: 0, strip: 0,
  raise: 0, swap: { on: false, t: 0, to: '' },
  rl: { on: false, w: '', dur: 1, t: 0, pt: 0, synced: false, w8: 0, g: null },
  gd: { on: false, t: 0, dur: 0.5, amp: 1 },
  hp: null, hq: null, hm: 0, handSet: false,
};
const _t = {};          // scratch objects (made in init so nothing is allocated per frame)

const cross = (x, a, b) => a < x && b >= x;       // did a timeline pass x between two frames?
/** A damped spring (z < 1) stepped exactly, so a kick looks the same at 20 frames a second as at 120. */
function stepSpring(s, dt, w, z) {
  const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt), k = (s.v + z * w * s.x) / wd;
  const x = e * (s.x * c + k * sn); s.v = e * (s.v * c - (s.x * wd + z * w * k) * sn); s.x = x;
}
/** Impulse sized so the spring peaks near `peak`. */
function kick(s, peak, w, z) { s.v += peak * w * (0.92 + 1.8 * z); }

/** One trigger pull (or `shots` of them at the blaster's own pace) through the recoil springs: how far it climbs
 *  (degrees) and pushes back (metres), when, how far it dips under the aim coming back, and when it is at rest. */
export function recoilTrace(w, shots = 1, dt = 1 / 240) {
  const f = FEEL[w], gap = WEAPONS[w].gap, kz = spring(), kp = spring(), T = (shots - 1) * gap + 1.5;
  const out = { peakRise: 0, peakBack: 0, peakAt: 0, dip: 0, settleAt: 0 };
  let n = 0, climb = 0;
  for (let t = 0; t < T; t += dt) {
    if (n < shots && t >= n * gap - 1e-9) { kickRecoil(kz, kp, f, 1); climb += f.climb || 0; n++; }
    stepSpring(kz, dt, f.w, f.z); stepSpring(kp, dt, f.w, f.z); climb *= Math.exp(-CLIMB_FALL * dt);
    const rise = kp.x + climb;
    if (rise > out.peakRise) { out.peakRise = rise; out.peakAt = t + dt - (n - 1) * gap; }
    out.peakBack = Math.max(out.peakBack, kz.x); out.dip = Math.min(out.dip, rise);
    if (n === shots && (Math.abs(rise) > 0.1 * out.peakRise || Math.abs(kz.x) > 0.1 * out.peakBack)) out.settleAt = t + dt - (shots - 1) * gap;
  }
  return out;
}
/** The straight-back and climb part of one shot (a: how much of it is left when scoped). */
function kickRecoil(kz, kp, f, a) { kick(kz, f.back * a, f.w, f.z); kick(kp, f.rise * a, f.w, f.z); }

// ---- building and showing guns
function buildWeapon(w) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const k = new Kit(WEAPON_IDS.indexOf(w) * 101 + 7), def = (BUILDERS[w] || BUILDERS.pulse)(k);
  buildMarks(k, def.mark);
  const geo = k.finish();
  if (geo.handL && geo.handLopen) {                         // the open hand is a morph target of the holding hand
    const g = geo.handL.pbr, o = geo.handLopen.pbr;
    g.morphAttributes.position = [o.attributes.position]; g.morphAttributes.normal = [o.attributes.normal];
    delete geo.handLopen;
  }
  let tris = 0;
  for (const g of Object.keys(geo)) for (const b of Object.keys(geo[g])) if (b !== 'decalM') tris += geo[g][b].attributes.position.count / 3;
  def.out = new THREE.Vector3().fromArray(def.reload.out).normalize();
  return { w, def, geo, tris, ms: (typeof performance !== 'undefined' ? performance.now() : 0) - t0 };
}
/** Meshes for one blaster using a material set. Parts are nodes named after the kit groups. */
function assemble(model, mats, glowMat, bare) {
  const group = new THREE.Group(), parts = {}, meshes = [];
  group.name = 'vm-' + model.w;
  for (const name of Object.keys(model.geo)) {
    if (bare && (name.startsWith('hand') || name.startsWith('flash'))) continue;
    const node = new THREE.Group(); node.name = name; parts[name] = node; group.add(node);
    for (const bucket of Object.keys(model.geo[name])) {
      const mat = bucket === 'pbr' ? (name === 'handL' ? mats.hand : mats.pbr) : bucket === 'decalM' ? mats.decal
        : bucket === 'glow' ? (name === 'cell' ? mats.lamp : glowMat) : mats[bucket];
      const mesh = new THREE.Mesh(model.geo[name][bucket], mat);
      mesh.name = bucket; mesh.frustumCulled = false;
      mesh.renderOrder = bucket === 'pbr' ? 0 : bucket === 'decal' || bucket === 'decalM' ? 1 : bucket === 'glass' ? 2 : 3;
      if (bucket === 'decalM') mesh.visible = false;
      node.add(mesh); meshes.push(mesh);
    }
  }
  const h = model.def.hands, mz = model.def.muzzle;
  if (parts.handR) { parts.handR.position.copy(h.R.p); parts.handR.quaternion.copy(h.R.q); }
  if (parts.handL) { parts.handL.position.copy(h.hold.p); parts.handL.quaternion.copy(h.hold.q); }
  for (const f of ['flashA', 'flashB']) if (parts[f]) { parts[f].position.set(mz[0], mz[1], mz[2]); parts[f].visible = false; }
  setMark(parts, 1);
  return { group, parts, meshes };
}
/** Show the upgrade plate of mark `mk` (1 = none). */
function setMark(parts, mk) {
  if (parts.mk2) parts.mk2.visible = mk === 2;
  if (parts.mk3) parts.mk3.visible = mk === 3;
}
function ensureGun(w) {
  if (S.guns[w]) return S.guns[w];
  const model = buildWeapon(w), gauge = gaugeTexture(model.def.gaugeCells || 8);
  const glowMat = S.mats.glow.clone(); glowMat.map = gauge;
  const gun = { w, model, def: model.def, gauge, glowMat, mk: 1, ...assemble(model, S.mats, glowMat) };
  gun.group.visible = false; S.rig.add(gun.group);
  gun.morph = gun.parts.handL ? gun.parts.handL.children[0] : null;
  S.guns[w] = gun;
  return gun;
}
function setDecalSide(gun) {
  for (const m of gun.meshes) { if (m.name === 'decal') m.visible = !S.lefty; else if (m.name === 'decalM') m.visible = S.lefty; }
}
function show(w) {
  if (S.cur && S.cur.w === w) return S.cur;
  if (S.cur) S.cur.group.visible = false;
  const gun = S.cur = ensureGun(w), f = gun.def.feel, mz = gun.def.muzzle;
  gun.group.visible = true; setDecalSide(gun); S.fade = -1; setFade(1);
  setTint(S.mats, WEAPONS[w].tint);
  S.beam = null; syncBeam(); S.light.position.set(mz[0] - 0.16, mz[1] + 0.05, mz[2] * 0.6);
  A.kw = f.w; A.kzeta = f.z; A.handSet = false; A.heat = 0; A.flash = 0; A.pumpAt = -1; A.pumpT = 9; A.boltT = 9;
  return gun;
}
/** Fade every material of the shown gun (scoped blasters dissolve into the HUD scope). */
function setFade(f) {
  if (Math.abs(f - S.fade) < 0.002) return;
  S.fade = f;
  for (let i = 0; i <= FADE_MATS.length; i++) {
    const m = i < FADE_MATS.length ? S.mats[FADE_MATS[i]] : S.cur && S.cur.glowMat;
    if (!m) continue;
    m.opacity = (m.userData.base === undefined ? 1 : m.userData.base) * f; m.transparent = !!m.userData.wasTransparent || f < 0.995;
  }
}

// ---- events
function onShot(e) {
  const now = S.G.now || 0;
  if (e.w === A.shotW && now - A.shotAt < 0.03) return;      // pellets of one trigger pull share one kick
  A.shotAt = now; A.shotW = e.w;
  const gun = S.cur; if (!gun || gun.w !== e.w) return;
  syncBeam();
  const f = gun.def.feel, a = 1 - 0.5 * A.ads, r = A.rng;
  kickRecoil(A.kz, A.kp, f, a); A.climb += (f.climb || 0) * a;
  kick(A.kr, f.roll * a * (r() * 2 - 1), f.w * 1.2, f.z * 0.8); kick(A.ky, f.yaw * a * (r() * 2 - 1), f.w * 1.1, f.z);
  A.flash = FLASH_T; A.glare = 1; A.flashRoll = r() * Math.PI * 2; A.flashAlt = r() < 0.5; A.flashSize = 0.85 + r() * 0.35;
  A.heat = Math.min(1, A.heat + f.heat); A.boltT = 0; A.strip = 1;
  if (gun.def.pump) A.pumpAt = now + 0.2;
  if (S.R.quality > 0 && !gun.def.pump && !(gun.def.bolt && gun.def.bolt.auto === 2)) puff(gun, gun.def.vent, 2, 1.6);
}
function startReload(e) {
  const r = A.rl;
  r.on = true; r.w = e.w; r.dur = Math.max(0.5, e.dur || WEAPONS[e.w].reload); r.t = 0; r.pt = 0; r.synced = false;
  A.gd.on = false; A.pumpAt = -1;
}
function startSwap(w) {
  const s = A.swap;
  if (!S.cur) return;
  if (s.on && s.t >= SWAP_DOWN) { s.t = Math.max(0, SWAP_DOWN * (1 - A.raise)); }   // swapped again mid-raise: go back down from here
  else if (!s.on) s.t = 0;
  s.on = true; s.to = w; A.rl.on = false; A.gd.on = false;
}
function startGadget(g) {
  if (A.rl.on || A.swap.on) return;
  const thrown = g === 'nade' || g === 'flash' || g === 'turret';
  A.gd.on = true; A.gd.t = 0; A.gd.dur = thrown ? 0.55 : 0.42; A.gd.amp = thrown ? 1 : 0.55;
}
function respawn() {
  A.raise = 0; A.look = false; A.swap.on = false; A.rl.on = false; A.gd.on = false; A.heat = 0; A.flash = 0; A.glare = 0; A.climb = 0; A.handSet = false;
  for (const s of [A.kz, A.kp, A.kr, A.ky, A.jx, A.jy, A.jr, A.lagX, A.lagY]) { s.x = 0; s.v = 0; }
}
function listen(bus) {
  bus.on('shot', (e) => {
    if (!e || !e.mine) return;
    if (!e.pellet && BEAM[S.G.profile && S.G.profile.beam] === HUES) A.hue = (A.hue + 1) % HUES.length;     // as Fx counts them
    onShot(e);
  });
  bus.on('reload', (e) => { if (e && e.mine) startReload(e); });
  bus.on('swap', (e) => { if (e && e.mine) startSwap(e.w); });
  bus.on('gadget', (e) => { if (e && e.mine) startGadget(e.g); });
  bus.on('dry', () => { kick(A.jr, 0.5, 30, 0.5); kick(A.jy, -0.0012, 30, 0.5); A.strip = 1; });
  bus.on('spawn', (e) => { if (e && e.me) respawn(); });
  bus.on('phase', (e) => { if (e && e.to === 'countdown') { respawn(); const s = S.G.self; if (s && s.slots) S.queue = s.slots.slice().reverse(); } });
  bus.on('quality', () => { const q = S.R.quality; for (const k of ['pbr', 'hand']) { const m = S.mats[k], b = q > 0 ? S.tex.grain : null; if (m.bumpMap !== b) { m.bumpMap = b; m.needsUpdate = true; } } });
}

// ---- vent puffs (one Points draw call)
function makePuffs() {
  const N = 32, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const r = Math.hypot(x - 15.5, y - 15.5) / 15.5, v = Math.round(255 * Math.pow(sat(1 - r), 1.1)), i = (y * N + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = v; }   // shape in alpha: no dark box over the AR camera
  const tex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const pts = new THREE.Points(g, additive(new THREE.PointsMaterial({ size: 0.011, map: tex, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false })));
  pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 4;
  pts.userData = { vel: new Float32Array(PUFFS * 3), life: new Float32Array(PUFFS), max: new Float32Array(PUFFS), bright: new Float32Array(PUFFS), next: 0 };
  return pts;
}
function puff(gun, at, count, bright, vx, vy) {
  if (!at || !S.puff) return;
  const u = S.puff.userData, pos = S.puff.geometry.attributes.position.array, r = A.rng;
  for (let n = 0; n < count; n++) {
    const i = u.next; u.next = (u.next + 1) % PUFFS;
    _t.a.set(at[0], at[1], at[2]).applyMatrix4(S.rig.matrix);
    pos[i * 3] = _t.a.x; pos[i * 3 + 1] = _t.a.y; pos[i * 3 + 2] = _t.a.z;
    u.vel[i * 3] = (vx === undefined ? 0.32 : vx) + (r() - 0.5) * 0.2; u.vel[i * 3 + 1] = (vy === undefined ? 0.4 : vy) + r() * 0.25; u.vel[i * 3 + 2] = 0.10 + (r() - 0.5) * 0.2;
    u.max[i] = u.life[i] = 0.20 + r() * 0.16; u.bright[i] = bright;
  }
}
function stepPuffs(dt) {
  const p = S.puff, u = p.userData, pos = p.geometry.attributes.position.array, col = p.geometry.attributes.color.array, t = S.mats.tint;
  let alive = 0;
  for (let i = 0; i < PUFFS; i++) {
    if (u.life[i] <= 0) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0; continue; }
    u.life[i] -= dt; alive++;
    u.vel[i * 3 + 1] -= 3.2 * dt;                                            // spent sparks arc away and drop
    pos[i * 3] += u.vel[i * 3] * dt; pos[i * 3 + 1] += u.vel[i * 3 + 1] * dt; pos[i * 3 + 2] += u.vel[i * 3 + 2] * dt;
    const k = u.bright[i] * Math.pow(sat(u.life[i] / u.max[i]), 1.5) * S.fade;
    col[i * 3] = lerp(t.r, 1, 0.3) * k; col[i * 3 + 1] = lerp(t.g, 1, 0.3) * k; col[i * 3 + 2] = lerp(t.b, 1, 0.3) * k;
  }
  if (alive || p.visible) { p.geometry.attributes.position.needsUpdate = true; p.geometry.attributes.color.needsUpdate = true; }
  p.visible = alive > 0;
}

/** The engine lights viewScene; if it has not, add the standard pair so the blaster is never drawn black. */
function ensureLights() {
  S.lit = true;
  let has = false;
  S.R.viewScene.traverse((o) => { if (o.isLight && o !== S.light) has = true; });
  if (has) return;
  const key = new THREE.DirectionalLight(0xffd9a8, 1.15), sky = new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8); key.position.set(-0.55, 1, 0.5);
  S.root.add(sky); S.root.add(key); S.fill = [sky, 0.8, key, 1.15];
}
/** Reduced motion: the system setting, unless a test pins it. */
function quiet() { const o = Viewmodel._dbg.calm; return o === true || o === false ? o : !!(S.rm && S.rm.matches); }
/** The room's light (SPEC 13.19): read from the engine's camera light each frame in the real world, eased so a
 *  passing shadow does not make the blaster flicker; the training range keeps its own light. Returns what the shot
 *  flash is divided by, so that it is as strong in a dark room as in sunlight. */
function stepRoom(dt) {
  const E = S.ctx.mods && S.ctx.mods.Engine, r = S.room, t = roomLight(S.G.world === 'ar' && E ? E.camLight : null, _t.room);
  const k = S.roomSet ? 1 - Math.exp(-4 * dt) : 1; S.roomSet = true;
  for (let i = 0; i < 3; i++) { r[i] += (t[i] - r[i]) * k; if (Math.abs(t[i] - r[i]) < 0.002) r[i] = t[i]; }
  const lum = 0.3 * r[0] + 0.6 * r[1] + 0.1 * r[2], m = S.mats;
  if (ROOM_ALL) { m.glass.envMapIntensity = GLASS_ENV * lum; ROOM.value.set(r[0], r[1], r[2]); return lum; }
  // the engine's exposure already carries part of the room's level: what is lit here takes the lamps' share, so that
  // reflections and stand-in lights come out at the level the engine's lamps give the rest of the blaster
  const own = E && typeof E.lampShare === 'function' ? E.lampShare(lum) : lum;
  m.glass.envMapIntensity = GLASS_ENV * own;
  m.pbr.envMapIntensity = m.hand.envMapIntensity = m.decal.envMapIntensity = PBR_ENV * own;
  if (S.fill) { S.fill[0].intensity = S.fill[1] * own; S.fill[2].intensity = S.fill[3] * own; }
  return lum / own;
}

/** Between matches: build the loadout a piece at a time, then compile its shaders, so a match never opens with a hitch. */
function warm() {
  if (S.warm || (S.frame++ % 24) !== 12) return;
  if (S.queue.length) { const w = S.queue.pop(); if (BUILDERS[w]) ensureGun(w); return; }
  S.warm = true;
  const r = S.R.renderer;
  if (!r.compile) return;
  S.root.visible = true;                                               // so the muzzle light is counted, as it will be in play
  try { r.compile(S.R.viewScene, S.R.viewCam); } catch (err) { /* compiling early is only an optimisation */ }
  S.root.visible = false;
}

// ---- per-frame steps
function syncScene(dt) {
  const G = S.G, self = G.self, R = S.R;
  const moment = G.phase === 'end' && G.endAt > 0 && G.now - G.endAt < END_MOMENT;   // the win moment: the blaster stays in hand over the live view
  if (!((G.phase === 'countdown' || G.phase === 'play' || moment) && self)) { S.root.visible = false; A.raise = 0; A.rl.on = false; A.swap.on = false; A.look = false; S.roomSet = false; warm(); return false; }
  const skin = (G.profile && G.profile.skin) || 'stock';
  if (skin !== S.mats.skin.id) applySkin(S.mats.skin, SKINS.find((k) => k.id === skin) || SKINS[0]);
  if (R.env !== S.env) { S.env = R.env; for (const k of ['pbr', 'hand', 'decal', 'glass']) { S.mats[k].envMap = S.env || null; S.mats[k].needsUpdate = true; } }
  const lefty = !!(G.cfg && G.cfg.lefty);
  if (lefty !== S.lefty) { S.lefty = lefty; S.root.scale.x = lefty ? -1 : 1; for (const w of Object.keys(S.guns)) setDecalSide(S.guns[w]); }
  if (S.queue.length && (S.frame++ & 7) === 0) { const w = S.queue.pop(); if (BUILDERS[w]) ensureGun(w); }       // warm the loadout during the countdown

  const sw = A.swap, want = BUILDERS[self.weapon] ? self.weapon : 'pulse';
  if (S.cur) {
    const mk = self.marks && self.marks[S.cur.w] > 1 ? self.marks[S.cur.w] : 1;
    if (mk !== S.cur.mk) { S.cur.mk = mk; setMark(S.cur.parts, mk); }
    syncBeam();
  }
  if (sw.on) {
    if (sw.to !== want) sw.to = want;
    sw.t += dt;
    if (sw.t < SWAP_DOWN) A.raise = 1 - easeIn(sw.t / SWAP_DOWN) * (S.cur && S.cur.w === sw.to ? 0 : 1);
    else { show(sw.to); A.raise = sat((sw.t - SWAP_DOWN) / (SWAP_T - SWAP_DOWN)); if (sw.t >= SWAP_T) sw.on = false; }
  } else {
    if (!S.cur || S.cur.w !== want) { show(want); A.raise = 0; }
    A.raise = sat(A.raise + (self.alive === false ? -dt / 0.22 : dt / 0.28));
  }
  S.root.visible = A.raise > 0.001 || self.alive !== false;
  return S.root.visible;
}
function stepLook(dt, self) {
  const yaw = self.yaw - (self.kickYaw || 0), pitch = self.pitch - (self.kickPitch || 0);
  if (!A.look) { A.yaw = yaw; A.pitch = pitch; A.look = true; }
  // held feel: the blaster trails the view's turning speed by a few degrees and settles without swinging past
  const m = S.lefty ? -1 : 1, vy = angDiff(yaw, A.yaw) / dt, vp = (pitch - A.pitch) / dt;
  A.yaw = yaw; A.pitch = pitch;
  critStep(A.lagX, lagTarget(vy, HELD.maxYaw, A.calm) * m, HELD.w, dt);
  critStep(A.lagY, lagTarget(vp, HELD.maxPitch, A.calm), HELD.w, dt);
}
function stepMove(dt, self) {
  const m = S.lefty ? -1 : 1, k = A.calm ? 0.3 : 0.75, sp = clamp((self.speed || 0) / RULES.walk, 0, 1.3) * k, yr = self.yaw * DEG;
  A.bobAmt = damp(A.bobAmt, sp, 7, dt);
  if (A.bobAmt > 0.03) A.bobT += dt * (2.4 + 7.4 * Math.min(1, sp));
  const right = ((self.vx || 0) * Math.cos(yr) + (self.vz || 0) * Math.sin(yr)) / RULES.walk, fwd = ((self.vx || 0) * Math.sin(yr) - (self.vz || 0) * Math.cos(yr)) / RULES.walk;
  A.strafe = damp(A.strafe, clamp(right, -1, 1) * m * k, 6, dt); A.fwd = damp(A.fwd, clamp(fwd, -1, 1) * k, 6, dt);
}
function stepRecoil(dt, now, gun, self) {
  stepSpring(A.kz, dt, A.kw, A.kzeta); stepSpring(A.kp, dt, A.kw, A.kzeta);
  stepSpring(A.kr, dt, A.kw * 1.2, A.kzeta * 0.8); stepSpring(A.ky, dt, A.kw * 1.1, A.kzeta);
  stepSpring(A.jx, dt, 24, 0.5); stepSpring(A.jy, dt, 24, 0.5); stepSpring(A.jr, dt, 22, 0.45);
  A.heat *= Math.exp(-1.1 * dt); A.strip = damp(A.strip, 0, 10, dt); A.climb *= Math.exp(-CLIMB_FALL * dt);
  const bo = gun.def.bolt, b0 = A.boltT; A.boltT += dt;
  if (bo && bo.auto === 2 && b0 < bo.delay && A.boltT >= bo.delay) { kick(A.jr, -0.8, 22, 0.5); if (S.R.quality > 0) puff(gun, gun.def.vent, 3, 1.8, -0.5, 0.5); }
  if (A.pumpAt >= 0 && now >= A.pumpAt) { A.pumpAt = -1; if (self.ammo && (self.ammo[gun.w] | 0) > 0 && !A.rl.on) A.pumpT = 0; }
  const before = A.pumpT; A.pumpT += dt;
  if (gun.def.pump && before < 0.5) {                                    // rack after a shot: back, eject, forward
    if (before < 0.11 && A.pumpT >= 0.11) { kick(A.kz, 0.007, 20, 0.7); kick(A.kp, -0.9, 20, 0.7); if (S.R.quality > 0) puff(gun, gun.def.vent, 3, 1.8, 0.6, 0.5); }
    if (before < 0.27 && A.pumpT >= 0.27) { kick(A.kz, -0.006, 22, 0.7); kick(A.kp, 0.6, 22, 0.7); }
  }
}
/** Reload progress 0..1 (and the smooth weight of the reload stance in A.rl.w8). */
function stepReload(dt, now, gun, self) {
  const r = A.rl;
  if (r.on && r.w !== gun.w) r.on = false;
  if (r.on) {
    r.pt = r.t;
    if (self.reloadUntil > now && self.reloadDur > 0.1) { r.t = 1 - (self.reloadUntil - now) / self.reloadDur; r.synced = true; }
    else if (r.synced && !(self.reloadUntil > 0) && r.t < 0.9) r.on = false;        // the client cancelled it
    else if (!S.G.paused) r.t += dt / r.dur;
    if (r.t >= 1) r.on = false;
  }
  const target = r.on ? smooth(seg(r.t, 0, 0.10)) * (1 - smooth(seg(r.t, 0.87, 1))) : 0;
  r.w8 = r.on ? target : damp(r.w8, 0, 14, dt);
  if (!r.on) return -1;
  const d = gun.def.reload, c0 = seg(r.pt, RL.toCharge, RL.charge), c1 = seg(r.t, RL.toCharge, RL.charge);
  if (cross(RL.pull, r.pt, r.t)) { kick(A.jy, 0.004, 24, 0.5); r.g.set(0, -1, 0).applyQuaternion(_t.q.copy(S.rig.quaternion).invert()); }
  if (cross(RL.seat, r.pt, r.t)) { kick(A.jy, 0.006, 26, 0.5); kick(A.jr, 1.6, 22, 0.5); A.strip = 1; }
  if (d.charge === 'bolt' && cross(0.72, c0, c1)) { kick(A.kz, -0.006, 26, 0.6); kick(A.jr, -1.2, 22, 0.5); }
  if (d.charge === 'pump' && cross(0.45, c0, c1)) { kick(A.kz, 0.009, 20, 0.7); kick(A.kp, -1.4, 20, 0.7); }
  if (d.charge === 'pump' && cross(0.92, c0, c1)) { kick(A.kz, -0.008, 22, 0.7); kick(A.kp, 1.0, 22, 0.7); }
  if (d.charge === 'slap' && cross(0.999, c0, c1)) { kick(A.jx, 0.007, 24, 0.5); kick(A.jr, -2.2, 22, 0.5); }
  return r.t;
}
function stepGadget(dt) {
  const g = A.gd;
  if (!g.on) return -1;
  g.t += dt / g.dur;
  if (g.t >= 1) { g.on = false; return -1; }
  return g.t;
}

/** Nothing is added to the hip pose over the camera picture any more: the blaster is held the same in both worlds
 *  (SPEC 13.19). Kept for tools that read it. */
const AR_HIP = [0, 0, 0];
function poseRig(gun, self, now, gdT) {
  const d = gun.def, dbg = Viewmodel._dbg.pose;
  if (dbg) { S.rig.position.set(dbg.p[0], dbg.p[1], dbg.p[2]); S.rig.rotation.set(dbg.r[0] * DEG, dbg.r[1] * DEG, dbg.r[2] * DEG); A.ads = A.adsRaw = 0; return; }
  // a: how far the sight is raised (the client's own aim time, eased). free: how loosely the blaster is held; at full
  // aim it is 0, so the sight sits on the exact centre of the screen and nothing the hands do moves it.
  const hip = d.hip, rl = A.rl.w8, a = smooth(clamp(self.ads || 0, 0, 1)) * (1 - rl), free = 1 - a, s = d.sight, soft = A.calm ? 0.4 : 1;
  A.ads = a; A.adsRaw = clamp(self.ads || 0, 0, 1) * (1 - rl);
  const edge = edgeFor(S.R.viewCam.aspect);
  let px = lerp(hip.p[0] * edge, -s[0], a), py = lerp(hip.p[1], -s[1], a) - Math.sin(a * Math.PI) * 0.010, pz = lerp(hip.p[2], -d.relief - s[2], a);
  let rx = hip.r[0] * free, ry = hip.r[1] * free, rz = hip.r[2] * free - Math.sin(a * Math.PI) * 3.5;
  if (rl > 0.0005) {                                                    // reload stance: the cell is turned towards the support hand
    const q = d.reload.pose;
    px = lerp(px, q.p[0] * edge, rl); py = lerp(py, q.p[1], rl); pz = lerp(pz, q.p[2], rl);
    rx = lerp(rx, q.r[0], rl); ry = lerp(ry, q.r[1], rl); rz = lerp(rz, q.r[2], rl);
  }
  // a slow idle breath
  const br = free * soft;
  py += (Math.sin(now * 1.7) * 0.0016 + Math.sin(now * 0.93 + 1.3) * 0.0009) * br; rx += Math.sin(now * 1.31 + 0.5) * 0.28 * br; ry += Math.sin(now * 0.83) * 0.22 * br;
  // held feel: the muzzle trails a turn, then settles (stepLook)
  const lx = A.lagX.x * free, ly = A.lagY.x * free;
  ry += lx; rx -= ly; rz += lx * 0.5; px -= lx * 0.0012; py -= ly * 0.0010;
  // walk bob and strafe lean
  const b = A.bobAmt * free, sb = Math.sin(A.bobT), cb = Math.cos(A.bobT * 2);
  px += sb * 0.0065 * b; py += (cb * 0.0042 - 0.004) * b; rz += sb * 1.1 * b; rx += cb * 0.5 * b; ry += sb * 0.45 * b;
  rz -= A.strafe * 2.4 * free; px -= A.strafe * 0.005 * free; pz += A.fwd * 0.006 * free; py -= Math.abs(A.fwd) * 0.002 * free;
  // recoil (back, climb, a twist) and handling jolts
  pz += A.kz.x; py += A.kz.x * 0.12 + A.kp.x * 0.0006 + A.jy.x; px += A.jx.x; rx += A.kp.x + A.climb; rz += A.kr.x + A.jr.x; ry += A.ky.x;
  // the gun sags while the support hand is away throwing
  if (gdT >= 0) { const k = pulse01(gdT, 0, 0.25, 0.6, 1) * A.gd.amp; py -= 0.010 * k; rx -= 2.2 * k; rz -= 3 * k; px += 0.006 * k; }
  // lowered for a swap or when down
  const low = 1 - easeOut(A.raise);
  py -= low * 0.27; px += low * 0.05; pz += low * 0.03; rx -= low * 44; rz += low * 16;
  S.rig.position.set(px, py, pz); S.rig.rotation.set(rx * DEG, ry * DEG, rz * DEG);
}

/** Named hand keys of the reload, resolved into gun space. */
function reloadKey(gun, name, p, q) {
  const h = gun.def.hands, d = gun.def.reload, out = gun.def.out;
  if (name === 'cell' || name === 'cellOut') { p.copy(h.cell.p); q.copy(h.cell.q); if (name === 'cellOut') p.addScaledVector(out, d.pull); return; }
  if (name === 'away') { p.copy(h.away.p); q.copy(h.away.q); return; }
  if (name === 'pre' || name === 'post') {
    if (d.charge === 'bolt') { p.copy(h.charge.p); q.copy(h.charge.q); if (name === 'post') p.z += gun.def.bolt.travel; return; }
    if (d.charge === 'slap') { p.copy(h.cell.p); q.copy(h.cell.q); if (name === 'pre') p.addScaledVector(out, 0.075); return; }
    if (h.rack) { p.copy(h.rack.p); q.copy(h.rack.q); p.z += A.pumpX; return; }
  }
  p.copy(h.hold.p); q.copy(h.hold.q); p.z += A.pumpX;
}
/** Evaluate a keyed hand track at t. Writes position/orientation, returns how open the hand is. */
function track(gun, keys, t, key, open, arc, p, q) {
  let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
  let f = seg(t, keys[i][0], keys[i + 1][0]);
  const slap = keys === RL_KEYS && i === 7 && gun.def.reload.charge === 'slap', pull = keys === RL_KEYS && i === 7 && gun.def.reload.charge === 'bolt';
  f = slap ? easeIn(f) : pull ? easeOut(seg(f, 0.05, 0.6)) : smooth(f);
  key(gun, keys[i][1], p, q); key(gun, keys[i + 1][1], _t.b, _t.q2);
  p.lerp(_t.b, f); q.slerp(_t.q2, f);
  const bump = Math.sin(Math.PI * f);
  if (arc && arc[i]) { p.x -= arc[i] * 0.8 * bump; p.y -= arc[i] * 0.55 * bump; p.z += arc[i] * 0.2 * bump; }
  const carry = keys === RL_KEYS && (i === 1 || i === 4 || i === 5) ? gun.def.reload.grab || 0.2 : 0;
  return slap ? gun.def.reload.grab || 0.3 : Math.max(carry, open ? open[i] * bump : 0);
}
/** Throw keys live in view space so the flick looks the same with every blaster. */
function gadgetKey(gun, name, p, q) {
  if (name === 'hold') { reloadKey(gun, 'hold', p, q); return; }
  const k = name === 'wind' ? _t.wind : _t.throw, amp = A.gd.amp;
  reloadKey(gun, 'hold', _t.c, _t.q3);
  _t.m.copy(S.rig.matrix).invert(); p.copy(k.p).applyMatrix4(_t.m); q.copy(S.rig.quaternion).invert().multiply(k.q);
  p.lerp(_t.c, 1 - amp); q.slerp(_t.q3, 1 - amp);
}
function poseHand(gun, dt, rlT, gdT) {
  const node = gun.parts.handL; if (!node) return;
  let open = 0;
  if (Viewmodel._dbg.pose) reloadKey(gun, 'hold', _t.a, _t.q);
  else if (rlT >= 0) open = track(gun, RL_KEYS, rlT, reloadKey, RL_OPEN, RL_ARC, _t.a, _t.q);
  else if (gdT >= 0) open = Math.max(track(gun, GD_KEYS, gdT, gadgetKey, null, null, _t.a, _t.q), pulse01(gdT, 0.3, 0.5, 0.7, 0.95) * 0.95);
  else reloadKey(gun, 'hold', _t.a, _t.q);
  const k = A.handSet ? 1 - Math.exp(-70 * dt) : 1; A.handSet = true;
  A.hp.lerp(_t.a, k); A.hq.slerp(_t.q, k); A.hm = lerp(A.hm, open, k);
  node.position.copy(A.hp); node.quaternion.copy(A.hq);
  if (gun.morph && gun.morph.morphTargetInfluences) gun.morph.morphTargetInfluences[0] = A.hm;
}
function poseParts(gun, self, now, rlT) {
  const d = gun.def, c = rlT >= 0 ? seg(rlT, RL.toCharge, RL.charge) : -1, P = gun.parts;
  // pump: racks after each shot and at the end of a reload
  let pump = 0;
  if (d.pump) {
    const t = A.pumpT; pump = t < 0.14 ? easeOut(t / 0.11) : 1 - smooth(seg(t, 0.14, 0.27));
    if (c >= 0 && d.reload.charge === 'pump') pump = c < 0.5 ? smooth(seg(c, 0.08, 0.45)) : 1 - smooth(seg(c, 0.55, 0.92));
    A.pumpX = pump * d.pump.travel; if (P.pump) P.pump.position.z = A.pumpX;
  } else A.pumpX = 0;
  if (!d.bolt) A.boltX = 0;
  // charging handle: snaps back and forth on every shot, and is hauled back by hand after a reload
  if (d.bolt && P.bolt) {
    const bo = d.bolt, bt = A.boltT - (bo.delay || 0), up = bo.rise || 0.025;
    let x = bo.auto && bt >= 0 ? (bt < up ? easeOut(bt / up) : 1 - smooth(sat((bt - up) / (bo.slow || 0.05)))) * (bo.auto === 1 ? 0.7 : 1) : 0;
    if (c >= 0 && d.reload.charge === 'bolt') x = c < 0.62 ? easeOut(seg(c, 0.05, 0.6)) : 1 - easeIn(seg(c, 0.62, 0.72));
    A.boltX = x * d.bolt.travel; P.bolt.position.z = A.boltX;
  }
}
/** Energy cell: seated, in the hand, or falling away. Runs after the hand is posed so it never trails it. */
function poseCell(gun, rlT) {
  const d = gun.def, cell = gun.parts.cell; if (!cell) return;
  const st = rlT >= 0 ? reloadCell(rlT) : 'seated';
  if (st === 'old in hand' || st === 'new in hand') {
    cell.quaternion.copy(A.hq).multiply(_t.q2.copy(d.hands.cell.q).invert());
    cell.position.copy(d.hands.cell.p).applyQuaternion(cell.quaternion).negate().add(A.hp);
    cell.visible = true;
  } else if (st === 'falling' || st === 'fetching') {
    const tau = (rlT - RL.pull) * A.rl.dur, out = d.out;
    cell.position.copy(out).multiplyScalar(d.reload.pull + 0.7 * tau).addScaledVector(A.rl.g, 4.9 * tau * tau);
    cell.rotation.set(tau * 5.5, 0, tau * 2.2); cell.visible = tau < 0.5;
  } else { cell.position.set(0, 0, 0); cell.quaternion.set(0, 0, 0, 1); cell.visible = true; }
}
function drawGlow(gun, self, now, rlT) {
  const W = gunAt(gun.w, gun.mk), cells = gun.gauge.userData.cells, ammo = self.ammo ? (self.ammo[gun.w] | 0) : 0, frac = clamp(ammo / W.mag, 0, 1), tint = S.mats.tint;
  let lit = Math.ceil(frac * cells - 1e-6), level = 0.5 + 0.5 * frac, lamp = 0.2 + 0.8 * frac;
  if (rlT >= 0) {
    lit = rlT < RL.seat ? 0 : Math.ceil(cells * smooth(seg(rlT, RL.seat, 0.96))); level = rlT < RL.seat ? 0.5 : 1; lamp = rlT < RL.back ? 0.06 : 1;
    setGauge(gun.gauge, lit);
  } else if (ammo <= 0) {                                              // empty: the whole strip flashes
    const on = Math.sin(now * 15) > 0; setGauge(gun.gauge, 0, on ? 0.7 : 0.04); level = 1; lamp = on ? 0.5 : 0.04;
  } else setGauge(gun.gauge, lit);
  const low = frac <= 0.25 && rlT < 0 ? 0.72 + 0.28 * Math.sin(now * 9) : 0.92 + 0.08 * Math.sin(now * 2.6);
  const k = level * low + A.strip * 0.6;
  gun.glowMat.color.copy(tint).multiplyScalar(k);
  S.mats.halo.color.copy(tint).multiplyScalar(0.34 * k * (lit > 0 || ammo <= 0 ? 0.35 + 0.65 * lit / cells : 0.1));
  S.mats.lamp.color.copy(tint).multiplyScalar(lamp * (0.9 + 0.1 * Math.sin(now * 2.6)));
  const h = Math.pow(A.heat, 1.5);
  S.mats.heat.color.setRGB(1.7 * h, 0.42 * h * (0.5 + 0.5 * A.heat), 0.06 * h);
}
function drawFlash(gun, dt, room) {
  const on = A.flash > 0 && S.fade > 0.5, k = sat(A.flash / FLASH_T), P = gun.parts;
  if (P.flashA) P.flashA.visible = on && !A.flashAlt;
  if (P.flashB) P.flashB.visible = on && A.flashAlt;
  if (on) {
    const node = A.flashAlt ? P.flashB : P.flashA;
    if (node) { node.rotation.z = A.flashRoll; node.scale.setScalar(A.flashSize * (1.3 - 0.5 * k)); }
    S.mats.flash.opacity = Math.pow(k, 0.7);
  }
  // the flash lights the blaster and the gloves: full on the frame of the shot whatever the frame rate, gone in a few
  S.flashDiv = Math.max(0.3, room);
  S.light.intensity = A.glare * A.glare * (gun.def.feel.light || 2.4) * S.fade / S.flashDiv;
  A.flash -= dt; A.glare = Math.max(0, A.glare - dt / 0.07);
}

function muzzleView(out) {            // muzzle of the shown blaster in viewCam space
  const gun = S.cur, m = gun.def.muzzle;
  return out.set(m[0], m[1], m[2]).applyMatrix4(gun.group.matrixWorld).applyMatrix4(S.R.viewCam.matrixWorldInverse);
}
/** World position that lands on the same pixel as the viewmodel muzzle. viewCam and the main camera share the eye
 *  but not the field of view, so the sideways offsets are rescaled by the ratio of the two projections. */
function muzzleWorld(out) {
  const R = S.R, cam = R.camera;
  if (!S.ok || !S.cur) return out.set(0.12, -0.1, -0.6).applyMatrix4(cam.matrixWorld);
  muzzleView(out);
  const pv = R.viewCam.projectionMatrix.elements, pm = cam.projectionMatrix.elements;
  out.x *= pv[0] / pm[0]; out.y *= pv[5] / pm[5];
  if (out.z > -0.12) out.z = -0.12;
  return out.applyMatrix4(cam.matrixWorld);
}

export const Viewmodel = {
  /** Test and demo hooks: a fixed rig pose, model facts, a row of finishes. Not used by the game. */
  _dbg: {
    pose: null,
    arHip: AR_HIP,
    holdArm: null,                                // staging trials: another bend for the support arm
    calm: null,                                   // true or false overrides the system's reduced-motion setting
    feel: (w) => FEEL[w],
    room: () => S.room.slice(),
    /** What the viewmodel itself does with the room's light, each as a multiple of neutral: its shader's multiplier
     *  per channel, the strength of what the blaster and the scope glass mirror, and the strength of the shot flash. */
    lit: () => (S.mats && ROOM.value ? { shader: ROOM.value.toArray(), env: S.mats.pbr.envMapIntensity / PBR_ENV, glass: S.mats.glass.envMapIntensity / GLASS_ENV, flash: 1 / S.flashDiv } : null),
    info(w) {
      const g = ensureGun(w), mv = new THREE.Vector3();
      if (S.cur) muzzleView(mv);
      const parts = {};
      for (const n of Object.keys(g.model.geo)) for (const b of Object.keys(g.model.geo[n])) if (b !== 'decalM') parts[n] = (parts[n] || 0) + g.model.geo[n][b].attributes.position.count / 3;
      return { muzzle: g.def.muzzle, muzzleView: mv.toArray(), tris: g.model.tris, parts, buildMs: Math.round(g.model.ms), visible: !!(S.root && S.root.visible && g.group.visible) };
    },
    /** Where the shown blaster and both hands are on screen, and what the animation is doing: for tests and tools.
     *  Points are [x, y, depth]: x and y in screen units (-1..1, y up), depth in metres in front of the eye. */
    probe() {
      const g = S.cur; if (!S.ok || !g) return null;
      S.root.updateMatrixWorld(true);
      const cam = S.R.viewCam, v = new THREE.Vector3(), d = g.def, P = g.parts, r3 = (n) => Math.round(n * 1000) / 1000;
      const at = (node, pt) => { v.set(pt[0], pt[1], pt[2]).applyMatrix4(node.matrixWorld).applyMatrix4(cam.matrixWorldInverse); const z = -v.z; v.applyMatrix4(cam.projectionMatrix); return [r3(v.x), r3(v.y), r3(z)]; };
      const hand = (node, arm) => (node ? { palm: at(node, PALM), back: at(node, [0, 0.05, 0.016]), wrist: at(node, [0, 0, 0]), arm: at(node, arm.fore), end: at(node, arm.end) } : null);
      const rot = S.rig.rotation, c = g.glowMat.color, mats = S.mats;
      return {
        w: g.w, visible: !!(S.root.visible && g.group.visible), fade: S.fade,
        rig: { p: S.rig.position.toArray().map(r3), r: [rot.x / DEG, rot.y / DEG, rot.z / DEG].map(r3) },
        muzzle: at(g.group, d.muzzle), sight: at(g.group, d.sight), grip: at(g.group, [0, -0.07, 0.03]),
        handL: hand(P.handL, d.arms.L), handR: hand(P.handR, d.arms.R),
        cell: P.cell ? { p: P.cell.position.toArray().map(r3), seated: P.cell.position.lengthSq() < 1e-10 && P.cell.visible, visible: P.cell.visible, at: at(P.cell, d.hands.cellAt || [0, 0, 0]) } : null,
        bolt: r3(A.boltX), pump: r3(A.pumpX), reload: { on: A.rl.on, t: r3(A.rl.t), dur: A.rl.dur },
        flash: !!((P.flashA && P.flashA.visible) || (P.flashB && P.flashB.visible)), light: r3(S.light.intensity), lightAt: at(S.rig, S.light.position.toArray()),
        glow: r3(c.r + c.g + c.b), heat: r3(mats.heat.color.r), ads: r3(A.ads), morph: r3(A.hm),
        kick: { rise: r3(A.kp.x + A.climb), back: Math.round(A.kz.x * 1e5) / 1e5 }, lag: { yaw: r3(A.lagX.x), pitch: r3(A.lagY.x) }, calm: A.calm,
      };
    },
    lineup(w, skinIds, place, mks) {
      if (S.lineup) S.root.remove(S.lineup);
      S.lineup = new THREE.Group(); S.root.add(S.lineup);
      skinIds.forEach((id, i) => { const g = Viewmodel.preview(w, id, false, mks && mks[i]); place(g, i); S.lineup.add(g); });
    },
  },

  /** A static copy of blaster `w` in finish `skinId` (rest pose, own materials, no hands unless asked) for menus.
   *  mk (2 or 3) adds the upgrade plate of that mark. Returns a THREE.Group in gun space (metres, muzzle along -z, origin on the bore above the trigger) or null
   *  without WebGL. */
  preview(w, skinId, withHands, mk) {
    if (!S.ok || !BUILDERS[w]) return null;
    const model = ensureGun(w).model, key = w + '|' + (skinId || 'stock');
    let mats = S.previews[key];
    if (!mats) {                                                       // one material set per blaster and finish, reused by every copy
      mats = S.previews[key] = materialSet(S, skinId || 'stock', WEAPONS[w].tint);
      const gt = gaugeTexture(model.def.gaugeCells || 8);
      setGauge(gt, 99); mats.glow.map = gt; mats.glow.color.copy(mats.tint); mats.halo.color.copy(mats.tint).multiplyScalar(0.3); mats.lamp.color.copy(mats.tint);
    }
    const copy = assemble(model, mats, mats.glow, !withHands);
    setMark(copy.parts, mk === 2 || mk === 3 ? mk : 1);
    return copy.group;
  },

  init(ctx, R) {
    S.ctx = ctx; S.R = R; S.G = ctx.G;
    if (!R || !R.viewScene || !R.renderer || typeof THREE === 'undefined') return;
    A.rng = makeRng(20260); A.hp = new THREE.Vector3(); A.hq = new THREE.Quaternion(); A.rl.g = new THREE.Vector3(0, -1, 0);
    Object.assign(_t, { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), q3: new THREE.Quaternion(), m: new THREE.Matrix4() });
    _t.wind = { p: new THREE.Vector3(-0.07, -0.25, -0.20), q: handQuat([0.25, 0.75, -0.6], [-0.6, 0.45, 0.65]) };
    _t.throw = { p: new THREE.Vector3(-0.115, -0.085, -0.43), q: handQuat([0.1, 0.35, -0.93], [-0.5, 0.8, 0.3]) };
    const caps = R.renderer.capabilities, aniso = Math.min(4, caps.getMaxAnisotropy ? caps.getMaxAnisotropy() : 1);
    S.tex = { grain: grainTexture(aniso), fx: fxTexture(), decal: decalTexture() };
    beamColours();
    ROOM.value = new THREE.Vector3(1, 1, 1); ROOM_ONE.value = new THREE.Vector3(1, 1, 1); _t.room = [1, 1, 1];
    S.rm = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    S.mats = materialSet(S, (S.G.profile && S.G.profile.skin) || 'stock', undefined, ROOM);
    S.env = R.env;
    S.root = new THREE.Group(); S.root.name = 'vm-root'; S.root.visible = false;
    S.rig = new THREE.Group(); S.rig.name = 'vm-rig'; S.rig.rotation.order = 'YXZ';
    S.light = new THREE.PointLight(0xffffff, 0, 2.0, 2);
    S.puff = makePuffs();
    S.rig.add(S.light); S.root.add(S.rig); S.root.add(S.puff); R.viewScene.add(S.root);
    listen(ctx.bus);
    const slots = (S.G.self && S.G.self.slots) || (S.G.profile && S.G.profile.slots);
    if (Array.isArray(slots)) S.queue = slots.slice().reverse();
    R.muzzle = muzzleWorld;
    S.ok = true;
  },

  update(dt, now) {
    if (!S.ok) return;
    dt = clamp(dt || 0.016, 0.001, 0.05);
    VM_TIME.value = (now || 0) % 3600;
    if (S.lineup && !this._dbg.pose) { S.root.remove(S.lineup); S.lineup = null; }
    if (!S.lit) ensureLights();
    if (!syncScene(dt)) return;
    const gun = S.cur, self = S.G.self, room = stepRoom(dt);
    A.calm = quiet();
    stepLook(dt, self); stepMove(dt, self); stepRecoil(dt, now, gun, self);
    const rlT = stepReload(dt, now, gun, self), gdT = stepGadget(dt);
    poseRig(gun, self, now, gdT);
    S.rig.updateMatrix();
    poseParts(gun, self, now, rlT); poseHand(gun, dt, rlT, gdT); poseCell(gun, rlT);
    const scoped = WEAPONS[gun.w].scope ? 1 - smooth(seg(A.adsRaw, 0.85, 0.97)) : 1;
    setFade(scoped); gun.group.visible = scoped > 0.02;
    drawGlow(gun, self, now, rlT); drawFlash(gun, dt, room); stepPuffs(dt);
    S.root.updateMatrixWorld(true);
  },
};
