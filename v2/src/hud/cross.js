// Prism Tag v2 - a crosshair on a canvas (SPEC 14.7): the marks of core/crosshair.js on whole device pixels, with a dark
// edge and a soft shadow so it reads on a bright window and on a dark coat. The HUD and the page in Settings both use it.
import { cleanCross, marks, CROSS_COLORS } from '../core/crosshair.js';

const TAU = Math.PI * 2, AWAY = 4096;          // px a shape is moved aside while only its shadow is wanted
/** Canvas size (device px) with the same middle as a stage of `len` CSS px: the middle of a pixel, or the line between two. */
export const evenWith = (len, dpr, half) => 2 * Math.ceil(half) + (Math.round(len * dpr) % 2);
/** Lays the canvas on the exact middle of a stage W x H; its parent sits at 50% / 50% with no size of its own. */
export function centreCanvas(cv, half, W, H, dpr) {
  const w = evenWith(W, dpr, half), h = evenWith(H, dpr, half);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; cv.style.width = w / dpr + 'px'; cv.style.height = h / dpr + 'px'; }
  cv.style.left = Math.round((W * dpr - w) / 2) / dpr - W / 2 + 'px'; cv.style.top = Math.round((H * dpr - h) / 2) / dpr - H / 2 + 'px';
  return cv.getContext('2d');
}
export const OPEN_MAX = 26;                    // px a crosshair that opens with the spread may stand off
/** Paints a crosshair (cleaned) in the middle of a w x h px box; its strength is left to the caller. q: canvas px per crosshair px. */
export function paintCross(g, c, open, q, w, h) {
  const list = marks(c, open), black = CROSS_COLORS[c.color][1] === 'Black', dot = c.style === 'dot', cx = w / 2, cy = h / 2;
  /** A length in whole device px; a bar lying across the middle takes the parity that keeps it exactly there. */
  const whole = (v, odd) => { let n = Math.max(1, Math.round(v)); if (odd !== undefined && n % 2 !== odd) n += v > n || n === 1 ? 1 : -1; return n; };
  const span = (a, len, size) => {             // [start, length] of a rect along one axis
    if (a < 0 && a + len > 0) { const n = whole(len * q, size % 2); return [(size - n) / 2, n]; }
    const n = whole(len * q), off = Math.round(Math.min(Math.abs(a), Math.abs(a + len)) * q);
    return a < 0 ? [Math.floor(size / 2) - off - n, n] : [Math.ceil(size / 2) + off, n];
  };
  const shape = (grow) => {
    const e = grow * q;
    for (const m of list) {
      g.beginPath();
      if (m.k === 'rect') { const [x, lw] = span(m.x, m.w, w), [y, lh] = span(m.y, m.h, h), r = Math.round(e); g.rect(x - r, y - r, lw + 2 * r, lh + 2 * r); g.fill(); }
      else if (m.k === 'dot') { g.arc(cx, cy, m.r * q + e, 0, TAU); g.fill(); }
      else if (m.k === 'ring') { g.lineWidth = whole(m.t * q) + 2 * e; g.arc(cx, cy, m.r * q, 0, TAU); g.stroke(); }
      else { g.lineWidth = m.t * q + 2 * e; g.lineJoin = 'miter'; g.lineCap = 'butt'; m.pts.forEach((p, i) => (i ? g.lineTo(cx + p[0] * q, cy + p[1] * q) : g.moveTo(cx + p[0] * q, cy + p[1] * q))); g.stroke(); }
    }
  };
  const ink = (s) => { g.fillStyle = s; g.strokeStyle = s; };
  if (c.outline) {                              // the numbers of the dot are those the owner's dot has always had
    const edge = black ? '255,255,255' : '0,0,0';
    g.save(); g.shadowColor = `rgba(${edge},${dot ? 0.55 : 0.42})`; g.shadowBlur = (dot ? 8 : 5) * q; g.shadowOffsetX = AWAY; ink('#000'); g.translate(-AWAY, 0); shape(dot ? 3 : 1.5); g.restore();
    ink(`rgba(${edge},${dot ? 0.5 : 0.62})`); shape(dot ? 1.5 : 1);
  }
  ink(CROSS_COLORS[c.color][0]); shape(0);
}
/** cross: cfg.cross. open: extra px (at 390 px stage height) for the spread. k: stage scale (1 at 390). W, H: stage size. */
export function drawCross(cv, cross, open, k, W, H, dpr) {
  const c = cleanCross(cross), at = Math.min(open, OPEN_MAX), q = k * dpr;
  let ext = 2;
  for (const m of marks(c, c.move ? OPEN_MAX : at)) ext = Math.max(ext, m.k === 'rect' ? Math.max(Math.abs(m.x), Math.abs(m.y), Math.abs(m.x + m.w), Math.abs(m.y + m.h)) : m.k === 'line' ? Math.max(...m.pts.map((p) => Math.max(Math.abs(p[0]), Math.abs(p[1])))) + m.t : m.r + (m.t || 0));
  const g = centreCanvas(cv, (ext + (c.outline ? 12 : 1)) * q, W, H, dpr);
  g.clearRect(0, 0, cv.width, cv.height); paintCross(g, c, at, q, cv.width, cv.height);
  cv.style.opacity = c.alpha / 10;
}
