// Prism Tag - where is one friend, from me, also when my camera does not have him? (SPEC 13.25) Two phones that see each other share one map: no compass, no GPS, no camera picture leaves a phone.
// My phone says: "I have him at 31 degrees, 4.2 m" (degrees of my own smooth gyro, G.pose.turn: no compass in it). His says the same of me, in degrees of HIS gyro. Put together that is the turn between
// the two zeros: turn = (my direction to him + 180) - (his direction to me). From then on every look of his at me says where he is, behind my back as well. An extended Kalman filter with five numbers:
// x, z: he, from me, metres (x right, z towards me, heading clockwise from -z as everywhere in the game); turn: his zero laid on mine; and how long my and his own metres really are (logarithms; for
// mine() and his(), the steps that a phone measures itself: nothing in the game tells them yet). Sums only: nothing here knows a picture, a name or a place on earth, and nothing allocates.
import { DEG, wrap360 } from '../core/util.js';

const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** One sigma each: a look's direction (degrees), its metres (share), how far two gyros drift apart (degrees, root second), how wrong told metres are as a whole (share). Above LOST degrees the turn is not known, nor is
 *  his place above GONE for a look of his to say anything about the turn. GATE: squared errors, more than that and it cannot be him; ODD such looks one after the other, and it is I who was wrong. LATELY: seconds.
 *  What no number of looks makes better: EVEN (share) of the metres, for people are not all equally tall, and FINE (degrees), the lens. */
export const SAY = { look: 1.5, size: 0.14, drift: 0.5, scale: 0.12, LOST: 35, GONE: 12, GATE: 16, ODD: 3, LATELY: 2, EVEN: 0.08, FINE: 1 };
const ANYWHERE = 1e4, ANYHOW = 1e3;       // m2, rad2: nothing is known

export function makePair(set = {}) {
  const K = { ...SAY, ...set }, s = new Float64Array(5), P = Array.from({ length: 5 }, () => new Float64Array(5)), h = new Float64Array(5), q = new Float64Array(5);
  const out = { x: 0, z: 0, yaw: 0, dist: 0, off: 99, along: 99, aside: 180, turn: null, turnOff: 180 };
  let has = false, odd = 0, odds = 0, old = Infinity;      // old: seconds since my own camera had him
  const free = (i) => { for (let j = 0; j < 5; j++) P[i][j] = P[j][i] = 0; };
  const clear = () => { s.fill(0); for (const r of P) r.fill(0); P[2][2] = ANYHOW; P[3][3] = P[4][4] = K.scale ** 2; has = false; odd = odds = 0; old = Infinity; };
  const loose = () => { free(2); P[2][2] = ANYHOW; odds = 0; };
  clear();
  const lost = () => P[2][2] > (K.LOST * DEG) ** 2;
  const spread = () => { let v = 0; for (let i = 0; i < 5; i++) { q[i] = 0; for (let j = 0; j < 5; j++) q[i] += P[i][j] * h[j]; } for (let i = 0; i < 5; i++) v += h[i] * q[i]; return v; };
  /** One number measured: its slopes are in h, e: how far off it is, r: its own error, squared. */
  function take(e, r) { const v = spread() + r; for (let i = 0; i < 5; i++) s[i] += q[i] / v * e; for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) P[i][j] -= q[i] * q[j] / v; s[2] = wrap(s[2]); }
  const M = { c: 0, n: 0, m: 0, al: 0, ac: 0, k: 0, x: 0, z: 0 };
  /** A whole place measured at once: in the direction a (radians of my gyro), m metres; one sigma along (share) and across (degrees). k: 1 = the direction came through the turn, so what is wrong with the one is wrong with
   *  the other. bx, bz: where he was then, less where he is now. */
  function aim(a, m, sm, sd, k, bx, bz) { M.c = Math.cos(a); M.n = Math.sin(a); M.m = m; M.al = (sm * m) ** 2; M.ac = Math.max(0.05, sd * DEG * m) ** 2; M.k = k * m; M.x = M.n * m - bx; M.z = -M.c * m - bz; }
  const side = () => { h[0] = M.c; h[1] = M.n; h[2] = -M.k; h[3] = h[4] = 0; return (M.x - s[0]) * M.c + (M.z - s[1]) * M.n; };
  const far = () => { h[0] = M.n; h[1] = -M.c; h[2] = h[3] = h[4] = 0; return (M.x - s[0]) * M.n - (M.z - s[1]) * M.c; };
  const fits = (gate) => { const e = side(), v = spread() + M.ac, f = far(), w = spread() + M.al; return gate ? e * e <= K.GATE * v && f * f <= K.GATE * w : e * e / v + f * f / w; };
  const learn = () => { const e = side(); take(e, M.ac); const f = far(); take(f, M.al); };
  /** Put him there, whatever was thought before. */
  const anew = () => { free(0); free(1); P[0][0] = P[1][1] = ANYWHERE; s[0] = M.x; s[1] = M.z; has = true; learn(); };
  /** Where he has me (radians, my map), if he was (bx, bz) beside where he is now. */
  const back = (bx, bz) => Math.atan2(-s[0] - bx, s[1] + bz);
  const aside = (x, z) => { const g = x * x + z * z || 0.01; h[0] = -z / g; h[1] = x / g; h[2] = h[3] = h[4] = 0; return Math.sqrt(Math.max(0, spread())) / DEG; };
  /** The place hangs on number i with the slopes (x, z): carry the errors along. */
  function slide(i, x, z) { for (let j = 0; j < 5; j++) P[0][j] += x * P[i][j]; for (let j = 0; j < 5; j++) P[j][0] += x * P[j][i]; for (let j = 0; j < 5; j++) P[1][j] += z * P[i][j]; for (let j = 0; j < 5; j++) P[j][1] += z * P[j][i]; }
  return {
    clear,
    /** His gyro has started again: what was known about the turn is worth nothing. His place stays. */
    loose,
    /** dt seconds went by; wander: metres a root second (one axis) each of us may have moved without anything having told; most: metres, further than that nobody gets lost in this place. */
    tick(dt, wander = 0.15, most = 99) { if (!(dt > 0)) return; old += dt; P[2][2] += 2 * (K.drift * DEG) ** 2 * dt; const w = Math.min(2 * wander * wander * dt, most * most - (P[0][0] + P[1][1]) / 2); if (w > 0) { P[0][0] += w; P[1][1] += w; } },
    /** I walked (dx, dz) metres in the degrees of my gyro; off: one sigma of it, metres (one axis). */
    mine(dx, dz, off = 0.1) { const k = Math.exp(s[3]), x = k * dx, z = k * dz; s[0] -= x; s[1] -= z; slide(3, -x, -z); P[0][0] += off * off; P[1][1] += off * off; },
    /** He walked (dx, dz) metres in the degrees of HIS gyro. As long as the turn is not known it only says how far he may be from where he was. */
    his(dx, dz, off = 0.1) {
      if (lost()) { const w = (dx * dx + dz * dz) / 2 + off * off; P[0][0] += w; P[1][1] += w; return; }
      const k = Math.exp(s[4]), c = Math.cos(s[2]) * k, n = Math.sin(s[2]) * k, x = dx * c - dz * n, z = dz * c + dx * n;
      s[0] += x; s[1] += z; slide(4, x, z); slide(2, -z, x); P[0][0] += off * off; P[1][1] += off * off;
    },
    /** My camera has him: degrees of my gyro, metres. -> false: that is somebody else, or he was lost; three in a row and it is believed. */
    look(deg, m, sd = K.look, sm = K.size) {
      aim(deg * DEG, m, sm, sd, 0, 0, 0); if (has && !fits(true) && ++odd < K.ODD) return false;
      if (!has || odd >= K.ODD) anew(); else learn(); odd = 0; old = 0; return true;
    },
    /** HIS camera has me: degrees of his gyro, metres; (bx, bz): where he was at that moment, less where he is now. The first one after a look of mine gives the turn; later ones say where he is, also when I do not see him. */
    seen(deg, m, sd = K.look, sm = K.size, bx = 0, bz = 0) {
      if (lost()) { if (!has || aside(s[0], s[1]) > K.GONE) return false; loose(); s[2] = wrap(back(bx, bz) - deg * DEG); }      // the turn is what makes the two looks fit; where I do not know myself where he is, it says nothing
      aim(s[2] + deg * DEG + Math.PI, m, sm, sd, 1, bx, bz); if (!has) { anew(); return true; }
      if (fits(true)) { learn(); odds = 0; return true; } if (++odds < K.ODD) return false;
      odds = 0; if (old > K.LATELY) { anew(); return true; } loose(); return false;      // I have not seen him lately: he has gone there. I have: then the turn is wrong, and the next look from both sides finds it anew
    },
    /** How badly does a person whom my camera has at `deg`, `m` fit him (his: one whom HIS camera has, fit me)? Squared, 2 degrees of freedom: under 9 it can be. With the turn known that tells two friends apart who stand 10 degrees beside each other. null: not known. */
    misfit(deg, m, his = false, sd = K.look, sm = K.size, bx = 0, bz = 0) { if (!has || (his && lost())) return null; aim(his ? s[2] + deg * DEG + Math.PI : deg * DEG, m, sm, sd, his ? 1 : 0, bx, bz); return fits(false); },
    /** Where he is now, or null. off: metres, one axis; along: the same, only nearer or further; aside: degrees, one sigma; turn, turnOff: degrees (turn null: not known). dt, wander: seconds since the last tick, not counted yet. */
    where(dt = 0, wander = 0, most = 99) {
      if (!has) return null; const d = Math.hypot(s[0], s[1]) || 0.1, a = aside(s[0], s[1]); h[0] = s[0] / d; h[1] = s[1] / d; const w = Math.max(0, Math.min(2 * wander * wander * Math.max(0, dt), most * most - (P[0][0] + P[1][1]) / 2)), l = Math.max(0, spread()) + w, e = (K.EVEN * d) ** 2;
      out.x = s[0]; out.z = s[1]; out.dist = d; out.yaw = wrap360(Math.atan2(s[0], -s[1]) / DEG); out.off = Math.sqrt((P[0][0] + P[1][1] + e) / 2 + w); out.along = Math.sqrt(l + e); out.aside = Math.min(180, Math.sqrt(a * a + w / (d * d * DEG * DEG) + K.FINE ** 2));
      out.turn = lost() ? null : s[2] / DEG; out.turnOff = Math.min(180, Math.sqrt(P[2][2] / (DEG * DEG) + K.FINE ** 2)); return out;
    },
  };
}
