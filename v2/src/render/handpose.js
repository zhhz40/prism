// Prism Tag v2 - posing the gloved hand (SPEC 14.11). The hand pack holds one right hand at rest with its joints; every
// blaster asks for its own grip in a few angles, worked out once when the blaster is built (dual quaternions, so a bent
// finger keeps its thickness). The same sums as forge/pose.py, which fits the angles.
//   pose = { curl: [[knuckle, middle, tip] x 4] degrees from straight, spread: [x 4], thumb: { base: [flex, out, twist],
//            bend: [middle, tip] }, arm: [x, y, z] }
// Plain arrays in and out: no three.js, tested in Node.
const DEG = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const quat = (ax, deg) => { const a = deg * DEG / 2, u = unit(ax), s = Math.sin(a); return [u[0] * s, u[1] * s, u[2] * s, Math.cos(a)]; };
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qrot = (q, v) => { const t = crs(q, v).map((x) => 2 * x), c = crs(q, t); return [v[0] + q[3] * t[0] + c[0], v[1] + q[3] * t[1] + c[1], v[2] + q[3] * t[2] + c[2]]; };

/** Bend axes and rest angles of a hand, worked out once per pack. joints: 5 x 4 points, tback: where the thumb's nail faces. */
export function handRig(joints, tback) {
  const axes = [], rest = [], tb = unit(tback);
  joints.forEach((J, f) => {
    const D = [0, 1, 2].map((k) => unit(sub(J[k + 1], J[k]))), X = unit(crs(sub(J[3], J[f ? 0 : 1]), f ? [0, 0, 1] : tb));
    const ang = (a, b) => -Math.atan2(dot(crs(a, b), X), dot(a, b) - dot(a, X) * dot(b, X)) / DEG;
    axes.push(X); rest.push([ang(crs([0, 0, 1], X), D[0]), ang(D[0], D[1]), ang(D[1], D[2])]);
  });
  return { joints, tb, axes, rest };
}
/** The 17 rigid moves from rest to `p`: [quaternion, translation] of the palm, three bones a finger from the thumb on, the arm. */
export function handBones(rig, p) {
  const I = [[0, 0, 0, 1], [0, 0, 0]], out = [I], J = rig.joints;
  const then = ([Q, t], q, j) => { const m = qrot(Q, sub(j, qrot(q, j))); return [qmul(Q, q), [t[0] + m[0], t[1] + m[1], t[2] + m[2]]]; };
  const b = p.thumb, X = rig.axes[0];
  const q0 = qmul(quat(sub(J[0][1], J[0][0]), b.base[2]), qmul(quat(rig.tb, b.base[1]), quat(X, -b.base[0]))), t0 = then(I, q0, J[0][0]), t1 = then(t0, quat(X, -b.bend[0]), J[0][1]);
  out.push(t0, t1, then(t1, quat(X, -b.bend[1]), J[0][2]));
  for (let f = 1; f < 5; f++) {
    const c = p.curl[f - 1], r = rig.rest[f], A = rig.axes[f];
    const a = then(I, qmul(quat([0, 0, 1], -p.spread[f - 1]), quat(A, r[0] - c[0])), J[f][0]), e = then(a, quat(A, r[1] - c[1]), J[f][1]);
    out.push(a, e, then(e, quat(A, r[2] - c[2]), J[f][2]));
  }
  const a = p.arm || [0, 0, 0]; out.push(then(I, qmul(quat([0, 0, 1], a[2]), qmul(quat([1, 0, 0], a[0]), quat([0, 1, 0], a[1]))), [0, 0, 0]));
  return out;
}
export const moved = (bone, v) => { const m = qrot(bone[0], v); return [m[0] + bone[1][0], m[1] + bone[1][1], m[2] + bone[1][2]]; };
/** The skin in pose `p`: { pos, nrm, tan } (Float32Array x 3 a vertex). mesh: { n, pos, nrm, tan, bones, weights } at rest. */
export function handSkin(mesh, bones) {
  const n = mesh.n, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), tan = new Float32Array(n * 3);
  const Q = bones.map((b) => b[0]), D = bones.map(([q, t]) => qmul([t[0], t[1], t[2], 0], q).map((x) => x / 2)), r = [0, 0, 0, 0], d = [0, 0, 0, 0];
  const turn = (src, dst, i, t) => {
    const x = src[i], y = src[i + 1], z = src[i + 2], a = r[1] * z - r[2] * y + r[3] * x, b = r[2] * x - r[0] * z + r[3] * y, c = r[0] * y - r[1] * x + r[3] * z;
    dst[i] = x + 2 * (r[1] * c - r[2] * b) + (t ? t[0] : 0); dst[i + 1] = y + 2 * (r[2] * a - r[0] * c) + (t ? t[1] : 0); dst[i + 2] = z + 2 * (r[0] * b - r[1] * a) + (t ? t[2] : 0);
  };
  for (let v = 0; v < n; v++) {
    r.fill(0); d.fill(0); const lead = Q[mesh.bones[v * 4]];
    for (let k = 0; k < 4; k++) {
      let w = mesh.weights[v * 4 + k]; if (!w) continue; const b = mesh.bones[v * 4 + k], q = Q[b], e = D[b];
      if (q[0] * lead[0] + q[1] * lead[1] + q[2] * lead[2] + q[3] * lead[3] < 0) w = -w;
      for (let c = 0; c < 4; c++) { r[c] += q[c] * w; d[c] += e[c] * w; }
    }
    const L = Math.hypot(r[0], r[1], r[2], r[3]); for (let c = 0; c < 4; c++) { r[c] /= L; d[c] /= L; }
    const k = crs(r, d), t = [2 * (r[3] * d[0] - d[3] * r[0] + k[0]), 2 * (r[3] * d[1] - d[3] * r[1] + k[1]), 2 * (r[3] * d[2] - d[3] * r[2] + k[2])], i = v * 3;
    turn(mesh.pos, pos, i, t); turn(mesh.nrm, nrm, i, null); turn(mesh.tan, tan, i, null);
  }
  return { pos, nrm, tan };
}

// ---------------------------------------------------------------- the hands on each blaster
const FITTED = ['grip', 'hold', 'cell', 'pull'], SQUEEZE = [2, 9, 6];
/** The hands as they were fitted on blaster `w` (gun-hands.js: fit[w], made by closing the glove on the blaster's own mesh).
 *  def.poses: the fingers as fitted, the trigger finger straight beside the guard; def.free: that finger on the trigger and
 *  pulled (a hand that opens instead keeps its own). P.shade: the light the gloves lose where they hold, for this hand mesh.
 *  def.long: the sleeve is as long as an arm, so nothing draws it out. H: the hand pack, P: the blaster's pack. */
export function handFit(def, H, P, w) {
  if (!H.sleeve) return def;
  def.long = 1e-6;
  const f = H.fit && H.fit[w]; if (!f) return def;
  for (const k of FITTED) if (f[k] && def.poses[k]) def.poses[k] = { ...def.poses[k], ...f[k] };
  if (f.free && !def.free) def.free = { ...def.poses.grip, ...f.free, curl: f.free.curl.map((c, i) => (i ? c : [c[0] + SQUEEZE[0], c[1] + SQUEEZE[1], c[2] + SQUEEZE[2]])) };
  if (f.shade && P) P.shade = { n: H.mesh.n, ...f.shade };
  return def;
}
/** Where each forearm really ends (def.arms, once the hands are built): the checks that no arm ends in mid-air look there. */
export function armEnds(def, H) {
  if (!H.sleeve || !def.arms) return def;
  for (const k of ['R', 'L']) { const a = def.arms[k]; if (a) { const l = H.sleeve / (Math.hypot(a.fore[0], a.fore[1], a.fore[2]) || 1); a.end = [a.fore[0] * l, a.fore[1] * l, a.fore[2] * l]; } }
  return def;
}
