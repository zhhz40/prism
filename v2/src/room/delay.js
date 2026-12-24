// Real cover: how old is the camera picture when the page gets it? The pose of the phone has to be the one at which the picture was
// TAKEN, or a turning phone puts every sofa in the wrong place: 100 ms at 60 degrees a second are 6 degrees.
// Some browsers say it (captureTime), iPhones do not. So it is read off: while the player turns, a few tiny grey copies are compared, and
// the sideways shift between two of them must fit the turn the sensors saw, only later. The delay with the best fit is the answer.
// Pure numbers; runs in the worker. Of each tiny picture only one brightness per column is kept, until the next one comes.

export const COLS = 96, LAGS = 26, LAG_STEP = 0.01;           // columns of the tiny picture; delays tried: 0 .. 250 ms, every 10 ms
const REACH = 26, SMOOTH = 8;                                 // columns a pair may be shifted; half width of the running mean that is taken off (light that changes)
const PAIRS = 16, TURNED = 60;                                // fewer pairs, or less turning in all (sum of squares, degrees), say nothing
const FIT = 0.8, SHARP = 2.5, SIDE = 6;                       // share of the shift explained; ... and how many times more is left over 60 ms beside it

/** Brightness per column of an RGBA picture w x h (w = COLS). */
export function columns(px, w, h, out) {
  out.fill(0); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) out[x] += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  for (let x = 0; x < w; x++) out[x] /= h; return out;
}

export function makeDelay() {
  let a = new Float32Array(COLS), b = new Float32Array(COLS), has = false, t0 = 0, pairs = 0;
  const y0 = new Float32Array(LAGS), cost = new Float64Array(2 * REACH + 1), xy = new Float64Array(LAGS), xx = new Float64Array(LAGS), fit = new Float64Array(LAGS); let ss = 0;
  /** How many columns the picture moved from a to b (parts of a column too), NaN when it cannot be told. */
  function shift() {
    let e = 0, best = 0; for (let i = 0; i < COLS; i++) e += a[i] * a[i] + b[i] * b[i]; e /= COLS; if (e < 8) return NaN;       // a blank wall
    for (let d = -REACH; d <= REACH; d++) { let s = 0; const from = Math.max(0, -d), to = Math.min(COLS, COLS - d); for (let i = from; i < to; i++) { const v = a[i] - b[i + d]; s += v * v; } cost[d + REACH] = s / (to - from); }
    for (let k = 1; k < cost.length; k++) if (cost[k] < cost[best]) best = k;
    if (best === 0 || best === cost.length - 1 || cost[best] > e * 0.6) return NaN;
    const l = cost[best - 1], m = cost[best], r = cost[best + 1]; return best - REACH + 0.5 * (l - r) / Math.max(1e-9, l - 2 * m + r);
  }
  return {
    clear() { has = false; pairs = 0; ss = 0; xy.fill(0); xx.fill(0); },
    /** One tiny picture: its columns, when the page got it (s), and the phone's yaw 0, 10, 20 .. ms before that (degrees, not wrapped). */
    feed(prof, t, yaws) {
      let sum = 0, n = 0; for (let i = 0; i < SMOOTH; i++) { sum += prof[i]; n++; }
      for (let i = 0; i < COLS; i++) { if (i + SMOOTH < COLS) { sum += prof[i + SMOOTH]; n++; } if (i - SMOOTH - 1 >= 0) { sum -= prof[i - SMOOTH - 1]; n--; } b[i] = prof[i] - sum / n; }
      const dt = t - t0;
      if (has && dt > 0.015 && dt < 0.2) {
        const s = shift();
        if (s === s) { pairs++; ss += s * s; for (let k = 0; k < LAGS; k++) { const d = yaws[k] - y0[k]; xy[k] += d * s; xx[k] += d * d; } }
      }
      const c = a; a = b; b = c; y0.set(yaws); t0 = t; has = true;
    },
    get pairs() { return pairs; },
    /** -> { lag (s), sure, fit (0..1), perDeg: columns the picture moves for a degree } or null while there is too little. */
    result() {
      if (pairs < PAIRS || !(ss > 0)) return null;
      let best = -1; for (let k = 0; k < LAGS; k++) { fit[k] = xx[k] > 0 && xy[k] < 0 ? xy[k] * xy[k] / (xx[k] * ss) : 0; if (best < 0 || fit[k] > fit[best]) best = k; }     // turning right moves the picture left
      if (!(fit[best] > 0)) return null;
      const l = fit[Math.max(0, best - 1)], r = fit[Math.min(LAGS - 1, best + 1)], m = fit[best], part = best > 0 && best < LAGS - 1 ? 0.5 * (l - r) / Math.min(-1e-9, l - 2 * m + r) : 0;
      const side = Math.max(best - SIDE >= 0 ? fit[best - SIDE] : 0, best + SIDE < LAGS ? fit[best + SIDE] : 0);
      return { lag: (best + part) * LAG_STEP, sure: m > FIT && 1 - side > SHARP * (1 - m) + 0.01 && xx[best] > TURNED && best < LAGS - 1, fit: m, perDeg: -xy[best] / xx[best] };
    },
  };
}
