// Prism Tag - who stands there? (SPEC 13.20) The camera shows a person, not a name. While somebody in the match is out this decides whether it is
// them. There is one answer, and all go by it: the OUT sign (render/lock.js), the name under the dot and the tag (client.js, also of a shot that is judged late).
// Two things are known about everybody else in the match: where their phone says they are (GPS, my compass: matchOf in sights.js, the same sums that
// choose between two who are in), and where the camera last had them. Both are turned into the same thing, a logarithm that says how much more likely one is
// than another, and are added. "OUT" over somebody who is still in is worse than no mark, so whoever is out has to fit clearly better than everybody who is in.
import { G } from '../core/state.js';
import { spaceOf } from '../core/const.js';
import { DEG, angDiff, clamp } from '../core/util.js';
import { FLOOR, matchOf } from './sights.js';

const STILL = 0.2, WALK = 0.8, SHAKE = 0.15, HAND = 0.01;       // metres; metres a second; metres; radians: how far somebody who stands, and somebody who walks, is from where they were seen, and what a phone in the hand adds
const STAYS = 6, FORGET = 3, ELSE = 1 / 28;        // seconds: how long one stays where one stood; how long the memory is worth something; how many other people stand on a square metre round there
const MOST = 4;                                    // no memory is worth more than this
const spot = (m, s) => Math.exp(-0.5 * (m / s) ** 2) / (2 * Math.PI * s * s);
/** The camera had them `secs` ago, `away` metres from me, and whoever it shows now stands `moved` metres beside that place: how much more likely is it them than somebody else?
 *  same: it has not lost them since (box.id); other: it says that this is another person. */
export function heldOf(secs, moved, away, same, other) {
  if (same) return MOST;
  const stay = 0.6 * Math.exp(-secs / STAYS), doubt = ELSE * (1 - Math.exp(-secs / FORGET)), hand = HAND * away;
  const l = Math.log((stay * spot(moved, Math.hypot(STILL, hand)) + (1 - stay) * spot(moved, Math.hypot(SHAKE + WALK * secs, hand)) + doubt) / ELSE);
  return clamp(other ? Math.min(l, -2) : l, -MOST, MOST);
}
/** Metres between two directions (degrees) at this distance. */
export const apart = (a, b, away) => 2 * Math.sin(Math.min(90, Math.abs(angDiff(a, b)) / 2) * DEG) * away;

/** From which difference on it is said: this is the one who is out; and, the other way, this is somebody who is in. Between the two nobody knows. */
export const SURE = 1.6, IN = 0.8;
const ASTRAY = 12;                                 // a phone may be wrong by more than it says, but whom it puts this badly beside the place (misfit) is only there if the camera remembers them there
const LONG = 3, MEANT = 1.5, MEANT_N = 4;          // refused(): seconds out, seconds of shooting, shots
const GUESS = 1.8, KEPT = 4;                       // ... and when their name was only a guess: seconds out (half of it where it could be two others or more), then the first shot is enough; and seconds until nobody is said to be out there any more, shot at or not

const S = { seen: new Map(), box: null, mark: 0, lead: 0, is: null, notId: null, notBox: 0, vainAt: -9, vainT: -9, vainN: 0 };      // seen: who the camera had, and where: id -> { yaw (degrees), away (m), t, box (its number, 0 = none), guess (how many others it could have been, Who.guess) }
const ME = { x: 0, z: 0, acc: 0 }, P = { x: 0, z: 0, acc: 0, yaw: 0 }, FIT = [0, 0];
const others = (p) => !(p.bot > 0) && !p.isMe && p.id !== G.meId && !p.away;
/** Who is out and who is in, as one number: when it changes, the same picture is judged anew. */
function roll() { let n = 1; for (const p of G.players.values()) if (others(p)) n = (n * 3 + (p.alive === false ? 2 : 1)) % 1000003; return n; }

export const Who = {
  /** The answer about the last sighting that was asked for: the id of somebody who is out and stands there, for sure; and of somebody who is out and may be it, when nothing tells. */
  out: null, maybe: null,

  /** A new match, or the end of one: nobody is remembered. */
  clear() { S.seen.clear(); S.box = null; S.notId = null; S.vainN = 0; Who.out = Who.maybe = null; },

  /** Who stands there? s: a sighting (G.pose.box or G.pose.found: m, away, part, id); yaw: in which direction, degrees; away: metres.
   *  -> 2: somebody who is out (Who.out); 1: more likely them than anybody who is in, but not for sure; 0: nothing speaks against somebody who is in. The same
   *  sighting gets the same answer until the next one, or until somebody goes out or comes back. once: it is another look than the one on the glass (a shot that is judged late). */
  ask(s, yaw, away, now, once = false) {
    const mark = roll();
    if (!once && s === S.box && mark === S.mark) return S.lead;
    const lead = weigh(s, yaw, away, now);
    if (once) S.box = null; else { S.box = s; S.mark = mark; S.lead = lead; if (S.is) Who.remember(S.is.id, s, yaw, away, now); }
    return lead;
  },
  /** What was known has changed: the same sighting is judged anew. */
  again() { S.box = null; },

  /** The camera has this person here, now. guess: what is known about their name (left out: what the phones say now, or, for somebody who is out, what they said before that). */
  remember(id, s, yaw, away, now, guess) {
    let m = S.seen.get(id); if (!m) S.seen.set(id, m = { yaw: 0, away: 0, t: -99, box: 0, guess: 0 });
    const p = G.players.get(id); if (guess !== undefined) m.guess = guess; else if (p && p.alive !== false) m.guess = Who.guess(id, s, yaw, away);
    for (const q of S.seen.values()) if (q !== m && q.box > 0 && q.box === s.id) { q.box = 0; q.t = -99; }      // it was somebody else all the time
    m.yaw = yaw; m.away = away; m.t = now; m.box = s.id > 0 ? s.id : 0;
  },

  /** How many others who are in could it be as well, by GPS, my compass and the size in the picture? 0: it is them. More: their name is a guess, and what follows from it is no more than that. */
  guess(id, s, yaw, away) {
    const me = whereIAm(), h = aimed(yaw), size = s.m > 0 ? s.m : away, part = s.m > 0 ? Number(s.part) || 0 : 0, it = G.players.get(id); if (!it) return 0;
    fitOf(it, me, h, size, part); const top = FIT[0]; let n = 0;
    for (const p of G.players.values()) if (p !== it && others(p) && p.alive !== false) { fitOf(p, me, h, size, part); if (top - FIT[0] < SURE) n++; }
    return n;
  },

  /** Can somebody `away` metres from me be them? Not when the camera had them at quite another distance a moment ago: that is a passer-by, or something far away that looks like one. */
  near(id, away, now) {
    const m = S.seen.get(id), secs = m ? now - m.t : 99; if (secs > FORGET) return true;
    return Math.max(away, m.away) <= 1.7 * Math.min(away, m.away) || Math.abs(away - m.away) <= 1.5 + 3 * Math.max(0, secs);
  },

  /** A shot at somebody who is out, or most likely is, is about to be given to nobody. Whoever goes on shooting at them a while after the tag means somebody who is in, and has been
   *  told the wrong name: then this one is not them, whatever the camera remembers and GPS says (-> true). Where the name was only a guess one shot says so. id: the one who is out. */
  refused(id, s, now) {
    const p = G.players.get(id), m = S.seen.get(id); if (!p) return false;
    if (now - S.vainT > 1) { S.vainAt = now; S.vainN = 0; }
    S.vainT = now; S.vainN++;
    const long = now - p.diedAt; if (!(m && m.guess > 0 && long >= (m.guess > 1 ? GUESS / 2 : GUESS)) && (S.vainN < MEANT_N || now - S.vainAt < MEANT || long < LONG)) return false;
    S.seen.delete(id); S.notId = id; S.notBox = s && s.id > 0 ? s.id : 0; S.box = null; Who.out = null; S.vainN = 0; S.vainAt = now; return true;
  },
  /** The one who most likely stands there and is out, sure or not (after ask). */
  gone: null,
  /** Tests. */
  state() { return S; },
};
const aimed = (yaw) => (G.pose.heading !== null && G.pose.heading !== undefined && G.pose.ok !== false ? yaw : null);
/** Where I am, by GPS; null: no fix. */
function whereIAm() { const pose = G.pose, fix = !pose.anchor && pose.fix ? pose.fix : null; if (!fix) return null; ME.x = G.self.x; ME.z = G.self.z; ME.acc = Number(fix.acc) || Number(pose.acc) || 20; return ME; }
/** How well do the phones and the size in the picture fit this one -> FIT (matchOf). */
function fitOf(p, me, h, size, part) { P.x = p.rx !== undefined ? p.rx : p.x; P.z = p.rz !== undefined ? p.rz : p.z; P.acc = p.acc; P.yaw = p.ryaw; matchOf(me, h, P, size, part, FIT, FLOOR[spaceOf(G.set).id] || 0); }
/** Everybody else in the match is asked for, team-mates too: how much better does somebody who is out fit than everybody who is in? */
function weigh(s, yaw, away, now) {
  Who.out = Who.maybe = Who.gone = S.is = null;
  const me = whereIAm(), h = aimed(yaw);
  const size = s.m > 0 ? s.m : away, part = s.m > 0 ? Number(s.part) || 0 : 0;
  let gone = null, top = -Infinity, sure = false, is = null, best = -Infinity, next = -Infinity;
  for (const p of G.players.values()) {
    if (!others(p) || (p.alive === false && p.id === S.notId && S.notBox > 0 && S.notBox === s.id)) continue;
    fitOf(p, me, h, size, part);
    const m = S.seen.get(p.id), secs = m ? now - m.t : 99; let l = FIT[0], held = 0;
    if (secs < 60) { const near = Math.min(away, m.away); held = heldOf(Math.max(0, secs), apart(yaw, m.yaw, near), near, m.box > 0 && m.box === s.id, m.box > 0 && s.id > 0 && m.box !== s.id && secs < 0.5); if (m.guess > 0 && p.alive === false && now - p.diedAt > KEPT) held = Math.min(held, 0); l += held; }
    if (p.alive === false) { if (l > top) { top = l; gone = p; sure = FIT[1] <= ASTRAY || held > SURE; } } else if (l > best) { next = best; best = l; is = p; } else if (l > next) next = l;
  }
  if (!gone) return 0;
  const lead = top - best; Who.gone = gone.id;
  if (lead > SURE && sure) { Who.out = gone.id; return 2; }
  if (lead > -IN) Who.maybe = gone.id; else if (best - next > SURE) S.is = is;
  return lead > IN ? 1 : 0;
}
