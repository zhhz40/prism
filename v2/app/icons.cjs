// The icons of the home-screen app, drawn here and written as PNG by build.cjs: the prism seen from above,
// in the two team colours, with the crosshair dot in its middle. Our own drawing; no picture files.
const zlib = require('zlib');
const hex = (h) => [h >> 16 & 255, h >> 8 & 255, h & 255];
const BASE = hex(0x0b0e0c), EDGE = hex(0x1c251e), INK = hex(0xe9eee4), HOT = hex(0xff6b1a), FROST = hex(0x3cc8ff);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** Distance from p to the segment a-b, and how far along it. */
function seg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return [Math.hypot(px - ax - dx * t, py - ay - dy * t), t];
}
// The prism from above: three glass faces meet in the middle, where the game's own crosshair dot sits. -1..1.
const T = [[0, -0.86], [0.86, 0.62], [-0.86, 0.62]], M = [0, 0.1];
const FACE = [[HOT, 1.05, 0.62], [FROST, 0.62, 1.0], [INK, 0.34, 0.2]];  // colour, its brightness at the rim and in the middle
const side = (px, py, a, b) => (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
function ink(x, y, out) {
  let [r, g, b] = out; const add = (c, k) => { k = clamp(k); r += (c[0] - r) * k; g += (c[1] - g) * k; b += (c[2] - b) * k; };
  for (const [i, j, f] of [[2, 0, 0], [0, 1, 1], [1, 2, 2]]) {
    const A = T[i], B = T[j]; if (side(x, y, A, B) < 0 || side(x, y, B, M) < 0 || side(x, y, M, A) < 0) continue;
    const [c, rim, mid] = FACE[f], t = clamp(side(x, y, A, B) / side(M[0], M[1], A, B)), k = rim + (mid - rim) * t;
    add([c[0] * Math.min(1, k), c[1] * Math.min(1, k), c[2] * Math.min(1, k)], 1);
  }
  const inside = side(x, y, T[0], T[1]) > 0 && side(x, y, T[1], T[2]) > 0 && side(x, y, T[2], T[0]) > 0;
  if (inside) for (const p of T) add(BASE, (0.03 - seg(x, y, p[0], p[1], M[0], M[1])[0]) * 160);                                    // the cuts between the faces
  const d = Math.hypot(x - M[0], y - M[1]); add(BASE, (0.27 - d) * 160); add(INK, (0.15 - d) * 160);
  out[0] = r; out[1] = g; out[2] = b;
}
/** RGBA pixels. round: corners of the plate as a share of its size (0 = full square); scale: how much of it the drawing fills. */
function draw(n, round, scale) {
  const px = Buffer.alloc(n * n * 4), ss = 3, c = [0, 0, 0];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let v = 0; v < ss; v++) for (let u = 0; u < ss; u++) {
      const x = ((i + (u + 0.5) / ss) / n) * 2 - 1, y = ((j + (v + 0.5) / ss) / n) * 2 - 1, q = 1 - round * 2;
      if (round && Math.hypot(Math.max(0, Math.abs(x) - q), Math.max(0, Math.abs(y) - q)) > round * 2) continue;
      const k = clamp(1 - Math.hypot(x, y) / 1.3); for (let m = 0; m < 3; m++) c[m] = BASE[m] + (EDGE[m] - BASE[m]) * k;
      ink(x / scale, y / scale, c); r += c[0]; g += c[1]; b += c[2]; a++;
    }
    const o = (j * n + i) * 4; if (a) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a; px[o + 3] = 255 * a / (ss * ss); }
  }
  return px;
}
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const t = Buffer.concat([Buffer.from(type), data]), o = Buffer.alloc(t.length + 8);
  o.writeUInt32BE(data.length, 0); t.copy(o, 4); o.writeUInt32BE(crc(t), t.length + 4); return o;
}
function png(px, n) {
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 6;
  const rows = Buffer.alloc(n * (n * 4 + 1));
  for (let y = 0; y < n; y++) px.copy(rows, y * (n * 4 + 1) + 1, y * n * 4, (y + 1) * n * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** name -> PNG. Android cuts a maskable icon to any shape: everything that counts stays inside the middle 80 %. */
module.exports = {
  icons: () => ({
    'icon-192.png': png(draw(192, 0.2, 0.8), 192), 'icon-512.png': png(draw(512, 0.2, 0.8), 512),
    'icon-mask-512.png': png(draw(512, 0, 0.62), 512), 'apple-touch-icon.png': png(draw(180, 0, 0.76), 180),
  }),
};
