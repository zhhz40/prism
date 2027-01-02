// A plain JPEG (baseline, one scan, no restarts: as small pictures are written) -> { width, height, data: RGBA }, so that a test without a browser can look at a picture that lies in the source, like the known one of src/client/finder.js.
const ZIG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const COS = Array.from({ length: 64 }, (_, i) => Math.cos(((2 * (i >> 3) + 1) * (i & 7) * Math.PI) / 16) * ((i & 7) ? 0.5 : Math.SQRT1_2 / 2));      // [8 x + u]
export function jpeg(b) {
  const q = [], codes = {}; let parts = null, W = 0, H = 0, at = 2, word = 0, left = 0;
  const two = (i) => b[i] * 256 + b[i + 1];
  for (;;) {
    if (b[at] !== 0xff) throw new Error('no marker'); const kind = b[at + 1], len = two(at + 2), end = at + 2 + len; let i = at + 4;
    if (kind === 0xdb) while (i < end) { if (b[i] >> 4) throw new Error('16 bit'); q[b[i] & 15] = b.subarray(i + 1, i + 65); i += 65; }
    else if (kind === 0xc0) { H = two(i + 1); W = two(i + 3); parts = Array.from({ length: b[i + 5] }, (_, k) => ({ id: b[i + 6 + 3 * k], h: b[i + 7 + 3 * k] >> 4, v: b[i + 7 + 3 * k] & 15, q: b[i + 8 + 3 * k], dc: 0 })); }
    else if (kind === 0xc4) while (i < end) { const t = new Map(), name = b[i]; let code = 0, s = i + 17; for (let n = 1; n <= 16; n++) { for (let k = 0; k < b[i + n]; k++) t.set(n * 65536 + code++, b[s++]); code *= 2; } codes[name] = t; i = s; }
    else if (kind === 0xda) { for (let k = 0; k < b[i]; k++) { const p = parts.find((o) => o.id === b[i + 1 + 2 * k]); p.d = codes[b[i + 2 + 2 * k] >> 4]; p.a = codes[16 + (b[i + 2 + 2 * k] & 15)]; } at = end; break; }
    else if (kind >= 0xc1 && kind <= 0xcf) throw new Error('not baseline');
    at = end;
  }
  const bit = () => { if (!left) { word = b[at++]; if (word === 0xff) at++; left = 8; } left--; return (word >> left) & 1; };
  const next = (t) => { let code = 0; for (let n = 1; n <= 16; n++) { code = code * 2 + bit(); const v = t.get(n * 65536 + code); if (v !== undefined) return v; } throw new Error('no such code'); };
  const take = (n) => { let v = 0; for (let k = 0; k < n; k++) v = v * 2 + bit(); return n && v < 2 ** (n - 1) ? v - 2 ** n + 1 : v; };
  const hm = Math.max(...parts.map((p) => p.h)), vm = Math.max(...parts.map((p) => p.v)), cols = Math.ceil(W / (8 * hm)), rows = Math.ceil(H / (8 * vm)), F = new Float64Array(64), G = new Float64Array(64);
  for (const p of parts) { p.w = 8 * cols * p.h; p.px = new Float64Array(p.w * 8 * rows * p.v); }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (const p of parts) for (let v = 0; v < p.v; v++) for (let h = 0; h < p.h; h++) {
    F.fill(0); p.dc += take(next(p.d)); F[0] = p.dc * q[p.q][0]; for (let k = 1; k < 64; k++) { const s = next(p.a); if (!s) break; k += s >> 4; if (s & 15) F[ZIG[k]] = take(s & 15) * q[p.q][k]; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += COS[8 * x + u] * F[8 * y + u]; G[8 * y + x] = s; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += COS[8 * y + u] * G[8 * u + x]; p.px[(8 * (r * p.v + v) + y) * p.w + 8 * (c * p.h + h) + x] = s + 128; }
  }
  const data = new Uint8ClampedArray(W * H * 4).fill(255), see = (p, x, y) => p.px[((y * p.v / vm) | 0) * p.w + ((x * p.h / hm) | 0)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const l = see(parts[0], x, y), cb = see(parts[1], x, y) - 128, cr = see(parts[2], x, y) - 128, o = 4 * (y * W + x); data[o] = l + 1.402 * cr; data[o + 1] = l - 0.344136 * cb - 0.714136 * cr; data[o + 2] = l + 1.772 * cb; }
  return { width: W, height: H, data };
}
