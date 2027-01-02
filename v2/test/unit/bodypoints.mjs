// Twelve points of a body as the second network gives them (src/client/pose.js), for friends who are played by a few lines.
/** Shoulder, elbow, wrist, hip, knee, ankle of somebody who stands: how far beside their middle and below their hair, in shares of their height. */
export const STANDS = [[0.093, 0.18], [0.11, 0.33], [0.115, 0.46], [0.058, 0.48], [0.06, 0.72], [0.06, 0.94]];
/** ... who crouches, and who sits on a low wall, in shares of their height when they stand (their hair is at 0 all the same). */
export const CROUCHES = [[0.1, 0.17], [0.15, 0.3], [0.1, 0.38], [0.07, 0.43], [0.14, 0.36], [0.08, 0.56]];
/** -> 36 numbers: x, y (shares of the look, y down) and how sure. cx: their middle; top: their hair; h: so tall they are when they stand; face: 1 they face me, 0 sideways, -1 their back. */
export function figure(cx, top, h, face = 1, sure = 0.7, how = STANDS) {
  const p = new Float32Array(36); how.forEach(([dx, dy], i) => { for (const s of [0, 1]) p.set([cx + (s ? -1 : 1) * face * dx * h, top + dy * h, sure], 3 * (2 * i + s)); }); return p;
}
