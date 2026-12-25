// Real cover: from metres to the two small pictures the graphics chip cuts with (src/render/cover.js), made in the worker once per look.
//   cutLook()    for every point of the last camera picture: 1/metres along the viewing axis from which on a thing of the game is hidden there, 0 = nobody is
//   cutMemory()  the same by direction for everything the phone remembers, 1/straight metres
//   hidden(), hideFrom()  the same question asked with numbers on the page, as the chip asks it: a soldier's plate and the rules must not say otherwise than the picture
// So all the care is in these numbers and the chip only compares. The care: a thing hides what stands clearly behind it, never what stands about where it is
// (Memory.needs: 5 % where the numbers are good, 35 % far away); the floor hides nobody; the EDGE comes from the last picture, the METRES from the memory,
// which has seen the thing several times: so a soldier near a sofa does not come and go while the network's numbers breathe; and what the picture says
// against the memory counts only when the next look says it too. When unsure, the soldier is shown.
const DEG = Math.PI / 180, TRUST = 0.25, SAME = 1.35, FLOOR = 0.16;
/** The outer rim of the picture is left to the memory: the network is poor there. */
export const RIM = 0.97;

/** d: 1/metres along the axis with sharp edges (sharpen() of see.js), or null; view: when the picture was taken; reach: 1/metres as far as the floor backs the numbers; mem: the Memory, which has taken this look in already */
export function cutLook(d, w, h, view, reach, mem, out) {
  const { W, H, low, high } = mem, tx = Math.tan(view.hfov * DEG / 2), ty = tx / view.ratio, eye = view.eye, dp = (high - low) / H;
  const a = view.yaw * DEG, cy = Math.cos(a), sy = Math.sin(a), cp = Math.cos(view.pitch * DEG), sp = Math.sin(view.pitch * DEG), cr = Math.cos((view.roll || 0) * DEG), sr = Math.sin((view.roll || 0) * DEG);
  for (let j = 0, o = 0; j < h; j++) { const y0 = (1 - (j + 0.5) / h * 2) * ty; for (let i = 0; i < w; i++, o++) {
    const x0 = ((i + 0.5) / w * 2 - 1) * tx, x = x0 * cr + y0 * sr, y = -x0 * sr + y0 * cr, Y = y * cp + sp, z1 = y * sp - cp, X = x * cy - z1 * sy, Z = x * sy + z1 * cy, l = Math.sqrt(x0 * x0 + y0 * y0 + 1);
    const inv = d[o] / l, flat = Math.sqrt(X * X + Z * Z), pit = Math.atan2(Y, flat) / DEG;
    if (eye + Y / l / inv < FLOOR || !(pit > low && pit < high)) { out[o] = 0; continue; }
    const c = Math.min(W - 1, Math.floor(((Math.atan2(X, -Z) / (2 * Math.PI)) + 1) % 1 * W)), r = Math.min(H - 1, Math.floor((high - pit) / dp)), k = r * W + c;
    out[o] = near(mem, k, c, r, inv, reach, eye) * l;
  } }
  return out;
}
/** On the page, the question the chip asks. look: { cut, w, h, tx, ty, R } (R: rows of the turn from the room to that camera, x right, y up, z back) or null; mem: { cut, W, H, low, high } or null.
 *  (X, Y, Z): the point from the phone, metres, in the room's axes. -> true: something real stands before it */
export function hidden(look, mem, X, Y, Z) { return edge(look, mem, X, Y, Z) > 1; }
/** The same for a whole way: (X, Y, Z) one metre long. -> metres from which on everything on it is hidden, or Infinity. So what a shot meets and what the picture cuts are one number. */
export function hideFrom(look, mem, X, Y, Z) { const e = edge(look, mem, X, Y, Z); return e > 0 ? 1 / e : Infinity; }
/** How far the point is, as a share of the metres from which on its direction is hidden: above 1 it is hidden, 0 nothing hides there. */
function edge(look, mem, X, Y, Z) {
  if (look) { const R = look.R, z = -(R[6] * X + R[7] * Y + R[8] * Z); if (z > 1e-6) { const x = (R[0] * X + R[1] * Y + R[2] * Z) / z / look.tx, y = (R[3] * X + R[4] * Y + R[5] * Z) / z / look.ty; if (x > -RIM && x < RIM && y > -RIM && y < RIM) return smooth(look.cut, look.w, look.h, (x + 1) / 2 * look.w, (1 - y) / 2 * look.h, false) * z; } }
  if (!mem) return 0; const flat = Math.sqrt(X * X + Z * Z), D = Math.sqrt(flat * flat + Y * Y), pit = Math.atan2(Y, flat) / DEG; if (!(pit > mem.low && pit < mem.high)) return 0;
  return smooth(mem.cut, mem.W, mem.H, (Math.atan2(X, -Z) / (2 * Math.PI) + 1) % 1 * mem.W, (mem.high - pit) / (mem.high - mem.low) * mem.H, true) * D;
}
/** Between the four points round (x, y), as a texture is read. */
function smooth(a, w, h, x, y, round) {
  x -= 0.5; y -= 0.5; const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, i0 = i < 0 ? (round ? i + w : 0) : i, i1 = i + 1 >= w ? (round ? i + 1 - w : w - 1) : i + 1, j0 = (j < 0 ? 0 : j) * w, j1 = (j + 1 >= h ? h - 1 : j + 1) * w;
  return (a[j0 + i0] * (1 - fx) + a[j0 + i1] * fx) * (1 - fy) + (a[j1 + i0] * (1 - fx) + a[j1 + i1] * fx) * fy;
}
/** What this point says and what the cells round its direction remember. -> 1/straight metres from which on it hides, or 0 */
function near(mem, k, c, r, inv, reach, eye) {
  const { W, H } = mem; let best = 0, off = Infinity, at = k, known = 0;
  for (let q = -1; q <= 1; q++) { if (r + q < 0 || r + q >= H) continue; for (let p = -1; p <= 1; p++) {
    const n = (r + q) * W + (c + p + W) % W, t = mem.trust(n); if (!(t > TRUST)) continue; known++; const v = mem.inv[n], e = v > inv ? v / inv : inv / v; if (e < off) { off = e; best = v; at = n; }
  } }
  if (!known) return 0; if (off > SAME) return 0;                       // never seen like this before: the next look may say it again
  return best * (1 - mem.needs(at, best, Math.min(reach, mem.back[at]), eye));
}
export function cutMemory(mem, eye, out) {
  const { W, H, low, high, n } = mem, dp = (high - low) / H;
  for (let j = 0, k = 0; j < H; j++) { const s = Math.sin((high - (j + 0.5) * dp) * DEG); for (let i = 0; i < W; i++, k++) {
    if (!(mem.sure[k] > 0) || !(mem.trust(k) > TRUST)) { out[k] = 0; continue; } const v = mem.inv[k]; out[k] = eye + s / v < FLOOR ? 0 : v * (1 - mem.needs(k, v, mem.back[k], eye));
  } }
  return out;
}
