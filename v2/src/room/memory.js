// What the phone remembers of the real room: metres by direction, seen from where the player stands. Every look of the camera (fit.js) is
// put in; the game asks whether something real stands before a soldier, where a shot or a grenade meets the sofa, and which way that
// surface looks. No page, no pictures, no imports: it runs in the worker that fills it and on the page that asks it.
//
//   put(d, w, h, view, fit, now)    one look, now in seconds; looks that fit.js does not call good are not taken
//   at(yaw, pitch)                  -> { m, trust }: straight metres to the first real thing there, trust 0..1 (0 = never seen). One object, used again
//   hides(x, y, z, eye)             0..1: is something real before this point? x (east) and z (south) in metres from the phone, y above the floor.
//                                   0.5 and more = yes. NOT SURE IS NO: a soldier wrongly shown is the game as it always was
//   ray(x, y, z, dx, dy, dz, max, eye)   metres from that point along that way to the first real thing (not the floor), or Infinity
//   normal(yaw, pitch, out)         which way the surface looks, roughly
//   touch(x, y, z, r, eye, n)       a small ball there: how deep it sits in the skin of what is seen there, and which way is out -> n[0..3]
//   walk(dx, dz)                    the player went that far (metres, east and south)
//   tick(now), clear(), pack(), load(packed)     time passes; forget; the same memory for another thread (two arrays, may be transferred)
// The cells: W round the circle, H from `low` to `high` degrees of pitch, half a degree each. SPEC "The room" has the measurements.
const DEG = Math.PI / 180, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
export const HELD = 180;                                                             // s until a new look may no longer hold on to what was seen (rooms stay as they are)
const FORGET = 30, SAME = 0.13, FLOOR = 0.16, TURNED = 2, NUDGE = 1.5;                 // s until a thing not seen again hides nobody any more (people move); how much two looks may differ and still mean the same thing; below this height it is floor; degrees from which on a look is another view; up to this much nearer is somewhat
const LAP = 3, SKIN = 0.1, UPRIGHT = 0.9, SIDE = 50, BENT = 0.03;   // cells to each side that say how a surface lies; metres a ball is found inside it: more than it goes in one step; so much of the way it looks lies level: a wall; cells to each side in which a wall is looked for that goes on behind something tall; see span
const KEEP = 256, FRESH = 1, NONE = -1, BESIDE = -2;                                                          // answers of behind() kept, and for so many s
const STANDS = 0.25, WIDE = 0.065, GROUND = 0.1, DIM = 0.06;   // how much of the margin is asked where the thing's foot is seen on the floor; nearer to 0 than this (1/m, so beyond 15 m) at eye height speaks for being out of doors; a look sees the ground when so much of its picture is floor; so much more margin in a picture that is nearly too dark (dim, 0..1, set by see.js)
/** How unevenly three values one after the other change, as a share of the middle one; 9: one of them is not known. */
const bend = (u, v, w) => (u && v && w ? Math.abs(u - 2 * v + w) / v : 9);

/** Math.atan2, but a good deal quicker: a ray asks for two angles at every step. Never more than a millionth of a radian off, a cell is 8700 of them wide. (Abramowitz and Stegun 4.4.49) */
export function angle(y, x) {
  const a = x < 0 ? -x : x, b = y < 0 ? -y : y, steep = b > a, q = steep ? a / b : a > 0 ? b / a : 0, s = q * q;
  let r = q * (1 + s * (-0.3333314528 + s * (0.1999355085 + s * (-0.1420889944 + s * (0.1065626393 + s * (-0.0752896400 + s * (0.0429096138 + s * (-0.0161657367 + s * 0.0028662257))))))));
  if (steep) r = Math.PI / 2 - r; if (x < 0) r = Math.PI - r; return y < 0 ? -r : r;
}

export class Memory {
  constructor(opt) {
    const o = Object.assign({ W: 720, low: -60, high: 40 }, opt); this.W = o.W; this.low = o.low; this.high = o.high; this.H = Math.round(o.W * (o.high - o.low) / 360); const n = this.n = this.W * this.H;
    this.inv = new Float32Array(n); this.sure = new Float32Array(n); this.seen = new Float32Array(n); this.back = new Float32Array(n); this.hold = new Float32Array(n);   // 1/metres, 0..1, when, how far the look it came from is backed (1/metres), how well that look itself held on to the floor
    this.inv2 = new Float32Array(n); this.new2 = new Uint8Array(n);                                  // what a look said against it, and from which view (from), 0: nothing
    this.from = 1; this.fromYaw = this.fromPitch = NaN;
    this.now = 0; this.out = { m: 0, trust: 0, grip: 0, back: 0, hold: 0 }; this.know = this.know.bind(this); this.spare = null; this.looks = 0; this.px = 0; this.pz = 0; this.open = 0; this.dim = 0; this.lasts = FORGET;                       // lasts: s until it says nothing of a thing not seen again (the page asks for longer: room.js); open: 0 a room, 1 out of doors (far things at eye height): there the numbers are worth less
    this.rearOf = new Int32Array(KEEP).fill(-1); this.rearAt = new Int32Array(KEEP); this.rearFar = new Float64Array(KEEP); this.rearOwn = new Float64Array(KEEP); this.keptAt = 0;                       // see rear()
    this.sn = new Float32Array(this.W); this.cn = new Float32Array(this.W); for (let i = 0; i < this.W; i++) { this.sn[i] = Math.sin((i + 0.5) / this.W * 2 * Math.PI); this.cn[i] = Math.cos((i + 0.5) / this.W * 2 * Math.PI); }
  }
  /** The cells have changed: what was found out from them does not count any more. */
  changed() { this.rearOf.fill(-1); this.keptAt = this.now; }
  clear() { this.changed(); this.sure.fill(0); this.inv.fill(0); this.new2.fill(0); this.looks = 0; this.open = 0; this.px = this.pz = 0; this.from = 1; this.fromYaw = this.fromPitch = NaN; }
  tick(now) { if (now > this.now) this.now = now; if (this.now - this.keptAt > FRESH) this.changed(); }
  /** World direction (any length) -> the cell's number, or -1 outside. */
  cell(X, Y, Z) { const p = angle(Y, Math.sqrt(X * X + Z * Z)) / DEG; if (!(p > this.low && p < this.high)) return -1; let i = Math.floor((angle(X, -Z) / (2 * Math.PI) + 1) * this.W); while (i >= this.W) i -= this.W; const j = Math.min(this.H - 1, Math.floor((this.high - p) / (this.high - this.low) * this.H)); return j * this.W + i; }
  trust(k) { const s = this.sure[k]; return s > 0 ? s * clamp(1.25 * (1 - (this.now - this.seen[k]) / this.lasts), 0, 1) : 0; }
  /** Is it still good to hold a new look on to? A sofa seen two minutes ago hides nobody (somebody may have moved it), but it says what a metre is. */
  grip(k) { const s = this.sure[k]; return s > 0 ? s * clamp(1.25 * (1 - (this.now - this.seen[k]) / HELD), 0, 1) : 0; }
  know(X, Y, Z, out) { const k = this.cell(X, Y, Z); if (k < 0 || !(this.sure[k] > 0)) { out.trust = 0; out.grip = 0; out.m = 0; return out; } out.m = 1 / this.inv[k]; out.trust = this.trust(k); out.grip = this.grip(k); out.back = this.back[k]; out.hold = this.hold[k]; return out; }
  at(yaw, pitch) { const a = yaw * DEG, p = pitch * DEG, c = Math.cos(p); return this.know(Math.sin(a) * c, Math.sin(p), -Math.cos(a) * c, this.out); }

  put(d, w, h, view, g, now) {
    if (!g || g.good === false) return false; this.now = Math.max(this.now, now); this.settle(); this.changed(); this.looks++;
    if (!(Math.abs((view.yaw - this.fromYaw + 540) % 360 - 180) < TURNED && Math.abs(view.pitch - this.fromPitch) < TURNED)) { this.from = this.from % 250 + 1; this.fromYaw = view.yaw; this.fromPitch = view.pitch; }
    const { W, H, low, high } = this, tx = Math.tan(view.hfov * DEG / 2), ty = tx / view.ratio, dp = (high - low) / H, reach = Math.atan(Math.hypot(tx, ty)) / DEG + 1, back = g.reach > 0 ? 1 / g.reach : 0.4, held = g.hold === undefined ? 1 : g.hold, first = 0.35 + 0.35 * clamp(g.sure === undefined ? 1 : g.sure, 0, 1), sees = g.floor === undefined || g.floor > GROUND;
    const cy = Math.cos(view.yaw * DEG), sy = Math.sin(view.yaw * DEG), cp = Math.cos(view.pitch * DEG), sp = Math.sin(view.pitch * DEG), rr = (view.roll || 0) * DEG, cr = Math.cos(rr), sr = Math.sin(rr);
    const j0 = Math.max(0, Math.floor((high - Math.min(89, view.pitch + reach)) / dp)), j1 = Math.min(H - 1, Math.ceil((high - Math.max(-89, view.pitch - reach)) / dp)), c = Math.floor((view.yaw / 360 + 4) * W), m = Math.min(W >> 1, Math.ceil(reach * 1.5 / 360 * W));
    let n = 0, wide = 0;
    for (let j = j0; j <= j1; j++) {
      const pit = (high - (j + 0.5) * dp) * DEG, sP = Math.sin(pit), cP = Math.cos(pit), ahead = sP > -0.07 && sP < 0.24;
      for (let q = c - m; q <= c + m; q++) {
        const i = q % W, X = this.sn[i] * cP, Z = -this.cn[i] * cP, x1 = X * cy + Z * sy, z1 = -X * sy + Z * cy, yy = sP * cp + z1 * sp, zz = -sP * sp + z1 * cp; if (zz > -0.05) continue;
        const u = (x1 * cr - yy * sr) / -zz / tx, v = (x1 * sr + yy * cr) / -zz / ty; if (u <= -0.97 || u >= 0.97 || v <= -0.97 || v >= 0.97) continue;
        const inv = Math.max(0.01, g.a * d[Math.min(h - 1, ((1 - v) / 2 * h) | 0) * w + Math.min(w - 1, ((u + 1) / 2 * w) | 0)] + g.b) * -zz; if (ahead) { n++; if (inv < WIDE) wide++; } this.learn(j * W + i, inv, first, back, held, this.now, sees);
      }
    }
    if (n > 200) this.open = Math.max(this.open * 0.98, ramp(wide / n, 0.12, 0.3)); return true;
  }
  /** One cell, one new answer. The same thing again: averaged in, and surer. Another thing: it has to say so twice before it is believed, so an edge that jumps from look to look stands still. Only out of doors a farther answer counts at once (when unsure, show), if the look sees the ground: one
   *  into the trees and the sky holds on to a few near things alone and reads them up to twice too far.
   *  A known thing that all at once reads somewhat nearer has to be read so from two directions: a phone held still sends one picture and its one mistake again and again. */
  learn(k, inv, first, back, held, now, sees) {
    const t = this.trust(k), old = this.inv[k];
    if (!(t > 0.15)) { this.inv[k] = inv; this.sure[k] = first; this.seen[k] = now; this.back[k] = back; this.hold[k] = held; this.new2[k] = 0; return; }
    if (Math.abs(inv - old) < SAME * 0.5 * (inv + old) + 0.008) { this.inv[k] = old + (inv - old) * 0.5; this.sure[k] = Math.min(1, t + 0.25 * first); this.seen[k] = now; this.back[k] = Math.min(this.back[k], back); this.hold[k] += (held - this.hold[k]) * (held > this.hold[k] ? 0.5 : 0.2); this.new2[k] = 0; return; }
    let again = this.new2[k] && Math.abs(inv - this.inv2[k]) < 2 * SAME * 0.5 * (inv + this.inv2[k]) + 0.01; if (again && this.new2[k] === this.from && inv > old && inv < old * NUDGE) { this.seen[k] = now; return; }
    if (again || (inv < old && sees && this.open > 0.5)) { this.inv[k] = again ? 0.5 * (inv + this.inv2[k]) : inv; this.sure[k] = first; this.seen[k] = now; this.back[k] = back; this.hold[k] = held; this.new2[k] = 0; return; }
    this.inv2[k] = inv; this.new2[k] = this.from; this.sure[k] = Math.max(0.2, t - 0.12); this.seen[k] = now;
  }

  hides(x, y, z, eye) {
    x += this.px; z += this.pz; const Y = y - eye, D = Math.sqrt(x * x + Y * Y + z * z); if (!(D > 0.4)) return 0; const k = this.cell(x, Y, z); if (k < 0) return 0; const dy = Y / D, i = k % this.W, W = this.W;
    return 0.5 * this.one(k, D, dy, eye) + 0.125 * (this.one(i ? k - 1 : k + W - 1, D, dy, eye) + this.one(i < W - 1 ? k + 1 : k - W + 1, D, dy, eye) + this.one(k >= W ? k - W : k, D, dy, eye) + this.one(k < this.n - W ? k + W : k, D, dy, eye));
  }
  one(k, D, dy, eye) {
    const t = this.trust(k); if (t < 0.25) return 0; const inv = this.inv[k], r = 1 / inv; if (r >= D || eye + r * dy < FLOOR) return 0;
    const lnr = 1 - r / D; if (lnr < 0.06) return 0; const far = this.far(k, inv, this.back[k], eye); return ramp(lnr, 0.06 + 0.24 * far, 0.12 + 0.28 * far) * ramp(t, 0.25, 0.4);
  }
  /** How little the metres of this cell are worth, 0..1: far away, out of doors, beyond what the floor backs. A quarter of it where the thing's foot is seen on the floor. */
  far(k, inv, back, eye) { const r = 1 / inv, far = Math.max(Math.max(ramp(r, 3.5, 6), 0.7 * ramp(back - inv, 0, 0.08)) * (0.1 + 0.9 * this.open), ramp(r, 5, 8)); return far > 0.15 && this.stands(k, inv, eye) ? far * STANDS : far; }
  /** How much nearer than a point the thing has to be to hide it, as a share: 5 % where the numbers are good, 35 % where they are not, and more in a dim picture. For the pictures the chip cuts with (cut.js). */
  needs(k, inv, back, eye) { return 0.05 + DIM * this.dim + 0.30 * this.far(k, inv, back, eye); }
  /** Down from this cell: does the surface go on to the floor, and does the floor begin there at the same distance? Then it stands where it reads. The wall over a hedge does not. */
  stands(k, inv, eye) {
    const { W, H } = this, dp = (this.high - this.low) / H * DEG; let i = inv; for (let q = k + W, j = 1; j < 90 && q < this.n; q += W, j++) {
      const v = this.inv[q]; if (!(this.sure[q] > 0.1)) return false; const p = this.high * DEG - ((q / W | 0) + 0.5) * dp; if (eye + Math.sin(p) / v < FLOOR + 0.12) return v < inv * 1.25 && v > inv * 0.8; if (Math.abs(v - i) > 0.1 * i || v > inv * 1.3) return false; i = v; } return false;
  }
  ray(x, y, z, dx, dy, dz, max, eye) {
    x += this.px; z += this.pz; const l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (!(l > 0)) return Infinity; dx /= l; dy /= l; dz /= l; let t = 0.05, was = 0, pt = 0; const end = Math.min(max, 60);
    for (let i = 0; i < 160 && t < end; i++) {
      const X = x + dx * t, Y = y + dy * t - eye, Z = z + dz * t, r = Math.sqrt(X * X + Y * Y + Z * Z), k = r > 0.3 ? this.cell(X, Y, Z) : -1; let gap = 0.5;                       // gap > 0: before the surface
      if (k >= 0 && this.trust(k) > 0.25) { const R = 1 / this.inv[k]; if (eye + R * Y / r > FLOOR) { gap = R - r; if (gap <= 0 && (was > 0 || (i === 0 && gap > -0.35)) && gap > -Math.max(0.6, 0.12 * R)) return i === 0 ? 0 : pt + (t - pt) * was / (was - gap); was = gap; } else was = Math.max(was, 0.5); } else was = 0.5;
      pt = t; t += clamp(Math.abs(gap) * 0.4, 0.06, 0.45);
    }
    return Infinity;
  }
  normal(yaw, pitch, out) {
    const a = yaw * DEG, p = pitch * DEG, c = Math.cos(p), fx = Math.sin(a) * c, fy = Math.sin(p), fz = -Math.cos(a) * c; out.x = -fx; out.y = -fy; out.z = -fz;
    if (!this.span(yaw, pitch, 1, 0, 0) || !this.span(yaw, pitch, 0, 1, 2)) return out; const T = this.pts, A = T[0], B = T[1], C = T[2], D = T[3];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = D[0] - C[0], vy = D[1] - C[1], vz = D[2] - C[2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.sqrt(nx * nx + ny * ny + nz * nz); if (!(l > 1e-9)) return out;
    const s = nx * fx + ny * fy + nz * fz > 0 ? -1 / l : 1 / l; out.x = nx * s; out.y = ny * s; out.z = nz * s; return out;
  }
  /** Two points of the surface at (yaw, pitch), one after the other along (dx, dy) -> pts[o], pts[o + 1]. On something flat 1/metres changes evenly from step to step (BENT: by how much it may not).
   *  Where it does not, there is an edge or a corner, and the points are taken on the side that goes on evenly from here. */
  span(yaw, pitch, dx, dy, o) {
    const X = 1.25 * dx, Y = 1.25 * dy, m = this.close(yaw, pitch); if (!m) return false; const a = this.close(yaw - X, pitch - Y), b = this.close(yaw + X, pitch + Y); let from = -1, to = 1;
    if (bend(a, m, b) > BENT) { const low = bend(m, a, this.close(yaw - 2 * X, pitch - 2 * Y)), up = bend(m, b, this.close(yaw + 2 * X, pitch + 2 * Y)); if (low > 8 && up > 8) return false; if (low <= up) { from = -2; to = 0; } else { from = 0; to = 2; } }
    return !!this.p3(yaw + X * from, pitch + Y * from, o) && !!this.p3(yaw + X * to, pitch + Y * to, o + 1);
  }
  /** 1/metres there, 0: not known */
  close(yaw, pitch) { const a = yaw * DEG, p = pitch * DEG, c = Math.cos(p), k = this.cell(Math.sin(a) * c, Math.sin(p), -Math.cos(a) * c); return k < 0 || !(this.sure[k] > 0) ? 0 : this.inv[k]; }
  /** n: [x, y, z, depth], written (and true) when it sits deeper than n[3] says. Only the skin of a thing is known: a ball well behind it has fallen behind it, and what stops it there is the
   *  wall one sees above the thing (behind). Not the floor: that is flat. */
  touch(x, y, z, r, eye, n) {
    x += this.px; z += this.pz; const Y = y - eye, l = Math.sqrt(x * x + Y * Y + z * z); if (!(l > 0.35)) return false; const k = this.cell(x, Y, z); if (k < 0 || !(this.trust(k) > 0.25)) return false;
    const R = 1 / this.inv[k], gap = R - l; if (gap > 0.6) return false; if (gap < -0.9 || eye + Y / l * R < FLOOR) return this.behind(k, x, z, r, eye, n);
    if (!this.lie(k, R)) return false; const Q = this.skin, turn = -(Q[15] * x + Q[16] * Y + Q[17] * z) / l; if (turn < 0.05) return false;
    const deep = r - gap * turn; if (deep > r + SKIN) return this.behind(k, x, z, r, eye, n); if (deep <= n[3]) return false; n[0] = Q[15]; n[1] = Q[16]; n[2] = Q[17]; n[3] = deep; return true;
  }
  /** Which way the surface in cell k looks, towards the eye -> skin[15..17]; false: too little of it is known. */
  lie(k, R) {
    const { W, H } = this, i = k % W, j = (k - i) / W, Q = this.skin || (this.skin = new Float64Array(18)); this.spot(k, i, j, 0);      // two ways along the surface, not across its edge
    const A = this.near(i - LAP, j, R, 3), B = this.near(i + LAP, j, R, 6), C = j + LAP < H && this.near(i, j + LAP, R, 9), D = j >= LAP && this.near(i, j - LAP, R, 12); if (!(A || B) || !(C || D)) return false;
    const a = A ? 3 : 0, b = B ? 6 : 0, c = C ? 9 : 0, d = D ? 12 : 0, ax = Q[b] - Q[a], ay = Q[b + 1] - Q[a + 1], az = Q[b + 2] - Q[a + 2], bx = Q[d] - Q[c], by = Q[d + 1] - Q[c + 1], bz = Q[d + 2] - Q[c + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, m = Math.sqrt(nx * nx + ny * ny + nz * nz); if (!(m > 1e-9)) return false; const f = nx * Q[0] + ny * Q[1] + nz * Q[2] > 0 ? -1 / m : 1 / m;
    Q[15] = nx * f; Q[16] = ny * f; Q[17] = nz * f; return true;
  }
  /** The ball is behind the thing in cell k, or down where one sees the floor. Up from there one sees over it: the first upright surface farther off goes straight down behind it, to the floor.
   *  Not the edge of a table: the floor goes on beyond it. Nothing up there (a wardrobe as high as the picture): the wall beside it goes on behind it. If that is wrong, it is wrong out of sight. */
  behind(k, x, z, r, eye, n) {
    const h = Math.sqrt(x * x + z * z); if (!(h > 0.35)) return false; const c = k & KEEP - 1; if (this.rearOf[c] !== k) this.rear(k, c, eye);
    if (this.rearFar[c] - h > 0.6) return false; if (this.rearAt[c] === BESIDE) this.rearAt[c] = this.beside(k, this.rearOwn[c], eye); const q = this.rearAt[c]; if (q < 0) return false;
    this.lie(q, 1 / this.inv[q]); this.upright(); return this.plane(x, z, r, n);
  }
  /** What stops a ball behind the thing in cell k is the same for every ball there, and brass and grenades that lie there ask again and again: kept in place c. rearAt: the cell of the wall, NONE, or BESIDE: nothing above it,
   *  whoever needs it looks beside it. rearFar: how far off that is, or what stands before it. */
  rear(k, c, eye) {
    const { W, H } = this, dp = (this.high - this.low) / H * DEG, i = k % W, j = (k - i) / W; let own = 0, open = false, most = 0, at = NONE;
    for (let q = k, m = j; m >= 0; q -= W, m--) {
      if (!(this.trust(q) > 0.25)) continue; const p = this.high * DEG - (m + 0.5) * dp, S = 1 / this.inv[q], far = S * Math.cos(p), low = eye + S * Math.sin(p) < FLOOR;
      if (low || m === j) { own = Math.max(own, far * (low ? 0.95 : 1.1)); if (m === j) open = low; continue; } if (far < own) continue; if (far > most) most = far; if (this.lie(q, S) && this.upright()) { at = q; break; }
    }
    this.rearOf[c] = k; this.rearOwn[c] = own; this.rearFar[c] = most; this.rearAt[c] = at !== NONE || open ? at : BESIDE;      // the floor itself is seen there: nothing is guessed
  }
  beside(k, own, eye) {
    const { W, H } = this, dp = (this.high - this.low) / H * DEG, i = k % W, j = (k - i) / W;
    for (let s = 1; s <= SIDE; s++) for (let f = -1; f <= 1; f += 2) {
      const q = j * W + (i + f * s + W) % W; if (!(this.trust(q) > 0.25)) continue; const p = this.high * DEG - (j + 0.5) * dp, S = 1 / this.inv[q]; if (S * Math.cos(p) < own || eye + S * Math.sin(p) < FLOOR) continue; if (this.lie(q, S) && this.upright()) return q;
    }
    return NONE;
  }
  /** Is what lie() found a wall, more or less? Then it is one: skin[15] and [17] are made level. */
  upright() { const Q = this.skin, f = Math.sqrt(Q[15] * Q[15] + Q[17] * Q[17]); if (f < UPRIGHT) return false; Q[15] /= f; Q[17] /= f; return true; }
  plane(x, z, r, n) { const Q = this.skin, deep = r - (Q[15] * (x - Q[0]) + Q[17] * (z - Q[2])); if (deep <= n[3] || deep > r + SKIN) return false; n[0] = Q[15]; n[1] = 0; n[2] = Q[17]; n[3] = deep; return true; }
  /** Is cell (i, j) known, and the same surface as R metres away? Its place goes to skin[o..]. */
  near(i, j, R, o) { const W = this.W, k = j * W + (i + W) % W; if (!(this.sure[k] > 0.05) || Math.abs(1 / this.inv[k] - R) > 0.12 * R) return false; this.spot(k, (i + W) % W, j, o); return true; }
  spot(k, i, j, o) { const p = (this.high - (j + 0.5) / this.H * (this.high - this.low)) * DEG, r = 1 / this.inv[k], c = Math.cos(p) * r, Q = this.skin; Q[o] = this.sn[i] * c; Q[o + 1] = Math.sin(p) * r; Q[o + 2] = -this.cn[i] * c; }
  p3(yaw, pitch, i) { const P = this.pts || (this.pts = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]), a = yaw * DEG, p = pitch * DEG, c = Math.cos(p), X = Math.sin(a) * c, Y = Math.sin(p), Z = -Math.cos(a) * c, k = this.cell(X, Y, Z); if (k < 0 || !(this.sure[k] > 0)) return null; const r = 1 / this.inv[k], o = P[i]; o[0] = X * r; o[1] = Y * r; o[2] = Z * r; return o; }

  /** The player went (dx, dz): everything is seen from the new place. Small steps are only noted (every question adds them), from 0.12 m on
   *  all cells are moved: some milliseconds, so in the worker or between two rounds. What lay hidden before stays unknown. */
  walk(dx, dz) { this.px += dx; this.pz += dz; if (Math.hypot(this.px, this.pz) > 0.12) this.move(); }
  settle() { if (this.px || this.pz) this.move(); }
  move() {
    const dx = this.px, dz = this.pz; this.px = this.pz = 0; const { W, H, n } = this, step = Math.hypot(dx, dz), S = this.spare || (this.spare = { inv: new Float32Array(n), sure: new Float32Array(n), seen: new Float32Array(n), back: new Float32Array(n), hold: new Float32Array(n) }); S.sure.fill(0);
    for (let j = 0, k = 0; j < H; j++) { const p = (this.high - (j + 0.5) / H * (this.high - this.low)) * DEG, sp = Math.sin(p), cp = Math.cos(p); for (let i = 0; i < W; i++, k++) {
      const s = this.sure[k]; if (!(s > 0)) continue; const r = 1 / this.inv[k], X = this.sn[i] * cp * r - dx, Y = sp * r, Z = -this.cn[i] * cp * r - dz, R = Math.sqrt(X * X + Y * Y + Z * Z); if (R < 0.3) continue; const q = this.cell(X, Y, Z); if (q < 0) continue; const v = 1 / R;
      if (S.sure[q] > 0 && S.inv[q] >= v) continue; S.inv[q] = v; S.sure[q] = Math.max(0.01, s * (1 - Math.min(0.9, step * v * 0.9))); S.seen[q] = this.seen[k]; S.back[q] = this.back[k]; S.hold[q] = this.hold[k];
    } }
    for (const f of ['inv', 'sure', 'seen', 'back', 'hold']) { const t = this[f]; this[f] = S[f]; S[f] = t; } this.new2.fill(0); this.changed();
    // the cracks between cells that drew apart: closed where both sides are the same surface
    for (let j = 1; j < H - 1; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (this.sure[k] > 0) continue; const a = i ? k - 1 : k + W - 1, b = i < W - 1 ? k + 1 : k - W + 1; this.mend(k, a, b) || this.mend(k, k - W, k + W); }
  }
  mend(k, a, b) { if (!(this.sure[a] > 0.02 && this.sure[b] > 0.02)) return false; const p = this.inv[a], q = this.inv[b]; if (Math.abs(p - q) > 0.12 * (p + q)) return false; this.inv[k] = 0.5 * (p + q); this.sure[k] = Math.min(this.sure[a], this.sure[b]) * 0.98; this.seen[k] = Math.min(this.seen[a], this.seen[b]); this.back[k] = this.back[a]; this.hold[k] = this.hold[a]; return true; }

  /** The whole memory in two small arrays: 1/metres and trust in 16 bits each cell, for postMessage. */
  pack() { this.settle(); const { n } = this, inv = new Uint16Array(n), sure = new Uint8Array(n * 2); for (let k = 0; k < n; k++) { inv[k] = Math.min(65535, this.inv[k] * 16384); sure[2 * k] = this.trust(k) * 255; sure[2 * k + 1] = Math.min(255, this.back[k] * 200); } return { W: this.W, low: this.low, high: this.high, now: this.now, open: this.open, inv, sure }; }
  load(P) { const { n } = this; if (P.inv.length !== n) return false; for (let k = 0; k < n; k++) { this.inv[k] = Math.max(0.005, P.inv[k] / 16384); this.sure[k] = P.sure[2 * k] / 255; this.back[k] = P.sure[2 * k + 1] / 200; this.seen[k] = P.now; } this.new2.fill(0); this.now = P.now; this.changed(); this.open = P.open; this.px = this.pz = 0; return true; }
}
