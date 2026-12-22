// Prism Tag v2 — actors: combat drones, remote operators, AR markers, nameplates. Contract: SPEC.md 6.8
// One skinned mesh per body (rigid single-bone skinning, 1 draw call), per-actor colour through a small material
// instance that shares one program, and three instanced batches for every attachment of every actor
// (ground: blob shadows + rings; overlay: glows, sparks, nameplates, markers; bubbles: shields).
// Two detail levels per rig (chamfered / plain), picked by distance and R.quality; rigs are pooled; poses are
// solved procedurally every frame (gait from distance travelled, two-bone IK for arms and legs).
// Real world (SPEC 11.3): drones are hover rigs (the legs make way for a thruster). Last Stand (SPEC 13.7): a boss is
// the drone rig at its size in its tint with a wide plate; an upgrade target is a pooled hex canister with a two-line plate.
/* global THREE */
import { TEAM, HOSTILE, FRIENDLY, WEAPONS, RULES, SKINS, PERKS, bossOf } from '../core/const.js';
import { DEG, clamp, lerp, damp, angDiff, located } from '../core/util.js';
import { Lock } from './lock.js';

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
const K_DRONE = 0, K_OP = 1, K_MARK = 2, K_PERK = 3;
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
function buildDrone(B) {
  const { arm, arm2, frame, rub, steel, acc, glow, white } = DM;
  const FRONT = -Math.PI / 2;

  // ----- pelvis: armoured block, belt ring, hip joints and side plates
  B.bone = HIPS;
  slab(B, arm, 0.885, [-0.075, 0.075, -0.09, 0.085], 1.035, [-0.145, 0.145, -0.108, 0.103], 0.02);
  lathe(B, acc, [[0.136, 1.012, 1], [0.143, 1.018, 1], [0.143, 1.044, 1], [0.136, 1.05, 1]], { seg: 14, sx: 1.12, sz: 0.84, n: 3.2 });
  slab(B, arm2, 0.82, [-0.036, 0.036, -0.105, -0.055], 0.955, [-0.062, 0.062, -0.132, -0.072], 0.012);
  slab(B, arm2, 0.83, [-0.052, 0.052, 0.062, 0.102], 0.96, [-0.078, 0.078, 0.078, 0.118], 0.012);
  bothSides(B, () => {
    ball(B, frame, 0.08, HIP_X, HIP_Y, 0);
    slab(B, arm, 0.795, [0.172, 0.196, -0.058, 0.064], 0.992, [0.154, 0.182, -0.074, 0.08], 0.012);
    slab(B, acc, 0.825, [0.19, 0.201, -0.022, 0.032], 0.955, [0.18, 0.189, -0.032, 0.042], 0);
  });

  // ----- waist: rubber bellows, abdominal plate, pistons
  B.bone = SPINE;
  lathe(B, rub, [[0.106, 1.01], [0.116, 1.04, 1], [0.1, 1.068, 1], [0.116, 1.096, 1], [0.1, 1.124, 1], [0.116, 1.152, 1], [0.102, 1.18, 1], [0.114, 1.215]], { seg: 12, sx: 1.12, sz: 0.82, n: 2.4 });
  slab(B, arm, 1.05, [-0.052, 0.052, -0.122, -0.082], 1.175, [-0.078, 0.078, -0.134, -0.088], 0.012);
  if (B.hi) bothSides(B, () => tube(B, steel, 0.011, 0.011, [0.12, 1.02, 0.02], [0.13, 1.21, 0.03], 6));

  // ----- chest: dark core, split pectoral plates, sternum light, collar, power pack, antenna
  B.bone = CHEST;
  lathe(B, arm2, [[0, 1.165, 1], [0.1, 1.165, 1], [0.15, 1.245], [0.178, 1.35], [0.182, 1.44], [0.155, 1.495, 1], [0.07, 1.52, 1], [0, 1.52, 1]], { seg: 14, sx: 1.16, sz: 0.84, n: 2.8 });
  bothSides(B, () => {
    slab(B, arm, 1.225, [0.016, 0.108, -0.19, -0.1], 1.47, [0.016, 0.186, -0.208, -0.1], 0.018);
    slab(B, acc, 1.408, [0.062, 0.17, -0.2125, -0.2], 1.44, [0.062, 0.176, -0.2145, -0.2], 0);
    ball(B, frame, 0.072, SH_X, SH_Y, 0);
    if (B.hi) lathe(B, frame, [[0, 0, 1], [0.023, 0, 1], [0.023, 0.07, 1], [0.014, 0.07, 1], [0.014, 0.045, 1], [0, 0.045, 1]], { seg: 8 }, [0.078, 1.462, 0.195]);
  });
  slab(B, glow, 1.275, [-0.011, 0.011, -0.176, -0.15], 1.42, [-0.011, 0.011, -0.182, -0.15], 0);
  lathe(B, arm, [[0.072, 1.5, 1], [0.116, 1.496, 1], [0.11, 1.548, 1], [0.072, 1.554, 1]], { seg: 12, sx: 1.1 });
  lathe(B, frame, [[0.05, 1.49], [0.05, 1.61]], { seg: 8 });
  slab(B, arm2, 1.2, [-0.1, 0.1, 0.105, 0.24], 1.48, [-0.132, 0.132, 0.105, 0.25], 0.025);
  slab(B, glow, 1.395, [-0.05, 0.05, 0.24, 0.254], 1.423, [-0.05, 0.05, 0.24, 0.255], 0);
  slab(B, acc, 1.265, [-0.108, 0.108, 0.235, 0.247], 1.305, [-0.112, 0.112, 0.235, 0.2485], 0);
  tube(B, frame, 0.007, 0.004, [-0.108, 1.45, 0.205], [-0.108, 1.83, 0.205], 5);
  ball(B, glow, 0.014, -0.108, 1.84, 0.205, { seg: 6 });
  B.pick = 13;   // elite: second antenna
  tube(B, frame, 0.007, 0.004, [0.108, 1.45, 0.205], [0.108, 1.74, 0.205], 5);
  ball(B, glow, 0.012, 0.108, 1.75, 0.205, { seg: 6 });
  B.pick = 0;

  // ----- head: armoured shell, visor band between brow and jaw guard, chin block, ear caps, crest
  B.bone = HEAD;
  const hx = [0, 1.694, 0.008], hs = { seg: 14, sx: 0.98, sz: 1.16, n: 2.5 };
  lathe(B, arm, [[0, -0.156, 1], [0.062, -0.156, 1], [0.1, -0.112], [0.1264, -0.04], [0.1296, 0.032], [0.1184, 0.096], [0.084, 0.144], [0.04, 0.1624], [0, 0.1656]], hs, hx);
  const arc = (w, seg) => ({ seg: seg || 12, sx: 0.98, sz: 1.16, n: 2.5, a0: FRONT - w, a1: FRONT + w });
  lathe(B, frame, [[0.126, -0.04, 1], [0.1335, -0.036, 1], [0.1345, 0.036, 1], [0.127, 0.04, 1]], arc(1.2), hx);
  lathe(B, glow, [[0.132, -0.024, 1], [0.1385, -0.02, 1], [0.1392, 0.018, 1], [0.132, 0.022, 1]], arc(1.02), hx);
  lathe(B, arm2, [[0.132, 0.034, 1], [0.15, 0.042, 1], [0.146, 0.08, 1], [0.12, 0.094, 1]], arc(1.36), hx);
  lathe(B, arm2, [[0.09, -0.14, 1], [0.126, -0.122, 1], [0.146, -0.05, 1], [0.133, -0.036, 1]], arc(1.36), hx);
  slab(B, frame, 1.535, [-0.034, 0.034, -0.172, -0.125], 1.6, [-0.044, 0.044, -0.184, -0.135], 0.01);
  B.pick = 13;
  lathe(B, acc, [[0.149, 0.05, 1], [0.153, 0.054, 1], [0.151, 0.068, 1], [0.147, 0.072, 1]], arc(0.5, 6), hx);
  B.pick = 0;
  bothSides(B, () => {
    slab(B, arm2, 1.648, [0.118, 0.146, -0.012, 0.088], 1.742, [0.114, 0.14, -0.002, 0.098], 0.01);
    slab(B, acc, 1.662, [0.1455, 0.15, 0.058, 0.072], 1.728, [0.1395, 0.144, 0.066, 0.08], 0);
  });
  const crest = (s, lift, inner) => {
    const top = [[0.1264, 0.05], [0.1184, 0.096], [0.084, 0.144], [0.04, 0.1624], [0, 0.1656]], pts = [];
    for (let i = 0; i < top.length; i++) pts.push([top[i][0] * 1.16 * s, top[i][1] * s + lift]);
    for (let i = top.length - 2; i >= 0; i--) pts.push([-top[i][0] * 1.16 * s, top[i][1] * s + lift]);
    for (let i = 0; i < top.length; i++) pts.push([-top[i][0] * 1.16 * inner, top[i][1] * inner]);
    for (let i = top.length - 2; i >= 0; i--) pts.push([top[i][0] * 1.16 * inner, top[i][1] * inner]);
    return pts;
  };
  prism(B, acc, crest(1.05, 0, 0.96), 0.03, 0.005, [hx[0], hx[1], hx[2], 0, Math.PI / 2, 0]);
  B.pick = 13;   // elite: taller fin
  prism(B, arm, crest(1.15, 0.004, 0.99), 0.012, 0.003, [hx[0], hx[1], hx[2], 0, Math.PI / 2, 0]);
  B.pick = 0;

  // ----- arms: pauldron, rank plate with chevrons, gauntlet, fist
  bothSides(B, (s) => {
    B.bone = s > 0 ? UARM_R : UARM_L;
    lathe(B, arm2, [[0, 1.19, 1], [0.044, 1.19, 1], [0.05, 1.26], [0.057, 1.41], [0.05, 1.475, 1], [0, 1.475, 1]], { seg: 10, n: 2.8 }, [SH_X, 0, 0]);
    const pd = [SH_X + 0.024, SH_Y + 0.014, 0, 0, 0, -0.32];
    lathe(B, arm, [[0, -0.046, 1], [0.112, -0.046, 1], [0.124, -0.008, 1], [0.112, 0.056, 1], [0.066, 0.096, 1], [0, 0.104, 1]], { seg: 8, min: 6, sx: 0.94, sz: 1.14, n: 3.2, flat: true }, pd);
    lathe(B, acc, [[0.115, -0.04, 1], [0.1275, -0.008, 1], [0.1155, 0.056, 1], [0.108, 0.064, 1]], { seg: 2, min: 2, sx: 0.94, sz: 1.14, n: 3.2, a0: -Math.PI / 8, a1: Math.PI / 8, flat: true }, pd);
    slab(B, arm, 1.24, [0.277, 0.292, -0.048, 0.048], 1.39, [0.277, 0.292, -0.048, 0.048], 0.008);
    for (let k = 0; k < 3; k++) {
      B.pick = 11 + k;
      prism(B, white, [[-0.032, 0], [0, 0.02], [0.032, 0], [0.032, -0.013], [0, 0.007], [-0.032, -0.013]], 0.006, 0, [0.294, 1.277 + k * 0.036, 0, 0, Math.PI / 2, 0]);
    }
    B.pick = 0;
    B.bone = s > 0 ? FARM_R : FARM_L;
    ball(B, frame, 0.052, SH_X, EL_Y, 0);
    lathe(B, arm, [[0, 0.955, 1], [0.042, 0.955, 1], [0.048, 0.985], [0.066, 1.1], [0.062, 1.155, 1], [0.042, 1.172, 1], [0, 1.172, 1]], { seg: 10, n: 3 }, [SH_X, 0, 0]);
    lathe(B, acc, [[0.048, 0.987, 1], [0.0525, 0.993, 1], [0.0585, 1.031, 1], [0.054, 1.037, 1]], { seg: 10, n: 3 }, [SH_X, 0, 0]);
    slab(B, frame, 0.82, [SH_X - 0.034, SH_X + 0.034, -0.042, 0.048], 0.943, [SH_X - 0.036, SH_X + 0.036, -0.044, 0.048], 0.016);
  });

  // ----- legs: thigh plate, knee cap, greave, armoured boot
  bothSides(B, (s) => {
    B.bone = s > 0 ? THIGH_R : THIGH_L;
    lathe(B, arm2, [[0, 0.53, 1], [0.06, 0.53, 1], [0.066, 0.61], [0.084, 0.82], [0.086, 0.9], [0.072, 0.955, 1], [0, 0.955, 1]], { seg: 12, n: 2.8, sz: 1.08 }, [HIP_X, 0, 0]);
    slab(B, arm, 0.575, [HIP_X - 0.052, HIP_X + 0.052, -0.106, -0.064], 0.865, [HIP_X - 0.068, HIP_X + 0.068, -0.12, -0.074], 0.014);
    slab(B, acc, 0.645, [HIP_X + 0.066, HIP_X + 0.0735, -0.022, 0.028], 0.82, [HIP_X + 0.081, HIP_X + 0.0885, -0.026, 0.032], 0);
    B.bone = s > 0 ? SHIN_R : SHIN_L;
    ball(B, frame, 0.064, HIP_X, KNEE_Y, 0);
    slab(B, arm, 0.46, [HIP_X - 0.046, HIP_X + 0.046, -0.112, -0.06], 0.575, [HIP_X - 0.052, HIP_X + 0.052, -0.104, -0.052], 0.016);
    B.pick = 12;
    slab(B, acc, 0.5, [HIP_X - 0.03, HIP_X + 0.03, -0.1155, -0.1], 0.53, [HIP_X - 0.032, HIP_X + 0.032, -0.1135, -0.1], 0);
    B.pick = 0;
    lathe(B, arm, [[0, 0.115, 1], [0.046, 0.115, 1], [0.052, 0.16], [0.075, 0.34], [0.078, 0.41], [0.062, 0.48, 1], [0, 0.48, 1]], { seg: 12, n: 3, sz: 1.12 }, [HIP_X, 0, 0]);
    lathe(B, acc, [[0.0765, 0.346, 1], [0.081, 0.352, 1], [0.0835, 0.398, 1], [0.0785, 0.404, 1]], { seg: 12, n: 3, sz: 1.12 }, [HIP_X, 0, 0]);
    B.bone = s > 0 ? FOOT_R : FOOT_L;
    ball(B, frame, 0.05, HIP_X, ANK_Y, 0);
    slab(B, arm2, 0.012, [HIP_X - 0.052, HIP_X + 0.052, -0.2, 0.09], 0.09, [HIP_X - 0.045, HIP_X + 0.045, -0.13, 0.078], 0.016);
    slab(B, arm, 0.014, [HIP_X - 0.056, HIP_X + 0.056, -0.228, -0.125], 0.074, [HIP_X - 0.047, HIP_X + 0.047, -0.196, -0.125], 0.012);
    slab(B, rub, 0, [HIP_X - 0.055, HIP_X + 0.055, -0.222, 0.094], 0.016, [HIP_X - 0.055, HIP_X + 0.055, -0.222, 0.094], 0);
  });

  // ----- boss only (trim level 4): a crown of two blades behind the shoulders, seen from the front, and a hex
  // reactor on the sternum
  B.bone = CHEST; B.pick = 14;
  bothSides(B, () => {
    const at = [0.13, 1.4, 0.19, 0.2, 0, 0];                                     // outline: x outwards, y up; leaning back
    prism(B, arm2, [[0, 0], [0.11, -0.03], [0.45, 0.5], [0.43, 0.66], [0.3, 0.52], [0.05, 0.2]], 0.034, 0.006, at);
    prism(B, acc, [[0.11, -0.03], [0.45, 0.5], [0.43, 0.66], [0.405, 0.5], [0.1, 0.02]], 0.044, 0, at);
    prism(B, glow, [[0.05, 0.2], [0.3, 0.52], [0.43, 0.66], [0.3, 0.545], [0.04, 0.226]], 0.04, 0, at);
    slab(B, arm, 1.47, [0.2, 0.31, -0.07, 0.12], 1.535, [0.215, 0.29, -0.05, 0.1], 0.012);
  });
  const core = [0, 1.345, -0.2, -Math.PI / 2, 0, 0];                             // lathe axis = straight ahead
  lathe(B, frame, [[0.082, 0, 1], [0.082, 0.026, 1], [0.058, 0.036, 1]], { seg: 6, min: 6, flat: true }, core);
  lathe(B, glow, [[0.058, 0.03, 1], [0, 0.03, 1]], { seg: 6, min: 6, flat: true }, core);

  // ----- hover rig (real world): a thruster under the pelvis; the shader hides the legs (selector 21)
  B.bone = HIPS; B.pick = 21;
  const th = { seg: 12, sx: 1.06, sz: 0.92, n: 2.6 };
  lathe(B, arm, [[0.14, 0.7, 1], [0.196, 0.72, 1], [0.2, 0.78, 1], [0.165, 0.86, 1], [0.12, 0.905, 1]], th);
  lathe(B, acc, [[0.2005, 0.728, 1], [0.207, 0.734, 1], [0.207, 0.766, 1], [0.2005, 0.772, 1]], th);
  lathe(B, frame, [[0.082, 0.59, 1], [0.082, 0.555, 1], [0.108, 0.555, 1], [0.152, 0.71, 1]], th);
  lathe(B, glow, [[0, 0.588, 1], [0.082, 0.588, 1]], th);
  lathe(B, glow, [[0.084, 0.553, 1], [0.106, 0.553, 1]], th);
  bothSides(B, () => slab(B, arm2, 0.6, [0.15, 0.166, -0.05, 0.07], 0.74, [0.196, 0.212, -0.075, 0.1], 0.006));
  B.pick = 0;
  buildGuns(B);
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

/** Build the rig geometries one per idle slice, so neither boot nor the first countdown stalls on them. */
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
function geometryFor(kind, hi) {
  const k = kind * 2 + (hi ? 1 : 0);
  if (!S.geo[k]) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0, B = newBuild(hi);
    if (kind === K_DRONE) buildDrone(B); else buildOperator(B);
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
// Selectors: 1-9 = one blaster (uSel.x), 11-19 = trim up to a level (uSel.y: drone skill 1-3, boss 4), 21 = hover parts
// (uSel.z = 1), which also take the place of everything on the leg bones.
const HIDE = `
 float ptHide = step( 0.5, aSel ) * step( aSel, 9.5 ) * step( 0.5, abs( aSel - uSel.x ) )
   + step( 10.5, aSel ) * step( aSel, 19.5 ) * step( uSel.y + 0.5, aSel - 10.0 )
   + step( 20.5, aSel ) * ( 1.0 - uSel.z )
 #ifdef USE_SKINNING
   + step( 8.5, skinIndex.x ) * uSel.z
 #endif
   ;
 if ( ptHide > 0.5 ) transformed = vec3( 0.0 );`;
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
 float ptN = fract( sin( dot( floor( vBind * 30.0 ), vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
 float ptT = mix( clamp( vH / 1.9, 0.0, 1.0 ), ptN, uFxA.y );
 if ( ptT > uFxA.x ) discard;
 float ptEdge = smoothstep( uFxA.x - uFxA.z, uFxA.x, ptT ) * step( uFxA.x, 1.5 );`)
    .replace('#include <color_fragment>', `#include <color_fragment>
 float ptAcc = max( vFx.x, 0.0 );
 diffuseColor.rgb = mix( diffuseColor.rgb * ( 1.0 - 0.5 * uFxA.w ), uAccent, ptAcc );
 if ( vFx.x < -0.5 ) diffuseColor.rgb *= vFx.x < -2.5 ? uGunC.rgb : ( vFx.x < -1.5 ? uGunB : uGunA );`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = vFx.z;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = vFx.w;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float ptF = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
 float ptBand = 0.5 + 0.5 * sin( vH * 34.0 - uFxB.z * 9.0 );
 totalEmissiveRadiance += uGlow * ( vFx.y * ( 1.0 + uFxB.w * ( 0.7 + 0.5 * sin( uFxB.z * 15.0 ) ) ) )
   + uAccent * ( ptAcc * ( uFxB.w * ( 0.6 + 0.4 * sin( uFxB.z * 13.0 - vH * 11.0 ) ) + uFxA.w * ( 0.7 + 0.25 * sin( uFxB.z * 2.6 - vH * 3.0 ) ) ) )
   + uGunC.rgb * ( step( vFx.x, -2.5 ) * uGunC.a )
   + uRim.rgb * ( ptF * uRim.a )
   + uEdge * ( ptEdge * 2.2 )
   + vec3( uFxB.x * ( 0.13 + 0.6 * ptF ) )
   + mix( uAccent, vec3( 1.0 ), 0.6 ) * ( uFxB.y * ( 0.03 + 0.5 * ptBand * ptBand ) * ( 0.14 + 0.86 * ptF ) );`);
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
 float ptN = fract( sin( dot( floor( vBind * 30.0 ), vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
 if ( mix( clamp( vH / 1.9, 0.0, 1.0 ), ptN, uFxA.y ) > uFxA.x ) discard;`);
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
 float ptC = cos( uCan.x ), ptS = sin( uCan.x );
 if ( aSel > 0.5 ) {
  objectNormal.xz = vec2( objectNormal.x * ptC - objectNormal.z * ptS, objectNormal.x * ptS + objectNormal.z * ptC );
  objectNormal.yz = vec2( objectNormal.y * 0.94 - objectNormal.z * 0.342, objectNormal.y * 0.342 + objectNormal.z * 0.94 );
 }`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
 vFx = aFx;
 if ( aSel > 0.5 ) {
  transformed.xz = vec2( transformed.x * ptC - transformed.z * ptS, transformed.x * ptS + transformed.z * ptC );
  transformed.yz = vec2( transformed.y * 0.94 - transformed.z * 0.342, transformed.y * 0.342 + transformed.z * 0.94 );
 }
 vH = transformed.y;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uAccent;\nuniform vec3 uGlow;\nuniform vec4 uRim;\nuniform vec4 uCan;\nvarying vec4 vFx;\nvarying float vH;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
 float ptT = ( vH + 0.4 ) / 0.8;
 if ( ptT > uCan.y ) discard;
 float ptEdge = smoothstep( uCan.y - 0.14, uCan.y, ptT ) * step( uCan.y, 1.5 );`)
    .replace('#include <color_fragment>', `#include <color_fragment>
 float ptAcc = max( vFx.x, 0.0 );
 diffuseColor.rgb = mix( diffuseColor.rgb, uAccent, ptAcc );`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = vFx.z;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = vFx.w;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float ptF = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
 totalEmissiveRadiance += uGlow * ( vFx.y * ( 0.82 + 0.18 * sin( uCan.z * 3.1 + vH * 9.0 ) ) ) + uAccent * ( ptAcc * 0.5 )
   + uRim.rgb * ( ptF * uRim.a ) + uGlow * ( ptEdge * 1.8 ) + vec3( uCan.w * ( 0.2 + 0.6 * ptF ) );`);
}
function makeCan() {
  if (!S.canGeo) { const B = newBuild(true); buildCanister(B); S.canGeo = finish(B, true); }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.75 });
  mat.userData.u = { uAccent: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uRim: { value: new THREE.Vector4() }, uCan: { value: new THREE.Vector4(0, 2, 0, 0) } };
  mat.onBeforeCompile = canCompile;
  if (S.env) mat.envMap = S.env;
  const mesh = new THREE.Mesh(S.canGeo, mat);
  mesh.visible = false;
  S.R.world.add(mesh);
  S.cans++;
  return { mesh, mat, u: mat.userData.u };
}
const acquireCan = () => S.canPool.pop() || makeCan();
function releaseCan(can) { can.mesh.visible = false; S.canPool.push(can); }

// ---------------------------------------------------------------------------------------------- instanced batches
// One quad shader, seven kinds of instance: 0 ground blob shadow, 1 glow billboard (metres, additive), 2 plate
// (pixels, atlas + procedural hp bar and distance), 3 ground ring, 4 plate drawn on top of everything, 5 chevron,
// 6 card on top of everything (atlas slot; a boss's wide health bar with marks at the thirds when iMisc.x >= 0).
// Output is premultiplied, so shadows, additive glows and plates share one blend state and one draw call.
const STRIDE = 20;
const QUAD_VERT = `
attribute vec3 iPos; attribute vec3 iSize; attribute vec4 iCol; attribute vec4 iUv; attribute vec4 iMisc; attribute vec2 iExt;
uniform vec2 uRes;
varying vec2 vUv; varying vec4 vCol; varying vec4 vRect; varying vec4 vMisc; varying vec3 vSize;
void main() {
  vUv = uv; vCol = iCol; vRect = iUv; vMisc = iMisc; vSize = iSize;
  float mode = iSize.z;
  if ( mode < 0.5 || ( mode > 2.5 && mode < 3.5 ) ) {
    float c = cos( iMisc.w ), s = sin( iMisc.w );
    vec2 q = position.xy * iSize.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( iPos + vec3( q.x * c - q.y * s, 0.0, q.x * s + q.y * c ), 1.0 );
  } else if ( mode < 1.5 ) {
    vec4 mv = modelViewMatrix * vec4( iPos, 1.0 );
    float m = iMisc.z * max( 0.1, -mv.z ) / ( uRes.y * 0.5 * projectionMatrix[1][1] );
    mv.xy += position.xy * max( iSize.xy, vec2( m ) );
    mv.z += iMisc.w;
    gl_Position = projectionMatrix * mv;
  } else {
    vec4 cp = projectionMatrix * modelViewMatrix * vec4( iPos, 1.0 );
    if ( mode > 5.5 ) {      // a card makes way for the HUD's top block (score, and the boss's bar under it: SPEC 13.5) instead of lying under it
      float top = cp.y / cp.w + ( iSize.y + 2.0 * iExt.x ) / uRes.y, lim = mix( 0.66, 0.92, smoothstep( 0.45, 0.62, abs( cp.x / cp.w ) ) );
      vCol.a *= 1.0 - smoothstep( 0.0, 0.07, top - lim );
    }
    cp.xy += ( position.xy * iSize.xy + vec2( 0.0, iExt.x ) ) * 2.0 / uRes * cp.w;
    if ( mode > 3.5 ) cp.z = -cp.w * 0.998;
    gl_Position = cp;
  }
}`;
const QUAD_FRAG = `
uniform sampler2D uAtlas; uniform float uSolid; uniform vec2 uAtlasPx;
varying vec2 vUv; varying vec4 vCol; varying vec4 vRect; varying vec4 vMisc; varying vec3 vSize;
float seg( vec2 p, vec2 a, vec2 b ) { vec2 pa = p - a, ba = b - a; return length( pa - ba * clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 ) ); }
void main() {
  float mode = vSize.z;
  float d = length( vUv - 0.5 ) * 2.0;
  if ( mode < 0.5 ) {
    float a = smoothstep( 1.0, 0.1, d );
    gl_FragColor = vec4( 0.0, 0.0, 0.0, a * a * vCol.a );
  } else if ( mode < 1.5 ) {
    float t = max( 0.0, 1.0 - d );
    float a = mix( t * t * ( 0.25 + 0.75 * t ), smoothstep( 0.0, 0.55, t ), vMisc.x ) * vCol.a;
    gl_FragColor = vec4( vCol.rgb * a, a * uSolid * vMisc.y );
  } else if ( mode > 2.5 && mode < 3.5 ) {
    float w = vMisc.x;
    float a = ( smoothstep( 1.0, 1.0 - w, d ) * smoothstep( 1.0 - 3.0 * w, 1.0 - 1.4 * w, d ) + vMisc.y * smoothstep( 1.0, 0.2, d ) ) * vCol.a;
    gl_FragColor = vec4( vCol.rgb * a, a * uSolid );
  } else if ( mode > 5.5 ) {
    vec3 m = texture2D( uAtlas, vRect.xy + vUv * vRect.zw ).rgb;
    float bx = ( vUv.x - 0.5 ) / max( 0.001, vMisc.z ), t = ( bx + 1.0 ) * 0.5;
    float inBar = step( 0.0, vMisc.x ) * step( abs( bx ), 1.0 ) * step( 0.1, vUv.y ) * step( vUv.y, 0.32 );
    inBar *= step( 0.014, abs( fract( t * 3.0 + 0.5 ) - 0.5 ) );
    float fill = inBar * step( t, vMisc.x ), rest = ( inBar - fill ) * 0.2;
    vec3 col = mix( vec3( 0.035, 0.045, 0.04 ), vCol.rgb, max( m.g, max( fill, rest ) ) );
    col = mix( col, vec3( 1.0 ), fill * vMisc.y );
    col = mix( col, vec3( 0.93, 0.95, 0.91 ), m.r );
    float a = max( max( m.b * 0.86, max( m.g, fill ) ), m.r ) * vCol.a;
    gl_FragColor = vec4( col * a, a );
  } else if ( mode > 4.5 ) {
    vec2 p = ( vUv - 0.5 ) * vSize.xy;
    float sf = vMisc.y * 4.0;
    float hw = vSize.x * 0.5 - vMisc.x - 1.5 - sf, hh = vSize.y * 0.5 - vMisc.x - 1.5 - sf;
    float ds = min( seg( p, vec2( -hw, hh ), vec2( 0.0, -hh ) ), seg( p, vec2( hw, hh ), vec2( 0.0, -hh ) ) );
    float ink = smoothstep( vMisc.x + 0.6 + sf, vMisc.x - 0.6, ds ), rim = smoothstep( vMisc.x + 2.2 + sf, vMisc.x + 0.8, ds ) * ( 1.0 - vMisc.y );
    float a = max( ink, rim * 0.8 ) * vCol.a;
    gl_FragColor = vec4( vCol.rgb * ink * vCol.a, a );
  } else {
    vec3 m = texture2D( uAtlas, vRect.xy + vUv * vRect.zw ).rgb;
    float bx = ( vUv.x - 0.5 ) / max( 0.001, vMisc.z );
    float inBar = step( abs( bx ), 1.0 ) * step( 0.281, vUv.y ) * step( vUv.y, 0.36 );
    float fill = inBar * step( ( bx + 1.0 ) * 0.5, vMisc.x );
    float fx = ( vUv.x - vMisc.w ) / ( 46.0 / 256.0 ), fy = ( vUv.y - 0.5 ) / 0.4;
    float ink = m.r;
    if ( vMisc.w >= 0.0 && fx > 0.0 && fx < 1.0 && fy > 0.0 && fy < 1.0 ) {
      float cell = floor( fx * 4.0 ), lx = 0.13 + 0.74 * fract( fx * 4.0 ), dv = floor( vMisc.y + 0.5 );
      float gl = cell < 0.5 ? floor( dv / 100.0 ) : cell < 1.5 ? floor( mod( dv, 100.0 ) / 10.0 ) : cell < 2.5 ? mod( dv, 10.0 ) : 10.0;
      float show = ( ( cell < 0.5 && dv < 100.0 ) || ( cell < 1.5 && dv < 10.0 ) ) ? 0.0 : 1.0;
      vec2 guv = vec2( ( gl + lx ) * 32.0, 452.0 + ( 1.0 - fy ) * 48.0 ) / uAtlasPx;
      ink = max( ink, texture2D( uAtlas, vec2( guv.x, 1.0 - guv.y ) ).r * show * 0.86 );
    }
    vec3 col = mix( vec3( 0.035, 0.045, 0.04 ), vCol.rgb, max( m.g, fill ) );
    col = mix( col, vec3( 0.93, 0.95, 0.91 ), ink );
    float a = max( max( m.b * 0.8, max( m.g, fill ) ), ink ) * vCol.a;
    gl_FragColor = vec4( col * a, a );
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
function put(b, x, y, z, w, h, mode, r, g, bl, al, u0, v0, uw, vh, m0, m1, m2, m3, e0) {
  if (b.n >= b.max) return;
  const A = b.arr, o = b.n++ * STRIDE;
  A[o] = x; A[o + 1] = y; A[o + 2] = z; A[o + 3] = w; A[o + 4] = h; A[o + 5] = mode;
  A[o + 6] = r; A[o + 7] = g; A[o + 8] = bl; A[o + 9] = al;
  A[o + 10] = u0; A[o + 11] = v0; A[o + 12] = uw; A[o + 13] = vh;
  A[o + 14] = m0; A[o + 15] = m1; A[o + 16] = m2; A[o + 17] = m3; A[o + 18] = e0; A[o + 19] = 0;
}
function flushBatch(b) {
  b.mesh.visible = b.n > 0;
  if (!b.n) return;
  b.geo.instanceCount = b.n;
  b.buf.updateRange.offset = 0; b.buf.updateRange.count = b.n * STRIDE;
  b.buf.needsUpdate = true;
}
const shadow = (x, z, rx, rz, rot, alpha) => put(S.ground, x, 0.02, z, rx * 2, rz * 2, 0, 0, 0, 0, alpha, 0, 0, 0, 0, 0, 0, 0, rot, 0);
const ring = (x, z, r, c, alpha, w, fill) => put(S.ground, x, 0.03, z, r * 2, r * 2, 3, c.r, c.g, c.b, alpha, 0, 0, 0, 0, w, fill, 0, 0, 0);
/** Additive glow. core 0 = soft halo, 1 = hot dot; body = how much it also covers what is behind it (AR). */
const glow = (x, y, z, w, h, c, alpha, core, minPx, bias, body) => put(S.over, x, y, z, w, h, 1, c.r, c.g, c.b, alpha, 0, 0, 0, 0, core, body, minPx, bias, 0);

// ---------------------------------------------------------------------------------------------- shield bubbles
const BUB_VERT = `
attribute vec3 iPos; attribute vec3 iScale; attribute vec4 iCol; attribute vec4 iFx;
varying vec3 vN; varying vec3 vV; varying vec3 vO; varying vec4 vCol; varying vec4 vFx;
void main() {
  vO = position; vCol = iCol; vFx = iFx;
  vec4 mv = modelViewMatrix * vec4( iPos + position * iScale, 1.0 );
  vN = normalize( normalMatrix * ( position / iScale ) ); vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const BUB_FRAG = `
uniform float uTime; uniform float uSolid;
varying vec3 vN; varying vec3 vV; varying vec3 vO; varying vec4 vCol; varying vec4 vFx;
float hexLine( vec2 p ) {
  p.x *= 1.1547; p.y += mod( floor( p.x ), 2.0 ) * 0.5;
  p = abs( fract( p ) - 0.5 );
  return abs( max( p.x * 1.5 + p.y, p.y * 2.0 ) - 1.0 );
}
void main() {
  float ndv = abs( dot( normalize( vN ), normalize( vV ) ) );
  float fres = pow( 1.0 - ndv, 2.4 );
  vec2 sp = vec2( atan( vO.z, vO.x ) * 3.2, vO.y * 5.0 );
  float hx = smoothstep( 0.12, 0.0, hexLine( sp ) ) * ( 1.0 - abs( vO.y ) * 0.7 );
  float scan = smoothstep( 0.8, 1.0, sin( vO.y * 7.0 - uTime * 2.6 + vFx.y * 6.0 ) );
  float flick = vFx.x * ( 0.55 + 0.45 * step( 0.5, fract( sin( floor( uTime * 38.0 ) * 12.9898 + vFx.y * 78.2 ) * 43758.5 ) ) );
  float a = ( fres * 1.05 + hx * ( 0.1 + 0.55 * flick ) + scan * 0.1 + flick * ( 0.25 + 0.5 * fres ) + 0.03 ) * vCol.a;
  vec3 col = mix( vCol.rgb, vec3( 1.0 ), clamp( fres * 0.35 + flick * 0.6, 0.0, 0.85 ) );
  gl_FragColor = vec4( col * a, a * uSolid * 0.8 );
}`;
function makeBubbles(max, uniforms) {
  const src = new THREE.SphereGeometry(1, 20, 12), geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(src.index); geo.setAttribute('position', src.attributes.position);
  const arr = new Float32Array(max * 14), buf = new THREE.InstancedInterleavedBuffer(arr, 14, 1);
  buf.setUsage(THREE.DynamicDrawUsage);
  const add = (name, size, off) => geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, size, off));
  add('iPos', 3, 0); add('iScale', 3, 3); add('iCol', 4, 6); add('iFx', 4, 10);
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: BUB_VERT, fragmentShader: BUB_FRAG, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 12; mesh.visible = false;
  return { arr, geo, buf, mesh, n: 0, max };
}
function bubble(x, y, z, rx, ry, c, alpha, hit, seed) {
  const b = S.bub;
  if (b.n >= b.max) return;
  const A = b.arr, o = b.n++ * 14;
  A[o] = x; A[o + 1] = y; A[o + 2] = z; A[o + 3] = rx; A[o + 4] = ry; A[o + 5] = rx;
  A[o + 6] = c.r; A[o + 7] = c.g; A[o + 8] = c.b; A[o + 9] = alpha; A[o + 10] = hit; A[o + 11] = seed; A[o + 12] = 0; A[o + 13] = 0;
}

// ---------------------------------------------------------------------------------------------- nameplate atlas
// 1024 x 512 canvas: 28 plate slots of 256 x 64 (R = ink, G = team tint, B = dark backing) and one row of digits.
const AT_W = 1024, AT_H = 512, SLOT_W = 256, SLOT_H = 64, PLATE_FONT = '600 27px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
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
    Promise.all([document.fonts.load(PLATE_FONT), document.fonts.load('700 40px "Chivo Mono"')]).then(again, () => {});
  }
  return A;
}
function drawDigits(A) {
  const c = A.c2;
  c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 448, AT_W, 64);
  c.fillStyle = '#f00'; c.font = '700 40px "Chivo Mono", ui-monospace, Menlo, Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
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
  if (s.kind) { if (s.kind === CARD_BOSS) drawBossCard(c, s, x, y); else drawPerkCard(c, s, x, y); c.restore(); return; }
  c.font = PLATE_FONT; c.textAlign = 'left';
  const txt = s.name, tw = Math.min(c.measureText(txt).width, 150), pips = s.bot ? 6 + s.bot * 8 : 0, dig = s.ar ? 56 : 0;
  const bw = Math.max(78, Math.min(250, tw + 24 + pips + dig)), bx = x + (SLOT_W - bw) / 2;
  c.fillStyle = '#00f'; roundRect(c, bx, y + 3, bw, 33, 3); c.fill();
  roundRect(c, bx, y + 39, bw, 9, 2); c.fill();
  c.fillStyle = '#0f0'; c.fillRect(bx, y + 3, 4, 33);
  c.fillStyle = '#f00'; c.fillText(txt, bx + 13, y + 20.5, 150);
  c.strokeStyle = '#0f0'; c.lineWidth = 2.6; c.lineJoin = 'miter';
  for (let i = 0; i < s.bot; i++) {
    const px = bx + 13 + tw + 9 + i * 8;
    c.beginPath(); c.moveTo(px - 3, y + 13); c.lineTo(px + 2, y + 20); c.lineTo(px - 3, y + 27); c.stroke();
  }
  c.restore();
  s.hw = (bw / 2 - 2.5) / SLOT_W;
  s.dx = s.ar ? (bx - x + bw - 7 - 46) / SLOT_W : -1;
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
const CARD_BOSS = 1, CARD_PERK = 2;
const BOSS_FONT = '700 31px "Barlow Condensed", "Arial Narrow", Arial, sans-serif', PERK_FONT = '700 28px "Barlow Condensed", "Arial Narrow", Arial, sans-serif',
  PERK_TEXT_FONT = '600 22px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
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
const S = {
  ok: false, ctx: null, G: null, R: null, View: null, time: 0, tick: 0, ar: false, quality: 2, env: null,
  list: [], byId: new Map(), pools: [[], []], geo: [null, null, null, null], rigs: 0, canPool: [], canGeo: null, cans: 0, ui: 1, perkBw: 0, perkNw: 0, pxTan: 422,
  uTime: { value: 0 }, uSolid: { value: 0 }, uRes: null, ground: null, over: null, bub: null, atlas: null,
  sparks: [], camX: 0, camY: 1.6, camZ: 0, cols: new Map(), boneInv: null, late: null, buildMs: 0,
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
    e: new THREE.Euler(), m: new THREE.Matrix4(), vx: v(), vy: v(), vz: v(), a: v(), b: v(), c: v(), chest: v(), gun: v(), gunL: v(), head: v(),
    X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), ident: new THREE.Matrix4(), cam: v() };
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
  const bones = BIND.map(() => new THREE.Bone());
  BIND.forEach((b, i) => {
    const par = b[0] < 0 ? null : BIND[b[0]];
    bones[i].position.set(b[1] - (par ? par[1] : 0), b[2] - (par ? par[2] : 0), b[3] - (par ? par[3] : 0));
    if (par) bones[b[0]].add(bones[i]);
  });
  if (!S.boneInv) S.boneInv = BIND.map((b) => new THREE.Matrix4().makeTranslation(-b[1], -b[2], -b[3]));
  if (S.quality > 0) geometryFor(kind, false);
  const mat = makeBodyMaterial(), mesh = new THREE.SkinnedMesh(geometryFor(kind, S.quality > 0), mat);
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones, S.boneInv), T.ident);
  mesh.customDepthMaterial = makeDepthMaterial(mat.userData.u);
  mesh.rotation.order = 'YXZ'; mesh.visible = false; mesh.receiveShadow = true;
  S.R.world.add(mesh);
  S.rigs++;
  return { kind, mesh, bones, mat, u: mat.userData.u, hi: S.quality > 0 };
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
const acquireRig = (kind) => S.pools[kind].pop() || makeRig(kind);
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
  const drone = a.kind === K_DRONE, t = now + a.seed * 40, mv = a.moveW, sp = a.spd, tw = a.tw;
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

  const idle = 1 - mv, sway = Math.sin(t * 0.55) * idle * (drone ? 0.5 : 1), breath = Math.sin(t * (drone ? 1.3 : 1.9)) * (drone ? 0.003 : 0.011) * (1 - mv * 0.6);
  const lean = (0.045 + 0.035 * sp) * mv * (fwd < 0 ? 0.45 : 1) + a.accLean;
  P.tw = tw;
  P.hipX = 0.014 * sway - mx * lean * 0.22 + 0.012 * mv * Math.sin(2 * Math.PI * a.phase) * ct;
  P.hipY = PEL_Y - 0.05 - 0.035 * mv * (0.3 + 0.7 * run) + lerp(0.014, -0.04, run) * Math.cos(4 * Math.PI * (a.phase - duty * 0.5)) * mv + breath * 0.4;
  P.hipZ = -mz * lean * 0.22 - 0.075 * idle;
  P.hipYaw = -0.11 * mv * Math.cos(2 * Math.PI * a.phase) * fwd;
  P.hipPitch = -0.05 * mv * Math.max(0, fwd) - 0.04 * idle;
  P.hipRoll = 0.022 * sway + 0.045 * mv * Math.sin(2 * Math.PI * a.phase);
  P.leanX = mz * lean - (drone ? 0.075 : 0.1) * idle; P.leanZ = -mx * lean;
  P.chestYaw = -0.33 - P.hipYaw * 0.5 + 0.02 * Math.sin(t * 0.4) * idle;
  P.chestPitch = a.pitch * 0.45 + breath;
  P.chestRoll = 0;
  const scan = drone ? 0.2 * (ease(0.5 + Math.sin(t * 0.7) * 1.6) * 2 - 1) * idle * (1 - a.alert) : 0.1 * Math.sin(t * 0.33) * idle * (1 - a.alert);
  P.headYaw = scan; P.headPitch = a.pitch * 0.92; P.headRoll = -0.06;
  P.gunYaw = 0; P.gunPitch = a.pitch; P.gunRoll = -0.07;
  P.gunBack = 0; P.gunSide = 0.006 * mv * Math.sin(2 * Math.PI * a.phase); P.gunUp = breath * 0.5 + 0.012 * mv * Math.sin(4 * Math.PI * a.phase + 0.6);
  P.gunDrop = 0; P.limpL = 0; P.ready = a.ads;
  if (a.hover) {                              // real world: nothing to walk on; the rig floats, bobs and banks into its travel
    const bank = (0.09 + 0.04 * sp) * mv;
    P.hipX = 0.012 * Math.sin(t * 0.83); P.hipZ = 0; P.hipY = PEL_Y + 0.035 * Math.sin(t * 1.9) + 0.012 * Math.sin(t * 3.3);
    P.hipYaw = 0; P.hipPitch = mz * bank - 0.03; P.hipRoll = -mx * bank + 0.02 * Math.sin(t * 1.1);
    P.gunSide = 0; P.gunUp = breath * 0.5;
  }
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
/** Drone tagged: joints lock and judder, then it folds (forward on a body hit, backwards on a head hit). */
function poseDroneDown(a, t) {
  const fall = ease((t - 0.14) / 0.56), g = fall * fall, j = (1 - fall) * Math.min(1, t / 0.05), s = a.seed * 50;
  P.chestYaw += j * 0.08 * Math.sin(t * 97 + s); P.headRoll += j * 0.13 * Math.sin(t * 131 + s); P.gunYaw += j * 0.09 * Math.sin(t * 113 + s);
  P.headYaw += j * 0.1 * Math.sin(t * 149 + s); P.hipX += j * 0.006 * Math.sin(t * 171 + s);
  const side = a.seed > 0.5 ? 1 : -1, tip = ease((t - 0.5) / 0.5);
  if (!a.downHead) {
    P.hipY = lerp(P.hipY, 0.39, g); P.hipZ -= 0.11 * fall; P.hipPitch -= 0.45 * fall; P.hipRoll += side * 0.35 * tip;
    P.chestPitch -= 0.95 * fall; P.headPitch -= 0.75 * fall; P.headRoll += side * 0.35 * fall; P.leanZ += side * 0.3 * tip;
  } else {
    const snap = ease(t / 0.09);
    P.headPitch += 1.05 * snap - 0.2 * fall; P.gunPitch += 0.75 * snap * (1 - fall);
    P.chestPitch += 0.22 * snap + 0.6 * fall; P.hipY = lerp(P.hipY, 0.36, g); P.hipZ += 0.24 * fall; P.hipPitch += 0.4 * fall;
    P.hipRoll += side * 0.25 * tip; P.leanX += 0.25 * tip;
  }
  P.gunDrop = fall; P.limpL = fall;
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
/** Turn P into bone transforms; leaves visor / muzzle / chest / thruster points (arena space) on the actor. */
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
  if (a.hover) toArena(a, T.a.set(0, -0.41, 0).applyQuaternion(T.qHips).add(T.b.set(P.hipX, P.hipY, P.hipZ)), 12, c, sn);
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
    spark(x, y, z, Math.cos(a) * ce * v, Math.sin(e) * v + up, Math.sin(a) * ce * v, (life || 0.45) * (0.6 + Math.random() * 0.7), 0.035 + Math.random() * 0.03, c, 9.8);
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

// ---------------------------------------------------------------------------------------------- actors
function makeActor(p) {
  return {
    id: p.id, p, kind: -1, rig: null, seen: 0, seed: Math.random(), fresh: true,
    x: 0, z: 0, vx: 0, vz: 0, spd: 0, dirX: 0, dirZ: -1, accLean: 0, moveW: 0, phase: Math.random(), bodyYaw: 0, legYaw: 0, tw: 0, turn: 0, back: false, pitch: 0,
    ads: 0, alert: 0, weapon: 'pulse', kick: 0, kickSide: 1, rec: 0, recAmp: 1, flare: 0, shotAt: -9,
    flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitHead: false, flash: 0, hurtByMe: -9,
    state: 0, downAt: -9, downHead: false, sparked: 0, spawnAt: -9, wasAlive: false,
    shield: 0, shieldHit: 0, shieldPop: 0, hadShield: false, guard: 0, over: 0, plate: 0, hp: 1,
    reach: 0, legReach: 0, tint: -1, col: null, foe: true, dist: 10, mx: 0, my: 2.15, mz: 0, pt: new Float32Array(15),
    size: 1, hover: false, bossId: undefined, boss: null, perkId: undefined, perk: null, can: null, spin: 0,
    plateName: null, plateBot: -1, plateAr: false, plateText: '', plateKey: '',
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
  if (p.isMe || p.id === S.G.meId) return;
  const a = S.byId.get(p.id) || addActor(p);
  a.p = p; a.seen = S.tick;
}
function startDown(a, head, now) {
  if (a.state === DOWN) return;
  a.state = DOWN; a.downAt = now; a.downHead = !!head; a.sparked = 0; a.flash = 1; a.shield = 0; a.guard = 0;
}
function startSpawn(a, now) { a.state = ALIVE; a.spawnAt = now; a.fresh = true; a.flinch = a.flinchK = a.kick = a.rec = a.flash = 0; }

function stepActor(a, dt, now) {
  const p = a.p, G = S.G, px = num(p.rx, num(p.x, 0)), pz = num(p.rz, num(p.z, 0));
  if (p.boss !== a.bossId) { a.bossId = p.boss; a.boss = p.boss ? bossOf(p.boss) || BOSS_ANY : null; a.plateName = null; }
  if (p.perk !== a.perkId) { a.perkId = p.perk; a.perk = p.perk ? (Object.prototype.hasOwnProperty.call(PERKS, p.perk) ? PERKS[p.perk] : PERK_ANY) : null; a.plateName = null; }
  const kind = a.perk ? K_PERK : p.bot > 0 ? K_DRONE : S.ar ? K_MARK : K_OP;
  if (kind !== a.kind) {
    if (a.rig) { releaseRig(a.rig); a.rig = null; }
    if (a.can) { releaseCan(a.can); a.can = null; }
    a.kind = kind; a.fresh = true;
    if (kind === K_PERK) a.can = acquireCan(); else if (kind !== K_MARK) a.rig = acquireRig(kind);
  }
  const boss = kind === K_DRONE ? a.boss : null, sc = boss ? clamp(num(boss.size, 1.8), 1, 3) : 1, slow = boss ? 1.6 : 1;
  a.size = sc; a.hover = kind === K_DRONE && S.ar;
  a.foe = isFoe(p);
  const tint = a.perk ? a.perk.tint : boss ? boss.tint : tintOf(p, a.foe);
  if (tint !== a.tint) { a.tint = tint; a.col = colours(tint); }
  const dxc = px - S.camX, dzc = pz - S.camZ;
  a.dist = Math.sqrt(dxc * dxc + dzc * dzc);
  a.hp = damp(a.hp, clamp(num(p.hp, RULES.hp) / Math.max(1, num(p.hpMax, RULES.hp)), 0, 1), 14, dt);
  if (kind === K_PERK) { stepPerk(a, p, px, pz, dt, now); return; }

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
  if (a.state === DOWN && now - a.downAt > 1.3 * slow) a.state = GONE;

  // plates and markers (friends and bosses always; foes while targeted or freshly hurt by me)
  const tgt = G.self && G.self.target && G.self.target.id === p.id;
  const showPlate = a.state === ALIVE && (!a.foe || tgt || !!boss || now - Math.max(a.hurtByMe, 0) < 2 && a.hurtByMe > 0);
  a.plate = damp(a.plate, showPlate ? 1 : 0, showPlate ? 16 : 7, dt);

  if (kind === K_MARK) { a.x = px; a.z = pz; a.fresh = false; drawMarker(a, p, now); return; }
  const rig = a.rig, mesh = rig.mesh;
  if (a.state === GONE) { mesh.visible = false; a.x = px; a.z = pz; a.fresh = false; return; }

  // motion
  const yawT = num(p.ryaw, num(p.yaw, 0)), pitchT = clamp(num(p.rpitch, num(p.pitch, 0)), -80, 80) * DEG;
  const sx = (px - a.x) / sc, sz = (pz - a.z) / sc, step = Math.hypot(sx, sz);      // in the rig's own metres: a boss takes long strides
  if (a.fresh || step * sc > 3) {
    a.vx = a.vz = a.spd = 0; a.bodyYaw = yawT; a.legYaw = yawT + 20; a.pitch = pitchT; a.moveW = 0; a.turn = 0; a.accLean = 0;
  } else if (a.state === ALIVE) {
    const k = 1 - Math.exp(-10 * dt), ovx = a.vx, ovz = a.vz;
    a.vx += (sx / dt - a.vx) * k; a.vz += (sz / dt - a.vz) * k;
    a.spd = Math.min(8, Math.hypot(a.vx, a.vz));
    a.phase = (a.phase + step / stride(a.spd)) % 1;
    a.bodyYaw += angDiff(yawT, a.bodyYaw) * (1 - Math.exp(-16 * dt));
    a.pitch = damp(a.pitch, pitchT, 14, dt);
    const yr = a.bodyYaw * DEG, cy = Math.cos(yr), sy = Math.sin(yr);
    const vf = a.vx * sy - a.vz * cy, vr = a.vx * cy + a.vz * sy;
    if (a.spd > 0.25) { a.dirX = vr / a.spd; a.dirZ = -vf / a.spd; }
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
  } else { a.spd = damp(a.spd, 0, 6, dt); a.moveW = damp(a.moveW, 0, 5, dt); }
  a.x = px; a.z = pz;
  a.tw = a.hover ? 0 : clamp(angDiff(a.legYaw, a.bodyYaw), -85, 85) * DEG;
  if (a.state === ALIVE && WEAPONS[p.w]) a.weapon = p.w;

  // decays
  a.kick = damp(a.kick, 0, 30, dt); a.rec = damp(a.rec, 0, 9, dt); a.flare = damp(a.flare, 0, 13, dt);
  a.flinch = damp(a.flinch, 0, 6.5, dt); a.flinchK = damp(a.flinchK, 0, 15, dt); a.flash = damp(a.flash, 0, 13, dt);
  const firing = now - a.shotAt < 1.6 || now - num(p.lastShot, -9) < 1.6;
  a.ads = damp(a.ads, p.ads || firing ? 1 : 0, 9, dt);
  a.alert = damp(a.alert, firing || a.flinch > 0.05 ? 1 : 0, 5, dt);
  a.guard = damp(a.guard, p.guard && a.state === ALIVE ? 1 : 0, 8, dt);
  a.over = damp(a.over, p.over && a.state === ALIVE ? 1 : 0, 6, dt);
  const sh = p.shield > 0 && a.state === ALIVE;
  if (a.hadShield && !sh && a.state === ALIVE) a.shieldPop = 1;
  a.hadShield = sh;
  a.shield = damp(a.shield, sh ? 1 : 0, sh ? 14 : 20, dt); a.shieldHit = damp(a.shieldHit, 0, 7, dt); a.shieldPop = damp(a.shieldPop, 0, 9, dt);

  // pose
  poseBase(a, now);
  poseRecoilFlinch(a);
  const u = rig.u, td = (now - a.downAt) / slow, ts = now - a.spawnAt, c = a.col;      // a boss goes down slowly
  let cut = 2, mix = 0, edge = 0.1, vis = 1;
  if (a.state === DOWN) {
    if (kind === K_DRONE) { poseDroneDown(a, td); cut = 1.12 - 1.2 * ease((td - 0.62) / 0.62); mix = 0.82; edge = 0.12; vis = Math.max(0, 1 - td / 0.45) * (Math.sin(td * 70 + a.seed * 9) > -0.2 ? 1 : 0.15); downSparks(a, td); }
    else { poseOpDown(a, td); cut = 1.08 - 1.16 * ease((td - 0.5) / 0.72); mix = 0.1; edge = 0.07; vis = Math.max(0, 1 - td / 0.7); if (td > 0.5 && Math.random() < dt * 26) spark(a.x + (Math.random() - 0.5) * 0.5, 0.2 + Math.random() * 1.2, a.z + (Math.random() - 0.5) * 0.5, 0, 0.9, 0, 0.6, 0.03, c, -0.6); }
  } else if (ts < 0.5) { cut = -0.05 + 1.2 * ease(ts / 0.42); mix = 0.06; edge = 0.07; vis = clamp((cut * 1.9 - 1.62) / 0.16, 0, 1); }
  solvePose(a, rig);

  // rig
  mesh.visible = true;
  mesh.position.set(a.x, 0, a.z); mesh.rotation.y = -a.bodyYaw * DEG; mesh.scale.setScalar(sc);
  const wantHi = S.quality > 0 && a.dist < ((S.quality > 1 ? 9 : 6) + (rig.hi ? 2 : 0)) * sc;
  if (wantHi !== rig.hi) { rig.hi = wantHi; mesh.geometry = geometryFor(kind, wantHi); }
  const casts = S.quality > 1 && a.state === ALIVE && a.dist < (mesh.castShadow ? 28 : 26);
  mesh.castShadow = casts;
  const gl = (kind === K_DRONE ? 1.05 : 0.95) * (boss ? 1.35 : 1) * vis * (1 + 2.6 * a.flare), dim = a.state === DOWN ? vis : 1;
  u.uAccent.value.copy(c.l);
  u.uGlow.value.copy(c.l).multiplyScalar(gl);
  u.uRim.value.set(lerp(c.l.r, 1, 0.3), lerp(c.l.g, 1, 0.3), lerp(c.l.b, 1, 0.3), (0.24 + 1.5 * a.over + (ts < 0.6 ? 1.6 * (1 - ts / 0.6) : 0)) * dim);
  u.uEdge.value.copy(c.l).lerp(c.white, 0.12);
  u.uFxA.value.set(cut, mix, edge, boss ? dim : 0);
  u.uFxB.value.set(a.flash, a.guard, S.uTime.value + a.seed * 10, a.over);
  u.uSel.value.set((GUNS[a.weapon] || GUNS.pulse).sel, kind === K_DRONE ? (boss ? 4 : clamp(p.bot | 0, 1, 3)) : 0, a.hover ? 1 : 0);
  const skin = p.bot ? '' : p.skin || 'stock';                // people show the finish they wear; drones keep service grey
  if (skin !== rig.skin || (rig.fin && rig.fin.style === 'holo')) paintGun(rig, skin, now);

  // attachments
  const fade = a.state === DOWN ? clamp(1 - (td - 0.55) / 0.6, 0, 1) : ts < 0.4 ? ts / 0.4 : 1;
  const hy = a.pt[7] / sc - 0.2, spread = clamp((1.05 - hy) * 0.5, 0, 0.3);
  const sk = (S.ar ? 1.18 : 1) * sc;
  shadow(a.pt[6], a.pt[8], (0.52 + spread) * sk, (0.4 + spread) * sk, -(a.bodyYaw * DEG + a.tw), (S.ar ? 0.66 : 0.5) * fade * (casts && !S.ar ? 0.5 : 1));
  // visor halo: fake bloom that also keeps the team colour readable at range; only from the front
  const vx = S.camX - a.pt[0], vy = S.camY - a.pt[1], vz = S.camZ - a.pt[2], vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
  const facing = ease(((a.pt[9] * vx + a.pt[10] * vy + a.pt[11] * vz) / vl + 0.15) / 0.6) * vis;
  if (facing > 0.01) {
    const far = clamp((a.dist - 8) / 30, 0, 1);
    glow(a.pt[0], a.pt[1], a.pt[2], (0.5 + 0.5 * a.flare) * sc, (0.26 + 0.3 * a.flare) * sc, c.s, facing * (0.3 + 0.25 * far + 0.9 * a.flare), 0, 5 + 5 * far, 0.22 * sc, 0.4);
  }
  if (a.flare > 0.05) glow(a.pt[3], a.pt[4], a.pt[5], (0.34 * a.flare + 0.1) * sc, (0.34 * a.flare + 0.1) * sc, c.pale, a.flare * 0.9, 0.5, 3, 0.1, 0.5);
  if (boss) {                                 // the boss stands in its own light: a slow ring on the ground and a glow behind it
    const pu = 0.5 + 0.5 * Math.sin(now * 2.6 + a.seed * 9), wave = (now * 0.45 + a.seed) % 1;
    ring(a.x, a.z, (0.95 + 0.05 * pu) * sc, c.s, (0.5 + 0.2 * pu) * fade, 0.1, 0.14);
    ring(a.x, a.z, (0.95 + 1.1 * wave) * sc, c.s, 0.42 * (1 - wave) * fade, 0.05, 0);
    glow(a.pt[6], a.pt[7], a.pt[8], 1.9 * sc, 2.5 * sc, c.s, (0.2 + 0.07 * pu) * fade * vis, 0, 0, -0.7 * sc, 0.3);
  }
  if (a.hover && fade > 0.02) {               // thruster wash
    const fl = 0.75 + 0.25 * Math.sin(now * 31 + a.seed * 20), tx = a.pt[12], ty = a.pt[13], tz = a.pt[14];
    glow(tx, ty - 0.1 * sc, tz, 0.5 * sc, 0.72 * sc, c.s, 0.5 * fl * fade * vis, 0.25, 0, 0, 0.35);
    glow(tx, ty + 0.02 * sc, tz, 0.2 * sc, 0.16 * sc, c.pale, 0.85 * fl * fade * vis, 0.8, 3, 0.05, 0.5);
    ring(a.pt[6], a.pt[8], (0.42 + 0.05 * fl) * sc, c.s, 0.28 * fl * fade, 0.5, 0.25);
  }
  if (a.over > 0.02) {
    const pu = 0.75 + 0.25 * Math.sin(now * 13 + a.seed * 9);
    glow(a.pt[6], a.pt[7] - 0.12 * sc, a.pt[8], 1.55 * sc, 2.25 * sc, c.s, 0.5 * a.over * pu, 0.5, 0, -0.4 * sc, 0.3);
    ring(a.x, a.z, (0.7 + 0.08 * pu) * sc, c.s, 0.5 * a.over * pu, 0.3, 0.3);
    if (Math.random() < dt * 14 * a.over) spark(a.pt[3], a.pt[4], a.pt[5], (Math.random() - 0.5) * 1.4, Math.random() * 1.2, (Math.random() - 0.5) * 1.4, 0.3, 0.03, c, 3);
  }
  if (a.shield > 0.01 || a.shieldPop > 0.02) {
    const pop = a.shieldPop, grow = 0.72 + 0.28 * ease(a.shield) + (1 - a.shield) * pop * 0.5;
    bubble(a.pt[6], lerp(0.98 * sc, a.pt[7] - 0.2 * sc, 0.5), a.pt[8], 0.84 * grow * sc, 1.08 * grow * sc, c.s, Math.max(a.shield, pop * 0.9) * (0.55 + 0.45 * Math.min(1, a.shieldHit + pop)), Math.min(1, a.shieldHit + pop), a.seed);
  }
  if (a.guard > 0.02) ring(a.x, a.z, (0.62 + 0.05 * Math.sin(now * 5 + a.seed * 6)) * sc, c.s, 0.55 * a.guard * fade, 0.16, 0.12);
  if (a.plate > 0.02) { if (boss) drawBossPlate(a, p); else if (tgt) S.late = a; else drawPlateFor(a, p, a.pt[6], 2.0, a.pt[8], false); }
  a.fresh = false;
}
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
const BOSS_ANY = { size: 1.8, tint: HOSTILE.int }, PERK_ANY = { id: '', name: '', text: '', tint: 0xe9eee4 };
const PERK_Y = 1.1, PERK_GAP = Math.tan(24 * DEG);          // canister centre (m); upgrade targets stand 24 degrees apart (SPEC 13.4)
/** Upgrade target (SPEC 13.4): a hex canister that turns and bobs, with its card above it. Never a drone, never a body. */
function stepPerk(a, p, px, pz, dt, now) {
  const can = a.can, mesh = can.mesh, u = can.u, c = a.col;
  if (a.fresh) { a.spawnAt = now; a.spin = a.seed * 6; a.plate = 0; }
  a.x = px; a.z = pz; a.fresh = false;
  if (p.alive === false) { mesh.visible = false; a.state = GONE; return; }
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
  a.plate = damp(a.plate, 1, 10, dt);
  drawPerkPlate(a, p, px, pz);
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
/** Name, hp bar (and distance in AR) on a dark plate, with a chevron underneath. Sizes are stage pixels. */
function drawPlateFor(a, p, x, y, z, ar) {
  const bot = p.bot | 0;
  if (a.plateName !== p.name || a.plateBot !== bot || a.plateAr !== ar) {    // strings are built only when the label changes
    a.plateName = p.name; a.plateBot = bot; a.plateAr = ar; a.plateText = cleanName(p.name); a.plateKey = a.plateText + '|' + bot + (ar ? '|ar' : '');
  }
  const s = plateSlot(a.plateKey, a.plateText, bot, ar);
  if (!s) return;
  const G = S.G, me = G.self, gd = me ? Math.hypot(x - me.x, z - me.z) : a.dist, d = a.dist, c = a.col;
  const sc = ar ? 1.18 * (d < 5 ? Math.min(1.45, 5 / Math.max(1.5, d)) : d > 40 ? 40 / d : 1) : clamp(1.12 - d / 70, 0.66, 1.12) * (d < 4 ? Math.min(1.3, 4 / Math.max(2, d)) : 1);
  const lk = ar && Lock.on(p.id) ? Lock.k : 0;                 // the camera has them: the plate is sure of its place (SPEC 13.10)
  const w = 138 * sc, h = 34.5 * sc, top = a.foe && !ar ? 2 : 4, al = a.plate * (ar ? lerp(clamp(1.15 - num(p.acc, 5) / 60, 0.55, 1), 1, lk) * (located(p) ? 1 : lk) : 1);
  const poor = ar ? clamp((num(p.acc, 6) - 6) / 24, 0, 1) * (1 - lk) : 0, wob = poor * (0.5 + 0.5 * Math.sin(S.time * 4 + a.seed * 6));
  const cw = (ar ? 24 + 14 * poor + 8 * wob : 13) * sc + 8 * poor, chh = (ar ? 14 + 4 * poor : 8) * sc + 8 * poor, bob = ar ? Math.sin(S.time * 3.2 + a.seed * 6) * 2.5 * sc : 0;
  put(S.over, x, y, z, cw, chh, 5, c.s.r, c.s.g, c.s.b, al, 0, 0, 0, 0, (ar ? 2.3 : 1.5) * sc, poor, 0, 0, chh * 0.5 + 2 + bob);
  const low = a.hp < 0.3 ? 0.6 + 0.4 * Math.sin(S.time * 12) : 1;
  put(S.over, x, y, z, w, h, top, c.s.r * low, c.s.g * low, c.s.b * low, al, s.x / AT_W, 1 - (s.y + SLOT_H) / AT_H, SLOT_W / AT_W, SLOT_H / AT_H, a.hp, gd, s.hw, ar ? s.dx : -1, chh + 2 + bob + h * 0.5 - h * 0.2);
}
/** Real person in AR: no body, a floating marker at their GPS position, softer and wider when the fix is poor.
 *  While the camera has them in my sights (SPEC 13.10) the plate hangs over the person in the picture instead, and the
 *  GPS pad on the ground makes way. Someone without a GPS position is only drawn while the camera has them. */
function drawMarker(a, p, now) {
  if (a.plate < 0.02 || p.alive === false) return;
  const here = located(p), lk = Lock.anchor(p.id, a.x, 2.15, a.z, here, MK), gps = here ? 1 - lk : 0;
  a.mx = MK[0]; a.my = MK[1]; a.mz = MK[2];
  if (!here && lk < 0.02) return;
  if (lk > 0) a.dist = here ? lerp(a.dist, Lock.dist, lk) : Lock.dist;
  const acc = clamp(num(p.acc, 6), 1, 60), poor = clamp((acc - 6) / 24, 0, 1), c = a.col, pulse = 0.5 + 0.5 * Math.sin(now * (2.2 + 2.5 * poor) + a.seed * 6);
  const al = a.plate * (1 - 0.35 * poor), tgt = S.G.self && S.G.self.target && S.G.self.target.id === p.id;
  if (tgt) S.late = a; else drawPlateFor(a, p, a.mx, a.my, a.mz, true);
  if (gps > 0.02) {                                         // where GPS says they stand: a soft pad that swells and breathes when the fix is vague
    const pad = (0.55 + 1.5 * poor) * (1 + 0.12 * pulse * poor);
    ring(a.x, a.z, pad, c.s, al * gps * (0.6 - 0.25 * poor), lerp(0.2, 0.5, poor), 0.16 + 0.12 * pulse * poor);
    glow(a.x, 2.15, a.z, (0.7 + 1.5 * poor) * (1 + 0.2 * pulse * poor), 0.55 + 0.5 * poor, c.s, al * gps * (0.2 + 0.16 * poor * pulse), 0, 30, 0, 0.5);
  }
  if (p.shield > 0) bubble(a.mx, a.my - 1.15, a.mz, 0.84, 1.08, c.s, 0.7 * a.plate, a.shieldHit, a.seed);
}
const MK = [0, 0, 0];

// ---------------------------------------------------------------------------------------------- events
function onShot(e) {
  const a = e && S.byId.get(e.by);
  if (!a || a.kind === K_PERK) return;
  if (S.time - a.shotAt < 0.02) return;   // one kick per trigger pull, however many pellets
  const w = WEAPONS[e.w];
  a.recAmp = w ? clamp(0.55 + w.kick[0] * 0.26, 0.6, 2) : 1;
  a.kick = 1; a.rec = Math.min(1.5, a.rec + 0.45 * a.recAmp); a.flare = 1; a.shotAt = S.time; a.kickSide = Math.random() < 0.5 ? -1 : 1;
  if (w) a.weapon = e.w;
}
function onDamage(e) {
  const a = e && S.byId.get(e.to);
  if (!a) return;
  if (e.mine) a.hurtByMe = S.time;
  if (a.kind === K_PERK) return;
  if (a.kind === K_MARK) { if (e.absorbed > 0) a.shieldHit = 1; return; }
  const G = S.G, src = e.mine || e.by === G.meId ? G.self : G.players.get(e.by);
  let dx = 0, dz = 0;
  if (src) { dx = a.x - num(src.rx, num(src.x, a.x)); dz = a.z - num(src.rz, num(src.z, a.z)); }
  const l = Math.hypot(dx, dz), yr = a.bodyYaw * DEG, cy = Math.cos(yr), sy = Math.sin(yr);
  if (l > 0.05) { dx /= l; dz /= l; a.pushX = dx * cy + dz * sy; a.pushZ = -dx * sy + dz * cy; } else { a.pushX = 0; a.pushZ = 1; }
  const soaked = e.absorbed > 0 && !(e.amt > 0);
  if (e.absorbed > 0) a.shieldHit = 1;
  const amp = clamp(num(e.amt, 12) / 34, 0.35, 1) * (soaked ? 0.25 : 1) * (a.boss ? 0.4 : 1), k = a.size;      // a boss barely flinches
  a.flinch = Math.max(a.flinch, amp); a.flinchK = Math.max(a.flinchK, amp); a.hitHead = e.zone === 'head';
  if (!soaked) {
    a.flash = 1;
    if (a.kind === K_DRONE && a.col) burst(a.x - dx * 0.25 * k, (a.hitHead ? 1.62 : 1.15 + Math.random() * 0.25) * k, a.z - dz * 0.25 * k, 3, 2.2, a.col, 0.8, 0.3);
  }
}
function onKill(e) {
  const a = e && S.byId.get(e.to);
  if (a && a.rig) startDown(a, e.head, S.time);
}
function onSpawn(e) {
  const a = e && S.byId.get(e.id);
  if (a) startSpawn(a, S.time);
}
function onHitConfirm(e) {
  const a = e && S.byId.get(e.to);
  if (a) a.hurtByMe = S.time;
}
function clearAll() { for (let i = S.list.length - 1; i >= 0; i--) dropActor(i); }

// ---------------------------------------------------------------------------------------------- module
export const Actors = {
  init(ctx, R) {
    S.ok = false;
    if (!R || !R.world || typeof THREE === 'undefined') return;
    S.ctx = ctx; S.G = ctx.G; S.R = R; S.View = ctx.View;
    makeTemps();
    S.quality = num(R.quality, 2); S.env = R.env || null;
    S.uRes = { value: new THREE.Vector2(844, 390) };
    S.atlas = makeAtlas();
    const uni = { uRes: S.uRes, uAtlas: { value: S.atlas.tex }, uSolid: S.uSolid, uAtlasPx: { value: new THREE.Vector2(AT_W, AT_H) } };
    S.ground = makeBatch(48, -6, uni); S.over = makeBatch(224, 30, uni);
    S.bub = makeBubbles(16, { uTime: S.uTime, uSolid: S.uSolid });
    R.world.add(S.ground.mesh, S.over.mesh, S.bub.mesh);
    for (let i = 0; i < 96; i++) S.sparks.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.04, c: null, grav: 9.8 });
    const bus = ctx.bus;
    bus.on('shot', onShot); bus.on('damage', onDamage); bus.on('kill', onKill); bus.on('spawn', onSpawn); bus.on('hitconfirm', onHitConfirm);
    bus.on('phase', (e) => { if (e && (e.to === 'home' || e.to === 'lobby')) clearAll(); });
    S.ok = true;
    warmGeometry();
  },

  update(dt, now) {
    if (!S.ok) return;
    const G = S.G, R = S.R;
    dt = clamp(num(dt, 0.016), 1e-4, 0.1);
    S.time = now; S.tick++;
    S.uTime.value = now % 600;
    S.ar = R.isAR !== undefined ? !!R.isAR : G.world === 'ar';
    S.uSolid.value = S.ar ? 0.5 : 0;
    S.quality = num(R.quality, 2);
    S.uRes.value.set(S.View ? S.View.w || 844 : 844, S.View ? S.View.h || 390 : 390);
    S.ui = clamp(S.uRes.value.y / 390, 0.92, 1.35);                       // cards grow a little with the stage
    S.pxTan = R.camera ? 0.5 * S.uRes.value.y * R.camera.projectionMatrix.elements[5] : 422;      // stage px per unit of view tangent
    if ((R.env || null) !== S.env) setEnv(R.env || null);
    if (R.camera) {
      R.world.worldToLocal(T.cam.setFromMatrixPosition(R.camera.matrixWorld));
      S.camX = T.cam.x; S.camY = T.cam.y; S.camZ = T.cam.z;
    }
    S.ground.n = 0; S.over.n = 0; S.bub.n = 0;
    if (G.phase === 'countdown' || G.phase === 'play' || G.phase === 'end') G.players.forEach(syncPlayer);
    for (let i = S.list.length - 1; i >= 0; i--) {
      const a = S.list[i];
      if (a.seen === S.tick) continue;
      if (a.kind === K_PERK && a.state === ALIVE && a.col) burst(a.x, a.pt[7], a.z, 8, 1.8, a.col.soft, 0.5, 0.4);     // taken or timed out: it fizzles
      dropActor(i);
    }
    S.late = null;
    for (let i = 0; i < S.list.length; i++) stepActor(S.list[i], dt, now);
    if (S.late) { const a = S.late, mk = a.kind === K_MARK; drawPlateFor(a, a.p, mk ? a.mx : a.pt[6], mk ? a.my : 2.0, mk ? a.mz : a.pt[8], mk); }
    stepSparks(dt);
    flushBatch(S.ground); flushBatch(S.over);
    const b = S.bub;
    b.mesh.visible = b.n > 0;
    if (b.n) { b.geo.instanceCount = b.n; b.buf.updateRange.offset = 0; b.buf.updateRange.count = b.n * 14; b.buf.needsUpdate = true; }
  },

  /** World (arena-space) muzzle position of a drawn drone / operator, for tracers. Returns false when unknown. */
  muzzle(id, out) {
    const a = S.byId.get(id);
    if (!a || !a.rig || a.state !== ALIVE || !out) return false;
    out.x = a.pt[3]; out.y = a.pt[4]; out.z = a.pt[5];
    return true;
  },
  /** Internal state, for tests and demos only. */
  debug() { return S; },
  /** Counters for tests and demos. */
  stats() {
    return { actors: S.list.length, rigs: S.rigs, cans: S.cans, ground: S.ground ? S.ground.n : 0, overlay: S.over ? S.over.n : 0, bubbles: S.bub ? S.bub.n : 0,
      tris: S.geo.map((g) => (g ? g.userData.tris : 0)), buildMs: Math.round(S.buildMs), reach: S.list.reduce((m, a) => Math.max(m, a.reach), 0),
      legReach: S.list.reduce((m, a) => Math.max(m, a.legReach), 0) };
  },
};
function setEnv(env) {
  S.env = env;
  const each = (rig) => { rig.mat.envMap = env; rig.mat.needsUpdate = true; };
  for (const a of S.list) { if (a.rig) each(a.rig); if (a.can) each(a.can); }
  for (const pool of S.pools) pool.forEach(each);
  S.canPool.forEach(each);
}
