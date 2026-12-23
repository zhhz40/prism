// Prism Tag v2 - crosshairs (SPEC 14.7). Pure: what a crosshair is, what to draw for it, and the short code friends
// swap. The HUD draws `marks()` in the middle of the screen, Settings draws the same marks in its preview.

/** The owner's crosshair stays the default: a white dot with a blackish shadow. */
export const CROSS_DEFAULT = { style: 'dot', color: 0, size: 5, gap: 4, thick: 2, outline: true, alpha: 10, move: false };
export const CROSS_STYLES = [['dot', 'Dot'], ['cross', 'Cross'], ['crossdot', 'Cross and dot'], ['tee', 'T'], ['circle', 'Ring'], ['circledot', 'Ring and dot'], ['chevron', 'Chevron']];
export const CROSS_COLORS = [['#ffffff', 'White'], ['#5dff7a', 'Green'], ['#4df0ff', 'Cyan'], ['#ffe14d', 'Yellow'], ['#ff7ae0', 'Pink'], ['#ff9a3d', 'Orange'], ['#ff5252', 'Red'], ['#16181a', 'Black']];
/** [lowest, highest] of each number. size: length of a line / radius; gap: from the centre; thick: line width (px at 390 px stage height); alpha: tenths. */
export const CROSS_RANGE = { size: [2, 14], gap: [0, 12], thick: [1, 5], alpha: [3, 10] };

const STYLE_IDS = CROSS_STYLES.map((s) => s[0]);
const whole = (v, lo, hi, d) => (typeof v === 'number' && v === v ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
/** Any saved or received value brought to a valid crosshair. */
export function cleanCross(c) {
  const o = c && typeof c === 'object' ? c : {}, D = CROSS_DEFAULT, R = CROSS_RANGE;
  return {
    style: STYLE_IDS.includes(o.style) ? o.style : D.style, color: whole(o.color, 0, CROSS_COLORS.length - 1, D.color),
    size: whole(o.size, R.size[0], R.size[1], D.size), gap: whole(o.gap, R.gap[0], R.gap[1], D.gap), thick: whole(o.thick, R.thick[0], R.thick[1], D.thick),
    outline: o.outline === undefined ? D.outline : !!o.outline, alpha: whole(o.alpha, R.alpha[0], R.alpha[1], D.alpha), move: !!o.move,
  };
}
/** What to draw, centred on 0,0 (px, y down). open = extra px the lines stand off for the spread (0 unless `move`).
 *  Each mark: { k: 'rect', x, y, w, h } | { k: 'dot', r } | { k: 'ring', r, t } | { k: 'line', pts: [[x, y], ...], t }. */
export function marks(cross, open = 0) {
  const c = cleanCross(cross), t = c.thick, L = c.size, g = c.gap + (c.move ? Math.max(0, open) : 0), h = t / 2, out = [];
  const st = c.style;
  if (st === 'cross' || st === 'crossdot' || st === 'tee') {
    if (st !== 'tee') out.push({ k: 'rect', x: -h, y: -g - L, w: t, h: L });
    out.push({ k: 'rect', x: g, y: -h, w: L, h: t }, { k: 'rect', x: -h, y: g, w: t, h: L }, { k: 'rect', x: -g - L, y: -h, w: L, h: t });
  }
  if (st === 'circle' || st === 'circledot') out.push({ k: 'ring', r: L + g, t });
  if (st === 'chevron') out.push({ k: 'line', pts: [[-L, L + g * 0.5], [0, g * 0.5], [L, L + g * 0.5]], t });
  if (st === 'dot') out.push({ k: 'dot', r: Math.max(1.5, L * 0.7) });
  if (st === 'crossdot' || st === 'circledot') out.push({ k: 'dot', r: Math.max(1, t * 0.75) });
  return out;
}

const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';      // no 0/O, 1/I: codes are read aloud
/** Short code of a crosshair, for sharing: "PX-" and six characters (30 bits: 26 of data, 4 of check). */
export function crossCode(cross) {
  const c = cleanCross(cross), R = CROSS_RANGE;
  let n = STYLE_IDS.indexOf(c.style);
  n = n * 8 + c.color; n = n * 16 + (c.size - R.size[0]); n = n * 16 + (c.gap - R.gap[0]); n = n * 8 + (c.thick - R.thick[0]); n = n * 16 + (c.alpha - R.alpha[0]);
  n = n * 2 + (c.outline ? 1 : 0); n = n * 2 + (c.move ? 1 : 0);
  let v = n * 16 + sum(n), s = '';
  for (let i = 0; i < 6; i++) { s = A[v % 32] + s; v = Math.floor(v / 32); }
  return 'PX-' + s;
}
const sum = (n) => { let a = 5; for (let v = n; v > 0; v = Math.floor(v / 16)) a = (a * 7 + (v % 16)) % 16; return a; };
/** The crosshair a code stands for, or null when it is not one. Forgives spaces, lower case and a missing "PX-". */
export function crossFrom(code) {
  const s = String(code == null ? '' : code).toUpperCase().replace(/[\s-]/g, '').replace(/^PX/, '');
  if (s.length !== 6) return null;
  let v = 0;
  for (const ch of s) { const i = A.indexOf(ch); if (i < 0) return null; v = v * 32 + i; }
  let n = Math.floor(v / 16); if (sum(n) !== v % 16) return null;
  const take = (k) => { const r = n % k; n = Math.floor(n / k); return r; }, R = CROSS_RANGE;
  const move = take(2) === 1, outline = take(2) === 1, alpha = take(16) + R.alpha[0], thick = take(8) + R.thick[0], gap = take(16) + R.gap[0], size = take(16) + R.size[0], color = take(8), style = STYLE_IDS[n];
  const c = { style, color, size, gap, thick, outline, alpha, move }, ok = cleanCross(c);
  return Object.keys(ok).every((k) => ok[k] === c[k]) ? ok : null;
}
