// Prism Tag - what may a mark say about somebody the camera shows (SPEC 13.10)? Who it is says nameOf in dress.js, one answer for marks, plate and shot. Here stand the rules for the mark alone: a name only where the game is sure of it (sure), for a wrong
// one is worse than none, and nobody has asked for the names beside the dot; under it the plate says a likely one as well; a colour only where it is known whose side they are on; and nothing at all on somebody who is out, for they have their own sign. It decides nothing: who is hit is Client.resolveVictim, who is out is stands.js.
import { G } from '../core/state.js';
import { OUT, nameOf } from './dress.js';
import { SURE } from './stands.js';

const MAYBE = 0.1;           // so likely is it that this is somebody who is out: a mark without a side, for it might be. From OUT on: no mark
/** What may stand on o, one of G.pose.others? -> out {who: their id, or null where that is not sure; side: 1 an opponent, -1 a team-mate, 0 not known, or none of us; like: a player of that side (its colour), or null;
 *  gone: it may well be somebody who is out, or there is nobody it could be}. The same object, nothing else is made. */
export function signOf(o, out) {
  out.who = out.like = null; out.side = 0; out.gone = false; const r = nameOf(o), p = r.who !== null ? G.players.get(r.who) || null : null;
  if (!r.folk) { out.gone = true; return out; }                       // nobody real plays with me: whoever walks by is none of us
  if (p && (r.sure || p.alive === false)) { out.who = p.id; out.like = p; out.side = p.foe ? 1 : -1; out.gone = p.alive === false; return out; }      // tagged, and the looks follow them on: it is still them
  if (r.out >= OUT) { out.gone = true; return out; } if (r.out > MAYBE) return out;
  if (r.foe && (!r.mate || r.clear > SURE)) { out.side = 1; out.like = r.foe; } else if (r.mate && (!r.foe || -r.clear > SURE)) { out.side = -1; out.like = r.mate; }
  return out;
}
