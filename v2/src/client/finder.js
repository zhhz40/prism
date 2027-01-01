// What finds people in the camera picture, and how a phone comes to it (SPEC 11.2.3). vision.js asks it; the sums are here, without a page, for the tests.
//
// There are two ways, and they give the same answers:
//   'own'  the network on the processor, by ONNX Runtime in a worker (finder.worker.js). Its files lie beside the game. It needs no graphics chip and no other site.
//   'gl'   MediaPipe in a worker, files from their two sites: on the graphics chip, or on the processor; but even then the picture goes through the chip (WebGL).
// On an iPhone every browser is WebKit: WebGL in a worker came with iOS 17 and has gone wrong since (bugs.webkit.org 289601: the chip's memory is lost, with no
// error; github.com/google-ai-edge/mediapipe/issues/6142: wrong answers). A finder that is broken like that says "nobody" for ever: shots go through people and
// friends stand where GPS puts them. So an iPhone takes 'own' first, and no way is believed before it has found the person in a picture that is known to
// show one (KNOWN). While a match runs and nobody was found for a while it has to do that again (vision.js prove()); who fails goes, and the next way comes.

/** The ways of this phone, best first. */
export const waysOf = (apple) => (apple ? ['own', 'gl'] : ['gl', 'own']);

/** The known picture: 160 x 160 px, the legs of one of our own soldiers (assets/guns' maker, tools/trooper), and where they are, as shares of it. */
export const KNOWN = { src: 'data:image/jpeg;base64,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', x: 0.33, y: 0.06, w: 0.39, h: 0.85, sure: 0.4 };
const over = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0; };
/** Does this answer to the known picture show the person who is in it? */
export const knows = (list) => !!list && list.some((b) => b.score >= KNOWN.sure && over(b, KNOWN) > 0.5);

/* ---------- the network's answer -> boxes ---------- */
const MOST = 10, SAME = 0.5;             // as many people as MediaPipe tells of; two boxes that share so much are one person
let anchors = null;
/** The places and sizes the network tells its boxes by: five grids, three sizes, three shapes (x, y, w, h in px of the 320 x 320 picture). */
export function places(n = 320) {
  if (anchors) return anchors; const a = [];
  for (let l = 3; l < 8; l++) {
    const step = 2 ** l, side = Math.ceil(n / step);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) for (let o = 0; o < 3; o++) for (const r of [1, 2, 0.5]) { const z = 3 * step * 2 ** (o / 3); a.push((i + 0.5) * step, (j + 0.5) * step, z * Math.sqrt(r), z / Math.sqrt(r)); }
  }
  return anchors = Float32Array.from(a);
}
/** sure: how sure of a person at each place; at: where -> [{ x, y, w, h (shares of the picture), score }], the surest first */
export function people(sure, at, least, n = 320) {
  const A = places(n), all = [], out = [];
  for (let i = 0; i < sure.length; i++) if (sure[i] >= least) {
    const k = 4 * i, w = Math.exp(at[k + 3]) * A[k + 2], h = Math.exp(at[k + 2]) * A[k + 3], x = at[k + 1] * A[k + 2] + A[k] - w / 2, y = at[k] * A[k + 3] + A[k + 1] - h / 2;
    all.push({ x: x / n, y: y / n, w: w / n, h: h / n, score: sure[i] });
  }
  all.sort((a, b) => b.score - a.score);
  for (const b of all) { if (out.length >= MOST) break; if (!out.some((o) => over(o, b) > SAME)) out.push(b); }
  return out;
}
/** RGBA bytes -> the network's numbers: three layers, -1..1 */
export function toNumbers(px, n, out) { for (let i = 0; i < n; i++) { out[i] = px[4 * i] / 127.5 - 1; out[n + i] = px[4 * i + 1] / 127.5 - 1; out[2 * n + i] = px[4 * i + 2] / 127.5 - 1; } return out; }
