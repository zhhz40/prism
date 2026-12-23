// Prism Tag v2 - the scope pictures (SPEC 14.6), all our own drawings. Each is drawn once per stage size onto two canvases:
// the lines, which lie still on the exact middle of the screen, and the tube around the glass, which the HUD lets lag a
// little behind a moving hand with a transform. Lengths are hundredths of the glass's radius.
import { WEAPONS } from '../core/const.js';
import { centreCanvas } from './cross.js';

const TAU = Math.PI * 2, DARK = '#070908', TUBE = '#050706';
/** glass: radius as a share of the stage height; tint: the lit part and the shine; rim: width of the tube's inner ring. */
export const SCOPES = {
  longshot: { glass: 0.465, tint: '#9fe8ff', rim: 2.2, draw: fine },
  skylark: { glass: 0.478, tint: '#a8f0d0', rim: 1.2, draw: light },
  cadence: { glass: 0.455, tint: '#d9b3ff', rim: 4.2, draw: posts },
  meridian: { glass: 0.435, tint: '#ffb35c', rim: 6, draw: chevron },
};
export const scopeOf = (id) => SCOPES[id] || SCOPES[WEAPONS[id] && WEAPONS[id].fam === 'sniper' ? 'longshot' : 'meridian'];

/** Pens for one picture. line(): a dark line with a pale edge, readable on a dark coat too; lit(): the coloured part with a dark edge. */
function pens(g, cx, cy, u, dpr) {
  const X = (x) => cx + x * u, Y = (y) => cy + y * u;
  const whole = (w, odd) => { let n = Math.max(1, Math.round(w * u)); if (n % 2 !== odd) n += w * u > n || n === 1 ? 1 : -1; return n; };
  const pair = (path, w, main, edge, e) => { g.lineWidth = w + 2 * e; g.strokeStyle = edge; path(); g.stroke(); g.lineWidth = w; g.strokeStyle = main; path(); g.stroke(); };
  const halo = Math.max(1, Math.round(0.75 * dpr)), ox = cx % 1 ? 1 : 0, oy = cy % 1 ? 1 : 0;
  const bar = (x, y, w, h) => { g.fillStyle = 'rgba(240,246,238,.34)'; g.fillRect(x - halo, y - halo, w + 2 * halo, h + 2 * halo); g.fillStyle = DARK; g.fillRect(x, y, w, h); };
  return {
    /** Upright bar x = 0 from y0 to y1, or level bar y = 0 from x0 to x1: whole pixels, exactly on the middle. */
    up: (y0, y1, w) => { const n = whole(w, ox); bar(cx - n / 2, Math.round(Y(y0)), n, Math.round((y1 - y0) * u)); },
    level: (x0, x1, w) => { const n = whole(w, oy); bar(Math.round(X(x0)), cy - n / 2, Math.round((x1 - x0) * u), n); },
    /** Short marks across the two lines. */
    rung: (y, half, w) => { const n = Math.max(1, Math.round(w * u)), l = Math.round(half * u); bar(cx - l - ox / 2, Math.round(Y(y) - n / 2), 2 * l + ox, n); },
    post: (x, half, w) => { const n = Math.max(1, Math.round(w * u)), l = Math.round(half * u); bar(Math.round(X(x) - n / 2), cy - l - oy / 2, n, 2 * l + oy); },
    ring: (r, w, a0, a1) => pair(() => { g.beginPath(); g.arc(cx, cy, r * u, a0 || 0, a1 === undefined ? TAU : a1); }, Math.max(1, w * u), DARK, 'rgba(240,246,238,.34)', halo),
    litDot: (r, tint) => { g.fillStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(cx, cy, r * u + halo, 0, TAU); g.fill(); g.fillStyle = tint; g.beginPath(); g.arc(cx, cy, r * u, 0, TAU); g.fill(); },
    litLine: (pts, w, tint) => { g.lineJoin = 'miter'; pair(() => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); }, w * u, tint, 'rgba(0,0,0,.6)', halo); },
  };
}
/** Longshot: a hair cross open at the middle, marks of growing width below it, small ones to the sides. */
function fine(p, tint) {
  p.level(-97, -5, 0.5); p.level(5, 97, 0.5); p.up(-97, -5, 0.5); p.up(5, 66, 0.5);
  for (const x of [12, 24, 36, 48]) { p.post(x, x % 24 ? 1.6 : 2.6, 0.5); p.post(-x, x % 24 ? 1.6 : 2.6, 0.5); }
  [[12, 2.2], [22, 4], [33, 3], [45, 5.5], [58, 8]].forEach(([y, half]) => p.rung(y, half, 0.5));
  p.litDot(1, tint);
}
/** Skylark: a thin ring and a dot, four short arms, nothing else in the way. */
function light(p, tint) {
  p.ring(21, 0.6);
  p.level(-97, -62, 0.7); p.level(62, 97, 0.7); p.up(62, 97, 0.7);
  p.level(-26, -21, 0.7); p.level(21, 26, 0.7); p.up(21, 26, 0.7); p.up(-26, -21, 0.7);
  p.litDot(1.3, tint);
}
/** Cadence: heavy posts from three sides that lead the eye in, fine lines between their ends. */
function posts(p, tint) {
  p.level(-46, -7, 0.55); p.level(7, 46, 0.55); p.up(7, 46, 0.55); p.up(-28, -7, 0.55);
  p.level(-98, -46, 3); p.level(46, 98, 3); p.up(46, 66, 3);
  for (const x of [16, 31]) { p.post(x, 2.4, 0.55); p.post(-x, 2.4, 0.55); p.rung(x, 2.4, 0.55); }
  p.litDot(1.1, tint);
}
/** Meridian: a lit chevron whose tip is the aim, and a ladder below it. */
function chevron(p, tint) {
  p.ring(30, 0.7, -0.62, 0.62); p.ring(30, 0.7, Math.PI - 0.62, Math.PI + 0.62);
  p.up(15, 58, 0.6);
  [[22, 6], [32, 4.6], [42, 3.4], [51, 2.4]].forEach(([y, half]) => p.rung(y, half, 0.6));
  p.litLine([[-6.4, 7.6], [0, 0.9], [6.4, 7.6]], 1.5, tint);
}

/** Draws blaster `id`'s scope for a stage W x H on the two canvases. Returns the radius of the glass in CSS px. */
export function drawScope(lines, tube, id, W, H, dpr) {
  const S = scopeOf(id), R = H * S.glass, r = R * dpr, u = r / 100;
  let g = centreCanvas(lines, r, W, H, dpr);
  g.clearRect(0, 0, lines.width, lines.height);
  S.draw(pens(g, lines.width / 2, lines.height / 2, u, dpr), S.tint);
  // the tube: black outside the glass, a machined ring at its edge, a soft shadow that falls on the glass, two thin shines
  g = centreCanvas(tube, r * 1.12, W, H, dpr);
  const n = tube.width, m = tube.height, cx = n / 2, cy = m / 2, ring = (rad, w, style) => { g.lineWidth = Math.max(1, w * u); g.strokeStyle = style; g.beginPath(); g.arc(cx, cy, rad * u, 0, TAU); g.stroke(); };
  g.clearRect(0, 0, n, m);
  let f = g.createRadialGradient(cx, cy, r * 0.7, cx, cy, r);
  f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(0.55, 'rgba(0,0,0,.14)'); f.addColorStop(0.85, 'rgba(0,0,0,.46)'); f.addColorStop(1, 'rgba(0,0,0,.92)');
  g.fillStyle = f; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
  g.fillStyle = TUBE; g.beginPath(); g.rect(0, 0, n, m); g.arc(cx, cy, r, 0, TAU); g.fill('evenodd');
  f = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r); f.addColorStop(0, '#3a423d'); f.addColorStop(0.45, '#121614'); f.addColorStop(1, '#262c29');
  ring(100 + S.rim / 2, S.rim, f);
  const shine = g.createLinearGradient(cx - r * 0.8, cy - r, cx + r * 0.6, cy + r);
  shine.addColorStop(0, 'rgba(255,255,255,.75)'); shine.addColorStop(0.26, 'rgba(255,255,255,.08)'); shine.addColorStop(0.7, 'rgba(255,255,255,0)'); shine.addColorStop(0.9, S.tint); shine.addColorStop(1, 'rgba(255,255,255,.1)');
  g.globalAlpha = 0.6; ring(99.7, 0.55, shine); g.globalAlpha = 0.28; ring(101 + S.rim, 0.5, shine); g.globalAlpha = 1;
  return R;
}
