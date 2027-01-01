// Prism Tag - where is a friend when he acts? (SPEC 13.24) A bot stands where the rules have it. A real person stands where he stands, and his GPS place is metres beside that: at five metres it points
// into the wrong direction more often than not, and in a room it says nothing at all. So everything that shows or sounds where a friend is (the red arc, his flame, light and tracer, his gun, a round that
// goes by, his magazine, the hand that throws, his coming back in) asks here. The answer comes from what is known best: the camera, which has him now or had him less than a second ago; else, when he
// has just hit me, the way his phone pointed, turned round, with GPS beside it; else what his own camera says: it has me, and since our phones have seen each other that places him, behind my back too (ties.js,
// SPEC 13.25); else GPS, where it is exact enough for the distance. Else nobody knows, and then nothing is drawn and the sound comes from the middle: no side is better than the wrong one. Only sums: nothing in here
// is kept or drawn.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { EYE, spaceOf } from '../core/const.js';
import { DEG, angDiff, clamp, located, wrap360 } from '../core/util.js';
import { FLOOR, MISFIT, matchOf, passed, rayOut } from './sights.js';
import { SURE, dyeOf } from './stands.js';
import { Ties } from './ties.js';
import { saidOf } from './dress.js';

/** How well is it known? SEEN: the camera has him; TOLD: worked out, good for a side and a sound, and no flame is hung there as long as the camera could see him and does not; 0: not known. */
export const SEEN = 2, TOLD = 1;
const LATELY = 1, BLINK = 0.3, HERE = 0.5;        // seconds: the camera had him no longer ago than this; for so long it has him still, whatever his own phone says; metres: the same place
const RECENT = 2;                     // ... and he hit me no longer ago than this: he is still about there
const COMPASS = 14, ASTRAY = 45;      // degrees: two compasses are wrong by about this much together; more than this, and it is not him whom the camera shows
const SWAY = 11, AIM = 5;             // ... and one alone: as much as GPS is measured against it (tried in numbers, 3 to 40 m, 5 to 15 m of error); and how far he aims past me, where the turn between our phones is known
const AIMED = 2.3;                    // how much more likely (logarithm) a shot from that direction is his when he stands there than when he stands anywhere
const APART = 1, SAME = 12;           // logarithm: the next best in the picture fits this much worse, or stands within so many degrees
const ENOUGH = 0.35;                  // GPS counts alone when it is wrong by less than this share of the distance: about 20 degrees
const GPS_K = 1.51;                   // a phone that says "15 m" means: two of three times nearer than that (sights.js)
const WALKS = 1 / 8, PACE = 1.2, STANDS = 0.02, DRIFT = 90, CLEAR = 0.2;      // m2/s for each metre people stand apart in this place, and never less than PACE: how far he and I may have walked since he was seen (one axis); what is left of that for whoever says that he stands still; seconds in which the error of GPS becomes another one; how wrong the distance of a look is, a share of it
const TALL = 1.7, WIDTH = 0.5, HELD = 0.72, FRONT = 0.5;       // metres: somebody who stands; where a phone is held, as a share of that; and how far before his feet my grenade goes off

/** He has hit me, so his phone pointed at me. said: that direction turned round (degrees); gx, gz: where GPS has him from me (metres); err: how wrong both places are together, one axis -> which way
 *  he is. Near by GPS says next to nothing, and far away it is the better compass. sway: how wrong that direction is, degrees. */
export function turned(said, gx, gz, err, sway = SWAY) {
  const g = Math.hypot(gx, gz), k = err * err / (Math.max(g, 0.5) * (sway * DEG) ** 2), a = said * DEG;
  return Math.atan2(gx + Math.sin(a) * k, -(gz - Math.cos(a) * k)) / DEG;
}

let px = 0, sawAt = -1, had = new WeakMap();      // px: stage px to one of tangent; sawAt: the last frame; had: where each of them was last seen, and the way the last shot that hit me came from
const LOOK = { yaw: 0, dist: 0, height: 0, wide: 0, sure: 0 }, FIT = [0, 0], RAY = [0, 0, -1], P = { x: 0, z: 0, acc: 0, yaw: 0, top: -1, tie: null }, ME = { x: 0, z: 0, acc: 0 };
const blank = () => ({ yaw: null, dist: 0, height: 0, wide: 0, sure: 0 });
const memo = (v) => { let m = had.get(v); if (!m) had.set(v, m = { ...blank(), at: -99, no: 0, said: 0, saidAt: -99, sway: SWAY, on: -99, x: 0, z: 0, off: 0, way: 0, gx: 0, gz: 0, gps: false, kept: false }); return m; };      // at: the camera had him, under the number no; on: that, or his own camera had me; x, z: where he stood then, from me; off: metres, how wrong; way: seconds he and I may have walked since; gx, gz: where GPS had him at that moment (gps: it did); kept: by a name that is more than a guess
const north = () => G.pose.ok !== false && G.pose.heading !== null && G.pose.heading !== undefined;
/** My place by GPS, or null. */
function mine() { const p = G.pose, f = !p.anchor && p.fix ? p.fix : null; if (!f) return null; ME.x = G.self.x; ME.z = G.self.z; ME.acc = Number(f.acc) || 20; return ME; }
const posX = (v) => (v.rx !== undefined ? v.rx : v.x), posZ = (v) => (v.rz !== undefined ? v.rz : v.z);

/** A sighting of a person (G.pose.box, found, or one of the others) -> direction, metres, how high he holds his phone, how wide he is. By the body on the glass as it is at this moment, where it is known. */
function sight(o, out) {
  const b = o.body, d = clamp(Number(o.away) || Number(o.m) || 3, 0.5, 200); let yaw = Number.isFinite(o.yaw) ? o.yaw : G.pose.yaw, pitch = Number.isFinite(o.pitch) ? o.pitch : Math.atan2(TALL / 2 - EYE, d) / DEG, tall = TALL, wide = WIDTH;
  if (px > 0 && b && b.h > 0 && b.w > 0 && Math.abs(b.x) < 2e4) {
    rayOut(G.pose, (b.x + b.w / 2 - View.w / 2) / px, (View.h / 2 - b.y - b.h / 2) / px, RAY);
    yaw = Math.atan2(RAY[0], -RAY[2]) / DEG; pitch = Math.atan2(RAY[1], Math.hypot(RAY[0], RAY[2])) / DEG; tall = clamp(b.h / px * d, 0.8, 2.2); wide = clamp(b.w / px * d, 0.3, 0.9);
  }
  out.yaw = wrap360(yaw); out.dist = d; out.height = Math.max(0.2, EYE + Math.tan(pitch * DEG) * d + (HELD - 0.5) * tall); out.wide = wide; out.sure = SEEN; return out;
}
/** Does this look still say where somebody is? */
const fresh = (o, now) => now - o.at < LATELY && !(o.miss > 0) && !o.late;
/** The mark round whoever has this number says another name by now, or that it is none of us (dress.js): what was seen there is not him. */
const notHim = (no, id) => { const r = saidOf(no); return !!r && (r.odd || (r.who !== null && r.who !== id)); };
/** ... or somebody else with a name has been seen since where he was seen last. */
function taken(v, m) { const l = G.pose.others; if (l) for (const o of l) if (o.at > m.at && !(o.miss > 0) && notHim(o.id, v.id) && (o.id === m.no || Math.abs(angDiff(o.yaw, m.yaw)) * DEG * m.dist < HERE)) return true; return false; }
/** The sighting that is this person: the one under my dot, or the one with the number he had there. */
function known(v) {
  const p = G.pose, t = G.self.target;
  if (p.seen === true && p.box && t && t.id === v.id && G.set.hit !== 'gps' && !passed(p.box, View.w)) return p.box;
  if (p.others) for (const o of p.others) if (o.who === v.id || (v._tagId > 0 && o.id === v._tagId && !notHim(o.id, v.id))) return o;
  return p.found && v._tagId > 0 && p.found.id === v._tagId ? p.found : null;
}
/** How well does this person fit that sighting (sights.js, the sums that choose a name for whoever is under the dot)? */
function fit(v, o, me, n) { P.x = posX(v); P.z = posZ(v); P.acc = v.acc; P.yaw = v.ryaw; P.top = v.top; P.tie = Ties.of(v, G.now, o.yaw); matchOf(me, n ? o.yaw : null, P, Number(o.m) || Number(o.away) || 3, o.m > 0 ? Number(o.part) || 0 : 0, FIT, FLOOR[spaceOf(G.set).id] || 0, dyeOf(o.id)); return FIT[0]; }
/** Nobody has told whom the camera shows there. Who of them is he? Only when he fits clearly better than every other friend, and nobody else in the picture fits as well. said: the way his shot came from. */
function guess(v, now, said) {
  const p = G.pose, me = mine(), n = north(), list = p.others && p.others.length ? p.others : p.found ? [p.found] : []; let best = null, top = -Infinity, next = null, second = -Infinity;
  for (const o of list) {
    if (!fresh(o, now) || (o.who !== null && o.who !== undefined && o.who !== v.id)) continue;
    const off = said === null ? 0 : Math.abs(angDiff(said, o.yaw)); if (off > ASTRAY) continue;
    if (notHim(o.id, v.id)) continue; const is = saidOf(o.id); if (is && is.who === v.id) return o;      // the mark round them says who it is (dress.js)
    let l = fit(v, o, me, n); if (FIT[1] > MISFIT) continue; if (said !== null) l += AIMED - 0.5 * (off / COMPASS) ** 2;
    let other = false; for (const w of G.players.values()) if (w !== v && Where.real(w) && !w.away && (w._tagId > 0 && w._tagId === o.id ? now - memo(w).at < LATELY : w.alive !== false && l - fit(w, o, me, n) < SURE)) { other = true; break; }
    if (other) continue;
    if (l > top) { second = top; next = best; top = l; best = o; } else if (l > second) { second = l; next = o; }
  }
  return best && !(next && top - second < APART && Math.abs(angDiff(best.yaw, next.yaw)) > SAME) ? best : null;
}

/** Who has a name in the picture of this frame, for the tie between his phone and mine: the sightings, whose they are, and whether that is a guess. */
const SIGHTS = [], WHOSE = [], VAGUE = []; let named = 0;
const whose = (o) => { for (let i = 0; i < named; i++) if (SIGHTS[i] === o) return WHOSE[i]; return null; };
/** The one under my dot as the looks have him in their list: a box is him on the glass, and no look. */
const inList = (b) => { const l = G.pose.others; if (l && b.id > 0) for (const o of l) if (o.id === b.id) return o; return G.pose.found || b; };
const vague = (v, o) => { for (let i = 0; i < named; i++) if (SIGHTS[i] === o) return VAGUE[i]; return true; };
/** Where GPS has him at this moment: from now on its MOVEMENT counts. */
function fixOf(v, m) { const me = mine(); m.gps = !!me && located(v) && north(); if (m.gps) { m.gx = posX(v) - me.x; m.gz = posZ(v) - me.z; } }
const E = { x: 0, z: 0, off: 99 };
/** Where he stands by all that is known while no camera has him -> E: metres from me, as my phone points, and how wrong that may be (one axis). Two answers, each weighed by how wrong it can be: where he was seen last,
 *  which gets worse as he and I walk; and where GPS has him, less the error it had when he was seen. That error lasts for a minute or two, so for that long it is the MOVEMENT of GPS that counts; and where it was further off than the two phones say, they are believed that much less. */
function standing(v, m, now) {
  const me = mine(), both = !!me && located(v) && north(), space = spaceOf(G.set), least = FLOOR[space.id] || 0, age = Math.max(0, now - m.on), way = m.way + Math.max(0, now - Math.max(sawAt, m.on)), had = m.kept && G.pose.ok !== false && age < 300;
  const gx = both ? posX(v) - me.x : 0, gz = both ? posZ(v) - me.z : 0, g = both ? (Math.max(least, me.acc) ** 2 + Math.max(least, v.acc || 20) ** 2) / GPS_K ** 2 : 99 * 99;
  if (!had) { E.x = gx; E.z = gz; E.off = Math.sqrt(g); return both; }
  const look = m.off ** 2, a = look + Math.min(Math.max(PACE, WALKS * space.fight) * way, space.fight ** 2), k = both && m.gps ? Math.exp(-age / DRIFT) : 0, wide = k ? Math.max(g, ((m.gx - m.x) ** 2 + (m.gz - m.z) ** 2) / 2) : g, b = look * k * k + wide * (1 - k * k) + 0.25, c = look * k, w = clamp((a - c) / (a + b - 2 * c), 0, 1);
  E.x = m.x + w * (gx - k * (m.gx - m.x) - m.x); E.z = m.z + w * (gz - k * (m.gz - m.z) - m.z); E.off = Math.sqrt((a * b - c * c) / (a + b - 2 * c)); return both;
}

export const Where = {
  /** Somebody who is really there, and not me. */
  real: (v) => G.world === 'ar' && !!v && !(v.bot > 0) && !v.isMe && v.id !== G.meId,
  clear() { had = new WeakMap(); sawAt = -1; Ties.clear(); },

  /** Every frame, after the one under the dot has a name: remember where the camera has whom, or else where his own camera puts him. cam: the camera of the picture. */
  see(now, cam = null) {
    const dt = sawAt < 0 ? 0 : Math.max(0, now - sawAt) / 2, step = G.pose.moving === false ? STANDS * dt : dt; sawAt = now; named = 0;
    px = cam ? 0.5 * View.w * cam.projectionMatrix.elements[0] : 0;
    for (const v of G.players.values()) { if (!Where.real(v)) continue; const o = known(v); if (!o || (o !== G.pose.box && !fresh(o, now))) continue; const m = memo(v), a = sight(o, m).yaw * DEG; m.no = o.id > 0 ? o.id : 0; m.at = m.on = o === G.pose.box ? now : o.at; m.way = 0;
      m.x = Math.sin(a) * m.dist; m.z = -Math.cos(a) * m.dist; m.off = CLEAR * m.dist; m.kept = !(o === G.pose.box && G.self.target.vague); fixOf(v, m); SIGHTS[named] = o === G.pose.box ? inList(o) : o; WHOSE[named] = v; VAGUE[named++] = !m.kept;
    }
    Ties.see(now, whose, vague);
    for (const v of G.players.values()) {
      if (!Where.real(v)) continue; const m = memo(v); if (m.at < now && now - m.at < LATELY && taken(v, m)) { m.at = -99; m.kept = false; } const t = now - m.at < BLINK ? null : Ties.place(v);
      if (t && t.at > m.on) { m.on = t.at; m.way = 0; m.x = t.x; m.z = t.z; m.yaw = wrap360(Math.atan2(t.x, -t.z) / DEG); m.dist = Math.hypot(t.x, t.z); m.off = t.off; m.kept = true; fixOf(v, m); } else if (m.on < now) m.way += step + (v.still ? STANDS * dt : dt);
    }
  },
  /** Where does he stand? For whatever hangs over him or marks his place: { x, z: arena, on my map, so that it lies that way as I see it; yaw; dist; off: how wrong that may be, metres; sure: SEEN, TOLD, or 0: then
   *  nothing may be shown there }. */
  place(v, now, out = { x: 0, z: 0, yaw: 0, dist: 0, off: 0, sure: 0 }) {
    const m = memo(v), o = now - m.at < LATELY ? m : guess(v, now, null);
    if (o) { const p = o === m ? m : sight(o, LOOK), a = p.yaw * DEG; E.x = Math.sin(a) * p.dist; E.z = -Math.cos(a) * p.dist; E.off = CLEAR * p.dist; out.sure = SEEN; } else { standing(v, m, now); const d = Math.hypot(E.x, E.z); out.sure = E.off < ENOUGH * (m.kept ? d : Math.min(d, spaceOf(G.set).radius)) ? TOLD : 0; }      // never seen, and further away than this place is wide: that is the error of GPS
    out.x = G.self.x + E.x; out.z = G.self.z + E.z; out.off = E.off; out.dist = Math.hypot(E.x, E.z); out.yaw = wrap360(Math.atan2(E.x, -E.z) / DEG); return out;
  },

  /** Where is he? shot: he has just hit me, and his phone pointed this way (degrees, as his own compass has it). -> { yaw: degrees, null = not known; dist: metres, always a guess at least; height: of the
   *  phone in his hands, metres; wide: metres; sure: SEEN, TOLD or 0 }. */
  of(v, now, shot = null, out = blank()) {
    const m = memo(v), n = north() && !v.adrift;
    if (shot !== null) { const p = Ties.points(v, shot); if (p !== null || n) { m.said = wrap360((p !== null ? p : shot) + 180); m.sway = p !== null ? AIM : SWAY; m.saidAt = now; } }      // our phones have seen each other: no compass is asked
    const said = (n || m.sway === AIM) && now - m.saidAt < RECENT ? m.said : null;
    if (now - m.at < LATELY && !(said !== null && Math.abs(angDiff(said, m.yaw)) > ASTRAY)) { out.yaw = m.yaw; out.dist = m.dist; out.height = m.height; out.wide = m.wide; out.sure = SEEN; return out; }
    const o = guess(v, now, said); if (o) return sight(o, out);
    standing(v, m, now); const g = Math.hypot(E.x, E.z), good = E.off < ENOUGH * g;
    out.height = HELD * TALL; out.wide = WIDTH; out.dist = good ? g : Math.max(2.5, Math.min(g > 0 ? g : 99, spaceOf(G.set).fight));
    out.yaw = said !== null ? wrap360(turned(said, E.x, E.z, E.off, m.sway)) : good ? wrap360(Math.atan2(E.x, -E.z) / DEG) : null; out.sure = out.yaw === null ? 0 : TOLD; return out;
  },

  /** The phone in his hands -> out [x, y, z] in the arena: beside the middle of him, on his right as he faces me, never before his face. */
  hand(p, out) { const a = p.yaw * DEG, s = Math.sin(a), c = Math.cos(a), k = p.wide / 4; out[0] = G.self.x + s * p.dist - c * k; out[1] = p.height; out[2] = G.self.z - c * p.dist - s * k; return out; },
  /** The ground half a metre before his feet, where my grenade goes off. */
  feet(p, out) { const a = p.yaw * DEG, d = Math.max(0.5, p.dist - FRONT); out[0] = G.self.x + Math.sin(a) * d; out[1] = 0; out[2] = G.self.z - Math.cos(a) * d; return out; },
};
