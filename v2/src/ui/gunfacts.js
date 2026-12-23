// Prism Tag v2 - what the shop says about a blaster (SPEC 14.12). Pure: every number is worked out from a WEAPONS-shaped
// object (use gunAt(id, mk), so upgrades count). d and v always mean "better for the player", also where less is more.
import { RULES, WEAPONS, WEAPON_IDS, zoneMul } from '../core/const.js';
import { falloffMul } from '../core/util.js';

export const DOWN_AT = [5, 15, 30];
const BACK = 2;                       // a swing from behind counts twice (SPEC 14.5)
const n1 = (v) => String(Math.round(v * 10) / 10);
const need = (hit) => Math.ceil(RULES.hp / hit - 1e-9);

/** Trigger pulls that all land on `zone` until someone with full health and no shield is down. 0 = it does not reach.
 *  A shotgun counts as if every pellet lands; a burst counts its shots one by one. */
export function downs(w, zone, dist) {
  return dist > w.range ? 0 : need(w.dmg * w.pellets * zoneMul(w, zone) * falloffMul(dist, w.falloff, w.range));
}
/** { cols, rows: [{ k, v: [n] }] } */
export function downsTable(w) {
  if (w.melee) return { cols: ['In front', 'From behind'], rows: [['Quick swing', w.dmg], ['Heavy swing', w.heavy.dmg]].map(([k, d]) => ({ k, v: [need(d), need(d * BACK)] })) };
  return { cols: DOWN_AT.map((m) => m + ' m'), rows: [['Body', 'body'], ['Head', 'head']].map(([k, z]) => ({ k, v: DOWN_AT.map((m) => downs(w, z, m)) })) };
}

const perSec = (w) => (w.burst || 1) / w.gap;
/** Degrees the aim climbs in a second of firing. */
const climb = (w) => w.kick[0] * (w.spray ? w.spray.up : 1) * perSec(w);
// k: label, n: the number, more: a bigger number is better, t: how it is written, pow: how strongly the bar is stretched
const FACTS = [
  { k: 'Damage', n: (w) => w.dmg * w.pellets, more: true, pow: 0.62, t: (w) => (w.pellets > 1 ? n1(w.dmg) + ' × ' + w.pellets : n1(w.dmg)) },
  { k: 'Rate of fire', n: (w) => perSec(w) * 60, more: true, pow: 0.62, t: (w) => Math.round(perSec(w) * 60) + ' a min' },
  { k: 'Range', n: (w) => w.range, more: true, pow: 0.62, t: (w) => w.range + ' m' },
  { k: 'Control', n: climb, more: false, pow: 0.8, t: (w) => n1(climb(w)) + '° / s', gun: true },
  { k: 'Moving speed', n: (w) => w.move, more: true, pow: 2, t: (w) => Math.round(w.move * 100) + '%' },
  { k: 'Draw time', n: (w) => w.draw, more: false, pow: 0.8, t: (w) => w.draw.toFixed(2) + ' s' },
];
const has = (f, w) => !(f.gun && w.melee);
for (const f of FACTS) f.best = WEAPON_IDS.map((id) => WEAPONS[id]).filter((w) => has(f, w)).map(f.n).reduce((a, b) => (f.more ? Math.max(a, b) : Math.min(a, b)));
/** [{ k, t: the real number, v: 0..1 length of the bar }] */
export function facts(w) {
  return FACTS.filter((f) => has(f, w)).map((f) => ({ k: f.k, t: f.t(w), v: Math.max(0.05, Math.min(1, Math.pow(f.more ? f.n(w) / f.best : f.best / f.n(w), f.pow))) }));
}
/** a against b: [{ k, d: 1 better | 0 the same | -1 worse, v: the bar of b }] for what both have. */
export function compare(a, b) {
  const vb = facts(b);
  return FACTS.filter((f) => has(f, a) && has(f, b)).map((f) => {
    const x = f.n(a), y = f.n(b), same = Math.abs(x - y) < 1e-6 * Math.max(1, Math.abs(y));
    return { k: f.k, d: same ? 0 : (x > y) === f.more ? 1 : -1, v: vb.find((r) => r.k === f.k).v };
  });
}

/** One to three short facts the bars do not show. */
export function traits(w) {
  if (w.melee) return ['Fire swings fast, Scope swings hard', 'Only for drones in the real world'];
  const out = [w.burst ? 'Three-shot burst' : w.auto ? 'Hold to keep firing' : w.pellets > 1 ? 'One wide blast a pull' : 'One shot a pull'];
  if (w.zooms) out.push('Scope with two steps'); else if (w.scope) out.push('Full scope');
  if (w.quiet) out.push('Quiet');
  if (w.bloom < 0) out.push('Steadier the longer it fires');
  return out;
}
