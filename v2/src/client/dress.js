// Prism Tag - the clothes in a match (SPEC 11.2.1): what the looks have read (outfit.js) meets what the phones say. At every look, for everybody in it: how well does each of us fit, by compass, GPS and size? That is
// added up for the outfit they wear; and out of everything together comes the one answer to "who is this?" (nameOf), for marks, plate and shot. The clothes learn from compass and GPS alone: a tie of two phones comes in once, in nameOf, so that nothing counts twice.
import { G } from '../core/state.js';
import { spaceOf } from '../core/const.js';
import { DEG, angDiff, located } from '../core/util.js';
import { FLOOR, MISFIT, matchOf, points, together } from './sights.js';
import { Cloth, SEATS } from './outfit.js';
import { Ties } from './ties.js';
import { SURE, Who, apart, heldOf } from './stands.js';

const TAU = 1.5;              // seconds of looking at somebody that count as one answer of the phones: what a compass says now and a moment later is the same mistake
/** How likely is it that they aim at me (sights.js facing)? Tried on whole matches of 3 to 8 friends played in numbers: an opponent every third moment; whoever has just hit me most likely still does, whoever hit somebody else does not. */
const AIMS = 0.35, AIMS_MATE = 0.05, AIMED = 3;      // AIMED: seconds a hit tells where they aim
export function aimsAt(v, now) { const a = v.foe && v.alive !== false ? AIMS : AIMS_MATE, d = now - v._hitAt; return d < AIMED && v.alive !== false ? a + ((v._hitMe ? 0.9 : 0.1) - a) * Math.exp(-d / 2) : a; }
const FACES = 50, FACES_KNOWN = 30;      // degrees: their phone points my way; ... of somebody a roll call has shown: he hardly wears another jacket now, and two compasses are seldom wrong by more
const ME = { x: 0, z: 0, acc: 20 }, P = { x: 0, z: 0, acc: null, yaw: NaN, aims: -1, top: -1 }, FIT = [0, 0], FACE = new Float64Array(SEATS), PLACE = new Float64Array(SEATS), PLAIN = new Float64Array(SEATS), US = new Set();
let last = -99;
const friend = (p) => !p.isMe && !(p.bot > 0) && !p.away;
/** A new look has come: what does it say? Every frame; it costs something only then. */
export function dress(now) {
  const pose = G.pose, list = pose.others; if (!list || !list.length || !pose.ok) return; let at = last; for (const o of list) if (o.miss === 0 && o.at > at) at = o.at; if (now < last) last = -99; if (at === last) return;
  US.clear(); for (const p of G.players.values()) if (friend(p)) US.add(p.id); Cloth.folk(US);
  const fix = !pose.anchor && pose.fix && G.set.hit !== 'cam' ? pose.fix : null, me = fix ? ME : null, north = pose.heading !== null && pose.heading !== undefined, floor = FLOOR[spaceOf(G.set).id] || 0; if (me) { ME.x = G.self.x; ME.z = G.self.z; ME.acc = Number(fix.acc) || Number(pose.acc) || 20; }
  for (const o of list) {
    if (o.miss || o.at <= last || !(o.away > 0)) continue; const size = o.m > 0 ? o.m : o.away, part = o.m > 0 ? o.part || 0 : 0;
    FACE.fill(0); PLACE.fill(0); PLAIN.fill(0);
    if (north) for (const p of G.players.values()) if (friend(p)) {
      const s = Cloth.ids.indexOf(p.id); if (s < 0) continue; put(p, NaN); matchOf(me, o.yaw, P, size, part, FIT, floor); PLACE[s] = FIT[0]; const miss = me && located(P) ? Math.max(-1.5, 0.5 - 0.5 * FIT[1]) : 0;
      P.yaw = p.ryaw; P.aims = aimsAt(p, G.now); FACE[s] = points(P, o.yaw); PLAIN[s] = FACE[s] + miss; if (Cloth.well(s) && (!Cloth.wearer(o.id, s) || Cloth.off(o.id, s) < Infinity) && elsewhere(p, s, o)) PLAIN[s] = Math.min(0, PLAIN[s]) - 0.3;      // he is known by his clothes, and stands over there in the same look: wherever his phone points, this is not him
    }
    Cloth.stands(o.id, Math.sin(o.yaw * DEG) * o.away, -Math.cos(o.yaw * DEG) * o.away, o.at); Cloth.tell(o.id, FACE, PLACE, PLAIN, TAU, o.at); o.dye = Cloth.of(o.id);
  }
  last = at;
}
const put = (p, yaw) => { P.x = p.rx !== undefined ? p.rx : p.x; P.z = p.rz !== undefined ? p.rz : p.z; P.acc = p.acc; P.yaw = yaw; P.top = Cloth.ids.indexOf(p.id); };
/* One answer to "who is this?", for everybody in the picture: the mark round them (named.js), the plate of the lock and the shot (client.js) all go by it, so nobody has two names, and nobody's name stands on two people. Everything that is known is added up once for
 * every one of us, whoever is out too: compass, GPS and size, a tie of two phones, the clothes, where the others in the picture stand, and whom I have had in my sights. It is asked again when a look has something new to say, or somebody goes out or comes back. */
const LEAD = 0.8, MORE = 0.3, CALLED = 0.6, LET_GO = 0.4;      // logarithms: so much better than the next one must a name fit before it is said; for every friend more than two where no phone says its place; after a roll call; and a name that stands goes when another one fits better by this, though not clearly enough to be said
const MEMORY = 60, SAME_TIME = 0.4, BOTH = 2.5;      // seconds: how long the place where somebody was seen says anything; two looks so close together show the same moment; and so long ago at most was somebody seen who stands over there while the looks have already been following this one: the whole picture is looked at only about once a second
/** So likely is it that this is somebody who is out that nobody else's name is put there. */
export const OUT = 0.25;
const ALL = Array.from({ length: 12 }, () => ({ p: null, x: 0, z: 0, acc: 0, yaw: 0, top: -1, tie: null, aims: -1, all: 0, l: 0, ok: false })), LIST = [], LISTS = [LIST], NEXT = [];
const answer = () => ({ id: 0, at: -99, sum: 0, who: null, sure: false, fit: 0, lead: 0, out: 0, folk: 0, foe: null, mate: null, clear: 0, odd: false, all: false, n: 0, t0: 0, t: 0 });
const SAID = Array.from({ length: 10 }, answer);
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
/** Who is o, one of G.pose.others? -> { who: the id whose name may be said, or null; sure: also on a mark beside the dot, where nobody has asked for it: a roll call has shown him, or the phones alone say the same; fit: how well the best name fits, lead: how much better than the next one (logarithms); out: how likely it is somebody who is out, 0 to 1; folk: how many it could be;
 *  foe, mate: the likeliest opponent and team-mate it can be, or null, and clear: how much likelier the opponent is than the team-mate; odd: it is none of us, and all: for everybody who is in is seen somewhere else }. The same object as long as the looks follow the same person. */
export function nameOf(o) {
  let r = null, old = SAID[0]; for (const a of SAID) { if (a.id === o.id) r = a; if (a.at < old.at) old = a; } const sum = Who.roll();
  if (r && r.at === o.at && r.sum === sum) return r; if (!r) { r = old; r.who = null; r.sure = r.odd = r.all = false; r.n = 0; } const held = r.who, kept = r.who !== null ? G.players.get(r.who) || null : null; r.id = o.id; r.at = o.at; r.sum = sum; LIST.length = 0;
  const pose = G.pose, cam = G.set.hit === 'cam', fix = !pose.anchor && pose.fix && !cam ? pose.fix : null, h = pose.ok !== false && pose.heading !== null && pose.heading !== undefined ? o.yaw : null, floor = FLOOR[spaceOf(G.set).id] || 0;
  const not = Who.state(); for (const p of G.players.values()) if (friend(p) && p.id !== G.meId && LIST.length < ALL.length && !(p.alive === false && p.id === not.notId && not.notBox > 0 && not.notBox === o.id)) {
    const q = ALL[LIST.length]; q.p = p; q.x = p.rx !== undefined ? p.rx : p.x; q.z = p.rz !== undefined ? p.rz : p.z; q.acc = p.acc; q.yaw = p.ryaw; q.top = Cloth.ids.indexOf(p.id); q.tie = Ties.of(p, G.now, o.yaw); q.aims = cam ? aimsAt(p, G.now) : -1; LIST.push(q);
  }
  r.folk = LIST.length; r.foe = r.mate = null; r.who = null; r.out = r.lead = r.clear = 0; r.fit = -99; o.odd = r.odd = LIST.length > 0 && none(o, r, kept); if (!LIST.length || r.odd) return r;
  if (fix) { ME.x = G.self.x; ME.z = G.self.z; ME.acc = Number(fix.acc) || Number(pose.acc) || 20; }
  const me = fix ? ME : null, dye = o.dye || null, size = o.m > 0 ? o.m : o.away, part = o.m > 0 ? Number(o.part) || 0 : 0, all = h !== null && beside(o).length > 0;
  if (all) together(me, h, size, part, NEXT, LISTS, floor, dye);
  let best = null, other = null, top = -Infinity, next = -Infinity, fits = false, gone = 0, every = 0, foe = -Infinity, mate = -Infinity, was = -Infinity;
  for (const q of LIST) {
    const p = q.p; matchOf(me, h, q, size, part, FIT, floor, dye); const held = before(p, o), l = (all ? q.all : FIT[0]) + held, ok = FIT[1] <= MISFIT || held > SURE; q.l = l; if (p === kept) was = l;
    if (l > top) { next = top; other = best; top = l; best = p; fits = ok; } else if (l > next) { next = l; other = p; }
    if (ok && p.foe && l > foe) { foe = l; r.foe = p; } if (ok && !p.foe && l > mate) { mate = l; r.mate = p; }
  }
  for (const q of LIST) { const e = Math.exp(q.l - top); every += e; if (q.p.alive === false) gone += e; }
  r.out = gone / every; r.fit = top; r.lead = top - next; r.clear = foe - mate;
  if (kept && kept.alive === false && was > -Infinity) r.who = kept.id;      // tagged under this name, and the looks follow them on: it is still them, wherever the phones put them now
  else if (best.alive !== false && (LIST.length === 1 || (fits && top - next > (Cloth.calls.size && !(other && Cloth.same(best.id, other.id)) ? CALLED : LEAD + (cam ? MORE * Math.max(0, LIST.length - 2) : 0)) && r.out < OUT))) r.who = best.id; else if (kept && top - was < LET_GO) r.who = kept.id;
  if (r.who !== null) for (const q of SAID) if (q !== r && q.who === r.who && there(q.id)) { const a = kept && kept.id === r.who ? q : r, b = a === q ? r : q, s = Cloth.ids.indexOf(r.who), w = s < 0 ? 0 : Cloth.rather(a.id, b.id, s) ? 2 : Cloth.rather(b.id, a.id, s) ? -2 : Cloth.wearer(a.id, s) - Cloth.wearer(b.id, s); (w > 0 || (w === 0 && a.fit > b.fit + 1) ? b : a).who = null; }      // one name, one person: whoever had it keeps it, unless the other fits clearly better, or wears what this one is known by and he does not
  if (r.who !== held) r.sure = false; if (r.who === best.id) r.sure = LIST.length === 1 || (Cloth.shown(best.id) && !(other && Cloth.same(best.id, other.id))) || (!cam && phones(me, h, size, part, floor, all) === best && ahead > (r.sure ? LET_GO : LEAD));
  return r;
}
/** Who would it be by the phones alone: GPS, compass, size and a tie, without the clothes and whatever came of them? -> the likeliest of LIST, and `ahead`: how much likelier than the next one. */
let ahead = 0;
function phones(me, h, size, part, floor, all) {
  if (all) together(me, h, size, part, NEXT, LISTS, floor, null, false); let best = null, top = -Infinity, next = -Infinity;
  for (const q of LIST) { matchOf(me, h, q, size, part, FIT, floor); const l = all ? q.all : FIT[0]; if (l > top) { next = top; top = l; best = q.p; } else if (l > next) next = l; }
  ahead = top - next; return best;
}
/* None of us: somebody who walks by, or who watches. That has to be clear, for a friend who is taken for a stranger is worse than the other way round: he wears nothing that one of us wears, and everybody's clothes are known (stranger); or everybody who is still in is seen
 * somewhere else in the same look by his clothes, and this one does not look like any of them. A tie of two phones alone never says so: when it is wrong it stands on whoever walks by, and my friend would be refused. It is never said at once, and never of somebody who stands where a tie has a friend. In doubt he is an opponent. */
const LOOKS = [3, 2], SECS = [1.5, 0.6], DOUBT = 3, KNOWN = 2, CLEARLY = 0.8;      // so many looks must say so, over so many seconds: while my friend is not in the picture, and could have put something else on; and while all of us are (the looks beside the dot come once a second). Seconds: so long it holds while no look can tell. So much must speak for an outfit to be somebody's whom the camera shows somewhere else; and so much more unlike my friend than OTHER in outfit.js must he look while it does not: it may be his back, and the white mark is what refuses a shot
function none(o, r, kept) {
  let n = 0, all = true, could = false; if (kept && kept.alive === false) { r.n = 0; return false; }      // tagged under this name, and followed since: it is him
  for (const p of G.players.values()) if (friend(p) && p.alive !== false) { n++; if (tied(p, o)) { r.n = 0; return false; } const s = Cloth.ids.indexOf(p.id), e = elsewhere(p, s, o); if (!e) all = false; if (s < 0 || Cloth.could(o.id, s, e ? KNOWN : undefined)) could = true; }
  const yes = n > 0 && ((all && !could) || Cloth.stranger(o.id, faces, CLEARLY)); if (!yes) { if (!n || could || o.at - r.t > DOUBT) r.n = 0; return r.odd && r.n > 0; }      // a look that cannot tell changes nothing for a while; one that says it may be him ends it at once
  if (r.n++ === 0) r.t0 = o.at; r.t = o.at; r.all = all; return r.odd || (r.n >= LOOKS[+all] && o.at - r.t0 >= SECS[+all]);
}
/** Is p somebody else in the picture of this look, by his clothes? An older look counts only for clothes that a roll call has shown: what was learnt by itself may be wrong. */
function elsewhere(p, s, o) { for (const q of G.pose.others) if (q !== o && q.miss === 0 && (Math.abs(q.at - o.at) < SAME_TIME || (Cloth.knows(p.id) && o.since <= q.at && Math.abs(q.at - o.at) < BOTH)) && s >= 0 && (Cloth.rather(q.id, o.id, s) || (Cloth.wearer(q.id, s) && !wearsIt(o, q, s) && (Cloth.count < 2 || named(q.id, p.id))))) return true; return false; }
/** ... but not where o wears it too, and fits no worse, or hardly worse: whoever walks by in nearly the same clothes takes nobody's shots away. */
const HARDLY = 0.4, wearsIt = (o, q, s) => { const d = Cloth.off(o.id, s); return d <= Cloth.off(q.id, s) + HARDLY && (d < Infinity || Cloth.wearer(o.id, s)); };
/** Does the look that shows the one with this number show this player somewhere else, by his clothes? Then a shot at this one is none at him (client.js: after a roll call). */
export function isBeside(pid, id) { const o = track(id), p = o && G.players.get(pid); return !!p && !tied(p, o) && elsewhere(p, Cloth.ids.indexOf(pid), o); }
const named = (id, who) => { const r = saidOf(id); return !!r && r.who === who; };
/** Does the tie between his phone and mine have him there? */
function tied(p, o) { const t = Ties.of(p, G.now, o.yaw); return !!t && Math.abs(angDiff(t.yaw, o.yaw)) < Math.max(10, 2.5 * t.aside) && Math.max(t.dist, o.away) < 1.8 * Math.min(t.dist, o.away) + 0.5; }
const there = (id) => { for (const o of G.pose.others) if (o.id === id) return true; return false; };
/** What was said about the one with this number, or null: nobody has asked yet. */
export function saidOf(id) { if (id > 0) for (const r of SAID) if (r.id === id) return r; return null; }
/** Is the person of this sighting none of us (G.pose.box, G.pose.found: id)? */
export const noneOfUs = (s) => { const r = s ? saidOf(s.id) : null; return !!r && r.odd; };
/** ... and now: by the last look at the one with this number; and when that was (0: the looks do not follow anybody under it). */
export function nowOf(id) { const o = track(id); return o ? nameOf(o) : null; }
export const seenAt = (id) => { const o = track(id); return o ? o.at : 0; };
function track(id) { const l = id > 0 && G.pose.others; if (l) for (const o of l) if (o.id === id && o.away > 0) return o; return null; }

/** Could it be this one of us, whatever it wears? His phone points at me, and the look does not show him somewhere else. */
const faces = (seat) => { const p = G.players.get(Cloth.ids[seat]), pose = G.pose; if (!p || p.alive === false || !p.foe) return false; for (const o of pose.others) if (o.miss === 0 && Cloth.wearer(o.id, seat)) return false; return pose.heading === null || pose.heading === undefined || !Number.isFinite(p.ryaw) || Math.abs(angDiff(p.ryaw, pose.heading + 180)) < (Cloth.knows(p.id) ? FACES_KNOWN : FACES); };
/** A new match: numbers of tracks go on, clothes too. */
export function undress() { last = -99; for (const r of SAID) { r.id = 0; r.at = -99; r.who = null; r.odd = false; r.n = 0; } }
export { Cloth };
