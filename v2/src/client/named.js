// Prism Tag - whose name may stand on somebody the camera shows beside the dot, or before the lock has them (SPEC 13.10)? Only one the game is sure of: a wrong name is worse than none.
// It goes by what everybody else goes by: the phones, the size in the picture, the colour of their top, all of the people in the picture together (sights.js), and whom I have had in my
// sights and by which number (stands.js). It decides nothing: who is hit is Client.resolveVictim, who is out is stands.js.
import { G } from '../core/state.js';
import { spaceOf } from '../core/const.js';
import { angDiff } from '../core/util.js';
import { FLOOR, MISFIT, matchOf, together } from './sights.js';
import { SURE, Who, apart, dyeOf, heldOf } from './stands.js';

const FIT = [0, 0], ME = { x: 0, z: 0, acc: 0 }, NEXT = [], LIST = [], LISTS = [LIST], ALL = Array.from({ length: 12 }, () => ({ p: null, x: 0, z: 0, acc: 0, yaw: 0, top: -1, all: 0, l: 0 }));
const CLEAR = 0.8;                       // so much better than the next one must a name fit, as on the plate of the lock (client.js); measured with GPS 5 m wrong and two to five friends, less than one such name in a hundred was wrong
const OUT = 0.25, MAYBE = 0.1;           // so likely is it that this is somebody who is out: no mark; and a mark without a side, for it might be
const MEMORY = 60, SAME_TIME = 0.4;      // seconds: how long the place where somebody was seen says anything; two looks so close together show the same moment
/** Who else is in the picture? The two nearest to them -> NEXT. */
function beside(o) {
  let a = null, b = null, da = Infinity, db = Infinity;
  for (const q of G.pose.others) if (q !== o && q.miss === 0 && Math.abs(o.at - q.at) < SAME_TIME && q.away > 0) { const d = Math.abs(angDiff(q.yaw, o.yaw)); if (d < da) { b = a; db = da; a = q; da = d; } else if (d < db) { b = q; db = d; } }
  NEXT.length = 0; if (a) NEXT.push(a); if (b) NEXT.push(b); return NEXT;
}
/** What is known of them from before: I have had them in my sights. A name that was a guess then is worth nothing here, neither for them nor against anybody else: measured, such names were wrong up to six times in
 *  ten. Only for somebody who is out it still counts, as a hint that it may be them, and never that it is not. */
function before(p, o) {
  const s = Who.state(), a = s.seen.get(p.id), m = s.side.get(p.id), hint = !!m && m.any > 0;
  if (a && a.box > 0 && a.box === o.id && !(a.any > 0)) return heldOf(0, 0, o.away, true, false);
  const secs = m && (!hint || p.alive === false) ? Math.max(0, o.at - m.t) : Infinity; if (!(secs < MEMORY)) return 0;
  const near = Math.min(o.away, m.away), same = m.box > 0 && m.box === o.id, l = heldOf(secs, apart(o.yaw, m.yaw, near), near, same, m.box > 0 && o.id > 0 && !same && (m.here || secs < 0.5));
  return hint ? Math.max(0, l) : l;
}
/** Who is o, one of G.pose.others? -> out {who: their id, or null where that is not sure; side: 1 an opponent, -1 a team-mate, 0 not known; like: a player of that side (its colour), or null;
 *  sure: how much better this name fits than the next one; gone: it may well be somebody who is out, or there is nobody it could be}. The same object, nothing else is made. */
export function nameOf(o, out) {
  out.who = out.like = null; out.side = 0; out.sure = 0; out.gone = false; LIST.length = 0;
  const pose = G.pose, fix = !pose.anchor && pose.fix ? pose.fix : null, h = pose.ok !== false && pose.heading !== null && pose.heading !== undefined ? o.yaw : null, floor = FLOOR[spaceOf(G.set).id] || 0;
  for (const p of G.players.values()) if (!(p.bot > 0) && !p.isMe && p.id !== G.meId && !p.away && LIST.length < ALL.length) {
    const q = ALL[LIST.length]; q.p = p; q.x = p.rx !== undefined ? p.rx : p.x; q.z = p.rz !== undefined ? p.rz : p.z; q.acc = p.acc; q.yaw = p.ryaw; q.top = p.top; LIST.push(q);
  }
  if (!LIST.length) { out.gone = true; return out; }      // nobody real plays with me: whoever walks by is none of us
  if (fix) { ME.x = G.self.x; ME.z = G.self.z; ME.acc = Number(fix.acc) || 20; }
  const me = fix ? ME : null, dye = dyeOf(o.id), size = o.m > 0 ? o.m : o.away, part = o.m > 0 ? Number(o.part) || 0 : 0, all = !!me && h !== null && beside(o).length > 0;
  if (all) together(me, h, size, part, NEXT, LISTS, floor, dye);
  let best = null, top = -Infinity, next = -Infinity, fits = false, gone = 0, every = 0, foe = null, foeTop = -Infinity, mate = null, mateTop = -Infinity, foes = 0, mates = 0;
  for (const q of LIST) {
    const p = q.p; matchOf(me, h, q, size, part, FIT, floor, dye); const held = before(p, o), l = (all ? q.all : FIT[0]) + held, ok = FIT[1] <= MISFIT || held > SURE; q.l = l;
    if (l > top) { next = top; top = l; best = p; fits = ok; } else if (l > next) next = l;
    if (p.foe) { foes++; if (ok && l > foeTop) { foeTop = l; foe = p; } } else { mates++; if (ok && l > mateTop) { mateTop = l; mate = p; } }
  }
  for (const q of LIST) { const e = Math.exp(q.l - top); every += e; if (q.p.alive === false) gone += e; }
  const out1 = gone / every; out.sure = top; out.gone = out1 >= OUT; if (out.gone) return out;
  if (out1 > MAYBE) { /* they might be out: nobody's colour */ } else if (foe && (!mates || foeTop - mateTop > SURE)) { out.side = 1; out.like = foe; } else if (mate && (!foes || mateTop - foeTop > SURE)) { out.side = -1; out.like = mate; }
  if (best && best.alive !== false && (LIST.length === 1 || (fits && top - next > CLEAR))) { out.who = best.id; out.like = best; out.side = best.foe ? 1 : -1; }
  return out;
}
