// Prism Tag v2 - who hits me (SPEC 13.18): where the red arc stands on the glass, and how much of each edge glows. Sums only, drawn by hud.js and hud.css.
import { DEG, clamp } from '../core/util.js';

const HIGH = 0.47, WIDE = 0.3;                 // shares of the stage: the ring of the arcs is a flat one, so whoever shoots from the front has his over the plate of a friend who stands close, and nobody's head lies under one
const SIDE = 38, FOOT = 40;                    // px: on the side of the weapon, behind me: along the rim of the glass, outside the fire button
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** rot: degrees to the right of where I look (-180..180) -> [x, y, rim] px from the middle of a stage w x h; rim: how much of a cut-out at the side of the phone it has to keep clear of (-1..1, its side). o: lefty (the weapon is on the left); scoped: a circle inside the scope's rim; low: a circle
 *  further in, something else lies along the top (a boss's bar, the full screen). */
export function arcAt(rot, w, h, o, out) {
  const a = rot * DEG, s = Math.sin(a), c = Math.cos(a);
  if (o.scoped || o.low) { const r = (o.scoped ? 0.42 : 0.33) * h; out[0] = s * r; out[1] = -c * r; out[2] = 0; return out; }
  const side = o.lefty ? -rot : rot, t = side > 0 ? smooth(56, 92, side) : 0, p = Math.abs(s), q = Math.abs(c), k = Math.max(p, q), m = Math.cbrt(p * p * p + q * q * q), x = WIDE * w / m, y = HIGH * h / m;
  out[0] = s * (x + t * ((w / 2 - SIDE) / k - x)); out[1] = -c * (y + t * ((h / 2 - FOOT) / k - y)); out[2] = t * s / k; return out;
}

const STRONG = 0.8, SPLIT = 1.1, NOWHERE = 0.5;    // how strong the red is at the rim; between two edges each has a little more than its share; and when nobody knows from where
/** ... -> how red each edge is (0 to 1), and how deep the red reaches (shares of the stage height). rot null: nobody knows, a thin one all round. */
export function edges(rot, out) {
  if (rot === null) { out.top = out.right = out.bottom = out.left = NOWHERE; out.deep = 0.06; return out; }
  const c = Math.cos(rot * DEG) * SPLIT, s = Math.sin(rot * DEG) * SPLIT, of = (v) => STRONG * clamp(v, 0, 1); out.top = of(c); out.bottom = of(-c); out.right = of(s); out.left = of(-s); out.deep = 0.115; return out;
}
