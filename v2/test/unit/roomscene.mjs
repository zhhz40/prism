// A made-up room for the tests of src/room: boxes on a floor, looked at by a camera, and answers as the network gives them:
// 1/z = a * d + b with another a and b for every look, slightly bent, a little noisy. Not a test itself.
export const DEG = Math.PI / 180;
export const rot = (yaw, pitch, roll) => { const a = -yaw * DEG, b = pitch * DEG, c = -(roll || 0) * DEG, [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)], m = (p, q) => p.map((r) => [0, 1, 2].map((j) => r[0] * q[0][j] + r[1] * q[1][j] + r[2] * q[2][j])); return m(m([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]], [[1, 0, 0], [0, cb, -sb], [0, sb, cb]]), [[cc, -sc, 0], [sc, cc, 0], [0, 0, 1]]); };
/** box: [x0, x1, y0, y1, z0, z1], y up, -z ahead; the floor is y = 0. The straight distance from (ox, oy, oz) along (X, Y, Z), 1000 = nothing. */
export function cast(boxes, ox, oy, oz, X, Y, Z) {
  const L = Math.hypot(X, Y, Z); let best = Y < 0 ? oy / -Y : 1e9; const o = [ox, oy, oz], d = [X, Y, Z];
  for (const b of boxes) { let t0 = 1e-6, t1 = 1e9, ok = true; for (let k = 0; k < 3; k++) { if (Math.abs(d[k]) < 1e-9) { if (o[k] < b[2 * k] || o[k] > b[2 * k + 1]) ok = false; continue; } let p = (b[2 * k] - o[k]) / d[k], q = (b[2 * k + 1] - o[k]) / d[k]; if (p > q) [p, q] = [q, p]; t0 = Math.max(t0, p); t1 = Math.min(t1, q); } if (ok && t0 < t1) { const t = t0 > 1e-6 ? t0 : t1; if (t > 1e-6 && t < best) best = t; } }
  return Math.min(1000, best * L);
}
export const ROOM = [[-3, 3, 0, 2.6, -5, 3]], TABLE = [-.7, .9, .70, .75, -1.35, -.4], SOFA = [-1.6, .6, 0, .85, -3.6, -2.7];
let s = 11; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
/** One look. told: what the sensors say (default: the truth); shear: everything on the right reads this share farther than in the middle. -> { d, w, h, view } */
export function look(boxes, view, o = {}) {
  const w = o.w || 98, h = o.h || 56, at = o.at || [0, 0], eye = o.eye || view.eye, M = rot(view.yaw, view.pitch, view.roll), tx = Math.tan((o.hfov || view.hfov) * DEG / 2), ty = tx / view.ratio, d = new Float32Array(w * h), a = o.a || .03 + .03 * rnd(), b = o.b === undefined ? .02 + .12 * rnd() : o.b;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = ((i + .5) / w * 2 - 1) * tx, y = (1 - (j + .5) / h * 2) * ty, z = cast(boxes, at[0], eye, at[1], M[0][0] * x + M[0][1] * y - M[0][2], M[1][0] * x + M[1][1] * y - M[1][2], M[2][0] * x + M[2][1] * y - M[2][2]) / Math.hypot(x, y, 1), q = 1 / z * (1 - (o.shear || 0) * x / tx); d[j * w + i] = Math.max(0, (q * (1 + (o.bend === undefined ? .03 : o.bend) * Math.sin(q * 5)) * (1 + (o.noise === undefined ? .01 : o.noise) * (rnd() * 2 - 1)) - b) / a); }
  return { d, w, h, view: { ...view, ...(o.told || {}) }, a, b };
}
export const VIEW = { hfov: 66, ratio: 16 / 9, yaw: 0, pitch: -30, roll: 0, eye: 1.62 };
export const sweep = (boxes, o = {}) => [-36, -24, -12, 0, 12, 24, 36].map((y, i) => look(boxes, { ...VIEW, yaw: (o.from || 0) + y * (o.wide === undefined ? 1 : o.wide), pitch: (o.pitch || -30) + (i % 3 - 1) * 3, roll: (i % 2) * 2 }, { ...o, told: o.tell ? o.tell((o.from || 0) + y, i) : undefined }));
