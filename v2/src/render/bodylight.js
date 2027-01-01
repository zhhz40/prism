// Prism Tag - the light round a real person in the camera picture (SPEC 13.20): a hit, out, back in.
// Nothing is ever drawn on the person that could be taken for a wound: it is light in the shape of somebody standing, and a quiet
// striped cover while they are out. Actors draws it (quad mode 7) where Lock.body says they are. Here are the sums and the shader's shape.
// No strobe: hits that come faster than PULSE keep the light on instead of starting it again (at most three flashes a second).
import { CALM } from '../core/calm.js';

const PULSE = 0.36;                 // seconds from one flash to the next at the least
const FADE = 8, HOLD = 0.2;         // how fast a flash goes (per second); for how long after another hit it waits instead
const LEFT = 0.4, SINK = 3.7;         // a drawn figure (`drawn`) that is hit again and again: its light sinks to this much of the first (per second), so what one sees is a man and no white shape
const SOFT = 0.4;                    // the first beat: this much of a hit's light, until the host has said what became of the shot
const FALL = 0.5, RISE = 0.4;       // seconds: the light runs down them when they go out, and up again when they are back
const EDGE = 0.3;                   // seconds until the edge of somebody who is just back in stands
const SLOW = 0.3, WEAK = CALM.light * 1.2;      // reduce motion: everything comes and goes in this time, and this much of it

export const newLight = () => ({ hitAt: -9, lastAt: -9, softAt: -9, upAt: -9, soft: false, k: 0, fresh: false, v: 0, veil: 0, edge: 0, at: -9, outAt: -9, backAt: -9, out: false });

/** They were hit. k: how strong, 0..1. After a first beat its light is still there: this goes on from it, and the two are one flash. */
export function struck(L, now, k) {
  if (now - L.hitAt >= PULSE && (L.soft || now - L.upAt >= PULSE)) { L.hitAt = L.upAt = now; L.k = k; L.fresh = true; L.soft = false; }
  L.lastAt = now;
}
/** The first beat: my shot is at them, and nobody has said yet what became of it. A soft light at once. It waits PULSE for the whole one and then goes; while it stands another shot only keeps it. */
export function touched(L, now) {
  if (now - L.upAt >= PULSE && L.v < SOFT) { L.upAt = now; L.fresh = L.soft = true; }
  L.softAt = now;
}
export function wentOut(L, now) { L.out = true; L.outAt = now; }
export function cameBack(L, now) { if (L.out) { L.out = false; L.backAt = now; } }

const ease = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
/** The light now, once a frame -> out: hit 0..1, grow 0..1 (how far the ring has opened), veil 0..1 (the cover of somebody who is out),
 *  sweep 1..0 (what of them, from the feet up, the running light has not left yet), edge 0..1 (guard: just back in, nobody can hurt them: a thin line that stands still).
 *  drawn: a figure of the game, not a real person. */
export function lightNow(L, now, calm, out, drawn, guard = false) {
  const dt = Math.min(0.1, Math.max(0, now - L.at)), t = now - L.hitAt, u = now - L.lastAt, d = now - L.outAt, b = now - L.backAt;
  L.at = now; out.sweep = out.grow = 0; out.edge = L.edge = guard ? Math.min(1, L.edge + dt / EDGE) : 0;
  if (calm) {
    L.v = ease(Math.min(L.v, WEAK), Math.max(u < 0.5 ? WEAK * L.k : 0, now - L.softAt < 0.5 ? WEAK * SOFT : 0), dt / SLOW * WEAK); L.fresh = false;
    L.veil = ease(L.veil, L.out ? 1 : 0, dt / SLOW);
    out.hit = L.v; out.veil = L.veil;
    return out;
  }
  const held = L.lastAt > L.hitAt && u < HOLD, low = now - L.softAt < PULSE ? Math.min(L.v, 0.9 * SOFT) : 0;
  if (L.fresh) { L.fresh = false; L.v = Math.max(L.v, L.soft ? SOFT : L.k); } else if (held && drawn) L.v = Math.max(Math.min(L.v, LEFT * L.k), L.v * Math.exp(-SINK * dt)); else L.v = Math.max(low, L.v * Math.exp(-(held ? 0.1 : 1) * FADE * dt));
  if (L.v < 0.004) L.v = 0; else out.grow = L.soft ? 0 : 1 - Math.exp(-9 * Math.max(0, t));
  out.hit = L.v; out.veil = 0;
  if (L.out) { out.veil = Math.min(1, d / 0.12); out.sweep = d < 0.06 ? 1 : Math.max(0, 1 - (d - 0.06) / FALL); }
  else if (b < RISE) { out.veil = 1; out.sweep = Math.min(1, b / RISE); }
  L.veil = out.veil;
  return out;
}

/** GLSL: how far p is outside somebody who stands there (their height = 1, feet at 0; below 0 = inside). A head and one plain rounded body:
 *  no arms, no legs. Nobody stands exactly like a drawn figure, and a drawn outline of a person lying over a friend says the wrong thing. */
export const PERSON_GLSL = `
float smin( float a, float b, float k ) { float h = clamp( 0.5 + 0.5 * ( b - a ) / k, 0.0, 1.0 ); return mix( b, a, h ) - k * h * ( 1.0 - h ); }
float person( vec2 p ) {
  p.x = abs( p.x );
  vec2 q = vec2( p.x - mix( 0.075, 0.125, smoothstep( 0.0, 0.7, p.y ) ), abs( p.y - 0.42 ) - 0.345 );
  float body = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - 0.05;
  return smin( length( ( p - vec2( 0.0, 0.925 ) ) * vec2( 1.15, 1.0 ) ) - 0.072, body, 0.06 );
}`;
