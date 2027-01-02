// Who is in my sights (SPEC 11.2.1): the sums behind vision.js, kept apart so they can be checked without a camera.
//
// The detector looks at a small square picture. A person must be neither much smaller than that square nor much larger,
// so there are two cuts around the crosshair: the whole height of the view for people up to about 20 m away, and a tight
// one that uses every pixel the camera has, for people from there to 100 m and more. fits() says which of them suit
// somebody whose distance GPS knows, better() which one to take after a sighting.
//
// A sighting is remembered as a direction in the world (rayOut), so it can be laid on the picture as it is now (rayIn):
// the detector answers a few frames late, and at 100 m a person is only a few pixels wide.
//
// Tangents: a point of the picture is (u, v) = right and up from the crosshair, as the tangent of the angle. Nothing in
// here allocates.
import { BLURRED, wears, blur } from './outfit.js';
import { DEG, angDiff, bearing, clamp, located } from '../core/util.js';

/** The cuts, as shares of the visible height of the camera picture (measured: SPEC 11.2.1). */
export const CUTS = [1, 0.2];
/** From which score on a find counts [at once, when a second look shows the same in the same place] (measured: SPEC 11.2.1):
 *  in the whole height; there, for something tall, who may be somebody right in front of me; in the tight cut, where a
 *  person is a few pixels tall and scores low; there, for somebody just as large as GPS says they must be; and only what
 *  is sure: when GPS says they are somewhere else, and in the dark, where noise scores as high as somebody faint; there, in
 *  a picture made of several laid over each other (Vision), in which the noise has gone; and there somebody wide who is as tall as the
 *  picture, as nearly everything is that the detector sees in a dark place with nobody in it, or anybody next to black, where the lifted
 *  picture has a few shades left, and (SHAPE) one picture with next to nothing in it; and in the tight cut in the dark, as large as GPS says or
 *  with nothing known: a dark wall shows next to nothing there. */
const WHOLE = [0.32, 0.2], TALLISH = [0.25, 0.15], TIGHT = [0.2, 0.1], EXPECTED = [0.13, 0.05], SURE = [0.32, 1], LAID = [0.32, 0.22], FILLS = [0.4, 0.32], SHAPE = [0.4, 1], DUSKY = [0.16, 0.13], FOG = [0.2, 0.13];
const BYDAY = 0.08;          // so sure the finder has to be by day, where GPS does not say that somebody is there, for shoulders and hips to speak for a find: below it they are more often people in a picture on a wall than friends
const TALL_H = 0.6;          // what "tall" is, a share of the cut's side: somebody nearer than five metres
/** The lowest of these: the detector need not report anything fainter. */
export const FAINT = 0.05;
const EDGE = 0.02;           // a box this close to the edge of the cut (share of its side) is cut off there
const ABOUT = 1.6;           // a size in the picture tells the distance to about this factor (somebody crouching, a child)
const TALL = 1.7;            // metres: a standing person
const PIECE = 4;             // ... but head and shoulders over a wall look this many times further away than they are, a head alone nearly seven times
const CLOSE = 12;            // metres: nearer than this GPS is a little more wrong than it says it is
const SMALL = 0.1;           // a person this share of the whole height is still found there every time: about 28 m...
const FULL = 0.5;            // ... which is where they are this share of the tight cut: from there on it shows them better
/** How far beside a person the crosshair may be, as a share of the width of the glass: the same angle in the hand at every
 *  distance (12 px on a phone 844 px wide, about a degree), and less out there the more a scope magnifies. */
export const SLACK = 12 / 844;
/** G.pose.box is the last look's; its body moves with the phone. Has the crosshair (in the middle of a stage `w` wide) left that body by more than half of it? Then who is under it now
 *  is for the next look to say. */
export function passed(box, w) { const b = box && box.body; return !!b && Math.abs(b.x + b.w / 2 - w / 2) > b.w + 2 * SLACK * w; }
/** Too close (SPEC 13.10)? Both of us look at our phones, so somebody at arm's length is told to step back. What the finder says about the distance of somebody the picture cuts off is a guess (3 m at 0.9 m);
 *  how wide they are in it (box.span, metres per metre away) is seen. Of 86 people in photographs 93 in 100 are wider than NEAR at 1 m, 45 at 1.5 m, 2 at 2 m and nobody at 2.5 m and beyond (the widest: 0.35).
 *  s: nearState(); at: when that look was taken. For 0.6 s and two looks, then it says so for 1.5 to 3 s, and not again for 5 s. */
const NEAR = 0.42, NEARISH = 0.36;
/** Half the width and half the height the finder has of them (tangents) -> how wide that makes them for tooClose. Much wider than tall, and not so tall as the picture is: their arms are out to the sides, which says nothing. */
export const spanOf = (hw, hh) => (hw > 1.4 * hh && hh < 0.24 ? 0 : 2 * hw);
/** ... and from look to look, had: what the last look at the same person gave. Cut off at the side they are at least as wide as they ever were; but arms held out say nothing, also about the look before. */
export const spanNext = (had, hw, hh, cut) => { const s = spanOf(hw, hh); return cut && s ? Math.max(had, s) : s; };
export const nearState = () => ({ on: false, since: -1, from: -99, to: -99 });
export function tooClose(s, span, at, now) {
  if (now < s.from || now < s.to) { s.on = false; s.since = -1; s.from = s.to = now - 99; }
  if (!(span >= (s.since >= 0 ? NEARISH : NEAR))) s.since = -1; else if (s.since < 0) s.since = now;
  if (s.on) { if (now - s.from >= (s.since < 0 ? 1.5 : 3)) { s.on = false; s.to = now; } } else if (s.since >= 0 && now - s.since >= 0.6 && at > s.since && now - s.to >= 5) { s.on = true; s.from = now; }
  return s.on;
}

/** How far away (m) a cut with a side of `px` camera pixels still shows a person large enough. f: focal length, camera px. */
export const reachOf = (px, f) => (TALL * f) / (SMALL * px);

/** The cuts that suit a person between `near` and `far` metres away -> out = [first, last] (indices of CUTS). far 0 = not known.
 *  f: focal length in camera px; whole: the visible height of the picture in camera px. */
export function fits(near, far, f, whole, out) {
  const last = CUTS.length - 1;
  out[0] = 0; out[1] = last;
  if (!(far > 0)) return out;
  while (out[0] < last && reachOf(CUTS[out[0]] * whole, f) < near) out[0]++;                         // too small in this one
  while (out[1] > out[0] && (TALL * f) / Math.max(0.5, far) > FULL * CUTS[out[1]] * whole) out[1]--;     // even the furthest of them is too large for it
  return out;
}

/** Is this the shape of a piece of somebody? 0 = no, all of them: the detector's boxes of whole people are 0.3 to 0.55 as wide as they are
 *  tall -> 1 = head and shoulders (0.75) -> 2.2 = a head and little else (1.05 and more). shape: width / height of the box. */
export const partOf = (shape) => Math.min(2.2, Math.max(0, (shape - 0.5) * 4));
/** How far away (m) somebody can look who is at most `far` metres away. Whoever looks further away is not them: a walker down the
 *  street, seen through the place where a friend hides. part: how much of a piece of them the box shows (partOf). */
export const looksTo = (far, part) => Math.max(far, CLOSE) * (ABOUT + (PIECE - ABOUT) * part);

/** Does a find `b` {x, y, w, h: shares of the cut's side, score} in cut `i` count? 2 = yes; 1 = if another look shows the
 *  same in the same place; 0 = no. m: how far away it would be (metres); near, far: where GPS puts the people to tag,
 *  far 0 = not known; dark: 1 = the picture is too dark to trust, 2 = it is, but made of several, 3 = the same next to black, 4 = next to nothing in it. A walker much further away than any of them is nobody
 *  (looksTo): a tag would go through the wall a friend stands behind. The tight cut is for people who are wholly in it: a find that is
 *  wide, tall or cut off at an edge is a piece of a wall, a car or a bush (nearly every false one is), or somebody so near that the wider cut shows them better.
 *  body: shoulders and hips are where a body has them (pose.js isSomebody). Then the finder need not be sure: by day (from BYDAY on) a second look has to show it, since pictures of people have shoulders too, in the dark the first one does
 *  (of 88 places without people one came in by that, and it was there at the second look too; to ask for that look cost a quarter of the smallest people). But not where GPS has all of us somewhere else, nor in a picture with nothing in it. */
export function counts(i, b, m, near, far, dark, body = false) {
  const part = partOf(b.w / b.h);
  if (far > 0 && m > looksTo(far, part)) return 0;
  if (i > 0 && (b.h > FULL || b.w > 1.4 * b.h || b.x < EDGE || b.y < EDGE || b.x + b.w > 1 - EDGE || b.y + b.h > 1 - EDGE)) return 0;
  const fit = far > 0 && m > near / ABOUT && m < far * ABOUT;
  const other = far > 0 && !(part >= 1 && m > far);                   // GPS knows better, but a head looks far away wherever it is
  const lim = i > 0 ? (other && !fit ? SURE : dark ? (fit ? DUSKY : FOG) : fit ? EXPECTED : TIGHT) : dark > 1 ? (dark > 3 ? SHAPE : dark > 2 || (b.w > 0.55 && b.h > 0.8) ? FILLS : LAID) : dark ? SURE : b.h >= TALL_H ? TALLISH : WHOLE;
  if (b.score >= lim[0]) return 2;
  if (body && (dark || fit || b.score >= BYDAY) && !(dark > 3) && !(i > 0 && other && !fit)) return i === 0 && (dark === 1 || dark === 2) ? 2 : 1;
  return b.score >= lim[1] && !(fit && i > 0 && b.w > 0.75 * b.h) ? 1 : 0;
}

/** The cut to look at next after cut `i` showed a person `h` camera px tall (off: cut off at its edge). */
export function better(i, h, whole, off) {
  if (off) return Math.max(0, i - 1);
  while (i > 0 && h > FULL * CUTS[i] * whole) i--;
  while (i < CUTS.length - 1 && h < 0.84 * FULL * CUTS[i + 1] * whole) i++;
  return i;
}

/** Arena direction (x east, y up, z south) through the point (u, v) of a picture taken at `pose` {yaw, pitch, roll} (degrees). */
export function rayOut(pose, u, v, out) {
  const y = pose.yaw * DEG, p = pose.pitch * DEG, r = (pose.roll || 0) * DEG, sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p), sr = Math.sin(r), cr = Math.cos(r);
  const a = u * cr + v * sr, b = v * cr - u * sr;                    // right and up of a phone held level
  out[0] = sy * cp + a * cy - b * sy * sp; out[1] = sp + b * cp; out[2] = -cy * cp + a * sy + b * cy * sp;
  return out;
}
/** Where an arena direction lies in a picture taken at `pose` -> out = [u, v, forward]; forward <= 0: behind the phone. */
export function rayIn(pose, d, out) {
  const y = pose.yaw * DEG, p = pose.pitch * DEG, r = (pose.roll || 0) * DEG, sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p), sr = Math.sin(r), cr = Math.cos(r);
  const f = d[0] * sy * cp + d[1] * sp - d[2] * cy * cp, a = d[0] * cy + d[2] * sy, b = -d[0] * sy * sp + d[1] * cp + d[2] * cy * sp;
  const k = f > 1e-6 ? 1 / f : 0;
  out[0] = (a * cr - b * sr) * k; out[1] = (a * sr + b * cr) * k; out[2] = f;
  return out;
}

/** How far (tangent) the crosshair is outside a box centred at (u, v) with half sides hw, hh; 0 = inside. */
export function offOf(u, v, hw, hh) {
  const x = Math.max(0, Math.abs(u) - hw), y = Math.max(0, Math.abs(v) - hh);
  return x === 0 ? y : y === 0 ? x : Math.sqrt(x * x + y * y);
}

const LOOKS = 1.3;           // somebody seen whole stands at most this much nearer or further than they look
/** How far away (m) is the person the picture shows `cam` metres away, and GPS `gps` +- slack (NaN: it does not know)? GPS refines it, but many a phone is further off than it says: so it only moves somebody who is seen
 *  whole as far as their size can be wrong, and a piece of somebody (part: partOf) nearer, which looks further away than it is.
 *  tall: as far as they are if the box shows all of them (0: it does not). A wide shape is head and shoulders near by, or somebody far away with both arms out: where only the second fits what GPS says, it is that. */
export function metres(cam, gps, slack, part, tall = 0) {
  if (!Number.isFinite(gps)) return cam;
  if (tall > cam * LOOKS && Math.abs(tall - gps) <= slack && Math.abs(cam - gps) > slack) cam = tall;
  return clamp(clamp(cam, gps - slack, gps + slack), cam / (LOOKS + 2.5 * part), cam * LOOKS);
}

const BESIDE = 30;           // degrees a person may be off the compass and still be the one the phone points at, plus what GPS cannot tell
/** How far away are the people I may be pointing at -> out.near, out.far (metres; far 0 = not known, because somebody has no
 *  position). me {x, z}; acc: my own accuracy, 0 = no fix; heading: degrees or null. Nobody that way: all of them. */
export function expect(me, acc, heading, players, out) {
  let n0 = Infinity, f0 = 0, n1 = Infinity, f1 = 0;
  out.near = 0; out.far = 0;
  if (!me || !(acc > 0)) return out;
  for (const q of players.values()) {
    if (!q.foe || q.bot > 0 || q.isMe || q.alive === false) continue;
    if (!located(q)) return out;
    const x = q.rx !== undefined ? q.rx : q.x, z = q.rz !== undefined ? q.rz : q.z, d = Math.hypot(x - me.x, z - me.z), slack = acc + (q.acc || 20);
    n0 = Math.min(n0, d - slack); f0 = Math.max(f0, d + slack);
    if (heading === null || Math.abs(angDiff(bearing(me.x, me.z, x, z), heading)) <= BESIDE + Math.atan2(slack, d) / DEG) { n1 = Math.min(n1, d - slack); f1 = Math.max(f1, d + slack); }
  }
  if (f1 > 0) { out.near = Math.max(0, n1); out.far = f1; } else if (f0 > 0) { out.near = Math.max(0, n0); out.far = f0; }
  return out;
}

const USUAL = 9;             // metres: in a Room nobody stands further off
/** ... and who else there is to find: folk = how many real people besides me, usual = how far away they stand at most where no GPS says it (0: anywhere), into the same object. */
export function company(players, room, out) { out.folk = 0; out.usual = room ? USUAL : 0; for (const q of players.values()) if (!q.isMe && !q.bot && !q.away) out.folk++; return out; }

const GPS_K = 1.51;          // a phone that says "15 m" means: two of three times nearer than that. So its error east or north is that much smaller
const SIZE_K = 0.25;         // the distance a size in the picture tells, is wrong by about this share
const NORTH_K = 0.36;        // a phone's compass is wrong by about this much (radians: 20 degrees; it can be 40)
const SOMEWHERE = Math.log(Math.PI * 40 * 40);     // somebody without a position: anywhere within 40 m
const FACING = 0.3;          // whoever points their phone at me is a little more likely to be the one I see than who looks away
const TURN = 0.5;            // radians: two compasses and an aim, each a little wrong
/** Without a position the compasses have to say more. A phone points `off` degrees past me, and whoever holds it aims at me with the likelihood `aims`: how much more likely (logarithm) does that make them the one I see? */
export function facing(off, aims) { const x = off * DEG / TURN; return Math.log(1 - aims + aims * Math.sqrt(2 * Math.PI) / TURN * Math.exp(-0.5 * x * x)); }
/** ... of `o`, while I look in the direction `yaw`. aims: only where there are no positions (client.js, camera only). */
export function points(o, yaw) { if (!Number.isFinite(o.yaw)) return 0; const off = Math.abs(angDiff(o.yaw, yaw + 180)); return o.aims >= 0 ? facing(off, o.aims) : off < 45 ? FACING : -FACING; }
/** Metres: no phone is believed to be more exact than this (matchOf's floor), by the size of the place. Many a phone says "5 m" and is 15 m wrong. In a room
 *  whoever the camera shows is most likely one of us, so GPS says next to nothing there about who it is; behind a house it says a little less than it claims. */
export const FLOOR = { room: 25, yard: 8 };
/** From this misfit on (see matchOf) nobody's phone puts them where the camera shows somebody: that is no player. */
export const MISFIT = 3;
const SAME = 1, OTHER = -2, BACK = 0.5, LATELY = 4;      // logarithms, and seconds: tried on whole matches of 3 to 6 friends played in numbers
/** Somebody got the tag `secs` ago: how much more likely (logarithm) is it them again? same: the camera has not lost them since. Else whoever is in the sights now stands
 *  `moved` metres beside the place they were hit: an arm's length and a slow walk further and it is them again, more than that and I have swung to somebody else. */
export function holds(same, secs, moved) { return same ? SAME : !(secs < LATELY) ? 0 : moved > 0.6 + 0.8 * secs ? OTHER : BACK; }
/** Our two phones have seen each other (SPEC 13.25): o.tie { yaw, dist, aside, along } says where he is from me, without compass and GPS. -> how likely it is then that he is the one in the direction `dir` who looks `size` metres
 *  away (logarithm), and TIE.miss. One tie in so many is wrong: what GPS and compass say is never quite out of it, and the misfit is the better one of the two, so that a wrong tie alone keeps nobody from being himself. */
const TIE = { miss: 0 }, TRUST = 0.97, LOOK_K = 3 * DEG, LIFT = 3.2;
function tieOf(t, dir, size, part) {
  const at = clamp(t.dist, size / (1 + 2.6 * part), size), along = t.along ** 2 + (SIZE_K * at) ** 2, across = (Math.max(t.dist, 0.5) ** 2) * ((t.aside * DEG) ** 2 + LOOK_K ** 2), side = angDiff(t.yaw, dir) * DEG * t.dist;
  TIE.miss = (t.dist - at) ** 2 / along + side * side / across; return -0.5 * (TIE.miss + Math.log(along * across)) - 1.84;
}
/** ... and where the clothes are sure (dye) a tie is a place like any other: it makes him no more than so much likelier (LIFT, a logarithm) than he would be without it. What a roll call has said outweighs one wrong tie then, and a tie outweighs clothes
 *  that are only half sure. without: how likely somebody is there whom nothing but GPS places. */
const lifted = (tie, without, dye) => (dye ? tie - Math.max(0, tie - without - LIFT) * blur(dye) / BLURRED : tie);
const mixed = (tie, rest) => { const a = tie + Math.log(TRUST), b = Math.max(rest, -SOMEWHERE - 2) + Math.log(1 - TRUST), m = Math.max(a, b); return m + Math.log(Math.exp(a - m) + Math.exp(b - m)); };
/** How well does `o` {x, z, acc, yaw} fit the person the camera shows `size` metres away (part: partOf) in the direction `heading` (degrees), seen
 *  from me {x, z, acc}? -> out = [likelihood (logarithm, larger is better), misfit (squared, in errors: 0 = exactly there)]. Both phones' GPS errors,
 *  the error of the size and that of the compass count for what they are, so across a room, where GPS says nothing, everybody fits a little and the best
 *  one is taken, and across a field only who stands there. My fix, theirs or north missing: they may be anywhere. floor: no phone is believed to be more exact. o.tie: his phone and mine have seen each other. dye: how likely each of us is by
 *  what this person wears (outfit.js; null: nothing known), o.top: their number in there. The surer the clothes are, the less it counts where a phone says they stand: a compass and a GPS that are wrong take no name away that was sure. */
export function matchOf(me, heading, o, size, part, out, floor = 0, dye = null) {
  let l = -SOMEWHERE, miss = 0; const t = o.tie || null, dir = heading !== null ? heading : t ? t.dir : null; if (dye) floor += blur(dye);
  if (me && heading !== null && located(o)) {
    const h = heading * DEG, dx = o.x - me.x, dz = o.z - me.z, away = dx * Math.sin(h) - dz * Math.cos(h), side = dx * Math.cos(h) + dz * Math.sin(h);
    const at = clamp(away, size / (1 + 2.6 * part), size);          // a piece of somebody looks further away than they are, by up to that much
    const g = (Math.max(floor, me.acc || 20) ** 2 + Math.max(floor, o.acc || 20) ** 2) / (GPS_K * GPS_K) + 0.5, along = g + (SIZE_K * at) ** 2, across = g + (NORTH_K * at) ** 2;
    miss = (away - at) ** 2 / along + side * side / across; l = -0.5 * (miss + Math.log(along * across)) - 1.84;
  }
  if (t && dir !== null) { l = mixed(lifted(tieOf(t, dir, size, part), l, dye), l); miss = Math.min(miss, TIE.miss); }
  if (heading !== null) l += points(o, heading);
  out[0] = l + wears(dye, o.top); out[1] = miss; return out;
}

/* Two people or more in one picture. My own GPS and my compass are wrong by the same for all of them, so who stands left of whom, and who is nearer, says more about the names than where each phone puts
 * one of them alone. Every way to give out the names is weighed as a whole, the shared error (metres east, metres south, radians) taken out of it. Nothing in here allocates. */
const NOBODY = 1, MORE = 2;  // logarithm: whoever stands beside them is no player; so many beside them are asked for
const SUM = Array.from({ length: MORE + 2 }, () => new Float64Array(9)), NAMED = [null, null, null];      // what the names given out so far say about the shared error: a symmetric matrix (6 numbers) and a vector (3)
const T = { me: null, beside: null, lists: null, worn: true, floor: 0, base: 0, top: 0, sum: 0 };
const AT = new Float64Array(3 * (MORE + 1)), SAY = new Float64Array(MORE + 3);      // of the person n: direction, size and part; and how likely the names given out so far are. Numbers that go from one function to the next make garbage, so they stand in here
function stand(n, yaw, size, part) { AT[3 * n] = yaw; AT[3 * n + 1] = size; AT[3 * n + 2] = part; }
/** The person n is o: how likely is that (logarithm, on top of SAY[n] -> SAY[n + 1]), and SUM[n + 1]. */
function name(n, o, dye) {
  const yaw = AT[3 * n], size = AT[3 * n + 1], part = AT[3 * n + 2], S = SUM[n + 1], l = SAY[n] + points(o, yaw) + wears(dye, o.top); S.set(SUM[n]); NAMED[n] = o;
  const placed = T.me && located(o), floor = dye ? T.floor + blur(dye) : T.floor, off = placed ? (Math.max(floor, o.acc || 20) / GPS_K) ** 2 + 0.5 : 0;
  if (o.tie) { SAY[n + 1] = l + mixed(lifted(tieOf(o.tie, yaw, size, part), placed ? -Math.log(off) - 1.84 : -SOMEWHERE, dye), -SOMEWHERE); return; }      // he is placed without my compass and my GPS, so he says nothing about what is wrong with them
  if (!placed) { SAY[n + 1] = l - SOMEWHERE; return; }
  const h = yaw * DEG, s = Math.sin(h), c = Math.cos(h), dx = o.x - T.me.x, dz = o.z - T.me.z, away = dx * s - dz * c, side = dx * c + dz * s, at = clamp(away, size / (1 + 2.6 * part), size);
  const v = off, w = v + (SIZE_K * at) ** 2, far = away - at;
  S[0] += s * s / w + c * c / v; S[1] += -s * c / w + c * s / v; S[2] += c * at / v; S[3] += c * c / w + s * s / v; S[4] += s * at / v; S[5] += at * at / v; S[6] += s * far / w + c * side / v; S[7] += -c * far / w + s * side / v; S[8] += at * side / v;      // one sum along my look, one across it
  SAY[n + 1] = l - 0.5 * (far ** 2 / w + side * side / v + Math.log(w * v)) - 1.84;
}
/** Everybody who is asked for has a name: the shared error goes out of the sum, and this way of giving them out is weighed with the others. */
function shared(n) {
  const S = SUM[n], a = S[0], b = S[1], c = S[2], d = S[3], e = S[4], f = S[5], x = S[6], y = S[7], z = S[8], A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, D = a * f - c * c, E = b * c - a * e, F = a * d - b * b, det = a * A + b * B + c * C;
  const l = SAY[n] - 0.5 * (T.base + Math.log(det) - (x * (A * x + 2 * (B * y + C * z)) + y * (D * y + 2 * E * z) + F * z * z) / det);
  if (l > T.top) { T.sum = T.sum * Math.exp(T.top - l) + 1; T.top = l; } else T.sum += Math.exp(l - T.top);
}
function ways(n) {
  if (n > T.beside.length || n > MORE) { shared(n); return; }
  const b = T.beside[n - 1], dye = (T.worn && b.dye) || null; stand(n, b.yaw, b.m > 0 ? b.m : b.away, b.m > 0 ? b.part || 0 : 0);
  for (let j = 0; j < T.lists.length; j++) { const list = T.lists[j]; if (list) for (let i = 0; i < list.length; i++) { const o = list[i]; if (o !== NAMED[0] && (n < 2 || o !== NAMED[1])) { name(n, o, dye); ways(n + 1); } } }
  NAMED[n] = null; SUM[n + 1].set(SUM[n]); SAY[n + 1] = SAY[n] - SOMEWHERE - NOBODY; ways(n + 1);
}
/** Who is the person `size` metres away in the direction `heading`, while `beside` [{yaw, m, part, away, dye}] stand beside them? -> `all` of everybody in `lists` (players as in matchOf, in one or more lists): how likely
 *  it is them (logarithm), whoever the others are. With nobody beside them that is matchOf's likelihood. worn: do the clothes of those beside them count? me: null where no position is asked for: then the compasses and the clothes say it, and no two of them get the same name. */
export function together(me, heading, size, part, beside, lists, floor = 0, dye = null, worn = true) {
  const g = (Math.max(floor, (me && me.acc) || 20) / GPS_K) ** 2, S = SUM[0]; T.me = me; T.worn = worn; T.beside = beside; T.lists = lists; T.floor = floor; T.base = Math.log((g * NORTH_K) ** 2);
  S.fill(0); S[0] = S[3] = 1 / g; S[5] = 1 / (NORTH_K * NORTH_K);
  stand(0, heading, size, part); SAY[0] = 0; for (let j = 0; j < lists.length; j++) { const list = lists[j]; if (list) for (let i = 0; i < list.length; i++) { const o = list[i]; T.top = -Infinity; T.sum = 0; NAMED[1] = NAMED[2] = null; name(0, o, dye); ways(1); o.all = T.top + Math.log(T.sum); } }
}
