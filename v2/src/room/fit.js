// From the network's order of near and far to metres. The network says for every point of a picture how near it is, but in a measure of
// its own that is new with every look: 1/z = a * d + b, with a and b unknown (z = distance along the viewing axis, d = its answer,
// larger = nearer). The one thing known in every room is the floor: the eye stands EYE above it and the sensors say how the phone is held,
// so 1/z of the floor is known for every point of the picture. fit.js finds a and b from that. No page, no pictures, no imports: it runs
// in a worker, on the page and in node. Conventions are the game's (three.js, order YXZ): yaw clockwise in degrees, pitch up, roll as
// Engine.poseAR uses it. SPEC "The room" has the measurements behind the numbers below.
//
//   lens(hfov, ratio), upOf(pitch, roll), toWorld(x, y, yaw, pitch, roll, out), floorInv(x, y, up, eye)      what a camera looks at
//   floorLook(looks, opt)                      the player turns for about 3 s with the phone at the bare floor: all looks of it together
//                                              -> { ok, sure 0..1, fits: one { a, b, .. } per look, tilt: { x, z } degrees, why }
//   fitLook(d, w, h, view, memory, last)       every later look: the floor in it and what the memory knows -> { a, b, good, sure, reach, .. } or null
//   invOf(fit, d)                              1/z of one answer
//   cameraAngle(looks)                         the camera's real angle, from how far the picture moves in the floor look -> { hfov, sure, arm, look } or null
//   lensOfTurn(looks, fits, arm)               the part of it that compares the pictures
// A look is { d: Float32Array(w * h), w, h, view: { hfov, ratio, yaw, pitch, roll, eye, tilt? } }: hfov = degrees across the WHOLE picture,
// ratio = its width / height, eye = eye height in the game's metres, tilt = what floorLook found.
const DEG = Math.PI / 180, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);

/** What a picture of the given angle and shape covers: x = u * tx, y = v * ty for u, v in -1..1 (v up), looking along -z. */
export function lens(hfov, ratio) { const tx = Math.tan(hfov * DEG / 2); return { tx, ty: tx / ratio }; }
/** Up, seen from the camera. */
export function upOf(pitch, roll) { const p = pitch * DEG, r = (roll || 0) * DEG; return [-Math.sin(r) * Math.cos(p), Math.cos(r) * Math.cos(p), -Math.sin(p)]; }
/** 1/z of the floor in the camera's direction (x, y, -1). 0 or less: over the horizon. */
export const floorInv = (x, y, up, eye) => -(x * up[0] + y * up[1] - up[2]) / eye;
/** Camera direction (x, y, -1) -> world direction (x right of north, y up, z south), not of length 1. */
export function toWorld(x, y, yaw, pitch, roll, out) {
  const r = -(roll || 0) * DEG, cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG), cy = Math.cos(yaw * DEG), sy = -Math.sin(yaw * DEG);
  const x1 = x * cr - y * sr, y1 = x * sr + y * cr, z2 = y1 * sp - cp; out[0] = x1 * cy + z2 * sy; out[1] = y1 * cp + sp; out[2] = -x1 * sy + z2 * cy; return out;
}
/** 1/z for one answer of the network. */
export const invOf = (g, d) => g.a * d + g.b;

/* ---- one look, thinned out ---- */
const B_LOW = -0.04, B_HIGH = 0.3, NEAR = 0.075, UNDER = -0.12, Q_MIN = 0.07;                  // b is about 1/z of the farthest thing in the picture: 0 where that is the sky, 0.10 to 0.17 in a room, up to 0.28 for a look down in a small one; a floor point agrees within 7.5 %, lies under the floor from 12 % on
const BEFORE = 1.3, SOFT = 0.35, HIGH = 0.5;                                  // the same limits for b (soft, hard) where the memory backs the look: right before a wall all is near
/** About 900 points of a look: d, the direction (x, y), 1/z the floor would have there, the world direction, and what the memory knows (1/z and trust). null: no picture in it. */
function thin(L, memory, step) {
  const { d, w, h, view } = L, c = lens(view.hfov, view.ratio), S = step || Math.max(1, Math.round(w / 40)), nx = Math.floor((w - (S >> 1) - 1) / S) + 1, ny = Math.floor((h - (S >> 1) - 1) / S) + 1, N = nx * ny;
  const T = { n: N, nx, ny, d: new Float32Array(N), x: new Float32Array(N), y: new Float32Array(N), q: new Float32Array(N), X: new Float32Array(N), Y: new Float32Array(N), Z: new Float32Array(N), len: new Float32Array(N), m: new Float32Array(N), mw: new Float32Array(N), lo: Infinity, hi: -Infinity, soft: 0.2, high: B_HIGH, look: L, lens: c }, W = [0, 0, 0], known = { m: 0, trust: 0, grip: 0, back: 0, hold: 0 };
  let k = 0, all = 0, tr = 0;
  for (let j = S >> 1; j < h; j += S) for (let i = S >> 1; i < w; i += S, k++) {
    const x = (2 * (i + 0.5) / w - 1) * c.tx, y = (1 - 2 * (j + 0.5) / h) * c.ty, v = d[j * w + i]; if (!(v > -1e6 && v < 1e6)) return null;
    toWorld(x, y, view.yaw, view.pitch, view.roll, W); T.d[k] = v; T.x[k] = x; T.y[k] = y; T.X[k] = W[0]; T.Y[k] = W[1]; T.Z[k] = W[2]; T.len[k] = Math.hypot(x, y, 1); if (v < T.lo) T.lo = v; if (v > T.hi) T.hi = v;
    if (memory) { memory.know(W[0], W[1], W[2], known); if (known.grip > 0.05) { T.m[k] = T.len[k] / known.m; all += T.mw[k] = known.grip * known.hold * (known.back > 0 && 1 / known.m < known.back * 0.9 ? 0.25 : 1); tr += known.grip; } }
  }
  if (!(T.hi - T.lo > 1e-4)) return null; T.known = all / N; T.trusted = tr / N; if (T.known > 0.2) { T.soft = SOFT; T.high = HIGH; } if (all) for (let i = 0, f = 1 / Math.max(T.known, 0.35); i < N; i++) T.mw[i] *= f; lean(T, view.tilt, view.eye); T.bare = tr ? Float32Array.from(T.q) : T.q;
  if (tr) for (let i = 0; i < N; i++) if (T.mw[i] > 0.3 && T.q[i] > Q_MIN && T.m[i] > T.q[i] * BEFORE) T.q[i] = -1;        // the memory knows something that stands well before the floor there: what looks like floor behind it is a wall
  return T;
}
/** Where the floor is in this look, with the floor's normal leaning by tilt.x to the right and tilt.z to the back (degrees). */
function lean(T, tilt, eye) { const tx = tilt ? tilt.x * DEG : 0, tz = tilt ? tilt.z * DEG : 0, n = eye * Math.hypot(1, tx, tz); for (let k = 0; k < T.n; k++) T.q[k] = -(T.X[k] * tx + T.Y[k] + T.Z[k] * tz) / n; }

/** How well a, b explain a look: floor points for it, points under the floor hard against it (nothing in a room lies there), the memory for or against. Per point of the look. */
function worth(T, a, b, gain, out) {
  let s = 0, nin = 0, nunder = 0, nm = 0, mAll = 0, mBad = 0, nq = 0, fs = 0, f1 = 0, f2 = 0; const { n, d, q, m, mw } = T;
  for (let k = 0; k < n; k++) {
    const v = a * d[k] + b, f = q[k];
    if (f > Q_MIN) { nq++; const e = (v - f) / (f + 0.02); if (e < UNDER) { s -= e < 2 * UNDER ? 1.8 : 1; nunder++; } else if (e < NEAR && e > -NEAR) { fs += 1 - 0.5 * Math.abs(e) / NEAR; nin++; f1 += f; f2 += f * f; } } else if (v < -0.015) { s -= 0.5; nunder++; }
    if (gain && mw[k] > 0) { const e = Math.abs(v - m[k]) / (m[k] + 0.03), w = mw[k]; mAll += w; if (e < 0.16) { s += gain * w * (1 - e / 0.16); nm += w; } else if (e > 0.3) { s -= gain * 0.4 * w; mBad += w; } }
  }
  if (nin) { const c = ramp(Math.sqrt(Math.max(0, f2 * nin / (f1 * f1) - 1)), 0.05, 0.1); s += fs * c; nin *= c; }           // a flat answer agrees with the floor along one line of the picture, whatever is there: only a floor that runs from near to far counts
  const o = b < 0 ? b / 0.03 : b > T.soft ? (b - T.soft) / 0.06 : 0; s = s / n - 0.03 * o * o;
  if (out) { out.floor = nin / n; out.under = nunder / n; out.below = nq ? nunder / nq : 0; out.mem = nm / n; out.memAll = mAll / n; out.memBad = mBad / n; out.worth = s; } return s;
}
const BINS = 72, HIST = new Float32Array(BINS);
/** The few a, b worth looking at. For a fixed b every floor point asks for the same a, and whatever stands on the floor asks for a smaller one:
 *  the floor is the LAST heap from the left, a table top a heap before it with a lot of points behind. The memory's points ask in the same way. */
function guesses(T, gain, last, keep) {
  const R = [], range = T.hi - T.lo, l0 = Math.log(0.06 / range), l1 = Math.log(4 / range), k1 = BINS / (l1 - l0), { n, d, q, m, mw } = T, add = (a, b) => { if (a > 0 && b >= B_LOW && b <= T.high) R.push({ a, b, s: worth(T, a, b, gain) }); };
  for (let bi = 0, bn = Math.round((T.high - B_LOW) / 0.02); bi <= bn; bi++) {
    const b = B_LOW + 0.02 * bi; HIST.fill(0); let all = 0;
    for (let k = 0; k < n; k++) { const dk = d[k]; if (!(dk > 1e-6)) continue; if (q[k] > Q_MIN && q[k] > b) { const i = Math.floor((Math.log((q[k] - b) / dk) - l0) * k1); if (i >= 0 && i < BINS) { HIST[i]++; all++; } } if (gain && mw[k] > 0 && m[k] > b) { const i = Math.floor((Math.log((m[k] - b) / dk) - l0) * k1); if (i >= 0 && i < BINS) { HIST[i] += gain * mw[k] * 1.5; all += gain * mw[k] * 1.5; } } }
    if (all < 12) continue;
    let above = 0, p1 = -1, s1 = -Infinity, p2 = -1, s2 = -Infinity; for (let i = BINS - 1; i >= 0; i--) { const c = HIST[i] + (i > 0 ? HIST[i - 1] : 0) + (i < BINS - 1 ? HIST[i + 1] : 0), s = c - 0.9 * above; if (i + 2 < BINS) above += HIST[i + 2]; if (c < 8) continue; if (s > s1) { if (p1 - i > 3) { s2 = s1; p2 = p1; } s1 = s; p1 = i; } else if (s > s2 && Math.abs(p1 - i) > 3) { s2 = s; p2 = i; } }
    if (p1 >= 0) for (const o of [-0.35, 0, 0.35]) add(Math.exp(l0 + (p1 + 0.5 + o) / k1), b); if (p2 >= 0) add(Math.exp(l0 + (p2 + 0.5) / k1), b);
  }
  if (last) add(last.a, last.b);
  R.sort((x, y) => y.s - x.s); const mid = (T.lo + T.hi) / 2, out = [];
  for (const c of R) { if (out.length >= keep) break; if (!out.some((o) => Math.abs(Math.log((o.a * mid + o.b + 0.02) / (c.a * mid + c.b + 0.02))) < 0.06 && Math.abs(o.b - c.b) < 0.03)) out.push(c); } return out;
}
/** Least squares over what agrees, near things counted by share and not by size. also: more points, (d, 1/z, weight). */
function polish(T, g, gain, rounds, also, base) {
  let { a, b } = g; const { n, d, q, m, mw } = T, pull = 12, mean = base === undefined ? 0.07 : base;                // b leans lightly on what it was in this place before
  for (let it = 0; it < rounds; it++) {
    let sw = pull, sd = 0, sq = pull * mean, sdd = 0, sdq = 0, c = 0; const near = it < 2 ? NEAR * 1.3 : NEAR, add = (dd, qq, w) => { const k = w / ((qq + 0.05) * (qq + 0.05)); sw += k; sd += k * dd; sq += k * qq; sdd += k * dd * dd; sdq += k * dd * qq; c++; };
    for (let k = 0; k < n; k++) { const v = a * d[k] + b; if (q[k] > Q_MIN && Math.abs(v - q[k]) < near * (q[k] + 0.02)) add(d[k], q[k], 1); if (gain && mw[k] > 0 && Math.abs(v - m[k]) < 0.16 * (m[k] + 0.03)) add(d[k], m[k], gain * mw[k]); if (also && also.w[k] > 0 && Math.abs(v - also.q[k]) < 0.16 * (also.q[k] + 0.03)) add(d[k], also.q[k], also.w[k]); }
    const D = sw * sdd - sd * sd; if (c < 12 || !(D > 1e-12)) break; const a2 = (sw * sdq - sd * sq) / D, b2 = clamp((sq - a2 * sd) / sw, B_LOW, T.high); if (!(a2 > 0)) break; a = a2; b = b2;
  }
  return { a, b };
}
/** How far (metres along the axis) the points reach that hold this fit. */
function reachOf(T, g, gain) { const Q = []; for (let k = 0; k < T.n; k++) { const v = g.a * T.d[k] + g.b; if (T.q[k] > Q_MIN && Math.abs(v - T.q[k]) < NEAR * (T.q[k] + 0.02)) Q.push(T.q[k]); else if (gain && T.mw[k] > 0.3 && Math.abs(v - T.m[k]) < 0.16 * (T.m[k] + 0.03)) Q.push(T.m[k]); } if (Q.length < 12) return 0; Q.sort((x, y) => x - y); return 1 / Math.max(0.03, Q[Math.floor(Q.length * 0.04)]); }

/* ---- every later look ---- */
const RUNS = 0.04, SLOPE = 0.4, OWN = 0.5;                                   // so much of the look has to be floor to speak against the memory; how fast that floor would have to rise under the memory's line (1: twice as far away, half as far from the eye); how sure of it the look has to be by itself: a strip between two things (7 % of a living room's picture) is not
/** The floor in this look and the memory together. good: false where there is too little to hold on to, or where it goes against what the memory
 *  is sure of (against: true: do not put it in; a few of those in a row mean that the player walked or the room changed). */
export function fitLook(d, w, h, view, memory, last) {
  if (memory && memory.settle) memory.settle(); const T = thin({ d, w, h, view }, memory); if (!T) return null;
  const g = held(T, memory ? 0.08 : 0, last); if (!memory || !g || (!g.against && g.agree > 0.75)) return check(T, g, memory);
  // a table that looks like the floor: what the memory says decides, if one a, b suits it well and leaves nothing under the floor that was not there before. A memory that has crept away does leave something there
  const m = held(T, 0.6, last); return m && !m.against && m.agree > Math.max(0.65, g.agree + 0.15) && (g.against || m.under < g.under + 0.01) ? check(T, m, memory) : check(T, g, memory);
}
function check(T, g, memory) {
  const f = memory && g && g.good ? denied(T, g) : null; if (!f) return curved(T, g, memory);
  if (g.floor > RUNS) { f.known = T.known; f.base = g.base; return f; } g.against = true; g.good = false; g.sure = 0; return g;
}
/** The floor of this look by itself against the line that the memory gave it. What the floor alone takes for floor is either level under that line too (a table: everywhere the same share nearer than the floor) or a slope that rises
 *  away from the eye. No such thing stands about: then it is the floor, and the memory has it wrong. That is how a yard once stayed 3.5 m deep for 20 s: a few near things were all that a look had in common with the memory,
 *  a line that is nearly flat suits those as well as the right one, and with everything near remembered there was no floor left in any later look. Where the memory is less wrong (a wall 15 m off remembered at 10), some of
 *  the floor still suits its line: then the look goes by its own floor, and the memory learns from it. -> the line of the look's own floor, or null */
function denied(T, g) {
  const q = T.q; T.q = T.bare; const f = held(T, 0, null); let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  if (f && f.sure >= OWN) for (let k = 0; k < T.n; k++) { const v = T.q[k]; if (!(v > Q_MIN) || Math.abs(f.a * T.d[k] + f.b - v) >= NEAR * (v + 0.02)) continue; const x = Math.log(v), y = Math.log(Math.max(0.01, g.a * T.d[k] + g.b) / v); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  T.q = q; const v = sxx - sx * sx / n; return n > RUNS * T.n && v > n * 0.02 && (sxy - sx * sy / n) / v < -SLOPE ? f : null;
}
/** The network's answer is not quite a straight line of 1/z: in one room everything nearer than the wall read up to 1.6 times too far. Where the memory knows the same things from looks with the
 *  floor in them, the line is bent to it: for each part of the range of answers the middle of what the memory says there. g.curve: 1/z for BENDS + 1 answers from g.lo to g.hi, never falling. */
const PARTS = 10, BENDS = 40, OTHER = 0.45, FEW = 6, STILL = 0.01, OFF = new Float32Array(PARTS);
function curved(T, g, memory) {
  if (!memory || !g || !g.good) return g; const { n, d, q, m, mw } = T, S = Array.from({ length: PARTS }, () => []), w = PARTS / (g.hi - g.lo);
  for (let k = 0; k < n; k++) { const v = Math.max(0.01, g.a * d[k] + g.b), t = mw[k] > 0.3 ? m[k] : q[k] > Q_MIN && Math.abs(v - q[k]) < NEAR * (q[k] + 0.02) ? q[k] : 0; if (!(t > 0)) continue; const e = Math.log(t / v); if (e < OTHER && e > -OTHER) S[Math.min(PARTS - 1, Math.floor((d[k] - g.lo) * w))].push(e); }    // farther apart: something else stands there now
  for (let i = 0; i < PARTS; i++) { const s = S[i].sort((a, b) => a - b); const c = s.length ? s[s.length >> 1] * s.length / (s.length + FEW) : 0; OFF[i] = c > STILL ? c - STILL : c < -STILL ? c + STILL : 0; }
  const C = g.curve = new Float32Array(BENDS + 1); let top = 0; for (let i = 0; i <= BENDS; i++) { const x = i / BENDS * PARTS - 0.5, j = clamp(Math.floor(x), 0, PARTS - 2), f = clamp(x - j, 0, 1), v = Math.max(0.01, g.a * (g.lo + (g.hi - g.lo) * i / BENDS) + g.b) * Math.exp(OFF[j] * (1 - f) + OFF[j + 1] * f); C[i] = top = Math.max(top, v); }
  return g;
}
/** The answers of a look, changed so that a * d + b is what the curve says. */
export function straighten(d, n, g) { const C = g.curve; if (!C) return; const s = BENDS / (g.hi - g.lo), k = 1 / g.a; for (let i = 0; i < n; i++) { let x = (d[i] - g.lo) * s; x = x > 0 ? (x < BENDS ? x : BENDS - 1e-3) : 0; const j = x | 0; d[i] = (C[j] + (C[j + 1] - C[j]) * (x - j) - g.b) * k; } }
function held(T, gain, last) {
  const C = guesses(T, gain, last, 5); if (!C.length) return null; const o = {}; let best = null, top = -Infinity;
  for (const c of C.slice(0, 3)) { worth(T, c.a, c.b, 0, o); const p = polish(T, c, gain * 2 * (1 - 0.9 * ramp(o.floor, 0.02, 0.08)), 5, null, last && last.base), s = worth(T, p.a, p.b, gain); if (s > top) { top = s; best = p; } }
  worth(T, best.a, best.b, gain, o); const g = { a: best.a, b: best.b, lo: T.lo, hi: T.hi, floor: o.floor, under: o.under, mem: o.mem, agree: o.memAll > 0 ? o.mem / o.memAll : 0, reach: reachOf(T, best, gain), sure: 0, good: false, against: false, known: T.known, base: last && last.base !== undefined ? last.base : 0.07, hold: 1 };
  const bad = o.memAll > 0 ? o.memBad / o.memAll : 0, byFloor = ramp(o.floor, 0.02, 0.10) * ramp(-o.below, -0.12, -0.02) * ramp(g.reach, 1.6, 3), byMemory = ramp(o.mem * Math.max(T.known, 0.35), 0.03, 0.15) * ramp(g.agree, 0.4, 0.7);
  if (!gain) { g.sure = 0.6 * byFloor; g.good = g.sure > 0.3; return g; }
  // a look that the memory knows nothing of is not taken: a worktop alone in the picture is a floor like any other. Turning on from what is known links one look to the next
  g.against = T.known > 0.04 && (g.agree < 0.4 || bad > 0.45); g.sure = g.against || T.known < 0.04 ? 0 : 1 - (1 - 0.6 * byFloor) * (1 - byMemory); g.good = g.sure > 0.3;
  g.hold = Math.max(byFloor, 0.8 * byMemory * Math.min(1, T.known / Math.max(0.05, T.trusted))); return g;
}

/* ---- the floor look: several directions together ---- */
/** Which points of look A lie in look B, and what both networks said there: [dA, lenA, dB, lenB] ... */
function shared(A, B) {
  const P = [], v = B.look.view, { w, h, d } = B.look, L = B.lens, cy = Math.cos(v.yaw * DEG), sy = Math.sin(v.yaw * DEG), cp = Math.cos(v.pitch * DEG), sp = Math.sin(v.pitch * DEG), cr = Math.cos((v.roll || 0) * DEG), sr = Math.sin((v.roll || 0) * DEG);
  for (let k = 0; k < A.n; k += 2) {
    const X = A.X[k], Y = A.Y[k], Z = A.Z[k], x1 = X * cy + Z * sy, z1 = -X * sy + Z * cy, y2 = Y * cp + z1 * sp, z2 = -Y * sp + z1 * cp; if (z2 > -0.1) continue; const x = (x1 * cr - y2 * sr) / -z2, y = (x1 * sr + y2 * cr) / -z2, u = x / L.tx, t = y / L.ty; if (u < -0.96 || u > 0.96 || t < -0.96 || t > 0.96) continue;
    P.push(A.d[k], A.len[k], d[Math.min(h - 1, Math.floor((1 - t) / 2 * h)) * w + Math.min(w - 1, Math.floor((u + 1) / 2 * w))], Math.hypot(x, y, 1));
  }
  return Float32Array.from(P);
}
/** -0.6 .. 1: do two looks say the same metres where they overlap? */
function same(P, f, g) { let s = 0; const n = P.length / 4; for (let k = 0; k < P.length; k += 4) { const p = Math.max(0.01, f.a * P[k] + f.b) / P[k + 1], q = Math.max(0.01, g.a * P[k + 2] + g.b) / P[k + 3], e = Math.abs(p - q) / (0.5 * (p + q) + 0.015); s += e < 0.18 ? 1 - e / 0.18 : -0.6 * Math.min(1, (e - 0.18) / 0.2); } return n ? s / n : 0; }
/** How much farther look i reads than look j where they overlap: the mean of ln(metres of i / metres of j). */
function farther(P, f, g) { let s = 0; const n = P.length / 4; for (let k = 0; k < P.length; k += 4) s += clamp(Math.log(Math.max(0.01, g.a * P[k + 2] + g.b) / P[k + 3] / (Math.max(0.01, f.a * P[k] + f.b) / P[k + 1])), -0.7, 0.7); return n ? s / n : 0; }
/** All looks of the sweep; where they do not agree, without the ones that read FARTHER than their neighbours (a table that filled the picture and passed for
 *  the floor). Never without one that reads nearer: then it is the others that may stand on a table. A look left out has good: false in fits. */
export function floorLook(looks, opt) {
  let R = sweep(looks, opt), I = R.fits.map((_, i) => i); const n = I.length, need = Math.max(4, Math.ceil(n * 0.45));
  while (I.length > need && R.each) {
    let w = -1, t = 0.3; for (let i = 0; i < I.length; i++) { const e = R.each[i]; if (e.links && (R.sure < 0.6 ? e.farther > 0.1 : e.farther > 0.2 && e.agree < 0.35) && 0.5 * e.farther - e.agree + 0.6 > t) { t = 0.5 * e.farther - e.agree + 0.6; w = i; } } if (w < 0) break;
    const J = I.filter((_, i) => i !== w), S = sweep(J.map((i) => looks[i]), opt); if (!(S.sure > R.sure * 0.9)) break; I = J; R = S;
  }
  if (I.length < n) { const F = looks.map(() => ({ a: 0, b: 0, sure: 0, good: false, against: true, hold: 0 })); I.forEach((i, k) => { F[i] = R.fits[k]; }); R.fits = F; } R.left = n - I.length; delete R.each; return R;
}
function sweep(looks, opt) {
  const o = Object.assign({ tilt: true, tie: 0.8 }, opt), no = (why) => ({ ok: false, sure: 0, fits: [], tilt: { x: 0, z: 0 }, why }), T = []; if (!looks || looks.length < 2) return no('too few looks');
  for (const l of looks) { const t = thin(l, null); if (!t) return no('an empty look'); T.push(t); }
  const n = T.length, C = T.map((t) => guesses(t, 0, null, 9)); if (C.filter((c) => c.length).length < 2) return no('no floor'); for (let i = 0; i < n; i++) if (!C[i].length) C[i].push({ a: 1 / (T[i].hi || 1), b: 0.07, s: -0.5 });
  const P = [], K = []; for (let i = 0; i < n; i++) { P.push([]); K.push([]); for (let j = 0; j < n; j++) { P[i].push(null); K[i].push(null); } }
  const weigh = (i, j) => { const p = P[i][j]; return Math.min(1, p.length / 4 / (T[i].n / 2) * 1.6); };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const p = shared(T[i], T[j]); P[i][j] = p; if (p.length < 80) { P[i][j] = null; continue; } const M = K[i][j] = new Float32Array(C[i].length * C[j].length), wt = weigh(i, j); for (let a = 0; a < C[i].length; a++) for (let b = 0; b < C[j].length; b++) M[a * C[j].length + b] = wt * same(p, C[i][a], C[j][b]); }
  const link = (i, a, j, b) => { if (i > j) { let t = i; i = j; j = t; t = a; a = b; b = t; } const M = K[i][j]; return M ? M[a * C[j].length + b] : 0; };
  // which guess of each look belong together: from every guess outwards, then settle
  let best = null; const seen = [], mid = T.map((t) => { const s = Array.from(t.d).sort((p, q) => p - q); return s[s.length >> 1]; }), size = (S) => { let s = 0; for (let i = 0; i < n; i++) s += Math.log(Math.max(0.02, C[i][S[i]].a * mid[i] + C[i][S[i]].b)); return s / n; };
  const total = (S) => { let s = 0; for (let i = 0; i < n; i++) { s += C[i][S[i]].s; for (let j = i + 1; j < n; j++) s += o.tie * link(i, S[i], j, S[j]) / (n - 1) * 2; } return s / n; };
  for (let i0 = 0; i0 < n; i0++) for (let c0 = 0; c0 < C[i0].length; c0++) {
    const S = new Array(n).fill(-1); S[i0] = c0; const pick = (i) => { let b = 0, t = -Infinity; for (let c = 0; c < C[i].length; c++) { let s = C[i][c].s; for (let j = 0; j < n; j++) if (j !== i && S[j] >= 0) s += o.tie * link(i, c, j, S[j]); if (s > t) { t = s; b = c; } } return b; };
    for (let r = 1; r < n; r++) for (const i of [i0 - r, i0 + r]) if (i >= 0 && i < n) S[i] = pick(i); for (let it = 0; it < 3; it++) for (let i = 0; i < n; i++) if (i !== i0) S[i] = pick(i); S[i0] = pick(i0);
    const s = total(S); seen.push([s, size(S)]); if (!best || s > best.s) best = { s, S };
  }
  let g = best.S.map((c, i) => ({ a: C[i][c].a, b: C[i][c].b })); const here = size(best.S); let rival = -Infinity; for (const [s, z] of seen) if (Math.abs(z - here) > 0.22 && s > rival) rival = s;
  // all looks and one lean of the floor together: the floor's points, and what the looks beside say about the shared ones
  const eye = looks[0].view.eye, tilt = { x: 0, z: 0 }, also = T.map((t) => ({ q: new Float32Array(t.n), w: new Float32Array(t.n) }));
  const whole = (G) => { let s = 0; for (let i = 0; i < n; i++) { s += worth(T[i], G[i].a, G[i].b, 0); for (let j = i + 1; j < n; j++) if (P[i][j]) s += 2 * o.tie * weigh(i, j) * same(P[i][j], G[i], G[j]) / (n - 1); } return s / n; };
  let kept = { s: whole(g), g, x: 0, z: 0 }, worse = 0;
  for (let it = 0; it < 7; it++) {
    for (let i = 0; i < n; i++) { also[i].q.fill(0); also[i].w.fill(0); }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && Math.abs(i - j) <= 3) around(T[i], T[j], g[j], also[i]);
    for (let i = 0; i < n; i++) { const A = also[i]; for (let k = 0; k < T[i].n; k++) if (A.w[k] > 0) { A.q[k] /= A.w[k]; A.w[k] = 0.2; } }
    g = g.map((f, i) => polish(T[i], f, 0, 3, also[i]));
    if (o.tilt && it > 0) { const t = leaning(T, g, eye, tilt); if (t) { tilt.x = t.x; tilt.z = t.z; for (const q of T) lean(q, tilt, eye); } }
    const s = whole(g); if (s > kept.s - 0.005) { kept = { s: Math.max(s, kept.s), g, x: tilt.x, z: tilt.z }; worse = 0; } else if (++worse > 1) break;
  }
  g = kept.g; tilt.x = kept.x; tilt.z = kept.z; for (const q of T) lean(q, tilt, eye);
  const bs = g.map((f) => f.b).sort((p, q) => p - q), base = bs[n >> 1];
  // how sure: a floor is seen in many directions, reaches far, has nothing under it, and no other reading of the sweep is nearly as good. A table top fails at least one of these.
  const w = {}, F = []; let under = 0, floor = 0, agree = 0, links = 0; const each = T.map(() => ({ agree: 0, farther: 0, links: 0 })); for (let i = 0; i < n; i++) { worth(T[i], g[i].a, g[i].b, 0, w); F.push({ a: g[i].a, b: g[i].b, lo: T[i].lo, hi: T[i].hi, floor: w.floor, under: w.under, reach: reachOf(T[i], g[i], 0), sure: 0, good: true, against: false, base, hold: 1 }); under += w.below / n; floor += w.floor / n; for (let j = i + 1; j < n; j++) if (P[i][j]) { const s = same(P[i][j], g[i], g[j]), q = farther(P[i][j], g[i], g[j]); agree += s; links++; each[i].agree += s; each[j].agree += s; each[i].farther += q; each[j].farther -= q; each[i].links++; each[j].links++; } } for (const e of each) if (e.links) { e.agree /= e.links; e.farther /= e.links; }
  agree = links ? agree / links : 0; const dirs = new Set(); let far = []; for (let i = 0; i < n; i++) { const t = T[i], bin = new Map(); for (let k = 0; k < t.n; k++) if (t.q[k] > Q_MIN && Math.abs(g[i].a * t.d[k] + g[i].b - t.q[k]) < NEAR * (t.q[k] + 0.02)) { const D = Math.round(Math.atan2(t.X[k], -t.Z[k]) / DEG / 8); bin.set(D, (bin.get(D) || 0) + 1); far.push(eye * Math.hypot(t.X[k], t.Z[k]) / -t.Y[k]); } for (const [D, c] of bin) if (c > 5) dirs.add(D); }
  far.sort((p, q) => p - q); far = far.length > 40 ? far[Math.floor(far.length * 0.95)] : 0; const y0 = looks[0].view.yaw, turned = looks.map((l) => ((l.view.yaw - y0) % 360 + 540) % 360 - 180), turn = Math.max(...turned) - Math.min(...turned), spread = dirs.size * 8, lead = best.s - rival;
  const parts = { floor: ramp(floor, 0.03, 0.12), under: ramp(-under, -0.10, -0.02), agree: ramp(agree, 0.2, 0.6), turn: ramp(turn, 18, 45), spread: ramp(spread, 40, 88), far: ramp(far, 1.8, 3.2), lead: rival > -Infinity ? 0.35 + 0.65 * ramp(lead, 0, 0.2) : 1 };
  const sure = Object.values(parts).reduce((p, q) => p * q, 1), why = sure >= 0.35 ? '' : Object.keys(parts).reduce((p, q) => (parts[q] < parts[p] ? q : p)); for (const f of F) f.sure = sure;
  return { ok: sure >= 0.35, sure, fits: F, tilt: { x: tilt.x, z: tilt.z }, why, parts, far, spread, turn, under, agree, lead, floor, each };
}
/** What look B says about the points of look A, added into O. */
function around(A, B, g, O) {
  const v = B.look.view, { w, h, d } = B.look, L = B.lens, cy = Math.cos(v.yaw * DEG), sy = Math.sin(v.yaw * DEG), cp = Math.cos(v.pitch * DEG), sp = Math.sin(v.pitch * DEG), cr = Math.cos((v.roll || 0) * DEG), sr = Math.sin((v.roll || 0) * DEG);
  for (let k = 0; k < A.n; k++) { const X = A.X[k], Y = A.Y[k], Z = A.Z[k], x1 = X * cy + Z * sy, z1 = -X * sy + Z * cy, y2 = Y * cp + z1 * sp, z2 = -Y * sp + z1 * cp; if (z2 > -0.1) continue; const x = (x1 * cr - y2 * sr) / -z2, y = (x1 * sr + y2 * cr) / -z2, u = x / L.tx, t = y / L.ty; if (u < -0.94 || u > 0.94 || t < -0.94 || t > 0.94) continue; const i = Math.max(0.01, g.a * d[Math.min(h - 1, Math.floor((1 - t) / 2 * h)) * w + Math.min(w - 1, Math.floor((u + 1) / 2 * w))] + g.b) / Math.hypot(x, y, 1) * A.len[k]; O.q[k] += i; O.w[k] += 1; }
}
/** The lean of the floor's normal that suits all looks at once (each look has its own a and b). A lean towards or away from one look is the same as
 *  another b there; the looks beside it see it from the side. Held near level by a light pull. -> degrees */
function leaning(T, g, eye, now) {
  let xx = 0, xz = 0, zz = 0, xr = 0, zr = 0; const nx = now.x * DEG, nz = now.z * DEG;
  for (let i = 0; i < T.length; i++) {
    const t = T[i]; let sw = 1e-6, sd = 0, sx = 0, sz = 0, sr = 0, dd = 0, dx = 0, dz = 0, dr = 0, X2 = 0, XZ = 0, Z2 = 0, XR = 0, ZR = 0;
    for (let k = 0; k < t.n; k++) { const q = t.q[k]; if (!(q > Q_MIN) || Math.abs(g[i].a * t.d[k] + g[i].b - q) >= NEAR * (q + 0.02)) continue; const w = 1 / ((q + 0.05) * (q + 0.05)), D = t.d[k], X = -t.X[k] / eye, Z = -t.Z[k] / eye, r = t.Y[k] / eye; sw += w; sd += w * D; sx += w * X; sz += w * Z; sr += w * r; dd += w * D * D; dx += w * D * X; dz += w * D * Z; dr += w * D * r; X2 += w * X * X; XZ += w * X * Z; Z2 += w * Z * Z; XR += w * X * r; ZR += w * Z * r; }
    // -Y/eye + X tx + Z tz = a d + b  ->  X tx + Z tz - a d - b = Y/eye; a and b taken out by their own small system
    const D = sw * dd - sd * sd; if (!(D > 1e-9) || sw < 100) continue; const out = (pd, ps, qd, qs) => (dd * ps * qs - sd * (pd * qs + ps * qd) + sw * pd * qd) / D;
    const m = sw; xx += (X2 - out(dx, sx, dx, sx)) / m; xz += (XZ - out(dx, sx, dz, sz)) / m; zz += (Z2 - out(dz, sz, dz, sz)) / m; xr += (XR - out(dx, sx, dr, sr)) / m; zr += (ZR - out(dz, sz, dr, sr)) / m;
  }
  const keep = 0.05 * T.length, D = (xx + keep) * (zz + keep) - xz * xz; if (!(D > 0)) return null; const x = ((zz + keep) * xr - xz * zr) / D, z = ((xx + keep) * zr - xz * xr) / D, l = Math.hypot(x, z) / DEG, f = l > 6 ? 6 / l : 1;
  return { x: (nx + (x * f - nx) * 0.7) / DEG, z: (nz + (z * f - nz) * 0.7) / DEG };
}

/* ---- the camera's angle ---- */
/** Between looks of a turn the sensors say how far the phone turned and the picture says how many points everything moved: only one angle suits both.
 *  Looks with a small grey picture: { grey: Uint8Array(gw * gh), gw, gh, view } (gw, gh default to w, h); as few as 4 will do, over 15 degrees or more.
 *  A phone in the hands goes round the player on an arm, so near things move more: with fits (of floorLook, for the metres) the arm is searched as well,
 *  0 to 0.6 m, for a picture that was turned on the spot matches best at 0 and one that was swung matches best at its own arm. Without fits: arm 0.
 *  -> { hfov, sure, match, arm } or null */
export function lensOfTurn(looks, fits, arm) {
  const J = [], G = looks.filter((l) => l && l.grey); for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) { const y = Math.abs(((G[i].view.yaw - G[j].view.yaw) % 360 + 540) % 360 - 180); if (y > 7 && y < 34) J.push([i, j, y]); } if (J.length < 3) return null;
  J.sort((p, q) => Math.abs(p[2] - 18) - Math.abs(q[2] - 18)); if (J.length > 14) J.length = 14;
  const W = [0, 0, 0], one = (hfov, r) => { let s = 0, n = 0; for (const [i, j] of J) { const c = match(G[i], G[j], hfov, W, fits && fits[looks.indexOf(G[i])], r); if (c > -2) { s += Math.max(-0.2, c); n++; } } return n > J.length / 2 ? s / n : -1; };
  const arms = arm !== undefined ? [arm] : fits ? [0, 0.2, 0.4, 0.6] : [0]; let best = -1, at = 0, r = 0, V = [];
  for (const q of arms) { const U = []; for (let h = 46; h <= 92; h += 4) { const v = one(h, q); U.push(v); if (v > best) { best = v; at = h; r = q; V = U; } } } if (best < 0.15) return null;
  const mean = V.reduce((p, q) => p + q, 0) / V.length; for (let step = 2; step > 0.2; step /= 2) { let moved = true; while (moved) { moved = false; for (const [h, q] of arms.length > 1 ? [[at - step, r], [at + step, r], [at, r - step * 0.05], [at, r + step * 0.05], [at - step, r - step * 0.05], [at + step, r + step * 0.05]] : [[at - step, r], [at + step, r]]) { if (h < 44 || h > 94 || q < 0 || q > 0.7) continue; const v = one(h, q); if (v > best + 1e-5) { best = v; at = h; r = q; moved = true; } } } }
  return at <= 45 || at >= 93 ? null : { hfov: at, arm: r, sure: ramp(best, 0.55, 0.8) * ramp(best - mean, 0.05, 0.2), match: best };
}
/** Floor look and camera angle in one: the metres need the angle and the angle needs the metres, so twice round. -> { hfov, sure, match, arm, look: floorLook with that angle } or null */
export function cameraAngle(looks) {
  const told = (h) => looks.map((l) => ({ ...l, view: { ...l.view, hfov: h } })); let F = floorLook(looks), A = null;
  for (let k = 0; k < 2; k++) { A = lensOfTurn(looks, F.fits.length ? F.fits : null); if (!A) return null; F = floorLook(told(A.hfov)); } A.look = F; return A;
}
function match(A, B, hfov, W, g, arm) {
  const c = lens(hfov, A.view.ratio), v = B.view, cy = Math.cos(v.yaw * DEG), sy = Math.sin(v.yaw * DEG), cp = Math.cos(v.pitch * DEG), sp = Math.sin(v.pitch * DEG), cr = Math.cos((v.roll || 0) * DEG), sr = Math.sin((v.roll || 0) * DEG), ay = A.view.yaw * DEG, by = v.yaw * DEG, mx = arm * (Math.sin(ay) - Math.sin(by)), mz = arm * (Math.cos(by) - Math.cos(ay));
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; const NX = 30, NY = 17, aw = A.gw || A.w, ah = A.gh || A.h, bw = B.gw || B.w, bh = B.gh || B.h;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const u = (i + 0.5) / NX * 2 - 1, t = 1 - (j + 0.5) / NY * 2, x0 = u * c.tx, y0 = t * c.ty; toWorld(x0, y0, A.view.yaw, A.view.pitch, A.view.roll, W);
    if (arm && g && A.d) { const z = 1 / Math.max(0.05, g.a * A.d[Math.floor((1 - t) / 2 * A.h) * A.w + Math.floor((u + 1) / 2 * A.w)] + g.b); W[0] += mx / z; W[2] += mz / z; }
    const x1 = W[0] * cy + W[2] * sy, z1 = -W[0] * sy + W[2] * cy, y2 = W[1] * cp + z1 * sp, z2 = -W[1] * sp + z1 * cp; if (z2 > -0.1) continue; const fx = ((x1 * cr - y2 * sr) / -z2 / c.tx + 1) / 2 * bw - 0.5, fy = (1 - (x1 * sr + y2 * cr) / -z2 / c.ty) / 2 * bh - 0.5; if (fx < 0 || fy < 0 || fx >= bw - 1 || fy >= bh - 1) continue;
    const ix = fx | 0, iy = fy | 0, px = fx - ix, py = fy - iy, k = iy * bw + ix, q = B.grey, vb = (q[k] * (1 - px) + q[k + 1] * px) * (1 - py) + (q[k + bw] * (1 - px) + q[k + bw + 1] * px) * py, va = A.grey[Math.floor((1 - t) / 2 * ah) * aw + Math.floor((u + 1) / 2 * aw)];
    n++; sa += va; sb += vb; aa += va * va; bb += vb * vb; ab += va * vb;
  }
  if (n < 60) return -3; const p = aa - sa * sa / n, q = bb - sb * sb / n; return p < 20 * n || q < 20 * n ? -3 : (ab - sa * sb / n) / Math.sqrt(p * q);
}
