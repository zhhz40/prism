// Prism Tag v2 - sidearms and the blade: Spark, Hush, Buzz, Brute, Edge. Table entries as in guns/index.js.
// Each one keeps to seven draw calls in hand: surfaces, gauge and stencils of the body, one moving part, the cell, two
// hands. So a cell carries no light of its own, except the Brute's drum, which gives up the stencils for it.
import { DEG } from '../../core/util.js';
import { anchor, reloadHands, buildFlash, buildHands, ringSoup, fxRect, PALM } from '../gunkit.js';

/* global THREE */

/** Held in two hands at the end of stretched arms: nearer the centre and a little higher than a rifle. */
const HIP = {
  spark: { p: [0.115, -0.090, -0.430], r: [5, 10, -5] },
  hush:  { p: [0.115, -0.090, -0.430], r: [4, 9, -5] },
  buzz:  { p: [0.125, -0.100, -0.430], r: [6, 10, -6] },
  brute: { p: [0.130, -0.080, -0.470], r: [2, 9, -5] },
  edge:  { p: [0.170, -0.172, -0.440], r: [23, 24, -58] },
};
const FEEL = {
  spark: { back: 0.017, rise: 3.0, roll: 1.4, yaw: 0.7, w: 25, z: 0.68, heat: 0.12, light: 2.3 },
  hush:  { back: 0.014, rise: 2.4, roll: 0.8, yaw: 0.4, w: 24, z: 0.74, heat: 0.10, light: 1.5 },
  buzz:  { back: 0.013, rise: 2.0, climb: 0.55, roll: 2.4, yaw: 1.3, w: 30, z: 0.62, heat: 0.13, light: 2.1 },
  brute: { back: 0.050, rise: 10.5, roll: 2.6, yaw: 1.2, w: 17, z: 0.70, heat: 0.34, light: 3.8 },
  edge:  { back: 0.010, rise: 1.4, roll: 1.2, yaw: 0.8, w: 22, z: 0.70, heat: 0, light: 1.5 },
};

// ---------------------------------------------------------------- shared by the four
/** Trigger hand high on a raked grip, and the support hand closed over its fingers from the left. */
const GRIP_HAND = (du = 0, dv = 0, half = 0.0145) => anchor([half - 0.0020, -0.0700 + dv, 0.0580 - du], [0, 0.036, -0.016], [-0.10, -0.30, -0.94], [0.99, -0.12, -0.06]);
const CUP_HAND = (du = 0, dv = 0) => anchor([-0.0370, -0.0880 + dv, 0.0240 - du], PALM, [0.50, -0.30, -0.80], [-0.85, -0.20, -0.46]);
/** Tube through gun-space points [x, y, z, radius], for what a hand does that its pose does not. */
function loft(k, pts, surf, sides = 8) {
  const V = (p) => new THREE.Vector3(p[0], p[1], p[2]), n = pts.length;
  const rings = pts.map((p, i) => {
    const d = V(pts[Math.min(n - 1, i + 1)]).sub(V(pts[Math.max(0, i - 1)])).normalize(), ez = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize();
    return { c: V(p), ex: new THREE.Vector3().crossVectors(d, ez), ez, rx: p[3], rz: p[4] || p[3], pw: 2.2 };
  });
  k.soup(ringSoup(rings, sides, false, true), surf, { crease: 80 });
}
/** The support hand on the charging block with fingers along `up` and palm along `face` (both as seen on the screen in the
 *  reload stance): for a gun held so high that the usual hand would show the end of its forearm. */
function workHand(stance, at, up, face) {
  const inv = new THREE.Quaternion().setFromEuler(new THREE.Euler(...stance.r.map((a) => a * Math.PI / 180), 'YXZ')).invert();
  const dir = (v) => new THREE.Vector3(...v).applyQuaternion(inv).toArray();
  return anchor(at, [-0.004, 0.098, -0.026], dir(up), dir(face));
}
/** Both hands, with the web of the trigger hand closed over the back of the grip and its thumb along the left side. */
function hands(k, R, hold, du = 0, dv = 0, half = 0.0145) {
  const arms = buildHands(k, 'grip', hold), x = half + 0.0105;
  k.to('handR'); k.pushM(new THREE.Matrix4().makeRotationFromQuaternion(R.q).setPosition(R.p).invert()); k.push([0, dv, -du]);
  loft(k, [[0.0200, -0.0540, 0.0680, 0.0150, 0.0190], [0.0060, -0.0490, 0.0715, 0.0125, 0.0165], [-0.0100, -0.0475, 0.0690, 0.0120, 0.0140], [-x + 0.0020, -0.0470, 0.0540, 0.0120, 0.0128], [-x, -0.0460, 0.0330, 0.0112, 0.0118], [-x, -0.0445, 0.0110, 0.0108], [-x, -0.0437, 0.0030, 0.0088], [-x, -0.0435, -0.0005, 0.0050]], 'glove');
  k.box(0.0030, 0.0110, 0.0150, 'pad', { p: [-x - 0.0106, -0.0455, 0.0230], r: [3, 0, 0], b: 0 });
  k.pop(); k.pop(); k.to('body');
  return arms;
}

/** Raked grip: straps, textured cheeks and the dark mouth the cell goes into. w: width. */
function grip(k, w, cheeks, du = 0, dv = 0) {
  k.push([0, dv, -du]);
  k.ex([[0.012, -0.028], [-0.050, -0.028], [-0.055, -0.046, 0.008], [-0.081, -0.124, 0.004], [-0.034, -0.130, 0.005], [-0.017, -0.076, 0.010], [-0.006, -0.050, 0.006]], w, 'polyDk', { b: 0.006, cs: 2 });
  k.ex([[-0.021, -0.046, 0.004], [-0.048, -0.046, 0.004], [-0.073, -0.117, 0.003], [-0.041, -0.121, 0.003], [-0.026, -0.078, 0.008]], w + 0.0026, 'shell', { b: 0.0016, cs: 2 });
  cheeks(k, w + 0.0032);
  k.box(w * 0.70, 0.0008, 0.034, 'hole', { p: [0, -0.1276, 0.0580], r: [-7, 0, 0], b: 0 });
  k.pop();
}
/** Trigger and an angular guard. */
function trigger(k, du = 0, dv = 0) {
  k.push([0, dv, -du]);
  k.ex([[-0.018, -0.0745], [0.046, -0.0745, 0.006], [0.067, -0.056, 0.004], [0.064, -0.032], [0.057, -0.032], [0.0595, -0.054, 0.003], [0.043, -0.0690, 0.005], [-0.016, -0.0690]], 0.014, 'polyDk', { b: 0.002, cs: 2 });
  k.pop(); blade(k, du, dv);
}
function blade(k, du = 0, dv = 0) {
  k.push([0, dv, -du]);
  k.ex([[0.008, -0.030], [0.016, -0.030], [0.0125, -0.046, 0.004], [0.019, -0.059, 0.002], [0.015, -0.061, 0.002], [0.0055, -0.047, 0.004]], 0.0065, 'steel', { b: 0.001, cs: 1 });
  k.pop();
}
/** Cell that lives in the grip: a slab with contacts and a charge window, and its foot. */
function gripCell(k, w, foot, du = 0, dv = 0) {
  k.to('cell'); k.push([0, dv, -du]);
  k.ex([[-0.024, -0.050], [-0.050, -0.050], [-0.077, -0.128], [-0.044, -0.131]], w, 'gun', { b: 0.002 });
  for (const s of [-1, 1]) k.box(0.0006, 0.052, 0.006, 'inkA', { p: [s * (w / 2 + 0.0002), -0.092, 0.050], r: [-18.5, 0, 0], b: 0 });
  k.box(w * 0.7, 0.003, 0.018, 'copper', { p: [0, -0.0495, 0.037], b: 0.0006 });
  foot(k); k.pop(); k.to('body');
}
/** Notch at u0 and post at u1 with their tops at height y; base heights v0 and v1. Dots in the accent colour.
 *  o: gap of the notch, wide: each cheek beside it, post: width of the front one (it is further off, so it is wider than
 *  it looks). Light shows on both sides of the post when aimed. */
function irons(k, u0, v0, u1, v1, y, o) {
  const gap = o.gap, wide = o.wide, hb = Math.max(0.002, y - 0.0075 - v0);
  k.box(wide * 2 + gap, hb, 0.014, 'gun', { p: [0, v0 + hb / 2, -u0], b: 0.0012 });
  for (const s of [-1, 1]) {
    k.ex([[u0 - 0.007, y - 0.0090], [u0 - 0.007, y - 0.0012, 0.001], [u0 - 0.004, y], [u0 + 0.003, y], [u0 + 0.007, y - 0.0040], [u0 + 0.007, y - 0.0090]], wide, 'gun', { x: s * (gap + wide) / 2, b: 0.0008 });
    k.cyl('z', 0.0015, 0.0006, 'inkA', { p: [s * (gap + wide) / 2, y - 0.0044, -(u0 - 0.0072)], seg: 8 });
  }
  k.ex([[u1 - 0.007, v1], [u1 - 0.002, y, 0.001], [u1 + 0.003, y, 0.001], [u1 + 0.008, v1]], o.post, 'gun', { b: 0.0006 });
  const back = u1 - 0.007 + 0.005 * (y - 0.0034 - v1) / (y - v1);
  k.cyl('z', o.post * 0.34, 0.0012, 'inkA', { p: [0, y - 0.0034, -back], seg: 8 });
}

// ---------------------------------------------------------------- Spark
/** Light starter: a wedge-nosed charging block rides over the frame; its window shows the coil, and the coil the charge. */
function buildSpark(k) {
  k.to('body');
  // frame with a tang over the hand and a stepped chin
  k.ex([[-0.092, -0.019, 0.003], [-0.072, -0.0085], [0.146, -0.0085], [0.156, -0.016, 0.003], [0.149, -0.034, 0.004], [0.098, -0.034, 0.003], [0.090, -0.041, 0.003], [0.056, -0.041, 0.004], [0.044, -0.031], [-0.050, -0.031], [-0.072, -0.035, 0.006]], 0.031, 'polyDk', { b: 0.003, cs: 2 });
  for (let i = 0; i < 4; i++) k.box(0.0200, 0.0030, 0.0040, 'hole', { p: [0, -0.0328, -(0.106 + i * 0.0100)], b: 0 });
  // coil inside the window: lit core, copper turns, two guide rods
  k.push([0, 0.0075, 0]);
  k.gauge(new THREE.CylinderGeometry(0.0082, 0.0082, 0.080, 10, 1, true), 0, 1, 1, { p: [0, 0, -0.068], r: [-90, 0, 0] });
  for (let i = 0; i < 4; i++) k.torus(0.0096, 0.0026, 'copper', { p: [0, 0, -(0.041 + i * 0.0175)], seg: 10, rs: 5 });
  // emitter: a faceted collar in front of the block, stepped bore
  k.lathe([[0.136, 0.0001], [0.136, 0.0172], [0.1475, 0.0172], [0.1500, 0.0150], [0.1500, 0.0112], [0.1570, 0.0112], [0.1590, 0.0096], [0.1590, 0.0062], [0.1460, 0.0056], [0.1460, 0.0001]], 'gun', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  k.gauge(new THREE.CylinderGeometry(0.0050, 0.0050, 0.0010, 8), 0.02, 0.02, 1, { p: [0, 0, -0.1466], r: [90, 0, 0] });
  // core cap: the end of the coil looks out of the back of the block, with one tick per charge around it
  k.lathe([[-0.0880, 0.0001], [-0.0880, 0.0078], [-0.0866, 0.0112], [-0.0866, 0.0124], [-0.0700, 0.0124]], 'black', { seg: 16 });
  for (let i = 0; i < 18; i++) { const a = -160 + 320 * (i + 0.5) / 18; k.gauge(new THREE.BoxGeometry(0.0021, 0.0032, 0.0008), (i + 0.5) / 18, (i + 0.5) / 18, 0, { p: [Math.sin(a * DEG) * 0.0097, Math.cos(a * DEG) * 0.0097, 0.0874], r: [0, 0, -a] }); }
  k.cyl('z', 0.0042, 0.0016, 'steel', { p: [0, 0, 0.0884], seg: 6 });
  k.pop();
  // block release, take-down pin, bolts, stencil
  k.ex([[-0.022, -0.0125], [0.012, -0.0125], [0.018, -0.0170], [0.010, -0.0200], [-0.022, -0.0200]], 0.0036, 'gun', { x: -0.0166, b: 0.0008 });
  k.cyl('x', 0.0046, 0.0344, 'steel', { p: [0, -0.0205, -0.040], seg: 10 });
  k.cyl('x', 0.0052, 0.0030, 'paint', { p: [-0.0164, -0.0230, 0.034], seg: 10 });
  k.bolt([0.0160, -0.0230, -0.076], 'steel', { mirror: true }); k.bolt([0.0160, -0.0225, -0.140], 'steel', { mirror: true });
  k.decal('maker', 0.040, 'left', { p: [-0.01562, -0.0265, -0.112], surf: 'inkDim' });
  grip(k, 0.029, (g, w) => { for (let i = 0; i < 7; i++) g.box(w, 0.0022, i > 1 ? 0.0200 : 0.0170, 'black', { p: [0, -0.0560 - i * 0.0090, 0.0365 + i * 0.0032], r: [-24, 0, 0], b: 0 }); });
  trigger(k);

  // the charging block
  k.to('bolt');
  k.ex([[-0.078, -0.0100], [-0.083, 0.010, 0.003], [-0.071, 0.0300, 0.005], [0.102, 0.0300, 0.004], [0.136, 0.0190, 0.004], [0.136, -0.0100]], 0.038, 'poly', { b: 0.0036, cs: 2, holes: [[[0.034, -0.0020, 0.002], [0.096, -0.0020, 0.002], [0.104, 0.0080, 0.002], [0.096, 0.0180, 0.002], [0.042, 0.0180, 0.002], [0.034, 0.0080, 0.002]]] });
  for (let i = 0; i < 5; i++) k.box(0.0386, 0.0225, 0.0020, 'hole', { p: [0, 0.0105, 0.0655 - i * 0.0062], r: [18, 0, 0], b: 0 });
  for (let i = 0; i < 3; i++) k.box(0.0386, 0.0165, 0.0020, 'hole', { p: [0, 0.0065, -(0.114 + i * 0.0062)], r: [18, 0, 0], b: 0 });
  k.ex([[-0.030, 0.0000], [0.022, 0.0000], [0.026, 0.0090], [0.022, 0.0210], [-0.023, 0.0210]], 0.0394, 'gun', { b: 0.0010 });
  k.ex([[-0.030, -0.0070], [0.108, -0.0070], [0.112, -0.0040], [-0.029, -0.0040]], 0.0390, 'paint', { b: 0.0006 });
  k.ex([[-0.044, 0.0290], [-0.042, 0.0328, 0.001], [0.092, 0.0328, 0.001], [0.100, 0.0290]], 0.0150, 'gun', { b: 0.0010 });
  for (let i = 0; i < 5; i++) k.box(0.0100, 0.0006, 0.0034, 'hole', { p: [0, 0.0329, -(0.030 + i * 0.0110)], b: 0 });
  irons(k, -0.060, 0.0290, 0.113, 0.0250, 0.0430, { gap: 0.0088, wide: 0.0070, post: 0.0062 });
  for (const [u, v] of [[-0.024, 0.0040], [0.018, 0.0170]]) k.bolt([0.0194, v, -u], 'steel', { mirror: true, rad: 0.0022 });

  gripCell(k, 0.020, (g) => g.ex([[-0.036, -0.1275], [-0.086, -0.1225, 0.003], [-0.092, -0.1360, 0.004], [-0.030, -0.1430, 0.005]], 0.034, 'paint', { b: 0.004, cs: 2 }));
  buildFlash(k, { burst: 0.17, len: 0.17, wid: 0.07 });
  const R = GRIP_HAND(), arms = hands(k, R, 'hold');
  const stance = { p: [0.165, -0.010, -0.520], r: [12, 14, -60] };
  return {
    arms,
    muzzle: [0, 0.0075, -0.160], sight: [0, 0.0434, 0.060], relief: 0.30, gaugeCells: 18, vent: [0.03, 0.020, -0.030],
    mark: { p: [0, 0.0205, 0.0775], r: [-32, 0, 0] },
    hip: HIP.spark, feel: FEEL.spark, drawStyle: 'snap', inspectStyle: 'tilt', muzzleStyle: 'open',
    bolt: { travel: 0.030, auto: 1 },
    hands: { R, hold: CUP_HAND(), ...reloadHands(stance, [0, -0.139, 0.060], [-0.0200, 0.0120, 0.050]) },
    reload: { pose: stance, out: [0, -0.945, 0.327], pull: 0.105, charge: 'bolt', grab: 0.25 },
  };
}

// ---------------------------------------------------------------- Hush
/** Slim and quiet: the emitter sits deep in a long latticed baffle; a blue line down its core is the charge. */
function buildHush(k) {
  k.to('body');
  // receiver and frame
  k.ex([[-0.078, -0.0110], [-0.084, 0.0040, 0.004], [-0.068, 0.0220, 0.007], [0.022, 0.0220, 0.003], [0.040, 0.0180], [0.040, -0.0150], [-0.064, -0.0150]], 0.029, 'poly', { b: 0.0055, cs: 2 });
  k.ex([[-0.092, -0.0210, 0.003], [-0.072, -0.0125], [0.076, -0.0125], [0.070, -0.0250, 0.005], [0.044, -0.0310, 0.004], [-0.052, -0.0310], [-0.072, -0.0370, 0.006]], 0.0255, 'polyDk', { b: 0.003, cs: 2 });
  // baffle: dark core, roof and keel, and two lattice sides
  const roof = [[-0.0150, 0.0080], [-0.0150, 0.0125], [-0.0095, 0.0180], [0.0095, 0.0180], [0.0150, 0.0125], [0.0150, 0.0080]];
  k.exF(roof, 0.036, 0.184, 'poly', { b: 0.0008, crease: 30 });
  k.exF(roof.map((p) => [p[0], 0.0030 - p[1]]).reverse(), 0.036, 0.184, 'poly', { b: 0.0008, crease: 30 });
  k.box(0.0210, 0.0180, 0.182, 'black', { p: [0, 0.0015, -0.128], b: 0.0030 });
  const holes = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const u = 0.0475 + i * 0.0206; return [[u, -0.0046, 0.001], [u + 0.0142, -0.0046, 0.001], [u + 0.0196, 0.0076, 0.001], [u + 0.0054, 0.0076, 0.001]]; });
  for (const s of [-1, 1]) {
    k.ex([[0.036, -0.0065], [0.220, -0.0065], [0.220, 0.0095], [0.036, 0.0095]], 0.0026, 'poly', { x: s * 0.0137, b: 0, holes, crease: 30 });
    k.gauge(new THREE.BoxGeometry(0.0010, 0.0046, 0.166), 1, 0, 2, { p: [s * 0.0106, 0.0015, -0.131] });
  }
  for (const u of [0.036, 0.217]) k.exF([[-0.0162, -0.0100], [-0.0162, 0.0130], [-0.0102, 0.0192], [0.0102, 0.0192], [0.0162, 0.0130], [0.0162, -0.0100], [0.0102, -0.0162], [-0.0102, -0.0162]], u, 0.0085, 'gun', { b: 0.0010, crease: 30 });
  // front cap: stepped, with the emitter far down a wide throat
  k.push([0, 0.0015, 0]);
  k.lathe([[0.224, 0.0146], [0.2330, 0.0146], [0.2365, 0.0118], [0.2365, 0.0088], [0.2270, 0.0074], [0.2270, 0.0001]], 'black', { seg: 14 });
  k.lathe([[0.2272, 0.0064], [0.2276, 0.0044]], 'hole', { seg: 12 });
  k.gauge(new THREE.CylinderGeometry(0.0034, 0.0034, 0.0010, 8), 0.02, 0.02, 1, { p: [0, 0, -0.2276], r: [90, 0, 0] });
  k.pop();
  // swept guard: one long bar from the grip to the middle of the baffle
  k.ex([[-0.018, -0.0760], [0.032, -0.0760, 0.008], [0.112, -0.0240, 0.006], [0.122, -0.0130], [0.110, -0.0130], [0.104, -0.0200, 0.004], [0.030, -0.0700, 0.008], [-0.016, -0.0700]], 0.0115, 'polyDk', { b: 0.002, cs: 2 });
  blade(k);
  // back plate with a column of charge ticks between two bolts
  k.exF([[-0.0100, -0.0080, 0.002], [0.0100, -0.0080, 0.002], [0.0100, 0.0130, 0.004], [-0.0100, 0.0130, 0.004]], -0.0850, 0.006, 'gun', { b: 0.0010, cs: 1 });
  k.box(0.0062, 0.0176, 0.0006, 'hole', { p: [0, 0.0024, 0.0852], b: 0 });
  k.gauge(new THREE.BoxGeometry(0.0040, 0.0156, 0.0006), 0, 1, 1, { p: [0, 0.0024, 0.0856] });
  for (const s of [-1, 1]) k.cyl('z', 0.0013, 0.0010, 'steel', { p: [s * 0.0068, 0.0024, 0.0853], seg: 6 });
  // sights on a low spine
  k.ex([[-0.034, 0.0210], [-0.032, 0.0242, 0.001], [0.016, 0.0242, 0.001], [0.024, 0.0200]], 0.0110, 'gun', { b: 0.0008 });
  irons(k, -0.026, 0.0236, 0.208, 0.0175, 0.0345, { gap: 0.0076, wide: 0.0050, post: 0.0060 });
  k.ex([[0.050, 0.0170], [0.052, 0.0196, 0.001], [0.190, 0.0196, 0.001], [0.196, 0.0170]], 0.0060, 'rubber', { b: 0.0006 });
  // selector, pins, stencils
  k.cyl('x', 0.0044, 0.0275, 'steel', { p: [0, -0.0210, -0.046], seg: 10 });
  k.cyl('x', 0.0050, 0.0028, 'paint', { p: [-0.0138, -0.0225, 0.030], seg: 10 });
  k.box(0.0024, 0.0034, 0.0130, 'paint', { p: [-0.0146, -0.0225, 0.0240], b: 0.0007 });
  k.bolt([0.0132, -0.0205, -0.064], 'steel', { mirror: true, rad: 0.0022 });
  k.decal('hush', 0.034, 'left', { p: [-0.0147, 0.0040, -0.004] });
  grip(k, 0.0265, (g, w) => { for (let i = 0; i < 3; i++) g.box(w, 0.0560, 0.0022, 'black', { p: [0, -0.0850, 0.0400 + i * 0.0070], r: [-19.5, 0, 0], b: 0 }); });

  // charging sleeve: a ribbed saddle on the back of the receiver
  k.to('bolt');
  k.exF([[-0.0168, -0.0080], [-0.0168, 0.0140], [-0.0105, 0.0236], [0.0105, 0.0236], [0.0168, 0.0140], [0.0168, -0.0080]], -0.0660, 0.026, 'gun', { b: 0.0012, crease: 30 });
  for (let i = 0; i < 4; i++) k.exF([[-0.0174, -0.0060], [-0.0174, 0.0136], [-0.0109, 0.0243], [0.0109, 0.0243], [0.0174, 0.0136], [0.0174, -0.0060]], -0.0632 + i * 0.0056, 0.0030, i === 3 ? 'paint' : 'black', { b: 0.0005, crease: 30 });

  gripCell(k, 0.018, (g) => { g.ex([[-0.034, -0.1275], [-0.085, -0.1225, 0.003], [-0.089, -0.1310, 0.003], [-0.028, -0.1380, 0.004]], 0.0295, 'polyDk', { b: 0.003, cs: 2 }); g.ex([[-0.040, -0.1310], [-0.028, -0.1300], [-0.026, -0.1385, 0.002], [-0.040, -0.1400, 0.002]], 0.0305, 'paint', { b: 0.0015, cs: 1 }); });
  buildFlash(k, { burst: 0.07, len: 0.09, wid: 0.035 });
  const R = GRIP_HAND(0, 0, 0.0133), arms = hands(k, R, 'hold', 0, 0, 0.0133);
  const stance = { p: [0.165, -0.012, -0.530], r: [10, 14, -58] };
  return {
    arms,
    muzzle: [0, 0.0015, -0.238], sight: [0, 0.0349, 0.026], relief: 0.31, gaugeCells: 12, vent: [0.02, 0.010, -0.110],
    mark: { p: [0, 0.0130, 0.0785], r: [-42, 0, 0] },
    hip: HIP.hush, feel: FEEL.hush, drawStyle: 'lift', inspectStyle: 'roll', muzzleStyle: 'quiet',
    bolt: { travel: 0.016, auto: 1 },
    hands: { R, hold: CUP_HAND(), ...reloadHands(stance, [0, -0.134, 0.058], [-0.0180, 0.0120, 0.053]) },
    reload: { pose: stance, out: [0, -0.945, 0.327], pull: 0.105, charge: 'bolt', grab: 0.25 },
  };
}

// ---------------------------------------------------------------- Buzz
/** Compact automatic: a square body with a ringed snout, a stub to hold in front and a cell twice as long as the grip. */
function buildBuzz(k) {
  k.to('body');
  k.ex([[-0.082, -0.0240], [-0.091, -0.0040, 0.005], [-0.084, 0.0260, 0.006], [0.060, 0.0260, 0.004], [0.076, 0.0170, 0.003], [0.078, -0.0140, 0.003], [0.068, -0.0240]], 0.040, 'poly', { b: 0.0055, cs: 2 });
  k.ex([[-0.088, -0.0320, 0.004], [-0.080, -0.0200], [0.122, -0.0200], [0.128, -0.0280, 0.003], [0.122, -0.0400, 0.004], [0.066, -0.0400, 0.004], [0.054, -0.0320], [-0.052, -0.0320], [-0.070, -0.0370, 0.005]], 0.032, 'polyDk', { b: 0.003, cs: 2 });
  // snout: lit core in a stack of faceted rings, flared mouth
  k.gauge(new THREE.CylinderGeometry(0.0118, 0.0118, 0.062, 8, 1, true), 0, 1, 1, { p: [0, 0, -0.105], r: [-90, 0, 0] });
  for (let i = 0; i < 3; i++) k.lathe([[0.0800 + i * 0.0175, 0.0100], [0.0800 + i * 0.0175, 0.0176], [0.0815 + i * 0.0175, 0.0192], [0.0865 + i * 0.0175, 0.0192], [0.0880 + i * 0.0175, 0.0176], [0.0880 + i * 0.0175, 0.0100]], i === 1 ? 'copper' : 'gun', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  k.lathe([[0.1335, 0.0100], [0.1335, 0.0168], [0.1390, 0.0182], [0.1550, 0.0206], [0.1580, 0.0188], [0.1580, 0.0140], [0.1400, 0.0086], [0.1400, 0.0001]], 'black', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  k.gauge(new THREE.CylinderGeometry(0.0062, 0.0062, 0.0010, 8), 0.02, 0.02, 1, { p: [0, 0, -0.1406], r: [90, 0, 0] });
  // stub in front
  k.ex([[0.082, -0.0360], [0.121, -0.0360], [0.124, -0.0860, 0.008], [0.091, -0.0900, 0.008]], 0.030, 'rubber', { b: 0.006, cs: 2 });
  for (let i = 0; i < 4; i++) k.box(0.0306, 0.0014, 0.0300, 'hole', { p: [0, -0.0520 - i * 0.0085, -0.1040], r: [-4, 0, 0], b: 0 });
  k.ex([[0.0905, -0.0850], [0.1245, -0.0820], [0.1250, -0.0880, 0.003], [0.0925, -0.0920, 0.003]], 0.0315, 'paint', { b: 0.002, cs: 1 });
  // big charge ladders along both shoulders, in dark trays
  for (const s of [-1, 1]) {
    k.box(0.0092, 0.0012, 0.122, 'hole', { p: [s * 0.01735, 0.02345, 0.006], r: [0, 0, -s * 45], b: 0 });
    k.gauge(new THREE.BoxGeometry(0.0062, 0.0012, 0.116), 1, 0, 2, { p: [s * 0.0177, 0.0238, 0.006], r: [0, 0, -s * 45] });
  }
  // top spine with the sights
  k.ex([[-0.070, 0.0250], [-0.064, 0.0375, 0.004], [-0.030, 0.0375, 0.004], [-0.012, 0.0290, 0.003], [0.040, 0.0290, 0.003], [0.050, 0.0250]], 0.0130, 'polyDk', { b: 0.0016, cs: 1, holes: [[[-0.056, 0.0280, 0.002], [-0.032, 0.0280, 0.002], [-0.036, 0.0335, 0.002], [-0.056, 0.0335, 0.002]]] });
  irons(k, -0.052, 0.0370, 0.046, 0.0270, 0.0465, { gap: 0.0092, wide: 0.0078, post: 0.0056 });
  for (let i = 0; i < 4; i++) k.box(0.0110, 0.0010, 0.0040, 'hole', { p: [0, 0.0291, 0.0080 - i * 0.0085], b: 0 });
  // back: buffer cup between two charge columns
  k.exF([[-0.0165, -0.0170, 0.003], [0.0165, -0.0170, 0.003], [0.0165, 0.0180, 0.004], [-0.0165, 0.0180, 0.004]], -0.0940, 0.008, 'gun', { b: 0.0012, cs: 1 });
  k.lathe([[-0.1040, 0.0001], [-0.1040, 0.0076], [-0.1020, 0.0094], [-0.0980, 0.0094], [-0.0970, 0.0074], [-0.0930, 0.0074]], 'rubber', { seg: 12 });
  k.lathe([[-0.1043, 0.0001], [-0.1043, 0.0034]], 'paint', { seg: 6 });
  for (const s of [-1, 1]) {
    k.box(0.0046, 0.0270, 0.0006, 'hole', { p: [s * 0.0126, 0.0010, 0.0942], b: 0 });
    k.gauge(new THREE.BoxGeometry(0.0028, 0.0250, 0.0006), 0, 1, 1, { p: [s * 0.0126, 0.0010, 0.0946] });
    k.bolt([s * 0.0070, 0.0145, 0.0944], 'steel', { axis: 'z', rad: 0.0016 }); k.bolt([s * 0.0070, -0.0135, 0.0944], 'steel', { axis: 'z', rad: 0.0016 });
  }
  // flanks: slot for the charging lug, vents, plates, controls, stencil
  k.box(0.0412, 0.0070, 0.0520, 'hole', { p: [0, 0.0080, -0.0220], b: 0 });
  for (let i = 0; i < 4; i++) k.ex([[-0.0720 + i * 0.0100, -0.0170], [-0.0670 + i * 0.0100, -0.0170], [-0.0610 + i * 0.0100, -0.0060], [-0.0660 + i * 0.0100, -0.0060]], 0.0406, 'hole', { b: 0 });
  k.ex([[-0.022, -0.0170], [0.058, -0.0170], [0.064, -0.0080], [0.060, -0.0010], [-0.016, -0.0010]], 0.0414, 'gun', { b: 0.0010 });
  for (const [u, v] of [[-0.012, -0.0045], [0.054, -0.0130]]) k.bolt([0.0206, v, -u], 'steel', { mirror: true, rad: 0.0022 });
  k.bolt([0.0162, -0.0280, -0.112], 'steel', { mirror: true });
  k.cyl('x', 0.0052, 0.0030, 'paint', { p: [-0.0168, -0.0260, 0.032], seg: 10 }); k.box(0.0026, 0.0036, 0.0140, 'paint', { p: [-0.0176, -0.0260, 0.0255], b: 0.0007 });
  k.decal('buzz', 0.040, 'left', { p: [-0.02085, -0.0092, -0.021] });
  grip(k, 0.030, (g, w) => { for (let i = 0; i < 5; i++) g.box(w, 0.0060, 0.0215, 'black', { p: [0, -0.0570 - i * 0.0125, 0.0375 + i * 0.0044], r: [-5, 0, 0], b: 0 }); });
  trigger(k);

  // charging lugs on both sides
  k.to('bolt');
  for (const s of [-1, 1]) { k.box(0.0060, 0.0056, 0.0120, 'steel', { p: [s * 0.0225, 0.0080, -0.0400], b: 0.0010 }); k.box(0.0060, 0.0110, 0.0100, 'paint', { p: [s * 0.0275, 0.0080, -0.0400], b: 0.0016 }); }

  // long cell
  k.to('cell');
  k.ex([[-0.026, -0.0500], [-0.052, -0.0500], [-0.078, -0.1250], [-0.090, -0.2020, 0.004], [-0.050, -0.2080, 0.004], [-0.044, -0.1290]], 0.0215, 'gun', { b: 0.0025, cs: 1 });
  for (const s of [-1, 1]) k.ex([[-0.0560, -0.1360], [-0.0660, -0.1350], [-0.0770, -0.1950], [-0.0650, -0.1970]], 0.0008, 'inkA', { x: s * 0.0109, b: 0 });
  for (let i = 0; i < 4; i++) k.box(0.0232, 0.0026, 0.0385, 'black', { p: [0, -0.1440 - i * 0.0150, 0.0620 + i * 0.0026], r: [-7, 0, 0], b: 0.0004 });
  k.ex([[-0.048, -0.2020], [-0.093, -0.1950], [-0.097, -0.2070, 0.004], [-0.046, -0.2150, 0.004]], 0.0290, 'paint', { b: 0.003, cs: 2 });
  k.box(0.0140, 0.0030, 0.0180, 'copper', { p: [0, -0.0495, 0.0390], b: 0.0006 });

  buildFlash(k, { burst: 0.15, len: 0.13, wid: 0.08, cellA: 'burstB', cellB: 'arc' });
  const R = GRIP_HAND(0, 0, 0.0150), arms = hands(k, R, 'wrap', 0, 0, 0.0150);
  const stance = { p: [0.190, 0.030, -0.580], r: [8, 14, -62] };
  return {
    arms,
    muzzle: [0, 0, -0.160], sight: [0, 0.0469, 0.052], relief: 0.28, gaugeCells: 20, vent: [0.03, 0.010, -0.010],
    mark: { p: [0, 0.0190, 0.0885], r: [-20, 0, 0] },
    hip: HIP.buzz, feel: FEEL.buzz, drawStyle: 'snap', inspectStyle: 'spin', muzzleStyle: 'wide',
    bolt: { travel: 0.028, auto: 1 },
    hands: {
      R,
      hold: anchor([-0.0155, -0.0620, -0.1040], [-0.002, 0.052, -0.016], [0.34, -0.10, -0.93], [-0.92, -0.05, -0.36]),
      ...reloadHands(stance, [0, -0.211, 0.072]), charge: workHand(stance, [-0.0310, 0.0080, -0.040], [0.22, 0.86, -0.46], [-0.86, 0.38, 0.32]),
    },
    reload: { pose: stance, out: [0, -0.965, 0.262], pull: 0.12, charge: 'bolt', grab: 0.25 },
  };
}

// ---------------------------------------------------------------- Brute
/** Oversized: seven glowing charges in an open drum, a ribbed slab of a barrel and a heavy brake. */
const DRUM_Y = -0.0215;
function buildBrute(k) {
  k.to('body');
  // frame: one block with a window for the drum
  k.ex([[-0.066, -0.0540], [-0.074, -0.0340, 0.008], [-0.094, -0.0260, 0.004], [-0.088, -0.0140], [-0.084, 0.0160, 0.006], [-0.066, 0.0350, 0.006], [0.106, 0.0350, 0.004], [0.116, 0.0250], [0.116, -0.0520, 0.006], [0.100, -0.0640, 0.006], [0.004, -0.0640], [-0.010, -0.0560]], 0.040, 'poly', { b: 0.0036, cs: 2, holes: [[[0.004, -0.0560], [0.074, -0.0560], [0.074, 0.0120], [0.004, 0.0120]]] });
  // barrel: faceted, ringed, under a slotted rib and over a heavy keel
  k.lathe([[0.110, 0.0001], [0.110, 0.0205], [0.232, 0.0205], [0.232, 0.0001]], 'gun', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  for (let i = 0; i < 2; i++) k.lathe([[0.184 + i * 0.0180, 0.0200], [0.184 + i * 0.0180, 0.0238], [0.194 + i * 0.0180, 0.0238], [0.194 + i * 0.0180, 0.0200]], 'black', { seg: 8, r: [0, 0, 22.5], crease: 30 });
  k.ex([[0.104, 0.0160], [0.104, 0.0350, 0.002], [0.236, 0.0350, 0.002], [0.236, 0.0160]], 0.0140, 'poly', { b: 0.0014, cs: 1, holes: [0, 1, 2].map((i) => [[0.123 + i * 0.035, 0.0225], [0.145 + i * 0.035, 0.0225], [0.151 + i * 0.035, 0.0300], [0.129 + i * 0.035, 0.0300]]) });
  k.ex([[0.108, -0.0140], [0.108, -0.0500, 0.004], [0.170, -0.0500, 0.006], [0.206, -0.0140]], 0.0300, 'poly', { b: 0.0040, cs: 1 });
  for (let i = 0; i < 4; i++) k.ex([[0.120 + i * 0.013, -0.0420], [0.127 + i * 0.013, -0.0420], [0.137 + i * 0.013, -0.0250], [0.130 + i * 0.013, -0.0250]], 0.0306, 'hole', { b: 0 });
  // brake
  const sq = (r, c) => [[-r, -r + c], [-r, r - c], [-r + c, r], [r - c, r], [r, r - c], [r, -r + c], [r - c, -r], [-r + c, -r]];
  k.exF(sq(0.0250, 0.0080), 0.228, 0.008, 'gun', { b: 0.0014, crease: 30 });
  k.exF(sq(0.0190, 0.0060), 0.235, 0.012, 'black', { b: 0, crease: 30 });
  k.exF(sq(0.0250, 0.0080), 0.246, 0.016, 'gun', { b: 0.0020, crease: 30, holes: [sq(0.0125, 0.0050)] });
  k.exF(sq(0.0128, 0.0050), 0.2462, 0.004, 'hole', { b: 0 });
  k.gauge(new THREE.CylinderGeometry(0.0078, 0.0078, 0.0010, 8), 0.02, 0.02, 1, { p: [0, 0, -0.2508], r: [90, 0, 0] });
  // seven charge bars over the drum, both sides, and across the back
  for (let i = 0; i < 7; i++) {
    const g = (i + 0.5) / 7, a = -66 + i * 22;
    for (const s of [-1, 1]) { k.gauge(new THREE.BoxGeometry(0.0010, 0.0110, 0.0064), g, g, 0, { p: [s * 0.0202, 0.0235, -(0.0060 + i * 0.0120)], r: [-20, 0, 0] }); }
    k.gauge(new THREE.BoxGeometry(0.0046, 0.0050, 0.0010), g, g, 0, { p: [Math.sin(a * DEG) * 0.0124, 0.0010 + Math.cos(a * DEG) * 0.0124, 0.0897], r: [0, 0, -a] });
  }
  k.ex([[-0.0050, 0.0160], [0.0750, 0.0160], [0.0810, 0.0310], [0.0010, 0.0310]], 0.0402, 'hole', { b: 0 });
  k.ex([[-0.002, -0.0600, 0.004], [0.080, -0.0600, 0.004], [0.080, 0.0140, 0.004], [-0.002, 0.0140, 0.004]], 0.0430, 'gun', { b: 0.0012, cs: 1, holes: [[[0.004, -0.0540], [0.074, -0.0540], [0.074, 0.0100], [0.004, 0.0100]]] });
  // back: a heavy plate with the drum's axle, fins above the hand
  k.exF([[-0.0165, -0.0110, 0.003], [0.0165, -0.0110, 0.003], [0.0175, 0.0100, 0.003], [0.0110, 0.0190, 0.003], [-0.0110, 0.0190, 0.003], [-0.0175, 0.0100, 0.003]], -0.0890, 0.010, 'gun', { b: 0.0014, cs: 1 });
  k.lathe([[-0.0930, 0.0001], [-0.0930, 0.0052], [-0.0915, 0.0070], [-0.0880, 0.0070]], 'steel', { seg: 12, p: [0, 0.0005, 0] });
  k.lathe([[-0.0933, 0.0001], [-0.0933, 0.0030]], 'hole', { seg: 6, p: [0, 0.0005, 0] });
  // flanks of the back half: plate, fins, a seven in the accent colour
  k.ex([[-0.074, -0.0060], [-0.012, -0.0060], [-0.006, 0.0040], [-0.006, 0.0130], [-0.070, 0.0130]], 0.0418, 'gun', { b: 0.0012 });
  k.ex([[-0.0280, 0.0105], [-0.0110, 0.0105], [-0.0110, 0.0080], [-0.0190, -0.0035], [-0.0225, -0.0035], [-0.0152, 0.0074], [-0.0280, 0.0074]], 0.0426, 'paint', { b: 0.0003 });
  for (let i = 0; i < 4; i++) k.box(0.0424, 0.0150, 0.0026, 'hole', { p: [0, 0.0035, 0.0650 - i * 0.0072], r: [18, 0, 0], b: 0 });
  for (const [u, v] of [[0.096, -0.0490], [0.096, 0.0060]]) k.bolt([0.0202, v, -u], 'steel', { mirror: true, rad: 0.0032 });
  k.cyl('z', 0.0052, 0.012, 'steel', { p: [0, DRUM_Y, -0.0790], seg: 8 });
  // sights
  irons(k, -0.052, 0.0340, 0.222, 0.0340, 0.0490, { gap: 0.0098, wide: 0.0084, post: 0.0078 });
  k.ex([[-0.030, 0.0340], [-0.026, 0.0380, 0.001], [0.092, 0.0380, 0.001], [0.098, 0.0340]], 0.0160, 'gun', { b: 0.0010 });
  for (let i = 0; i < 5; i++) k.box(0.0166, 0.0008, 0.0036, 'hole', { p: [0, 0.0380, 0.010 - i * 0.0190], b: 0 });
  grip(k, 0.0320, (g, w) => { for (let i = 0; i < 4; i++) for (const s of [0, 1]) g.box(w, 0.0060, 0.0060, 'black', { p: [0, -0.0580 - i * 0.0150, 0.0350 + i * 0.0050 + s * 0.0115], r: [45, 0, 0], b: 0 }); }, -0.002, -0.0260);
  trigger(k, -0.002, -0.0260);

  // ratchet behind the drum: one notch a shot
  k.to('ratchet');
  const teeth = []; for (let i = 0; i < 14; i++) for (const [da, r] of [[0, 0.0325], [11, 0.0325], [17, 0.0270]]) teeth.push([Math.cos((i * 360 / 14 + da) * DEG) * r, DRUM_Y + Math.sin((i * 360 / 14 + da) * DEG) * r]);
  k.exF(teeth, 0.0050, 0.0050, 'steel', { b: 0, crease: 25 });

  // the drum: two end plates on an axle, seven charges between them
  k.to('cell'); k.push([0, DRUM_Y, 0]);
  k.lathe([[0.0110, 0.0001], [0.0110, 0.0275], [0.0125, 0.0300], [0.0200, 0.0300], [0.0215, 0.0275], [0.0215, 0.0001]], 'gun', { seg: 12 });
  k.lathe([[0.0580, 0.0001], [0.0580, 0.0275], [0.0595, 0.0300], [0.0670, 0.0300], [0.0690, 0.0270], [0.0690, 0.0001]], 'gun', { seg: 12 });
  k.lathe([[0.0375, 0.0100], [0.0375, 0.0292], [0.0420, 0.0292], [0.0420, 0.0100]], 'paint', { seg: 12 });
  k.lathe([[0.0200, 0.0110], [0.0600, 0.0110]], 'black', { seg: 8 });
  for (let i = 0; i < 7; i++) {
    const a = (90 + i * 360 / 7) * DEG, x = Math.cos(a) * 0.0205, y = Math.sin(a) * 0.0205;
    k.gauge(new THREE.CylinderGeometry(0.0074, 0.0074, 0.0380, 8, 1, true), 0.5, 0.5, 1, { p: [x, y, -0.0398], r: [90, 0, 0] });
    k.cyl('z', 0.0078, 0.0022, 'copper', { p: [x, y, -0.0700], seg: 6 });
  }
  k.pop();

  buildFlash(k, { burst: 0.30, len: 0.24, wid: 0.13, side: 0.13 });
  const R = GRIP_HAND(-0.002, -0.026, 0.0160), arms = hands(k, R, 'hold', -0.002, -0.026, 0.0160);
  const stance = { p: [0.185, -0.085, -0.530], r: [8, 20, -26] };
  return {
    arms,
    muzzle: [0, 0, -0.263], sight: [0, 0.0494, 0.052], relief: 0.32, gaugeCells: 7, vent: [0.03, 0.000, -0.040],
    mark: { p: [0, 0.0205, 0.0815], r: [-43, 0, 0] },
    hip: HIP.brute, feel: FEEL.brute, drawStyle: 'heave', inspectStyle: 'roll', muzzleStyle: 'wide',
    moving: [{ group: 'ratchet', at: [0, DRUM_Y, -0.0075], axis: [0, 0, 1], open: 360 / 7, when: 'fire' }],
    hands: { R, hold: CUP_HAND(-0.002, -0.026), ...reloadHands(stance, [-0.026, DRUM_Y - 0.010, -0.040], null, null, [[0.62, 0.30, -0.72], [-0.35, -0.90, -0.10]]) },
    reload: { pose: stance, out: [-1, 0, 0], pull: 0.10, charge: 'slap', grab: 0.35 },
  };
}

// ---------------------------------------------------------------- Edge
/** How the blade moves (form of SWING in gunmotion.js): rows [seconds from the press, right, up, back (m), pitch, yaw,
 *  roll (degrees)] added to the hip pose, rest to rest. at: when the light crosses the centre. quick: across from the
 *  right (the tag itself counts on the press); back: the return when the next one follows at once; heavy: raised, comes
 *  down through the centre at WEAPONS.edge.heavy.wind. */
export const SWING = {
  quick: { at: 0.07, rows: [[0, 0, 0, 0, 0, 0, 0], [0.030, 0.030, 0.042, 0.020, 3, -38, -8], [0.070, -0.090, 0.062, -0.060, -3, -4, -28], [0.130, -0.220, 0.032, -0.030, -9, 40, -36], [0.200, -0.210, -0.028, 0.010, -7, 42, -26], [0.420, 0, 0, 0, 0, 0, 0]] },
  back: { at: 0.09, rows: [[0, 0, 0, 0, 0, 0, 0], [0.045, -0.190, 0.040, -0.010, 3, 42, 30], [0.090, -0.090, 0.066, -0.060, -2, -2, 18], [0.140, 0.020, 0.030, -0.030, -8, -38, 8], [0.210, 0.020, -0.020, 0.010, -6, -30, 2], [0.420, 0, 0, 0, 0, 0, 0]] },
  heavy: { at: 0.22, rows: [[0, 0, 0, 0, 0, 0, 0], [0.130, 0.010, 0.142, 0.010, 43, -16, 24], [0.175, 0.014, 0.150, 0.020, 49, -18, 26], [0.220, -0.080, 0.092, -0.080, -1, -8, 2], [0.300, -0.180, -0.008, -0.060, -21, 16, -16], [0.460, -0.170, -0.058, -0.020, -15, 18, -14], [0.860, 0, 0, 0, 0, 0, 0]] },
};
/** Tag blade: a faceted slab that widens to a blunt nose, and the line of light that tags held clear of it by struts,
 *  all along one side and up the front. A hoop runs in front of the fingers. Nothing on it is thin or pointed. */
function buildEdge(k) {
  k.to('body');
  // slab in two layers with slots through it, a thicker spine, a nose cap
  k.ex([[0.040, -0.0220], [0.042, 0.0140], [0.076, 0.0240, 0.004], [0.206, 0.0360, 0.004], [0.258, 0.0240, 0.004], [0.264, -0.0020, 0.003], [0.246, -0.0170, 0.003], [0.104, -0.0150, 0.003], [0.092, -0.0220]], 0.0110, 'poly',
    { b: 0.0026, cs: 2, holes: [0, 1, 2].map((i) => [[0.118 + i * 0.036, -0.0030], [0.141 + i * 0.036, -0.0030], [0.151 + i * 0.036, 0.0150 + i * 0.002], [0.128 + i * 0.036, 0.0140 + i * 0.002]]) });
  k.ex([[0.104, -0.0095], [0.236, -0.0112], [0.246, -0.0030], [0.104, -0.0030]], 0.0134, 'polyDk', { b: 0.0010 });
  k.ex([[0.056, 0.0140], [0.080, 0.0270, 0.003], [0.202, 0.0386, 0.003], [0.226, 0.0330], [0.220, 0.0270], [0.200, 0.0310], [0.084, 0.0196], [0.066, 0.0090]], 0.0172, 'gun', { b: 0.0020, cs: 1 });
  for (let i = 0; i < 6; i++) k.box(0.0178, 0.0050, 0.0042, 'hole', { p: [0, 0.0280 + i * 0.0013, -(0.100 + i * 0.0140)], r: [5, 0, 0], b: 0 });
  k.ex([[0.244, 0.0310], [0.268, 0.0250, 0.002], [0.282, 0.0190, 0.002], [0.282, 0.0110], [0.262, 0.0060], [0.240, 0.0150]], 0.0160, 'gun', { b: 0.0018, cs: 1 });
  // root: collar, cell cap, the claw the light starts from
  k.ex([[0.036, -0.0270], [0.036, 0.0140, 0.003], [0.060, 0.0200, 0.003], [0.096, 0.0120, 0.003], [0.092, -0.0160], [0.100, -0.0270], [0.096, -0.0350, 0.002], [0.078, -0.0370, 0.003], [0.064, -0.0290]], 0.0180, 'gun', { b: 0.0022, cs: 1 });
  k.ex([[0.050, -0.0170], [0.050, 0.0060], [0.064, 0.0110], [0.080, 0.0050], [0.071, -0.0170]], 0.0194, 'paint', { b: 0.0010 });
  for (const [u, v] of [[0.043, 0.0070], [0.084, -0.0290]]) k.bolt([0.0092, v, -u], 'steel', { mirror: true, rad: 0.0026 });
  k.decal('edge', 0.032, 'left', { p: [-0.0056, 0.0125, -0.1010], r: [0, 0, 0] });
  // struts, then the light: a dark tube and the same tube lit
  for (const u of [0.138, 0.178, 0.218]) k.ex([[u - 0.004, -0.0120], [u + 0.006, -0.0120], [u + 0.003, -0.0285], [u - 0.005, -0.0285]], 0.0100, 'gun', { b: 0.0012 });
  const tube = [[0.094, -0.0285], [0.242, -0.0335], [0.2700, -0.0100], [0.2720, 0.0120], [0.2785, 0.0120], [0.2770, -0.0130], [0.2450, -0.0400], [0.094, -0.0350]];
  k.ex(tube, 0.0064, 'hole', { b: 0 });
  k.ex(tube, 0.0068, 'lit', { b: 0, bucket: 'add' });
  const spot = fxRect('dot'), lit = k.out.body.add[0].uv;                     // the middle of the round sprite: plain white, the tint does the rest
  for (let i = 0; i < lit.length; i += 2) { lit[i] = spot[0] + spot[2] / 2; lit[i + 1] = spot[1] + spot[3] / 2; }
  k.fx('halo', 0.230, 0.060, 'left', { p: [0, -0.0345, -0.176], r: [1.9, 0, 0] });
  k.fx('dot', 0.060, 0.060, 'left', { p: [0, -0.0200, -0.266] });
  // grip: canted core, wrapped ridges, hoop, pommel with a cord ring
  k.push([0, -0.0040, -0.044], [14, 0, 0]);
  k.box(0.0200, 0.0270, 0.122, 'polyDk', { p: [0, 0, 0.058], b: 0.0045 });
  for (let i = 0; i < 8; i++) k.box(0.0248, 0.0312, 0.0104, 'rubber', { p: [0, 0, 0.0125 + i * 0.0124], b: 0.0040 });
  k.box(0.0270, 0.0340, 0.0140, 'gun', { p: [0, 0, 0.1170], b: 0.0036 });
  k.box(0.0278, 0.0120, 0.0080, 'paint', { p: [0, 0, 0.1170], b: 0.0008 });
  k.torus(0.0070, 0.0018, 'steel', { p: [0, 0.0030, 0.1300], r: [0, 90, 0], seg: 10, rs: 5 });
  k.pop();
  k.ex([[0.078, -0.0240], [0.062, -0.0500, 0.014], [0.026, -0.0860, 0.020], [-0.040, -0.0960, 0.020], [-0.078, -0.0700, 0.014], [-0.082, -0.0330], [-0.070, -0.0330], [-0.068, -0.0650, 0.012], [-0.038, -0.0868, 0.018], [0.020, -0.0776, 0.018], [0.050, -0.0480, 0.012], [0.060, -0.0240]], 0.0150, 'polyDk', { b: 0.0030, cs: 3 });
  k.ex([[0.030, -0.0830], [0.024, -0.0875, 0.004], [-0.030, -0.0955, 0.004], [-0.034, -0.0930], [-0.030, -0.0860], [0.020, -0.0776]], 0.0166, 'gun', { b: 0.0010, cs: 1 });

  const R = anchor([0.0125, -0.0230, 0.0130], [0.002, 0.052, -0.016], [-0.12, -0.80, -0.59], [0.98, -0.16, 0.02]);
  const arms = buildHands(k, 'wrap');
  for (const g of ['handL', 'handLopen']) delete k.out[g];                    // one hand only
  k.to('body');
  return {
    arms, swing: SWING, edge: [[0, -0.0330, -0.110], [0, -0.0010, -0.278]],
    muzzle: [0, 0.0000, -0.280], sight: [0, 0.0390, -0.150], relief: 0.40, gaugeCells: 1, vent: null,
    mark: { p: [0, 0.0180, -0.052] },
    hip: HIP.edge, feel: FEEL.edge, drawStyle: 'flick', inspectStyle: 'spin', muzzleStyle: 'quiet',
    hands: { R, hold: null },
    reload: { pose: { p: HIP.edge.p, r: HIP.edge.r }, out: [0, -1, 0], pull: 0, charge: null, grab: 0 },
  };
}

export const SIDEARMS = {
  spark: { build: buildSpark, hip: HIP.spark, feel: FEEL.spark },
  hush: { build: buildHush, hip: HIP.hush, feel: FEEL.hush },
  buzz: { build: buildBuzz, hip: HIP.buzz, feel: FEEL.buzz },
  brute: { build: buildBrute, hip: HIP.brute, feel: FEEL.brute },
  edge: { build: buildEdge, hip: HIP.edge, feel: FEEL.edge },
};
