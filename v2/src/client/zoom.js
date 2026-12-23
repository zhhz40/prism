// How far the picture is magnified (SPEC 14.6), and handing part of it to the phone's own lens (SPEC 14.13). Pure logic.
/** Magnification asked for right now (Client keeps G.self.zoom). */
export const selfZoom = (s) => (s && s.zoom > 1 ? s.zoom : 1);

/* ---------- the lens: hardware zoom for scopes from 1.5x ---------- */

export const LENS_FROM = 1.5;              // a scope this strong is worth the lens (its picture stays sharp)
const STEADY = 0.12;                       // s the scope has to rest before the lens follows: a quick look never moves it
const LAND_MAX = 0.6;                      // s after the phone said "done" by which the new picture is surely on the glass
const TH = 32;                             // px a side of the small grey copy two camera frames are compared on

/** What track.getCapabilities().zoom offers: { base, max } or null. base = the main camera as it is (1 on every phone:
 *  below it lies the ultra-wide, on iPhone too). now = the track's zoom at the moment. */
export function lensRange(zoom, now) {
  if (!zoom || !(zoom.max > zoom.min)) return null;
  const base = zoom.min <= 1 && zoom.max >= 1 ? 1 : now >= zoom.min ? now : zoom.min;
  return base > 0 && zoom.max / base >= LENS_FROM ? { base, max: zoom.max } : null;
}

/** Decides what the lens should do. on = how much the picture ON THE GLASS is magnified by the lens; the page scales the
 *  rest. step(now, zoom, goal, max, read) -> a magnification to ask the camera for, or 0 (read(): what the
 *  camera says its lens does right now, 0 = no idea); then tell it accepted / refused, and saw(k) = the picture has just grown by the factor k. */
export function makeLens() {
  let steadyAt = -1, last = 1, to = 0, doneAt = -1;
  return {
    on: 1,
    get busy() { return to > 0; }, get to() { return to; },
    reset() { this.on = 1; to = 0; doneAt = -1; steadyAt = -1; last = 1; },
    step(now, zoom, goal, max, read) {
      if (Math.abs(zoom - last) > 0.004 * last) steadyAt = now; last = zoom;
      if (to) { if (doneAt >= 0 && now - doneAt > LAND_MAX) { const k = read ? read() : 0; if (k > 0) to = k; this.land(); } return 0; }
      const cap = (z) => (z >= LENS_FROM ? Math.min(z, max) : 1);
      let want = this.on;
      if (zoom < this.on * 0.985) want = cap(Math.min(goal, zoom < goal ? 1 : goal));   // letting go: at once
      else if (zoom >= LENS_FROM && now - steadyAt >= STEADY) want = cap(zoom);
      if (Math.abs(want / this.on - 1) < 0.02) return 0;
      to = want; doneAt = -1; return want;
    },
    /** really: what the camera reports; one that still tells the old number has just not got there yet. */
    accepted(now, really) { if (!to) return; doneAt = now; if (really > 0 && Math.abs(really - to) < Math.abs(really - this.on)) to = really; },
    refused() { to = 0; doneAt = -1; },
    land() { if (to) this.on = to; to = 0; doneAt = -1; },
    saw(k) { if (!to || k === 1) return; this.on *= k; if (Math.abs(this.on / to - 1) < 0.06) this.land(); },
    /** The steps the picture may take next, for growth(). */
    steps() { const r = to / this.on; return [1, Math.cbrt(r), Math.cbrt(r * r), r]; },
  };
}

/** RGBA of a TH x TH copy -> grey, mean taken out. Returns how much there is to see in it (0 = a wall in the dark). */
export function thumb(rgba, out) {
  let sum = 0; for (let i = 0; i < TH * TH; i++) { out[i] = 0.3 * rgba[i * 4] + 0.6 * rgba[i * 4 + 1] + 0.1 * rgba[i * 4 + 2]; sum += out[i]; }
  sum /= TH * TH; let dev = 0; for (let i = 0; i < TH * TH; i++) { out[i] -= sum; dev += Math.abs(out[i]); }
  return dev / (TH * TH);
}
const gap = new Float32Array(TH * TH);
/** How far b is from a magnified k times about its centre (k < 1: a is the closer one), the best of a few small shifts. */
function apart(a, b, k) {
  if (k < 1) return apart(b, a, 1 / k);
  let best = Infinity; const c = (TH - 1) / 2;
  for (let sy = -3; sy <= 3; sy++) for (let sx = -3; sx <= 3; sx++) {
    let sum = 0, n = 0;
    for (let y = 3; y < TH - 3; y += 2) for (let x = 3; x < TH - 3; x += 2) {
      const u = c + (x + sx - c) / k, v = c + (y + sy - c) / k, i = Math.floor(u), j = Math.floor(v);
      if (i < 0 || j < 0 || i >= TH - 1 || j >= TH - 1) continue;
      const fu = u - i, fv = v - j, p = j * TH + i;
      const d = b[y * TH + x] - ((a[p] * (1 - fu) + a[p + 1] * fu) * (1 - fv) + (a[p + TH] * (1 - fu) + a[p + TH + 1] * fu) * fv); gap[n++] = d; sum += d;
    }
    if (n <= 60) continue;
    let err = 0; for (let i = 0; i < n; i++) err += Math.abs(gap[i] - sum / n);        // brighter or darker as a whole is not a difference
    if (err / n < best) best = err / n;
  }
  return best;
}
/** By which of the factors in `steps` did the picture grow from thumb a to thumb b? 1 unless another one fits clearly better. */
export function growth(a, b, steps) {
  const still = apart(a, b, 1); let best = still * 0.72, k = 1;
  for (const s of steps) { if (s === 1) continue; const e = apart(a, b, s); if (e < best) { best = e; k = s; } }
  return k;
}
export const THUMB = TH;
