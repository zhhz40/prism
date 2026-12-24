// Real cover: one picture whose answer is known. The first time the network runs on a phone it looks at this drawn room (floor boards,
// two walls, a sofa, a crate) and must say what it says on the machine it was tested on: some graphics chips compute nonsense without
// an error. The answer is kept as the mean of each 14 x 14 patch in one byte (tools/room-known.py makes it with the full network).

const W = 23, H = 13;                    // patches of the 322 x 182 picture
const ANSWER = 'DgsJBwcHBwYGBgUFBAMCAgICAgIEBggODAkHBwYGBgUFBAQEAgIBAQICAgQHCA4MCAYGBgUFBAQDAwMCAQEBAQECBAcJDwwIBgUFBAQEAwMCAgEBAQABAQEEBwkPDAgUJSQlJykrKygBAQEAAAAAAAMHChAMCR05ODo9QUNFQwEBAQEAAAAABAcLEQ0JK0hISk5PUFFSBgcHBQQCAgEFCA0VJGN6eHh5eXl5d3goJSQeFxIQEBAPET5riIiHh4aFhYWFhktGREGFtbi8okcwbHeJiYiIh4eHhoaGaWRjYa3n7vD07YCIio+QkJCPj46OjYuFgYB/ufD5+vz/s6ChoqOjoqKioaGgn52bmpq88Pn6/P63tre3t7e3t7a2tbW0s7KyssHx+fr8/cI=';
const EYE = 1.5, PITCH = -14 * Math.PI / 180, TX = Math.tan(33 * Math.PI / 180), TY = TX * 9 / 16;
const BOXES = [[-1.9, 0, -4.2, 0.1, 0.45, -3.2, 150, 92, 70], [-1.9, 0, -4.45, 0.1, 0.95, -4.2, 162, 100, 76], [0.75, 0, -2.6, 1.35, 0.6, -2.0, 176, 142, 92]];   // seat, back, crate: x0 y0 z0 x1 y1 z1 r g b
const grain = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };

/** The picture, RGBA, any size of 16:9. */
export function picture(w, h, out) {
  const px = out || new Uint8ClampedArray(w * h * 4), cp = Math.cos(PITCH), sp = Math.sin(PITCH);
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k += 4) {
    const x = (2 * (i + 0.5) / w - 1) * TX, y0 = (1 - 2 * (j + 0.5) / h) * TY, y = y0 * cp + sp, z = y0 * sp - cp;      // the ray of this point
    let t = 1e9, r = 0, g = 0, b = 0, l = 1;
    const hit = (d, R, G, B, light) => { if (d > 0.05 && d < t) { t = d; r = R; g = G; b = B; l = light; } };
    if (y < 0) { const d = -EYE / y, X = x * d, Z = z * d, plank = grain(Math.floor(X / 0.16), Math.floor(Z / 1.4 + Math.floor(X / 0.16) * 0.37)); hit(d, 150 + plank * 34, 112 + plank * 26, 76 + plank * 18, X / 0.16 - Math.floor(X / 0.16) < 0.06 ? 0.6 : 0.95); }
    if (z < 0) { const d = -5.6 / z, Y = EYE + y * d, X = x * d; hit(d, 206, 200, 188, Y < 0.12 ? 1.12 : X > 0.5 && X < 1.4 && Y < 2.05 ? 0.62 : 0.92 - 0.05 * Math.abs(X)); }
    if (x < 0) { const d = -2.7 / x, Z = z * d; hit(d, 186, 190, 196, 0.72 + 0.04 * (Z + 5.6)); }
    if (x > 0) { const d = 2.7 / x; hit(d, 196, 190, 180, 0.66); }
    if (y > 0) hit((2.6 - EYE) / y, 232, 230, 226, 0.98);
    for (const q of BOXES) {
      let n = 0, f = 1e9, side = 0; const lo = [q[0], q[1] - EYE, q[2]], hi = [q[3], q[4] - EYE, q[5]], v = [x, y, z];
      for (let a = 0; a < 3; a++) { const u = lo[a] / v[a], w1 = hi[a] / v[a], s = Math.min(u, w1), e = Math.max(u, w1); if (s > n) { n = s; side = a; } if (e < f) f = e; }
      if (n < f && n > 0) hit(n, q[6], q[7], q[8], side === 1 ? 1.12 : side === 0 ? 0.68 : 0.88);
    }
    if (y < 0 && Math.abs(t + EYE / y) < 1e-6) for (const q of BOXES) { const X = x * t, Z = z * t, dx = Math.max(q[0] - X, 0, X - q[3]), dz = Math.max(q[2] - Z, 0, Z - q[5]), m = Math.hypot(dx, dz); if (m < 0.3) l *= 0.55 + 1.5 * m; }   // soft shadow where things stand
    const f = l * (0.97 + 0.06 * grain(i * 0.71, j * 0.37)); px[k] = r * f; px[k + 1] = g * f; px[k + 2] = b * f; px[k + 3] = 255;
  }
  return px;
}
/** The mean answer of each patch. */
export function patches(d, w, h) {
  const o = new Float32Array(W * H), n = new Float32Array(W * H);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = Math.min(H - 1, Math.floor(j * H / h)) * W + Math.min(W - 1, Math.floor(i * W / w)); o[k] += d[j * w + i]; n[k]++; }
  for (let k = 0; k < o.length; k++) o[k] /= n[k];
  return o;
}
/** Does this answer to the picture look like the known one? -> { ok, like: 0..1 (correlation) } */
export function judge(d, w, h, answer = ANSWER) {
  const a = patches(d, w, h), b = Uint8Array.from(atob(answer), (c) => c.charCodeAt(0)); let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0; const n = a.length;
  for (let i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n; } for (let i = 0; i < n; i++) { const u = a[i] - ma, v = b[i] - mb; ab += u * v; aa += u * u; bb += v * v; }
  const like = aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0; return { ok: like > 0.97, like: Math.round(like * 10000) / 10000 };
}
export const SIZE = [W, H];
