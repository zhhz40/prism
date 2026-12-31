// Prism Tag v2 — the light of the place itself (SPEC 13.20, "The light of the place").
// About once a second the camera picture is read as 8 x 8 coarse dots (Vision.grid). Here the dots are laid, with the way the phone
// points, into a small sphere of directions, 32 x 16 cells: after a look round the game knows where the window or the sun is.
// From the sphere come: where the key light is, how strong and what colour, what is left as fill from above and from below, how
// hard the shadows are, and the cells a small reflection map is painted from (engine.js does the painting).
// Pure sums, no page and no three.js: 64 dots a second into 512 cells. Nothing is stored and nothing leaves the phone.
//
// A phone camera sets its own brightness for every look. So a new look is first matched to what the sphere already holds
// where they overlap (gain), and only then laid in: a window comes out many times brighter than the wall beside it, as it is.
// What the camera shows as pure white is brighter than white by an unknown amount: it counts HOT times.

export const RL = { W: 32, H: 16, HOT: 15, CAP: 2.2, KEEP: 0.5, FADE: 0.992, N: 8 };
const W = RL.W, H = RL.H, CELLS = W * H, PI = Math.PI;
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// direction and size of every cell; row 0 looks straight down, column 0 lies behind (azimuth as a compass: 0 = -z, 90 = +x)
const DX = new Float32Array(CELLS), DY = new Float32Array(CELLS), DZ = new Float32Array(CELLS), OM = new Float32Array(CELLS), LIN = new Float32Array(256);
for (let r = 0; r < H; r++) {
  const e0 = (r / H - 0.5) * PI, e1 = ((r + 1) / H - 0.5) * PI, el = (e0 + e1) / 2, om = (2 * PI / W) * (Math.sin(e1) - Math.sin(e0));
  for (let c = 0; c < W; c++) { const az = ((c + 0.5) / W - 0.5) * 2 * PI, i = r * W + c; DX[i] = Math.sin(az) * Math.cos(el); DY[i] = Math.sin(el); DZ[i] = -Math.cos(az) * Math.cos(el); OM[i] = om; }
}
for (let i = 0; i < 256; i++) LIN[i] = Math.pow(i / 255, 2.2);
const SUM = new Float32Array(CELLS * 7), HIT = [], RATIO = [];

/** An empty sphere. ldr: what the camera showed (linear, in the sphere's own brightness); hdr: the same with white counted as HOT times; w: how well a cell is known, 0..1; over: how far it outshines the place, 0..1; glow: the same, eased. */
export function makeLightMap() { return { ldr: new Float32Array(CELLS * 3), hdr: new Float32Array(CELLS * 3), w: new Float32Array(CELLS), over: new Float32Array(CELLS), glow: new Float32Array(CELLS), gain: 1, n: 0 }; }
export function clearLightMap(M) { for (const k of ['ldr', 'hdr', 'w', 'over', 'glow']) M[k].fill(0); M.gain = 1; M.n = 0; return M; }

/** One look. px: N x N dots, RGBA 0..255 as displayed, top row first. e: the camera's world matrix (16 numbers, three.js order).
 *  tanX, tanY: half the picture's width and height as tangents. turned: the picture lies on its side (its right is the view's up). */
export function lightLook(M, px, e, tanX, tanY, turned) {
  if (!px || px.length < RL.N * RL.N * 4 || !e || !(tanX > 0) || !(tanY > 0)) return M;
  const N = RL.N; HIT.length = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = (j * N + i) * 4, a = ((i + 0.5) / N * 2 - 1) * tanX, b = (1 - (j + 0.5) / N * 2) * tanY, u = turned ? -b : a, v = turned ? a : b;
    let x = e[0] * u + e[4] * v - e[8], y = e[1] * u + e[5] * v - e[9], z = e[2] * u + e[6] * v - e[10]; const l = Math.hypot(x, y, z); if (!(l > 0)) continue; x /= l; y /= l; z /= l;
    const R = px[k], G = px[k + 1], B = px[k + 2], r = LIN[R], g = LIN[G], bl = LIN[B], s = smooth(236, 253, Math.max(R, G, B)), hot = 1 + RL.HOT * s * s;
    const row = clamp(Math.floor((Math.asin(clamp(y, -1, 1)) / PI + 0.5) * H), 0, H - 1), az = Math.atan2(x, -z) / (2 * PI) + 0.5;
    const half = Math.min(0.5, Math.atan((turned ? tanY : tanX) / N) / (2 * PI) / Math.max(0.08, Math.sqrt(1 - y * y))), c0 = Math.floor((az - half) * W), c1 = Math.floor((az + half) * W);
    for (let c = c0; c <= c1; c++) {
      const id = row * W + ((c % W) + W) % W, o = id * 7; if (!SUM[o + 6]) HIT.push(id);
      SUM[o] += r; SUM[o + 1] += g; SUM[o + 2] += bl; SUM[o + 3] += r * hot; SUM[o + 4] += g * hot; SUM[o + 5] += bl * hot; SUM[o + 6]++;
    }
  }
  // how much brighter or darker than the sphere does the camera show things in this look?
  RATIO.length = 0;
  for (const id of HIT) {
    const o = id * 7, n = SUM[o + 6], now = lum(SUM[o], SUM[o + 1], SUM[o + 2]) / n, was = lum(M.ldr[id * 3], M.ldr[id * 3 + 1], M.ldr[id * 3 + 2]);
    if (M.w[id] > 0.4 && now > 0.012 && now < 0.7 && was > 0.004) RATIO.push(was / now);
  }
  if (RATIO.length >= 6) { RATIO.sort((a, b) => a - b); M.gain = clamp(RATIO[RATIO.length >> 1], 0.125, 8); }
  const g = M.gain;
  for (let i = 0; i < CELLS; i++) M.w[i] *= RL.FADE;                     // what was seen long ago counts less
  for (const id of HIT) {
    const o = id * 7, n = SUM[o + 6], q = id * 3, k = M.w[id] > 0.02 ? 1 - RL.KEEP : 1;
    for (let c = 0; c < 3; c++) { M.ldr[q + c] += (SUM[o + c] / n * g - M.ldr[q + c]) * k; M.hdr[q + c] += (SUM[o + 3 + c] / n * g - M.hdr[q + c]) * k; }
    M.w[id] = Math.min(1, M.w[id] + 0.5);
    for (let c = 0; c < 7; c++) SUM[o + c] = 0;
  }
  M.n++;
  return M;
}

/** What an unseen cell is taken to be: the mean of what was seen, brighter above and darker below, as in a room. */
const prior = (y) => (y > 0 ? 1 + 0.3 * y : 1 + 0.75 * y);
const TINT_LO = 0.32, SUN = 0.62;                        // the least a colour keeps of red, green or blue (a deep yellow lamp leaves little blue); the sun's share of the light on a clear day
const KEY_MIN = 0.45;                                   // even in the most even light the key lamp keeps this much: a figure needs a lit side to have a shape
const LEAN_MAX = Math.tan(55 * PI / 180);               // the fill never comes from lower than this off straight above
const RHO_LAMP = 0.41;                                  // today's fill lamp: its lower end is this bright against its upper one
const RHO0 = (() => { const A = 1 + (0.3 - 0.75) / 4, B = 0.75 * (0.6 - 0.25); return (A - B * 2 / 3) / (A + B * 2 / 3); })();      // the same for a place nobody has seen (prior above): 0.43
const tint = (out, r, g, b, k) => {                                     // colour of unit brightness, limited; k = how much of it to believe
  const y = lum(r, g, b); if (!(y > 1e-6) || !(k > 0)) { out[0] = out[1] = out[2] = 1; return out; }
  let tr = clamp(1 + k * (r / y - 1), TINT_LO, 1.9), tg = clamp(1 + k * (g / y - 1), TINT_LO, 1.9), tb = clamp(1 + k * (b / y - 1), TINT_LO, 1.9);
  for (let i = 0; i < 3; i++) { const q = lum(tr, tg, tb); tr = clamp(tr / q, TINT_LO, 1.9); tg = clamp(tg / q, TINT_LO, 1.9); tb = clamp(tb / q, TINT_LO, 1.9); }
  out[0] = tr; out[1] = tg; out[2] = tb; return out;
};
export function makeLight() {
  return { known: 0, sure: 0, dir: [-0.42, 0.86, -0.3], aim: 0, share: 0.25, soft: 0.12, sky: 0, clear: 0, keyK: 1, fillK: 1, key: [1, 1, 1], up: [1, 1, 1], down: [1, 1, 1], fill: [1, 1, 1], upShare: 0.87, axis: [0, 1, 0], skyK: 1, groundK: 1, mean: 0 };
}
/** The light of the place from the sphere -> out (makeLight):
 *  known 0..1: how much of all round was seen; sure 0..1: how far to believe the rest (0: nothing below is filled in)
 *  dir: unit, towards the key light; aim 0..1: how clearly there is one side the light comes from
 *  share: the part of all light that comes from the key (0.25 is the usual room); keyK, fillK: key lamp and fill as multiples of the usual ones
 *  key, up, down, fill: colours of unit brightness (key light, light from above, from below, both); upShare: the part of the fill that comes from above
 *  axis: unit, where the fill comes from most (straight up, or leaning to the window); skyK, groundK: its bright end and its other end as multiples of the usual
 *  soft: how soft the key's shadow is (blur per metre of height); sky 0..1: open sky above, by day; clear 0..1: and it is blue
 *  mean: mean brightness all round as the camera showed it (linear, in the sphere's own brightness) */
export function lightSolve(M, out) {
  let ws = 0, mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < CELLS; i++) { const k = M.w[i] * OM[i], q = i * 3; ws += k; mr += M.ldr[q] * k; mg += M.ldr[q + 1] * k; mb += M.ldr[q + 2] * k; }
  out.known = ws / (4 * PI); out.sure = smooth(0.1, 0.4, out.known);
  if (!(ws > 1e-4)) { out.sure = 0; out.mean = 0; return out; }
  mr /= ws; mg /= ws; mb /= ws; const ym = Math.max(1e-5, lum(mr, mg, mb)), cap = RL.CAP * ym; out.mean = ym;
  let xr = 0, xg = 0, xb = 0, xo = 0, xs = 0, vx = 0, vy = 0, vz = 0, ar = 0, ag = 0, ab = 0, ur = 0, ug = 0, ub = 0, dr = 0, dg = 0, db = 0, skyN = 0, skyAll = 0, blueN = 0, cellN = 0, sx = 0, sz = 0, sm = 0, la = 0, lx = 0, ly = 0, lz = 0;
  for (let c = 0; c < W; c++) {
    let sky = 0, seen = 0;
    for (let r = 0; r < H; r++) {
      const i = r * W + c, q = i * 3, w = Math.min(1, M.w[i] * 1.5), p = (1 - w) * prior(DY[i]), om = OM[i];
      const hr = M.hdr[q] * w + mr * p, hg = M.hdr[q + 1] * w + mg * p, hb = M.hdr[q + 2] * w + mb * p, y = lum(hr, hg, hb), over = y > cap ? 1 - cap / y : 0, keep = 1 - over; M.over[i] = smooth(1.2, 2.6, y / ym);
      if (over > 0) { const e = over * om; xr += hr * e; xg += hg * e; xb += hb * e; xo += e; const ye = y * e; xs += ye; vx += DX[i] * ye; vy += DY[i] * ye; vz += DZ[i] * ye; }
      const a = keep * om; ar += hr * a; ag += hg * a; ab += hb * a; { const ya = y * a; la += ya; lx += DX[i] * ya; ly += DY[i] * ya; lz += DZ[i] * ya; }
      if (DY[i] > 0) { const k = a * DY[i]; ur += hr * k; ug += hg * k; ub += hb * k; } else { const k = -a * DY[i]; dr += hr * k; dg += hg * k; db += hb * k; }
      if (w > 0.5 && DY[i] > 0.08 && DY[i] < 0.75) {                    // above the horizon: is this open sky by day? (blue and bright, or white beyond what the camera holds)
        seen = 1; const l = lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2]) / Math.max(M.gain, 1e-3), blue = M.ldr[q + 2] > 1.12 * M.ldr[q] && l > 0.2, white = y > 8 * Math.max(lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2]), 1e-5) && l > 0.75;
        cellN++; if (blue) blueN++; if (blue || white) { sky = 1; const b = Math.max(0, lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2]) - ym) * om; sx += DX[i] * b; sz += DZ[i] * b; sm += b; }      // only the sky tells where the sun is: a sunlit wall stands opposite it
      }
    }
    skyN += sky; skyAll += seen;
  }
  out.sky = skyAll >= W / 4 ? smooth(0.2, 0.45, skyN / skyAll) : 0;
  // the key: what stands out above the rest, as one lamp; what of it is spread wide goes back to the light from above
  const vl = Math.hypot(vx, vy, vz), conc = xs > 1e-6 ? clamp(vl / xs, 0, 1) : 0, one = smooth(0.35, 0.8, conc);
  out.aim = xs > 1e-6 ? one * smooth(0.02, 0.12, xs / (ym * 4 * PI)) : 0;
  if (vl > 1e-6) { out.dir[0] = vx / vl; out.dir[1] = vy / vl; out.dir[2] = vz / vl; }
  const back = 1 - one, kr = xr * one / PI, kg = xg * one / PI, kb = xb * one / PI;
  ar = (ar + xr * back) / (4 * PI); ag = (ag + xg * back) / (4 * PI); ab = (ab + xb * back) / (4 * PI);
  ur = (ur + xr * back * 0.5) / PI; ug = (ug + xg * back * 0.5) / PI; ub = (ub + xb * back * 0.5) / PI; dr /= PI; dg /= PI; db /= PI;
  const yk = lum(kr, kg, kb), ya = Math.max(1e-6, lum(ar, ag, ab)), yu = lum(ur, ug, ub), yd = lum(dr, dg, db);
  out.share = clamp((yk / 4) / (yk / 4 + ya), 0, 0.9);
  if (out.share < 0.25) out.share = 0.25 + (out.share - 0.25) * smooth(0.35, 0.85, out.known);      // "no key at all" is believed only after a look all round: the window may be behind me
  out.keyK = clamp(out.share / 0.25, KEY_MIN, 2.3); out.fillK = clamp((1 - out.share) / 0.75, 0.3, 1.34);
  // the fill: which side it comes from most, and how much less from the other (the first two terms of the light all round, as one lamp with two ends)
  {
    const A = (la + xs * back) / (4 * PI), k = 3 / (4 * PI), bx = (lx + vx * back) * k, by = (ly + vy * back) * k, bz = (lz + vz * back) * k, bl = Math.hypot(bx, by, bz), X = out.axis;
    const h = Math.hypot(bx, bz), yy = Math.max(by, h / LEAN_MAX, 1e-9), l = Math.hypot(h, yy) || 1; X[0] = h > 1e-9 ? bx / l : 0; X[1] = yy / l; X[2] = h > 1e-9 ? bz / l : 0;
    const rho = A > 1e-9 ? clamp((A - bl * 2 / 3) / (A + bl * 2 / 3), 0, 1) : RHO0, want = clamp(RHO_LAMP * rho / RHO0, 0.12, 0.62);
    out.skyK = clamp((1 + RHO_LAMP) / (1 + want), 0.85, 1.15); out.groundK = clamp(out.skyK * want / RHO_LAMP, 0.55, 1.3);      // never black on the side away from the light
  }
  out.upShare = clamp(yu / Math.max(1e-6, yu + yd), 0.5, 0.95);
  const shown = ym / Math.max(M.gain, 1e-3), col = smooth(0.0008, 0.02, shown);          // a black picture has only colour noise
  tint(out.key, kr, kg, kb, yk > 1e-6 ? col : 0); if (!(yk > 1e-6)) tint(out.key, ar, ag, ab, col);
  tint(out.up, ur, ug, ub, col); tint(out.down, dr, dg, db, col); tint(out.fill, ar, ag, ab, col);
  // a lamp or a window is as wide as it looks; the sun is not, however much of the sky is white round it
  const wide = Math.sqrt(xo / PI), sun = out.sky * smooth(0.5, 0.85, conc);
  out.soft = clamp(Math.tan(Math.min(1.2, wide)) * 0.9 * (1 - sun) + 0.028 * sun + 0.1 * back, 0.028, 0.34);
  // A blue sky means the sun is out, seen or not (a phone held level never looks that high). Then the key is the sun: most of the light, a hard
  // shadow, from the side the sky is brightest on and from well above.
  const clear = out.sky * smooth(0.15, 0.45, cellN ? blueN / cellN : 0); out.clear = clear; out.sure = Math.max(out.sure, 0.85 * clear);
  if (clear > 0 && out.share < SUN) {
    const hid = clear * (1 - smooth(0.3, SUN, out.share)), sl = Math.hypot(sx, sz), d = out.dir;
    if (out.aim < 0.5 && sl > 1e-6 * Math.max(sm, 1e-9) && sm > 0 && sl / sm > 0.2) { const k = hid * (1 - out.aim); d[0] += (sx / sl - d[0]) * k; d[2] += (sz / sl - d[2]) * k; }
    const least = 0.8 - 0.18 * smooth(0.45, 0.8, out.known);          // which side the sun is on is a guess until most of the sky was seen: till then it stands high, and a shadow that points the wrong way is short
    const h = Math.hypot(d[0], d[2]) || 1, y = Math.max(d[1], least * hid), g = Math.sqrt(Math.max(0, 1 - y * y)) / h; d[0] *= g; d[1] = y; d[2] *= g;
    out.share += (SUN - out.share) * hid; out.keyK = clamp(out.share / 0.25, KEY_MIN, 2.3); out.fillK = clamp((1 - out.share) / 0.75, 0.3, 1.34);
    out.aim = Math.max(out.aim, 0.85 * hid * smooth(0.1, 0.3, sm > 0 ? sl / sm : 0)); out.soft += (0.03 - out.soft) * hid;
    for (let c = 0; c < 3; c++) out.key[c] += ([1.06, 1.0, 0.9][c] - out.key[c]) * hid * col;
  }
  return out;
}

/** Glare: how far the picture behind a direction (x, y, z: from the eye, any length) outshines the place, 0..1, and its colour (-> col, unit brightness), as a window does behind
 *  somebody who stands before it. glareStep eases it, dt seconds on: a new look comes about once a second. */
export function glareStep(M, dt) { const f = 1 - Math.exp(-Math.max(0, dt)); for (let i = 0; i < CELLS; i++) M.glow[i] += (M.over[i] - M.glow[i]) * f; }
export function glareAt(M, x, y, z, col) {
  const l = Math.hypot(x, y, z); if (!(l > 0)) return 0;
  const u = (Math.atan2(x, -z) / (2 * PI) + 0.5) * W - 0.5, v = clamp((Math.asin(y / l) / PI + 0.5) * H - 0.5, 0, H - 1.001), c = Math.floor(u), r = Math.floor(v); let g = 0, R = 0, G = 0, B = 0;
  for (let k = 0; k < 4; k++) { const i = (r + (k >> 1)) * W + (c + (k & 1) + W) % W, w = Math.abs(1 - (k & 1) - u + c) * Math.abs(1 - (k >> 1) - v + r); g += M.glow[i] * w; R += M.ldr[i * 3] * w; G += M.ldr[i * 3 + 1] * w; B += M.ldr[i * 3 + 2] * w; }
  tint(col, R, G, B, 1); return g;
}
/** Where the sun stands at a place (degrees) and a time (ms since 1970): unit, towards it, x east, y up, z south. Good to a tenth of a degree (the Astronomical Almanac's short sum). */
export function sunDir(lat, lon, time) {
  const D = PI / 180, d = time / 864e5 - 10957.5, g = (357.528 + 0.9856003 * d) * D, L = (280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, e = 23.439 * D;
  const sd = Math.sin(e) * Math.sin(L), cd = Math.sqrt(1 - sd * sd), h = (280.4606 + 360.9856474 * d + lon) * D - Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), sl = Math.sin(lat * D), cl = Math.cos(lat * D);
  return [-cd * Math.sin(h), sl * sd + cl * cd * Math.cos(h), sl * cd * Math.cos(h) - cl * sd];
}
/** Which way the key should stand, from what the sphere says (to) -> a direction. Out under a clear sky: where the sun is, if the player has given his position (pose.fix, or
 *  pose.last, a rough one will do) and the compass vouches (pose.heading); time: ms since 1970. It is never asked for here. Then it stays there, however much blue is in sight,
 *  until the player was under a roof for 20 seconds. Without them the guess from the sky, once a good part
 *  of the place was seen, is held until clearly more of it was seen (k: how much when it was made), or until another one has pointed more than 60 degrees away for five
 *  seconds: a shadow that wanders is worse than one that is somewhat out. H: makeKeyHold(), one a match. */
export const makeKeyHold = () => ({ d: null, sun: false, at: 0, in: 0, off: 0, k: 0.1 });
export function keyWant(H, to, pose, time, dt) {
  const at = pose && pose.heading != null && (pose.fix || pose.last), t = to.dir, open = to.sky >= 0.5 && to.clear >= 0.5;
  if (to.sky >= 0.5) H.in = 0; else if ((H.in += dt) > 20 && H.sun) { H.sun = false; H.d = null; }
  if (open && at && !(time - H.at < 3e4)) { const d = sunDir(at.lat, at.lon, time); H.at = time; if (d[1] > 0.05) { H.d = d; H.sun = true; } }
  if (H.sun) { to.aim = 1; return H.d; }
  if (!open) return t;
  if (to.known > H.k + 0.1) { H.k = to.known; H.d = null; } else if (!H.d) return t;      // (a look or two is no guess yet)
  if (H.d && 2 * (H.d[0] * t[0] + H.d[2] * t[2]) >= Math.hypot(H.d[0], H.d[2]) * Math.hypot(t[0], t[2])) H.off = 0; else if (!H.d || (H.off += dt) > 5) { H.d = t.slice(); H.off = 0; }
  return H.d;
}

/** How much brighter the place is all round than the part of it the camera looks at now (1: the same). e, tanX, tanY as for lightLook.
 *  A camera that looks at the window shows the room dark; what is drawn into that picture has to follow. */
/** The view against the light, eased: `was` moves to `to` (a new one comes with every look, about once a second) over about a second, the same at any frame rate. */
export function viewStep(was, to, dt) { return dt > 0 ? to + (was - to) * Math.exp(-dt / 1.0) : was; }
/** A colour of the light with only `k` of its hue and all of its brightness: what the mean colour of a picture says about the light
 *  is too much where the things in it have a colour of their own (a wooden floor, a red sofa). */
export function tintShare(c, k, out) {
  const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (let i = 0; i < 3; i++) out[i] = y > 0 ? y * (1 + (c[i] / y - 1) * k) : c[i];
  return out;
}
/** How far the place is a dim one (0 a bright room, daylight and the yard, 1 a room by lamp or fire, a street at night), from the level of its light. */
export function dimOf(ar, level) { return ar ? clamp((0.9 - level) / 0.15, 0, 1) : 0; }
/** How much of the hue of the place's light the weapon and the gloves take: held before the lens they show at once when it is too much. In a dim place, which a camera
 *  shows in the one colour of its lamp, no more than the figures do (actors.js hueLeft): a tan glove in the whole of an orange lamp is a bare hand. */
export const handHue = (level) => 0.65 - 0.35 * dimOf(true, level);
export function lightView(M, e, tanX, tanY) {
  let all = 0, wa = 0, see = 0, ws = 0, m = 0;
  for (let i = 0; i < CELLS; i++) { const w = M.w[i]; if (w > 0.05) { const q = i * 3, k = w * OM[i]; m += lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2]) * k; wa += k; } }
  if (!(wa > 0.6) || !(m > 0)) return 1;
  const cap = RL.CAP * m / wa;                                          // the window itself is the key's business, not the room's
  for (let i = 0; i < CELLS; i++) {
    const w = M.w[i]; if (!(w > 0.05)) continue; const q = i * 3, y = Math.min(cap, lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2])), k = w * OM[i]; all += y * k;
    const zc = -(DX[i] * e[8] + DY[i] * e[9] + DZ[i] * e[10]); if (zc < 0.2) continue;
    const xc = (DX[i] * e[0] + DY[i] * e[1] + DZ[i] * e[2]) / zc, yc = (DX[i] * e[4] + DY[i] * e[5] + DZ[i] * e[6]) / zc;
    if (Math.abs(xc) < tanX && Math.abs(yc) < tanY) { see += lum(M.ldr[q], M.ldr[q + 1], M.ldr[q + 2]) * k; ws += k; }
  }
  if (!(ws > 0.05) || !(see > 0)) return 1;
  const k = smooth(0.1, 0.4, wa / (4 * PI));
  return 1 + k * (clamp((all / wa) / (see / ws), 0.4, 1.2) - 1);        // darker, as against a window; hardly brighter: a dark corner may just be dark things
}

// ---------------------------------------------------------------- the cells of the reflection map ----
// Six small pictures of the sphere, sharp to dull: 32 x 16 as it is, and five of 16 x 8, each blurred as wide as one of the dull
// steps of three.js's own reflection map (the last about as wide as the light a matt thing gathers). Each cell: colour with white
// counted in, and how well it is known.
export const SOFT = [0.25, 0.43, 0.62, 0.81, 1.0], ATLAS = { w: 32, h: 16 + 8 * SOFT.length, range: 16, steps: 10 };
const HW = W / 2, HH = H / 2, HC = HW * HH, HD = new Float32Array(HC * 3), HO = new Float32Array(HC), KERN = [];
for (let r = 0; r < HH; r++) for (let c = 0; c < HW; c++) {
  const e0 = (r / HH - 0.5) * PI, e1 = ((r + 1) / HH - 0.5) * PI, el = (e0 + e1) / 2, az = ((c + 0.5) / HW - 0.5) * 2 * PI, i = r * HW + c;
  HD[i * 3] = Math.sin(az) * Math.cos(el); HD[i * 3 + 1] = Math.sin(el); HD[i * 3 + 2] = -Math.cos(az) * Math.cos(el); HO[i] = (2 * PI / HW) * (Math.sin(e1) - Math.sin(e0));
}
const kernel = (s) => { const k = new Float32Array(HC * HC); for (let a = 0; a < HC; a++) for (let b = 0; b < HC; b++) k[a * HC + b] = Math.exp((HD[a * 3] * HD[b * 3] + HD[a * 3 + 1] * HD[b * 3 + 1] + HD[a * 3 + 2] * HD[b * 3 + 2] - 1) / (s * s)) * HO[b]; return k; };
const HALF = new Float32Array(HC * 4);
const enc = (v) => Math.round(clamp(Math.log2(Math.max(0, v) * 64 + 1) / ATLAS.steps, 0, 1) * 255);
/** What a byte of the atlas stands for (tests). */
export const atlasValue = (byte) => (Math.pow(2, byte / 255 * ATLAS.steps) - 1) / 64;
/** Fill `bytes` (ATLAS.w x ATLAS.h, RGBA) from `cells` (W x H x 4: colour and how well known). */
export function lightAtlas(cells, bytes) {
  const put = (o, r, g, b, w) => { bytes[o] = enc(r); bytes[o + 1] = enc(g); bytes[o + 2] = enc(b); bytes[o + 3] = Math.round(clamp(w, 0, 1) * 255); };
  for (let i = 0; i < CELLS; i++) put(i * 4, cells[i * 4], cells[i * 4 + 1], cells[i * 4 + 2], cells[i * 4 + 3]);
  for (let r = 0; r < HH; r++) for (let c = 0; c < HW; c++) {            // 16 x 8: four cells into one, colour times how well known
    let sr = 0, sg = 0, sb = 0, sw = 0, so = 0;
    for (let d = 0; d < 4; d++) { const i = (r * 2 + (d >> 1)) * W + c * 2 + (d & 1), w = cells[i * 4 + 3] * OM[i]; sr += cells[i * 4] * w; sg += cells[i * 4 + 1] * w; sb += cells[i * 4 + 2] * w; sw += w; so += OM[i]; }
    const o = (r * HW + c) * 4; HALF[o] = sr / so; HALF[o + 1] = sg / so; HALF[o + 2] = sb / so; HALF[o + 3] = sw / so;
  }
  for (let l = 0; l < SOFT.length; l++) {
    const K = KERN[l] || (KERN[l] = kernel(SOFT[l]));
    for (let a = 0; a < HC; a++) {
      let sr = 0, sg = 0, sb = 0, sw = 0, sk = 0; const row = a * HC;
      for (let b = 0; b < HC; b++) { const w = K[row + b], o = b * 4; sr += HALF[o] * w; sg += HALF[o + 1] * w; sb += HALF[o + 2] * w; sw += HALF[o + 3] * w; sk += w; }
      const m = sw > 1e-9 ? 1 / sw : 0, r = (a / HW) | 0, c = a % HW; put(((H + HH * l + r) * ATLAS.w + c) * 4, sr * m, sg * m, sb * m, sw / sk);
    }
  }
  return bytes;
}
const CELL_MAX = 10;
/** The sphere as cells for the reflection map: colour with white counted in, over its own mean (1 = as bright as the place is on average).
 *  rest: what an unseen cell is taken to be, in the same measure (the mean of what the camera showed). */
export function lightCells(M, out, rest) {
  let ws = 0, m = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < CELLS; i++) { const k = Math.min(1, M.w[i] * 1.5) * OM[i], q = i * 3; ws += k; m += lum(M.hdr[q], M.hdr[q + 1], M.hdr[q + 2]) * k; r += M.ldr[q] * k; g += M.ldr[q + 1] * k; b += M.ldr[q + 2] * k; }
  const k = m > 1e-6 ? ws / m : 0;
  for (let i = 0; i < CELLS; i++) {
    const q = i * 3, o = i * 4, y = lum(M.hdr[q], M.hdr[q + 1], M.hdr[q + 2]) * k, c = y > CELL_MAX ? k * CELL_MAX / y : k;
    out[o] = M.hdr[q] * c; out[o + 1] = M.hdr[q + 1] * c; out[o + 2] = M.hdr[q + 2] * c; out[o + 3] = k ? Math.min(1, M.w[i] * 1.5) : 0;
  }
  if (rest) { const y = lum(r, g, b), s = k && y > 1e-6 ? k / ws : 0, t = tint(rest, r, g, b, s ? 1 : 0), l = s ? y * s : 1; t[0] *= l; t[1] *= l; t[2] *= l; }
  return out;
}

// ---------------------------------------------------------------- the reflection map itself ----
// three.js materials read reflections from one texture of 768 x 768 px: six faces of a cube, eleven times, sharp to dull
// (its "PMREM"). Ours has the same layout and is painted straight from the cells above by one small shader, a tile at a time,
// spread over seven frames. Where nothing was seen it shows `prior`: the fixed room picture, filtered once by three.js.
// The texture stays the same object for good, so nobody has to be told when it changes.
const TILE = 768, SIZES = [256, 128, 64, 32, 16, 16, 16, 16, 16, 16, 16], LEVELS = [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5];
const STEPS = [[0, 0, 0.125], [0, 0.125, 0.25], [0, 0.25, 0.375], [0, 0.375, 0.5], [0, 0.5, 0.625], [0, 0.625, 0.75], [0, 0.75, 0.875], [0, 0.875, 1], [1, 0, 0.5], [1, 0.5, 1], [2, 0, 1], [3, 0, 1]];   // [first tile, from, to (shares of its height)]: never more than a twelfth of the texture in one frame; the last step paints all the small ones
const ENV_REST = 40, ENV_SEE = 0.04;                    // frames of rest between two repaints; the least change worth one (against 1 + the value)
const ENV_FS = `uniform sampler2D tPrior; uniform sampler2D tCells; uniform vec3 uRest; uniform vec4 uTile; uniform vec2 uMix;
vec4 cell(vec2 ij, vec2 size, float row) {
  vec4 t = texture2D(tCells, (vec2(mod(ij.x, size.x), row + clamp(ij.y, 0.0, size.y - 1.0)) + 0.5) / vec2(${ATLAS.w}.0, ${ATLAS.h}.0));
  return vec4((exp2(t.rgb * ${ATLAS.steps}.0) - 1.0) * 0.015625 * t.a, t.a);
}
void main() {
  vec2 p = gl_FragCoord.xy - uTile.xy, f = floor(p / uTile.z), uv = floor(p - f * uTile.z) / (uTile.z - 1.0) * 2.0 - 1.0; float face = f.x + 3.0 * f.y;
  vec3 d = normalize(face < 0.5 ? vec3(1.0, uv.y, uv.x) : face < 1.5 ? vec3(-uv.x, 1.0, -uv.y) : face < 2.5 ? vec3(-uv.x, uv.y, 1.0) : face < 3.5 ? vec3(-1.0, uv.y, -uv.x) : face < 4.5 ? vec3(-uv.x, -1.0, uv.y) : vec3(uv.x, uv.y, -1.0));
  vec2 size = uTile.w < 0.5 ? vec2(${W}.0, ${H}.0) : vec2(${HW}.0, ${HH}.0); float row = uTile.w < 0.5 ? 0.0 : ${H - HH}.0 + ${HH}.0 * uTile.w;
  vec2 q = vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5) * size - 0.5, i = floor(q), k = q - i;
  vec4 c = mix(mix(cell(i, size, row), cell(i + vec2(1.0, 0.0), size, row), k.x), mix(cell(i + vec2(0.0, 1.0), size, row), cell(i + vec2(1.0, 1.0), size, row), k.x), k.y);
  vec3 prior = RGBEToLinear(texture2D(tPrior, gl_FragCoord.xy / ${TILE}.0)).rgb * uRest;
  gl_FragColor = vec4(mix(prior, c.rgb / max(c.a, 0.001) * uMix.x, clamp(c.a, 0.0, 1.0) * uMix.y), 1.0);
  #include <encodings_fragment>
}`;
/** The place's reflection map. texture: for envMap, the same object until renew(). show(cells, rest, sure): what it should come to show
 *  (cells: lightCells, rest: colour where nothing was seen as a multiple of the prior, sure 0..1: how far the cells count at all).
 *  step(): once a frame, paints at most one step; true while it is at work. setPrior(texture): the room picture, filtered by three.js.
 *  gain: what a cell of 1 comes out as (the mean brightness of the prior). */
export function makeLightEnv(T, renderer, gain) {
  const fresh = () => {
    const t = new T.WebGLRenderTarget(TILE, TILE, { magFilter: T.NearestFilter, minFilter: T.NearestFilter, generateMipmaps: false, type: T.UnsignedByteType, format: T.RGBEFormat, encoding: T.RGBEEncoding, depthBuffer: false, stencilBuffer: false });
    t.texture.mapping = T.CubeUVReflectionMapping; t.texture.name = 'PMREM.cubeUv'; t.scissorTest = true; return t;
  };
  let rt = fresh();
  const bytes = new Uint8Array(ATLAS.w * ATLAS.h * 4), atlas = new T.DataTexture(bytes, ATLAS.w, ATLAS.h, T.RGBAFormat); atlas.minFilter = atlas.magFilter = T.NearestFilter; atlas.generateMipmaps = false;
  const u = { tPrior: { value: null }, tCells: { value: atlas }, uRest: { value: new T.Vector3(1, 1, 1) }, uTile: { value: new T.Vector4() }, uMix: { value: new T.Vector2(gain, 0) } };
  const mat = new T.ShaderMaterial({ uniforms: u, vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: ENV_FS, depthTest: false, depthWrite: false, toneMapped: false });
  const scene = new T.Scene(), cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; scene.add(quad);
  const shown = new Float32Array(CELLS * 4), want = new Float32Array(CELLS * 4), rest = [1, 1, 1], restTo = [1, 1, 1];
  let at = -1, sure = 0, sureTo = 0, dirty = false, n = 0, rest0 = 0;
  /** How far is what is shown from what is wanted? The largest step, against 1 + the value. */
  const off = () => {
    let far = Math.abs(sureTo - sure);
    for (let i = 0; i < shown.length; i++) { const d = Math.abs(want[i] - shown[i]) / (1 + Math.abs(shown[i])); if (d > far) far = d; }
    for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(restTo[c] - rest[c]));
    return far;
  };
  const tile = (lod, from, to) => {
    const s = SIZES[lod], x = 3 * Math.max(0, 256 - 2 * s), y = (lod === 0 ? 0 : 512) + 2 * s * (lod > 4 ? lod - 4 : 0), y0 = Math.round(2 * s * from), y1 = Math.round(2 * s * to);
    rt.viewport.set(x, y, 3 * s, 2 * s); rt.scissor.set(x, y + y0, 3 * s, y1 - y0); u.uTile.value.set(x, y, s, LEVELS[lod]);
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
  };
  const paint = (i) => {
    if (!u.tPrior.value) return;
    const was = renderer.getRenderTarget(), auto = renderer.autoClear; renderer.autoClear = false;
    try { const st = STEPS[i]; if (i < STEPS.length - 1) tile(st[0], st[1], st[2]); else for (let l = st[0]; l < SIZES.length; l++) tile(l, 0, 1); } finally { renderer.setRenderTarget(was); renderer.autoClear = auto; }
  };
  /** Begin a repaint: what is shown moves half the way to what is wanted (a fade, never a jump). */
  const begin = () => {
    for (let i = 0; i < shown.length; i++) shown[i] += (want[i] - shown[i]) * 0.5;
    for (let c = 0; c < 3; c++) rest[c] += (restTo[c] - rest[c]) * 0.5;
    sure += (sureTo - sure) * 0.5; dirty = true;                         // not there yet: step() looks again after this repaint
    lightAtlas(shown, bytes); atlas.needsUpdate = true; u.uRest.value.set(rest[0], rest[1], rest[2]); u.uMix.value.y = sure; at = 0;
  };
  return {
    get texture() { return rt.texture; }, get busy() { return at >= 0 || dirty; }, get count() { return n; },
    show(cells, r, s) { want.set(cells); restTo[0] = r[0]; restTo[1] = r[1]; restTo[2] = r[2]; sureTo = s; dirty = true; },
    step() {
      if (at < 0) {
        if (rest0 > 0) { rest0--; return false; }
        if (!dirty || !u.tPrior.value) return false;
        if (off() < ENV_SEE) { dirty = false; return false; }              // nothing one could see: no repaint
        begin();
      }
      paint(at); if (++at >= STEPS.length) { at = -1; n++; rest0 = ENV_REST; }
      return true;
    },
    /** Everything at once (the first picture, a new prior, the 3D view came back): no fade. */
    all() { if (!u.tPrior.value) return; shown.set(want); rest[0] = restTo[0]; rest[1] = restTo[1]; rest[2] = restTo[2]; sure = sureTo; lightAtlas(shown, bytes); atlas.needsUpdate = true; u.uRest.value.set(rest[0], rest[1], rest[2]); u.uMix.value.y = sure; for (let i = 0; i < STEPS.length; i++) paint(i); at = -1; dirty = false; rest0 = 0; n++; },
    setPrior(tex) { u.tPrior.value = tex; this.all(); },
    /** The 3D view was taken away and came back: what was painted is gone. A new texture, so that whoever keeps the old one
     *  sees that it changed and makes his own things again (the weapon does). setPrior paints it. */
    renew() { rt.dispose(); rt = fresh(); at = -1; },
    clear() { want.fill(0); restTo[0] = restTo[1] = restTo[2] = 1; sureTo = 0; dirty = true; },
  };
}
