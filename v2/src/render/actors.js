// Prism Tag v2 — actors: combat drones, remote operators, AR markers, nameplates. Contract: SPEC.md 6.8, 13.21
// One skinned mesh per body (rigid single-bone skinning, 1 draw call), per-actor colour through a small material
// instance that shares one program, and three instanced batches for every attachment of every actor
// (ground: blob shadows + rings; overlay: glows, sparks, nameplates, markers).
// Two detail levels per rig (chamfered / plain), picked by distance and R.quality; rigs are pooled; poses are
// solved procedurally every frame. Operators (people on the range) walk: gait from distance travelled, two-bone IK
// for arms and legs. Drones (SPEC 13.21) are hovering machines in both worlds: an armoured hull on a gimballed thruster
// column, two lift pods, a sensor head with one visor and an emitter on a gimbal that leads the hull onto the aim.
// Last Stand (SPEC 13.7): a boss is the drone at its size in its tint with its own accent and a wide plate; an upgrade
// target is a pooled hex canister with a two-line plate.
/* global THREE */
import { TEAM, HOSTILE, FRIENDLY, WEAPONS, GADGETS, RULES, SKINS, PERKS, BOSSES, bossOf } from '../core/const.js';
import { DEG, clamp, lerp, damp, angDiff, LONGEST } from '../core/util.js';
import { CALM, calmer } from '../core/calm.js';
import { PERSON_GLSL, newLight, struck, touched, wentOut, cameBack, lightNow } from './bodylight.js';
import { Lock, markScale } from './lock.js';
import { Seen } from './seen.js';
import { Trooper, LOOKS, BOSS_LOOKS } from './trooper.js';
import { tintShare, dimOf } from './roomlight.js';
import { Where, SEEN as IN_SIGHT } from '../client/whereis.js';
/** How far a body or its lamp lights up when it is hit or fires (calm light: a quarter). */
const blink = () => (calmer() ? CALM.light : 1);

// ---------------------------------------------------------------------------------------------- skeleton
// Bind pose in actor space: feet at y 0, facing -z, right hand side = +x. Limb bones run down -y.
const HIPS = 0, SPINE = 1, CHEST = 2, HEAD = 3, UARM_L = 4, FARM_L = 5, UARM_R = 6, FARM_R = 7, GUN = 8,
  THIGH_L = 9, SHIN_L = 10, FOOT_L = 11, THIGH_R = 12, SHIN_R = 13, FOOT_R = 14;
const PEL_Y = 0.98, SPINE_Y = 1.07, CHEST_Y = 1.24, NECK_Y = 1.555;
const SH_X = 0.225, SH_Y = 1.475, EL_Y = 1.185, PALM_Y = 0.875, HIP_X = 0.1, HIP_Y = 0.945, KNEE_Y = 0.51, ANK_Y = 0.095;
const GUN_X = 0.1, GUN_Y = 1.4, GUN_Z = -0.27;
const BIND = [
  [-1, 0, PEL_Y, 0], [HIPS, 0, SPINE_Y, 0], [SPINE, 0, CHEST_Y, 0], [CHEST, 0, NECK_Y, 0],
  [CHEST, -SH_X, SH_Y, 0], [UARM_L, -SH_X, EL_Y, 0], [CHEST, SH_X, SH_Y, 0], [UARM_R, SH_X, EL_Y, 0],
  [CHEST, GUN_X, GUN_Y, GUN_Z],
  [HIPS, -HIP_X, HIP_Y, 0], [THIGH_L, -HIP_X, KNEE_Y, 0], [SHIN_L, -HIP_X, ANK_Y, 0],
  [HIPS, HIP_X, HIP_Y, 0], [THIGH_R, HIP_X, KNEE_Y, 0], [SHIN_R, HIP_X, ANK_Y, 0],
];
const L_UARM = SH_Y - EL_Y, L_FARM = EL_Y - PALM_Y, L_THIGH = HIP_Y - KNEE_Y, L_SHIN = KNEE_Y - ANK_Y;
const BALL_Z = 0.14;                          // ball of the foot ahead of the ankle
const K_DRONE = 0, K_OP = 1, K_MARK = 2, K_PERK = 3, K_TROOP = 4;
// Drone skeleton (SPEC 13.21), bind pose in actor space, facing -z: the hull carries everything; the sensor head, the
// emitter, the two lift pods, the thruster column and the antenna each turn about their own joint. The spare bones keep
// the bone count (and so the shader program) the same as the operator's.
const D_HULL = 0, D_HEAD = 1, D_GUN = 2, D_PODL = 3, D_PODR = 4, D_COL = 5, D_ANT = 6;
const HULL_Y = 1.1, DNECK_Y = 1.5, EMIT_Y = 1.18, EMIT_Z = -0.2, POD_X = 0.31, POD_Y = 1.27, POD_Z = 0.03, COL_Y = 0.86, NOZ_Y = 0.47, ANT_X = -0.1, ANT_Y = 1.4, ANT_Z = 0.25;
const DRONE_BIND = [
  [-1, 0, HULL_Y, 0], [D_HULL, 0, DNECK_Y, 0], [D_HULL, 0, EMIT_Y, EMIT_Z], [D_HULL, -POD_X, POD_Y, POD_Z], [D_HULL, POD_X, POD_Y, POD_Z],
  [D_HULL, 0, COL_Y, 0], [D_HULL, ANT_X, ANT_Y, ANT_Z],
];
while (DRONE_BIND.length < BIND.length) DRONE_BIND.push([D_HULL, 0, HULL_Y, 0]);
// The emitter a drone carries for each blaster: selector id in the drone geometry and how far ahead of its gimbal the bolt leaves.
const EMIT = { pulse: { sel: 1, muzzle: 0.47 }, scatter: { sel: 2, muzzle: 0.375 }, longshot: { sel: 3, muzzle: 0.68 }, volt: { sel: 4, muzzle: 0.39 } };
// Blasters share one grip; the bodies are stretched a little so they read at range.
const GUN_W = 1.3, GUN_H = 1.15;
// Per weapon: selector id in the shared gun geometry, support-hand point and muzzle (gun space, -z = forward).
const GUNS = {
  pulse: { sel: 1, hand: [0, -0.046, -0.235], muzzle: 0.465 },
  scatter: { sel: 2, hand: [0, -0.058, -0.24], muzzle: 0.405 },
  longshot: { sel: 3, hand: [0, -0.04, -0.27], muzzle: 0.69 },
  volt: { sel: 4, hand: [0, -0.058, -0.2], muzzle: 0.345 },
};
const GRIP = [0, -0.098, 0.07];               // trigger hand, gun space
const BORE_Y = 0.0345;

// ---------------------------------------------------------------------------------------------- geometry toolkit
// Init-time only (allocations are fine here). Everything is authored in bind space and merged into one
// indexed BufferGeometry per rig; each vertex carries its bone, colour, [accent, glow, roughness, metalness]
// and a selector (weapon variant / skill trim) that the vertex shader can collapse.
const newBuild = (hi) => ({ hi, pos: [], nor: [], col: [], fx: [], sel: [], bones: [], idx: [], count: 0, bone: 0, pick: 0, mirror: false });
const colCache = new Map();
function linCol(hex) {
  if (!colCache.has(hex)) colCache.set(hex, new THREE.Color(hex).convertSRGBToLinear());
  return colCache.get(hex);
}
function xfMatrix(xf) {
  if (xf && xf.isMatrix4) return xf;
  const m = new THREE.Matrix4();
  if (!xf) return m;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(xf[3] || 0, xf[4] || 0, xf[5] || 0, 'YXZ'));
  const one = (v) => (v === undefined ? 1 : v);
  return m.compose(new THREE.Vector3(xf[0] || 0, xf[1] || 0, xf[2] || 0), q, new THREE.Vector3(one(xf[6]), one(xf[7]), one(xf[8])));
}
function commit(B, mat, P, N, I, xf) {
  const m = xfMatrix(xf), nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3();
  const base = B.count, c = linCol(mat[0]), sx = B.mirror ? -1 : 1;
  for (let i = 0; i < P.length; i += 3) {
    v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m); B.pos.push(v.x * sx, v.y, v.z);
    v.set(N[i], N[i + 1], N[i + 2]).applyMatrix3(nm).normalize(); B.nor.push(v.x * sx, v.y, v.z);
    B.col.push(c.r, c.g, c.b); B.fx.push(mat[1], mat[2], mat[3], mat[4]); B.sel.push(B.pick); B.bones.push(B.bone);
  }
  const flip = (m.determinant() < 0) !== B.mirror;
  for (let i = 0; i < I.length; i += 3) B.idx.push(base + I[i], base + I[i + (flip ? 2 : 1)], base + I[i + (flip ? 1 : 2)]);
  B.count += P.length / 3;
}
const supK = (c, s, n) => (n === 2 ? 1 : Math.pow(Math.pow(Math.abs(c), n) + Math.pow(Math.abs(s), n), -1 / n));

/** Surface of revolution around y. prof = [[r, y, crease?], ...]; the outside is on the right of the direction of
 *  travel (list upward profiles bottom to top). o: seg, min, sx, sz, n (superellipse exponent), a0, a1 (arc), flat. */
function lathe(B, mat, prof, o, xf) {
  o = o || {};
  const seg = Math.max(o.min || 4, Math.round((o.seg || 12) * (B.hi ? 1 : 0.58)));
  const sx = o.sx || 1, sz = o.sz || 1, n = o.n || 2, a0 = o.a0 || 0, a1 = o.a1 === undefined ? Math.PI * 2 : o.a1;
  const P = [], N = [], I = [], dir = [];
  for (let j = 0; j < prof.length - 1; j++) {
    const dr = prof[j + 1][0] - prof[j][0], dy = prof[j + 1][1] - prof[j][1], l = Math.hypot(dr, dy) || 1;
    dir.push([dr / l, dy / l]);
  }
  const tangent = (j, band) => {
    if (prof[j][2] || j === 0 || j === prof.length - 1) return dir[band];
    const a = dir[j - 1], b = dir[j], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  const vert = (p, t, phi, phiN) => {
    const c = Math.cos(phi), s = Math.sin(phi), k = supK(c, s, n);
    P.push(p[0] * k * c * sx, p[1], p[0] * k * s * sz);
    const e = 0.02, cA = Math.cos(phiN + e), sA = Math.sin(phiN + e), cB = Math.cos(phiN - e), sB = Math.sin(phiN - e);
    const kA = supK(cA, sA, n), kB = supK(cB, sB, n), cN = Math.cos(phiN), sN = Math.sin(phiN), kN = supK(cN, sN, n);
    const px = (kA * cA - kB * cB) * sx, pz = (kA * sA - kB * sB) * sz;
    const tx = t[0] * kN * cN * sx, ty = t[1], tz = t[0] * kN * sN * sz;
    let nx = ty * pz, ny = tz * px - tx * pz, nz = -ty * px;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) { nx = 0; ny = t[0] < 0 ? 1 : -1; nz = 0; } else { nx /= l; ny /= l; nz /= l; }
    N.push(nx, ny, nz);
  };
  for (let j = 0; j < prof.length - 1; j++) {
    const A = prof[j], C = prof[j + 1];
    if (A[0] <= 1e-6 && C[0] <= 1e-6) continue;
    const tA = tangent(j, j), tC = tangent(j + 1, j);
    if (o.flat) {
      for (let i = 0; i < seg; i++) {
        const p0 = a0 + (a1 - a0) * i / seg, p1 = a0 + (a1 - a0) * (i + 1) / seg, pm = (p0 + p1) / 2, b = P.length / 3;
        vert(A, tA, p0, pm); vert(A, tA, p1, pm); vert(C, tC, p0, pm); vert(C, tC, p1, pm);
        if (A[0] > 1e-6) I.push(b, b + 2, b + 1);
        if (C[0] > 1e-6) I.push(b + 1, b + 2, b + 3);
      }
      continue;
    }
    const base = P.length / 3;
    for (let i = 0; i <= seg; i++) { const phi = a0 + (a1 - a0) * i / seg; vert(A, tA, phi, phi); }
    for (let i = 0; i <= seg; i++) { const phi = a0 + (a1 - a0) * i / seg; vert(C, tC, phi, phi); }
    for (let i = 0; i < seg; i++) {
      const p = base + i, q = base + seg + 1 + i;
      if (A[0] > 1e-6) I.push(p, q, p + 1);
      if (C[0] > 1e-6) I.push(p + 1, q, q + 1);
    }
  }
  commit(B, mat, P, N, I, xf);
}
function ball(B, mat, r, x, y, z, o) {
  const bands = B.hi ? 6 : 4, prof = [];
  for (let k = 0; k <= bands; k++) { const t = -Math.PI / 2 + Math.PI * k / bands; prof.push([Math.max(0, r * Math.cos(t)), r * Math.sin(t)]); }
  prof[0][0] = 0; prof[bands][0] = 0;
  lathe(B, mat, prof, Object.assign({ seg: 10 }, o), [x, y, z]);
}
/** Closed cylinder / cone from a to b. */
function tube(B, mat, r0, r1, a, b, seg) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  const m = new THREE.Matrix4().compose(new THREE.Vector3(a[0], a[1], a[2]), q, new THREE.Vector3(1, 1, 1));
  lathe(B, mat, [[0, 0, 1], [r0, 0, 1], [r1, len, 1], [0, len, 1]], { seg: seg || 8, min: 3 }, m);
}
/** Hexahedron from 8 corners (index bit0 = +x, bit1 = +y, bit2 = +z) with every edge chamfered by ch. */
function hexa(B, mat, C, ch, xf) {
  const c = B.hi ? (ch || 0) : 0, P = [], N = [], I = [];
  const cen = [0, 0, 0];
  for (const p of C) { cen[0] += p[0] / 8; cen[1] += p[1] / 8; cen[2] += p[2] / 8; }
  const face = (vs) => {
    const a = vs[0], b = vs[1], d = vs[2];
    let nx = (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]);
    let ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
    let nz = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return;
    nx /= l; ny /= l; nz /= l;
    const out = nx * (a[0] - cen[0]) + ny * (a[1] - cen[1]) + nz * (a[2] - cen[2]) >= 0;
    if (!out) { nx = -nx; ny = -ny; nz = -nz; }
    const base = P.length / 3;
    for (const v of vs) { P.push(v[0], v[1], v[2]); N.push(nx, ny, nz); }
    for (let i = 1; i < vs.length - 1; i++) { if (out) I.push(base, base + i, base + i + 1); else I.push(base, base + i + 1, base + i); }
  };
  if (c <= 0) {
    for (let a = 0; a < 3; a++) for (let s = 0; s < 2; s++) {
      const b = (a + 1) % 3, d = (a + 2) % 3, k = (i, j) => C[(s << a) | (i << b) | (j << d)];
      face([k(0, 0), k(1, 0), k(1, 1), k(0, 1)]);
    }
  } else {
    const V = [];
    for (let k = 0; k < 8; k++) {
      const e = [0, 1, 2].map((a) => {
        const o = C[k ^ (1 << a)], dx = o[0] - C[k][0], dy = o[1] - C[k][1], dz = o[2] - C[k][2], l = Math.hypot(dx, dy, dz) || 1;
        const cc = Math.min(c, l * 0.45);
        return [dx / l * cc, dy / l * cc, dz / l * cc];
      });
      V.push([0, 1, 2].map((a) => { const b = (a + 1) % 3, d = (a + 2) % 3; return [C[k][0] + e[b][0] + e[d][0], C[k][1] + e[b][1] + e[d][1], C[k][2] + e[b][2] + e[d][2]]; }));
    }
    for (let a = 0; a < 3; a++) for (let s = 0; s < 2; s++) {
      const b = (a + 1) % 3, d = (a + 2) % 3, k = (i, j) => V[(s << a) | (i << b) | (j << d)][a];
      face([k(0, 0), k(1, 0), k(1, 1), k(0, 1)]);
    }
    for (let b = 0; b < 3; b++) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const a = (b + 1) % 3, d = (b + 2) % 3, k0 = (i << a) | (j << d), k1 = k0 | (1 << b);
      face([V[k0][a], V[k1][a], V[k1][d], V[k0][d]]);
    }
    for (let k = 0; k < 8; k++) face([V[k][0], V[k][1], V[k][2]]);
  }
  commit(B, mat, P, N, I, xf);
}
/** Tapered block: bottom rectangle b = [x0, x1, z0, z1] at y0, top rectangle t at y1. */
function slab(B, mat, y0, b, y1, t, ch, xf) {
  hexa(B, mat, [[b[0], y0, b[2]], [b[1], y0, b[2]], [t[0], y1, t[2]], [t[1], y1, t[2]], [b[0], y0, b[3]], [b[1], y0, b[3]], [t[0], y1, t[3]], [t[1], y1, t[3]]], ch, xf);
}
/** Extruded outline (pts in the local xy plane, extruded along z, centred) with bevelled faces. */
function prism(B, mat, pts, depth, bevel, xf) {
  const bv = B.hi ? bevel || 0 : 0, d = depth - 2 * bv;
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelOffset: -bv, bevelSegments: 1, steps: 1, curveSegments: 1 });
  g.translate(0, 0, -d / 2);
  const P = g.attributes.position.array, N = g.attributes.normal.array, I = [];
  for (let i = 0; i < P.length / 3; i++) I.push(i);
  commit(B, mat, P, N, I, xf);
  g.dispose();
}
/** rigid = a plain mesh without bones (the upgrade canister). */
function finish(B, rigid) {
  const g = new THREE.BufferGeometry(), n = B.count;
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  g.setAttribute('aFx', new THREE.Float32BufferAttribute(B.fx, 4));
  g.setAttribute('aSel', new THREE.Float32BufferAttribute(B.sel, 1));
  if (!rigid) {
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { si[i * 4] = B.bones[i]; sw[i * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  }
  g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(B.idx, 1) : new THREE.Uint16BufferAttribute(B.idx, 1));
  g.boundingSphere = rigid ? new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0.6) : new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.5);   // covers every pose, incl. the collapse
  g.userData.tris = B.idx.length / 3;
  return g;
}
/** Run fn for the right side, then mirrored for the left. fn(boneOffset): 0 = right bones, -2 / -3 = left. */
function bothSides(B, fn) {
  B.mirror = false; fn(1);
  B.mirror = true; fn(-1);
  B.mirror = false;
}

// materials: [colour (sRGB hex), accent 0..1, glow 0..1, roughness, metalness]
const DM = {
  arm: [0x77818e, 0, 0, 0.42, 0.42], arm2: [0x3d444d, 0, 0, 0.5, 0.45], frame: [0x1b1d21, 0, 0, 0.6, 0.4],
  rub: [0x0c0d0e, 0, 0, 0.92, 0], steel: [0xb4bcc5, 0, 0, 0.28, 0.9], acc: [0x77818e, 1, 0, 0.5, 0.2],
  glow: [0x040506, 0, 1, 0.16, 0], white: [0xe2e6dc, 0, 0, 0.62, 0], gun: [0x23262b, 0, 0, 0.46, 0.5],
};
// drone finishes (SPEC 13.21): dark metal and composite that take the room's light; the tint only on thin bands
const XM = {
  plate: [0x76808b, 0, 0, 0.4, 0.34], plate2: [0x4a525b, 0, 0, 0.46, 0.34], comp: [0x25282d, 0, 0, 0.74, 0.12], dark: [0x131518, 0, 0, 0.62, 0.3],
  steel: [0xb1b9c2, 0, 0, 0.26, 0.9], band: [0x76808b, 0.92, 0, 0.5, 0.2], glow: [0x040506, 0, 1, 0.16, 0], mark: [0xdfe3da, 0, 0, 0.6, 0],
};
const OM = {
  cloth: [0x444a50, 0.07, 0, 0.92, 0], cloth2: [0x363b40, 0.05, 0, 0.94, 0], vest: [0x202326, 0, 0, 0.84, 0.04],
  pouch: [0x2d3134, 0, 0, 0.9, 0], helm: [0x4a5259, 0.05, 0, 0.5, 0.1], mask: [0x17191c, 0, 0, 0.85, 0],
  boot: [0x121314, 0, 0, 0.72, 0.04], pad: [0x1b1e21, 0, 0, 0.66, 0.1], patch: [0x444a50, 1, 0, 0.7, 0],
};

// ---------------------------------------------------------------------------------------------- blasters
// Blaster finish (SPEC 12): accent -1 / -2 / -3 marks the receiver, the handguard and the magazine, which the shader
// paints with the carrier's finish colours (body, second tone, accent). Drones carry the plain service colours.
const GM = { body: [0xffffff, -1, 0, 0.46, 0.5], second: [0xffffff, -2, 0, 0.5, 0.45], mag: [0xffffff, -3, 0, 0.5, 0.3] };
const GUN_PLAIN = [0x23262b, 0x3d444d, 0x3d444d];
const FINISH = new Map();
/** Linear colours of a finish as [body, second tone, accent] plus its style; unknown ids give the stock finish. */
function finishOf(id) {
  let f = FINISH.get(id);
  if (f) return f;
  const s = SKINS.find((k) => k.id === id) || SKINS[0], lin = (h) => new THREE.Color(h).convertSRGBToLinear();
  const body = lin(s.body), second = s.alt === undefined ? lin(s.body).multiplyScalar(1.7).lerp(lin(0x808890), 0.12) : lin(s.alt);
  const lum = 0.2126 * body.r + 0.7152 * body.g + 0.0722 * body.b;
  if (lum < 0.02) body.multiplyScalar(Math.min(2.2, 0.02 / Math.max(lum, 0.004)));     // the darkest bodies still read at dusk
  f = { body, second, accent: lin(s.accent), style: s.style, lit: s.style === 'glow' ? 1.3 : s.style === 'flow' ? 0.8 : s.style === 'holo' ? 0.35 : 0 };
  FINISH.set(id, f);
  return f;
}
function buildGuns(B) {
  const at = [GUN_X, GUN_Y, GUN_Z, 0, 0, 0, GUN_W, GUN_H, 1];                    // slabs: x across, y up, z along
  const side = [GUN_X, GUN_Y, GUN_Z, 0, Math.PI / 2, 0, 1, GUN_H, GUN_W];        // outlines: x forward, y up
  const fwd = (y) => [GUN_X, GUN_Y + (y === undefined ? 0.03 : y) * GUN_H, GUN_Z, -Math.PI / 2, 0, 0, 1.2, 1, 1.2];   // lathe axis = barrel
  const G = GM.body, H = GM.second, M = GM.mag, strip = (y0, y1, z0, z1, hw) => { slab(B, DM.glow, y0, [hw, hw + 0.003, z0, z1], y1, [hw, hw + 0.003, z0, z1], 0, at); slab(B, DM.glow, y0, [-hw - 0.003, -hw, z0, z1], y1, [-hw - 0.003, -hw, z0, z1], 0, at); };
  B.bone = GUN;
  B.pick = 0;   // shared core: receiver, grip, rail
  prism(B, G, [[-0.1, 0.07], [0.13, 0.07], [0.15, 0.055], [0.15, -0.015], [0.12, -0.035], [-0.03, -0.035], [-0.06, -0.02], [-0.1, -0.02]], 0.05, 0.008, side);
  slab(B, DM.rub, -0.135, [-0.017, 0.017, 0.065, 0.108], -0.02, [-0.019, 0.019, 0.035, 0.088], 0.008, at);
  slab(B, DM.frame, 0.068, [-0.011, 0.011, -0.12, 0.08], 0.082, [-0.011, 0.011, -0.12, 0.08], 0.003, at);

  B.pick = 1;   // pulse rifle
  prism(B, G, [[-0.27, 0.06], [-0.1, 0.06], [-0.1, -0.02], [-0.14, -0.02], [-0.22, -0.055], [-0.27, -0.055]], 0.04, 0.007, side);
  prism(B, H, [[0.15, 0.06], [0.33, 0.06], [0.345, 0.045], [0.345, 0], [0.33, -0.018], [0.15, -0.018]], 0.046, 0.007, side);
  lathe(B, DM.steel, [[0, 0.3, 1], [0.012, 0.3, 1], [0.012, 0.42, 1], [0.02, 0.42, 1], [0.02, 0.465, 1], [0, 0.465, 1]], { seg: 8, min: 5 }, fwd());
  slab(B, M, -0.135, [-0.016, 0.016, -0.085, -0.03], -0.03, [-0.018, 0.018, -0.075, -0.015], 0.006, at);
  strip(-0.115, -0.05, -0.072, -0.04, 0.0175);
  strip(0.012, 0.03, -0.31, -0.17, 0.0245);
  slab(B, DM.frame, 0.082, [-0.012, 0.012, -0.06, 0], 0.108, [-0.012, 0.012, -0.05, -0.005], 0.004, at);

  B.pick = 2;   // scatter
  prism(B, G, [[-0.2, 0.055], [-0.1, 0.06], [-0.1, -0.02], [-0.16, -0.045], [-0.2, -0.035]], 0.04, 0.007, side);
  prism(B, H, [[0.15, 0.072], [0.36, 0.072], [0.36, 0.002], [0.15, 0.002]], 0.06, 0.009, side);
  lathe(B, DM.steel, [[0, 0.34, 1], [0.025, 0.34, 1], [0.025, 0.405, 1], [0.017, 0.405, 1], [0.017, 0.38, 1], [0, 0.38, 1]], { seg: 8, min: 5 }, fwd(0.037));
  slab(B, DM.rub, -0.05, [-0.027, 0.027, -0.3, -0.18], 0.002, [-0.027, 0.027, -0.3, -0.18], 0.008, at);
  strip(0.022, 0.04, -0.33, -0.19, 0.03);

  B.pick = 3;   // longshot
  prism(B, G, [[-0.31, 0.065], [-0.1, 0.06], [-0.1, -0.02], [-0.16, -0.025], [-0.24, -0.07], [-0.31, -0.07]], 0.04, 0.007, side);
  prism(B, H, [[0.15, 0.055], [0.38, 0.05], [0.38, 0], [0.15, -0.015]], 0.042, 0.007, side);
  lathe(B, DM.steel, [[0, 0.36, 1], [0.011, 0.36, 1], [0.011, 0.64, 1], [0.019, 0.64, 1], [0.019, 0.69, 1], [0, 0.69, 1]], { seg: 8, min: 5 }, fwd());
  lathe(B, DM.frame, [[0, -0.09, 1], [0.026, -0.09, 1], [0.026, -0.05], [0.019, -0.03], [0.019, 0.08], [0.028, 0.11], [0.028, 0.15, 1], [0, 0.15, 1]], { seg: 8, min: 5 }, fwd(0.118));
  lathe(B, DM.glow, [[0, 0.151, 1], [0.022, 0.151, 1], [0, 0.153, 1]], { seg: 8, min: 5 }, fwd(0.118));
  slab(B, DM.frame, 0.08, [-0.008, 0.008, -0.1, -0.07], 0.1, [-0.008, 0.008, -0.1, -0.07], 0, at);
  slab(B, DM.frame, 0.08, [-0.008, 0.008, 0.02, 0.05], 0.1, [-0.008, 0.008, 0.02, 0.05], 0, at);
  slab(B, M, -0.1, [-0.015, 0.015, -0.075, -0.03], -0.03, [-0.016, 0.016, -0.07, -0.02], 0.006, at);
  strip(-0.085, -0.045, -0.066, -0.04, 0.016);

  B.pick = 4;   // volt
  prism(B, G, [[-0.17, 0.06], [-0.1, 0.06], [-0.1, -0.02], [-0.17, -0.02]], 0.036, 0.007, side);
  prism(B, H, [[0.15, 0.066], [0.26, 0.066], [0.272, 0.05], [0.272, -0.02], [0.15, -0.026]], 0.052, 0.008, side);
  lathe(B, DM.steel, [[0, 0.26, 1], [0.013, 0.26, 1], [0.013, 0.345, 1], [0, 0.345, 1]], { seg: 8, min: 5 }, fwd());
  lathe(B, DM.glow, [[0.013, 0.282, 1], [0.025, 0.282, 1], [0.025, 0.294, 1], [0.013, 0.294, 1]], { seg: 8, min: 5 }, fwd());
  lathe(B, DM.glow, [[0.013, 0.312, 1], [0.025, 0.312, 1], [0.025, 0.324, 1], [0.013, 0.324, 1]], { seg: 8, min: 5 }, fwd());
  slab(B, M, -0.2, [-0.014, 0.014, -0.078, -0.036], -0.03, [-0.016, 0.016, -0.07, -0.02], 0.006, at);
  strip(-0.17, -0.06, -0.066, -0.044, 0.0155);
  B.pick = 0;
}

// ---------------------------------------------------------------------------------------------- combat drone
/** Our own machine (SPEC 13.21): a hovering sentinel that fills the host's hit volumes (const.js: the body cylinder up
 *  to BODY_H at BODY_R, the head sphere at HEAD_Y). From the top: sensor head with one wide visor under a brow, an
 *  armoured hull with a split glacis and the prism core, the emitter on its gimbal between the plates, two lift pods on
 *  shoulder pylons, a power pack with heat fins on the back, and a gimballed thruster column with four stabilisers.
 *  It faces -z. boss = the heavier trim (selector 14) and the five accents (selectors 31-35) are built as well. */
function buildDrone(B, boss) {
  const { plate, plate2, comp, dark, steel, band, glow, mark } = XM;
  const hi = B.hi;
  const fwd = (x, y, z) => [x, y, z, -Math.PI / 2, 0, 0];                     // lathe axis = straight ahead
  const sideXf = (x) => [x, 0, 0, 0, Math.PI / 2, 0];                            // outline: x forward, y up; thickness across

  // ----- hull: frame, split glacis, flanks, yoke, pylons, socket for the thruster column
  B.bone = D_HULL; B.pick = 0;
  slab(B, comp, 0.93, [-0.095, 0.095, -0.1, 0.12], 1.41, [-0.185, 0.185, -0.125, 0.14], 0.02);
  const glacis = [0, 1.2, -0.146, 0.1, 0, 0];                                   // outline: x across, y up; leaning back
  bothSides(B, () => {
    prism(B, plate, [[0.028, 0.215], [0.195, 0.215], [0.238, 0.14], [0.165, -0.085], [0.075, -0.215], [0.028, -0.18], [0.028, -0.105], [0.092, -0.075], [0.092, 0.04], [0.028, 0.075]], 0.032, 0.007, glacis);
    slab(B, plate2, 0.99, [0.105, 0.14, -0.085, 0.1], 1.37, [0.2, 0.238, -0.105, 0.13], 0.012);
    slab(B, plate2, 1.235, [0.2, 0.262, -0.035, 0.095], 1.335, [0.2, 0.262, -0.02, 0.08], 0.01);
    prism(B, band, [[0.105, 0.2], [0.185, 0.2], [0.214, 0.15], [0.2, 0.15], [0.178, 0.186], [0.105, 0.186]], 0.036, 0, glacis);
    if (hi) {
      prism(B, dark, [[0.105, -0.04], [0.2, 0.06], [0.2, 0.072], [0.105, -0.028]], 0.035, 0, glacis);
      slab(B, dark, 1.06, [0.139, 0.151, -0.05, 0.07], 1.085, [0.146, 0.158, -0.05, 0.07], 0);
      slab(B, dark, 1.12, [0.156, 0.168, -0.055, 0.075], 1.145, [0.163, 0.175, -0.055, 0.075], 0);
      slab(B, dark, 1.18, [0.173, 0.185, -0.06, 0.08], 1.205, [0.18, 0.192, -0.06, 0.08], 0);
    }
  });
  slab(B, plate, 1.375, [-0.238, 0.238, -0.118, 0.155], 1.455, [-0.19, 0.19, -0.085, 0.125], 0.018);
  lathe(B, dark, [[0.105, 1.44, 1], [0.105, 1.475, 1], [0.082, 1.5, 1], [0, 1.5, 1]], { seg: 10, min: 6 });
  lathe(B, dark, [[0.062, 0.865, 1], [0.108, 0.885, 1], [0.118, 0.945, 1]], { seg: 10, min: 6 });
  lathe(B, band, [[0.1085, 0.887, 1], [0.1225, 0.9, 1], [0.1245, 0.925, 1], [0.1195, 0.946, 1]], { seg: 10, min: 6 });
  // the prism core: a lit triangle low on the centreline, behind a dark bezel
  prism(B, dark, [[-0.062, 0.05], [0.062, 0.05], [0, -0.066]], 0.02, 0.004, [0, 1.035, -0.112, 0.16, 0, 0]);
  prism(B, glow, [[-0.04, 0.036], [0.04, 0.036], [0, -0.04]], 0.026, 0, [0, 1.035, -0.112, 0.16, 0, 0]);
  // emitter mount: a collar between the glacis plates
  lathe(B, dark, [[0.088, 0, 1], [0.088, 0.05, 1], [0.07, 0.066, 1]], { seg: 10, min: 6 }, fwd(0, EMIT_Y, EMIT_Z + 0.075));

  // fine detail: waist guards front and back, bolts and a seam on each plate, cable runs to the pods, small white marks
  slab(B, plate, 0.925, [-0.07, 0.07, -0.125, -0.1], 1.0, [-0.1, 0.1, -0.142, -0.11], 0.008);
  slab(B, plate2, 0.925, [-0.08, 0.08, 0.105, 0.13], 1.01, [-0.11, 0.11, 0.115, 0.145], 0.008);
  bothSides(B, () => {
    slab(B, mark, 1.385, [0.196, 0.226, -0.1215, -0.1195], 1.395, [0.192, 0.222, -0.1175, -0.1155], 0);
    if (hi) {
      for (const [bx, by] of [[0.06, 0.185], [0.2, 0.125], [0.148, -0.06], [0.07, -0.165]]) lathe(B, steel, [[0.009, 0, 1], [0.009, 0.004, 1], [0, 0.004, 1]], { seg: 6, min: 6, flat: true }, [bx, 1.2 + by * 0.995, -0.1635 + by * 0.1, -Math.PI / 2 + 0.1, 0, 0]);
      prism(B, dark, [[0.105, 0.08], [0.21, 0.118], [0.212, 0.108], [0.105, 0.07]], 0.035, 0, glacis);
      tube(B, dark, 0.013, 0.013, [0.13, 1.33, 0.2], [0.262, 1.3, 0.09], 5);
      slab(B, dark, 1.4, [0.1, 0.18, -0.02, 0.06], 1.4605, [0.1, 0.18, -0.02, 0.06], 0);
    }
  });

  // ----- power pack on the back: heat fins, two exhausts, one status light (this is how the back differs from the front)
  slab(B, plate2, 1.0, [-0.125, 0.125, 0.12, 0.245], 1.4, [-0.15, 0.15, 0.13, 0.268], 0.02);
  bothSides(B, () => {
    lathe(B, dark, [[0.034, 0, 1], [0.04, 0.03, 1], [0.03, 0.03, 1], [0.022, 0.006, 1]], { seg: 8, min: 5 }, [0.072, 1.075, 0.25, Math.PI / 2, 0, 0]);
    if (hi) slab(B, steel, 1.02, [0.128, 0.137, 0.15, 0.235], 1.36, [0.152, 0.161, 0.158, 0.255], 0);
  });
  for (let i = 0; i < (hi ? 4 : 2); i++) { const y = 1.15 + i * (hi ? 0.052 : 0.1); slab(B, dark, y, [-0.1, 0.1, 0.25, 0.283], y + 0.022, [-0.102, 0.102, 0.252, 0.285], 0); }
  slab(B, glow, 1.352, [-0.03, 0.03, 0.262, 0.274], 1.372, [-0.03, 0.03, 0.264, 0.276], 0);

  // ----- level marks: one white chevron on the right glacis plate per level (selectors 11-13 add up)
  const chev = (cy) => [[0.1, cy + 0.014], [0.14, cy - 0.006], [0.18, cy + 0.014], [0.18, cy + 0.002], [0.14, cy - 0.018], [0.1, cy + 0.002]];
  B.mirror = true;                                                              // its right, the left of whoever faces it
  for (let i = 0; i < 3; i++) { B.pick = 11 + i; prism(B, mark, chev(0.118 - i * 0.03), 0.037, 0, glacis); }
  B.mirror = false;
  B.pick = 12;                                                                  // level 2 up: tint bands on the flanks
  bothSides(B, () => slab(B, band, 1.0, [0.141, 0.149, -0.03, 0.05], 1.1, [0.166, 0.174, -0.035, 0.055], 0));
  B.pick = 13;                                                                  // level 3: a dorsal blade on the power pack
  prism(B, plate, [[-0.13, 1.4], [-0.27, 1.4], [-0.295, 1.5], [-0.25, 1.585], [-0.2, 1.46]], 0.022, 0.005, sideXf(0));
  prism(B, band, [[-0.262, 1.44], [-0.288, 1.5], [-0.255, 1.565], [-0.24, 1.5]], 0.026, 0, sideXf(0));
  B.pick = 0;

  // ----- sensor head: a faceted cowl; the brow juts over one wide visor slit, a jaw guard under it, ear sensors, a crest
  B.bone = D_HEAD;
  slab(B, comp, 1.5, [-0.1, 0.1, -0.12, 0.125], 1.78, [-0.09, 0.09, -0.09, 0.115], 0.012);
  slab(B, plate, 1.672, [-0.15, 0.15, -0.18, 0.145], 1.792, [-0.098, 0.098, -0.07, 0.125], 0.02);
  slab(B, plate, 1.49, [-0.092, 0.092, -0.1, 0.108], 1.603, [-0.145, 0.145, -0.168, 0.14], 0.016);
  slab(B, glow, 1.6, [-0.134, 0.134, -0.157, -0.05], 1.675, [-0.134, 0.134, -0.157, -0.05], 0);
  slab(B, plate2, 1.598, [-0.141, 0.141, -0.052, 0.14], 1.677, [-0.141, 0.141, -0.052, 0.14], 0.008);
  slab(B, dark, 1.6, [-0.012, 0.012, -0.164, -0.15], 1.675, [-0.012, 0.012, -0.164, -0.15], 0);      // the post that splits the slit
  bothSides(B, () => {
    lathe(B, dark, [[0, 0, 1], [0.046, 0, 1], [0.04, 0.034, 1], [0, 0.034, 1]], { seg: 8, min: 5 }, [0.139, 1.638, 0.045, 0, 0, -Math.PI / 2]);
    slab(B, mark, 1.742, [0.068, 0.084, -0.137, -0.131], 1.752, [0.066, 0.082, -0.128, -0.122], 0);
    if (hi) {
      lathe(B, glow, [[0.02, 0.0345, 1], [0, 0.0345, 1]], { seg: 6, min: 5 }, [0.139, 1.638, 0.045, 0, 0, -Math.PI / 2]);
      slab(B, dark, 1.69, [0.147, 0.152, -0.03, 0.1], 1.7, [0.139, 0.144, -0.03, 0.1], 0);
      slab(B, dark, 1.53, [0.11, 0.116, -0.06, 0.09], 1.54, [0.115, 0.121, -0.06, 0.09], 0);
    }
  });
  prism(B, plate2, [[0.05, 1.782], [-0.1, 1.8], [-0.17, 1.735], [-0.176, 1.61], [-0.138, 1.565], [-0.132, 1.7], [-0.07, 1.77]], 0.03, 0.006, sideXf(0));
  if (hi) {
    lathe(B, steel, [[0.024, 0, 1], [0.024, 0.016, 1], [0.016, 0.016, 1]], { seg: 8 }, fwd(-0.092, 1.546, -0.136));
    lathe(B, glow, [[0.016, 0.013, 1], [0, 0.013, 1]], { seg: 8 }, fwd(-0.092, 1.546, -0.136));
    slab(B, dark, 1.72, [-0.05, 0.05, -0.136, -0.13], 1.728, [-0.048, 0.048, -0.128, -0.122], 0);
  }

  // ----- emitter on its gimbal; one front end per blaster (selectors 1-4)
  B.bone = D_GUN;
  const em = fwd(0, EMIT_Y, EMIT_Z), box = (sx) => ({ seg: 8, min: 4, n: 5, sx: sx || 1 });
  ball(B, steel, 0.064, 0, EMIT_Y, EMIT_Z);
  B.pick = 1;   // pulse: one rail in a square shroud
  lathe(B, plate2, [[0, 0.035, 1], [0.05, 0.035, 1], [0.052, 0.19, 1], [0.036, 0.235, 1], [0, 0.235, 1]], box(), em);
  lathe(B, steel, [[0.017, 0.235, 1], [0.017, 0.41, 1], [0.026, 0.41, 1], [0.026, 0.47, 1], [0.012, 0.47, 1]], { seg: 8, min: 5 }, em);
  lathe(B, glow, [[0.012, 0.468, 1], [0, 0.468, 1]], { seg: 8, min: 5 }, em);
  bothSides(B, () => slab(B, glow, EMIT_Y - 0.008, [0.052, 0.0545, EMIT_Z - 0.17, EMIT_Z - 0.07], EMIT_Y + 0.008, [0.052, 0.0545, EMIT_Z - 0.17, EMIT_Z - 0.07], 0));
  slab(B, dark, EMIT_Y + 0.05, [-0.02, 0.02, EMIT_Z - 0.2, EMIT_Z - 0.06], EMIT_Y + 0.064, [-0.014, 0.014, EMIT_Z - 0.19, EMIT_Z - 0.07], 0.004);
  B.pick = 2;   // scatter: a wide block with three bores
  lathe(B, plate2, [[0, 0.035, 1], [0.05, 0.035, 1], [0.056, 0.3, 1], [0, 0.3, 1]], box(1.55), em);
  for (const x of [-0.052, 0, 0.052]) {
    lathe(B, steel, [[0.02, 0.3, 1], [0.02, 0.375, 1], [0.012, 0.375, 1]], { seg: 6, min: 5 }, fwd(x, EMIT_Y, EMIT_Z));
    lathe(B, glow, [[0.012, 0.372, 1], [0, 0.372, 1]], { seg: 6, min: 5 }, fwd(x, EMIT_Y, EMIT_Z));
  }
  slab(B, glow, EMIT_Y + 0.055, [-0.05, 0.05, EMIT_Z - 0.26, EMIT_Z - 0.24], EMIT_Y + 0.0585, [-0.05, 0.05, EMIT_Z - 0.26, EMIT_Z - 0.24], 0);
  B.pick = 3;   // longshot: a long lance with a lens on top
  lathe(B, plate2, [[0, 0.035, 1], [0.044, 0.035, 1], [0.044, 0.2, 1], [0.03, 0.26, 1], [0, 0.26, 1]], box(), em);
  lathe(B, steel, [[0.013, 0.26, 1], [0.013, 0.63, 1], [0.021, 0.63, 1], [0.021, 0.68, 1], [0.009, 0.68, 1]], { seg: 8, min: 5 }, em);
  lathe(B, glow, [[0.009, 0.678, 1], [0, 0.678, 1]], { seg: 6, min: 5 }, em);
  lathe(B, glow, [[0.0135, 0.36, 1], [0.022, 0.365, 1], [0.022, 0.385, 1], [0.0135, 0.39, 1]], { seg: 8, min: 5 }, em);
  lathe(B, glow, [[0.0135, 0.48, 1], [0.022, 0.485, 1], [0.022, 0.505, 1], [0.0135, 0.51, 1]], { seg: 8, min: 5 }, em);
  lathe(B, dark, [[0, 0.06, 1], [0.024, 0.06, 1], [0.024, 0.17, 1], [0.019, 0.17, 1]], { seg: 8, min: 5 }, fwd(0, EMIT_Y + 0.066, EMIT_Z));
  lathe(B, glow, [[0.019, 0.168, 1], [0, 0.168, 1]], { seg: 8, min: 5 }, fwd(0, EMIT_Y + 0.066, EMIT_Z));
  B.pick = 4;   // volt: two prongs with a coil between them
  lathe(B, plate2, [[0, 0.035, 1], [0.05, 0.035, 1], [0.05, 0.2, 1], [0, 0.2, 1]], box(1.2), em);
  bothSides(B, () => slab(B, steel, EMIT_Y - 0.014, [0.036, 0.056, EMIT_Z - 0.39, EMIT_Z - 0.2], EMIT_Y + 0.014, [0.036, 0.056, EMIT_Z - 0.37, EMIT_Z - 0.2], 0.004));
  lathe(B, glow, [[0, 0.2, 1], [0.022, 0.2, 1], [0.022, 0.23, 1], [0.03, 0.245, 1], [0.03, 0.275, 1], [0.014, 0.3, 1], [0, 0.3, 1]], { seg: 8, min: 5 }, em);
  B.pick = 0;

  // ----- lift pods: ducted nacelles on the pylons, an intake on top and a lit nozzle underneath
  bothSides(B, (s) => {
    B.bone = s > 0 ? D_PODR : D_PODL;
    const at = [POD_X, 0, POD_Z], o = { seg: 12, min: 7 };
    lathe(B, plate, [[0.048, 1.118, 1], [0.064, 1.13, 1], [0.088, 1.16], [0.096, 1.23, 1], [0.096, 1.335, 1], [0.08, 1.388, 1], [0.066, 1.378, 1], [0.062, 1.33, 1], [0, 1.33, 1]], o, at);
    lathe(B, band, [[0.0965, 1.262, 1], [0.1, 1.266, 1], [0.1, 1.286, 1], [0.0965, 1.29, 1]], o, at);
    lathe(B, glow, [[0.03, 1.088, 1], [0.05, 1.122, 1]], { seg: 10, min: 6 }, at);
    lathe(B, glow, [[0, 1.089, 1], [0.03, 1.089, 1]], { seg: 10, min: 6 }, at);
    if (hi) {
      lathe(B, dark, [[0.024, 1.332, 1], [0.024, 1.372, 1], [0, 1.38, 1]], { seg: 8 }, at);
      for (let i = 0; i < 3; i++) slab(B, dark, 1.34, [0.02, 0.066, -0.005, 0.005], 1.362, [0.02, 0.066, -0.005, 0.005], 0, [POD_X, 0, POD_Z, 0, i * 2.094 + 0.5, 0]);
      for (let i = 0; i < 3; i++) slab(B, dark, 1.168 + i * 0.026, [0.09, 0.0985, -0.034, 0.034], 1.18 + i * 0.026, [0.092, 0.0985, -0.034, 0.034], 0, [POD_X, 0, POD_Z, 0, -0.5, 0]);
      slab(B, mark, 1.31, [0.094, 0.098, -0.012, 0.012], 1.325, [0.094, 0.098, -0.012, 0.012], 0, [POD_X, 0, POD_Z, 0, 1.15, 0]);
    }
  });

  // ----- thruster column: a ball joint under the hull, a bell with a lit throat and rim, four stabilisers
  B.bone = D_COL;
  ball(B, steel, 0.072, 0, COL_Y, 0);
  lathe(B, plate2, [[0.058, 0.845, 1], [0.1, 0.805, 1], [0.127, 0.72, 1], [0.127, 0.68, 1], [0.108, 0.6, 1], [0.15, 0.525, 1], [0.192, 0.475, 1], [0.172, 0.475, 1], [0.1, 0.56, 1]], { seg: 14, min: 8 });
  lathe(B, glow, [[0, 0.558, 1], [0.1, 0.558, 1]], { seg: 12, min: 8 });
  lathe(B, glow, [[0.193, 0.478, 1], [0.198, 0.483, 1], [0.198, 0.5, 1], [0.193, 0.506, 1]], { seg: 14, min: 8 });
  lathe(B, glow, [[0.045, 0.405, 1], [0.105, 0.474, 1]], { seg: 10, min: 6 });
  lathe(B, band, [[0.1275, 0.682, 1], [0.132, 0.687, 1], [0.132, 0.713, 1], [0.1275, 0.718, 1]], { seg: 14, min: 8 });
  for (let i = 0; i < 4; i++) {
    const xf = [0, 0, 0, 0, Math.PI / 4 + i * Math.PI / 2, 0];
    prism(B, plate, [[0.1, 0.8], [0.215, 0.75], [0.305, 0.6], [0.318, 0.5], [0.27, 0.465], [0.215, 0.53], [0.135, 0.62], [0.11, 0.7]], 0.024, 0.005, xf);
    prism(B, mark, [[0.262, 0.6], [0.3, 0.548], [0.294, 0.53], [0.254, 0.585]], 0.027, 0, xf);
    if (hi) {
      slab(B, dark, 0.615, [0.1, 0.112, -0.022, 0.022], 0.665, [0.107, 0.119, -0.022, 0.022], 0, [0, 0, 0, 0, i * Math.PI / 2, 0]);
      prism(B, dark, [[0.15, 0.7], [0.2, 0.655], [0.19, 0.645], [0.14, 0.69]], 0.026, 0, xf);
    }
  }

  // ----- antenna on the power pack (a second one from level 3)
  B.bone = D_ANT;
  tube(B, dark, 0.012, 0.01, [ANT_X, ANT_Y, ANT_Z], [ANT_X, ANT_Y + 0.05, ANT_Z], 5);
  tube(B, steel, 0.0045, 0.003, [ANT_X, ANT_Y + 0.05, ANT_Z], [ANT_X, 1.9, ANT_Z + 0.05], 4);
  tube(B, glow, 0.008, 0.008, [ANT_X, 1.9, ANT_Z + 0.05], [ANT_X, 1.918, ANT_Z + 0.051], 4);
  B.pick = 13;
  tube(B, steel, 0.0045, 0.003, [-ANT_X, ANT_Y, ANT_Z], [-ANT_X, 1.76, ANT_Z + 0.04], 4);
  B.pick = 0;
  B.bone = D_HULL;
  if (boss) buildBossParts(B);
  B.pick = 0;
}
/** What only a boss wears (SPEC 13.7, 13.21): a heavier mantle and a reactor ring for all of them (selector 14), and
 *  one accent each (selectors 31-35 in BOSSES order) that changes the outline: Anvil a broad flat yoke with a horn,
 *  Mauler two claws reaching forward and down, Lancer a tall spire and a spear, Tempest a ring with prongs behind the
 *  head, Colossus tower shoulders and a tabard. */
function buildBossParts(B) {
  const { plate, plate2, dark, steel, band, glow } = XM;
  const sideXf = (x) => [x, 0, 0, 0, Math.PI / 2, 0];
  B.bone = D_HULL; B.pick = 14;
  bothSides(B, () => {
    slab(B, plate, 1.4, [0.13, 0.27, -0.13, 0.17], 1.5, [0.15, 0.25, -0.09, 0.13], 0.016);
    slab(B, band, 1.425, [0.18, 0.262, -0.136, -0.128], 1.452, [0.19, 0.256, -0.124, -0.116], 0);
    slab(B, plate2, 0.93, [0.08, 0.13, -0.135, -0.09], 1.02, [0.1, 0.165, -0.15, -0.1], 0.01);
  });
  const core = [0, 1.035, -0.128, -Math.PI / 2 + 0.16, 0, 0];
  lathe(B, steel, [[0.074, 0, 1], [0.094, 0, 1], [0.094, 0.022, 1], [0.074, 0.022, 1]], { seg: 6, min: 6, flat: true }, core);
  lathe(B, glow, [[0.095, 0.004, 1], [0.1, 0.008, 1], [0.1, 0.016, 1], [0.095, 0.02, 1]], { seg: 6, min: 6, flat: true }, core);

  B.pick = 31;   // Anvil: a broad flat yoke across the back of the shoulders, a horn on one end and a square heel on the other
  slab(B, plate, 1.44, [-0.4, 0.34, 0.03, 0.2], 1.57, [-0.46, 0.4, 0.01, 0.22], 0.02);
  slab(B, plate2, 1.33, [-0.2, 0.2, 0.06, 0.18], 1.44, [-0.3, 0.3, 0.04, 0.2], 0.014);
  prism(B, plate, [[0.38, 1.47], [0.62, 1.545], [0.4, 1.57]], 0.12, 0.012, [0, 0, 0.115, 0, 0, 0]);
  slab(B, band, 1.575, [-0.44, 0.38, 0.03, 0.045], 1.583, [-0.44, 0.38, 0.185, 0.2], 0);
  slab(B, glow, 1.485, [-0.3, 0.3, 0.004, 0.012], 1.51, [-0.3, 0.3, 0.004, 0.012], 0);

  B.pick = 32;   // Mauler: two claws from the shoulders, forward and down
  bothSides(B, () => {
    prism(B, plate, [[-0.02, 1.47], [0.2, 1.5], [0.4, 1.36], [0.47, 1.1], [0.4, 0.86], [0.37, 1.08], [0.3, 1.26], [0.14, 1.36], [-0.02, 1.36]], 0.05, 0.01, sideXf(0.33));
    prism(B, band, [[0.2, 1.5], [0.4, 1.36], [0.47, 1.1], [0.4, 0.86], [0.44, 1.1], [0.385, 1.335], [0.2, 1.47]], 0.058, 0, sideXf(0.33));
    prism(B, glow, [[0.14, 1.36], [0.3, 1.26], [0.37, 1.08], [0.345, 1.08], [0.285, 1.235], [0.14, 1.33]], 0.054, 0, sideXf(0.33));
  });

  B.pick = 33;   // Lancer: a tall spire on the back and a spear under the hull, far ahead
  prism(B, plate, [[-0.12, 1.4], [-0.25, 1.4], [-0.235, 1.75], [-0.2, 2.18], [-0.165, 1.75]], 0.04, 0.008, sideXf(0));
  prism(B, glow, [[-0.2, 1.62], [-0.213, 1.76], [-0.2, 2.06], [-0.187, 1.76]], 0.048, 0, sideXf(0));
  prism(B, steel, [[0.1, 0.97], [0.82, 0.935], [0.1, 0.9]], 0.03, 0.006, sideXf(0));
  prism(B, band, [[0.1, 0.945], [0.6, 0.938], [0.1, 0.925]], 0.036, 0, sideXf(0));
  bothSides(B, () => prism(B, plate2, [[-0.13, 1.4], [-0.24, 1.4], [-0.215, 1.72], [-0.19, 1.5]], 0.026, 0.005, sideXf(0.12)));

  B.pick = 34;   // Tempest: a ring behind the head with four prongs
  const halo = [0, 1.66, 0.2, -Math.PI / 2, 0, 0];
  lathe(B, plate, [[0.33, -0.02, 1], [0.385, -0.02, 1], [0.385, 0.02, 1], [0.33, 0.02, 1], [0.33, -0.02, 1]], { seg: 20, min: 12 }, halo);
  lathe(B, glow, [[0.329, -0.012, 1], [0.329, 0.012, 1]].reverse(), { seg: 20, min: 12 }, halo);
  lathe(B, glow, [[0.345, -0.0215, 1], [0.37, -0.0215, 1]].reverse(), { seg: 20, min: 12 }, halo);
  for (let i = 0; i < 4; i++) prism(B, band, [[-0.03, 0.375], [0.03, 0.375], [0, 0.5]], 0.03, 0.005, [0, 1.66, 0.2, 0, 0, Math.PI / 4 + i * Math.PI / 2]);
  slab(B, plate2, 1.36, [-0.05, 0.05, 0.16, 0.24], 1.6, [-0.03, 0.03, 0.18, 0.22], 0.008);

  B.pick = 35;   // Colossus: tower shoulders and a tabard
  bothSides(B, () => {
    slab(B, plate, 1.28, [0.25, 0.44, -0.13, 0.16], 1.86, [0.29, 0.42, -0.09, 0.12], 0.024);
    slab(B, band, 1.72, [0.262, 0.428, -0.128, -0.118], 1.76, [0.27, 0.424, -0.119, -0.109], 0);
    slab(B, glow, 1.4, [0.33, 0.37, -0.137, -0.125], 1.66, [0.34, 0.36, -0.115, -0.103], 0);
    slab(B, dark, 1.86, [0.31, 0.4, -0.06, 0.09], 1.9, [0.32, 0.39, -0.05, 0.08], 0.006);
  });
  prism(B, plate2, [[-0.12, 1.0], [0.12, 1.0], [0.085, 0.74], [0, 0.66], [-0.085, 0.74]], 0.024, 0.006, [0, 0, -0.165, -0.06, 0, 0]);
  prism(B, band, [[-0.05, 0.93], [0.05, 0.93], [0, 0.8]], 0.03, 0, [0, 0, -0.165, -0.06, 0, 0]);
  B.pick = 0;
}

// ---------------------------------------------------------------------------------------------- upgrade canister
/** Short hex capsule, centred on its own origin: dark shell, a glowing band behind six rails, light at both ends and
 *  a thin hex ring around it (selector 1) that the shader turns the other way. Our own design (SPEC 13.7). */
function buildCanister(B) {
  const { arm, arm2, frame, steel, acc, glow } = DM, hex = { seg: 6, min: 6, flat: true };
  lathe(B, arm2, [[0.215, -0.26, 1], [0.215, -0.085, 1]], hex);
  lathe(B, arm2, [[0.215, 0.085, 1], [0.215, 0.26, 1]], hex);
  lathe(B, arm, [[0, -0.37, 1], [0.12, -0.37, 1], [0.215, -0.26, 1]], hex);
  lathe(B, arm, [[0.215, 0.26, 1], [0.12, 0.37, 1], [0, 0.37, 1]], hex);
  lathe(B, glow, [[0.192, -0.085, 1], [0.192, 0.085, 1]], hex);
  for (const s of [-1, 1]) {
    lathe(B, acc, [[0.192, s * 0.085 - 0.014, 1], [0.228, s * 0.085 - 0.014, 1], [0.228, s * 0.085 + 0.014, 1], [0.192, s * 0.085 + 0.014, 1]], hex);
    lathe(B, acc, [[0.215, s * 0.25 - 0.012, 1], [0.222, s * 0.25 - 0.012, 1], [0.222, s * 0.25 + 0.012, 1], [0.215, s * 0.25 + 0.012, 1]], hex);
    lathe(B, glow, s < 0 ? [[0, -0.372, 1], [0.07, -0.372, 1]] : [[0.07, 0.372, 1], [0, 0.372, 1]], hex);
  }
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3, x = Math.cos(a) * 0.216, z = Math.sin(a) * 0.216;
    tube(B, steel, 0.013, 0.013, [x, -0.25, z], [x, 0.25, z], 5);
  }
  B.pick = 1;
  lathe(B, glow, [[0.31, -0.011, 1], [0.345, -0.011, 1], [0.345, 0.011, 1], [0.31, 0.011, 1], [0.31, -0.011, 1]], hex);
  B.pick = 0;
}

// ---------------------------------------------------------------------------------------------- operator
function buildOperator(B) {
  const { cloth, cloth2, vest, pouch, helm, mask, boot, pad, patch } = OM, { glow, rub, steel } = DM;
  const FRONT = -Math.PI / 2;

  // ----- hips and belt
  B.bone = HIPS;
  lathe(B, cloth2, [[0, 0.85, 1], [0.098, 0.85, 1], [0.134, 0.9], [0.144, 0.975], [0.136, 1.03]], { seg: 14, sx: 1.2, sz: 0.84, n: 2.3 });
  lathe(B, vest, [[0.135, 1.0, 1], [0.146, 1.006, 1], [0.146, 1.05, 1], [0.135, 1.056, 1]], { seg: 14, sx: 1.2, sz: 0.84, n: 2.3 });
  slab(B, steel, 1.01, [-0.024, 0.024, -0.13, -0.115], 1.046, [-0.024, 0.024, -0.13, -0.115], 0.004);
  bothSides(B, () => slab(B, pouch, 0.955, [0.112, 0.184, 0.045, 0.125], 1.06, [0.112, 0.184, 0.045, 0.125], 0.012));

  // ----- torso: fatigues under a plate carrier with magazines, a day pack and a radio
  B.bone = SPINE;
  lathe(B, cloth, [[0.128, 1.0], [0.136, 1.06], [0.134, 1.13], [0.142, 1.215]], { seg: 14, sx: 1.2, sz: 0.8, n: 2.3 });
  B.bone = CHEST;
  lathe(B, cloth, [[0, 1.15, 1], [0.126, 1.15, 1], [0.166, 1.25], [0.184, 1.36], [0.178, 1.445], [0.132, 1.5], [0.07, 1.53], [0, 1.534]], { seg: 14, sx: 1.2, sz: 0.8, n: 2.3 });
  lathe(B, vest, [[0.172, 1.185, 1], [0.188, 1.195, 1], [0.196, 1.31, 1], [0.182, 1.32, 1]], { seg: 14, sx: 1.2, sz: 0.8, n: 2.3 });
  slab(B, vest, 1.19, [-0.132, 0.132, -0.2, -0.1], 1.46, [-0.146, 0.146, -0.19, -0.1], 0.02);
  for (let i = -1; i <= 1; i++) slab(B, pouch, 1.195, [i * 0.088 - 0.036, i * 0.088 + 0.036, -0.248, -0.196], 1.32, [i * 0.088 - 0.036, i * 0.088 + 0.036, -0.242, -0.192], 0.012);
  slab(B, patch, 1.385, [-0.104, 0.104, -0.1995, -0.18], 1.428, [-0.104, 0.104, -0.198, -0.18], 0);
  slab(B, vest, 1.19, [-0.132, 0.132, 0.095, 0.176], 1.46, [-0.144, 0.144, 0.095, 0.173], 0.02);
  slab(B, pouch, 1.215, [-0.096, 0.096, 0.168, 0.236], 1.445, [-0.09, 0.09, 0.168, 0.228], 0.025);
  slab(B, patch, 1.36, [-0.074, 0.074, 0.22, 0.2345], 1.4, [-0.074, 0.074, 0.22, 0.2335], 0);
  slab(B, pad, 1.35, [0.096, 0.14, 0.168, 0.214], 1.49, [0.096, 0.14, 0.168, 0.211], 0.01);
  tube(B, rub, 0.007, 0.005, [0.118, 1.48, 0.19], [0.118, 1.72, 0.19], 5);
  bothSides(B, () => {
    slab(B, vest, 1.47, [0.072, 0.136, -0.166, 0.148], 1.516, [0.07, 0.13, -0.15, 0.138], 0.012);
    ball(B, cloth, 0.071, SH_X, SH_Y - 0.002, 0);
  });
  lathe(B, mask, [[0.062, 1.48], [0.058, 1.61]], { seg: 8 });
  lathe(B, cloth, [[0.07, 1.5, 1], [0.092, 1.505, 1], [0.084, 1.562, 1], [0.064, 1.566, 1]], { seg: 10, sz: 1.08 });

  // ----- head: balaclava, ballistic helmet with a team band, goggles, respirator, headset
  B.bone = HEAD;
  const hc = [0, 1.7, -0.004], fs = { seg: 12, sx: 0.92, sz: 1.06 };
  lathe(B, mask, [[0, -0.125], [0.058, -0.112], [0.086, -0.066], [0.098, 0], [0.094, 0.06], [0.066, 0.108], [0, 0.124]], fs, hc);
  const hh = [0, 1.722, 0.016, 0.24, 0, 0], hsz = { seg: 14, sx: 0.98, sz: 1.14, n: 2.2 };
  lathe(B, helm, [[0.112, -0.004, 1], [0.13, -0.01, 1], [0.133, 0.022], [0.127, 0.066], [0.106, 0.108], [0.068, 0.134], [0.028, 0.145], [0, 0.147]], hsz, hh);
  lathe(B, patch, [[0.1318, 0.03, 1], [0.1348, 0.035, 1], [0.1308, 0.062, 1], [0.1272, 0.067, 1]], hsz, hh);
  bothSides(B, () => slab(B, pad, 1.694, [0.127, 0.137, -0.06, 0.07], 1.72, [0.127, 0.137, -0.06, 0.07], 0.004));
  lathe(B, pad, [[0.095, -0.014, 1], [0.106, -0.01, 1], [0.106, 0.05, 1], [0.095, 0.054, 1]], { seg: 12, sx: 0.92, sz: 1.06, a0: FRONT - 1.25, a1: FRONT + 1.25 }, hc);
  lathe(B, glow, [[0.104, 0.002, 1], [0.1105, 0.006, 1], [0.1105, 0.036, 1], [0.104, 0.04, 1]], { seg: 10, sx: 0.92, sz: 1.06, a0: FRONT - 0.92, a1: FRONT + 0.92 }, hc);
  slab(B, pad, 1.598, [-0.034, 0.034, -0.146, -0.08], 1.672, [-0.04, 0.04, -0.138, -0.08], 0.014);
  bothSides(B, () => {
    lathe(B, pad, [[0, 0, 1], [0.028, 0, 1], [0.028, 0.034, 1], [0, 0.034, 1]], { seg: 8 }, [0.036, 1.63, -0.104, 0, 0.75, -Math.PI / 2]);
    lathe(B, pad, [[0, 0, 1], [0.045, 0, 1], [0.039, 0.036, 1], [0, 0.036, 1]], { seg: 10 }, [0.092, 1.672, 0.02, 0, 0, -Math.PI / 2]);
  });

  // ----- arms: sleeves with a team armband, elbow pads, gloves
  bothSides(B, (s) => {
    B.bone = s > 0 ? UARM_R : UARM_L;
    lathe(B, cloth, [[0, 1.17, 1], [0.052, 1.17, 1], [0.058, 1.26], [0.069, 1.41], [0.068, 1.47, 1], [0, 1.47, 1]], { seg: 10, n: 2.2 }, [SH_X, 0, 0]);
    lathe(B, patch, [[0.0625, 1.322, 1], [0.0675, 1.328, 1], [0.0715, 1.386, 1], [0.0665, 1.392, 1]], { seg: 10, n: 2.2 }, [SH_X, 0, 0]);
    B.bone = s > 0 ? FARM_R : FARM_L;
    slab(B, pad, 1.13, [SH_X - 0.052, SH_X + 0.052, 0.008, 0.078], 1.236, [SH_X - 0.052, SH_X + 0.052, 0.016, 0.08], 0.016);
    lathe(B, cloth, [[0, 0.96, 1], [0.044, 0.96, 1], [0.048, 1.0], [0.058, 1.12], [0.055, 1.185, 1], [0, 1.185, 1]], { seg: 10, n: 2.2 }, [SH_X, 0, 0]);
    lathe(B, pad, [[0.045, 0.938, 1], [0.051, 0.942, 1], [0.052, 0.986, 1], [0.046, 0.99, 1]], { seg: 10 }, [SH_X, 0, 0]);
    slab(B, boot, 0.82, [SH_X - 0.033, SH_X + 0.033, -0.043, 0.046], 0.945, [SH_X - 0.035, SH_X + 0.035, -0.043, 0.046], 0.016);
  });

  // ----- legs: trousers with a team band, cargo pocket, knee pads, boots
  bothSides(B, (s) => {
    B.bone = s > 0 ? THIGH_R : THIGH_L;
    lathe(B, cloth2, [[0, 0.51, 1], [0.074, 0.51, 1], [0.08, 0.6], [0.1, 0.82], [0.098, 0.9], [0.076, 0.958, 1], [0, 0.958, 1]], { seg: 12, n: 2.3, sz: 1.06 }, [HIP_X, 0, 0]);
    slab(B, pouch, 0.62, [HIP_X + 0.074, HIP_X + 0.114, -0.052, 0.052], 0.775, [HIP_X + 0.088, HIP_X + 0.126, -0.052, 0.052], 0.012);
    B.bone = s > 0 ? SHIN_R : SHIN_L;
    slab(B, pad, 0.45, [HIP_X - 0.056, HIP_X + 0.056, -0.118, -0.052], 0.585, [HIP_X - 0.058, HIP_X + 0.058, -0.11, -0.047], 0.02);
    lathe(B, cloth2, [[0, 0.25, 1], [0.07, 0.25, 1], [0.08, 0.31], [0.085, 0.41], [0.076, 0.52, 1], [0, 0.52, 1]], { seg: 12, n: 2.3 }, [HIP_X, 0, 0]);
    lathe(B, patch, [[0.0745, 0.268, 1], [0.0795, 0.274, 1], [0.0845, 0.304, 1], [0.0795, 0.31, 1]], { seg: 12, n: 2.3 }, [HIP_X, 0, 0]);
    lathe(B, boot, [[0, 0.08, 1], [0.056, 0.08, 1], [0.062, 0.14], [0.066, 0.262, 1], [0, 0.262, 1]], { seg: 10 }, [HIP_X, 0, 0]);
    B.bone = s > 0 ? FOOT_R : FOOT_L;
    slab(B, boot, 0.014, [HIP_X - 0.05, HIP_X + 0.05, -0.2, 0.086], 0.093, [HIP_X - 0.045, HIP_X + 0.045, -0.135, 0.076], 0.02);
    slab(B, rub, 0, [HIP_X - 0.053, HIP_X + 0.053, -0.208, 0.09], 0.018, [HIP_X - 0.053, HIP_X + 0.053, -0.208, 0.09], 0);
  });
  buildGuns(B);
}

/** Build the rig geometries one per idle slice, so neither boot nor the first countdown stalls on them.
 *  Slots: 0/1 drone (plain / chamfered), 2/3 operator, 4/5 boss (the drone with the boss parts; built when one appears). */
function warmGeometry() {
  const later = (fn) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1500 }); else setTimeout(fn, 150); };
  const next = () => {
    for (let k = 0; k < 4; k++) {
      if (S.geo[k] || ((k & 1) && S.quality === 0)) continue;
      geometryFor(k >> 1, !!(k & 1));
      later(next);
      return;
    }
  };
  later(next);
}
function geometryFor(kind, hi, boss) {
  const k = (boss ? 4 : kind * 2) + (hi ? 1 : 0);
  if (!S.geo[k]) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0, B = newBuild(hi);
    if (kind === K_DRONE) buildDrone(B, boss); else buildOperator(B);
    S.geo[k] = finish(B);
    S.buildMs += (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  }
  return S.geo[k];
}

// ---------------------------------------------------------------------------------------------- body material
const BODY_VERT_PARS = `
attribute vec4 aFx;
attribute float aSel;
uniform vec3 uSel;
varying vec4 vFx;
varying vec3 vBind;
varying float vH;`;
const BODY_FRAG_PARS = `
uniform vec3 uAccent;
uniform vec3 uGunA;
uniform vec3 uGunB;
uniform vec4 uGunC;
uniform vec3 uGlow;
uniform vec4 uRim;
uniform vec3 uEdge;
uniform vec4 uFxA;
uniform vec4 uFxB;
varying vec4 vFx;
varying vec3 vBind;
varying float vH;`;
// Selectors: 1-9 = one blaster or emitter (uSel.x), 11-19 = trim up to a level (uSel.y: drone skill 1-3, boss 4),
// 31-39 = one boss's accent (uSel.z: 1-5 in BOSSES order, 0 = none).
const HIDE = `
 float ptHide = step(0.5, aSel)*step(aSel, 9.5)*step(0.5, abs(aSel - uSel.x))
   + step(10.5, aSel)*step(aSel, 19.5)*step(uSel.y + 0.5, aSel - 10.0)
   + step(30.5, aSel)*step(0.5, abs(aSel - 30.0 - uSel.z));
 if (ptHide > 0.5) transformed = vec3(0.0);`;
function bodyCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>' + BODY_VERT_PARS)
    .replace('#include <skinbase_vertex>', '#ifdef USE_SKINNING\n mat4 ptSkin = bindMatrixInverse * getBoneMatrix( skinIndex.x ) * bindMatrix;\n#endif')
    .replace('#include <skinnormal_vertex>', '#ifdef USE_SKINNING\n objectNormal = ( ptSkin * vec4( objectNormal, 0.0 ) ).xyz;\n#endif')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
 vFx = aFx; vBind = position;` + HIDE)
    .replace('#include <skinning_vertex>', '#ifdef USE_SKINNING\n transformed = ( ptSkin * vec4( transformed, 1.0 ) ).xyz;\n#endif\n vH = transformed.y;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>' + BODY_FRAG_PARS)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
 float ptN = fract(sin(dot(floor(vBind*30.0), vec3(12.9898, 78.233, 37.719)))*43758.5453);
 float ptT = mix(clamp(vH/1.9, 0.0, 1.0), ptN, uFxA.y);
 if (ptT > uFxA.x) discard;
 float ptEdge = smoothstep(uFxA.x - uFxA.z, uFxA.x, ptT)*step(uFxA.x, 1.5);`)
    .replace('#include <color_fragment>', `#include <color_fragment>
 float ptAcc = max(vFx.x, 0.0);
 diffuseColor.rgb = mix(diffuseColor.rgb*(1.0 - 0.5*uFxA.w), uAccent, ptAcc);
 if (vFx.x < -0.5) diffuseColor.rgb *= vFx.x < -2.5 ? uGunC.rgb : (vFx.x < -1.5 ? uGunB : uGunA);`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = vFx.z;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = vFx.w;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float ptF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
 float ptBand = 0.5 + 0.5*sin(vH*34.0 - uFxB.z*9.0);
 totalEmissiveRadiance += uGlow*(vFx.y*(1.0 + uFxB.w*(0.7 + 0.5*sin(uFxB.z*15.0))))
   + uAccent*(ptAcc*(uFxB.w*(0.6 + 0.4*sin(uFxB.z*13.0 - vH*11.0)) + uFxA.w*(0.7 + 0.25*sin(uFxB.z*2.6 - vH*3.0))))
   + uGunC.rgb*(step(vFx.x, -2.5)*uGunC.a)
   + uRim.rgb*(ptF*uRim.a)
   + uEdge*(ptEdge*2.2)
   + vec3(uFxB.x*(0.13 + 0.6*ptF))
   + mix(uAccent, vec3(1.0), 0.6)*(uFxB.y*(0.03 + 0.5*ptBand*ptBand)*(0.14 + 0.86*ptF));`);
}
// Shadow pass: same single-bone skinning, hidden variants stay hidden and the dissolve eats the shadow too.
function depthCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aSel;\nuniform vec3 uSel;\nvarying vec3 vBind;\nvarying float vH;')
    .replace('#include <skinbase_vertex>', '#ifdef USE_SKINNING\n mat4 ptSkin = bindMatrixInverse * getBoneMatrix( skinIndex.x ) * bindMatrix;\n#endif')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
 vBind = position;` + HIDE)
    .replace('#include <skinning_vertex>', '#ifdef USE_SKINNING\n transformed = ( ptSkin * vec4( transformed, 1.0 ) ).xyz;\n#endif\n vH = transformed.y;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec4 uFxA;\nvarying vec3 vBind;\nvarying float vH;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
 float ptN = fract(sin(dot(floor(vBind*30.0), vec3(12.9898, 78.233, 37.719)))*43758.5453);
 if (mix(clamp(vH/1.9, 0.0, 1.0), ptN, uFxA.y) > uFxA.x) discard;`);
}
function makeDepthMaterial(u) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, skinning: true });
  mat.userData.u = { uSel: u.uSel, uFxA: u.uFxA };
  mat.onBeforeCompile = depthCompile;
  return mat;
}
function makeBodyMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, skinning: true, roughness: 1, metalness: 1, envMapIntensity: 0.75 });
  mat.userData.u = {
    uAccent: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uRim: { value: new THREE.Vector4() },
    uGunA: { value: new THREE.Color(GUN_PLAIN[0]).convertSRGBToLinear() }, uGunB: { value: new THREE.Color(GUN_PLAIN[1]).convertSRGBToLinear() },
    uGunC: { value: new THREE.Vector4(0.05, 0.06, 0.07, 0) },
    uEdge: { value: new THREE.Color() }, uFxA: { value: new THREE.Vector4(2, 0, 0.1, 0) }, uFxB: { value: new THREE.Vector4() },
    uSel: { value: new THREE.Vector3(1, 1, 0) },
  };
  mat.onBeforeCompile = bodyCompile;
  if (S.env) mat.envMap = S.env;
  return mat;
}
// Canister: the same vertex data without bones. uCan = ring angle, materialise cut (0..1, 2 = whole), time, flash.
function canCompile(shader) {
  Object.assign(shader.uniforms, this.userData.u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nattribute float aSel;\nuniform vec4 uCan;\nvarying vec4 vFx;\nvarying float vH;')
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
 float ptC = cos(uCan.x), ptS = sin(uCan.x);
 if (aSel > 0.5) {
  objectNormal.xz = vec2(objectNormal.x*ptC - objectNormal.z*ptS, objectNormal.x*ptS + objectNormal.z*ptC);
  objectNormal.yz = vec2(objectNormal.y*0.94 - objectNormal.z*0.342, objectNormal.y*0.342 + objectNormal.z*0.94);
 }`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
 vFx = aFx;
 if (aSel > 0.5) {
  transformed.xz = vec2(transformed.x*ptC - transformed.z*ptS, transformed.x*ptS + transformed.z*ptC);
  transformed.yz = vec2(transformed.y*0.94 - transformed.z*0.342, transformed.y*0.342 + transformed.z*0.94);
 }
 vH = transformed.y;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uAccent;\nuniform vec3 uGlow;\nuniform vec4 uRim;\nuniform vec4 uCan;\nvarying vec4 vFx;\nvarying float vH;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
 float ptT = (vH + 0.4)/0.8;
 if (ptT > uCan.y) discard;
 float ptEdge = smoothstep(uCan.y - 0.14, uCan.y, ptT)*step(uCan.y, 1.5);`)
    .replace('#include <color_fragment>', `#include <color_fragment>
 float ptAcc = max(vFx.x, 0.0);
 diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, ptAcc);`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = vFx.z;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = vFx.w;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float ptF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
 totalEmissiveRadiance += uGlow*(vFx.y*(0.82 + 0.18*sin(uCan.z*3.1 + vH*9.0))) + uAccent*(ptAcc*0.5)
   + uRim.rgb*(ptF*uRim.a) + uGlow*(ptEdge*1.8) + vec3(uCan.w*(0.2 + 0.6*ptF));`);
}
function makeCan() {
  if (!S.canGeo) { const B = newBuild(true); buildCanister(B); S.canGeo = finish(B, true); }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.75 });
  mat.userData.u = { uAccent: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uRim: { value: new THREE.Vector4() }, uCan: { value: new THREE.Vector4(0, 2, 0, 0) } };
  mat.onBeforeCompile = canCompile;
  if (S.env) mat.envMap = S.env;
  const mesh = onTop(new THREE.Mesh(S.canGeo, mat));
  mesh.visible = false;
  S.R.world.add(mesh);
  S.cans++;
  return { mesh, mat, u: mat.userData.u };
}
const acquireCan = () => S.canPool.pop() || makeCan();
function releaseCan(can) { can.mesh.visible = false; S.canPool.push(can); }

// ---------------------------------------------------------------------------------------------- instanced batches
// One quad shader, eight kinds of instance: 0 ground blob shadow, 1 glow billboard (metres, additive; iMisc.y above
// 1.5 makes it a solid puff of that opacity minus 2: smoke), 2 plate (pixels, atlas + procedural hp bar and distance),
// 3 ground ring, 4 plate drawn on top of everything, 5 chevron, 6 card on top of everything (atlas slot; a boss's
// wide health bar with marks at the thirds when iMisc.x >= 0), 7 the light round a real person (bodylight.js; iUv = their
// width and height in px, how strong, how far open; iMisc = cover, running light, width of a stripe), 8 the mark round
// somebody the camera sees (seen.js): four corners; iUv = half its width and height, how long a corner's sides are and how
// round it is (px), iMisc.x = half as wide as the line. iExt.y = 1 draws a
// plate or chevron thin (drones). iMisc.x of a plate = health (0..1) + what it was a moment ago in steps of a 64th.
// Output is premultiplied, so shadows, additive glows and plates share one blend state and one draw call.
const STRIDE = 20, FIG_W = 0.36;               // FIG_W: how wide the person of PERSON_GLSL is, by their height
const QUAD_VERT = `
attribute vec3 iPos; attribute vec3 iSize; attribute vec4 iCol; attribute vec4 iUv; attribute vec4 iMisc; attribute vec2 iExt;
uniform vec2 uRes;
varying vec2 vUv; varying vec4 vCol; varying vec4 vRect; varying vec4 vMisc; varying vec3 vSize; varying float vThin; varying float vArm;
void main() {
  vUv = uv; vCol = iCol; vRect = iUv; vMisc = iMisc; vSize = iSize; vThin = mod(iExt.y, 2.0); vArm = floor(iExt.y*0.5)/20.0;
  float mode = iSize.z;
  if (mode < 0.5 || (mode > 2.5 && mode < 3.5)) {
    float c = cos(iMisc.w), s = sin(iMisc.w);
    vec2 q = position.xy*iSize.xy;
    gl_Position = projectionMatrix*modelViewMatrix*vec4(iPos + vec3(q.x*c - q.y*s, 0.0, q.x*s + q.y*c), 1.0);
  } else if (mode < 1.5) {
    vec4 mv = modelViewMatrix*vec4(iPos, 1.0);
    float m = iMisc.z*max(0.1, -mv.z)/(uRes.y*0.5*projectionMatrix[1][1]);
    mv.xy += position.xy*max(iSize.xy, vec2(m));
    mv.z += iMisc.w;
    gl_Position = projectionMatrix*mv;
  } else {
    vec4 cp = projectionMatrix*modelViewMatrix*vec4(iPos, 1.0);
    if (mode > 5.5 && mode < 6.5) {      // a card makes way for the HUD's top block (score, and the boss's bar under it: SPEC 13.5) instead of lying under it
      float top = cp.y/cp.w + (iSize.y + 2.0*iExt.x)/uRes.y, lim = mix(0.66, 0.92, smoothstep(0.45, 0.62, abs(cp.x/cp.w)));
      vCol.a *= 1.0 - smoothstep(0.0, 0.07, top - lim);
    }
    cp.xy += (position.xy*iSize.xy + vec2(mode > 5.5 && mode < 6.5 ? iMisc.w : 0.0, iExt.x))*2.0/uRes*cp.w;      // iMisc.w of a card: so many px to the right
    if (mode > 3.5) cp.z = -cp.w*0.998;
    gl_Position = cp;
  }
}`;
const QUAD_FRAG = `
uniform sampler2D uAtlas; uniform float uSolid; uniform vec2 uAtlasPx;
varying vec2 vUv; varying vec4 vCol; varying vec4 vRect; varying vec4 vMisc; varying vec3 vSize; varying float vThin; varying float vArm;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba*clamp(dot(pa, ba)/dot(ba, ba), 0.0, 1.0)); }
${PERSON_GLSL}
void main() {
  float mode = vSize.z;
  float d = length(vUv - 0.5)*2.0;
  if (mode < 0.5) {
    float a = smoothstep(1.0, 0.1, d);
    gl_FragColor = vec4(0.0, 0.0, 0.0, a*a*vCol.a);
  } else if (mode < 1.5) {
    float t = max(0.0, 1.0 - d);
    float a = mix(t*t*(0.25 + 0.75*t), smoothstep(0.0, 0.55, t), vMisc.x)*vCol.a;
    gl_FragColor = vec4(vCol.rgb*a, a*(vMisc.y > 1.5 ? vMisc.y - 2.0 : uSolid*vMisc.y));
  } else if (mode > 2.5 && mode < 3.5) {
    float w = vMisc.x;
    float a = (smoothstep(1.0, 1.0 - w, d)*smoothstep(1.0 - 3.0*w, 1.0 - 1.4*w, d) + vMisc.y*smoothstep(1.0, 0.2, d))*vCol.a;
    gl_FragColor = vec4(vCol.rgb*a, a*uSolid);
  } else if (mode > 7.5) {
    vec2 p = abs((vUv - 0.5)*vSize.xy), to = vRect.xy - p, q = p - vRect.xy + vRect.w;
    float ds = abs(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vRect.w), end = max(to.x, to.y) - vRect.z;
    float ink = smoothstep(vMisc.x + 0.6, vMisc.x - 0.5, ds)*smoothstep(0.6, -0.6, end), rim = smoothstep(vMisc.x + 2.4, vMisc.x + 0.4, ds)*smoothstep(1.8, 0.2, end);
    float a = max(ink, rim*0.62)*vCol.a;
    gl_FragColor = vec4(vCol.rgb*ink*vCol.a, a);
  } else if (mode > 6.5) {
    vec2 at = (vUv - 0.5)*vSize.xy, p = vec2(at.x/vRect.y, at.y/vRect.y + 0.5);
    float one = 1.0/vRect.y, wide = vRect.x/(vRect.y * ${FIG_W}), dp = person(vec2(p.x/wide, p.y))*min(1.0, wide);
    float inn = smoothstep(one, -one, dp), lit = step(p.y, vMisc.y*1.02), on = vMisc.x*(1.0 - lit);
    // out: from the shoulders down a dark cover with light stripes, soft at its edges: switched off, not hurt. The face stays as it is
    float st = abs(fract((at.x + at.y)/vMisc.z) - 0.5)*vMisc.z, stripe = smoothstep(0.9, -0.5, st - vMisc.z*0.13);
    float cloth = smoothstep(0.004, -0.03, dp)*smoothstep(0.86, 0.79, p.y)*smoothstep(0.0, 0.12, p.y)*on;
    vec4 c = vec4(0.03, 0.04, 0.05, 1.0)*(0.62*cloth);
    float w = stripe*cloth*0.72;
    c = c*(1.0 - w) + vec4(w);
    // light: the whole shape and a ring that opens from it; the running light that leaves them (or comes back) from head to foot
    float ring = exp(-abs(dp - vRect.w*0.055)/max(0.02, 2.4*one)), halo = exp(-max(dp, 0.0)*15.0)*0.3;
    float run = vMisc.x*step(0.001, vMisc.y)*max(lit*inn*0.55, exp(-abs(p.y - vMisc.y)*34.0)*smoothstep(0.05, 0.0, dp));
    float edge = smoothstep(0.0, 12.0 + 0.1*vRect.x, min(vSize.x*0.5 - abs(at.x), vSize.y*0.5 - abs(at.y)));      // nothing of the square is left at its edge: on a black street it showed
    float l = max(vRect.z*max(inn*0.4, max(ring, halo)), run)*vCol.a*edge;
    c = c*vCol.a*(1.0 - l*0.9) + vec4(vCol.rgb*l, l*0.9);
    // just back in, nobody can hurt them yet: a thin quiet blue line that stands still round them
    float g = vMisc.w*max(exp(-abs(dp - 0.03)/max(0.005, 1.3*one)), 0.22*exp(-max(dp - 0.03, 0.0)*22.0)*step(0.03, dp))*vCol.a*edge*0.85;
    gl_FragColor = c*(1.0 - g) + vec4(vec3(0.42, 0.78, 1.0)*g, g);
  } else if (mode > 5.5) {
    vec3 m = texture2D(uAtlas, vRect.xy + vUv*vRect.zw).rgb;
    float bx = (vUv.x - 0.5)/max(0.001, vMisc.z), t = (bx + 1.0)*0.5;
    float inBar = step(0.0, vMisc.x)*step(abs(bx), 1.0)*step(0.1, vUv.y)*step(vUv.y, 0.32);
    inBar *= step(0.014, abs(fract(t*3.0 + 0.5) - 0.5));
    float fill = inBar*step(t, vMisc.x), rest = (inBar - fill)*0.2;
    vec3 col = mix(vec3(0.035, 0.045, 0.04), vCol.rgb, max(m.g, max(fill, rest)));
    col = mix(col, vec3(1.0), fill*vMisc.y);
    col = mix(col, vec3(0.93, 0.95, 0.91), m.r);
    float a = max(max(m.b*0.86, max(m.g, fill)), m.r)*vCol.a;
    gl_FragColor = vec4(col*a, a);
  } else if (mode > 4.5) {
    vec2 p = (vUv - 0.5)*vSize.xy;
    float sf = vMisc.y*4.0;
    float hw = vSize.x*0.5 - vMisc.x - 1.5 - sf, hh = vSize.y*0.5 - vMisc.x - 1.5 - sf;
    float ds = min(seg(p, vec2(-hw, hh), vec2(0.0, -hh)), seg(p, vec2(hw, hh), vec2(0.0, -hh)));
    float ink = smoothstep(vMisc.x + 0.6 + sf, vMisc.x - 0.6, ds), rim = smoothstep(vMisc.x + 2.2 + sf, vMisc.x + 0.8, ds)*(1.0 - vMisc.y);
    float a = max(ink, rim*mix(0.8, 0.86, vThin))*vCol.a;
    gl_FragColor = vec4(vCol.rgb*ink*vCol.a, a);
  } else {
    vec3 m = texture2D(uAtlas, vRect.xy + vUv*vRect.zw).rgb;
    float bx = (vUv.x - 0.5)/max(0.001, vMisc.z);
    float big = step(0.0, vMisc.w), hp = fract(vMisc.x), was = floor(vMisc.x)/64.0, bt = (bx + 1.0)*0.5;      // big: a real person's plate, with a bar that is seen at arm's length
    float inBar = step(abs(bx), 1.0)*step(mix(mix(0.281, 0.3, vThin), 0.17, big), vUv.y)*step(vUv.y, mix(0.36, 0.348, vThin));
    float fill = inBar*step(bt, hp), lost = inBar*step(hp, bt)*step(bt, was), rest = (inBar - fill)*0.32*vThin;
    float fx = (vUv.x - vMisc.w)/(46.0/256.0), fy = (vUv.y - 0.5)/0.4;
    float ink = m.r;
    if (vMisc.w >= 0.0 && fx > 0.0 && fx < 1.0 && fy > 0.0 && fy < 1.0) {
      float cell = floor(fx*4.0), lx = 0.13 + 0.74*fract(fx*4.0), dv = floor(vMisc.y + 0.5);
      float gl = cell < 0.5 ? floor(dv/100.0) : cell < 1.5 ? floor(mod(dv, 100.0)/10.0) : cell < 2.5 ? mod(dv, 10.0) : 10.0;
      float show = ((cell < 0.5 && dv < 100.0) || (cell < 1.5 && dv < 10.0)) ? 0.0 : 1.0;
      vec2 guv = vec2((gl + lx)*32.0, 452.0 + (1.0 - fy)*48.0)/uAtlasPx;
      ink = max(ink, texture2D(uAtlas, vec2(guv.x, 1.0 - guv.y)).r*show*0.86);
    }
    vec3 col = mix(vec3(0.035, 0.045, 0.04), mix(vCol.rgb, vec3(0.95, 0.96, 0.93), 0.45*vThin), max(m.g, max(fill, rest)));
    col = mix(col, vec3(0.93, 0.95, 0.91), max(ink, lost));
    float a = max(max(m.b*mix(0.8, 0.9, vThin), max(m.g, max(max(fill, lost), rest))), ink), ay = vUv.y + 0.1*big;
    float arm = step(0.01, vArm)*step(abs(bx), 1.02)*step(0.1, ay)*step(ay, 0.25);      // steel on a dark strip: it reads in front of a window too
    float left = arm*step(abs(bx), 1.0)*step(bt, vArm)*step(0.14, ay)*step(ay, 0.21);
    col = mix(col, mix(vec3(0.035, 0.045, 0.04), vec3(0.86, 0.90, 0.95), left), arm); a = max(a, arm*mix(0.62, 1.0, left))*vCol.a;
    gl_FragColor = vec4(col*a, a);
  }
}`;
function makeBatch(max, order, uniforms) {
  const arr = new Float32Array(max * STRIDE), geo = new THREE.InstancedBufferGeometry();
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  const buf = new THREE.InstancedInterleavedBuffer(arr, STRIDE, 1);
  buf.setUsage(THREE.DynamicDrawUsage);
  const add = (name, size, off) => geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, size, off));
  add('iPos', 3, 0); add('iSize', 3, 3); add('iCol', 4, 6); add('iUv', 4, 10); add('iMisc', 4, 14); add('iExt', 2, 18);
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD_VERT, fragmentShader: QUAD_FRAG, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false;
  return { arr, geo, buf, mesh, n: 0, max };
}
/** What real things never hide (SPEC, the real room): the marker over a real person, who is a real thing himself, and the upgrades on offer. It is drawn into
 *  the nearest sliver of the depth range: in front of everything, and still in the right order among itself. */
function onTop(mesh) { mesh.onBeforeRender = (r) => { if (S.ar) r.getContext().depthRange(0, 0.01); }; mesh.onAfterRender = (r) => r.getContext().depthRange(0, 1); return mesh; }
/** f draws its quads into the batch that nothing hides. */
function unhidden(f, a, b, c, d, e, g) { const keep = S.over; if (S.ar) S.over = S.free; f(a, b, c, d, e, g); S.over = keep; }
function put(b, x, y, z, w, h, mode, r, g, bl, al, u0, v0, uw, vh, m0, m1, m2, m3, e0, e1) {
  if (b.n >= b.max) return;
  const A = b.arr, o = b.n++ * STRIDE;
  A[o] = x; A[o + 1] = y; A[o + 2] = z; A[o + 3] = w; A[o + 4] = h; A[o + 5] = mode;
  A[o + 6] = r; A[o + 7] = g; A[o + 8] = bl; A[o + 9] = al;
  A[o + 10] = u0; A[o + 11] = v0; A[o + 12] = uw; A[o + 13] = vh;
  A[o + 14] = m0; A[o + 15] = m1; A[o + 16] = m2; A[o + 17] = m3; A[o + 18] = e0; A[o + 19] = e1 || 0;
}
function flushBatch(b) {
  b.mesh.visible = b.n > 0;
  if (!b.n) return;
  b.geo.instanceCount = b.n;
  b.buf.updateRange.offset = 0; b.buf.updateRange.count = b.n * STRIDE;
  b.buf.needsUpdate = true;
}
/** How much of the shade under a figure is its own to draw: none of what the floor drew for it last frame (floorShade). */
const ownShade = (a) => (S.tick - a.floorAt <= 2 ? 1 - a.floorK : 1);
const shadow = (x, z, rx, rz, rot, alpha) => put(S.ground, x, 0.02, z, rx * 2, rz * 2, 0, 0, 0, 0, alpha, 0, 0, 0, 0, 0, 0, 0, rot, 0);
const ring = (x, z, r, c, alpha, w, fill) => put(S.ground, x, 0.03, z, r * 2, r * 2, 3, c.r, c.g, c.b, alpha, 0, 0, 0, 0, w, fill, 0, 0, 0);
/** Additive glow. core 0 = soft halo, 1 = hot dot; body = how much it also covers what is behind it (AR). */
const glow = (x, y, z, w, h, c, alpha, core, minPx, bias, body) => put(S.over, x, y, z, w, h, 1, c.r, c.g, c.b, alpha, 0, 0, 0, 0, core, body, minPx, bias, 0);

// ---------------------------------------------------------------------------------------------- armour
// The shield gear is body armour (SPEC 13.21): nothing glows round a soldier. A steel bar under the health on the name plate
// says how much is left, the outline takes the colour of steel while it lasts, and a round that it stops throws sparks.
const STEEL = { white: { r: 1, g: 0.97, b: 0.9 }, pale: { r: 1, g: 0.84, b: 0.58 }, s: { r: 0.95, g: 0.55, b: 0.24 } }, ARM_STEPS = 20;       // a spark cools: white, straw, orange
/** iExt.y of a plate: thin (0 or 1) + 2 x the armour left in steps of a twentieth; anything left shows at least one step. */
export const armourBits = (thin, shield) => thin + 2 * (shield > 0 ? Math.min(ARM_STEPS, Math.ceil(shield / GADGETS.shield.absorb * ARM_STEPS)) : 0);

// ---------------------------------------------------------------------------------------------- nameplate atlas
// 1024 x 512 canvas: 28 plate slots of 256 x 64 (R = ink, G = team tint, B = dark backing) and one row of digits.
const AT_W = 1024, AT_H = 512, SLOT_W = 256, SLOT_H = 64, PLATE_FONT = '600 27px "Prism UI", "Arial Narrow", Arial, sans-serif';
const THIN_FONT = '650 27px "Prism UI", "Arial Narrow", Arial, sans-serif';       // a drone's plate: letters with a tight dark edge, no panel (SPEC 13.21)
function makeAtlas() {
  const cv = document.createElement('canvas');
  cv.width = AT_W; cv.height = AT_H;
  const tex = new THREE.CanvasTexture(cv);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  const A = { cv, c2: cv.getContext('2d'), tex, slots: [], map: new Map() };
  for (let i = 0; i < 28; i++) A.slots.push({ key: null, used: -1, x: (i % 4) * SLOT_W, y: ((i / 4) | 0) * SLOT_H, hw: 0.2, dx: -1, name: '', bot: 0, ar: false, kind: 0, text: '', icon: '', bw: 0 });
  A.c2.fillStyle = '#000'; A.c2.fillRect(0, 0, AT_W, AT_H);
  drawDigits(A);
  if (document.fonts && document.fonts.load) {
    const again = () => { drawDigits(A); S.perkBw = 0; S.perkNw = 0; for (const s of A.slots) if (s.key) drawPlate(A, s); A.tex.needsUpdate = true; };
    Promise.all([document.fonts.load(PLATE_FONT), document.fonts.load(THIN_FONT), document.fonts.load('700 40px "Prism UI"')]).then(again, () => {});
  }
  return A;
}
function drawDigits(A) {
  const c = A.c2;
  c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 448, AT_W, 64);
  c.fillStyle = '#f00'; c.font = '700 40px "Prism UI", ui-monospace, Menlo, Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let i = 0; i < 11; i++) c.fillText(i < 10 ? String(i) : 'm', i * 32 + 16, 452 + 25);
  A.tex.needsUpdate = true;
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}
function drawPlate(A, s) {
  const c = A.c2, x = s.x, y = s.y;
  c.save();
  c.beginPath(); c.rect(x, y, SLOT_W, SLOT_H); c.clip();
  c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(x, y, SLOT_W, SLOT_H);
  c.globalCompositeOperation = 'lighter';
  c.textBaseline = 'middle';
  if (s.kind) { if (s.kind === CARD_BOSS) drawBossCard(c, s, x, y); else if (s.kind === CARD_NAME) drawNameCard(c, s, x, y); else drawPerkCard(c, s, x, y); c.restore(); return; }
  if (s.bot > 0 && !s.ar) { drawThinPlate(c, s, x, y); c.restore(); return; }
  c.font = PLATE_FONT; c.textAlign = 'left';
  const txt = s.name, tw = Math.min(c.measureText(txt).width, 150), pips = s.bot ? 6 + s.bot * 8 : 0, dig = s.ar ? 56 : 0;
  const bw = Math.max(78, Math.min(250, tw + 24 + pips + dig + (s.icon ? 24 : 0))), bx = x + (SLOT_W - bw) / 2;
  c.fillStyle = '#00f'; roundRect(c, bx, y + 3, bw, 33, 3); c.fill();
  roundRect(c, bx, y + 39, bw, s.ar ? 16 : 9, 2); c.fill();
  c.fillStyle = '#0f0'; c.fillRect(bx, y + 3, 4, 33);
  c.fillStyle = '#f00'; c.fillText(txt, bx + 13, y + 20.5, 150);
  if (s.icon) { const q = bx + 13 + tw + 15; c.beginPath(); c.moveTo(q, y + 8); c.lineTo(q + 9, y + 11.5); c.lineTo(q + 9, y + 20); c.quadraticCurveTo(q + 8, y + 27, q, y + 32); c.quadraticCurveTo(q - 8, y + 27, q - 9, y + 20); c.lineTo(q - 9, y + 11.5); c.closePath(); c.fill(); }
  c.strokeStyle = '#0f0'; c.lineWidth = 2.6; c.lineJoin = 'miter';
  for (let i = 0; i < s.bot; i++) {
    const px = bx + 13 + tw + 9 + i * 8;
    c.beginPath(); c.moveTo(px - 3, y + 13); c.lineTo(px + 2, y + 20); c.lineTo(px - 3, y + 27); c.stroke();
  }
  c.restore();
  s.hw = (bw / 2 - 2.5) / SLOT_W;
  s.dx = s.ar ? (bx - x + bw - 7 - 46) / SLOT_W : -1;
}
/** A drone's plate (SPEC 13.21): thin and light. The name with one fine chevron per level after it, no panel behind it:
 *  a tight dark edge round every letter (blue channel) and a breath of shade keep it readable over a sky and a white
 *  wall (measured by test/e2e/sun.cjs); the shader draws the health as a fine line on the track underneath. */
function drawThinPlate(c, s, x, y) {
  c.font = THIN_FONT; c.textAlign = 'left';
  const txt = s.name, tw = Math.min(c.measureText(txt).width, 150), pips = s.bot * 7 + 9, bw = Math.max(64, Math.min(236, tw + pips)), bx = x + (SLOT_W - bw) / 2;
  const tx = bx + (bw - tw - pips) / 2, marks = () => {
    c.beginPath();
    for (let i = 0; i < s.bot; i++) { const px = tx + tw + 13 + i * 7; c.moveTo(px - 2.5, y + 14.5); c.lineTo(px + 2, y + 20.5); c.lineTo(px - 2.5, y + 26.5); }
    c.stroke();
  };
  // the edge: the letters once more, three slot pixels wider all round (1.5 on the stage)
  c.fillStyle = c.strokeStyle = '#00f'; c.lineJoin = c.lineCap = 'round'; c.lineWidth = 7; c.strokeText(txt, tx, y + 20.5, 150); c.lineWidth = 7.5; marks(); c.lineCap = 'butt'; c.fillRect(bx - 3, y + 38.5, bw + 6, 9);
  // the shade alone: the letters are drawn off the slot (the clip drops them) and only their blurred shadow lands on it
  c.shadowColor = '#00f'; c.shadowBlur = 5; c.shadowOffsetX = 600; c.globalAlpha = 0.6; c.lineWidth = 2.4; c.lineJoin = 'miter';
  c.translate(-600, 0);
  c.fillText(txt, tx, y + 20.5, 150); marks(); c.fillRect(bx, y + 41.5, bw, 3);
  c.translate(600, 0);
  c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowColor = 'transparent'; c.globalAlpha = 1;
  c.fillStyle = c.strokeStyle = '#f00'; c.fillText(txt, tx, y + 20.5, 150); marks();
  s.hw = (bw / 2) / SLOT_W; s.dx = -1;
}
/** Boss card: the name between two marks on a wide plate; the shader draws the health bar on the track underneath. */
function drawBossCard(c, s, x, y) {
  const bw = 246, bx = x + (SLOT_W - bw) / 2, mid = x + SLOT_W / 2;
  c.font = BOSS_FONT; c.textAlign = 'center';
  const tw = Math.min(c.measureText(s.name).width, 176);
  c.fillStyle = '#00f'; roundRect(c, bx, y + 2, bw, 35, 3); c.fill();
  roundRect(c, bx, y + 40, bw, 22, 3); c.fill();
  c.fillStyle = '#0f0'; c.fillRect(bx, y + 2, 5, 35); c.fillRect(bx + bw - 5, y + 2, 5, 35);
  for (const sgn of [-1, 1]) {
    const px = mid + sgn * (tw / 2 + 17);
    c.beginPath(); c.moveTo(px - 7, y + 19.5); c.lineTo(px, y + 12.5); c.lineTo(px + 7, y + 19.5); c.lineTo(px, y + 26.5); c.closePath(); c.fill();
  }
  c.fillStyle = '#f00'; c.fillText(s.name, mid, y + 20.5, 176);
  s.hw = (bw / 2 - 4) / SLOT_W; s.dx = -1;
}
/** The name over somebody the camera sees beside the dot (seen.js): letters alone, with a tight dark edge and a breath of shade, as on a bot's plate. */
function drawNameCard(c, s, x, y) {
  const mid = x + SLOT_W / 2; c.font = THIN_FONT; c.textAlign = 'center'; s.bw = Math.min(c.measureText(s.name).width, 236);
  c.strokeStyle = '#00f'; c.lineJoin = c.lineCap = 'round'; c.lineWidth = 7; c.strokeText(s.name, mid, y + 33, 236);
  c.shadowColor = '#00f'; c.shadowBlur = 5; c.shadowOffsetX = 600; c.globalAlpha = 0.6; c.translate(-600, 0); c.fillText(s.name, mid, y + 33, 236); c.translate(600, 0);
  c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowColor = 'transparent'; c.globalAlpha = 1; c.fillStyle = '#f00'; c.fillText(s.name, mid, y + 33, 236); s.hw = 0; s.dx = -1;
}
/** Small signs for the upgrades, drawn in a 24 px box at (ox, oy). Unknown ids get a diamond. */
function drawPerkIcon(c, id, ox, oy) {
  c.lineWidth = 3.4; c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath();
  if (id === 'medic') { c.rect(ox + 8.5, oy + 2, 7, 20); c.rect(ox + 2, oy + 8.5, 20, 7); c.fill(); return; }
  if (id === 'overclock') { for (const k of [3, 12]) { c.moveTo(ox + 3, oy + k + 8); c.lineTo(ox + 12, oy + k); c.lineTo(ox + 21, oy + k + 8); } c.stroke(); return; }
  if (id === 'plating') { c.moveTo(ox + 12, oy + 2); c.lineTo(ox + 21, oy + 5.5); c.lineTo(ox + 21, oy + 12); c.quadraticCurveTo(ox + 20, oy + 19, ox + 12, oy + 22.5); c.quadraticCurveTo(ox + 4, oy + 19, ox + 3, oy + 12); c.lineTo(ox + 3, oy + 5.5); c.closePath(); c.stroke(); return; }
  if (id === 'siphon') { c.moveTo(ox + 12, oy + 1.5); c.bezierCurveTo(ox + 12, oy + 7, ox + 20.5, oy + 11, ox + 20.5, oy + 15.5); c.arc(ox + 12, oy + 15, 8.5, 0.06, Math.PI - 0.06); c.bezierCurveTo(ox + 3.5, oy + 11, ox + 12, oy + 7, ox + 12, oy + 1.5); c.fill(); return; }
  c.moveTo(ox + 12, oy + 2); c.lineTo(ox + 22, oy + 12); c.lineTo(ox + 12, oy + 22); c.lineTo(ox + 2, oy + 12); c.closePath(); c.fill();
}
/** Upgrade card: its sign and name in its colour, and what it does underneath. */
function drawPerkCard(c, s, x, y) {
  c.textAlign = 'left';
  c.font = PERK_FONT; const nw = Math.min(c.measureText(s.name).width, 196);
  c.font = PERK_TEXT_FONT; const tw = s.text ? Math.min(c.measureText(s.text).width, 232) : 0;
  const bw = clamp(Math.max(nw + 34, tw) + 22, 96, 254), bx = x + (SLOT_W - bw) / 2;
  c.fillStyle = '#00f'; roundRect(c, bx, y + 1, bw, s.text ? 62 : 34, 4); c.fill();
  c.fillStyle = '#0f0'; c.strokeStyle = '#0f0'; c.fillRect(bx, y + 1, 4, s.text ? 62 : 34);
  drawPerkIcon(c, s.icon, bx + 12, y + 6);
  c.font = PERK_FONT; c.fillText(s.name, bx + 44, y + 19, 196);
  c.fillStyle = '#f00'; c.font = PERK_TEXT_FONT; if (s.text) c.fillText(s.text, bx + 12, y + 47.5, 232);
  s.bw = bw; s.hw = 0; s.dx = -1;
  if (!s.text) { if (bw > S.perkNw) S.perkNw = bw; } else if (bw > S.perkBw) S.perkBw = bw;
}
const CARD_BOSS = 1, CARD_PERK = 2, CARD_NAME = 3;
const BOSS_FONT = '700 31px "Prism UI", "Arial Narrow", Arial, sans-serif', PERK_FONT = '700 28px "Prism UI", "Arial Narrow", Arial, sans-serif',
  PERK_TEXT_FONT = '600 22px "Prism UI", "Arial Narrow", Arial, sans-serif';
function plateSlot(key, name, bot, ar, kind, text, icon) {
  const A = S.atlas;
  let s = A.map.get(key);
  if (!s) {
    for (let i = 0; i < A.slots.length; i++) { const c = A.slots[i]; if (c.used < S.tick - 1 && (!s || c.used < s.used)) s = c; }
    if (!s) return null;
    if (s.key) A.map.delete(s.key);
    s.key = key; s.name = name; s.bot = bot; s.ar = ar; s.kind = kind || 0; s.text = text || ''; s.icon = icon || '';
    A.map.set(key, s); drawPlate(A, s); A.tex.needsUpdate = true;
  }
  s.used = S.tick;
  return s;
}
const cleanName = (n) => String(n == null ? '' : n).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 14).toUpperCase() || 'PLAYER';

// ---------------------------------------------------------------------------------------------- state
const S = { homeAt: -1,
  ok: false, ctx: null, G: null, R: null, View: null, time: 0, tick: 0, ar: false, quality: 2, env: null,
  list: [], byId: new Map(), pools: [[], [], null, null, []], geo: [null, null, null, null, null, null], rigs: 0, canPool: [], canGeo: null, cans: 0, ui: 1, perkBw: 0, perkNw: 0, pxTan: 422,
  uTime: { value: 0 }, uSolid: { value: 0 }, uRes: null, ground: null, over: null, atlas: null,
  sparks: [], smoke: [], smokeAt: 0, camX: 0, camY: 1.6, camZ: 0, cols: new Map(), boneInv: [null, null], late: null, buildMs: 0, steps: [], stepSig: '',
  // the camera's light as the engine reports it (Engine.camLight), eased; neutral on the range and when it is not there
  lit: { level: 1, r: 1, g: 1, b: 1, env: 1, glow: 1, rim: 1, shade: 1, dim: 0 },
  droneBones: { hull: D_HULL, head: D_HEAD, gun: D_GUN, podL: D_PODL, podR: D_PODR, col: D_COL, ant: D_ANT },
};
// drone pose scratch (actor space: -z is the aim): hull offset and turn, lean axis, head and emitter in actor space,
// pods, column and antenna in hull space
const Q = {
  x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, leanX: 0, leanZ: 0, headYaw: 0, headPitch: 0, headRoll: 0,
  gunYaw: 0, gunPitch: 0, gunBack: 0, podLp: 0, podLr: 0, podRp: 0, podRr: 0, colP: 0, colR: 0, antP: 0, antR: 0, limp: 0, lollP: 0, lollR: 0,
};
// pose scratch (poses are solved one actor at a time)
const P = {
  tw: 0, hipX: 0, hipY: 0, hipZ: 0, hipYaw: 0, hipPitch: 0, hipRoll: 0, leanX: 0, leanZ: 0,
  chestYaw: 0, chestPitch: 0, chestRoll: 0, headYaw: 0, headPitch: 0, headRoll: 0,
  gunYaw: 0, gunPitch: 0, gunRoll: 0, gunBack: 0, gunUp: 0, gunSide: 0, gunDrop: 0, ready: 0, limpL: 0,
  fLx: 0, fLy: 0, fLz: 0, fLp: 0, fRx: 0, fRy: 0, fRz: 0, fRp: 0,
};
const FA = { u: 0, h: 0, fp: 0 }, FB = { u: 0, h: 0, fp: 0 };
let T = null;   // three.js temporaries, created in init
function makeTemps() {
  const q = () => new THREE.Quaternion(), v = () => new THREE.Vector3();
  T = { qLegs: q(), qHips: q(), qHipsInv: q(), qSpine: q(), qChest: q(), qChestInv: q(), qHead: q(), qGun: q(), qGunL: q(), qFoot: q(), qA: q(), qB: q(),
    e: new THREE.Euler(), m: new THREE.Matrix4(), vx: v(), vy: v(), vz: v(), a: v(), b: v(), c: v(), chest: v(), gun: v(), gunL: v(), head: v(), hull: v(), hue: [1, 1, 1], line: [0, 0], black: new THREE.Color(0x0b0c0d),
    X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), ident: new THREE.Matrix4(), cam: v(), tone: new THREE.Color(), inv: new THREE.Matrix4() };
}
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const num = (v, d) => (typeof v === 'number' && v === v ? v : d);
function colours(hex) {
  let c = S.cols.get(hex);
  if (!c) {
    const s = new THREE.Color(hex), l = s.clone().convertSRGBToLinear();
    c = { s, l, pale: s.clone().lerp(new THREE.Color(0xffffff), 0.45), white: new THREE.Color(0xffffff), soft: null };
    c.soft = { s, pale: s, white: c.pale };                  // sparks that keep the colour (upgrade canisters)
    S.cols.set(hex, c);
  }
  return c;
}
function isFoe(p) {
  if (p.foe !== undefined) return !!p.foe;
  const G = S.G, me = G.players.get(G.meId);
  if (!me) return true;
  if (G.set.mode === 'horde') return !!me.bot !== !!p.bot;
  if (me.team && p.team) return me.team !== p.team;
  return true;
}
/** How I see this player: enemy team colour (hostile red in FFA / horde), friends in their team colour. */
function tintOf(p, foe) {
  const mode = S.G.set.mode, team = TEAM[p.team] && p.team ? TEAM[p.team] : null;
  if (foe) return mode === 'ffa' || mode === 'horde' || !team ? HOSTILE.int : team.int;
  return team ? team.int : FRIENDLY.int;
}

// ---------------------------------------------------------------------------------------------- rigs
function makeRig(kind) {
  if (kind === K_TROOP) {
    const rig = Trooper.make(S.env, S.quality);
    rig.mesh.rotation.order = 'YXZ'; rig.mesh.visible = false; rig.kind = kind; rig.lod = -1; rig.look = null; rig.tint = -1; rig.skin = ''; rig.boss = ''; rig.gun = '';
    S.R.world.add(rig.mesh); S.rigs++;
    return rig;
  }
  const bind = kind === K_DRONE ? DRONE_BIND : BIND, bones = bind.map(() => new THREE.Bone());
  bind.forEach((b, i) => {
    const par = b[0] < 0 ? null : bind[b[0]];
    bones[i].position.set(b[1] - (par ? par[1] : 0), b[2] - (par ? par[2] : 0), b[3] - (par ? par[3] : 0));
    if (par) bones[b[0]].add(bones[i]);
  });
  if (!S.boneInv[kind]) S.boneInv[kind] = bind.map((b) => new THREE.Matrix4().makeTranslation(-b[1], -b[2], -b[3]));
  if (S.quality > 0) geometryFor(kind, false);
  const mat = makeBodyMaterial(), mesh = new THREE.SkinnedMesh(geometryFor(kind, S.quality > 0), mat);
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones, S.boneInv[kind]), T.ident);
  mesh.customDepthMaterial = makeDepthMaterial(mat.userData.u);
  mesh.rotation.order = 'YXZ'; mesh.visible = false; mesh.receiveShadow = true;
  S.R.world.add(mesh);
  S.rigs++;
  return { kind, mesh, bones, mat, u: mat.userData.u, hi: S.quality > 0, boss: false };
}
const PLAIN = { body: null, second: null, accent: null, style: 'plain', lit: 0 };
/** Put a finish on the blaster of a rig ('' = the plain service colours). A holo finish keeps turning through the hues. */
function paintGun(rig, skin, now) {
  if (!PLAIN.body) { PLAIN.body = new THREE.Color(GUN_PLAIN[0]).convertSRGBToLinear(); PLAIN.second = new THREE.Color(GUN_PLAIN[1]).convertSRGBToLinear(); PLAIN.accent = new THREE.Color(GUN_PLAIN[2]).convertSRGBToLinear(); }
  const f = skin ? finishOf(skin) : PLAIN, u = rig.u;
  rig.skin = skin; rig.fin = f;
  u.uGunA.value.copy(f.body); u.uGunB.value.copy(f.second); u.uGunC.value.set(f.accent.r, f.accent.g, f.accent.b, f.lit);
  if (f.style === 'holo') { u.uGunB.value.setHSL((now * 0.22) % 1, 0.85, 0.55).convertSRGBToLinear(); u.uGunA.value.setHSL((now * 0.22 + 0.45) % 1, 0.7, 0.4).convertSRGBToLinear(); }
}
/** A figure for each step of the quality ladder that never plays: hidden in the scene, so that Engine's warm.js has the shaders of a step ready before the
 *  match and they stay when the figures of the step before go. A step down has the fading one too; a step up never comes in a match. had: what stands already. */
export function stepFigures(env, steps, now, had = []) {
  if (steps.length < 2) return had;
  for (const q of steps) {
    let g = had.find((h) => h.tier === q); const spare = q > now ? 2 : 1;
    if (!g) { g = Trooper.make(env, q); g.kind = K_TROOP; g.meshes = [g.mesh]; g.mesh.geometry = Trooper.geometry(1, 'rifle', ''); had.push(g); }
    if (spare === 1 && g.meshes.length < 2) { const m = new THREE.Mesh(g.mesh.geometry, g.soft); m.customDepthMaterial = g.mesh.customDepthMaterial; m.receiveShadow = g.mesh.receiveShadow; g.meshes.push(m); }
    for (const m of g.meshes) { m.visible = false; m.userData.spare = spare; }
  }
  return had;
}
function keepSteps() {
  const steps = S.R.steps || [], sig = S.quality + '/' + steps.join(''); if (sig === S.stepSig) return;
  S.stepSig = sig; stepFigures(S.env, steps, S.quality, S.steps); for (const g of S.steps) for (const m of g.meshes) if (!m.parent) S.R.world.add(m);
}
function acquireRig(kind) {
  const pool = S.pools[kind];
  while (kind === K_TROOP && pool.length && pool[pool.length - 1].tier !== S.quality) dropRig(pool.pop());      // made for another quality tier
  return pool.pop() || makeRig(kind);
}
function dropRig(rig) { S.R.world.remove(rig.mesh); rig.mat.dispose(); rig.soft.dispose(); if (rig.mesh.customDepthMaterial) rig.mesh.customDepthMaterial.dispose(); S.rigs--; }
function releaseRig(rig) { rig.mesh.visible = false; S.pools[rig.kind].push(rig); }

// ---------------------------------------------------------------------------------------------- pose solver
/** Two-bone IK in the parent's space: root joint o, end target t, pole p (where the middle joint bulges).
 *  flip = false: bone +z points away from the pole (legs); true: towards it (arms). */
function ik2(qa, qb, ox, oy, oz, tx, ty, tz, px, py, pz, l1, l2, flip) {
  let dx = tx - ox, dy = ty - oy, dz = tz - oz, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-5) { dx = 0; dy = -1; dz = 0; d = 1e-5; } else { dx /= d; dy /= d; dz /= d; }
  const dc = clamp(d, Math.abs(l1 - l2) + 0.03, (l1 + l2) * 0.998);
  const k = px * dx + py * dy + pz * dz;
  let ex = px - k * dx, ey = py - k * dy, ez = pz - k * dz, el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (el < 1e-4) { ex = dy; ey = -dx; ez = 0; el = Math.sqrt(ex * ex + ey * ey); if (el < 1e-4) { ex = 1; ey = 0; el = 1; } }
  ex /= el; ey /= el; ez /= el;
  const ca = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1), sa = Math.sqrt(1 - ca * ca);
  const f = flip ? 1 : -1;
  T.vy.set(-(dx * ca + ex * sa), -(dy * ca + ey * sa), -(dz * ca + ez * sa));
  T.vz.set((ex * ca - dx * sa) * f, (ey * ca - dy * sa) * f, (ez * ca - dz * sa) * f);
  T.vx.crossVectors(T.vy, T.vz);
  qa.setFromRotationMatrix(T.m.makeBasis(T.vx, T.vy, T.vz));
  const flex = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - dc * dc) / (2 * l1 * l2), -1, 1));
  qb.setFromAxisAngle(T.X, flex * f);
  return d - dc;
}
/** One foot of the gait cycle. ph 0..1 (0 = touch-down), duty = stance share, S = stance travel, fwd -1..1. */
function footCycle(ph, duty, S_, lift, fwd, out) {
  const a = S_ * 0.44, toe = fwd >= 0 ? 1 : 0.35;
  if (ph < duty) {
    const k = ph / duty;
    out.u = a - S_ * k; out.h = 0;
    out.fp = (0.22 * Math.max(0, 1 - k / 0.2) - 0.95 * ease((k - 0.55) / 0.45)) * fwd * toe;
  } else {
    const k = (ph - duty) / (1 - duty), e = ease(k);
    out.u = a - S_ + S_ * e;
    out.h = lift * Math.sin(Math.PI * Math.pow(k, 0.78));
    out.fp = lerp(-0.95, 0.22, e) * fwd * toe;
  }
}
const stride = (sp) => Math.max(0.4, sp / (0.6 + 0.87 * (1 - Math.exp(-sp / 1.7))));

/** Standing / moving / aiming pose into P. */
function poseBase(a, now) {
  const t = now + a.seed * 40, mv = a.moveW, sp = a.spd, tw = a.tw;
  const ct = Math.cos(tw), st = Math.sin(tw), mx = a.dirX, mz = a.dirZ;
  const lx = mx * ct + mz * st, lz = -mx * st + mz * ct, fwd = -lz;
  const lam = stride(sp), duty = clamp(0.62 - 0.075 * sp, 0.3, 0.62), run = clamp((sp - 1.2) / 2.6, 0, 1);
  footCycle(a.phase, duty, duty * lam, 0.05 + 0.045 * sp, fwd, FA);
  footCycle((a.phase + 0.5) % 1, duty, duty * lam, 0.05 + 0.045 * sp, fwd, FB);
  // turning on the spot: each foot steps in turn
  const tl = a.turn > 0 ? Math.max(0, Math.sin(Math.PI * clamp(a.turn * 2, 0, 1))) : 0, tr = a.turn > 0 ? Math.max(0, Math.sin(Math.PI * clamp(a.turn * 2 - 1, 0, 1))) : 0;
  const w = lerp(0.135, 0.09, mv), z0 = -0.13;
  let bx = -w + lx * FA.u * mv, bz = lerp(-0.25, z0, mv) + lz * FA.u * mv;
  P.fLx = bx * ct - bz * st; P.fLz = bx * st + bz * ct; P.fLy = FA.h * mv + tl * 0.05 * (1 - mv); P.fLp = FA.fp * mv;
  bx = w + lx * FB.u * mv; bz = lerp(-0.02, z0, mv) + lz * FB.u * mv;
  P.fRx = bx * ct - bz * st; P.fRz = bx * st + bz * ct; P.fRy = FB.h * mv + tr * 0.05 * (1 - mv); P.fRp = FB.fp * mv;

  const idle = 1 - mv, sway = Math.sin(t * 0.55) * idle, breath = Math.sin(t * 1.9) * 0.011 * (1 - mv * 0.6);
  const lean = (0.045 + 0.035 * sp) * mv * (fwd < 0 ? 0.45 : 1) + a.accLean;
  P.tw = tw;
  P.hipX = 0.014 * sway - mx * lean * 0.22 + 0.012 * mv * Math.sin(2 * Math.PI * a.phase) * ct;
  P.hipY = PEL_Y - 0.05 - 0.035 * mv * (0.3 + 0.7 * run) + lerp(0.014, -0.04, run) * Math.cos(4 * Math.PI * (a.phase - duty * 0.5)) * mv + breath * 0.4;
  P.hipZ = -mz * lean * 0.22 - 0.075 * idle;
  P.hipYaw = -0.11 * mv * Math.cos(2 * Math.PI * a.phase) * fwd;
  P.hipPitch = -0.05 * mv * Math.max(0, fwd) - 0.04 * idle;
  P.hipRoll = 0.022 * sway + 0.045 * mv * Math.sin(2 * Math.PI * a.phase);
  P.leanX = mz * lean - 0.1 * idle; P.leanZ = -mx * lean;
  P.chestYaw = -0.33 - P.hipYaw * 0.5 + 0.02 * Math.sin(t * 0.4) * idle;
  P.chestPitch = a.pitch * 0.45 + breath;
  P.chestRoll = 0;
  const scan = 0.1 * Math.sin(t * 0.33) * idle * (1 - a.alert);
  P.headYaw = scan; P.headPitch = a.pitch * 0.92; P.headRoll = -0.06;
  P.gunYaw = 0; P.gunPitch = a.pitch; P.gunRoll = -0.07;
  P.gunBack = 0; P.gunSide = 0.006 * mv * Math.sin(2 * Math.PI * a.phase); P.gunUp = breath * 0.5 + 0.012 * mv * Math.sin(4 * Math.PI * a.phase + 0.6);
  P.gunDrop = 0; P.limpL = 0; P.ready = a.ads;
}
function poseRecoilFlinch(a) {
  const k = a.kick, r = a.rec, amp = a.recAmp;
  P.gunBack += 0.036 * k * amp + 0.012 * r; P.gunPitch += 0.05 * k * amp + 0.018 * r; P.gunYaw += 0.012 * k * a.kickSide;
  P.chestPitch += 0.012 * k * amp + 0.012 * r; P.headPitch += 0.01 * k * amp; P.hipZ += 0.006 * r;
  const f = a.flinch, fk = a.flinchK;
  if (f > 0.002) {
    P.leanX += a.pushZ * f * 0.34; P.leanZ += -a.pushX * f * 0.34;
    P.hipX += a.pushX * fk * 0.06; P.hipZ += a.pushZ * fk * 0.06; P.hipY -= 0.04 * fk;
    P.headPitch += (a.hitHead ? 0.6 : 0.16) * f * (a.pushZ >= 0 ? 1 : -0.6); P.headRoll += -a.pushX * fk * 0.25; P.headYaw += -a.pushX * fk * 0.2;
    P.gunYaw += -a.pushX * fk * 0.16; P.gunPitch += 0.1 * fk; P.chestYaw += -a.pushX * f * 0.18;
  }
}
/** Drone (SPEC 13.21): it hovers with a slow bob, banks into its travel and into a turn, the hull follows the aim a
 *  beat behind the head and the emitter, the pods vector their thrust, the column stays under it, the antenna whips.
 *  A hit shoves the hull (body) or throws the head (head); badly hurt it lists and sags; new, it comes down into place. */
function poseDrone(a, now, ts) {
  const t = now + a.seed * 40, mv = a.moveW, sp = a.spd, mx = a.dirX, mz = a.dirZ, heavy = a.boss ? 1 : 0, idle = 1 - mv;
  const lag = clamp(angDiff(a.hullYaw, a.bodyYaw), -75, 75) * DEG, bob = heavy ? 0.6 : 1, w = heavy ? 0.7 : 1;
  const bank = ((0.1 + 0.035 * sp) * mv + a.accLean * 1.4) * (heavy ? 0.6 : 1), turn = clamp(a.yawRate * 0.0016, -0.15, 0.15);
  Q.x = 0.012 * Math.sin(t * 0.83 * w); Q.z = 0;
  Q.y = bob * (0.035 * Math.sin(t * 1.9 * w) + 0.012 * Math.sin(t * 3.3 * w));
  Q.yaw = -lag; Q.pitch = -0.025 * idle; Q.roll = 0.018 * Math.sin(t * 1.1 * w) * idle - turn;
  Q.leanX = mz * bank; Q.leanZ = -mx * bank;
  // head and emitter hold the aim; at rest the head looks about in steps
  const scan = 0.2 * (ease(0.5 + Math.sin(t * 0.7) * 1.6) * 2 - 1) * idle * (1 - a.alert);
  Q.headYaw = scan; Q.headPitch = a.pitch * 0.9; Q.headRoll = 0;
  Q.gunYaw = clamp(lag, -1.05, 1.05) - lag; Q.gunPitch = clamp(a.pitch, -1.15, 1.15); Q.gunBack = 0;
  // pods: thrust vectored into the travel, against each other in a turn, small trims at rest
  const vec = 0.32 * mv, trim = 0.03 * idle;
  Q.podLp = mz * vec + turn * 1.6 + trim * Math.sin(t * 2.3); Q.podRp = mz * vec - turn * 1.6 + trim * Math.sin(t * 2.3 + 2.1);
  Q.podLr = -mx * vec * 0.5 + trim * Math.sin(t * 1.7 + 1); Q.podRr = -mx * vec * 0.5 - trim * Math.sin(t * 1.7 + 4);
  Q.limp = 0; Q.lollP = 0; Q.lollR = 0;
  // recoil: the emitter slides back on its mount and the hull takes the rest
  const k = a.kick, r = a.rec, amp = a.recAmp;
  Q.gunBack = 0.045 * k * amp + 0.014 * r; Q.gunPitch += 0.06 * k * amp + 0.015 * r; Q.gunYaw += 0.014 * k * a.kickSide;
  Q.z += 0.012 * r; Q.pitch += 0.016 * k * amp + 0.01 * r; Q.headPitch += 0.01 * k * amp;
  // hit: the body takes a shove, the head a snap
  const f = a.flinch, fk = a.flinchK;
  if (f > 0.002) {
    const body = a.hitHead ? 0.35 : 1;
    Q.x += a.pushX * fk * 0.11 * body; Q.z += a.pushZ * fk * 0.11 * body; Q.y -= 0.05 * fk * body;
    Q.leanX += a.pushZ * f * 0.2 * body; Q.leanZ += -a.pushX * f * 0.2 * body;
    Q.headPitch += (a.hitHead ? 0.62 : 0.12) * f * (a.pushZ >= 0 ? 1 : -0.6); Q.headRoll += -a.pushX * fk * (a.hitHead ? 0.34 : 0.1); Q.headYaw += -a.pushX * fk * (a.hitHead ? 0.3 : 0.08);
    Q.gunYaw += -a.pushX * fk * 0.14; Q.gunPitch += 0.1 * fk;
    Q.podLp += 0.22 * fk * body; Q.podRp -= 0.22 * fk * body;
  }
  // badly hurt: it lists to one side, sags and one pod stutters
  const hurt = a.hurt;
  if (hurt > 0.01) {
    const side = a.seed > 0.5 ? 1 : -1;
    Q.roll += side * hurt * (0.135 + 0.035 * Math.sin(t * 2.3)); Q.pitch += hurt * (0.05 + 0.02 * Math.sin(t * 1.4 + 1));
    Q.y -= hurt * (0.045 + 0.03 * Math.max(0, Math.sin(t * 5.1) * Math.sin(t * 1.7)));
    const st = hurt * 0.2 * (Math.sin(t * 23) > 0.3 ? 1 : 0.2) * Math.sin(t * 9.1);
    if (side > 0) Q.podRp += st; else Q.podLp += st;
    Q.headRoll += side * hurt * 0.05;
  }
  // arriving: down from above onto its height, thrust first, then it settles
  if (ts < 1) {
    const d = 1 - ease(ts / 0.62), s2 = Math.sin(Math.PI * clamp((ts - 0.56) / 0.4, 0, 1));
    Q.y += 0.4 * d * d + 0.2 * d - 0.03 * s2; Q.pitch -= 0.1 * d; Q.podLp -= 0.25 * d; Q.podRp -= 0.25 * d;
  }
  // the column stays under the machine while the hull leans over it; the antenna trails every move
  const lx = Q.leanX + Q.pitch, lz = Q.leanZ + Q.roll;
  Q.colP = -0.62 * lx - mz * 0.05 * mv; Q.colR = -0.62 * lz + mx * 0.05 * mv;
  Q.antP = a.antP; Q.antR = a.antR;
}
/** Drone tagged: power goes, the joints judder once, it tips over and drops (nose first after a body hit, over
 *  backwards after a head hit), hits the ground and lies there while it dissolves. */
function poseDroneDown(a, t) {
  const s = a.seed * 50, side = a.seed > 0.5 ? 1 : -1, j = Math.max(0, 1 - t / 0.16) * Math.min(1, t / 0.04);
  const tf = Math.max(0, t - 0.07), floor = 0.68, raw = 4.6 * tf * tf, land = Math.sqrt(floor / 4.6), on = tf > land;
  const drop = on ? floor - 0.05 * Math.max(0, Math.sin(Math.PI * clamp((tf - land) / 0.24, 0, 1))) : raw;
  const tip = ease(tf / (land + 0.06)), limp = ease(t / 0.22);
  Q.headYaw += j * 0.12 * Math.sin(t * 149 + s); Q.headRoll += j * 0.14 * Math.sin(t * 131 + s); Q.gunYaw += j * 0.1 * Math.sin(t * 113 + s); Q.x += j * 0.008 * Math.sin(t * 171 + s);
  Q.y = Q.y * (1 - limp) - drop;
  if (!a.downHead) {
    Q.pitch -= 1.22 * tip; Q.roll += side * 0.5 * tip; Q.yaw += side * 0.5 * tip; Q.z -= 0.16 * tip;
    Q.lollP = -0.5; Q.lollR = side * 0.3;
  } else {
    const snap = ease(t / 0.09);
    Q.pitch += 0.24 * snap + 1.02 * tip; Q.roll += side * 0.42 * tip; Q.yaw -= side * 0.8 * tip; Q.z += 0.2 * tip;
    Q.lollP = 0.75; Q.lollR = -side * 0.25;
  }
  Q.leanX *= 1 - limp; Q.leanZ *= 1 - limp;
  Q.limp = limp;
  Q.podLp = lerp(Q.podLp, 0.5 + 0.3 * Math.sin(s), limp); Q.podRp = lerp(Q.podRp, -0.42 + 0.3 * Math.cos(s), limp);
  Q.podLr = lerp(Q.podLr, 0.3, limp); Q.podRr = lerp(Q.podRr, -0.3, limp);
  Q.colP = lerp(Q.colP, 0.3 * side, limp); Q.colR = lerp(Q.colR, -0.36 * side, limp);
  Q.antP += 0.5 * tip; Q.antR += side * 0.3 * tip;
}
/** Drone: turn Q into bone transforms; leaves visor / muzzle / hull / thruster / pod points (arena space) on the actor. */
function solveDrone(a, rig) {
  const b = rig.bones, g = EMIT[a.weapon] || EMIT.pulse;
  T.qHips.setFromEuler(T.e.set(Q.pitch, Q.yaw, Q.roll, 'YXZ'));
  const lean = Math.hypot(Q.leanX, Q.leanZ);
  if (lean > 1e-4) { T.qA.setFromAxisAngle(T.a.set(Q.leanX / lean, 0, Q.leanZ / lean), lean); T.qHips.premultiply(T.qA); }
  T.qHipsInv.copy(T.qHips).conjugate();
  T.hull.set(Q.x, HULL_Y + Q.y, Q.z);
  b[D_HULL].position.copy(T.hull); b[D_HULL].quaternion.copy(T.qHips);
  // head and emitter: set in actor space so they hold the aim whatever the hull does; they hang loose when the power goes
  T.qHead.setFromEuler(T.e.set(Q.headPitch, Q.headYaw, Q.headRoll, 'YXZ'));
  T.qGun.setFromEuler(T.e.set(Q.gunPitch, Q.gunYaw, 0, 'YXZ'));
  if (Q.limp > 0) {
    T.qA.setFromEuler(T.e.set(Q.lollP, 0, Q.lollR, 'YXZ')).premultiply(T.qHips); T.qHead.slerp(T.qA, Q.limp);
    T.qA.setFromEuler(T.e.set(-1.05, 0.2, 0, 'YXZ')).premultiply(T.qHips); T.qGun.slerp(T.qA, Q.limp);
  }
  b[D_HEAD].quaternion.copy(T.qHipsInv).multiply(T.qHead);
  T.qGunL.copy(T.qHipsInv).multiply(T.qGun);
  b[D_GUN].quaternion.copy(T.qGunL);
  T.gunL.set(0, 0, Q.gunBack).applyQuaternion(T.qGunL); T.gunL.y += EMIT_Y - HULL_Y; T.gunL.z += EMIT_Z;
  b[D_GUN].position.copy(T.gunL);
  b[D_PODL].quaternion.setFromEuler(T.e.set(Q.podLp, 0, Q.podLr, 'YXZ'));
  b[D_PODR].quaternion.setFromEuler(T.e.set(Q.podRp, 0, Q.podRr, 'YXZ'));
  b[D_COL].quaternion.setFromEuler(T.e.set(Q.colP, 0, Q.colR, 'YXZ'));
  b[D_ANT].quaternion.setFromEuler(T.e.set(Q.antP, 0, Q.antR, 'YXZ'));
  // attachment points in arena space
  const yaw = -a.bodyYaw * DEG, c = Math.cos(yaw), sn = Math.sin(yaw);
  T.head.set(0, DNECK_Y - HULL_Y, 0).applyQuaternion(T.qHips).add(T.hull);
  T.gun.copy(T.gunL).applyQuaternion(T.qHips).add(T.hull);
  toArena(a, T.a.set(0, 0.14, -0.19).applyQuaternion(T.qHead).add(T.head), 0, c, sn);
  toArena(a, T.a.set(0, 0, -g.muzzle).applyQuaternion(T.qGun).add(T.gun), 3, c, sn);
  toArena(a, T.a.set(0, 0.14, 0).applyQuaternion(T.qHips).add(T.hull), 6, c, sn);
  T.qA.copy(T.qHips).multiply(b[D_COL].quaternion);
  toArena(a, T.a.set(0, NOZ_Y - COL_Y, 0).applyQuaternion(T.qA).add(T.b.set(0, COL_Y - HULL_Y, 0).applyQuaternion(T.qHips)).add(T.hull), 12, c, sn);
  T.qA.copy(T.qHips).multiply(b[D_PODL].quaternion);
  toArena(a, T.a.set(0, 1.1 - POD_Y, 0).applyQuaternion(T.qA).add(T.b.set(-POD_X, POD_Y - HULL_Y, POD_Z).applyQuaternion(T.qHips)).add(T.hull), 15, c, sn);
  T.qA.copy(T.qHips).multiply(b[D_PODR].quaternion);
  toArena(a, T.a.set(0, 1.1 - POD_Y, 0).applyQuaternion(T.qA).add(T.b.set(POD_X, POD_Y - HULL_Y, POD_Z).applyQuaternion(T.qHips)).add(T.hull), 18, c, sn);
  T.a.set(0, 0, -1).applyQuaternion(T.qHead);
  a.pt[9] = T.a.x * c + T.a.z * sn; a.pt[10] = T.a.y; a.pt[11] = -T.a.x * sn + T.a.z * c;
}
/** Operator tagged: staggers, drops to a knee, head bowed, blaster lowered. */
function poseOpDown(a, t) {
  const k = ease((t - 0.05) / (a.downHead ? 0.32 : 0.42)), ct = Math.cos(P.tw), st = Math.sin(P.tw);
  const snap = a.downHead ? ease(t / 0.08) * (1 - ease((t - 0.12) / 0.25)) : 0;
  P.hipY = lerp(P.hipY, 0.52, k); P.hipZ += 0.04 * k; P.hipX *= 1 - k;
  const lx = -0.13, lz = 0.36, rx = 0.13, rz = -0.34;
  P.fLx = lerp(P.fLx, lx * ct - lz * st, k); P.fLz = lerp(P.fLz, lx * st + lz * ct, k); P.fLy *= 1 - k; P.fLp = lerp(P.fLp, -1.25, k);
  P.fRx = lerp(P.fRx, rx * ct - rz * st, k); P.fRz = lerp(P.fRz, rx * st + rz * ct, k); P.fRy *= 1 - k; P.fRp *= 1 - k;
  P.chestPitch += -0.42 * k + 0.2 * snap; P.headPitch += -0.6 * k + 0.75 * snap; P.headRoll += 0.12 * k;
  P.leanX *= 1 - k; P.leanZ *= 1 - k;
  P.gunDrop = k * 0.8; P.limpL = k;
}

function toArena(a, v, o, c, sn) { const k = a.size; a.pt[o] = a.x + (v.x * c + v.z * sn) * k; a.pt[o + 1] = v.y * k; a.pt[o + 2] = a.z + (v.z * c - v.x * sn) * k; }
/** Operator: turn P into bone transforms; leaves visor / muzzle / chest points (arena space) on the actor. */
function solvePose(a, rig) {
  const b = rig.bones, g = GUNS[a.weapon] || GUNS.pulse;
  // hips
  T.qLegs.setFromAxisAngle(T.Y, -P.tw);
  T.qHips.setFromEuler(T.e.set(P.hipPitch, -P.tw + P.hipYaw, P.hipRoll, 'YXZ'));
  T.qHipsInv.copy(T.qHips).conjugate();
  b[HIPS].position.set(P.hipX, P.hipY, P.hipZ); b[HIPS].quaternion.copy(T.qHips);
  // chest orientation in actor space: lean, aim share, bladed stance; the waist takes part of the twist
  const lean = Math.hypot(P.leanX, P.leanZ);
  T.qChest.setFromEuler(T.e.set(P.chestPitch, P.chestYaw, P.chestRoll, 'XYZ'));
  if (lean > 1e-4) { T.qA.setFromAxisAngle(T.a.set(P.leanX / lean, 0, P.leanZ / lean), lean); T.qChest.premultiply(T.qA); }
  T.qSpine.copy(T.qHips).slerp(T.qChest, 0.45);
  b[SPINE].quaternion.copy(T.qHipsInv).multiply(T.qSpine);
  b[CHEST].quaternion.copy(T.qSpine).conjugate().multiply(T.qChest);
  T.qChestInv.copy(T.qChest).conjugate();
  T.chest.set(0, CHEST_Y - SPINE_Y, 0).applyQuaternion(T.qSpine).add(T.a.set(0, SPINE_Y - PEL_Y, 0).applyQuaternion(T.qHips));
  T.chest.x += P.hipX; T.chest.y += P.hipY; T.chest.z += P.hipZ;
  // head: stabilised on the aim
  T.qHead.setFromEuler(T.e.set(P.headPitch, P.headYaw, P.headRoll, 'YXZ'));
  b[HEAD].quaternion.copy(T.qChestInv).multiply(T.qHead);
  T.head.set(0, NECK_Y - CHEST_Y, 0).applyQuaternion(T.qChest).add(T.chest);
  // blaster: shouldered, pointing along the aim whatever the torso does; drops to the side when tagged
  T.qGun.setFromEuler(T.e.set(P.gunPitch, P.gunYaw, P.gunRoll, 'YXZ'));
  T.gun.set(lerp(0.045, 0.03, P.ready) + P.gunSide, lerp(-0.155, -0.108, P.ready) + P.gunUp, -0.27 + P.gunBack).applyQuaternion(T.qGun);
  T.gun.add(T.a.set(0.07, SH_Y - CHEST_Y, 0).applyQuaternion(T.qChest)).add(T.chest);
  if (P.gunDrop > 0) {
    T.qA.setFromEuler(T.e.set(-1.3, 0.25, 0.5, 'YXZ')); T.qGun.slerp(T.qA, P.gunDrop);
    T.gun.lerp(T.a.set(P.hipX + 0.24, Math.max(0.16, P.hipY - 0.3), P.hipZ - 0.2), P.gunDrop);
  }
  T.qGunL.copy(T.qChestInv).multiply(T.qGun);
  T.gunL.copy(T.gun).sub(T.chest).applyQuaternion(T.qChestInv);
  b[GUN].quaternion.copy(T.qGunL); b[GUN].position.copy(T.gunL);
  // arms reach for the grips (chest space)
  T.a.set(GRIP[0], GRIP[1], GRIP[2]).applyQuaternion(T.qGunL).add(T.gunL);
  a.reach = Math.max(0, ik2(b[UARM_R].quaternion, b[FARM_R].quaternion, SH_X, SH_Y - CHEST_Y, 0, T.a.x, T.a.y, T.a.z, 0.36, -0.9, 0.24, L_UARM, L_FARM, true));
  T.a.set(g.hand[0], g.hand[1], g.hand[2]).applyQuaternion(T.qGunL).add(T.gunL);
  if (P.limpL > 0) { T.b.set(-0.06, -0.58, -0.04).applyQuaternion(T.qChestInv); T.b.x -= SH_X; T.b.y += SH_Y - CHEST_Y; T.a.lerp(T.b, P.limpL); }
  a.reach = Math.max(a.reach, ik2(b[UARM_L].quaternion, b[FARM_L].quaternion, -SH_X, SH_Y - CHEST_Y, 0, T.a.x, T.a.y, T.a.z, -0.3, -0.94, 0.12, L_UARM, L_FARM, true));
  // legs: ankle from the planted ball of the foot, then IK in hips space, then level the foot
  a.legReach = 0;
  for (let s = -1; s <= 1; s += 2) {
    const L = s < 0, fx = L ? P.fLx : P.fRx, fy = L ? P.fLy : P.fRy, fz = L ? P.fLz : P.fRz, fp = L ? P.fLp : P.fRp;
    T.qFoot.setFromEuler(T.e.set(fp, -P.tw - s * 0.14, 0, 'YXZ'));
    T.a.set(0, -ANK_Y, -BALL_Z).applyQuaternion(T.qFoot);
    const heel = fp > 0 ? 0.23 * Math.sin(fp) : 0;                       // toe up: pivot on the heel, not the ball
    T.b.set(fx - T.a.x - P.hipX, fy + heel - T.a.y - P.hipY, fz - T.a.z - P.hipZ).applyQuaternion(T.qHipsInv);
    const th = b[L ? THIGH_L : THIGH_R], sh = b[L ? SHIN_L : SHIN_R];
    a.legReach = Math.max(a.legReach, ik2(th.quaternion, sh.quaternion, s * HIP_X, HIP_Y - PEL_Y, 0, T.b.x, T.b.y, T.b.z, s * 0.16, 0, -1, L_THIGH, L_SHIN, false));
    T.qA.copy(T.qHips).multiply(th.quaternion).multiply(sh.quaternion).conjugate();
    b[L ? FOOT_L : FOOT_R].quaternion.copy(T.qA).multiply(T.qFoot);
  }
  // attachment points in arena space
  const yaw = -a.bodyYaw * DEG, c = Math.cos(yaw), sn = Math.sin(yaw);
  toArena(a, T.a.set(0, 0.145, -0.165).applyQuaternion(T.qHead).add(T.head), 0, c, sn);
  toArena(a, T.a.set(0, BORE_Y, -g.muzzle).applyQuaternion(T.qGun).add(T.gun), 3, c, sn);
  toArena(a, T.chest, 6, c, sn);
  // which way the visor looks (arena space), for the halo
  T.a.set(0, 0, -1).applyQuaternion(T.qHead);
  a.pt[9] = T.a.x * c + T.a.z * sn; a.pt[10] = T.a.y; a.pt[11] = -T.a.x * sn + T.a.z * c;
}

// ---------------------------------------------------------------------------------------------- sparks
function spark(x, y, z, vx, vy, vz, life, size, c, grav) {
  let s = null;
  for (let i = 0; i < S.sparks.length; i++) if (S.sparks[i].life <= 0) { s = S.sparks[i]; break; }
  if (!s) return;
  s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz; s.life = s.max = life; s.size = size; s.c = c; s.grav = grav;
}
function burst(x, y, z, n, speed, c, up, life) {
  if (S.quality === 0) n = Math.ceil(n / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2 - 0.2, v = speed * (0.4 + Math.random() * 0.8), ce = Math.cos(e);
    spark(x, y, z, Math.cos(a) * ce * v, Math.sin(e) * v + up, Math.sin(a) * ce * v, (life || 0.45) * (0.6 + Math.random() * 0.7), 0.012 + Math.random() * 0.01, c, 9.8);
  }
}
function stepSparks(dt) {
  for (let i = 0; i < S.sparks.length; i++) {
    const s = S.sparks[i];
    if (s.life <= 0) continue;
    s.life -= dt;
    if (s.life <= 0) continue;
    s.vy -= s.grav * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    if (s.y < 0.03 && s.grav > 0) { s.y = 0.03; s.vy *= -0.35; s.vx *= 0.6; s.vz *= 0.6; }
    const k = s.life / s.max, hot = k > 0.6 ? s.c.white : k > 0.3 ? s.c.pale : s.c.s;
    glow(s.x, s.y, s.z, s.size * (0.5 + k), s.size * (0.5 + k), hot, Math.min(1, k * 2.2), 1, 2.2, 0, 1);
  }
}

/** A dark puff that rises and thins: what a badly hurt or falling drone trails (pooled, the oldest makes way). */
function puff(x, y, z, k) {
  const s = S.smoke[S.smokeAt]; S.smokeAt = (S.smokeAt + 1) % S.smoke.length;
  s.x = x + (Math.random() - 0.5) * 0.06 * k; s.y = y; s.z = z + (Math.random() - 0.5) * 0.06 * k;
  s.vx = (Math.random() - 0.5) * 0.25; s.vy = 0.55 + Math.random() * 0.35; s.vz = (Math.random() - 0.5) * 0.25; s.life = s.max = 0.75 + Math.random() * 0.4; s.size = (0.1 + Math.random() * 0.05) * k;
}
function stepSmoke(dt) {
  for (let i = 0; i < S.smoke.length; i++) {
    const s = S.smoke[i];
    if (s.life <= 0) continue;
    s.life -= dt;
    if (s.life <= 0) continue;
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.vy *= 1 - 0.6 * dt;
    const k = s.life / s.max, size = s.size * (1 + 1.9 * (1 - k));
    glow(s.x, s.y, s.z, size, size, T.black, Math.min(1, k * 1.6) * Math.min(1, (1 - k) * 6), 0.35, 0, 0, 2.5);
  }
}

// ---------------------------------------------------------------------------------------------- actors
/** A number from 0 to 1 that belongs to an id: who somebody is (uniform, build, kit, how worn), the same in every frame and every match. */
export function kinOf(id) { let h = 2166136261; const s = String(id); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15; return (h >>> 0) / 4294967296; }
const part = (k, n) => (k * n) % 1;                 // another number of the same somebody
/** Which uniform (index into LOOKS) and which kit somebody wears. The numbers are picked for the bots' ids (b1, b2, ...): the first is olive, the first four wear four uniforms, of eight each uniform twice, and no two of twelve are the same man. */
const WORN = [1, 2, 0, 3];
export const lookOf = (kin) => WORN[Math.floor(part(kin, 261) * 4) % 4];
export const kitOf = (kin) => Math.floor(part(kin, 42) * 4) % 4;
/** Which of three glasses, masks and helmet colours: the first bot plain, the first four each unlike the others in two of them. */
export const tintsOf = (kin) => [16, 17, 194].map((n) => Math.floor(part(kin, n) * 3) % 3);
function makeActor(p) {
  return {
    id: p.id, p, kind: -1, rig: null, seen: 0, seed: Math.random(), kin: kinOf(p.id), fresh: true, accX: 0, accZ: 0, away: false, mo: null, crouch: 0, brace: 0,
    x: 0, z: 0, vx: 0, vz: 0, spd: 0, dirX: 0, dirZ: -1, accLean: 0, moveW: 0, phase: Math.random(), bodyYaw: 0, legYaw: 0, tw: 0, turn: 0, back: false, pitch: 0,
    ads: 0, alert: 0, weapon: 'pulse', kick: 0, kickSide: 1, rec: 0, recAmp: 1, flare: 0, shotAt: -9,
    flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitHead: false, hitZone: 'body', downWay: 0, look: null, gunX: 0, gunY: 1.4, gunZ: 0, gunQ: null, handP: null, handQ: null, flash: 0, hurtByMe: -9, hitP: [0, 0, 0], hitAt: -9, mark: [0, 0, 0], markAt: -9, casts: false /* it is in the shadow map now (floor.js asks) */,
    state: 0, downAt: -9, downHead: false, sparked: 0, spawnAt: -9, wasAlive: false,
    shield: 0, shieldHit: 0, hadShield: false, guard: 0, over: 0, plate: 0, known: 0, poor: 0, exact: false, hp: 1, was: 0, wasAt: -9, light: newLight(),
    reach: 0, legReach: 0, tint: -1, col: null, foe: true, dist: 10, mx: 0, my: 2.15, mz: 0, pt: new Float32Array(21),
    hullYaw: 0, yawRate: 0, antP: 0, antR: 0, hurt: 0, sput: 0, smokeT: 0, accent: 0,
    size: 1, hover: false, bossId: undefined, boss: null, perkId: undefined, perk: null, can: null, spin: 0,
    plateName: null, plateBot: -1, plateAr: false, plateVague: false, plateText: '', plateKey: '', floorAt: -9, floorK: 0,
  };
}
const ALIVE = 0, DOWN = 1, GONE = 2;
function addActor(p) {
  const a = makeActor(p);
  S.byId.set(p.id, a); S.list.push(a);
  return a;
}
function dropActor(i) {
  const a = S.list[i];
  if (a.rig) releaseRig(a.rig);
  if (a.can) releaseCan(a.can);
  S.byId.delete(a.id); S.list.splice(i, 1);
}
function syncPlayer(p) {
  if (p.isMe || p.id === S.G.meId || p.outside) return;      // outside: a bot who waits until there is room for him (Bots.seat)
  const a = S.byId.get(p.id) || addActor(p);
  a.p = p; a.seen = S.tick;
}
function startDown(a, head, now) {
  if (a.state === DOWN) return;
  if (a.kind === K_TROOP) { a.state = DOWN; a.downAt = now; a.downHead = !!head; a.downWay = a.boss && BOSS_FALL[a.bossId] ? BOSS_FALL[a.bossId][0] : Trooper.pickWay(a, !!head, Math.random()); a.sparked = 0; a.flash = 0.5 * blink(); a.shield = a.guard = 0; return; }
  a.state = DOWN; a.downAt = now; a.downHead = !!head; a.downWay = head ? 2 : a.seed * 7 % 1 > 0.45 ? 0 : 1; a.sparked = 0; a.flash = blink(); a.shield = 0; a.guard = 0;
}
const WAS_S = 0.35;                          // seconds the lost piece of a health bar stands still before it runs out
function startSpawn(a, now) { a.state = ALIVE; a.spawnAt = now; a.fresh = true; a.flinch = a.flinchK = a.kick = a.rec = a.flash = 0; if (a.mo) Trooper.reset(a.mo); }

function stepActor(a, dt, now) {
  const p = a.p, G = S.G, px = num(p.rx, num(p.x, 0)), pz = num(p.rz, num(p.z, 0));
  if (p.boss !== a.bossId) { a.bossId = p.boss; a.boss = p.boss ? bossOf(p.boss) || BOSS_ANY : null; a.accent = p.boss ? BOSSES.findIndex((b) => b.id === p.boss) + 1 : 0; a.plateName = null; }
  if (p.perk !== a.perkId) { a.perkId = p.perk; a.perk = p.perk ? (Object.prototype.hasOwnProperty.call(PERKS, p.perk) ? PERKS[p.perk] : PERK_ANY) : null; a.plateName = null; }
  const kind = a.perk ? K_PERK : p.bot > 0 || !S.ar ? (Trooper.ready() ? K_TROOP : p.bot > 0 ? K_DRONE : K_OP) : K_MARK;
  if (kind !== a.kind) {
    if (a.rig) { releaseRig(a.rig); a.rig = null; }
    if (a.can) { releaseCan(a.can); a.can = null; }
    a.kind = kind; a.fresh = true;
    if (kind === K_PERK) a.can = acquireCan(); else if (kind !== K_MARK) a.rig = acquireRig(kind);
  }
  const boss = kind === K_DRONE || kind === K_TROOP ? a.boss : null, sc = boss ? clamp(num(boss.size, 1.8), 1, 3) : 1, slow = kind === K_TROOP ? (boss && BOSS_FALL[a.bossId] ? BOSS_FALL[a.bossId][1] : 1) : boss ? 1.6 : 1;
  const drone = kind === K_DRONE;
  a.size = sc; a.hover = drone;                // drones hover in both worlds (SPEC 13.21)
  a.foe = isFoe(p);
  const tint = a.perk ? a.perk.tint : boss ? boss.tint : tintOf(p, a.foe);
  if (tint !== a.tint) { a.tint = tint; a.col = colours(tint); }
  const dxc = px - S.camX, dzc = pz - S.camZ;
  a.dist = Math.sqrt(dxc * dxc + dzc * dzc);
  const hpNow = clamp(num(p.hp, RULES.hp) / Math.max(1, num(p.hpMax, RULES.hp)), 0, 1);
  if (hpNow < a.hp - 0.01) { a.was = Math.max(a.was, a.hp); if (S.time - a.wasAt > WAS_S) a.wasAt = S.time; }      // what the hit took stays white for a moment
  a.hp = hpNow < a.hp ? hpNow : damp(a.hp, hpNow, 14, dt);
  if (a.was > 0 && now - a.wasAt > WAS_S) { a.was -= 1.6 * dt; if (a.was <= a.hp) a.was = 0; }
  if (kind === K_PERK) { unhidden(stepPerk, a, p, px, pz, dt, now); return; }

  // life cycle (events drive it; the player view is the fallback)
  const alive = p.alive !== false;
  if (a.fresh && a.state === ALIVE && !alive) { if (now - num(p.diedAt, -9) < 1.2) { a.state = DOWN; a.downAt = num(p.diedAt, now); a.sparked = 9; } else a.state = GONE; }
  if (a.fresh && alive && now - num(p.spawnedAt, -9) < 0.5) a.spawnAt = num(p.spawnedAt, now);
  if (!a.fresh) {
    if (a.wasAlive && !alive) startDown(a, false, now);
    if (!a.wasAlive && alive && a.state !== ALIVE) startSpawn(a, now);
  }
  a.wasAlive = alive;
  if (alive && a.state === GONE) a.state = ALIVE;
  if (a.state === DOWN && now - a.downAt > (kind === K_TROOP ? TROOP_LIE : 1.3) * slow) a.state = GONE;

  // plates and markers (friends and bosses always; foes while targeted or freshly hurt by me)
  const tgt = G.self && G.self.target && G.self.target.id === p.id;
  let showPlate = a.state === ALIVE && (!a.foe || tgt || !!boss || now - Math.max(a.hurtByMe, 0) < 2 && a.hurtByMe > 0);
  // behind a real sofa or wall: the picture cuts the figure itself, and a plate over it would say who is there
  if (S.ar && kind !== K_MARK && showPlate && S.ctx.mods.Room && S.ctx.mods.Room.ready && S.ctx.mods.Room.share(p, sc) < SEEN) showPlate = false;
  // every fact once (SPEC 13.18). While the results stand the names are in their table, and nothing hangs over anybody. A bot in my sights has its
  // health under the dot on the play screen, from the frame it comes into them until half a second after (Hud.aims): no second bar and no name over
  // its head meanwhile. Through a scope the play screen shows no such line, so there the plate stays. A person keeps the plate, and a boss its card.
  const Hud = S.ctx.mods ? S.ctx.mods.Hud : null;
  if (G.phase === 'end' || (kind === K_MARK && G.phase === 'countdown' && G.clock.walk)) showPlate = false;      // nor while friends walk apart (15.9)
  else if (p.bot > 0 && !boss && Hud && Hud.aims && Hud.aims(p.id)) { showPlate = false; a.plate = 0; }
  a.plate = damp(a.plate, showPlate ? 1 : 0, showPlate ? 16 : 7, dt);

  if (kind === K_MARK) { placeMark(a, p, dt, now); a.fresh = false; unhidden(drawMarker, a, p, now); return; }
  const rig = a.rig, mesh = rig.mesh;
  if (a.state === GONE) { mesh.visible = a.casts = false; a.x = px; a.z = pz; a.fresh = false; return; }

  // motion
  const yawT = num(p.ryaw, num(p.yaw, 0)), pitchT = clamp(num(p.rpitch, num(p.pitch, 0)), -80, 80) * DEG;
  const sx = (px - a.x) / sc, sz = (pz - a.z) / sc, step = Math.hypot(sx, sz);      // in the rig's own metres: a boss takes long strides
  if (a.fresh || step * sc > 3) {
    a.vx = a.vz = a.spd = 0; a.bodyYaw = a.hullYaw = yawT; a.legYaw = yawT + 20; a.pitch = pitchT; a.moveW = 0; a.turn = 0; a.accLean = 0; a.yawRate = 0; a.accX = a.accZ = 0;
  } else if (a.state === ALIVE) {
    const k = 1 - Math.exp(-10 * dt), ovx = a.vx, ovz = a.vz;
    a.vx += (sx / dt - a.vx) * k; a.vz += (sz / dt - a.vz) * k;
    a.spd = Math.min(8, Math.hypot(a.vx, a.vz));
    a.phase = (a.phase + step / (kind === K_TROOP ? Trooper.stride(a.spd) : stride(a.spd))) % 1;
    const turned_ = angDiff(yawT, a.bodyYaw) * (1 - Math.exp(-(boss && kind === K_TROOP ? 9 : 16) * dt)); a.bodyYaw += turned_;
    if (kind === K_TROOP) a.yawRate = damp(a.yawRate, turned_ / dt, 9, dt);
    a.pitch = damp(a.pitch, pitchT, 14, dt);
    if (drone) {                                // the hull follows the aim a beat behind the head and the emitter
      const hd = angDiff(a.bodyYaw, a.hullYaw), turned = hd * (1 - Math.exp(-(boss ? 3.4 : 5.5) * dt));
      a.hullYaw += Math.abs(hd - turned) > 75 ? hd - Math.sign(hd) * 75 : turned;
      a.yawRate = damp(a.yawRate, turned / dt, 8, dt);
    }
    const yr = a.bodyYaw * DEG, cy = Math.cos(yr), sy = Math.sin(yr);
    const vf = a.vx * sy - a.vz * cy, vr = a.vx * cy + a.vz * sy;
    if (a.spd > 0.25) { a.dirX = vr / a.spd; a.dirZ = -vf / a.spd; }
    if (kind === K_TROOP) { const gx = (a.vx - ovx) / dt, gz = (a.vz - ovz) / dt; a.accX = damp(a.accX, gx * cy + gz * sy, 14, dt); a.accZ = damp(a.accZ, gz * cy - gx * sy, 14, dt); }      // actor space: +x right, -z forward
    // lean into acceleration, straighten when braking
    const acc = ((a.vx - ovx) * a.vx + (a.vz - ovz) * a.vz) / (Math.max(0.5, a.spd) * dt);
    a.accLean = damp(a.accLean, clamp(acc * 0.012, -0.1, 0.12), 6, dt);
    a.moveW = damp(a.moveW, ease((a.spd - 0.3) / 0.8), 9, dt);
    if (a.moveW > 0.3) {
      const al = Math.atan2(vr, vf) / DEG;
      if (Math.abs(al) > 112) a.back = true; else if (Math.abs(al) < 78) a.back = false;
      const off = clamp(a.back ? angDiff(al, 180) : al, -52, 52);
      a.legYaw += angDiff(a.bodyYaw + off + 6, a.legYaw) * (1 - Math.exp(-9 * dt)); a.turn = 0;
    } else {
      const d = angDiff(a.bodyYaw + 20, a.legYaw);
      if (a.turn <= 0 && Math.abs(d) > 38) a.turn = 1e-3;
      if (a.turn > 0) { a.legYaw += d * (1 - Math.exp(-11 * dt)); a.turn += dt / 0.34; if (a.turn >= 1) a.turn = 0; }
    }
  } else { a.spd = damp(a.spd, 0, 6, dt); a.moveW = damp(a.moveW, 0, 5, dt); a.yawRate = damp(a.yawRate, 0, 6, dt); }
  a.x = px; a.z = pz;
  a.tw = a.hover ? 0 : clamp(angDiff(a.legYaw, a.bodyYaw), -85, 85) * DEG;
  if (a.state === ALIVE && WEAPONS[p.w]) a.weapon = p.w;

  // decays
  a.kick = damp(a.kick, 0, 30, dt); a.rec = damp(a.rec, 0, 9, dt); a.flare = damp(a.flare, 0, 13, dt);
  a.flinch = damp(a.flinch, 0, 6.5, dt); a.flinchK = damp(a.flinchK, 0, 15, dt); a.flash = damp(a.flash, 0, 13, dt);
  a.hurt = damp(a.hurt, a.state === ALIVE ? (boss ? clamp((0.3 - a.hp) / 0.2, 0, 1) : clamp((0.5 - a.hp) / 0.3, 0, 1)) : 0, 4, dt);
  const firing = now - a.shotAt < 1.6 || now - num(p.lastShot, -9) < 1.6;
  a.ads = damp(a.ads, p.ads || firing ? 1 : 0, 9, dt);
  a.alert = damp(a.alert, firing || a.flinch > 0.05 ? 1 : 0, 5, dt);
  a.guard = damp(a.guard, p.guard && a.state === ALIVE ? 1 : 0, 8, dt);
  a.over = damp(a.over, p.over && a.state === ALIVE ? 1 : 0, 6, dt);
  const sh = p.shield > 0 && a.state === ALIVE;
  if (a.hadShield && !sh && a.state === ALIVE) { if (a.rig && a.shieldHit > 0.05) burst(a.pt[6], a.pt[7], a.pt[8], 9, 2.6, STEEL, 0.7, 0.32); }      // shot away, not just timed out
  a.hadShield = sh;
  a.shield = damp(a.shield, sh ? 1 : 0, sh ? 14 : 20, dt); a.shieldHit = damp(a.shieldHit, 0, 7, dt);

  if (kind === K_TROOP) { drawTrooper(a, p, rig, boss, slow, now, dt, tgt); a.fresh = false; return; }

  // pose
  const u = rig.u, td = (now - a.downAt) / slow, ts = now - a.spawnAt, c = a.col, L = S.lit;      // a boss goes down slowly
  if (drone) {
    poseDrone(a, now, a.state === ALIVE ? ts : 9);
    a.antP = damp(a.antP, clamp(-1.5 * (Q.leanX + Q.pitch) + 0.6 * a.flinchK * a.pushZ, -0.7, 0.7), 5, dt);
    a.antR = damp(a.antR, clamp(-1.5 * (Q.leanZ + Q.roll) - 0.6 * a.flinchK * a.pushX, -0.7, 0.7), 5, dt);
  } else { poseBase(a, now); poseRecoilFlinch(a); }
  let cut = 2, mix = 0, edge = 0.1, vis = 1;
  if (a.state === DOWN) {
    if (drone) { poseDroneDown(a, td); cut = 1.12 - 1.2 * ease((td - 0.62) / 0.62); mix = 0.82; edge = 0.12; vis = Math.max(0, 1 - td / 0.4) * (calmer() || Math.sin(td * 70 + a.seed * 9) > -0.2 ? 1 : 0.15); downSparks(a, td); }
    else { poseOpDown(a, td); cut = 1.08 - 1.16 * ease((td - 0.5) / 0.72); mix = 0.1; edge = 0.07; vis = Math.max(0, 1 - td / 0.7); if (td > 0.5 && Math.random() < dt * 26) spark(a.x + (Math.random() - 0.5) * 0.5, 0.2 + Math.random() * 1.2, a.z + (Math.random() - 0.5) * 0.5, 0, 0.9, 0, 0.6, 0.03, c, -0.6); }
  } else if (ts < 0.5) { cut = -0.05 + 1.2 * ease(ts / 0.42); mix = 0.06; edge = 0.07; vis = clamp((cut * 1.9 - 1.62) / 0.16, 0, 1); }
  if (drone) solveDrone(a, rig); else solvePose(a, rig);

  // rig
  mesh.visible = true;
  mesh.position.set(a.x, 0, a.z); mesh.rotation.y = -a.bodyYaw * DEG; mesh.scale.setScalar(sc);
  const wantHi = S.quality > 0 && a.dist < ((S.quality > 1 ? 9 : 6) + (rig.hi ? 2 : 0)) * sc;
  const wantBoss = drone && !!boss;             // a boss wears the model with the boss parts; its rig gives it back afterwards
  if (wantHi !== rig.hi || wantBoss !== rig.boss) { rig.hi = wantHi; rig.boss = wantBoss; mesh.geometry = geometryFor(kind, wantHi, wantBoss); }
  const casts = a.casts = S.quality > 1 && a.state === ALIVE && a.dist < (mesh.castShadow ? 28 : 26);
  mesh.castShadow = casts;
  // what this module lights itself follows the camera's light (S.lit; neutral on the range): reflections, own glow, rim
  rig.mat.envMapIntensity = 0.75 * L.env;
  const gl = (drone ? 1.05 : 0.95) * (boss ? 1.35 : 1) * vis * (1 + 2.6 * a.flare) * L.glow, dim = a.state === DOWN ? vis : 1;
  u.uAccent.value.copy(c.l);
  u.uGlow.value.copy(c.l).multiplyScalar(gl);
  u.uRim.value.set(lerp(c.l.r, 1, 0.3) * L.r, lerp(c.l.g, 1, 0.3) * L.g, lerp(c.l.b, 1, 0.3) * L.b, (0.24 + 1.5 * a.over + (ts < 0.6 ? 1.6 * (1 - ts / 0.6) : 0)) * dim * L.rim);
  u.uEdge.value.copy(c.l).lerp(c.white, 0.12);
  u.uFxA.value.set(cut, mix, edge, boss ? dim : 0);
  u.uFxB.value.set(a.flash, a.guard, S.uTime.value + a.seed * 10, a.over);
  u.uSel.value.set(drone ? (EMIT[a.weapon] || EMIT.pulse).sel : (GUNS[a.weapon] || GUNS.pulse).sel, drone ? (boss ? 4 : clamp(p.bot | 0, 1, 3)) : 0, wantBoss ? a.accent : 0);
  const skin = p.bot ? '' : p.skin || 'stock';                // people show the finish they wear; drones keep service grey
  if (skin !== rig.skin || (rig.fin && rig.fin.style === 'holo')) paintGun(rig, skin, now);

  // attachments
  const fade = a.state === DOWN ? clamp(1 - (td - 0.55) / 0.6, 0, 1) : ts < 0.4 ? ts / 0.4 : 1;
  const hy = a.pt[7] / sc - 0.2, spread = clamp((1.05 - hy) * 0.5, 0, 0.3);
  const sk = (S.ar ? 1.18 : 1) * sc;
  shadow(a.pt[6], a.pt[8], (0.52 + spread) * sk, (0.4 + spread) * sk, -(a.bodyYaw * DEG + a.tw), (S.ar ? 0.66 : 0.5) * fade * (casts ? 0.5 : 1) * L.shade * ownShade(a));
  // visor halo: fake bloom that also keeps the team colour readable at range; only from the front
  const vx = S.camX - a.pt[0], vy = S.camY - a.pt[1], vz = S.camZ - a.pt[2], vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
  const facing = ease(((a.pt[9] * vx + a.pt[10] * vy + a.pt[11] * vz) / vl + 0.15) / 0.6) * vis;
  if (facing > 0.01) {
    const far = clamp((a.dist - 8) / 30, 0, 1);
    glow(a.pt[0], a.pt[1], a.pt[2], (0.5 + 0.5 * a.flare) * sc, (0.26 + 0.3 * a.flare) * sc, c.s, facing * (0.3 + 0.25 * far + 0.9 * a.flare) * L.glow, 0, 5 + 5 * far, 0.22 * sc, 0.4);
  }
  if (boss) {                                 // the boss stands in its own light: a slow ring on the ground and a glow behind it
    const pu = 0.5 + 0.5 * Math.sin(now * 2.6 + a.seed * 9), wave = (now * 0.45 + a.seed) % 1;
    ring(a.x, a.z, (0.95 + 0.05 * pu) * sc, c.s, (0.5 + 0.2 * pu) * fade, 0.1, 0.14);
    ring(a.x, a.z, (0.95 + 1.1 * wave) * sc, c.s, 0.42 * (1 - wave) * fade, 0.05, 0);
    glow(a.pt[6], a.pt[7], a.pt[8], 1.9 * sc, 2.5 * sc, c.s, (0.2 + 0.07 * pu) * fade * vis, 0, 0, -0.7 * sc, 0.3);
  }
  if (drone && fade > 0.02) {                 // thruster wash under the column, a light under each pod, a ring on the floor
    const fl = 0.75 + 0.25 * Math.sin(now * 31 + a.seed * 20), tx = a.pt[12], ty = a.pt[13], tz = a.pt[14];
    const surge = a.state === ALIVE && ts < 0.7 ? 1 - ts / 0.7 : 0, on = fl * fade * vis * L.glow * (1 - 0.35 * a.hurt * (Math.sin(now * 23 + a.seed * 5) > 0.2 ? 1 : 0));
    glow(tx, ty - 0.1 * sc, tz, (0.46 + 0.3 * surge) * sc, (0.66 + 0.5 * surge) * sc, c.s, (0.42 + 0.5 * surge) * on, 0.25, 0, 0, 0.35);
    glow(tx, ty + 0.02 * sc, tz, 0.2 * sc, 0.16 * sc, c.pale, 0.8 * on, 0.8, 3, 0.05, 0.5);
    if (S.quality > 0) {
      glow(a.pt[15], a.pt[16] - 0.04 * sc, a.pt[17], 0.17 * sc, 0.24 * sc, c.s, 0.5 * on, 0.4, 0, 0.05, 0.4);
      glow(a.pt[18], a.pt[19] - 0.04 * sc, a.pt[20], 0.17 * sc, 0.24 * sc, c.s, 0.5 * on, 0.4, 0, 0.05, 0.4);
    }
    ring(a.pt[12], a.pt[14], (0.36 + 0.05 * fl + 0.5 * surge) * sc, c.s, (0.24 + 0.4 * surge) * on, 0.5, 0.25);
    const smoking = a.state === ALIVE ? a.hurt > 0.3 : td < 0.85;
    if (smoking) {                            // badly hurt it drops sparks and trails dark smoke; so does one that is going down
      const o = a.seed > 0.5 ? 18 : 15, live = a.state === ALIVE;
      a.sput += dt * (live ? a.hurt * 2.4 : 0); a.smokeT += dt;
      if (a.sput >= 1) { a.sput -= 1; burst(a.pt[o], a.pt[o + 1] + 0.14 * sc, a.pt[o + 2], 2, 1.5, c, 0.4, 0.35); }
      if (a.smokeT > (S.quality > 0 ? 0.08 : 0.16)) { a.smokeT = 0; puff(a.pt[live ? o : 6], a.pt[(live ? o : 6) + 1] + 0.2 * sc, a.pt[(live ? o : 6) + 2], sc); }
    }
  }
  if (a.over > 0.02) {
    const pu = 0.75 + 0.25 * Math.sin(now * 13 + a.seed * 9);
    glow(a.pt[6], a.pt[7] - 0.12 * sc, a.pt[8], 1.55 * sc, 2.25 * sc, c.s, 0.5 * a.over * pu, 0.5, 0, -0.4 * sc, 0.3);
    ring(a.x, a.z, (0.7 + 0.08 * pu) * sc, c.s, 0.5 * a.over * pu, 0.3, 0.3);
    if (Math.random() < dt * 14 * a.over) spark(a.pt[3], a.pt[4], a.pt[5], (Math.random() - 0.5) * 1.4, Math.random() * 1.2, (Math.random() - 0.5) * 1.4, 0.3, 0.03, c, 3);
  }
  if (a.guard > 0.02) ring(a.x, a.z, (0.62 + 0.05 * Math.sin(now * 5 + a.seed * 6)) * sc, c.s, 0.55 * a.guard * fade, 0.16, 0.12);
  if (a.plate > 0.02) { if (boss) drawBossPlate(a, p); else if (tgt) S.late = a; else drawPlateFor(a, p, a.pt[6], 2.0, a.pt[8], false); }
  a.fresh = false;
}
const TROOP_LIE = 2.9;                        // seconds from the tag until a figure is gone: down in one, still, then it fades
// how each of the five goes down (troopmove WAYS) and how long it takes compared with a man
const BOSS_FALL = { anvil: [0, 1.7], mauler: [4, 1.25], lancer: [2, 1.4], tempest: [1, 1.45], colossus: [3, 2.0] };
const PLATE_AT = [0.62, 0.32];                // shares of a leader's strength at which its two loose plates are shot off
const FR = { ok: false };
/** Is any of it in the picture? Bigger while it throws a shadow that may reach the picture. */
function inView(a, r) {
  if (!FR.ok) return true;
  FR.s.center.set(a.x, 0.95 * a.size, a.z); FR.s.radius = r * a.size; return FR.f.intersectsSphere(FR.s);
}
/** An armed figure (render/trooper.js, troopmove.js): pose, material values, contact shadows, what it carries over its head. */
function drawTrooper(a, p, rig, boss, slow, now, dt, tgt) {
  if (rig.tier !== S.quality) { rig.mesh.visible = false; dropRig(rig); rig = a.rig = acquireRig(K_TROOP); }
  const R_ = S.R.renderer, u = rig.u, mesh = rig.mesh, sc = a.size, c = a.col, L = S.lit, td = (now - a.downAt) / slow, ts = now - a.spawnAt, down = a.state === DOWN, m = a.mo || (a.mo = Trooper.memory());
  if (a.fresh) Trooper.reset(m);
  m.want = Trooper.shapeOf(WEAPONS[a.weapon]); a.brace = 0; a.crouch = p.crouch ? 1 : 0;
  if (boss && !down) {                        // armour: two plates go as its strength does
    const hp = clamp(num(p.hp, 1) / Math.max(1, num(p.hpMax, 1)), 0, 1);
    for (let i = 0; i < 2; i++) {
      if (hp > PLATE_AT[i] + 0.05 && m.plate[i].s) { m.plate[i].s = 0; } else if (hp <= PLATE_AT[i] && !m.plate[i].s) { Trooper.breakPlate(a, i, a.pushX, a.pushZ); if (!a.fresh) { burst(a.pt[6], a.pt[7], a.pt[8], 14, 3.4, c, 1.4, 0.45); a.flash = 1; } else m.plate[i].s = 2; }
    }
  }
  const casts = a.casts = S.quality > 1 && a.dist < (mesh.castShadow ? 17 : 15);
  if (!down && !inView(a, casts ? 3.4 : 1.5)) { mesh.visible = a.casts = false; a.away = true; return; }        // nobody sees it: no bones, no draw. muzzle() asks for them if a shot needs them
  if (a.away) { a.away = false; Trooper.reset(m); }
  mesh.visible = true; mesh.position.set(a.x, 0, a.z); mesh.rotation.y = -a.bodyYaw * DEG; mesh.scale.setScalar(sc);
  const lod = Trooper.levelFor(a.dist / sc, S.pxTan / 422, S.quality, rig.lod), bid = boss ? a.bossId : '';
  Trooper.move(a, u.uB.value, Math.min(0.1, dt) / Math.sqrt(sc), now, ts, down, td);
  const kit = boss ? 0 : kitOf(a.kin);
  if (lod !== rig.lod || rig.boss !== bid || rig.gun !== m.gun || rig.kit !== kit) { rig.lod = lod; rig.boss = bid; rig.gun = m.gun; rig.kit = kit; mesh.geometry = Trooper.geometry(lod, m.gun, bid, kit, rig.tier === 1); if (rig.hull) rig.hull.geometry = mesh.geometry; }
  if (!a.look || a.bossLook !== a.bossId) { a.bossLook = a.bossId; a.look = (boss && BOSS_LOOKS[a.bossId]) || LOOKS[lookOf(a.kin)]; a.tints = boss ? undefined : tintsOf(a.kin); a.wear = [0.15 + 0.75 * part(a.kin, 37), 0.78 + 0.22 * part(a.kin, 53), 0.9 + 0.18 * part(a.kin, 71)]; }
  const skin = p.bot ? '' : p.skin || 'stock';                // people show the finish they wear
  if (rig.look !== a.look || rig.tint !== a.tint || rig.skin !== skin) { rig.look = a.look; rig.tint = a.tint; rig.skin = skin; Trooper.dress(u, a.look, c.l, skin && skin !== 'stock' ? finishOf(skin) : null, a.wear, a.tints); }
  mesh.castShadow = casts;
  if (rig.tier > 1) rig.mat.envMapIntensity = rig.soft.envMapIntensity = (L.mix || 1.4) * L.env;
  const fade = down ? 1 - ease((td - (TROOP_LIE - 0.75)) / 0.7) : ease(ts / 0.4), live = down ? Math.max(0, 1 - td / 0.35) * (calmer() || Math.sin(td * 70 + a.seed * 9) > -0.2 ? 1 : 0.1) : 1;
  u.uFade.value = fade; mesh.material = fade < 0.999 ? rig.soft : rig.mat;
  // a thin line round the figure in the team colour: enough to say "part of the game", never a glow. Faint when it stands right in front of you,
  // full where a figure is small or the place is dark
  // (on the two lower steps the figure's own shader draws the line, on fewer dots of a smaller man: it grows later there)
  const near = lerp(S.ar ? 0.3 : 0.4, 1, ease((a.dist / sc - 1.2) / (S.ar ? 5 : 3.2))), away = ease((a.dist - 8) / 14), far = rig.tier > 1 ? away : away * away, dark = Math.max(0.9 * L.dim, clamp((0.62 - L.level) / 0.3, 0, 1)), line = Math.max(far, dark), ratio = R_.getPixelRatio ? R_.getPixelRatio() : 1;
  const off = a.dist * 422 / (sc * Math.max(84, S.pxTan)), small = ease((off - 7) / 6), ln = lineOf(rig.tier, off, line, dark, L.level, T.line);
  const st = 0.6 * a.shield, kr = lerp(0.12, 1, st), lit = 0.55 + 0.45 * Math.min(1.2, L.level);                         // armour on: the outline goes from the team's colour to steel
  u.uRim.value.set(lerp(c.l.r, 0.9, kr) * L.r * lit, lerp(c.l.g, 0.95, kr) * L.g * lit, lerp(c.l.b, 1, kr) * L.b * lit, Math.min(1, ln[0] * (1 + 0.5 * a.shield + 1.5 * a.shieldHit) * near * (0.35 + 0.65 * live) + 0.8 * a.over + (ts < 0.7 ? 0.9 * (1 - ts / 0.7) : 0)));
  if (rig.tier) {                                                                    // far: the second figure draws the line (on the middle tier it is part of the first), near: the shader
    const share = lod > (rig.hull ? 1 : 2) ? Trooper.hullShare(a.dist / sc, S.pxTan / 422, rig.tier) : 0; if (rig.hull) { const h = rig.hull.material.uniforms.uRim.value; rig.hull.visible = share > 0.01; h.copy(u.uRim.value); h.w *= share; } else u.uRing.value = share; u.uRim.value.w *= 1 - share;
  }
  // the lamp and the patch are cloth and plastic in the light of the place; they glow a little only where nothing else would show whose side it is on
  // a hit: near by light on the spot and a thin edge, so the man stays a solid man; where he is small the whole of him lights up, or nobody would see it
  u.uWear.value.w = ln[1];
  u.uFx.value.set(Math.max(a.flash * 0.45, lerp(0.9, rig.tier ? 1.7 : 2.4, small) * lightNow(a.light, S.time, calmer(), LIT, true).hit), a.guard, live * (0.05 + 0.6 * Math.max(far, dark) + 2.5 * a.flare) * L.glow, live * Math.max(0.5 * dark, 0.7 * far));
  u.uCut.value.set(clamp(3.6 * a.dist / (sc * S.pxTan * ratio), 0.004, 0.25), clamp(1.7 - 317 * a.dist / (sc * S.pxTan * ratio), 0, 1), lerp(0.007, rig.tier ? 0.028 : 0.035, small), rig.tier ? lerp(0.12, 0.2, small) : 0.35);
  if (rig.tier) { T.a.fromArray(a.pt).applyMatrix4(S.R.world.matrixWorld).sub(T.b.setFromMatrixPosition(S.R.camera.matrixWorld)); u.uRim.value.w = Math.min(1, u.uRim.value.w * Math.max(1, (1 + veilOf(S.ar ? S.R.roomLight : null, T.a.x, T.a.y, T.a.z, u.uVeil.value)) * (0.42 + 0.48 * line) / ln[0])); }      // his outline stands out from his lit edge: twice the plain line, not twice the stronger one
  if (rig.tier) u.uMark.value.set(a.mark[0], a.mark[1], a.mark[2], clamp((2.2 - S.time + a.markAt) / 1.2, 0, 1));
  // contact shadows: one under each foot, a wide soft one under the body; lying down only the wide one. Where the floor draws
  // a figure's shade (floor.js: the pool, the soles and what the light casts) these draw only the rest: far off, or where it does not run
  const lying = down ? ease((td - 0.4) / 0.5) : 0, al = (S.ar ? 0.8 : 0.65) * fade * (casts && !S.ar ? 0.7 : 1) * L.shade * ownShade(a), legs = -(a.bodyYaw * DEG + a.tw);
  const hx = (a.pt[6] + a.pt[18]) / 2, hz = (a.pt[8] + a.pt[20]) / 2;
  shadow(lerp(a.pt[18], hx, lying), lerp(a.pt[20], hz, lying), lerp(0.40, 0.42, lying) * sc, lerp(0.36, 0.95, lying) * sc, lying > 0.5 ? Math.atan2(a.pt[6] - a.pt[18], a.pt[8] - a.pt[20]) : legs, al * lerp(0.62, 0.95, lying));
  if (a.dist < 24) for (let i = 12; i < 18; i += 3) {
    const up = clamp(a.pt[i + 1] / (0.22 * sc), 0, 1); if (up < 1) shadow(a.pt[i], a.pt[i + 2], (0.115 + 0.06 * up) * sc, (0.20 + 0.05 * up) * sc, legs, al * 1.25 * (1 - up) * (1 - lying));
  }
  if (down && a.sparked === 0) { a.sparked = 1; const h = a.downHead ? 0 : 6; burst(a.pt[h], a.pt[h + 1], a.pt[h + 2], boss ? 18 : 5, boss ? 3 : 1.8, c, 0.8, 0.3); }
  if (boss && down && a.sparked === 1 && td > 0.95) { a.sparked = 2; for (let i = 0; i < 6; i++) puff(a.pt[6] + (Math.random() - 0.5) * sc, 0.12, a.pt[8] + (Math.random() - 0.5) * sc, sc); }       // it comes down hard
  if (a.plate > 0.02) { if (boss) drawBossPlate(a, p); else if (tgt) S.late = a; else drawPlateFor(a, p, a.pt[6], 2.0, a.pt[8], false); }
}
/** Bones of a figure nobody looks at, only because its shot starts at its muzzle. */
function poseAway(a) { const keep = a.rig.u.uB.value; a.away = false; Trooper.reset(a.mo); Trooper.move(a, keep, 0.016, S.time, 9, false, 0); a.away = true; }
const DOWN_SPARKS = [0, 0.11, 0.27, 0.5];
function downSparks(a, td) {
  const at = DOWN_SPARKS, c = a.col;
  while (a.sparked < at.length && td >= at[a.sparked]) {
    const first = a.sparked === 0, head = a.downHead && first;
    const k = a.size, n = (first ? 9 : 5) * (a.boss ? 2 : 1);
    burst(a.pt[head ? 0 : 6], head ? a.pt[1] - 0.12 * k : a.pt[7] + (0.05 - a.sparked * 0.12) * k, a.pt[head ? 2 : 8], n, (first ? 3.6 : 2.4) * Math.sqrt(k), c, head ? 3 : 1.2, 0.5);
    a.sparked++;
  }
  if (td < 0.5 && Math.random() < 0.3) glow(a.pt[6], a.pt[7] + 0.1, a.pt[8], 0.5 * a.size, 0.5 * a.size, c.pale, 0.5 * Math.random(), 0.3, 4, 0.25, 0.5);
}
const SEEN = 0.2;                                             // share of a figure real things must leave in sight for its plate to be shown
const BOSS_ANY = { size: 1.8, tint: HOSTILE.int }, PERK_ANY = { id: '', name: '', text: '', tint: 0xe9eee4 };
const PERK_Y = 1.1, PERK_GAP = Math.tan(24 * DEG);          // canister centre (m); upgrade targets stand 24 degrees apart (SPEC 13.4)
/** Upgrade target (SPEC 13.4): a hex canister that turns and bobs, with its card above it. Never a drone, never a body. */
function stepPerk(a, p, px, pz, dt, now) {
  const can = a.can, mesh = can.mesh, u = can.u, c = a.col;
  if (a.fresh) { a.spawnAt = now; a.spin = a.seed * 6; a.plate = 0; }
  a.x = px; a.z = pz; a.fresh = false;
  if (p.alive === false) { mesh.visible = a.casts = false; a.state = GONE; return; }
  a.state = ALIVE;
  a.spin = (a.spin + dt * 0.8) % (Math.PI * 2);
  const ts = now - a.spawnAt, grow = ease(ts / 0.45), pulse = 0.5 + 0.5 * Math.sin(now * 3.1 + a.seed * 6), y = PERK_Y + 0.05 * Math.sin(now * 1.7 + a.seed * 6);
  mesh.visible = true; mesh.position.set(px, y, pz); mesh.rotation.y = a.spin;
  u.uAccent.value.copy(c.l); u.uGlow.value.copy(c.l).multiplyScalar(1.5 + 0.5 * pulse);
  u.uRim.value.set(lerp(c.l.r, 1, 0.3), lerp(c.l.g, 1, 0.3), lerp(c.l.b, 1, 0.3), 0.3 + (ts < 0.7 ? 1.5 * (1 - ts / 0.7) : 0));
  u.uCan.value.set(-2 * a.spin, ts < 0.5 ? 1.1 * grow : 2, S.uTime.value + a.seed * 10, ts < 0.5 ? 0.5 * (1 - grow) : 0);
  a.pt[6] = px; a.pt[7] = y; a.pt[8] = pz;
  shadow(px, pz, 0.4, 0.4, 0, (S.ar ? 0.5 : 0.4) * grow);
  ring(px, pz, 0.52 + 0.04 * pulse, c.s, (0.45 + 0.2 * pulse) * grow, 0.14, 0.1);
  glow(px, y, pz, 1.2, 1.45, c.s, (0.24 + 0.1 * pulse) * grow, 0, 0, -0.35, 0.35);
  glow(px, y, pz, 0.34, 0.34, c.pale, 0.55 * grow, 0.6, 6, 0.3, 0.4);            // still a dot of its colour far away
  if (Math.random() < dt * 5) { const an = Math.random() * 6.283; spark(px + Math.cos(an) * 0.3, y - 0.35 + Math.random() * 0.5, pz + Math.sin(an) * 0.3, 0, 0.45, 0, 0.8, 0.024, c.soft, -0.4); }
  a.plate = damp(a.plate, S.G.phase === 'end' ? 0 : 1, 10, dt);       // the results have their own words
  if (a.plate > 0.02) drawPerkPlate(a, p, px, pz);
}
/** The gap to the nearest other upgrade as the camera sees it (tangent of the angle): 24 degrees from where they were
 *  offered, less for someone who has stepped back or to the side since. */
function perkGap(a) {
  const ax = a.x - S.camX, az = a.z - S.camZ, al = Math.sqrt(ax * ax + az * az) || 1;
  let best = PERK_GAP;
  for (let i = 0; i < S.list.length; i++) {
    const b = S.list[i]; if (b === a || b.kind !== K_PERK || b.state !== ALIVE) continue;
    const bx = b.x - S.camX, bz = b.z - S.camZ, bl = Math.sqrt(bx * bx + bz * bz) || 1;
    const cos = (ax * bx + az * bz) / (al * bl), t = cos > 0.01 ? Math.sqrt(Math.max(0, 1 - cos * cos)) / cos : PERK_GAP;
    if (t < best) best = t;
  }
  return best;
}
/** Name and what it does, never wider than the gap between two targets as I see them, nor than the room the outer
 *  two have on the stage when I face the middle one. Where that leaves the sentence too small to read (someone who
 *  has stepped well back from the fan) the card is the name alone, larger: what it does is on the plate under the
 *  sights of whoever aims at it. */
const PERK_BRIEF = 0.4;
function drawPerkPlate(a, p, x, z) {
  const def = a.perk;
  if (a.plateName !== p.name) { a.plateName = p.name; a.plateText = def.name ? def.name.toUpperCase() : cleanName(p.name); a.plateKey = 'P|' + (def.id || a.plateText); }
  const gap = S.pxTan * perkGap(a), room = Math.max(84, Math.min(gap * 0.95, S.uRes.value.x - 2 * gap - 10));
  const brief = !!def.text && S.perkBw > 0 && room / Math.max(120, S.perkBw) < PERK_BRIEF;
  const s = plateSlot(brief ? a.plateKey + '|n' : a.plateKey, a.plateText, 0, false, CARD_PERK, brief ? '' : def.text, def.id);
  if (!s) return;
  const sc = Math.min(clamp(1.3 - a.dist / 22, 0.8, 1.12) * S.ui, room / Math.max(120, brief ? S.perkNw : S.perkBw));
  CARD[0] = PERK_Y + (brief ? 0.4 : 0.52); CARD[1] = sc; CARD[2] = -1; CARD[3] = 0;
  putCard(a, s, x, z);
}
/** One card quad (mode 6) for actor a from atlas slot s. Height, scale, bar fill and flash come in CARD, not as
 *  arguments: V8 boxes every float argument of a call it does not inline. */
const CARD = new Float32Array(4);
function putCard(a, s, x, z) {
  const b = S.over, c = a.col.s;
  if (b.n >= b.max) return;
  const A = b.arr, o = b.n++ * STRIDE, h = SLOT_H * CARD[1];
  A[o] = x; A[o + 1] = CARD[0]; A[o + 2] = z; A[o + 3] = SLOT_W * CARD[1]; A[o + 4] = h; A[o + 5] = 6;
  A[o + 6] = c.r; A[o + 7] = c.g; A[o + 8] = c.b; A[o + 9] = a.plate;
  A[o + 10] = s.x / AT_W; A[o + 11] = 1 - (s.y + SLOT_H) / AT_H; A[o + 12] = SLOT_W / AT_W; A[o + 13] = SLOT_H / AT_H;
  A[o + 14] = CARD[2]; A[o + 15] = CARD[3]; A[o + 16] = s.hw; A[o + 17] = 0; A[o + 18] = h * 0.5 + 3; A[o + 19] = 0;
}
/** A boss's card: its name over a wide health bar (hp / hpMax), always shown, above the head. */
function drawBossPlate(a, p) {
  if (a.plateName !== p.name) { a.plateName = p.name; a.plateText = cleanName(p.name); a.plateKey = 'B|' + a.plateText; }
  const s = plateSlot(a.plateKey, a.plateText, 0, false, CARD_BOSS, '', '');
  if (!s) return;
  const low = a.hp < 0.2 ? 0.2 + 0.2 * Math.sin(S.time * 10) : 0;
  CARD[0] = a.size * 2.0; CARD[1] = clamp(1.16 - a.dist / 90, 0.84, 1.16) * S.ui * 0.86; CARD[2] = a.hp; CARD[3] = Math.max(a.flash * 0.7, low);
  putCard(a, s, a.x, a.z);
}
/** Name, hp bar (and distance in AR) on a dark plate, with a chevron underneath; a drone's is thin and has no plate
 *  behind it (drawThinPlate). Sizes are stage pixels. */
function drawPlateFor(a, p, x, y, z, ar) {
  const H = S.ctx.mods ? S.ctx.mods.Hud : null;
  if (ar && H && H.marked && H.marked(p.id)) return;        // OUT and BACK IN stand in the same place
  if (ar && Lock.near && Lock.id === p.id) return;          // at arm's length, "Too close. Step back.": I should see their face, not a plate
  const bot = p.bot | 0, vague = ar && Lock.id === p.id && Lock.vague;      // vague: two of us fit as well, so the plate says no name
  const safe = ar && !bot && !!p.guard;                       // just back in, nobody can hurt them: a small shield beside the name, which jumps when a shot arrives
  if (a.plateName !== p.name || a.plateBot !== bot || a.plateAr !== ar || a.plateSafe !== safe || a.plateVague !== vague) {    // strings are built only when the label changes
    a.plateName = p.name; a.plateBot = bot; a.plateAr = ar; a.plateSafe = safe; a.plateVague = vague; a.plateText = vague ? '' : cleanName(p.name); a.plateKey = a.plateText + '|' + bot + (ar ? '|ar' : '') + (safe ? '|safe' : '');
  }
  const s = plateSlot(a.plateKey, a.plateText, bot, ar, 0, '', safe ? 'safe' : '');
  if (!s) return;
  const G = S.G, me = G.self, gd = me ? Math.hypot(x - me.x, z - me.z) : a.dist, d = a.dist, c = a.col;
  const sc = ar ? markScale(d, !a.foe) : clamp(1.12 - d / 70, 0.78, 1.12) * (d < 4 ? Math.min(1.3, 4 / Math.max(2, d)) : 1);
  const lk = ar && Lock.on(p.id) ? Lock.of(p.id).k : 0;                 // the camera has them: the plate is sure of its place (SPEC 13.10)
  const w = 138 * sc, h = 34.5 * sc, top = a.foe && !ar ? 2 : 4, man = a.kind === K_MARK, al = a.plate * (man ? lerp(a.known * (1 - 0.3 * a.poor), 1, lk) : 1);
  const poor = man ? a.poor * (1 - lk) : 0, wob = poor * (0.5 + 0.5 * Math.sin(S.time * 4 + a.seed * 6));
  const cw = (ar ? 24 + 14 * poor + 8 * wob : 13) * sc + 8 * poor, chh = (ar ? 14 + 4 * poor : 8) * sc + 8 * poor, bob = (ar ? Math.sin(S.time * 3.2 + a.seed * 6) * 2.5 * sc : 0) + (safe ? 8 * a.shieldHit * sc : 0);
  const thin = bot > 0 && !ar ? 1 : 0;            // a drone's plate is thin and light (SPEC 13.21)
  // a bot's name does not lie under what the play screen has written (the news line, a boss's bar, the card of the 3-2-1): two things in one place are read as neither
  if (bot > 0 && H && H.written && S.R.toScreen) { S.R.toScreen(x, y, z, ON); if (!ON.behind && H.written(ON.x - w * 0.5, ON.y - (chh + 2 + bob + h * (p.shield > 0 ? 0.92 : 0.8)), ON.x + w * 0.5, ON.y)) return; }
  put(S.over, x, y, z, cw, chh, 5, c.s.r, c.s.g, c.s.b, al, 0, 0, 0, 0, (ar ? 2.3 : thin ? 1.2 : 1.5) * sc, poor, 0, 0, chh * 0.5 + 2 + bob, thin);
  const low = a.hp < 0.3 ? 0.6 + 0.4 * Math.sin(S.time * 12) : 1;
  put(S.over, x, y, z, w, h, top, c.s.r * low, c.s.g * low, c.s.b * low, al, s.x / AT_W, 1 - (s.y + SLOT_H) / AT_H, SLOT_W / AT_W, SLOT_H / AT_H, Math.min(0.999, a.hp) + Math.floor(a.was * 64), gd, s.hw, ar && (!man || a.exact || lk > 0.5) ? s.dx : -1, chh + 2 + bob + h * (p.shield > 0 ? 0.42 : 0.3), armourBits(thin, p.shield));
}
/** Everybody the camera sees (SPEC 13.10): a thin mark round the body, and the name where the game is sure of it and no plate of theirs says it already. Opponents have sharp corners, team-mates round ones,
 *  and both the colour of their side; whoever nobody knows is neutral. Before all plates in the batch: they lie over it. */
const LINE = 0.9, CORNER = 0.24, NAME_K = 0.5, NEUTRAL = TEAM[0].int;      // px: half the width of the line; a corner's share of the mark's width; stage px to one of the atlas
function drawSeen() {
  const Hud = S.ctx.mods ? S.ctx.mods.Hud : null;
  for (const m of Seen.list) {
    if (!m.on || m.k < 0.01) continue;
    const c = colours(m.side && m.like ? tintOf(m.like, m.side > 0) : NEUTRAL).s, len = clamp(m.w * CORNER, 6, 22), round = m.side < 0 ? Math.min(len * 0.9, m.w * 0.4) : 1.5;
    put(S.free, m.x, m.y, m.z, m.w + 8, m.h + 8, 8, c.r, c.g, c.b, m.k * 0.92, m.w / 2, m.h / 2, len, round, LINE * S.ui, 0, 0, 0, 0, 0);
    if (m.nk < 0.02) continue;
    const a = S.byId.get(m.who), p = a && a.p; if (!p || (a.plate > 0.02 && (a.known > 0.02 || Lock.on(p.id))) || (Hud && Hud.marked && Hud.marked(p.id))) continue;
    if (a.seenName !== p.name) { a.seenName = p.name; a.seenText = cleanName(p.name); a.seenKey = 'N|' + a.seenText; }
    const s = plateSlot(a.seenKey, a.seenText, 0, true, CARD_NAME, '', ''), sc = NAME_K * S.ui; if (!s) continue;
    put(S.free, m.nx, m.ny, m.nz, SLOT_W * sc, SLOT_H * sc, 6, c.r, c.g, c.b, m.k * m.nk, s.x / AT_W, 1 - (s.y + SLOT_H) / AT_H, SLOT_W / AT_W, SLOT_H / AT_H, -1, 0, 0, m.beside * (s.bw * sc / 2 + 5), 0, 0);
  }
}
const WHERE = { x: 0, z: 0, yaw: 0, dist: 0, off: 0, sure: 0 };
/** Where does the marker of a real person stand (SPEC 13.24)? Where he was seen, moved as his phone has moved since, or where GPS is exact enough for the distance. Nobody knows: it fades where it was, for a name over
 *  an empty place is worse than none. exact: the camera has him, or that is known to a sixth of the way: then the plate says the metres. */
function placeMark(a, p, dt, now) {
  const w = Where.place(p, now, WHERE); if (w.sure) { a.x = w.x; a.z = w.z; a.poor = w.sure === IN_SIGHT ? 0 : clamp((w.off / Math.max(0.5, w.dist) - 0.1) * 4, 0, 1); }
  a.exact = w.sure === IN_SIGHT || (w.sure > 0 && w.off < 0.15 * w.dist); a.known = damp(a.known, w.sure ? 1 : 0, w.sure ? 16 : 7, dt);
}
/** Real person in AR: no body, a floating marker where he stands, softer and wider when that is not known so well.
 *  While the camera has them in my sights (SPEC 13.10) the plate hangs over the person in the picture instead, and the
 *  pad on the ground makes way. Someone whose place nobody knows is only drawn while the camera has them. */
function drawMarker(a, p, now) {
  drawLight(a, p, now);
  if (a.plate < 0.02 || p.alive === false) return;
  const here = a.known > 0.02, lk = Lock.anchor(p.id, a.x, 2.15, a.z, here, MK), gps = here ? a.known * (1 - lk) : 0;
  a.mx = MK[0]; a.my = MK[1]; a.mz = MK[2];
  if (!here && lk < 0.02) return;
  if (lk > 0) { const d = Lock.of(p.id).dist; a.dist = here ? lerp(a.dist, d, lk) : d; }
  const poor = a.poor, c = a.col, pulse = 0.5 + 0.5 * Math.sin(now * (2.2 + 2.5 * poor) + a.seed * 6);
  const al = a.plate * (1 - 0.35 * poor), tgt = S.G.self && S.G.self.target && S.G.self.target.id === p.id;
  if (tgt) S.late = a; else drawPlateFor(a, p, a.mx, a.my, a.mz, true);
  if (gps > 0.02) {                                         // where they stand: a soft pad that swells and breathes when that is vague
    const pad = (0.55 + 1.5 * poor) * (1 + 0.12 * pulse * poor);
    ring(a.x, a.z, pad, c.s, al * gps * (0.6 - 0.25 * poor), lerp(0.2, 0.5, poor), 0.16 + 0.12 * pulse * poor);
    glow(a.x, 2.15, a.z, (0.7 + 1.5 * poor) * (1 + 0.2 * pulse * poor), 0.55 + 0.5 * poor, c.s, al * gps * (0.2 + 0.16 * poor * pulse), 0, 30, 0, 0.5);
  }
}
const MK = [0, 0, 0], LIT = { hit: 0, grow: 0, veil: 0, sweep: 0 }, ON = { x: 0, y: 0, behind: false };
/** A real person was hit, is out or is back: light in the shape of somebody standing, where the camera has them (SPEC 13.20). It
 *  comes before the plates in the batch, so nothing that is read lies under it, and the blaster in my hands is in front of it. */
function drawLight(a, p, now) {
  const L = a.light;
  if (p.alive === false) { if (!L.out) wentOut(L, now - (now - num(p.diedAt, -9) < 0.5 ? 0 : 9)); } else if (L.out) cameBack(L, now);      // the events say it first; a player who joined late has only the players' list
  lightNow(L, now, calmer(), LIT, false, !!p.guard && p.alive !== false);
  if (!(LIT.hit > 0 || LIT.veil > 0 || LIT.edge > 0) || !Lock.on(p.id)) return;
  const B = Lock.of(p.id).body;                               // the lock's, or that of a mark beside the dot: one draw call for all
  put(S.over, B.x, B.y, B.z, B.w * 1.5 + 24, B.h * 1.2 + 24, 7, 1, 1, 1, B.k, B.w, B.h, LIT.hit, LIT.grow, LIT.veil, LIT.sweep, clamp(B.h * 0.06, 7, 18), LIT.edge, 0, 0);
}

// ---------------------------------------------------------------------------------------------- events
/** The place (arena) on a figure's cloth where a round met it, on the figure as it was modelled -> a.mark. */
function markOf(a, x, y, z) {
  const t = a.bodyYaw * DEG, c = Math.cos(t), s = Math.sin(t), dx = (x - a.x) / a.size, dz = (z - a.z) / a.size;
  Trooper.bindPlace(a.rig.u.uB.value, dx * c + dz * s, y / a.size, dz * c - dx * s, a.mark); a.hitP[0] = x; a.hitP[1] = y; a.hitP[2] = z; a.hitAt = S.time;
}
const drawnMan = (a) => a && a.kind === K_TROOP && a.rig && a.mo && !a.away;
function onShot(e) {
  const h = e && e.hit, v = h && h.kind === 'player' && h.p ? S.byId.get(h.id) : null, w0 = e && e.mine ? 0.02 : 0.2;
  if (drawnMan(v)) markOf(v, h.p[0] - e.d[0] * w0, h.p[1] - e.d[1] * w0, h.p[2] - e.d[2] * w0);
  const a = e && S.byId.get(e.by);
  if (!a || a.kind === K_PERK) return;
  if (S.time - a.shotAt < 0.02) return;   // one kick per trigger pull, however many pellets
  const w = WEAPONS[e.w];
  a.recAmp = w ? clamp(0.55 + w.kick[0] * 0.26, 0.6, 2) : 1;
  if (a.mo) Trooper.shot(a.mo, a.recAmp * (a.boss ? 0.6 : 1), Math.random() < 0.5 ? -1 : 1, S.time);
  a.kick = 1; a.rec = Math.min(1.5, a.rec + 0.45 * a.recAmp); a.flare = blink(); a.shotAt = S.time; a.kickSide = Math.random() < 0.5 ? -1 : 1;
  if (w) a.weapon = e.w;
}
const ZONE_Y = { head: 1.62, belly: 1.0, legs: 0.5 };
function onDamage(e) {
  const a = e && S.byId.get(e.to);
  if (!a) return;
  if (e.mine) a.hurtByMe = S.time;
  if (a.kind === K_PERK) return;
  if (a.kind === K_MARK) { if (e.absorbed > 0) a.shieldHit = 1; struck(a.light, S.time, clamp(0.5 + num(e.amt, 0) / 60, 0.5, 1) * (e.mine ? 1 : 0.7)); return; }
  const G = S.G, src = e.mine || e.by === G.meId ? G.self : G.players.get(e.by);
  let dx = 0, dz = 0;
  if (src) { dx = a.x - num(src.rx, num(src.x, a.x)); dz = a.z - num(src.rz, num(src.z, a.z)); }
  const l = Math.hypot(dx, dz), yr = a.bodyYaw * DEG, cy = Math.cos(yr), sy = Math.sin(yr);
  if (l > 0.05) { dx /= l; dz /= l; a.pushX = dx * cy + dz * sy; a.pushZ = -dx * sy + dz * cy; } else { a.pushX = 0; a.pushZ = 1; }
  const soaked = e.absorbed > 0 && !(e.amt > 0);
  if (e.absorbed > 0) { a.shieldHit = 1; if (a.rig && !a.away) burst(a.pt[6] - dx * 0.2, a.hitHead || e.zone === 'head' ? a.pt[1] : a.pt[7] + (Math.random() - 0.5) * 0.2, a.pt[8] - dz * 0.2, 4, 2.4, STEEL, 0.5, 0.22); }
  const amp = clamp(num(e.amt, 12) / 34, 0.5, 1) * (soaked ? 0.25 : 1) * (a.boss ? 0.4 : 1), k = a.size;      // a boss barely flinches
  a.flinch = Math.max(a.flinch, amp); a.flinchK = Math.max(a.flinchK, amp); a.hitHead = e.zone === 'head'; a.hitZone = e.zone || 'body';
  if (a.mo && !soaked && num(e.amt, 0) >= 28 && !a.boss) Trooper.shove(a.mo, a.pushX * 0.17 * amp, a.pushZ * 0.17 * amp);      // a heavy hit: it has to catch itself
  if (!soaked) {
    a.flash = blink(); if (a.kind === K_TROOP) struck(a.light, S.time, e.mine ? 1 : 0.6);      // the figure itself lights up, as a friend does in the camera picture
    if (drawnMan(a)) {                        // where: the round has said it, or (blade, blast) the side it came from
      if (S.time - a.hitAt > 1) markOf(a, a.x - dx * 0.2 * k, (ZONE_Y[e.zone] || 1.25) * k, a.z - dz * 0.2 * k);
      a.markAt = S.time; a.hitAt = -9; if (e.zone === 'body') burst(a.hitP[0], a.hitP[1], a.hitP[2], 4, 2, STEEL, 0.5, 0.16);      // chips of the plate he wears there
    }
    if (a.kind === K_DRONE && a.col) burst(a.x - dx * 0.25 * k, (a.hitHead ? 1.62 : 1.15 + Math.random() * 0.25) * k, a.z - dz * 0.25 * k, 3, 2.2, a.col, 0.8, 0.3);
  }
}
function onSoaked(e) { const a = e && S.byId.get(e.id); if (a && a.kind === K_MARK) a.shieldHit = 1; }      // their shield jumps (drawPlateFor)
/** The first beat (SPEC 13.20): my shot is at them, the host has not said a word yet. */
function onMaybe(e) { const a = e && S.byId.get(e.id); if (a && a.kind === K_MARK) touched(a.light, S.time); }
function onReload(e) {
  const a = e && S.byId.get(e.by);
  if (a && a.mo) Trooper.reload(a.mo, S.time, num(e.dur, 1.8));
}
function onKill(e) {
  const a = e && S.byId.get(e.to);
  if (a && a.rig) startDown(a, e.head, S.time);
  else if (a && a.kind === K_MARK) { struck(a.light, S.time, 1); wentOut(a.light, S.time); }
}
function onSpawn(e) {
  const a = e && S.byId.get(e.id);
  if (a) { startSpawn(a, S.time); a.was = 0; cameBack(a.light, S.time); }
}
function onHitConfirm(e) {
  const a = e && S.byId.get(e.to);
  if (!a) return;
  a.hurtByMe = S.time;
  if (a.kind === K_MARK && (e.kill || a.p.alive !== false)) Lock.landed(a.p.id, S.time, !!e.kill);
}
function clearAll() { for (let i = S.list.length - 1; i >= 0; i--) dropActor(i); }

// ---------------------------------------------------------------------------------------------- module
/** Is it time to fetch the figures' file? Quietly after a moment on the home screen, so the first match opens with them and
 *  not with their stand-ins; with the match itself on a phone that is told to save data. */
export const figuresDue = (phase, sinceStart, saver) => (phase === 'home' ? sinceStart >= 2.5 && !saver : !!phase);

export const Actors = {
  init(ctx, R) {
    S.ok = false;
    if (!R || !R.world || typeof THREE === 'undefined') return;
    S.ctx = ctx; S.G = ctx.G; S.R = R; S.View = ctx.View;
    makeTemps();
    S.quality = num(R.quality, 2); S.env = (R.roomLight && R.roomLight.env) || R.env || null;
    S.uRes = { value: new THREE.Vector2(844, 390) };
    S.atlas = makeAtlas();
    const uni = { uRes: S.uRes, uAtlas: { value: S.atlas.tex }, uSolid: S.uSolid, uAtlasPx: { value: new THREE.Vector2(AT_W, AT_H) } };
    S.ground = makeBatch(48, -6, uni); S.over = makeBatch(288, 30, uni); S.free = makeBatch(80, 31, uni); onTop(S.free.mesh);
    R.world.add(S.ground.mesh, S.over.mesh, S.free.mesh);
    for (let i = 0; i < 96; i++) S.sparks.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.04, c: null, grav: 9.8 });
    for (let i = 0; i < 40; i++) S.smoke.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.1 });
    const bus = ctx.bus;
    bus.on('shot', onShot); bus.on('maybe', onMaybe); bus.on('soaked', onSoaked); bus.on('damage', onDamage); bus.on('kill', onKill); bus.on('spawn', onSpawn); bus.on('hitconfirm', onHitConfirm); bus.on('reload', onReload);
    bus.on('phase', (e) => { if (e && (e.to === 'home' || e.to === 'lobby')) clearAll(); });
    S.ok = true;
    warmGeometry();
    Trooper.onReady(() => {                   // build a few figures before the first one is seen; Engine's warm.js finds them hidden in the scene and makes their shaders ready, a few ms a frame
      if (S.pools[K_TROOP].length) return;
      const n = [];
      for (let i = 0; i < 3; i++) { const g = makeRig(K_TROOP); g.mesh.geometry = Trooper.geometry(i, 'rifle', ''); if (i === 1) g.mesh.material = g.soft; n.push(g); }
      n.forEach((g) => { g.mesh.visible = false; }); S.pools[K_TROOP].push(...n);
    });
  },

  update(dt, now) {
    if (!S.ok) return;
    const G = S.G, R = S.R;
    if (S.homeAt < 0) S.homeAt = now;
    if (figuresDue(G.phase, now - S.homeAt, !!(navigator.connection && navigator.connection.saveData))) Trooper.want();
    dt = clamp(num(dt, 0.016), 1e-4, LONGEST);
    S.time = now; S.tick++;
    S.uTime.value = now % 600;
    S.ar = R.isAR !== undefined ? !!R.isAR : G.world === 'ar';
    S.uSolid.value = S.ar ? 0.5 : 0;
    S.quality = num(R.quality, 2);
    S.uRes.value.set(S.View ? S.View.w || 844 : 844, S.View ? S.View.h || 390 : 390);
    S.ui = clamp(S.uRes.value.y / 390, 0.92, 1.35);                       // cards grow a little with the stage
    S.pxTan = R.camera ? 0.5 * S.uRes.value.y * R.camera.projectionMatrix.elements[5] : 422;      // stage px per unit of view tangent
    { const env = (R.roomLight && R.roomLight.env) || R.env || null; if (env !== S.env) setEnv(env); }                 // what the place itself looks like all round, where the engine has it
    if (R.camera) {
      R.world.worldToLocal(T.cam.setFromMatrixPosition(R.camera.matrixWorld));
      S.camX = T.cam.x; S.camY = T.cam.y; S.camZ = T.cam.z;
    }
    readLight(dt);
    if (Trooper.ready()) { figureLight(R); if (G.phase !== 'play') keepSteps(); }
    S.ground.n = 0; S.over.n = 0; S.free.n = 0;
    if (G.phase === 'countdown' || G.phase === 'play' || G.phase === 'end') G.players.forEach(syncPlayer);
    for (let i = S.list.length - 1; i >= 0; i--) {
      const a = S.list[i];
      if (a.seen === S.tick) continue;
      if (a.kind === K_PERK && a.state === ALIVE && a.col) burst(a.x, a.pt[7], a.z, 8, 1.8, a.col.soft, 0.5, 0.4);     // taken or timed out: it fizzles
      dropActor(i);
    }
    S.late = null; Seen.update(dt, now, R); if (S.ar) drawSeen();
    for (let i = 0; i < S.list.length; i++) stepActor(S.list[i], dt, now);
    if (S.late) { const a = S.late, mk = a.kind === K_MARK; if (mk) unhidden(drawPlateFor, a, a.p, a.mx, a.my, a.mz, true); else drawPlateFor(a, a.p, a.pt[6], 2.0, a.pt[8], false); }
    stepSmoke(dt);
    stepSparks(dt);
    flushBatch(S.ground); flushBatch(S.over); flushBatch(S.free);
  },

  /** World (arena-space) muzzle position of a drawn drone / operator, for tracers. Returns false when unknown. */
  muzzle(id, out) {
    const a = S.byId.get(id);
    if (!a || !a.rig || a.state !== ALIVE || !out) return false;
    if (a.away) poseAway(a);
    out.x = a.pt[3]; out.y = a.pt[4]; out.z = a.pt[5];
    return true;
  },
  /** A drawn figure by its player's id, for the floor's shadows: its joints (pt), kind, place (x, z) and state. Nothing when it is not drawn. */
  figure(id) { return S.byId.get(id) || null; },
  /** The floor draws the shade under this figure this frame, k of it (1 near, 0 where its own fades out): the blobs here draw the rest. */
  floorShade(id, k) { const a = S.byId.get(id); if (a) { a.floorAt = S.tick; a.floorK = clamp(k, 0, 1); } },
  /** Internal state, for tests and demos only. */
  debug() { return S; },
  /** Counters for tests and demos. */
  stats() {
    return { trooper: Trooper.info(), actors: S.list.length, rigs: S.rigs, cans: S.cans, ground: S.ground ? S.ground.n : 0, overlay: S.over ? S.over.n + S.free.n : 0,
      tris: S.geo.map((g) => (g ? g.userData.tris : 0)), buildMs: Math.round(S.buildMs), reach: S.list.reduce((m, a) => Math.max(m, a.reach), 0),
      legReach: S.list.reduce((m, a) => Math.max(m, a.legReach), 0) };
  },
};
/** The light the camera sees, as the engine reports it: ctx.mods.Engine.camLight = { level, r, g, b } (level 1 is
 *  neutral, about 0.35 a dark room, about 1.6 sunlight; r, g, b a gentle tint around 1). Read once a frame, over the
 *  camera only, eased so nothing pops; absent, malformed or on the range it is neutral. What follows it (SPEC 13.21):
 *  reflections one for one, the rim light most of the way and in its tint, the machine's own glow a little, the blob
 *  shadow on the floor part of the way. Plates and cards do not: they are read, not lit. */
function readLight(dt) {
  const L = S.lit, E = S.ar && S.ctx.mods ? S.ctx.mods.Engine : null, cl = E ? E.camLight : null;
  let tl = 1, tr = 1, tg = 1, tb = 1;
  if (cl && typeof cl === 'object' && num(cl.level, 0) > 0 && cl.level < 100) {
    tl = clamp(cl.level, 0.25, 2); tr = clamp(num(cl.r, 1), 0.6, 1.4); tg = clamp(num(cl.g, 1), 0.6, 1.4); tb = clamp(num(cl.b, 1), 0.6, 1.4);
  }
  const k = 1 - Math.exp(-5 * dt);
  L.level += (tl - L.level) * k; L.r += (tr - L.r) * k; L.g += (tg - L.g) * k; L.b += (tb - L.b) * k;
  // an engine that lights with the room itself (SPEC 13.20) carries part of the level in its exposure: what the
  // machines mirror takes the lamps' share then, and comes out at the room's level like their lit sides
  L.env = E && typeof E.lampShare === 'function' ? E.lampShare(L.level) : L.level;
  L.glow = lerp(1, L.level, 0.25); L.rim = lerp(1, L.level, 0.7); L.shade = clamp(lerp(1, L.level, 0.6), 0.5, 1.3); L.dim = dimOf(S.ar, L.level);
}
/** The line round a man. off: how far away he is, in metres as they look in a picture 90 degrees wide (a scope brings him near); line: 0 near and bright .. 1 far off or in the dark;
 *  dark: 0..1; level: how light the place is. -> out[0] how strong it is; out[1] how much of it may fall inside him, on folds, belt and weapon (0: round him alone).
 *  From three to five steps away on it is stronger on the two lower tiers by day, and on all of them in the dark: there it goes round him and no longer lies in his folds, and that alone
 *  was less of his side's colour than the version before had. Inside him it falls only where he is so small that nobody sees a fold any more, sooner in the dark, and from eight metres on where it
 *  is nearly black: there the weapon before his chest is what one sees first. */
export function lineOf(tier, off, line, dark, level, out) {
  const from = ease(off - 2.2), lo = tier > 1 ? 0.42 : 0.42 + 0.14 * ease((off - 2.2) / 1.7);
  out[0] = lo + (0.9 - lo) * line + 0.14 * from * dark;
  out[1] = Math.max(clamp((off - 19 + 11 * dark) / (16 - 6 * dark), 0, 1), 0.8 * dark * clamp((0.66 - level) / 0.12, 0, 1) * clamp((off - 3.2) / 2, 0, 1));
  return out;
}
const HUE = [1, 1, 1];
/** What a light is multiplied by where it falls on a figure: in a bright place 1, in a dim one it keeps 30 % of its colour and all of its brightness. A camera
 *  shows a room by one warm lamp in one colour, and cloth in the whole of that colour sinks into the wall behind it. r, g, b: the light. */
export function hueLeft(r, g, b, dim, out = []) {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (!(dim > 0) || !(y > 0)) { out[0] = out[1] = out[2] = 1; return out; }
  HUE[0] = r; HUE[1] = g; HUE[2] = b; const t = tintShare(HUE, 1 - 0.7 * dim, out);
  t[0] /= Math.max(r, 0.05 * y); t[1] /= Math.max(g, 0.05 * y); t[2] /= Math.max(b, 0.05 * y); return t;
}
/** How much of each light a figure takes. In the yard its own sun and sky as they are. Over the camera picture less of the
 *  even light from all sides, or a figure stands there pale and flat, like a sticker on the room; what is left has a side,
 *  and folds and pouches go dark. In a dark room the soft light from where you stand comes back: it must stay readable. */
export function figureMix(ar, level, against = 0, sky = 0) {
  if (!ar) return { env: 1.4, fill: 0.34, lamps: 1, key: 1 };
  // under the open sky by day (sky 1) the ground and the sky light the shaded side, and a phone lifts its shadows: nobody is near black in the sun
  const out = clamp(sky, 0, 1);
  // the light from all round flattens cloth and bleaches it, so most of the shape comes from the lamp; and a bright picture
  // (level above 1) must not make a man glow against the wall behind him
  const calm = level > 1 ? (1 + 0.25 * (level - 1)) / level : 1;
  // against the light (the camera looks at a window: against 1) the side one sees has only what the room throws back, and the
  // engine has made everything dark for it already: the soft light comes back there too, or a man is a black shape before the glass
  return { env: 0.42 * calm * (1 + 0.5 * against) * (1 + 0.35 * out), fill: lerp(lerp(lerp(0.34, 0.09, ease((level - 0.4) / 0.5)), 0.34, against), 0.3, out) + 0.1 * dimOf(true, level), lamps: 0.7 * calm * (1 + 0.25 * against) * (1 + 0.6 * out), key: 0.8 * calm };
}
/** A man before a bright window (hook H1: RL.glare(x, y, z) = how much brighter than the room the picture is in that direction, 0..1; RL.glareCol its colour): the veil a lens lays over
 *  everything dark there (his head most, his legs hardly: windows and the sky are up), and how much more of it gets round his edge if the light comes from behind him. x, y, z: from the
 *  camera to his head. Near by (3 m) next to nothing of the veil: he fills the glass himself, and is dark in every photo; the edge stays. Up to 0.6 there is none and at 1 all of it: the picture is coarse, and a head that is only near a bright corner of it stands before something dark. No number from the engine: nothing. -> 0..1 */
export function veilOf(RL, x, y, z, out) {
  const l = Math.hypot(x, y, z) || 1, c = RL && RL.glareCol, k = c && RL.glare ? ease(((+RL.glare(x / l, y / l, z / l) || 0) - 0.6) * 2.5) : 0, d = RL && RL.dir;
  const n = Math.max(0.05, ease((l - 1.8) / 4.2)), g = 0.045 * k * n; out.set(0, 0, 0, 0); if (k > 0) out.set(c.r * g, c.g * g, c.b * g, d ? (2.5 / n + 2.5) * clamp((d.x * x + d.y * y + d.z * z) / l, 0, 1) : 0);
  return k;
}
/** What the light material of the figures needs: the scene's lamps as numbers, and where the picture ends. */
function figureLight(R) {
  const L = S.lit, U = Trooper.LIGHT, cam = R.camera;
  if (!S.lamps || S.time - S.lampAt > 1) { S.lampAt = S.time; S.lamps = []; if (R.scene) for (const o of R.scene.children) if (o.isDirectionalLight || o.isHemisphereLight || o.isAmbientLight) S.lamps.push(o); }
  U.uSunCol.value.setRGB(0, 0, 0); U.uSky.value.setRGB(0, 0, 0); U.uGround.value.setRGB(0, 0, 0); let best = 0;
  for (const o of S.lamps) {
    if (!o.visible) continue;
    if (o.isDirectionalLight) { if (o.intensity > best) { best = o.intensity; U.uSunCol.value.copy(o.color).multiplyScalar(o.intensity); U.uSunDir.value.copy(o.position).sub(o.target.position).normalize(); } } else {
      T.tone.copy(o.color).multiplyScalar(o.intensity); U.uSky.value.add(T.tone); if (o.groundColor) T.tone.copy(o.groundColor).multiplyScalar(o.intensity); U.uGround.value.add(T.tone);
    }
  }
  const M = figureMix(S.ar, L.level, R.roomLight && R.roomLight.view < 1 ? clamp((1 - R.roomLight.view) / 0.25, 0, 1) : 0, (R.roomLight && R.roomLight.sky) || 0); U.uSunCol.value.multiplyScalar(M.key); U.uSky.value.multiplyScalar(M.lamps); U.uGround.value.multiplyScalar(M.lamps); L.mix = M.env;
  { const r = R.renderer, k = r && r.getPixelRatio ? r.getPixelRatio() : 1; U.uHull.value.set(S.uRes.value.x * k, S.uRes.value.y * k, 0.5, Trooper.lineDots(k)); }
  if (R.roomLight && R.roomLight.dir && best > 0) U.uSunDir.value.copy(R.roomLight.dir);             // the place's own brightest light, where the engine has found it
  U.uEnvI.value = M.env * L.env;
  // in a dim place each light keeps only a part of its colour on a figure: the lamp, what comes from all round, and the soft light from where you stand (a face in front of a window stays readable)
  const k = U.uSunCol.value, up = U.uSky.value, dn = U.uGround.value; U.uKeyHue.value.fromArray(hueLeft(k.r, k.g, k.b, L.dim, T.hue)); U.uAllHue.value.fromArray(hueLeft(up.r + dn.r, up.g + dn.g, up.b + dn.b, L.dim, T.hue));
  hueLeft(L.r, L.g, L.b, L.dim, T.hue); U.uFill.value.set(L.r * T.hue[0], L.g * T.hue[1], L.b * T.hue[2], M.fill * L.env);
  if (!FR.f) { FR.f = new THREE.Frustum(); FR.s = new THREE.Sphere(); FR.m = new THREE.Matrix4(); }
  FR.ok = !!cam; if (cam) { cam.updateMatrixWorld(); R.world.updateMatrixWorld(); FR.f.setFromProjectionMatrix(FR.m.multiplyMatrices(cam.projectionMatrix, T.inv.copy(cam.matrixWorld).invert()).multiply(R.world.matrixWorld)); }
}
function setEnv(env) {
  S.env = env;
  if (Trooper.LIGHT.uEnv) Trooper.LIGHT.uEnv.value = env || Trooper.LIGHT.uEnv.value;
  const each = (rig) => { if (rig.kind === K_TROOP && rig.tier < 2) return; rig.mat.envMap = env; rig.mat.needsUpdate = true; if (rig.soft) { rig.soft.envMap = env; rig.soft.needsUpdate = true; } };
  for (const a of S.list) { if (a.rig) each(a.rig); if (a.can) each(a.can); }
  for (const pool of S.pools) if (pool) pool.forEach(each);
  S.canPool.forEach(each); S.steps.forEach(each);
}
