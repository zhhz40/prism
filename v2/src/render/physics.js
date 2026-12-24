// Prism Tag - the physics of small things you can see: spent cases, chips, thrown grenades. Pictures only: the host
// decides where a grenade goes off, this decides how it gets there. A thing is a small ball; the world is the floor and,
// in the yard, the shapes of src/core/arena.js (boxes and upright round stones) as one flat array.
// No allocation after makePhysics / planThrow's scratch: step() may run for every case on every frame.
const G = 9.81, STEP = 1 / 120, REST = 0.35;
const N = 7;                                             // per solid: x, z, half width (or radius), half depth (0 = round), bottom, top, spare

/** What things bounce on: `boxes` as in arena.js, `yard` = {minX, maxX, minZ, maxZ} of the outer walls or null (open floor). */
export function makePhysics(boxes, yard) {
  const S = new Float64Array(boxes.length * N), count = boxes.length;
  boxes.forEach((b, i) => S.set([b.x, b.z, b.r || b.w / 2, b.r ? 0 : b.d / 2, b.y || 0, b.h, 0], i * N));
  const n = new Float64Array(4);                         // the last contact: normal and depth
  // Numbers go in and out by this array: a number with a fraction handed to a function is boxed, and that is garbage
  // for every chip on every frame. [seconds, radius, bounce, friction, hardest knock]
  const io = new Float64Array(5), at = new Float64Array(3);

  /** Deepest overlap of a ball with the world -> n. */
  function touch(x, y, z, r) { at[0] = x; at[1] = y; at[2] = z; io[1] = r; return hit(at, 0); }
  function hit(b, i0) {
    const x = b[i0], y = b[i0 + 1], z = b[i0 + 2], r = io[1];
    n[3] = 0;
    if (y < r) { n[0] = 0; n[1] = 1; n[2] = 0; n[3] = r - y; }
    if (yard) {
      let d = yard.minX + r - x; if (d > n[3]) { n[0] = 1; n[1] = 0; n[2] = 0; n[3] = d; }
      d = x - yard.maxX + r; if (d > n[3]) { n[0] = -1; n[1] = 0; n[2] = 0; n[3] = d; }
      d = yard.minZ + r - z; if (d > n[3]) { n[0] = 0; n[1] = 0; n[2] = 1; n[3] = d; }
      d = z - yard.maxZ + r; if (d > n[3]) { n[0] = 0; n[1] = 0; n[2] = -1; n[3] = d; }
    }
    for (let i = 0, o = 0; i < count; i++, o += N) {
      const y0 = S[o + 4], y1 = S[o + 5]; if (y > y1 + r || y < y0 - r) continue;
      const px = x - S[o], pz = z - S[o + 1], hx = S[o + 2], hz = S[o + 3];
      let sx, sz, side;                                  // the nearest side: normal and how deep (negative = outside)
      if (hz === 0) {
        const d = Math.sqrt(px * px + pz * pz); side = hx - d; if (side < -r) continue;
        if (d > 1e-6) { sx = px / d; sz = pz / d; } else { sx = 1; sz = 0; }
      } else {
        const ax = hx - Math.abs(px), az = hz - Math.abs(pz); if (ax < -r || az < -r) continue;
        if (ax < az) { side = ax; sx = px < 0 ? -1 : 1; sz = 0; } else { side = az; sx = 0; sz = pz < 0 ? -1 : 1; }
      }
      const top = y1 - y, low = y - y0;
      let d = side, k = 0; if (top < d) { d = top; k = 1; } if (low < d && y0 > 0) { d = low; k = 2; }
      d += r; if (d <= n[3]) continue;
      if (k === 0) { n[0] = sx; n[1] = 0; n[2] = sz; } else { n[0] = 0; n[1] = k === 1 ? 1 : -1; n[2] = 0; }
      n[3] = d;
    }
    return n[3] > 0;
  }
  /** One bounce of velocity b[i+3..5] at the contact in n: io[2] = how much speed comes back, io[3] = friction. */
  function bounce(b, i) {
    const e = io[2], mu = io[3];
    const vn = b[i + 3] * n[0] + b[i + 4] * n[1] + b[i + 5] * n[2]; if (vn >= 0) return;
    const back = -vn < REST && n[1] > 0.5 ? 0 : e, tx = b[i + 3] - vn * n[0], ty = b[i + 4] - vn * n[1], tz = b[i + 5] - vn * n[2], tv = Math.sqrt(tx * tx + ty * ty + tz * tz);
    const k = tv > 1e-6 ? Math.max(0, 1 - mu * (1 + back) * -vn / tv) : 0;     // Coulomb: friction takes at most mu times the push
    b[i + 3] = tx * k - vn * back * n[0]; b[i + 4] = ty * k - vn * back * n[1]; b[i + 5] = tz * k - vn * back * n[2];
    if (-vn > io[4]) io[4] = -vn;
  }
  /** Move the ball at b[i..i+5] (position, velocity) by dt. Returns the hardest knock it took (m/s), 0 = none. */
  function step(b, dt, r, e, mu, i = 0) { io[0] = dt; io[1] = r; io[2] = e; io[3] = mu; run(b, i); return io[4]; }
  /** The same without boxing: io[0..3] filled in, the knock comes back in io[4]. */
  function run(b, i) {
    const dt = io[0];
    const sp = Math.sqrt(b[i + 3] * b[i + 3] + b[i + 4] * b[i + 4] + b[i + 5] * b[i + 5]) + G * dt;
    const parts = Math.min(12, Math.max(1, Math.ceil(sp * dt / 0.09))), h = dt / parts; io[4] = 0;
    for (let k = 0; k < parts; k++) {
      b[i + 4] -= G * h; b[i] += b[i + 3] * h; b[i + 1] += b[i + 4] * h; b[i + 2] += b[i + 5] * h;
      for (let c = 0; c < 3 && hit(b, i); c++) {
        b[i] += n[0] * n[3]; b[i + 1] += n[1] * n[3]; b[i + 2] += n[2] * n[3];
        bounce(b, i);
      }
    }
    // lying still: what gravity gave it this frame was taken away again
    if (b[i + 4] === 0 && b[i + 3] * b[i + 3] + b[i + 5] * b[i + 5] < 1e-4) { b[i + 3] = 0; b[i + 5] = 0; }
  }
  return { step, run, io, touch, normal: n };
}

// ---------- thrown grenades: the way from the hand to the spot the host has already chosen ----------
export const PLAN_N = 97;                                // samples of a planned throw (x, y, z each)
const E_NADE = 0.34, MU_NADE = 0.42, B = new Float64Array(6);
/** Fly it once: first arc to (lx, lz) in t1 seconds, then free. Writes the samples to `out` when given; ends in B. */
function fly(ph, out, x, y, z, lx, lz, t1, T, r) {
  B[0] = x; B[1] = y; B[2] = z; B[3] = (lx - x) / t1; B[4] = (r - y) / t1 + 0.5 * G * t1; B[5] = (lz - z) / t1;
  const steps = Math.ceil(T / STEP), h = T / steps; let k = 0;
  for (let s = 0; s <= steps; s++) {
    if (out) while (k < PLAN_N && k * T / (PLAN_N - 1) <= s * h + 1e-6) { out[k * 3] = B[0]; out[k * 3 + 1] = B[1]; out[k * 3 + 2] = B[2]; k++; }
    if (s < steps) ph.step(B, h, r, E_NADE, MU_NADE);
  }
  if (out) for (; k < PLAN_N; k++) { out[k * 3] = B[0]; out[k * 3 + 1] = B[1]; out[k * 3 + 2] = B[2]; }
}
const OPEN = makePhysics([], null);
/** Plan a throw from the hand (x, y, z) that comes to rest at (tx, tz) after dur + fuse seconds: a real arc, real bounces
 *  off floor and walls, a roll. The landing point is found by trying; what is left over is spread along the way. */
export function planThrow(out, ph, x, y, z, tx, tz, dur, fuse, r) {
  const T = dur + fuse, dist = Math.sqrt((tx - x) * (tx - x) + (tz - z) * (tz - z)), base = Math.min(0.42 + 0.032 * dist, 0.7 * T);
  let world = ph, best = 1e9, bx = tx, bz = tz, bt = base;
  for (let pass = 0; pass < 4 && best > 0.12; pass++) {  // flat first, then higher to clear a wall, at last as if nothing stood there
    if (pass === 3) { if (best < 0.7) break; world = OPEN; best = 1e9; }
    const t1 = pass === 3 ? base : Math.min(base * (1 + 0.28 * pass), 0.84 * T);
    let lx = x + (tx - x) * 0.85, lz = z + (tz - z) * 0.85;
    for (let it = 0; it < 6; it++) {
      fly(world, null, x, y, z, lx, lz, t1, T, r);
      const ex = tx - B[0], ez = tz - B[2], err = Math.sqrt(ex * ex + ez * ez);
      if (err < best) { best = err; bx = lx; bz = lz; bt = t1; }
      if (err < 0.03) break;
      lx += ex * 0.85; lz += ez * 0.85;
    }
  }
  fly(world, out, x, y, z, bx, bz, bt, T, r);
  const ex = tx - B[0], ez = tz - B[2];
  for (let k = 0; k < PLAN_N; k++) { const f = k / (PLAN_N - 1); out[k * 3] += ex * f; out[k * 3 + 2] += ez * f; }
  return best;
}
/** Where it is t seconds after leaving the hand (T = dur + fuse) -> o[0..2]. */
export function sampleThrow(p, t, T, o) {
  const f = Math.min(1, Math.max(0, t / T)) * (PLAN_N - 1), i = Math.min(PLAN_N - 2, f | 0), k = f - i, a = i * 3;
  o[0] = p[a] + (p[a + 3] - p[a]) * k; o[1] = p[a + 1] + (p[a + 4] - p[a + 1]) * k; o[2] = p[a + 2] + (p[a + 5] - p[a + 2]) * k;
}
