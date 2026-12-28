// Prism Tag v2 — how the place answers a sound (SPEC 6.14): the echoes and the tail of a room, a yard, a field and the
// training square; the same measured from the room the phone has mapped; and what stands between two points.
// Pure numbers: no audio context and no DOM, so all of it is tested under Node.
import { clamp, lerp } from '../core/util.js';

const SOUND = 343, EAR = 1.5;
/** n: seconds of answer; tau: how fast its tail dies; rise: how slowly it builds; level: the tail beside the echoes;
 *  echoes: [seconds, strength] of the walls; wet: how loud the whole of it is. */
const from = (n, tau, rise, level, wet, first, gap, jit, slaps, fall) => ({ n, tau, rise, level, wet,
  echoes: Array.from({ length: slaps }, (_, i) => [first + gap * i + jit * ((i * 0.618) % 1), Math.pow(fall, i)]) });
export const PLACES = {
  room: from(0.5, 0.075, 0.008, 0.6, 1.3, 0.006, 0.011, 0.008, 7, 0.78),
  yard: from(1.2, 0.2, 0.04, 0.6, 0.62, 0.03, 0.034, 0.022, 7, 0.7),
  field: from(1.9, 0.42, 0.12, 0.6, 0.5, 0.11, 0.12, 0.05, 5, 0.62),
  // the training yard: open paving with house fronts round it. Each front slaps back on its own, the last ones twice
  square: { n: 1.4, tau: 0.25, rise: 0.07, level: 0.42, wet: 0.7, echoes: [[0.031, 0.35], [0.108, 0.95], [0.127, 0.5], [0.169, 0.75], [0.251, 0.5], [0.276, 0.3], [0.38, 0.2]] },
};
export const placeOf = (kind) => PLACES[kind] || PLACES.yard;

// ---------- the room the phone has measured ----------
/** Twelve ways round and one up. */
export const WAYS = 13;
const ROUND = 12, FAR = 40;
export const makeGauge = () => ({ d: new Float32Array(WAYS), i: 0, full: false });
const P = [0, 0, 0], D = [0, 0, 0];
/** One look, the next way round: metres to what is there, 0 where nothing is or nothing is known. One a frame costs nothing. */
export function gaugeStep(g, Room, x, z) {
  const i = g.i, a = i / ROUND * 2 * Math.PI; P[0] = x; P[1] = EAR; P[2] = z;
  if (i < ROUND) { D[0] = Math.sin(a); D[1] = 0; D[2] = -Math.cos(a); } else { D[0] = 0; D[1] = 1; D[2] = 0; }
  const r = Room.ray(P, D, FAR); g.d[i] = r > 0.2 && r < FAR ? r : 0;
  g.i = (i + 1) % WAYS; if (!g.i) g.full = true;
}
/** The answer of the place as measured, or that of its kind where too little is known. A room under a ceiling by its size
 *  and by how much of it is open (the old formula of Sabine), the smaller and harder the louder; under the sky each wall slaps back from where it stands. */
export function measured(kind, g) {
  const base = placeOf(kind), hits = []; if (!g || !g.full) return base;
  for (let i = 0; i < ROUND; i++) if (g.d[i]) hits.push(g.d[i]);
  if (hits.length < 4) return base;
  const up = g.d[ROUND], roof = up > 0.5 && up < 7 ? up + EAR : 0, shut = hits.length / ROUND;
  const r = Math.exp(hits.reduce((n, d) => n + Math.log(d), 0) / hits.length);
  hits.sort((a, b) => a - b);
  const echo = (d) => [2 * d / SOUND, 1.1 / (1 + d / 5)], echoes = [];
  for (const d of hits) { const e = echo(d); if (!echoes.length || e[0] - echoes[echoes.length - 1][0] > 0.0025) echoes.push(e); }
  const key = (roof ? 'in' : 'out') + Math.round(Math.log2(r) * 2) + '.' + Math.round(shut * 4);
  if (roof || kind === 'room') {
    const h = roof || 2.5, volume = 3 * r * r * h, skin = 6 * r * r + 6.3 * r * h, soak = 0.16 + 0.35 * (1 - shut), tau = clamp(0.161 * volume / (skin * soak) / 6.9, 0.04, 0.3);
    echoes.unshift([2 * Math.max(0.6, h - EAR) / SOUND, 0.8]); echoes.sort((a, b) => a[0] - b[0]);
    return { n: clamp(tau * 6.5, 0.28, 1.6), tau, rise: 0.004 + r * 0.0012, level: 0.6, wet: clamp(1.3 * Math.pow(9 / (skin * soak), 0.12), 0.8, 1.6), echoes: echoes.slice(0, 9), key };
  }
  const tau = lerp(0.4, 0.17, shut);
  return { n: clamp(tau * 5, 0.8, 1.6), tau, rise: 0.02 + r * 0.004, level: lerp(0.3, 0.55, shut), wet: lerp(0.45, 0.7, shut), echoes: echoes.filter((e) => e[0] > 0.012).slice(0, 9), key };
}

// ---------- what stands between ----------
/** How much of the straight way from an ear to a sound is shut: 0 open, 1 behind a wall or in the next room; between
 *  them what is low (heard over it) and a corner (heard round it). At most four looks. shut(ax, ay, az, bx, by, bz). */
export function shade(shut, lx, ly, lz, x, y, z) {
  const d = Math.hypot(x - lx, z - lz); if (d < 0.8 || !shut(lx, ly, lz, x, y, z)) return 0;
  if (!shut(lx, ly + 0.15, lz, x, Math.max(y, 1.3) + 0.8, z)) return 0.45;
  const k = 1.1 / d, sx = -(z - lz) * k, sz = (x - lx) * k;
  return !shut(lx, ly, lz, x + sx, y, z + sz) || !shut(lx, ly, lz, x - sx, y, z - sz) ? 0.7 : 1;
}
/** What is left of a sound behind that: softer, and dull, for the highs go round nothing. */
export function muffle(sp, k) {
  if (!(k > 0)) return sp;
  sp.gain *= 1 - 0.55 * k; sp.lp = Math.max(500, Math.min(sp.lp, Math.pow(sp.lp, 1 - k) * Math.pow(800, k))); sp.wet = Math.min(0.7, sp.wet + 0.22 * k); return sp;
}
