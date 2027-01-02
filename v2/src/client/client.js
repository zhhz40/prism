// Prism Tag v2 — the local player (movement, look, gunplay, hit claims) and the translation of host messages into
// G state and bus events. No DOM and no three.js: this file runs in Node for tests. Contract: SPEC.md 6.4, 4, 5, 7.
import {
  VERSION, TICK_HZ, EYE, BODY_R, BODY_H, HEAD_Y, HEAD_R, RULES, WEAPONS, DEFAULT_SLOTS, GADGETS, MODES, STREAKS, LINES,
  DROPS, SKINS, BEAM_IDS, BOOSTS, MARKS, PERKS, PERK_IDS, PICK_S, CHANCE, AT_SPOT, END_MOMENT, SIMPLE_GADGET, gunAt, levelForXp, livesOf, oneLife, noHeal, bossOf, BOSS_EVERY,
  spaceOf, BLADE, GUN_IDS, ZONES, zoneAt, zoomAt, readyName,
} from '../core/const.js';
import * as RealArena from '../core/arena.js';
import * as U from '../core/util.js';
import { bus } from '../core/bus.js';
import { View } from '../core/view.js';
import { G, resetSelf, resetMatch, isFoe, setPhase, gunOf, unplaced } from '../core/state.js';
import { commit, DEFAULT_CFG } from '../core/store.js';
import { BY_HAND, M_PIN, M_ARM, M_LEVER, M_AWAY, M_OVER, beginPrime, stepPrime, endPrime, stageOf } from '../core/throwing.js';
import { Playback } from './playback.js';
import { looksTo, matchOf, metres, together, holds, passed, MISFIT, FLOOR } from './sights.js';
import { Who, dyeOf } from './stands.js';
import { Cloth, aimsAt, dress, nowOf, seenAt, undress, isBeside } from './dress.js';
import { Where, SEEN } from './whereis.js';
import { Ties } from './ties.js';
import { makePhysics, throwAt, PLAN_N, NADE_R } from '../render/physics.js';
import { ITEMS, MAX_ARMED, MAX_COUNT, CHANCE_COST, owns, markOf, stock, takeBoosts, applyMatch, payChance, tally, matchXp as econXp } from '../core/economy.js';

const { DEG, clamp, lerp } = U;

const TICK = 1 / TICK_HZ;
const INTERP = 0.12;              // a host that does not say when a pose was taken: remote players are drawn this far in the past (s)
const SAMPLES = 6;                // ... and that many of its snapshots are kept per player. Everybody else: playback.js
const FIRE_BUFFER = 0.12;         // a trigger press this early still fires the moment the weapon is ready
const SWAP_LOCK = 0.2;            // a plain swap this soon after another is a wheel fluttering, not a wish
const ADS_TIME = 0.16;
const ANSWER_S = 3;               // s: gear the host has not answered by then was not used
const AIM_MAX = 90;               // the gadget aim point counts up to this distance (m)
const AIM_CLEAR = 0.35;           // ... and keeps this far from the fence and anything solid, so nothing lands inside it
const TURRET_CLEAR = 0.6;         // room a turret needs around its spot
const ACCEL = 34, FRICTION = 26;  // m/s^2
const TURRET_Y = 0.7, TURRET_R = 0.5;
const KICK_KEEP = { auto: 0.3, semi: 0.18 };   // share of every kick that stays in the view; the rest recovers by itself
const KICK_RISE = 42;             // 1/s: how fast a kick travels into the view
const BLOOM_SHOTS = 5, CALM_SHOTS = 20;   // bloom saturates after this many shots; one that steadies (bloom below zero) takes longer
const SPRAY_LEVEL = 10;           // shots after which the climb of a spray has mostly levelled off
const SPRAY_AR = 0.2;             // share of the spray that walks the shots off the dot where the phone is the aim (nothing can push that view)
const ZOOM_RATE = 14;             // 1/s: how fast the picture goes from one scope step to the other
const BOLT_SEE = 0.12;            // a bolt-action scope stays up this long after a shot, then drops while the bolt is worked
const BLADE_CONE = 40;            // degrees off the middle a swing still finds somebody
const MOVING = 2.2;               // m/s that counts as fully "on the move" for accuracy
/** Touch aim assist: look slow-down on target, the cone it fades over (deg), how close counts as "on target" for
 *  the HUD (deg), and how far a near miss is bent into the body (metres: base + per metre of range, capped). */
const ASSIST = { slow: 0.6, cone: 2.6, lock: 0.8, grow: 0.05, growPerM: 0.009, growMax: 0.22 };
/** Snapshot fields copied onto a player view. Anything that is not of its kind is ignored: the view stays usable. */
const SNAP_NUM = ['team', 'bot', 'x', 'z', 'yaw', 'pitch', 'hp', 'shield', 'energy', 'k', 'd', 'a', 'score', 'streak', 'lives'];
const SNAP_FLAG = ['ads', 'alive', 'guard', 'over', 'away'];
const SNAP_RARE = ['dark', 'adrift', 'still'];         // ... said only while they are so: not said means no
const SRC_NAME = { nade: 'grenade', rocket: 'rocket', strike: 'airstrike', turret: 'turret' };
const HEAL_SHOW = 0.4;            // G.self.healing stays on this long after my health last grew (s)
const HEAL_JUMP = 8;              // more health than this between two snapshots is a med kit or a respawn, not healing
// the announcer's own calls (SPEC 13.17)
const LOW_HP = 30, LOW_OK = 60;   // "health low" below the first, said again only after health was back at the second
const FLANK_GAP = 8, FLANK_SAME = 20;                     // s between two calls, and before the same side is called again
const FLANK_VIEW = 50, FLANK_BACK = 120;                  // degrees off my view: seen / to a side / behind
const CHEST = 1.1;                // where a body is hit when nobody says where (m up)
const HIT_Y = { head: HEAD_Y, body: CHEST, belly: 0.8, legs: 0.35 };
const TRY = { mode: 'ffa', world: 'sim', botCount: 3, botLevel: 1, mins: 60, lives: 0, fair: false, free: true };   // the range for trying a blaster (SPEC 14.9)

const own = (table, key) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const num = (v) => (Number.isFinite(v) ? v : 0);
/** A count from the host: a whole number from 0 to most. */
const count = (v, most) => clamp(Math.floor(num(v)), 0, most);
const vec3 = (a) => Array.isArray(a) && Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
const hasSpot = (q) => !!q && typeof q === 'object' && Number.isFinite(q.x) && Number.isFinite(q.z);
const zoneOf = (z) => (z === 'head' || own(ZONES, z) ? z : 'body');
const things = (list) => (Array.isArray(list) ? list.filter((q) => hasSpot(q) && typeof q.id === 'string') : []);

// ---------------------------------------------------------------------------------------------------------------
// Pure maths (exported for tests). Rays have unit directions; distances are along the ray.
// ---------------------------------------------------------------------------------------------------------------

/** Distance to a sphere: 0 when the origin is inside, Infinity when the ray misses or points away. */
export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = ox - cx, ly = oy - cy, lz = oz - cz;
  const c = lx * lx + ly * ly + lz * lz - r * r;
  if (c <= 0) return 0;
  const b = lx * dx + ly * dy + lz * dz;
  if (b >= 0) return Infinity;
  const disc = b * b - c;
  return disc < 0 ? Infinity : -b - Math.sqrt(disc);
}

/** Distance to an upright capped cylinder (axis at cx,cz from y = 0 to y = h): 0 inside, Infinity on a miss. */
export function rayCylinder(ox, oy, oz, dx, dy, dz, cx, cz, r, h) {
  const lx = ox - cx, lz = oz - cz, c = lx * lx + lz * lz - r * r;
  if (c <= 0 && oy >= 0 && oy <= h) return 0;
  let best = Infinity;
  const a = dx * dx + dz * dz, b = lx * dx + lz * dz;
  if (c > 0 && b < 0 && a > 1e-12) {                     // the wall, entered from outside
    const disc = b * b - a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a, y = oy + dy * t;
      if (y >= 0 && y <= h) best = t;
    }
  }
  const cap = oy > h && dy < 0 ? h : oy < 0 && dy > 0 ? 0 : null;   // the lid facing the origin, if any
  if (cap !== null) {
    const t = (cap - oy) / dy, px = lx + dx * t, pz = lz + dz * t;
    if (px * px + pz * pz <= r * r && t < best) best = t;
  }
  return best;
}

let zoneOut = 'body';
/** A standing player's hit volumes (body cylinder + head sphere), k times life size (a boss), optionally grown. Sets
 *  zoneOut: 'head', or what part of the body the ray enters by its height there (SPEC 14.2). */
function bodyT(ox, oy, oz, dx, dy, dz, px, pz, grow, k) {
  const body = rayCylinder(ox, oy, oz, dx, dy, dz, px, pz, BODY_R * k + grow, BODY_H * k);
  const head = raySphere(ox, oy, oz, dx, dy, dz, px, HEAD_Y * k, pz, HEAD_R * k + grow * 0.5);
  zoneOut = head <= body ? 'head' : zoneAt(oy + dy * body, k);
  return head <= body ? head : body;
}
/** Ray against a player standing at (px,pz): {t, zone: 'head'|'body'|'belly'|'legs'} for the nearer volume, or null.
 *  size = the scale of the whole figure (BOSSES[].size; everyone else is 1). */
export function rayBody(ox, oy, oz, dx, dy, dz, px, pz, grow = 0, size = 1) {
  const t = bodyT(ox, oy, oz, dx, dy, dz, px, pz, grow, size);
  return t === Infinity ? null : { t, zone: zoneOut };
}

/** Unit vector offDeg away from the aim (yaw, pitch), leaning towards roll radians (0 = right, pi/2 = up). */
export function spreadDir(yaw, pitch, offDeg, roll, out = [0, 0, 0]) {
  const y = yaw * DEG, p = pitch * DEG, sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p);
  const k = Math.tan(offDeg * DEG), a = Math.cos(roll) * k, b = Math.sin(roll) * k;
  // forward (sy cp, sp, -cy cp) + a * right (cy, 0, sy) + b * up (-sy sp, cp, cy sp)
  const x = sy * cp + a * cy - b * sy * sp, h = sp + b * cp, z = -cy * cp + a * sy + b * cy * sp;
  const n = 1 / Math.sqrt(x * x + h * h + z * z);
  out[0] = x * n; out[1] = h * n; out[2] = z * n;
  return out;
}

/** Direction of pellet i of n inside a cone of half-angle deg. A single pellet is uniform over the disc; a blast
 *  puts one pellet near the centre and the rest in an even ring, so it always covers its cone. */
export function pelletDir(yaw, pitch, deg, i, n, rng, out = [0, 0, 0]) {
  let r, roll;
  if (n <= 1) { r = Math.sqrt(rng()); roll = rng() * 2 * Math.PI; }
  else if (i === 0) { r = 0.3 * Math.sqrt(rng()); roll = rng() * 2 * Math.PI; }
  else { r = Math.sqrt(0.2 + 0.8 * rng()); roll = ((i - 1 + rng()) / (n - 1)) * 2 * Math.PI; }
  return spreadDir(yaw, pitch, deg * r, roll, out);
}

/** The walk of a held trigger (SPEC 14.2): how far shot n (0 = the first) lies off the first one, in degrees
 *  [right, up]. It climbs and levels off while it swings from side to side: the same shots, the same path, always. */
export function sprayAt(w, n, out = [0, 0]) {
  const p = w.spray;
  if (!p || !(n > 0)) { out[0] = 0; out[1] = 0; return out; }
  out[0] = w.kick[1] * p.side * p.turn * 0.25 * Math.sin((2 * Math.PI * n) / p.turn) * Math.min(1, n / p.turn);
  out[1] = w.kick[0] * p.up * SPRAY_LEVEL * (1 - Math.exp(-n / SPRAY_LEVEL));
  return out;
}
/** A sniper with a bolt to work after every shot: its scope comes down for that (SPEC 14.6). */
export const boltAction = (w) => w.fam === 'sniper' && !w.auto && w.gap >= 0.8;

const located = U.located;
const SIZE_ERR = 1.6;         // nobody looks nearer than they are, but for this factor
/** Can the person in the sights be somebody who is d metres away, give or take `slack`? Not if they look much further away than that
 *  (sights.js looksTo): that is a walker behind the wall a friend stands behind. */
const couldBe = (q, d, slack) => !(q.mode !== 'gps' && q.seen === true && q.size > 0) || q.size <= looksTo(d + slack, q.part || 0);

const MATE = 0.6;             // a team-mate must fit this much better than any opponent before the shot is taken to be at them: I pull the trigger at opponents
const KEEPS = 0.3;            // camera only: what the name of a moment ago is worth
const FACE = 45;              // degrees: two compasses that point at each other, each a little wrong
const FIT = [0, 0];
/** The camera shows a person and how far away they are: who is it? q.lead: how much better (logarithm) they fit than the next one, a team-mate or an opponent.
 *  Camera only: no position is asked for, and the name they had a moment ago counts for little: enough not to blink, too little to keep a wrong one (tried on whole matches played in numbers). */
function whoIsIt(q) {
  const cam = q.mode === 'cam', limit = q.limit || MISFIT, size = q.size > 0 ? q.size : q.near, part = q.size > 0 ? q.part || 0 : 0, me = cam ? null : q.me, heading = q.heading == null ? null : q.heading, only = q.foes.length === 1;
  let best = null, top = -Infinity, next = -Infinity, foe = -Infinity, mate = -Infinity; const all = heading !== null && !!q.beside && q.beside.length > 0;
  if (all) together(me, heading, size, part, q.beside, [q.foes, q.mates, q.gone], q.floor, q.dye);      // more than one person in the picture: the names have to fit all of them
  for (const o of q.foes) {
    if (me && located(o)) { const d = U.dist2(me.x, me.z, o.x, o.z), slack = (me.acc || 20) + (o.acc || 20); if (!only && !o.tie && (d > q.range + slack || !couldBe(q, d, slack))) continue; }
    matchOf(me, heading, o, size, part, FIT, q.floor, q.dye);
    if (!only && FIT[1] > limit) continue;
    if (all) FIT[0] = o.all; const held = cam ? clamp(o.held || 0, 0, KEEPS) : o.held || 0, l = FIT[0] + held;
    if (l > top + 1e-9 || (l > top - 1e-9 && o.hp < best.hp)) { next = top; top = l; best = o; } else if (l > next) next = l;      // nothing tells them apart: the weaker one
    foe = Math.max(foe, FIT[0] + Math.max(0, held));                  // "I have swung to somebody else" chooses between opponents. It speaks for no team-mate: where I took them for one, the real one would get no shot
  }
  if (q.mates) for (const o of q.mates) { matchOf(me, heading, o, size, part, FIT, q.floor, q.dye); if (FIT[1] <= limit) mate = Math.max(mate, all ? o.all : FIT[0]); }
  q.lead = Math.max(0, top - Math.max(next, mate)); return mate > foe + MATE ? null : best;
}

/** No detector, and a duel so close that GPS cannot tell where they are: they point at me while I point at them, says the compass of both phones. */
function faces(o, q) {
  const me = q.me, near = !me || !located(o) || U.dist2(me.x, me.z, o.x, o.z) < (me.acc || 20) + (o.acc || 20);
  return near && Number.isFinite(o.yaw) && Math.abs(U.angDiff(o.yaw, q.heading + 180)) <= FACE;
}
/** How far (degrees) an opponent d metres away may be off the compass and still be meant, with what both phones' GPS cannot tell (slack). */
const coneOf = (d, slack, cone) => clamp(clamp(Math.atan2(slack * 0.6 + 2, Math.max(1, d)) / DEG, 20, 55) * cone, 10, 70);
/** The only opponent left is not that way, says GPS, and somebody who is out is: then it is them the camera shows, and nobody gets the shot. */
function elsewhere(foe, q) {
  const me = q.me;
  if (q.mode === 'cam' || !me || q.heading == null || !located(foe) || !q.mates) return false;
  return q.mates.some((o) => {
    if (!located(o)) return false;
    const d = U.dist2(me.x, me.z, o.x, o.z), slack = (me.acc || 20) + (o.acc || 20);
    return Math.abs(U.angDiff(U.bearing(me.x, me.z, o.x, o.z), q.heading)) < coneOf(d, slack, q.cone) && couldBe(q, d, slack);
  });
}
/** Real-world victim: which opponent is the phone pointing at? Port of v1 resolveVictim to arena metres.
 *  q = { me: {x, z, acc} | null (no GPS fix), heading: compass degrees | null, foes: [{id, x, z, acc, hp}],
 *        range (m), cone (weapon multiplier), mode: 'both'|'cam'|'gps', seen: true|false|null (camera),
 *        size: how far away (m) the person in the sights is by their size in the picture, 0 = cannot tell,
 *        near: the same as a guess for somebody whom the edge of the picture cuts off (G.pose.box.away), 0 = no guess,
 *        part: 0 = the picture shows all of them .. 1 = head and shoulders .. 2.2 = a head (sights.js partOf),
 *        mates: [{id, x, z, acc}] who else could be standing there (team-mates, and opponents who are out); a foe's `held`: how much more likely (logarithm) it
 *        is them, or less, because of who got the tags of the last seconds (sights.js holds); floor: metres, no phone is believed to be more exact
 *        than that when the camera asks who it sees; limit: how badly somebody may fit and still be them (MISFIT);
 *        beside: who else the same look shows [{yaw, m, part, away}], gone: [{x, z, acc}] who is out and may be one of those (sights.js together);
 *        a player's `aims`: how likely it is that they aim at me (camera only: sights.js facing), `top`: their number in outfit.js; dye: how likely each number is by what the person in the sights wears, or null;
 *        odd: it is nobody of us, and has the white mark that says so (dress.js) }.
 *  Returns one of q.foes or null, and says in q.lead how sure that is (Infinity: it can be nobody else). A foe with acc null (or >= 500) has no known position.
 *  When the camera shows somebody and how large they are, the best match gets the tag (sights.js matchOf): in a room GPS says nothing about who is
 *  where, and refusing whoever is not "that way" lost every third shot among three friends. Camera only asks no position at all: there the compasses say who it is. Nobody fits at all: no player, a passer-by. */
export function resolveVictim(q) {
  const foes = q.foes; q.lead = Infinity;
  if (!foes.length) return null;
  const seen = q.mode === 'gps' ? null : q.seen;
  if (q.mode !== 'gps' && seen === false) return null;           // the camera works and nobody is in the sights
  const me = q.me;
  if (seen === true && q.odd) return null;                       // somebody who wears nothing that one of us wears
  const told = q.mode === 'cam' && !!q.dye && !!q.mates && q.mates.some((o) => o.top >= 0 && q.dye[o.top] > 0.8);      // one opponent left: only the clothes can say that this is a team-mate
  if ((q.mode === 'both' || (q.mode === 'cam' && (foes.length > 1 || told))) && seen === true && (q.size > 0 || q.near > 0)) return whoIsIt(q);
  if (q.mode !== 'cam' && me && q.heading != null) {
    let best = null, low = Infinity;
    for (const o of foes) {
      if (!located(o)) continue;
      const d = U.dist2(me.x, me.z, o.x, o.z), slack = (me.acc || 20) + (o.acc || 20);
      if (d > q.range + slack || !couldBe(q, d, slack)) continue;
      const off = Math.abs(U.angDiff(U.bearing(me.x, me.z, o.x, o.z), q.heading)), tol = coneOf(d, slack, q.cone);
      // prefer the nearer of two players on one line, unless the person in the sights is much too large to be them
      const wrong = seen === true && q.size > 0 && d > slack ? Math.max(0, Math.log((d - slack) / SIZE_ERR / q.size)) : 0;
      const score = off / tol + d / (q.range * 2) + 2 * wrong;
      if (off < tol && score < low) { low = score; best = o; }
    }
    if (!best && seen === true) {                                 // point blank: bearings are noise, the camera decides
      const near = foes.filter((o) => { const d = located(o) ? U.dist2(me.x, me.z, o.x, o.z) : Infinity, slack = (me.acc || 20) + (o.acc || 20); return d < Math.min(slack, 12) && couldBe(q, d, slack); });
      if (near.length === 1) best = near[0];
    }
    if (best) return best;
  }
  if (seen === null && q.mode !== 'cam' && q.heading != null && foes.length === 1 && faces(foes[0], q)) return foes[0];
  if (seen === true && foes.length === 1) return elsewhere(foes[0], q) ? null : foes[0];         // duel: the person in the sights can only be one player
  if (q.mode === 'cam' && seen === true) { q.lead = 0; return foes.reduce((a, b) => (b.hp < a.hp ? b : a)); }
  return null;
}

/** 'win' | 'lose' | 'draw' for the player with this id and team. */
export function matchOutcome(result, meId, team) {
  const w = result.winner || {}, mode = own(MODES, result.mode) || MODES.ffa;
  // ended from the menu, or the host was lost in the middle of it: paid for what was done, no win (SPEC 13.11)
  if (result.reason === 'quit' || result.reason === 'lost') return 'draw';
  // Last Stand: holding out to the whistle is the win - for a squad that cleared a wave, not for sitting the clock out
  if (mode.coop) return result.reason === 'time' && result.waves >= 1 ? 'win' : 'lose';
  // a tied free for all names who shares the top (winner.ids): it is their draw, everyone below them lost
  if (w.draw) return !mode.teams && Array.isArray(w.ids) && !w.ids.includes(meId) ? 'lose' : 'draw';
  return (mode.teams ? !!w.team && w.team === team : w.id != null && w.id === meId) ? 'win' : 'lose';
}

/** XP earned by one board row (0 without a row: spectators earn nothing). One copy of the rule: core/economy.js
 *  (short rounds pay their share for playing and winning, bosses pay in Last Stand, every count is capped). */
export const matchXp = (result, row, outcome) => econXp(result, row, outcome);

// ---------------------------------------------------------------------------------------------------------------
// Session state private to this module
// ---------------------------------------------------------------------------------------------------------------

let ctx = null, hooked = false;
/** The geometry in use: core/arena.js, or ctx.Arena when the caller hands one in (tests stand blockers on the open range). */
let Arena = RealArena;
const FOOT = [0, 0];                                    // where a turret can stand
const L = { rng: Math.random, toss: null, list: [], said: {}, slots: null, mk: null, sendAt: 0, mark: 0, snapT: 0, shotN: 0, hid: '', hidAt: 0 };
const D = [0, 0, -1];                                   // scratch ray direction
const TARGET = { id: null, dist: 0, zone: 'body', vague: false };     // reused for G.self.target; vague: two of us fit about as well, no name is said
const STRUCK = new Map();                               // turret id -> {dmg, kill}: my hits in the host batch being read
const anonPid = 'anon' + U.uid(8);
const SHOWN = { at: -9, yaw: 0, pitch: 0, look: 0, tilt: 0 };    // the picture on the glass: when it was drawn, where its dot is, and where the phone looked (without the kick)
/** Where the player aimed when they pulled: at the dot of the picture they saw. In the 17 to 67 ms until the next one the phone may turn by several degrees. null: no phone is the aim, or no picture yet. */
const onGlass = (now) => (G.pose.ok && now >= SHOWN.at && now - SHOWN.at < 0.3 ? SHOWN : null);
let missT = 0, bentT = 0;

function resetGun() {
  OPEN.length = HELD.length = 0;
  Object.assign(L, {
    held: false, pressAt: -9, steady: false, cold: false, swapAt: -9, bloom: 0, spray: 0, sprayPhase: 0,
    burst: 0, burstAt: 0,         // shots a pulled burst still owes, and when the next one leaves
    windAt: 0, heavyAt: -9, adsWas: null,   // when a heavy swing lands (0 = none on its way), when one was asked for; Scope as it was last frame (null = not known)
    step: 1, mag: 0,              // scope step asked for while Scope is held, and the magnification on its way there (0 = start at the step)
    pendUp: 0, pendSide: 0, keepUp: 0, keepSide: 0, turnUp: 0, turnSide: 0, slow: 1,
    nextUp: null, flew: [], sentTo: null, open: 0,   // the weapon asked for while a grenade was on its way out of the hand (-1 = the last one); when my grenades left it that the host has not answered; where the last gear was sent; uses without an answer
    ready: {},                    // blaster id -> when its own gap since its last shot is over (a swap does not reset it)
  });
}
function resetRound() {
  resetGun(); Where.clear(); undress();
  Object.assign(L, {
    placed: false, drift: 0, arLive: false, snapT: 0, at: 0, sendAt: 0, counted: 0, cdAt: null, gadgetAt: -9, energyHold: 0, noteAt: -9,
    victim: null, vague: false, victimAt: -9, victimW: '', vainId: 0, vainAt: -9, vainN: 0, boomAt: -9, boomX: 0, boomZ: 0, confirmTo: null, confirmAt: -9, confirmKill: false,
    headshot: false, spoke: false, settled: false, matchN: null, healAt: -9,
    rIn: false, rMost: 0, rMates: 0, rFoes: 0, rOut: false, rLast: false, rDuel: false, rHurt: false, rFaced: false,
    lowSaid: false, flankAt: -99, flankLine: null, waveN: 0, bossKind: null, bossAt: -9, halfFor: null, hid: '', hidAt: 0,
    heads: 0, best: 0, bosses: 0,                                  // what the events said of this match so far (endLocal)
    seen: [],                                                      // my throws at a friend that have not gone off yet (seenThrow)
  });
  L.list.length = 0; for (const o of FOLK) o.at = -9;
}

const send = (msg) => { const net = ctx && ctx.mods && ctx.mods.Net; if (net && typeof net.send === 'function') net.send(msg); };
const rumble = (ms) => { const inp = ctx && ctx.mods && ctx.mods.Input; if (inp && typeof inp.rumble === 'function') inp.rumble(ms); };
const inMatch = () => G.phase === 'countdown' || G.phase === 'play';
const canAct = () => G.phase === 'play' && !G.paused && !!G.self && G.self.alive;
const assistOn = () => !!((G.cfg || DEFAULT_CFG).aimAssist && G.input.touch);
const myTeam = () => { const v = G.players.get(G.meId); if (v) return v.team; const p = G.lobby.players.find((q) => q && q.id === G.meId); return p ? p.team : 0; };

/** Wall clock in ms (the economy keeps calendar days). ctx.wall can stand in for it. */
const wall = () => (ctx && typeof ctx.wall === 'function' ? ctx.wall() : Date.now());
const markOk = (v) => (v === 2 || v === 3 ? v : 1);
/** The numbers of one of my blasters, upgrades included (SPEC 12.4). */
const myGun = (id) => gunAt(id, G.self && G.self.marks ? G.self.marks[id] : 1);
const quick = (s) => (s.boosts && s.boosts.includes('hands') ? BOOSTS.hands.reload : 1);

/** A boost list: known ids, each once, at most MAX_ARMED; in a fair match only boosts that do not touch the fight. */
function cleanBoosts(list, fair) {
  const out = [];
  if (Array.isArray(list)) for (const id of list) if (own(BOOSTS, id) && !out.includes(id) && out.length < MAX_ARMED && (!fair || BOOSTS[id].fair === true)) out.push(id);
  return out;
}
const loadoutLook = (p) => ({
  skin: typeof p.skin === 'string' && owns(p, 'f:' + p.skin) ? p.skin : SKINS[0].id,
  beam: typeof p.beam === 'string' && owns(p, 't:' + p.beam) ? p.beam : BEAM_IDS[0],
});
/** What my profile may bring to a match: only things it owns. Two different owned blasters (else the two starters)
 *  with their upgrade marks, the finish and beam it wears, the armed boosts it has in stock. */
function loadout(p) {
  p = p || {};
  if (G.tryOut) {                                                  // on trial (SPEC 14.9): that blaster as it comes, and nothing of mine is used up
    const id = GUN_IDS.includes(G.tryOut) ? G.tryOut : DEFAULT_SLOTS[0];
    return { ...loadoutLook(p), slots: [id, id === 'spark' ? DEFAULT_SLOTS[0] : 'spark'], mk: [1, 1], use: [] };
  }
  const a = Array.isArray(p.slots) ? p.slots : [];
  const mine = a.length === 2 && a[0] !== a[1] && a.every((id) => GUN_IDS.includes(id) && owns(p, 'b:' + id));
  const slots = mine ? a.slice() : DEFAULT_SLOTS.slice();
  return {
    slots, mk: slots.map((id) => (owns(p, 'b:' + id) ? markOf(p, id) : 1)),
    ...loadoutLook(p),
    use: cleanBoosts(p.use, false).filter((id) => stock(p, id) > 0),
  };
}
function cleanName(p) {
  const name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 14);
  return name || readyName(String(p.pid || anonPid));
}
function say(line) {
  const text = own(LINES, line);
  if (!text || G.now - (L.said[line] || -9) < 1) return;          // the host and this client may both call a line
  if (line === 'drop' && oneLife(G.set) && !G.self.alive) return; // out for this round, or in the next one: nothing for me
  L.said[line] = G.now; L.spoke = true;
  bus.emit('say', { line, text });
}
function note(text) {
  if (G.now - L.noteAt < 1.2) return;
  L.noteAt = G.now;
  bus.emit('toast', { text, kind: 'warn' });
}
function relist() { L.list.length = 0; for (const v of G.players.values()) L.list.push(v); }

// ---------------------------------------------------------------------------------------------------------------
// Local player: look, movement, weapon handling
// ---------------------------------------------------------------------------------------------------------------

function setDir(yaw, pitch) {
  const y = yaw * DEG, p = pitch * DEG, c = Math.cos(p);
  D[0] = Math.sin(y) * c; D[1] = Math.sin(p); D[2] = -Math.cos(y) * c;
}

function place(x, z, yaw) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return;
  const s = G.self, c = Arena.collide(G.world, x, z);
  s.x = c.x; s.z = c.z; s.vx = 0; s.vz = 0; s.speed = 0;
  if (Number.isFinite(yaw)) { s.yaw = U.wrap360(yaw); s.pitch = 0; }
}

/** Nothing is aimed: the scope is down and the picture is as wide as it gets, at once. */
// ---------------------------------------------------------------------------------------------------------------
// The throw by hand (core/throwing.js): the button pressed takes the blaster down and the grenade up, the button let go
// throws it. It is used (and paid for) the moment it leaves the hand, so whatever comes between costs nothing.
// ---------------------------------------------------------------------------------------------------------------

/** What is in my hand. Bus `prime` {op, g, mine}: start, pin (the ring is off), lever (it springs), throw (it is away), then
 *  over (the blaster comes up), or cancel (put away, nothing thrown). */
const sayPrime = (op, g) => bus.emit('prime', { op, g, mine: true });
/** The blaster comes up with its own draw. */
function raise(s, now) {
  const w = gunOf(s);
  s.drawDur = w.draw; s.drawUntil = now + w.draw; s.nextFire = Math.max(s.drawUntil, L.ready[w.id] || 0);
}
/** Hands off the grenade: nothing is thrown, nothing is spent. */
function dropPrime(s) {
  const p = s.prime, g = p.g;
  if (!p.on) return;
  const out = p.out;
  endPrime(p); L.nextUp = null;
  if (s.alive) raise(s, G.now);
  sayPrime(out ? 'over' : 'cancel', g);
}
/** Is there energy for it? If not, the player is told. */
function affords(g, s) {
  if (s.energy >= g.cost) return true;                               // the simple screen's grenade: the HUD says none is ready (SPEC 13.14)
  if (g.id === SIMPLE_GADGET && !(G.cfg && G.cfg.controls === 'pro')) bus.emit('need', { g: g.id }); else note(g.name + ' needs ' + g.cost + ' energy.');
  return false;
}
function startPrime(id, now) {
  const s = G.self, p = s.prime;
  if (!canAct() || (p.on && !p.out) || !affords(GADGETS[id], s)) return false;
  beginPrime(p, id, now);
  hipFire(s);
  s.reloadUntil = 0; s.reloadDur = 0;                              // a reload that is running stops, as a swap stops it
  L.bloom = 0; L.spray = 0; L.steady = false; L.burst = 0; L.windAt = 0; L.heavyAt = -9; L.pressAt = -9; L.nextUp = null;
  sayPrime('start', id);
  return true;
}
function stepThrow(now, s, inp) {
  const p = s.prime, g = p.g;
  if (!p.on) return;
  if (!canAct()) return dropPrime(s);
  const m = stepPrime(p, now, inp.gadgetHold === g);
  if (m & M_PIN) { sayPrime('pin', g); rumble(10); }
  if (m & M_ARM && !affords(GADGETS[g], s)) return dropPrime(s);      // spent meanwhile, by the host's count: nothing leaves the hand
  if (m & M_LEVER) sayPrime('lever', g);
  if (m & M_AWAY) {
    const next = L.nextUp;
    L.nextUp = null;
    if (Client.useGadget(g)) { sayPrime('throw', g); rumble(25); fly(g, s, now); } else { p.out = false; dropPrime(s); }       // refused: it never left the hand
    if (next !== null) Client.swap(next < 0 ? undefined : next);
  }
  if (m & M_OVER) { raise(s, now); sayPrime('over', g); }
}
/** My grenade is in the air from the moment it leaves the hand (SPEC 14.14): it starts where the hand is drawn, flies to
 *  where I aimed, and the host's word for it, however late, starts no second one. The blast is the host's. */
function fly(g, s, now) {
  const h = L.toss || letGo(s);
  L.flew.push(now);
  const e = { by: G.meId, g, from: h.from, to: L.sentTo.slice(), dur: GADGETS[g].flight, d: null, speed: null, maxT: null, turn: h.turn, mine: true };
  if (L.toss) { e.plan = PLAN; e.knocks = h.knocks; }                // the whole way, as it was flown (whoever draws it copies it), and when it knocks
  L.toss = null; bus.emit('gadget', e);
  outLine(g);
}
/** Where the hand lets go of it, as it is drawn. */
function letGo(s) {
  const vm = ctx && ctx.mods && ctx.mods.Viewmodel, from = [s.x, EYE - 0.2, s.z], turn = [0, 0, 0, 1];
  return { from, turn: vm && vm.thrownFrom && vm.thrownFrom(from, turn) ? turn : null };
}
/** In a real room this phone alone knows what a throw meets on its way: it flies it here, once, and tells the host the place where it came to rest (SPEC, real
 *  things in the rules). spot: what I aim at -> where it lies, and how high. */
const PLAN = new Float32Array(PLAN_N * 3), REST = [0, 0, 0], AIR = makePhysics([], null, () => theRoom());
function flyReal(g, s, spot) {
  const h = L.toss = letGo(s), f = h.from; throwAt(PLAN, AIR, f[0], f[1], f[2], spot.x, spot.y, spot.z, g.flight, g.fuse, NADE_R, REST, spot.flat, h.knocks = []);
  // one that rolls on past the reach of the throw or the edge of the field stops there, as the host has it
  const most = Arena.AR_RADIUS - 1; for (let i = 0; i < PLAN.length; i += 3) { const k = Math.min(1, g.range / Math.max(1, Math.hypot(PLAN[i] - s.x, PLAN[i + 2] - s.z))); PLAN[i] = s.x + (PLAN[i] - s.x) * k; PLAN[i + 2] = s.z + (PLAN[i + 2] - s.z) * k; const e = Math.min(1, most / Math.max(1, Math.hypot(PLAN[i], PLAN[i + 2]))); PLAN[i] *= e; PLAN[i + 2] *= e; }
  const end = PLAN.length - 3; spot.x = PLAN[end]; spot.y = Math.min(REST[1], 2.2); spot.z = PLAN[end + 2];
}
/** A friend in the sights: the rules know them by GPS, and the host measures the blast to that place. My room would stop the grenade at the wall behind them, metres from it (SPEC 18.4): it goes to
 *  their place as it does without real cover, in the picture too. */
const aimsAtPerson = (s) => { const v = s.target && G.players.get(s.target.id); return !!v && !(v.bot > 0) && !v.perk; };
/** What I see of it: it flies to the friend before me, not to the place the rules have (SPEC 13.24). Both places are kept until the host's blast for this throw comes (onBoom). */
function seenThrow(g, s, now) {
  const v = G.players.get(s.target.id), w = Where.of(v, now); if (w.sure !== SEEN) { if (!unplaced(v)) return; w.yaw = s.yaw; }      // no look of them: where the rules have them, or straight ahead
  const at = now + g.flight + g.fuse, to = Where.feet(w, [0, 0, 0]); L.seen.push({ kind: g.id, x: L.sentTo[0], z: L.sentTo[2], to, from: at - 0.5, until: at + ANSWER_S }); L.sentTo = to;
}
/** The blast of a throw of mine at a friend: where I saw it come down. Anybody else's: where the host has it. */
function seenBoom(e) {
  while (L.seen.length && G.now > L.seen[0].until) L.seen.shift();
  const i = L.seen.findIndex((q) => q.kind === e.kind && G.now > q.from && U.dist2(q.x, q.z, e.p[0], e.p[2]) < 0.3); return i < 0 ? e.p : [L.seen[i].to[0], e.p[1], L.seen.splice(i, 1)[0].to[2]];
}
/** SPEC 13.17: my own grenade or flash is called as it leaves my hand. */
function outLine(g) { if (g === 'nade') say('nade_out'); else if (g === 'flash') say('flash_out'); }

function hipFire(s) { s.ads = 0; s.adsOn = false; s.zoomLv = 0; s.zoom = 1; L.step = 1; L.mag = 0; }

function revive() {
  const s = G.self;
  s.alive = true; s.hp = RULES.hp; s.respawnAt = 0; s.killedBy = null; s.guard = false; s.blindUntil = 0; L.lowSaid = false;
  for (const id of s.slots) s.ammo[id] = myGun(id).mag;
  s.reloadUntil = 0; s.reloadDur = 0; s.nextFire = 0; s.drawUntil = 0; s.drawDur = 0; s.kickPitch = 0; s.kickYaw = 0;
  L.energyHold = 0; L.open = 0;
  hipFire(s); endPrime(s.prime);
  L.healAt = -9;
  resetGun();
}

function die(now, byName) {
  const s = G.self;
  if (!s.alive) { if (byName) s.killedBy = byName; return; }      // the snapshot got here first: only add the name
  s.alive = false; s.hp = 0; s.shield = 0; s.overcharge = 0; s.killedBy = byName; s.healing = false;
  s.reloadUntil = 0; s.adsOn = false; s.zoomLv = 0; s.vx = 0; s.vz = 0; s.speed = 0; s.target = null;
  // counted lives (Last Stand, a one-life round): the last one gone means out, and nothing counts down
  if (livesOf(G.set)) { s.lives = Math.max(0, s.lives - 1); s.respawnAt = s.lives > 0 ? now + RULES.respawn : 0; }
  else s.respawnAt = now + RULES.respawn;
  L.pressAt = -9; L.healAt = -9; L.burst = 0; L.windAt = 0;
  dropPrime(s);
  rumble(220);
}

/** Feed the kick into the view over a few frames, then let the recoverable part settle back. */
function recoil(dt, now, s, w) {
  const rise = 1 - Math.exp(-dt * KICK_RISE);
  let up = L.pendUp * rise, side = L.pendSide * rise;
  L.pendUp -= up; L.pendSide -= side; s.kickPitch += up; s.kickYaw += side;
  const keepUp = L.keepUp * rise, keepSide = L.keepSide * rise;
  L.keepUp -= keepUp; L.keepSide -= keepSide; up += keepUp; side += keepSide;
  if (now - s.lastShot > (w.auto ? 0.04 : 0.1)) {                  // a beat at the top of the kick, then it settles
    const settle = 1 - Math.exp(-dt * clamp(6 / Math.sqrt(w.kick[0]), 3.5, 9));
    const backUp = Math.abs(s.kickPitch) < 0.01 ? s.kickPitch : s.kickPitch * settle;
    const backSide = Math.abs(s.kickYaw) < 0.01 ? s.kickYaw : s.kickYaw * settle;
    s.kickPitch -= backUp; s.kickYaw -= backSide; up -= backUp; side -= backSide;
  }
  L.turnUp = up; L.turnSide = side;
}

const STEADY = 0.72;              // share of kick and spray left when aiming
const WALK = [0, 0], WALK2 = [0, 0];
/** The kick of one shot. A blaster with a spray path climbs along it, the same way every time; the others jump a little
 *  differently with every pull. */
function kick(s, w) {
  if (G.pose.ok) return;                                           // the phone is the aim (both worlds): nothing else moves the view (SPEC 11.3). The kick is in the weapon, the spray and the hand
  const steady = lerp(1, STEADY, s.ads);
  let up, side;
  if (w.spray) {
    sprayAt(w, L.spray, WALK); sprayAt(w, L.spray + 1, WALK2);
    up = (WALK2[1] - WALK[1]) * steady; side = (WALK2[0] - WALK[0]) * steady;
  } else {
    const climb = lerp(1, 0.45, Math.min(1, L.spray / 10));                // long sprays level off
    up = w.kick[0] * steady * climb * (0.9 + 0.2 * L.rng());
    side = w.kick[1] * steady * (0.55 * Math.sin(L.spray * 1.25 + L.sprayPhase) + 0.45 * (L.rng() * 2 - 1));
  }
  const keep = w.auto ? KICK_KEEP.auto : KICK_KEEP.semi;
  L.pendUp += up * (1 - keep); L.keepUp += up * keep;
  L.pendSide += side * (1 - keep); L.keepSide += side * keep;
}

function look(s, w, inp) {
  const pose = G.pose;
  if (G.world === 'ar' && pose.ok) {                               // the phone is the blaster
    s.yaw = U.wrap360(num(pose.yaw) + s.kickYaw); s.pitch = clamp(num(pose.pitch) + s.kickPitch, -80, 80);
    return;
  }
  const scale = lerp(1, (G.cfg || DEFAULT_CFG).adsSens || 1, s.ads) / s.zoom * L.slow;
  if (pose.ok) {                                                   // the training range on a phone: the phone is the blaster here too
    // Its tilt is the view's tilt (level phone = level view, so the horizon never drifts) and every degree it turns
    // turns the view one degree: never scaled by a sensitivity, the scope or the aim assist.
    s.yaw = U.wrap360(s.yaw + num(inp.aimX) + L.turnSide); s.pitch = clamp(num(pose.pitch) + s.kickPitch, -80, 80);
    return;
  }
  const turn = num(inp.lookX) * scale, tilt = num(inp.lookY) * scale;
  // steering against the kick uses it up, so the view does not dip below the target when the kick settles
  if (tilt * s.kickPitch < 0) s.kickPitch -= Math.sign(s.kickPitch) * Math.min(Math.abs(s.kickPitch), Math.abs(tilt));
  if (turn * s.kickYaw < 0) s.kickYaw -= Math.sign(s.kickYaw) * Math.min(Math.abs(s.kickYaw), Math.abs(turn));
  s.yaw = U.wrap360(s.yaw + turn + L.turnSide); s.pitch = clamp(s.pitch + tilt + L.turnUp, -80, 80);
}

function moveYard(dt, s, w, inp, free) {
  let mx = free ? clamp(num(inp.mx), -1, 1) : 0, mz = free ? clamp(num(inp.mz), -1, 1) : 0;
  const push = Math.hypot(mx, mz);
  if (push > 1) { mx /= push; mz /= push; }
  const top = lerp(RULES.walk, RULES.adsWalk, s.ads) * w.move, y = s.yaw * DEG, sin = Math.sin(y), cos = Math.cos(y);
  let ax = (cos * mx + sin * mz) * top - s.vx, az = (sin * mx - cos * mz) * top - s.vz;   // forward (sin,-cos), right (cos,sin)
  const need = Math.hypot(ax, az), most = (push > 0.01 ? ACCEL : FRICTION) * dt;
  if (need > most) { ax *= most / need; az *= most / need; }
  s.vx += ax; s.vz += az;
  const want = Math.hypot(s.vx, s.vz), far = want * dt;
  if (far < 1e-6) { s.vx = 0; s.vz = 0; s.speed = 0; return; }
  const steps = Math.ceil(far / 0.2);
  let x = s.x, z = s.z;
  for (let i = 0; i < steps; i++) { const c = Arena.collide(G.world, x + s.vx * dt / steps, z + s.vz * dt / steps); x = c.x; z = c.z; }
  // keep only the motion the range allowed: slide along the fence, stop dead against it
  const gx = (x - s.x) / dt, gz = (z - s.z) / dt, got = Math.hypot(gx, gz), k = got > want ? want / got : 1;
  s.vx = gx * k; s.vz = gz * k; s.x = x; s.z = z; s.speed = Math.hypot(s.vx, s.vz);
}

/** Real world: I am where the GPS says. Without a usable fix I stay where I was last known to be, which is the
 *  arena origin until the first fix of the match (a jump to the origin mid-match would hand out the zone there). */
function moveReal(dt, s) {
  const pose = G.pose, px = s.x, pz = s.z, fixed = !pose.anchor && !!pose.fix && !!G.origin;
  if (!fixed) { s.vx = 0; s.vz = 0; }
  else {
    const a = U.toArena(pose.fix.lat, pose.fix.lon, G.origin), tx = num(a.x), tz = num(a.z);
    if (!L.arLive || U.dist2(px, pz, tx, tz) > 30) { s.x = tx; s.z = tz; s.vx = 0; s.vz = 0; }   // first fix or a jump: be there
    else {
      s.x = U.damp(px, tx, 3, dt); s.z = U.damp(pz, tz, 3, dt);    // GPS arrives once a second: glide between fixes
      s.vx = U.damp(s.vx, (s.x - px) / dt, 4, dt); s.vz = U.damp(s.vz, (s.z - pz) / dt, 4, dt);
    }
  }
  L.arLive = fixed;
  s.speed = Math.min(3.5, Math.hypot(s.vx, s.vz));
}

function setSpread(s, w) {
  const moving = Math.min(1, s.speed / MOVING);
  if (w.melee) { s.spread = 0; s.sprayX = 0; s.sprayY = 0; return; }
  const rest = lerp(w.spreadHip, w.spreadAds, s.ads) * (1 + 0.6 * moving) + 0.25 * moving * s.ads;
  s.spread = Math.max(rest * 0.35, rest + L.bloom * lerp(1, 0.4, s.ads));
  // where the phone is the aim nothing pushes the view: the next shot of a held trigger goes this far off the dot
  sprayAt(w, G.pose.ok && G.now - s.lastShot <= walkOver(w) ? L.spray : 0, WALK);
  const k = SPRAY_AR * lerp(1, STEADY, s.ads);
  s.sprayX = WALK[0] * k; s.sprayY = WALK[1] * k;
}
/** A pause this long and the next shot starts the walk from the beginning. */
const walkOver = (w) => (w.burst ? 0.25 : Math.max(0.3, w.gap * 2.5));

function startReload(now) {
  const s = G.self, w = gunOf(s), dur = w.reload * quick(s);
  if (w.melee || !s.alive || s.reloadUntil || now < s.drawUntil || s.ammo[w.id] >= w.mag) return false;
  s.reloadUntil = now + dur; s.reloadDur = dur; L.burst = 0;
  bus.emit('reload', { by: G.meId, w: w.id, dur, mine: true });
  send({ t: 'reload', w: w.id });
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Aiming: what is under the crosshair, hit detection, aim assist
// ---------------------------------------------------------------------------------------------------------------

/** Players my rays can hit: living foes where I see them. Real people in AR are located by GPS, never ray-tested.
 *  Drones of every kind are: a boss with its own size (v._size), an upgrade target as the normal body it is. */
const rayTarget = (v, ar) => v.foe && v.alive && !v.isMe && !v.outside && (!ar || v.bot > 0);
const sizeOf = (v) => v._size || 1;

function foeTurret(t) {
  if (!t || t.owner === G.meId) return false;
  const owner = G.players.get(t.owner);
  if (owner) return owner.foe;
  const mine = G.players.get(G.meId);
  return !(t.team && mine && mine.team === t.team);
}

/** Angle (deg) by which the ray D from my eye passes a body of size k standing at (px,pz); 0 when it goes through. Sets missT. */
function missAngle(ox, oz, px, pz, k) {
  const a = D[0] * D[0] + D[2] * D[2];
  if (a < 1e-6) return 180;
  const t = ((px - ox) * D[0] + (pz - oz) * D[2]) / a;
  if (t < 0.3) return 180;
  const hx = ox + D[0] * t - px, hz = oz + D[2] * t - pz, y = EYE + D[1] * t, top = (HEAD_Y + HEAD_R) * k;
  const side = Math.max(0, Math.sqrt(hx * hx + hz * hz) - BODY_R * k), over = y > top ? y - top : y < 0 ? -y : 0;
  missT = t;
  return Math.atan2(Math.sqrt(side * side + over * over), t) / DEG;
}

/** The real opponent the phone points at (AR), cached briefly for the HUD; `fresh` forces a new look. */
function realVictim(now, fresh) {
  const w = gunOf(G.self), pose = G.pose, box = pose.seen === true ? pose.box || null : null, lock = ctx && ctx.mods && ctx.mods.Lock;
  // The person in the sights is out: nobody is hit, and nobody somewhere else either (SPEC 13.20). With no look to go by the lock (render/lock.js) still knows for a moment; what it holds on to beside the dot is not in the sights.
  const gone = box ? isOut(box, now, false) : pose.seen !== false && !!lock && lock.out !== null && lock.out !== undefined;
  L.past = gone && passed(box, View.w);                                        // I have swung past them, and the next look has not come: the shot stays open for it
  if (gone && !(fresh && box && !L.past && Who.refused(Who.gone, box, now))) {      // refused says true: it is somebody else after all, and this shot counts for them
    if (fresh && !box && lock.refused) lock.refused(now);
    L.victim = null; L.victimAt = -9; L.vague = false; return null;
  }
  const look = box ? seenAt(box.id) : 0; if (!fresh && now - L.victimAt < 0.12 && L.victimW === w.id && L.victimBox === box && L.victimLook === look) return L.victim && L.victim.alive && G.players.has(L.victim.id) ? L.victim : null;
  L.victimBox = box; L.victimLook = look;      // a new look may say who it is
  const eye = fresh ? onGlass(now) : null, was = L.victim; L.victim = whoIs(w, pose.seen === undefined ? null : pose.seen, eye ? eye.look : pose.yaw, box); L.victimAt = now; L.victimW = w.id;
  L.vague = L.victim !== null && leads < (L.victim === was && !L.vague ? CLEAR / 2 : CLEAR);      // a name that stands there goes only when it is a toss-up, or it would blink
  return L.victim;
}
/* Whoever shoots at the same person for a second and is refused every time means it: then a place twice as far off as the phones say will do. */
const MEANT = 1, MEANT_N = 2, MEANT_FIT = 12;      // seconds since the first refused shot at this person (box.id), how many of them, and what they may miss by after that (misfit)
const meant = (box) => !!box && box.id > 0 && box.id === L.vainId && L.vainN >= MEANT_N && G.now - L.vainAt >= MEANT;
/** A shot at somebody the camera shows, and nobody of us fits them. */
function refused(box) { if (box.id !== L.vainId) { L.vainId = box.id; L.vainAt = G.now; L.vainN = 0; } L.vainN++; }
/** Is the person in this sighting (G.pose.box, or G.pose.found for a shot that is judged late) somebody who is out? The lock asks the same (stands.js): the OUT sign,
 *  the name under the dot and the tag never tell different stories. More likely them than anybody who is in, but not for sure: only whoever means it gets the shot counted. */
function isOut(sight, now, late) {
  const lead = Who.ask(sight, dirOf(sight), num(sight.away) || num(sight.m) || 5, now, late);
  return lead > (meant(sight) ? 1 : 0);
}
/** Where the person in a sighting stands (degrees): the crosshair may be leaving them already. */
const dirOf = (sight) => (sight && Number.isFinite(sight.yaw) ? sight.yaw : num(G.pose.yaw));
/** The crosshair has left the person of the last look altogether (passed), and the next look has not come: a shot goes where the phone points by now, not at them, and their number says nothing. */
const swungOff = (sight) => sight === G.pose.box && passed(sight, View.w);
const aimOf = (sight) => (swungOff(sight) ? num(G.pose.yaw) : dirOf(sight)), idOf = (sight) => (sight.id > 0 && !swungOff(sight) ? sight.id : 0);
/** Who else does the look show that shows this person? The two nearest to them. */
const NEXT = [];
function besideOf(box) {
  const at = num(box.at) || G.now, off = (o) => Math.abs(U.angDiff(o.yaw, num(box.yaw))); NEXT.length = 0;
  if (G.pose.others) for (const o of G.pose.others) if (o.id !== box.id && o.miss === 0 && Math.abs(at - o.at) < 0.4 && o.away > 0) NEXT.push(o);
  if (NEXT.length > 2) { NEXT.sort((a, b) => off(a) - off(b)); NEXT.length = 2; }
  return NEXT;
}
const CLEAR = 1; let leads = 0;      // logarithm: from this lead on a name is said where the finder gives nobody a number (with one it is dress.js that says it); the lead of the last answer
/** Which opponent is it, when the camera says `seen` and shows `box` {m, part, away, id} in this direction? Remembers when, where and as which number they were hit. */
function whoIs(w, seen, yaw, box, peek = false) {
  const s = G.self, pose = G.pose, foes = [], mates = [], gone = [], blind = seen === null && pose.blind === true, cam = G.set.hit === 'cam', there = box ? aimOf(box) : yaw, no = box ? idOf(box) : 0;
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i];
    if (blind && !v.dark) continue;                                 // my picture is black and theirs is not: that is a hand over my lens, and walls stay walls
    if (box && !v.alive) {                                          // it is not them: isOut. But they still stand there, maybe beside whoever it is
      if (!v.bot && !v.away && !v.isMe) gone.push({ x: v.rx, z: v.rz, acc: v.acc, yaw: v.ryaw, top: v.top, tie: Ties.of(v, G.now, num(there)) });
      continue;
    }
    if (no > 0 && !v.bot && !v.isMe && Cloth.knows(v.id) && isBeside(v.id, no)) continue;      // the same look shows him over there, in the clothes of the roll call; clothes that were learnt by themselves can be somebody else's, and refuse no shot at him
    if (!v.bot && !v.away && !v.isMe) (v.foe && v.alive ? foes : mates).push({ id: v.id, x: v.rx, z: v.rz, acc: v.acc, yaw: v.ryaw, top: v.top, aims: cam ? aimsAt(v, G.now) : -1, hp: v.hp, view: v, tie: Ties.of(v, G.now, num(there)), held: box ? holds(no > 0 && no === v._tagId, G.now - v._tagAt, Math.abs(U.angDiff(there, v._tagYaw)) * DEG * (num(box.away) || 2)) : 0 });
  }
  const fix = !pose.anchor && pose.fix ? pose.fix : null, it = no > 0 ? nowOf(no) : null;
  const q = {
    me: fix ? { x: s.x, z: s.z, acc: num(fix.acc) || num(pose.acc) || 20 } : null,
    heading: pose.heading != null && pose.ok ? num(there) : null,
    foes, mates, gone, beside: box ? besideOf(box) : null, range: w.range, cone: w.cone, mode: G.set.hit, seen,
    size: box ? num(box.m) : 0, part: box ? num(box.part) : 0, near: box ? num(box.away) : 0, floor: FLOOR[spaceOf(G.set).id] || 0, limit: meant(box) ? MEANT_FIT : MISFIT, dye: dyeOf(no), odd: !!it && it.odd && (it.all || !meant(box)),
  };
  // one answer for the mark round them, the plate and the shot (dress.js): who has a name there is him. Without one the shot goes to the likeliest, and no name is said: nobody is sure, or it stands on somebody else; nor while the dot has left the person of the last look, and no look has shown the next one. In a duel whoever gets the shot is my friend, also while the finder follows him as two and the other one has his name
  const said = it && !q.odd && it.who !== null && foes.find((o) => o.id === it.who) || null, hit = said || resolveVictim(q);
  leads = said || !box || (hit && foes.length + mates.length + gone.length === 1) ? Infinity : it || (!no && box.id > 0 && foes.length + mates.length > 1) ? -1 : q.lead;
  if (hit && !peek && no > 0 && meant(box) && foes.length === 1 && !mates.length) Cloth.admit(no, hit.id);      // my only friend, in clothes the phone did not know
  if (hit && box && !peek) {                                          // peek: only asked, nobody was hit
    const v = hit.view; for (let i = 0; i < L.list.length; i++) if (no > 0 && L.list[i]._tagId === no) { L.list[i]._tagId = -1; L.list[i]._tagAt = -99; }      // it was somebody else all the time
    v._tagAt = G.now; v._tagYaw = there; v._tagId = no > 0 ? no : -1;
  }
  return hit ? hit.view : null;
}
/* A shot is judged by the picture of its own moment (SPEC 11.2.1). The detector needs a moment for a picture, and a slow phone looks twice a second: when
 * the trigger was pulled at a friend the camera had not shown yet, that shot stays open. If a picture taken about then shows somebody where it went, it
 * counts after all, and the host is told: {t:'late', n, hits}. If they all show nobody it was a wall. Only when no answer comes at all GPS decides. */
const LATE_WAIT = 0.6, LATE_OFF = 0.3;      // seconds: how long a shot stays open, and how far picture and shot may lie apart
const LATE_WALK = 1;                        // metres a second they may have walked in between
const OPEN = [];                            // { n, t, yaw, pitch, w, left, blank, slack, hit: the shot has hit something already, and is one hit }
/** The detector is there and has not said anything yet: its first word is worth waiting for, it may be a wall. */
const awaiting = () => G.pose.vision === 'on' && G.pose.seen === null && !G.pose.blind && G.set.hit !== 'gps';
/** May this shot, which has found nobody, turn out to be one that has? other: whoever is in the sights cannot be hit, a team-mate or somebody who is out, but it was not at them: somebody else stands behind them, in the empty corner of their box. */
function leaveOpen(now, w, left, hit, other) {
  const p = G.pose;
  if (G.set.hit === 'gps' || p.vision !== 'on' || (p.seen === true && !L.past && !other) || !L.list.some((v) => v.foe && v.alive && !v.bot && !v.away && !v.isMe)) return 0;
  if (OPEN.length >= 8) OPEN.shift();
  const eye = onGlass(now); OPEN.push({ n: ++L.shotN, t: now, yaw: eye ? eye.look : num(p.yaw), pitch: eye ? eye.tilt : num(p.pitch), w, left, blank: awaiting(), slack: 0.8 / Math.max(1, num(G.self.zoom)), hit }); return L.shotN;
}
/** ... and did that shot go past them (besideThem)? They may have gone a step since. */
function lateBy(f, o) { EYE_NOW.yaw = EYE_NOW.look = o.yaw; EYE_NOW.pitch = EYE_NOW.tilt = o.pitch; return besideThem(f, EYE_NOW, o.t, wide(o.w, G.self, f.away) + LATE_WALK * Math.abs(f.at - o.t)); }
/** Every frame: has a look shown who was where the open shots went? */
function judgeOpen(now) {
  if (!OPEN.length) return;
  const p = G.pose, f = p.found || null;
  if (p.seen !== null || p.vision !== 'on') for (const o of OPEN) o.blank = false;       // an answer has come: it is not up to GPS
  for (let i = 0; i < OPEN.length; i++) {
    const o = OPEN[i], old = now - o.t > LATE_WAIT; let v = null, d = 0, seen = false;
    if (f && Math.abs(f.at - o.t) <= LATE_OFF) {
      const slack = o.slack + Math.atan(LATE_WALK * Math.abs(f.at - o.t) / Math.max(0.5, f.away)) / DEG;
      if (Math.abs(U.angDiff(f.yaw, o.yaw)) <= f.hw + slack && Math.abs(f.pitch - o.pitch) <= f.hh + o.slack && !(f.meets && lateBy(f, o) === NOBODY) && !isOut(f, now, true)) v = whoIs(o.w, true, o.yaw, f);
      if (v) { d = distTo(v, num(f.m) || num(f.away), f.m > 0 ? num(f.part) : 1); shotAt(v, f); seen = true; }
    }
    if (!v && old && o.blank) { v = whoIs(o.w, null, o.yaw, null); if (v) d = distTo(v, 0); }
    if (v) { const claim = { id: v.id, zone: 'body', dist: r2(d) }, n = Math.min(o.left, realPellets(o.w, d)); send({ t: 'late', n: o.n, hits: Array.from({ length: n }, () => claim) }); if (seen) firstBeat(v, o.w, f.yaw, f.pitch, d, n, null); if (!o.hit) G.self.stats.hits++; for (let j = HELD.length; j-- > 0;) if (HELD[j].t === o.t) HELD.splice(j, 1); }      // it was no miss
    if (v || old) OPEN.splice(i--, 1);
  }
}

/** Every frame: the foe under the crosshair (G.self.target), the gadget aim point (G.self.aim), look slow-down. */
function probe(now) {
  const s = G.self, ar = G.world === 'ar', ox = s.x, oz = s.z, sighted = s.alive && now >= s.blindUntil;
  setDir(s.yaw, s.pitch);
  const wall = Arena.ray(G.world, ox, EYE, oz, D[0], D[1], D[2], 200), Room = ar ? theRoom() : null, hide = Room ? Room.hideFrom(D) : Infinity, real = Room ? Room.wall(D, Math.min(200, wall.t), REAL) : Infinity;
  let on = null, onT = wall.t, onZone = 'body', near = null, nearAng = ASSIST.cone, nearT = 0;
  if (sighted) for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i];
    if (!rayTarget(v, ar)) continue;
    const t = bodyT(ox, EYE, oz, D[0], D[1], D[2], v.rx, v.rz, 0, sizeOf(v));
    if (t < onT && (t < hide || v.perk)) { on = v; onT = t; onZone = v.perk ? 'body' : zoneOut; continue; }      // an upgrade target has no head to go for
    const ang = missAngle(ox, oz, v.rx, v.rz, sizeOf(v));
    if (ang < nearAng) { near = v; nearAng = ang; nearT = missT; }
  }
  if (on || (near && !Arena.canSee(G.world, ox, oz, near.rx, near.rz))) near = null;
  let target = on, dist = onT, zone = onZone;
  if (near && nearAng <= ASSIST.lock) { target = near; dist = nearT; zone = 'body'; }
  if (gunOf(s).melee) {                                             // the blade: only somebody it can reach, and never a person out there
    const b = sighted ? reachFor(gunOf(s)) : null;
    target = b ? b.v : null; if (b) { dist = b.d; zone = b.zone; }
  }
  const close = on ? onT : near ? nearT : Infinity;
  L.slow = close <= gunOf(s).range * 1.2 && assistOn() ? (on ? ASSIST.slow : lerp(ASSIST.slow, 1, nearAng / ASSIST.cone)) : 1;
  if (target && ar && target.bot && !target.perk && veiled(target, target === on ? dist : 0)) { target = null; L.slow = 1; }      // no name, no red dot for somebody behind a real wall. First of all: a bot nobody sees takes nothing from the friend before him
  if (ar && sighted && !gunOf(s).melee) {
    const person = realVictim(now, false), far = person ? personDist(person) : 0;
    if (person && (!target || far < dist)) { target = person; dist = far; zone = 'body'; }
  }
  if (target) { TARGET.id = target.id; TARGET.dist = dist; TARGET.zone = zone; TARGET.vague = L.vague && target === L.victim; s.target = TARGET; } else s.target = null;
  if (ar) Where.see(now, ctx && ctx.R && ctx.R.camera);

  const aim = s.aim;
  let ok = true; aim.y = 0; aim.flat = !(real < Infinity) || !!target || REAL.flat;
  if (target) { aim.x = target.rx; aim.z = target.rz; }            // a gadget thrown at a foe lands at their feet
  else if (real < Infinity) { aim.x = ox + D[0] * real; aim.z = oz + D[2] * real; aim.y = Math.max(0, EYE + D[1] * real); }      // on the real thing under the crosshair, as high as it is there
  else if (wall.kind !== 'none') {
    aim.x = ox + D[0] * wall.t; aim.z = oz + D[2] * wall.t;
    if (wall.kind === 'box') { const c = Arena.collide(G.world, aim.x, aim.z, AIM_CLEAR); aim.x = c.x; aim.z = c.z; }   // in front of anything solid, not inside it
  } else { ok = false; aim.x = ox + Math.sin(s.yaw * DEG) * AIM_MAX; aim.z = oz - Math.cos(s.yaw * DEG) * AIM_MAX; }
  aim.dist = U.dist2(ox, oz, aim.x, aim.z);
  aim.ok = ok && s.alive && aim.dist <= AIM_MAX;
}

/** The real room, while its things hide what stands behind them (src/room/room.js); null: nothing is known, the game is as it always was. */
const theRoom = () => { const Room = ctx && ctx.mods && ctx.mods.Room; return Room && Room.ready ? Room : null; };
const REAL = { t: Infinity, n: [0, 1, 0], soft: false, flat: true };
/** May somebody stand before the place (dx, dy, dz) from my eye? Their body is a thing like any other for the depth network. A shot that meets nobody and ends there leaves no mark and no dust: none is ever drawn on a real person (SPEC 18.2).
 *  The picture decides (pictured). Where it cannot, and for who is so far off that the finder misses people: the last person the camera showed, and where the phones of the others say they are, as well as they and my compass know it.
 *  With one friend only, who was in the picture a moment ago, that picture knows better. */
const SEEN_FOR = 2, THERE = 5, BESIDE = 4, COMPASS = 12, ASTRAY = 25;         // s; s; degrees round the person of that look; degrees a compass may be off, and what GPS adds to it at most: near by it says next to nothing
function towardsFriend(dx, dy, dz) {
  const yaw = Math.atan2(dx, -dz) / DEG, f = G.pose.found, k = pictured(yaw, dx, dy, dz);
  if (k >= 0) return k > 0 || phoned(yaw, FAR_OFF, Math.hypot(dx, dz));
  if (f && G.now - f.at < SEEN_FOR && Math.abs(U.angDiff(f.yaw, yaw)) < f.hw + BESIDE && Math.abs(f.pitch - Math.atan2(dy, Math.hypot(dx, dz)) / DEG) < f.hh + BESIDE) return true;
  let n = 0; for (let i = 0; i < L.list.length; i++) { const v = L.list[i]; if (!(v.bot > 0 || v.isMe || v.away)) n++; } if (n === 1 && f && G.now - f.at < THERE) return false;
  return phoned(yaw, 0, 0);
}
/** Is one of the others that way, by what their phones say? Only who is certainly further off than `from`, and a wall at `wall` metres that stands well before them is no body of theirs. */
function phoned(yaw, from, wall) {
  const s = G.self;
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i]; if (v.bot > 0 || v.isMe || v.away || unplaced(v)) continue;
    const x = v.rx - s.x, z = v.rz - s.z, d = Math.hypot(x, z), off = 1 + num(v.acc) * 0.5 + (G.pose.fix ? num(G.pose.fix.acc) * 0.5 : 0);
    if (from && (d - off < from || wall < d / 2)) continue;
    if (Math.abs(U.angDiff(Math.atan2(x, -z) / DEG, yaw)) < COMPASS + Math.min(ASTRAY, Math.atan(off / Math.max(0.1, d)) / DEG)) return true;
  }
  return false;
}
/** Everybody the looks have shown in the last SEEN_FOR seconds, whoever they are: crowd.js forgets who was missed by two looks, but a mark in the air before somebody who never left would stay. w, h: half of them, m. */
const FOLK = Array.from({ length: 12 }, () => ({ id: 0, yaw: 0, pitch: 0, w: 0, h: 0, away: 0, at: -9 }));
const LOOK_FOR = 0.4, CLOSE = 0.3, STRIDE = 1.5, SLEEVE = 1, FAR_OFF = 30;      // s: a look says who is there now; m round a body where nothing is drawn; m/s they may have walked since; m beside them where only a wall well (1 m) behind them gets a mark; m from where on the finder misses people
function remember(id, yaw, pitch, w, h, away, at) {
  let o = FOLK[0]; for (const q of FOLK) { if (q.id === id) { o = q; break; } if (q.at < o.at) o = q; }
  if (o.id === id && o.at >= at) return; o.id = id; o.yaw = yaw; o.pitch = pitch; o.w = w * away; o.h = h * away; o.away = away; o.at = at;
}
function learn() {
  const p = G.pose, f = p.found; if (p.others) for (const t of p.others) remember(t.id, t.yaw, t.pitch, Math.atan(t.side), Math.atan((t.up + t.down) / 2), t.away, t.at);
  if (f) remember(f.id, f.yaw, f.pitch, f.hw * DEG, f.hh * DEG, f.away, f.at);
}
/** What the camera says of that place: 1 somebody is there or was a moment ago, 0 nobody is, -1 it cannot tell (no finder, too dark, no fresh look, or it did not look that way). */
function pictured(yaw, dx, dy, dz) {
  const p = G.pose, l = p.look, flat = Math.hypot(dx, dz), up = Math.atan2(dy, flat) / DEG;
  for (const o of FOLK) {
    const old = G.now - o.at; if (old > SEEN_FOR) continue;
    const a = DEG * o.away, v = Math.abs(o.pitch - up) * a - o.h, u = Math.abs(U.angDiff(o.yaw, yaw)) * a - o.w - STRIDE * Math.max(0, old - 0.1);      // metres beside their body
    if (v < CLOSE && u < (flat < o.away + 1 ? SLEEVE : CLOSE)) return 1;
  }
  return p.vision === 'on' && p.seen !== null && !p.dark && !p.blind && l && G.now - l.at < LOOK_FOR && Math.abs(U.angDiff(l.yaw, yaw)) < l.half && Math.abs(l.pitch - up) < l.half ? 0 : -1;
}
/** Misses whose place nobody could vouch for yet: heard at once, and when a look says soon enough that nobody is there, the mark and a little dust follow (event `mark`). */
const HELD = [], HOLD_FOR = 0.25;
function judgeMarks(now) {
  for (let i = 0; i < HELD.length; i++) {
    const o = HELD[i], h = o.hit, old = now - o.t > HOLD_FOR, ok = !old && !awaiting() && !towardsFriend(o.d[0] * o.len, o.d[1] * o.len, o.d[2] * o.len);
    if (ok) bus.emit('mark', { w: o.w, d: o.d, p: h.p, n: h.n, soft: !!h.soft }); if (ok || old) HELD.splice(i--, 1);
  }
}
/** Does something real stand between me and this bot (SPEC, the real room)? t: metres along my aim to where it meets the bot, 0 = the aim only passes near. */
function veiled(v, t) {
  const Room = theRoom(), s = G.self; if (!Room) return false;
  return t > 0 ? Room.hides(s.x + D[0] * t, EYE + D[1] * t, s.z + D[2] * t) : Room.share(v, sizeOf(v)) < 0.2;
}
const B = [0, 0, 0];
/** Touch aim assist: a pellet that just misses a foe bends into the body. Rewrites D and bentT; returns the view. */
function magnetise(ox, oz, limit, ar) {
  let best = null, bestT = limit;
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i];
    if (!rayTarget(v, ar)) continue;
    const grow = Math.min(ASSIST.growMax, ASSIST.grow + U.dist2(ox, oz, v.rx, v.rz) * ASSIST.growPerM);
    const t = bodyT(ox, EYE, oz, D[0], D[1], D[2], v.rx, v.rz, grow, sizeOf(v));
    if (t < bestT) { best = v; bestT = t; }
  }
  if (!best) return null;
  const k = sizeOf(best), bx = best.rx - ox, by = clamp(EYE + D[1] * bestT, 0.3, BODY_H * k - 0.1) - EYE, bz = best.rz - oz, len = Math.sqrt(bx * bx + by * by + bz * bz);
  if (len < 0.3) return null;
  const t = bodyT(ox, EYE, oz, bx / len, by / len, bz / len, best.rx, best.rz, 0, k);
  if (t === Infinity || Arena.ray(G.world, ox, EYE, oz, bx / len, by / len, bz / len, t).kind !== 'none') return null;   // behind cover
  B[0] = bx / len; B[1] = by / len; B[2] = bz / len; const Room = ar && !best.perk ? theRoom() : null; if (Room && t > Room.hideFrom(B)) return null;      // nor through a real thing: the help never reaches what the eye does not see
  D[0] = B[0]; D[1] = B[1]; D[2] = B[2]; bentT = t;
  if (zoneOut === 'head') zoneOut = 'body';                        // help finds the body, never the head
  return best;
}

const BLOW = { v: null, d: 0, zone: 'body', y: 0 };
/** Who a swing of the blade would hit right now: the living foe in reach nearest the middle, or null. In the real world
 *  only drones ever count (SPEC 14.5): nobody is given a reason to run at a person. d = distance to their middle. */
function reachFor(w) {
  const s = G.self, ar = G.world === 'ar', ox = s.x, oz = s.z;
  let best = null, low = Infinity;
  setDir(s.yaw, s.pitch);
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i];
    if (!rayTarget(v, ar)) continue;
    const k = sizeOf(v), d = U.dist2(ox, oz, v.rx, v.rz);
    if (d - BODY_R * k > w.range) continue;
    const t = bodyT(ox, EYE, oz, D[0], D[1], D[2], v.rx, v.rz, 0, k), zone = v.perk ? 'body' : t === Infinity ? 'body' : zoneOut;
    const off = t < Infinity || d < BODY_R * k ? 0 : Math.abs(U.angDiff(U.bearing(ox, oz, v.rx, v.rz), s.yaw));
    if (off > BLADE_CONE || off + d >= low || !Arena.canSee(G.world, ox, oz, v.rx, v.rz) || (ar && !v.perk && veiled(v, t < Infinity ? t : 0))) continue;
    low = off + d; best = BLOW; BLOW.v = v; BLOW.d = d; BLOW.zone = zone;
    BLOW.y = t < Infinity ? clamp(EYE + D[1] * t, 0.2, (HEAD_Y + HEAD_R) * k) : CHEST * k;
  }
  return best;
}
/** One swing of the blade: the quick one lands at once, the heavy one `wind` s later (landSwing). */
function swing(now, s, w, heavy) {
  if (now < s.nextFire || now < s.drawUntil || L.windAt) return false;
  const b = reachFor(w), wind = heavy ? w.heavy.wind : 0;
  s.nextFire = now + (heavy ? w.heavy.gap : w.gap); L.ready[w.id] = s.nextFire;
  s.lastShot = now; s.guard = false; L.pressAt = -9;
  const mine = G.players.get(G.meId);
  if (mine) mine.lastShot = now;
  let hit = null;
  if (b) { const r = BODY_R * sizeOf(b.v), f = b.d > r ? (b.d - r) / b.d : 0; hit = { kind: 'player', id: b.v.id, zone: b.zone, p: [s.x + (b.v.rx - s.x) * f, b.y, s.z + (b.v.rz - s.z) * f] }; }
  bus.emit('swing', { by: G.meId, heavy, hit, wind, mine: true });
  if (heavy) L.windAt = now + wind; else landSwing(s, w, false, b);
  return true;
}
function landSwing(s, w, heavy, b) {
  L.windAt = 0;
  send({ t: 'swing', heavy, yaw: r1(s.yaw), hits: b ? [drawnAt(b.v, { id: b.v.id, zone: b.zone, dist: r2(b.d) })] : [] });
  rumble(b ? (heavy ? 60 : 35) : 12);
}

/** My shot is at them, and this is where the camera had them: once the host says that it was the tag, this is who stands there (Lock.landed). */
function shotAt(v, box) { v._shotAt = G.now; v._shotYaw = aimOf(box); v._shotAway = num(box.away) || num(box.m) || 2; v._shotId = idOf(box); v._shotGuess = Who.guess(v.id, box, v._shotYaw, v._shotAway); }
const PLACE = {};
/** How far away is the real person in the sights? By their size in the picture, as far as both phones can be wrong: in a room GPS says anything. */
function personDist(v) { const pose = G.pose, box = pose.seen === true && G.set.hit !== 'gps' ? pose.box : null; return distTo(v, box ? num(box.m) || num(box.away) : 0, box && box.m > 0 ? num(box.part) : 1); }
/** ... cam: what the picture says, metres (0 = nothing); part: how much of a piece of them it shows (partOf). */
function distTo(v, cam, part = 0) {
  const s = G.self, gps = U.dist2(s.x, s.z, v.rx, v.rz), pose = G.pose;
  if (!(cam > 0)) { const w = Where.place(v, G.now, PLACE); return Math.max(0.5, w.off > 90 ? gps : w.dist); }      // no compass and never seen: the metres between the two places are right all the same
  const mine = pose.anchor || !pose.fix ? null : num(pose.fix.acc) || num(pose.acc) || 20;
  if (mine === null || !located(v)) return Math.max(0.5, cam);
  const slack = mine + (v.acc || 20); return Math.max(0.5, metres(cam, gps, slack, part));
}
/** Does a shot at the moment t go past the person in this sighting, through the empty corner of their box: beside the legs, above the shoulders, under an arm that reaches out? Only where the points of the body say so beyond doubt (vision.js `meets`; SPEC 11.2.4);
 *  when in doubt it counts. Both the dot on the glass and the way the phone points, which the kick parts, have to miss. more: metres by which the shot is wider than a line.
 *  -> 0: on them, or nobody knows; NOBODY: nobody is there; OTHER: nothing of them, but somebody else stands in that place, and the next look has them in the sights. */
const NOBODY = 1, OTHER = 2;
function besideThem(sight, eye, t, more = 0) {
  const off = (yaw, pitch) => { const m = sight.meets(yaw, pitch, t, more); return !m ? 0 : m.beside === true ? NOBODY : m.other === true ? OTHER : 0; };
  if (!sight || typeof sight.meets !== 'function') return 0; const a = off(eye.look, eye.tilt), b = a && off(eye.yaw, eye.pitch); return b && Math.max(a, b);
}
const wide = (w, s, away) => (w.pellets > 1 ? Math.tan(Math.min(20, num(s.spread)) * DEG) * away : 0), EYE_NOW = { yaw: 0, pitch: 0, look: 0, tilt: 0 };
/** Where the shot goes of this moment: the picture on the glass (SHOWN), or what the phone says when there is none. */
function eyeOf(now) { const g = onGlass(now); if (g) return g; EYE_NOW.yaw = EYE_NOW.look = num(G.pose.yaw); EYE_NOW.pitch = EYE_NOW.tilt = num(G.pose.pitch); return EYE_NOW; }
/** How many pellets of a blast reach a real person at this distance (they are claimed, not ray-tested). */
const realPellets = (w, dist) => (w.pellets === 1 ? 1 : Math.max(1, Math.round(w.pellets * clamp(1.15 - dist / (w.range * 0.75), 0.15, 1))));

/** The first beat (SPEC 13.20): my picture showed them under the shot, so the shot answers in this very frame, before the host has said a word: no number, no word, no health. At (yaw, pitch), d metres away;
 *  box: how they were seen; n: how many pellets were on them. */
function firstBeat(v, w, yaw, pitch, d, n, box) {
  if (v.guard) { bus.emit('soaked', { id: v.id }); return; }                            // just back in: it arrives, and does not count
  const b = box && box.body, at = b && b.h > 0 ? (View.h / 2 - b.y) / b.h : 0.3, m = box && box.meets ? box.meets(yaw, pitch, G.now) : null, part = m && m.part; setDir(yaw, pitch);
  bus.emit('maybe', { id: v.id, x: G.self.x + D[0] * d, y: EYE + D[1] * d, z: G.self.z + D[2] * d, part: part ? (part === 'head' || part === 'legs' ? part : 'body') : at < 0.14 ? 'head' : at > 0.55 ? 'legs' : 'body', k: clamp(0.5 + w.dmg * n / 60, 0.5, 1) });
}

/** Nobody is hit: whom of the other side, as the picture shows them, did the shot go past within PAST_BY metres of their body? -> [who, decimetres from the middle of them, minus: on their left as I see them]: their phone
 *  lets it whistle by there (SPEC 6.1.3). reach: how far it flew, m. */
const PAST_BY = 1.5;
function wentPast(now, w, yaw, pitch, reach) {
  let who = null, least = PAST_BY, off = 0; if (!G.pose.others) return null;
  for (const t of G.pose.others) {
    if (now - t.at > 0.5 || !(t.away > 0) || reach < t.away - 0.5) continue;
    const a = DEG * t.away, u = U.angDiff(yaw, t.yaw) * a, up = Math.max(0, Math.abs(pitch - t.pitch) * a - Math.atan((t.up + t.down) / 2) * t.away), by = Math.hypot(Math.max(0, Math.abs(u) - Math.atan(t.side) * t.away), up);
    if (by < least) { who = t; least = by; off = Math.max(1, Math.round(Math.hypot(u, up) * 10)) * (u < 0 ? -1 : 1); }
  }
  const v = who && !isOut(who, now, true) ? whoIs(w, true, who.yaw, who, true) : null; return v ? [v.id, off] : null;
}
/** One shot: a local shot event per pellet right now, and one fire claim for the host. follow = a later shot of a burst:
 *  the gap counts from the first. */
function shoot(now, s, w, follow = false) {
  if (now - s.lastShot > walkOver(w)) { L.spray = 0; L.sprayPhase = L.rng() * 2 * Math.PI; }
  setSpread(s, w);
  const eye = onGlass(now) || s, ar = G.world === 'ar', ox = s.x, oz = s.z, yaw = U.wrap360(eye.yaw + s.sprayX), pitch = eye.pitch + s.sprayY, me = G.meId, assist = assistOn();
  const turrets = G.ents.turrets, hits = []; let reach = 0;
  const shown = ar && G.pose.seen === true && G.set.hit !== 'gps' ? G.pose.box : null, by = shown ? besideThem(shown, eyeOf(now), now, wide(w, s, num(shown.away) || 5)) : 0, goesBy = by === NOBODY;      // past them: they are in the sights and keep their plate, and this shot is not at them
  const person = ar && !awaiting() && !goesBy ? realVictim(now, true) : null, personT = person ? personDist(person) : Infinity;
  if (ar && G.pose.seen === true && G.pose.box) { if (person) shotAt(person, G.pose.box); else if (G.pose.box.id > 0 && !L.past && !by) refused(G.pose.box); }
  let personLeft = person ? realPellets(w, personT) : 0, head = false; const Room = ar ? theRoom() : null, waits = !!Room && awaiting() && L.list.some((v) => !v.bot && !v.isMe && !v.away);      // waits: the camera has not said yet who is there
  s.ammo[w.id]--; s.lastShot = now; s.guard = false;
  if (!follow) {
    s.nextFire = (L.steady && now - s.nextFire <= 0.05 ? s.nextFire : now) + w.gap;     // held triggers keep exact cadence
    L.ready[w.id] = s.nextFire;
    if (w.burst) { L.burst = w.burst - 1; L.burstAt = now + w.burstGap; }
  }
  const mine = G.players.get(me);
  if (mine) mine.lastShot = now;
  for (let i = 0; i < w.pellets; i++) {
    pelletDir(yaw, pitch, s.spread, i, w.pellets, L.rng, D);
    const wall = Arena.ray(G.world, ox, EYE, oz, D[0], D[1], D[2], w.range);
    let t = wall.t, kind = wall.kind === 'none' ? null : 'world', id = null, zone = null, real = false;
    const hide = Room ? Room.hideFrom(D) : Infinity;                // from here on a real thing is before everything, in the picture and for the shot: one number
    for (let j = 0; j < L.list.length; j++) {
      const v = L.list[j];
      if (!rayTarget(v, ar)) continue;
      const tb = bodyT(ox, EYE, oz, D[0], D[1], D[2], v.rx, v.rz, 0, sizeOf(v));
      if (tb < t && (tb < hide || v.perk)) { t = tb; kind = 'player'; id = v.id; zone = v.perk ? 'body' : zoneOut; }
    }
    for (let j = 0; j < turrets.length; j++) {
      const u = turrets[j];
      if (!foeTurret(u)) continue;
      const tt = raySphere(ox, EYE, oz, D[0], D[1], D[2], u.x, TURRET_Y, u.z, TURRET_R);
      if (tt < t && tt < hide) { t = tt; kind = 'turret'; id = u.id; zone = null; }
    }
    if (assist && kind !== 'player' && kind !== 'turret') {
      const v = magnetise(ox, oz, t, ar);
      if (v) { t = bentT; kind = 'player'; id = v.id; zone = v.perk ? 'body' : zoneOut; }
    }
    // a real person is found by compass and GPS: only a drone or a turret in front of them takes the pellet instead
    if (personLeft > 0 && (personT < t || (kind !== 'player' && kind !== 'turret'))) { personLeft--; t = personT; kind = 'player'; id = person.id; zone = 'body'; }
    if (hide < Infinity && kind !== 'player' && kind !== 'turret') { const r = Room.wall(D, t, REAL); if (r < t) { t = r; kind = 'world'; real = true; } }      // it met nobody: it ends on the wall or in the sofa
    let hit = null;
    if (kind) {
      hit = { kind, id, zone, p: [ox + D[0] * t, EYE + D[1] * t, oz + D[2] * t], n: real ? [REAL.n[0], REAL.n[1], REAL.n[2]] : kind === 'world' ? [wall.nx, wall.ny, wall.nz] : [-D[0], -D[1], -D[2]] };
      if (real) { hit.real = true; hit.soft = REAL.soft; }
      if (ar && kind === 'world' && (real ? waits || towardsFriend(D[0] * t, D[1] * t, D[2] * t) : pictured(Math.atan2(D[0], -D[2]) / DEG, D[0] * t, D[1] * t, D[2] * t) > 0)) { hit.bare = true; if (real && HELD.length < 16) HELD.push({ t: now, w: w.id, d: [D[0], D[1], D[2]], len: t, hit }); }      // heard, not drawn
      if (kind === 'player') {                                      // a real person in the camera is seen as they stand, not as they are drawn
        const claim = { id, zone, dist: r2(t) };
        hits.push(person && id === person.id ? claim : drawnAt(G.players.get(id), claim)); if (zone === 'head') head = true;
      }
      else if (kind === 'turret') hits.push({ turret: id, dist: r2(t) });
    }
    bus.emit('shot', { by: me, w: w.id, o: [ox, EYE, oz], d: [D[0], D[1], D[2]], len: t, pellet: i, mine: true, hit }); reach = Math.max(reach, t);
  }
  const onThem = person ? hits.reduce((n, h) => n + (h.id === person.id), 0) : 0;
  if (onThem && G.pose.seen === true && G.pose.box) firstBeat(person, w, eye.yaw, eye.pitch, personT, onThem, G.pose.box);
  s.stats.shots++;
  if (hits.length) s.stats.hits++;
  if (head) s.stats.heads++;
  const n = ar && !person && hits.length < w.pellets ? leaveOpen(now, w, w.pellets - hits.length, hits.length > 0, by === OTHER) : 0;
  const m = { t: 'fire', w: w.id, yaw: r1(yaw), pitch: r1(pitch), hits }, past = ar && !hits.length && by !== OTHER ? wentPast(now, w, yaw, pitch, reach) : null; if (n) m.n = n; if (past) m.near = past; send(m);
  kick(s, w);
  L.bloom = w.bloom < 0 ? Math.max(w.bloom * CALM_SHOTS, L.bloom + w.bloom) : Math.min(w.bloom * BLOOM_SHOTS, L.bloom + w.bloom);
  L.spray++;
  setSpread(s, w);
  rumble(Math.round(8 + w.kick[0] * 6));
}

/** My phone is still loading what finds people, and people are all there is to hit: no shot could count, so none is used up (the HUD says why). */
const notYet = (now) => G.world === 'ar' && G.pose.vision === 'loading' && G.set.hit !== 'gps' && !G.self.target && L.list.some((v) => v.foe && v.alive && !v.away && !v.isMe) && !L.list.some((v) => v.foe && v.alive && v.bot) && !G.ents.turrets.length && !realVictim(now, true);
/** Trigger logic for this instant. Autos fire while held; every weapon honours a press made slightly early. */
function pullTrigger(now, held) {
  const s = G.self;
  if (L.cold) { if (held) return false; L.cold = false; }          // after a pause the trigger has to be let go first
  if (held && !L.held) L.pressAt = now;
  if (!held) L.steady = false;
  L.held = held;
  if (!canAct() || s.prime.on) { L.pressAt = -9; return false; }     // with a grenade in hand Fire does nothing
  const w = gunOf(s), pressed = now - L.pressAt <= FIRE_BUFFER;
  if (w.melee) return pressed || held ? swing(now, s, w, false) : false;
  if (!pressed && !(w.auto && held)) return false;
  if (now < s.nextFire || now < s.drawUntil || s.reloadUntil || L.burst) return false;
  if (s.ammo[w.id] <= 0) {
    if (pressed) { L.pressAt = -9; s.nextFire = now + 0.3; bus.emit('dry', {}); }
    startReload(now);
    return false;
  }
  if (notYet(now)) { if (pressed) { L.pressAt = -9; bus.emit('notyet', {}); } return false; }
  shoot(now, s, w);
  L.pressAt = -9; L.steady = held && w.auto;
  return true;
}

/** The rest of a burst leaves by itself: letting go of the trigger does not stop it, an empty magazine does. */
function runBurst(now) {
  const s = G.self, w = gunOf(s);
  while (L.burst > 0 && now >= L.burstAt - 1e-6) {
    if (!canAct() || !w.burst || s.reloadUntil || now < s.drawUntil || s.ammo[w.id] <= 0) { L.burst = 0; return; }
    const at = L.burstAt;
    L.burst--; shoot(now, s, w, true); L.burstAt = at + w.burstGap;
  }
}

/** Aiming (SPEC 14.6): how far Scope is up (s.ads), its step and what the picture is magnified by. A bolt-action drops the
 *  scope while the bolt is worked and raises it again, at the step it was on, in time for the next shot. */
function scope(dt, now, s, w, inp) {
  const rise = w.scope ? ADS_TIME * 1.25 : ADS_TIME, want = !!inp.ads && s.alive && !w.melee && !s.prime.on;
  if (!want) L.step = 1; else if (inp.zoom && w.zooms) L.step = L.step === 2 ? 1 : 2;
  const bolt = boltAction(w) && now > s.lastShot + BOLT_SEE && now < (L.ready[w.id] || 0) - rise;
  s.adsOn = want && !s.reloadUntil && now >= s.drawUntil && !bolt;
  s.ads = clamp(s.ads + (s.adsOn ? dt : -dt) / rise, 0, 1);
  s.zoomLv = s.adsOn ? (w.zooms ? L.step : 1) : 0;
  const to = zoomAt(w, want ? L.step : 1);
  if (s.ads <= 0) { L.mag = 0; s.zoom = 1; return; }
  if (!L.mag) L.mag = to;
  if (want) { L.mag = U.damp(L.mag, to, ZOOM_RATE, dt); if (Math.abs(L.mag - to) < 0.005) L.mag = to; }
  s.zoom = lerp(1, L.mag, s.ads);
}

/** With the blade in hand Scope is the heavy swing. Where a tap switches Scope (cfg.scopeTap) every tap is one. */
function blade(now, s, inp) {
  const w = gunOf(s), on = !!inp.ads, was = L.adsWas;
  L.adsWas = on;
  if (!w.melee || s.prime.on) return;
  if (L.windAt && now >= L.windAt) { if (canAct()) landSwing(s, w, true, reachFor(w)); else L.windAt = 0; }
  if (was !== null && on !== was && (on || (inp.touch && (G.cfg || DEFAULT_CFG).scopeTap)) && canAct()) L.heavyAt = now;
  if (now - L.heavyAt <= FIRE_BUFFER && canAct() && swing(now, s, w, true)) L.heavyAt = -9;
}

/** Looking the weapon over: the model and the sound both wait for this one event. Only with both hands free and the weapon up. */
function lookOver(now, s) {
  if (!s.alive || G.paused || !inMatch() || s.prime.on || now < s.reloadUntil || now < s.drawUntil || s.ads > 0.02) return;
  const vm = ctx && ctx.mods && ctx.mods.Viewmodel; if (vm && vm.handsFree && !vm.handsFree()) return;      // the model draws longer than the rules ask, at the start of a match for one
  bus.emit('inspect', { by: G.meId, w: s.weapon, mine: true });
}

function simulate(dt, now) {
  const s = G.self, inp = G.input, play = G.phase === 'play';
  let w = gunOf(s);
  if (s.reloadUntil && now >= s.reloadUntil) { s.ammo[w.id] = w.mag; s.reloadUntil = 0; }
  scope(dt, now, s, w, inp);
  recoil(dt, now, s, w);
  look(s, w, inp);
  if (G.world === 'ar') moveReal(dt, s); else moveYard(dt, s, w, inp, play && s.alive);
  if (s.overcharge > 0) s.overcharge = Math.max(0.1, s.overcharge - dt);    // the host says when it really ends
  if (L.bloom !== 0 && now - s.lastShot > w.gap * 1.5 + 0.04) { L.bloom *= Math.exp(-dt * 7); if (Math.abs(L.bloom) < 0.005) L.bloom = 0; }
  setSpread(s, w);
  probe(now);
  if (inp.slot === 0 || inp.slot === 1 || inp.slot === 2) Client.swap(inp.slot); else if (inp.swap) Client.swap();
  if (inp.reload) Client.reload();
  if (inp.inspect) lookOver(now, s);
  if (inp.gadget) { if (own(BY_HAND, inp.gadget)) startPrime(inp.gadget, now); else if (!s.prime.on || s.prime.out) Client.useGadget(inp.gadget); }
  stepThrow(now, s, inp);
  blade(now, s, inp);
  runBurst(now);
  pullTrigger(now, !!inp.fire);
  w = gunOf(s);
  if (!w.melee && canAct() && !s.prime.on && s.ammo[w.id] <= 0 && now - s.lastShot > 0.25) startReload(now);
}

/** Paused: hands off. Nothing moves, and a trigger held through the menu does not fire the moment play resumes. */
function idle() {
  const s = G.self;
  s.vx = 0; s.vz = 0; s.speed = 0; s.adsOn = false;
  L.adsWas = null;                                                 // Scope held through the menu is no heavy swing either
  L.held = false; L.steady = false; L.pressAt = -9; L.cold = true;
  dropPrime(s);
}

/** A paused practice match stands still: push every running timer along so nothing expires meanwhile. */
function shiftTimers(dt) {
  const s = G.self;
  if (s.reloadUntil) s.reloadUntil += dt;
  if (s.respawnAt) s.respawnAt += dt;
  if (s.blindUntil) s.blindUntil += dt;
  s.nextFire += dt; s.lastShot += dt; s.lastDamageAt += dt; L.swapAt += dt; L.burstAt += dt; if (L.windAt) L.windAt += dt; s.drawUntil += dt; L.gadgetAt += dt; L.snapT += dt; L.healAt += dt;
  for (const id in L.ready) L.ready[id] += dt;
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i], b = v._buf;
    v.lastShot += dt; v.lastHurt += dt; v.diedAt += dt; v.spawnedAt += dt;
    for (let k = 0; k < b.length; k++) b[k].t += dt;
    v._play.hold(dt);
  }
}

function tickClock(dt, now) {
  const c = G.clock;
  if (G.phase === 'play') { c.left = Math.max(0, c.left - dt); return; }
  if (c.wait) { L.cdAt = now; return; }
  // With friends the host counts down in real time and so does this clock: after a frame that stalled (main.js steps
  // a quarter second of it at most) the numbers skip ahead, instead of GO cutting the last one short. Alone, the
  // host waits for this page (Host.update), and frame time is the right measure.
  const real = G.role !== 'solo' && L.cdAt !== null ? Math.max(dt, now - L.cdAt) : dt; L.cdAt = now;
  c.countdown = Math.max(0, c.countdown - real); if (ctx && ctx.mods.Room && ctx.mods.Room.hold && (G.role === 'solo' || (ctx.mods.Host && ctx.mods.Host.active && ctx.mods.Host.alone()))) c.countdown = Math.max(c.countdown, RULES.countdown - 0.5);   // as the host does
  const n = Math.ceil(c.countdown); if (c.walk && n <= 3) { c.walk = false; rumble(60); }
  if (n >= 1 && n <= 3 && n !== L.counted) { L.counted = n; say(n === 3 ? 'three' : n === 2 ? 'two' : 'one'); }
}

// ---------------------------------------------------------------------------------------------------------------
// Remote players: snapshot buffer and interpolation
// ---------------------------------------------------------------------------------------------------------------

function makeView(id) {
  return {
    id, name: '', team: 0, bot: 0, skin: 'stock', beam: 'stock', mk: 1, w: DEFAULT_SLOTS[0], x: 0, z: 0, yaw: 0, pitch: 0, ads: false,
    hp: RULES.hp, alive: true, guard: false, shield: 0, over: false, energy: 0, k: 0, d: 0, a: 0, score: 0, streak: 0,
    lives: 0, away: false, outside: false, dark: false, adrift: false, acc: 0, boss: null, hpMax: RULES.hp, perk: null, top: -1,
    rx: 0, rz: 0, ryaw: 0, rpitch: 0, speed: 0, isMe: false, foe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9,
    _buf: [], _play: new Playback(), _mark: 0, _size: 1, _tagAt: -99, _tagYaw: 0, _tagId: -1, _shotAt: -99, _shotYaw: 0, _shotAway: 0, _shotId: 0, _shotGuess: 0, _aimAt: -99, _aimYaw: 0, _told: false, _hitAt: -99, _hitMe: false,
  };
}

function snapTo(v, x, z, yaw, pitch) {
  v._buf.length = 0; v._play.reset(); v.rx = x; v.rz = z; v.ryaw = yaw; v.rpitch = pitch; v.speed = 0;
}
/** News of where somebody stands. at: when that was (match time in ms), from hosts that say so. */
function hearPose(v, at) {
  if (Number.isFinite(at)) v._play.push(at / 1000, v.x, v.z, v.yaw, v.pitch, G.now); else pushSample(v, L.snapT, v.x, v.z, v.yaw, v.pitch);
}
function draw(v, now, dt) {
  if (!v._play.poses.length) { interpolate(v, now - INTERP, dt); return; }
  const pace = v._play.step(v, now, dt, !v.alive);
  v.speed = U.damp(v.speed, v.alive ? Math.min(pace, 9) : 0, 10, dt);
}
/** For a hit claim: the moment of the match this player is drawn at, so that the host can look where they were then. */
const drawnAt = (v, claim) => { if (v && v._play.at !== null && v._play.poses.length) claim.at = Math.round(v._play.at * 1000); return claim; };

/** For hosts that do not say when. Two snapshots that come (nearly) at once are one: the line held the first one up. */
function pushSample(v, t, x, z, yaw, pitch) {
  const b = v._buf, last = b[b.length - 1];
  if (last && t < last.t + 0.02) { last.x = x; last.z = z; last.yaw = yaw; last.pitch = pitch; return; }
  const q = b.length >= SAMPLES ? b.shift() : { t: 0, x: 0, z: 0, yaw: 0, pitch: 0 };
  q.t = t; q.x = x; q.z = z; q.yaw = yaw; q.pitch = pitch;
  b.push(q);
}

function interpolate(v, at, dt) {
  const b = v._buf, n = b.length;
  if (!n) return;
  let i = n - 1;
  while (i > 0 && b[i].t > at) i--;
  const a = b[i];
  let pace = 0;
  if (i < n - 1 && a.t <= at) {
    const c = b[i + 1], span = c.t - a.t, f = (at - a.t) / span;
    v.rx = lerp(a.x, c.x, f); v.rz = lerp(a.z, c.z, f); v.ryaw = U.lerpAngle(a.yaw, c.yaw, f); v.rpitch = lerp(a.pitch, c.pitch, f);
    pace = U.dist2(a.x, a.z, c.x, c.z) / span;
  } else {
    v.rx = a.x; v.rz = a.z; v.ryaw = a.yaw; v.rpitch = a.pitch;
    const lead = at - a.t;
    if (n > 1 && lead > 0 && lead < 0.1 && v.alive) {              // a late snapshot: carry on briefly, then hold
      const p = b[n - 2], span = a.t - p.t;
      v.rx += (a.x - p.x) / span * lead; v.rz += (a.z - p.z) / span * lead;
      pace = U.dist2(p.x, p.z, a.x, a.z) / span;
    }
  }
  v.speed = U.damp(v.speed, v.alive ? Math.min(pace, 9) : 0, 10, dt);
}

function mirrorSelf() {
  const v = G.players.get(G.meId), s = G.self;
  if (!v) return;
  v.x = v.rx = s.x; v.z = v.rz = s.z; v.yaw = v.ryaw = s.yaw; v.pitch = v.rpitch = s.pitch;
  v.speed = s.speed; v.w = s.weapon; v.mk = gunOf(s).mk; v.ads = s.ads > 0.5; v.hp = s.hp; v.alive = s.alive; v.guard = s.guard; v.shield = s.shield; v.energy = s.energy;
}

// ---------------------------------------------------------------------------------------------------------------
// Host messages
// ---------------------------------------------------------------------------------------------------------------

function applySet(set) {
  if (!set || typeof set !== 'object') return;
  G.set = { ...G.set, ...set };
  G.set.fair = G.set.fair === true;
  G.set.lives = set.lives === 1 ? 1 : 0;                           // the host's word; one that says nothing plays with respawns
  G.world = G.set.world === 'ar' ? 'ar' : 'sim';
}

function beginMatch(m) {
  resetMatch();
  const mine = L.slots ? L : loadout(G.profile);                 // the loadout my hello announced
  resetSelf(mine.slots, G.set.fair ? [1, 1] : mine.mk);          // fair play: every blaster is Mk I
  if (G.tryOut === BLADE) G.self.weapon = BLADE;
  resetRound();
  L.matchN = Number.isFinite(m.n) ? m.n : null;
  const o = m.origin;
  G.origin = o && Number.isFinite(o.lat) && Number.isFinite(o.lon) ? { lat: o.lat, lon: o.lon } : null;
  G.clock.left = num(G.set.mins) * 60;
  G.self.lives = livesOf(G.set);
}

function onWelcome(m) {
  G.meId = m.id; G.hostHid = m.hid === 1; for (const e of Cloth.mine.values()) { e.n = 0; e.at = G.now; }      // a new line: what was said on the old one may be lost
  applySet(m.set);
  if (m.ver && m.ver !== VERSION) bus.emit('toast', { text: 'The host runs game version ' + String(m.ver).slice(0, 8) + '. Reload the page if the match misbehaves.', kind: 'warn' });
}

function onKick(m) {
  const why = typeof m.why === 'string' ? m.why.trim().slice(0, 200) : '';
  if (ctx && ctx.Flow) ctx.Flow.leave(why || 'You were removed from the match.');
}

/** Show the lobby. Practice has none: there the next countdown follows at once. */
function toLobby() {
  if (G.role === 'solo') return;
  L.sendAt = 0;                                                    // the host hears from me (and my GPS fix) right away
  const back = G.phase === 'end';
  setPhase('lobby');
  if (back && G.meId) send(Client.hello());                        // the next match starts from what my profile holds now
}

/** The match is on: use up my armed boosts, once, and hand the host the receipt (SPEC 12.4). A lobby that never
 *  started costs nothing because this only runs when play begins. m.boosts = the host already holds my receipt for
 *  this match (the page was reloaded mid-match): those are in effect and nothing is used up again. */
function settleBoosts(m) {
  const s = G.self, fair = G.set.fair === true;
  if (Array.isArray(m.boosts)) {
    if (!L.settled) s.boosts = cleanBoosts(m.boosts, fair);
    L.settled = true;
    return;
  }
  if (!L.settled) {
    L.settled = true;
    s.boosts = G.profile && !G.tryOut ? cleanBoosts(takeBoosts(G.profile, wall(), fair), fair) : [];
    if (s.boosts.length) commit(G, 'boost');
  }
  send({ t: 'boost', use: s.boosts.slice() });
}

function onLobby(m) {
  applySet(m.set);
  const players = Array.isArray(m.players) ? m.players.filter((q) => q && typeof q === 'object') : [];
  for (const q of players) { q.beam = BEAM_IDS.includes(q.beam) ? q.beam : BEAM_IDS[0]; q.mk = markOk(q.mk); }
  G.lobby = { players, canStart: !!m.canStart, why: typeof m.why === 'string' ? m.why : '' };
  if (!inMatch()) toLobby();                                       // roster news never pulls anyone out of a running match
}

function onPhase(m) {
  applySet(m.set);
  if (m.phase === 'lobby') {
    G.origin = null;                                               // the next match gets its own arena frame
    toLobby();
  } else if (m.phase === 'countdown' && Array.isArray(m.wait) && G.phase === 'countdown' && m.n === L.matchN) {      // the clock stands for a phone that is still loading, or goes on: nothing else has changed
    G.clock.wait = m.wait.length ? m.wait : null; G.clock.countdown = num(m.countdown); L.cdAt = G.now;
  } else if (m.phase === 'countdown') {
    const counted = G.phase === 'countdown' ? L.counted : 0;      // a repeated message (reconnect) does not count again
    beginMatch(m);
    L.counted = counted; G.clock.wait = Array.isArray(m.wait) && m.wait.length ? m.wait : null;
    G.clock.countdown = Number.isFinite(m.countdown) ? Math.max(0, m.countdown) : RULES.countdown;
    G.clock.walk = G.clock.countdown > RULES.countdown;            // with friends in the real world: first the time to walk apart, then the 3-2-1
    if (G.clock.walk) rumble(60);
    L.cdAt = G.now;                                                // the host said so now: real time counts from here
    setPhase('countdown');
  } else if (m.phase === 'play') {
    const counted = G.phase === 'countdown';
    if (!inMatch()) beginMatch(m);                                 // joining a match that is already running
    G.clock.countdown = 0; G.clock.wait = null;
    setPhase('play');
    settleBoosts(m);
    if (counted) say('go');
  }
}

function syncSelf(p) {
  const s = G.self, now = G.now, sim = G.world === 'sim', stood = s.alive && !!p.alive;
  if (p.alive && !s.alive) { revive(); if (sim) place(p.x, p.z, p.yaw); L.placed = true; }      // the spawn event adds the fanfare
  else if (!p.alive && s.alive) die(now, null);
  if (Number.isFinite(p.hp)) {
    const up = p.hp - s.hp;                                        // healing comes in small steps; a jump is a med kit
    if (up > HEAL_JUMP) L.healAt = -9; else if (up > 0 && stood) L.healAt = now;
    s.hp = p.hp;
    if (s.hp >= LOW_OK) L.lowSaid = false;
  }
  s.guard = !!p.guard && now - s.lastShot > 0.5;                   // my own shot ends the guard before the host says so
  s.shield = num(p.shield);
  if (Number.isFinite(p.energy) && !(now < L.energyHold && p.energy > s.energy)) s.energy = p.energy;
  if (Number.isFinite(p.lives)) s.lives = p.lives;
  if (!p.over) s.overcharge = 0; else if (!(s.overcharge > 0)) s.overcharge = DROPS.overcharge.dur;
  if (!p.alive && livesOf(G.set) && Number.isFinite(p.lives)) {       // the host counts the lives: out means no countdown
    if (p.lives <= 0) s.respawnAt = 0; else if (!s.respawnAt) s.respawnAt = now + RULES.respawn;
  }
  if (!sim) return;
  if (!L.placed) { place(p.x, p.z, p.yaw); L.placed = true; L.drift = 0; return; }
  // The host owns positions: if it keeps me somewhere else (a missed respawn, a rejected move), go there.
  L.drift = s.alive && U.dist2(s.x, s.z, num(p.x), num(p.z)) > 5 ? L.drift + 1 : 0;
  if (L.drift >= 8) { place(p.x, p.z); L.drift = 0; }
}

function onSnap(m) {
  if (!inMatch()) return;
  const now = G.now, due = L.snapT + TICK;
  // arrival times jitter; a slowly corrected tick clock keeps the samples evenly spaced
  L.snapT = L.snapT > 0 && Math.abs(now - due) < 0.25 ? Math.min(now, due + (now - due) * 0.1) : now;
  L.at = Number.isFinite(m.at) ? m.at : 0; Ties.clock(L.at, now);  // the time of the match, from hosts that say it
  if (Number.isFinite(m.left)) G.clock.left = m.left;
  if (m.score && typeof m.score === 'object') G.teamScore = { 1: num(+m.score[1]), 2: num(+m.score[2]) };
  if (Array.isArray(m.players)) { readRoster(m.players); callRound(); }
  const e = m.ents;                                                // after the roster: the wave names its boss by player id
  if (e && typeof e === 'object') G.ents = { turrets: things(e.turrets), drops: things(e.drops), zone: hasSpot(e.zone) ? e.zone : null, wave: cleanWave(e.wave) };
}

/** Last Stand's wave as the HUD reads it (SPEC 13.3): numbers that are numbers, the boss only while that player is in
 *  the match, a whole count for each of the four upgrades, the seconds left to pick one. */
function cleanWave(w) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
  const perks = {}, got = w.perks && typeof w.perks === 'object' ? w.perks : null;
  for (const id of PERK_IDS) perks[id] = got ? count(got[id], PERKS[id].max) : 0;
  return { n: Math.max(0, num(w.n)), left: Math.max(0, num(w.left)), next: Math.max(0, num(w.next)),
    boss: typeof w.boss === 'string' && G.players.has(w.boss) ? w.boss : null, perks, pick: clamp(num(w.pick), 0, PICK_S),
    chance: clamp(num(w.chance), 0, CHANCE.hold) };
}

const IN = { all: 0, mates: 0, foes: 0, people: 0 };
/** Who is still in, by what the roster says: everyone, my side without me, the others; and how many of them other
 *  than me are people at their phones (a round goes on only while one is: drones do not play on by themselves). */
function countIn() {
  let all = 0, mates = 0, foes = 0, people = 0;
  for (let i = 0; i < L.list.length; i++) {
    const v = L.list[i]; if (!v.alive) continue;
    all++; if (!v.isMe) { if (v.foe) foes++; else mates++; if (!v.bot && !v.away) people++; }
  }
  IN.all = all; IN.mates = mates; IN.foes = foes; IN.people = people;
  return IN;
}
const teamRound = () => (MODES[G.set.mode] || MODES.ffa).teams;
/** One-life rounds, the moments worth a word (SPEC 13.17): each is said once a round, and only from what the host's
 *  roster says of who is still in. "Out" is said when the round goes on without me; when it ends the verdict says it.
 *  "One left" is the other side down to its last one, or a free-for-all down to two. */
function callRound() {
  if (!oneLife(G.set)) return;
  const { all, mates, foes, people } = countIn(), here = G.self.alive;
  if (here) L.rIn = true;                                          // in from the start of the round, not come in late
  if (all > L.rMost) L.rMost = all;
  if (mates > L.rMates) L.rMates = mates;
  if (foes > L.rFoes) L.rFoes = foes;
  if (G.phase !== 'play') return;
  // someone to play against was in the round once it was played (out by now or not): an opponent who left during the
  // countdown never was, and a round won that way is no "flawless"
  for (let i = 0; !L.rFaced && i < L.list.length; i++) if (L.list[i].foe && !L.list[i].isMe) L.rFaced = true;
  if (!L.rIn) return;
  const teams = teamRound();
  if (!here) {
    if (!L.rOut) { L.rOut = true; if (people > 0 && (teams ? mates > 0 && foes > 0 : foes > 1)) say('out'); }
    return;
  }
  if (teams && !L.rLast && L.rMates > 0 && mates === 0 && foes > 0) { L.rLast = true; say('last_alive'); }
  else if (!L.rDuel && (teams ? L.rFoes > 1 && foes === 1 : L.rMost > 2 && all === 2)) { L.rDuel = true; say('duel'); }
}
/** One-life rounds: someone else went out and the round is still open (the last one of a side and "one left" have
 *  their own lines, my own tag has the hit marker and the feed). */
function callOut(to, mine) {
  const { all, mates, foes } = countIn();
  if (!to.foe) { if (mates > 0 && foes > 0) say('mate_down'); }
  else if (!mine && (teamRound() ? foes > 1 : all > 2)) say('foe_down');
}
/** Hurt and still standing: "health low" once until I am well again; and where a shot came from when it came from
 *  outside my view - only from someone whose place is sure (on the range anyone, in the real world a drone: a
 *  friend's place there is a GPS guess), at most every FLANK_GAP seconds and the same side not twice in FLANK_SAME. */
function callHurt(e, fromYaw, hp, now) {
  // "take cover" only where cover heals: not in Last Stand, not in the final minute against people
  if (hp < LOW_HP && !L.lowSaid) { L.lowSaid = true; say(G.set.mode === 'horde' || G.noHeal ? 'low_hp_solo' : 'low_hp'); return; }
  const by = e.by === G.meId ? null : G.players.get(e.by);
  if (!by || !own(WEAPONS, e.src) || (G.world === 'ar' && !by.bot) || now - L.flankAt < FLANK_GAP) return;
  const rel = U.angDiff(fromYaw, G.self.yaw), off = Math.abs(rel);
  if (off < FLANK_VIEW) return;
  const line = off >= FLANK_BACK ? 'behind' : rel > 0 ? 'side_r' : 'side_l';
  if (line === L.flankLine && now - L.flankAt < FLANK_SAME) return;       // told already: it is news once
  L.flankAt = now; L.flankLine = line;
  say(line);
}

function readRoster(players) {
  const mark = ++L.mark;
  let mine = null;
  for (const p of players) {
    if (!p || typeof p.id !== 'string') continue;
    let v = G.players.get(p.id);
    const fresh = !v, wasAlive = !fresh && v.alive, px = fresh ? 0 : v.x, pz = fresh ? 0 : v.z;
    if (fresh) { v = makeView(p.id); G.players.set(p.id, v); }
    for (const k of SNAP_NUM) if (Number.isFinite(p[k])) v[k] = p[k];
    for (const k of SNAP_FLAG) if (p[k] !== undefined) v[k] = !!p[k];
    for (const k of SNAP_RARE) v[k] = p[k] === true;
    if (typeof p.name === 'string') v.name = p.name;
    if (typeof p.skin === 'string') v.skin = p.skin;
    if (BEAM_IDS.includes(p.beam)) v.beam = p.beam;
    if (p.mk !== undefined) v.mk = markOk(p.mk);
    if (own(WEAPONS, p.w)) v.w = p.w;
    if (p.acc !== undefined) v.acc = Number.isFinite(p.acc) ? p.acc : null;       // null: nobody knows where they are
    // only said of a boss or an upgrade target (SPEC 13.3, 13.4): not said, or not known here, means an ordinary player
    const boss = p.boss === undefined ? null : bossOf(p.boss);
    v.boss = boss ? boss.id : null; v._size = boss ? boss.size : 1;
    v.hpMax = Number.isFinite(p.hpMax) && p.hpMax > 0 ? p.hpMax : RULES.hp;
    v.perk = own(PERKS, p.perk) ? p.perk : null; v.top = Cloth.ids.indexOf(p.id);
    v._mark = mark; v.isMe = p.id === G.meId; v.outside = v.bot > 0 && v.away; if (v.outside) v.away = false;      // a bot who waits outside a real room that is full: he is nowhere to be seen, and nobody's phone went quiet
    if (v.isMe) { mine = p; continue; }
    if (fresh || (v.alive && !wasAlive) || U.dist2(px, pz, v.x, v.z) > 8) snapTo(v, v.x, v.z, v.yaw, v.pitch);
    hearPose(v, p.at); if (p.see !== undefined) Ties.hear(v, p.see, G.now);      // whom his camera has, and where (ties.js)
  }
  for (const [id, v] of G.players) if (v._mark !== mark) G.players.delete(id);      // they left the match
  relist();
  const me = G.players.get(G.meId) || null;
  for (let i = 0; i < L.list.length; i++) { const v = L.list[i]; v.foe = isFoe(me, v); }
  if (mine) { syncSelf(mine); mirrorSelf(); }
}

function confirmHit(to, zone, dmg, kill) {
  L.confirmTo = to; L.confirmAt = G.now; L.confirmKill = kill;
  bus.emit('hitconfirm', { to, zone, dmg, kill, head: zone === 'head' });
}

/** Compass bearing from the victim to whatever hurt them (the blast or the turret rather than its owner). null: a friend has hit me and nobody knows from where (whereis.js). */
function hurtBearing(e, victim) {
  const s = G.self, isMe = e.to === G.meId, from = G.players.get(e.by), friend = isMe && e.src !== 'turret' && Where.real(from), vx = isMe ? s.x : victim ? victim.rx : 0, vz = isMe ? s.z : victim ? victim.rz : 0;
  let ax = null, az = null;
  if (e.src !== 'turret' && own(SRC_NAME, e.src) && G.now - L.boomAt < 0.4) { ax = L.boomX; az = L.boomZ; if (friend && (unplaced(from) || U.dist2(vx, vz, ax, az) < 0.5)) return null; }
  else if (friend) return Where.of(from, G.now, own(WEAPONS, e.src) ? (G.now - from._aimAt < 1 ? from._aimYaw : from.ryaw) : null).yaw;
  else if (e.src === 'turret') {
    let low = Infinity;
    for (const u of G.ents.turrets) { const d = u.owner === e.by ? U.dist2(vx, vz, u.x, u.z) : Infinity; if (d < low) { low = d; ax = u.x; az = u.z; } }
  }
  if (ax === null) {
    const by = e.by === G.meId ? null : G.players.get(e.by);
    if (e.by === G.meId) { ax = s.x; az = s.z; } else if (by) { ax = by.rx; az = by.rz; }
  }
  if (ax === null || U.dist2(vx, vz, ax, az) < 0.05) return isMe ? s.lastDamageYaw : 0;
  return U.bearing(vx, vz, ax, az);
}

/** The host's echo of my own shot lists the hits it accepted. A person answers with a dmg event; a turret does not,
 *  so its hit marker is collected here and shown once the batch has said whether the turret survived. */
function struckTurrets(w, hits) {
  const s = G.self, boost = s.overcharge > 0 ? DROPS.overcharge.mul : 1;
  w = myGun(w.id);
  for (const h of hits) {
    if (!h || h.turret == null) continue;
    const u = G.ents.turrets.find((q) => q.id === h.turret), q = STRUCK.get(h.turret) || { dmg: 0, kill: false };
    const dist = vec3(h.p) ? U.dist2(s.x, s.z, h.p[0], h.p[2]) : u ? U.dist2(s.x, s.z, u.x, u.z) : 0;
    q.dmg += w.dmg * U.falloffMul(dist, w.falloff, w.range) * boost;
    STRUCK.set(h.turret, q);
  }
}

function onShot(e) {
  const by = G.players.get(e.by), w = own(WEAPONS, e.w), hits = Array.isArray(e.hits) ? e.hits : [];
  if (by) by.lastShot = G.now;
  if (!w) return;
  if (e.by === G.meId) { struckTurrets(w, hits); return; }         // the shot itself was drawn when I fired
  if (!vec3(e.o) || !vec3(e.d)) return;
  const n = clamp(Math.round(num(e.n)) || 1, 1, 12); const aim = U.anglesFrom(e.d[0], e.d[1], e.d[2]); let o = e.o, place = null;
  if (Where.real(by)) {                                            // a friend: from where he is seen, or worked out to be, not from his GPS place (SPEC 13.24)
    by._aimAt = G.now; by._aimYaw = aim.yaw; place = Where.of(by, G.now, PAST.has(e) || hits.some((h) => h && h.id === G.meId) ? aim.yaw : null);      // it has hit me or just missed me: his phone points at me
    if (place.sure) Where.hand(place, o = [0, 0, 0]);
  }
  for (let i = 0; i < n; i++) {
    const h = hits[i], d = [0, 0, 0];
    let len, hit = null, p = null;
    if (h && h.turret != null) { const u = G.ents.turrets.find((q) => q.id === h.turret); p = vec3(h.p) ? h.p : u ? [u.x, TURRET_Y, u.z] : null; }
    else if (h && h.id != null) { const v = G.players.get(h.id); p = vec3(h.p) ? h.p : v ? [v.rx, HIT_Y[zoneOf(h.zone)] * sizeOf(v), v.rz] : null; if (p) p = metAt(h.id, v, p, !!place); }
    if (p) {
      d[0] = p[0] - o[0]; d[1] = p[1] - o[1]; d[2] = p[2] - o[2];
      len = Math.max(1e-3, Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]));
      d[0] /= len; d[1] /= len; d[2] /= len;
      const turret = h.turret != null;
      hit = { kind: turret ? 'turret' : 'player', id: turret ? h.turret : h.id, zone: turret ? null : zoneOf(h.zone), p: [p[0], p[1], p[2]], n: [-d[0], -d[1], -d[2]] };
    } else {
      if (n > 1) pelletDir(aim.yaw, aim.pitch, w.spreadHip, i, n, L.rng, d); else spreadDir(aim.yaw, aim.pitch, 0, 0, d);
      const reach = n === 1 && Number.isFinite(e.len) ? e.len : w.range;
      const wall = Arena.ray(G.world, o[0], o[1], o[2], d[0], d[1], d[2], reach + 0.5);
      len = Math.min(wall.t, reach);
      const Room = G.world === 'ar' ? theRoom() : null, r = Room ? Room.ray(o, d, len) : null;      // my room, as far as my phone knows it
      if (r !== null && r > 0.3) { len = r; const p = [o[0] + d[0] * r, o[1] + d[1] * r, o[2] + d[2] * r]; if (!towardsFriend(p[0] - G.self.x, p[1] - EYE, p[2] - G.self.z)) hit = { kind: 'world', id: null, zone: null, p, n: Room.normal([p[0] - G.self.x, p[1] - EYE, p[2] - G.self.z], [0, 0, 0]), real: true, soft: false }; }
      else if (wall.kind !== 'none') hit = { kind: 'world', id: null, zone: null, p: [o[0] + d[0] * wall.t, o[1] + d[1] * wall.t, o[2] + d[2] * wall.t], n: [wall.nx, wall.ny, wall.nz] };
      if (place && !place.sure) hit = null;                         // from nowhere: no mark on a wall of mine
    }
    bus.emit('shot', { by: e.by, w: w.id, o: [o[0], o[1], o[2]], d, len, pellet: i, mine: false, hit, ...(place && { sure: place.sure }) });
  }
}
/** Where somebody else's round ends that has hit this one: p as the host has it, or, somebody who is really there, where they are. Me: here. Another friend: where the camera has him; does nobody know, and the
 *  shooter is a friend too, then only the way his phone pointed is left (null). */
function metAt(id, v, p, friend) {
  if (friend && id === G.meId) return [G.self.x, p[1], G.self.z];
  if (!Where.real(v)) return p;
  const at = Where.of(v, G.now); if (at.sure !== SEEN) return friend ? null : p;
  const a = at.yaw * DEG; return [G.self.x + Math.sin(a) * at.dist, at.height, G.self.z - Math.cos(a) * at.dist];
}

/** An upgrade target is taken, never tagged (SPEC 13.4): whatever a host says about hurting or downing one is no news. */
const isUpgrade = (id) => { const v = G.players.get(id); return !!v && v.perk !== null; };

// old (SPEC 6.1.1): a newer snapshot got here before this event. It has told the outcome, so the event is shown and changes nothing.
function onDmg(e, old) {
  if (isUpgrade(e.to)) return;
  const now = G.now, s = G.self, v = G.players.get(e.to), isMe = e.to === G.meId, mine = e.by === G.meId;
  const amt = num(+e.amt), absorbed = num(+e.absorbed), zone = zoneOf(e.zone);
  const hp = Number.isFinite(e.hp) ? e.hp : Math.max(0, (isMe ? s.hp : v ? v.hp : 0) - amt);
  const fromYaw = hurtBearing(e, v), from = e.by !== e.to ? G.players.get(e.by) : null; if (from) { from._hitAt = now; from._hitMe = isMe; }      // where they aim just now (aimsAt)
  if (v) { v.lastHurt = now; if (!old) { v.hp = hp; v.shield = Math.max(0, v.shield - absorbed); } }
  if (isMe) {
    if (!old) { s.hp = hp; s.shield = Math.max(0, s.shield - absorbed); }
    s.lastDamageAt = now; s.lastDamageYaw = fromYaw; L.healAt = -9;
    rumble(amt >= 30 ? 90 : 45);
    if (amt > 0 || absorbed > 0) L.rHurt = true;
  }
  bus.emit('damage', { to: e.to, by: e.by == null ? null : e.by, amt, src: e.src, zone, hp, absorbed, me: isMe, mine, fromYaw });
  if (isMe) { if (hp > 0) callHurt(e, fromYaw, hp, now); }
  else if (v && v.boss && hp > 0 && hp <= v.hpMax / 2 && L.halfFor !== e.to) { L.halfFor = e.to; say('boss_half'); }
  if (mine && !isMe) confirmHit(e.to, zone, Math.max(amt, absorbed), hp <= 0);
}

function onKill(e, old) {
  if (isUpgrade(e.to)) return;
  const now = G.now, s = G.self, to = G.players.get(e.to), by = G.players.get(e.by), isMe = e.to === G.meId, mine = e.by === G.meId;
  const what = own(SRC_NAME, e.src), head = !!e.head, streak = num(e.streak), first = !!e.first;
  const byName = by ? by.name : what ? what[0].toUpperCase() + what.slice(1) : 'Someone', toName = to ? to.name : 'Someone';
  if (to) { if (!(old && to.alive)) { to.alive = false; to.hp = 0; to.diedAt = now; } if (to.boss) L.bosses++; }
  if (mine && !isMe) { if (head) L.heads++; L.best = Math.max(L.best, streak); }
  if (isMe && !(old && s.alive)) die(now, mine ? 'your own ' + (what || 'shot') : byName);
  bus.emit('kill', { by: e.by == null ? null : e.by, to: e.to, src: e.src, head, streak, assists: Array.isArray(e.assists) ? e.assists : [], first, mine, me: isMe, byName, toName, ...(e.worth > 1 && { worth: e.worth }) });
  if (!isMe && to && oneLife(G.set) && G.phase === 'play' && L.rIn && G.self.alive) callOut(to, mine);
  if (!mine || isMe) return;
  if (!(L.confirmTo === e.to && L.confirmKill && now - L.confirmAt < 0.3)) confirmHit(e.to, head ? 'head' : 'body', 0, true);
  const step = STREAKS.find((q) => q.n === streak);
  if (step) bus.emit('streak', { n: step.n, label: step.label, line: step.line });
  else if (head && !first) L.headshot = true;                      // said after the batch, unless the host has a line of its own
  rumble(30);
}

function onSpawn(e, old) {
  const v = G.players.get(e.id), isMe = e.id === G.meId, x = num(+e.x), z = num(+e.z), yaw = num(+e.yaw);
  if (v) v.spawnedAt = G.now;
  if (v && !old) {
    v.alive = true; v.outside = false; v.hp = Number.isFinite(e.hp) ? e.hp : v.hpMax || RULES.hp; v.x = x; v.z = z; v.yaw = yaw; v.pitch = 0;       // a boss arrives with its own health
    if (!isMe) { snapTo(v, x, z, yaw, 0); if (L.at) v._play.push(L.at / 1000, x, z, yaw, 0, G.now); else pushSample(v, Math.min(G.now, L.snapT || G.now), x, z, yaw, 0); }
  }
  if (isMe && !(old && L.placed)) { revive(); if (G.world === 'sim') place(x, z, yaw); else if (!L.arLive && (G.pose.anchor || !G.pose.fix)) { G.self.x = x; G.self.z = z; } L.placed = true; L.drift = 0; mirrorSelf(); }
  bus.emit('spawn', { id: e.id, x, z, yaw, me: isMe });
}

function onReload(e) {
  const w = own(WEAPONS, e.w), v = G.players.get(e.by);
  if (!w || e.by === G.meId) return;
  const dur = Number.isFinite(e.dur) && e.dur > 0 ? Math.min(e.dur, 10) : gunAt(w.id, v ? v.mk : 1).reload;   // upgrades and Fast Hands shorten it
  bus.emit('reload', { by: e.by, w: w.id, dur, mine: false });
}
function onSwap(e) {
  const w = own(WEAPONS, e.w), v = G.players.get(e.by);
  if (!w || e.by === G.meId) return;
  const from = v ? v.w : null;
  if (v) v.w = w.id;
  bus.emit('swap', { by: e.by, w: w.id, from, draw: w.draw, mine: false });
}
/** Somebody else's blade (mine was drawn when I swung it): it comes when the swing lands. */
function onSwing(e) {
  if (e.by === G.meId) return;
  const by = G.players.get(e.by), h = e.hit, v = h && typeof h === 'object' ? G.players.get(h.id) : null;
  if (by) by.lastShot = G.now;
  const hit = v ? { kind: 'player', id: v.id, zone: zoneOf(h.zone), p: vec3(h.p) ? h.p : [v.rx, CHEST * sizeOf(v), v.rz] } : null;
  bus.emit('swing', { by: e.by, heavy: !!e.heavy, hit, wind: 0, mine: false });
}
function onGadget(e) {
  if (!own(GADGETS, e.g)) return;
  const at = (a) => (vec3(a) ? a : null), n = (v) => (Number.isFinite(v) ? v : null);     // each gadget fills in its own fields
  if (e.by === G.meId) {
    if (L.open > 0 && --L.open === 0) L.energyHold = Math.min(L.energyHold, G.now + 0.2);      // the host has counted it: its number is good again
    while (L.flew.length && G.now - L.flew[0] > ANSWER_S) L.flew.shift();
    if (BY_HAND[e.g] && L.flew.length) { L.flew.shift(); return; }       // it has been in the air since it left my hand (fly)
  }
  const real = Where.real(G.players.get(e.by)), w = real ? Where.of(G.players.get(e.by), G.now) : null;       // a friend's hand is where he is seen (whereis.js); nobody knows: from nowhere
  bus.emit('gadget', { by: e.by, g: e.g, from: real ? (w.sure ? Where.hand(w, [0, 0, 0]) : null) : at(e.from), to: at(e.to), dur: n(e.dur), d: at(e.d), speed: n(e.speed), maxT: n(e.maxT), mine: e.by === G.meId });
  // SPEC 13.17: my own grenade or flash is called as it leaves my hand; a grenade that is not mine or a friend's and
  // will land on me is shouted (the HUD shows it too). Real world, the thrower a person and we are not both placed
  // (13.14): the host counts it on me only when it lands on my own spot, so only then is anyone told to move.
  if (e.by === G.meId) return outLine(e.g);
  if (e.g !== 'nade' || !vec3(e.to) || G.phase !== 'play' || !G.self.alive) return;
  const by = G.players.get(e.by);
  if (by && !by.foe) return;
  const reach = unplaced(by) ? AT_SPOT : GADGETS.nade.radius;
  if (U.dist2(G.self.x, G.self.z, e.to[0], e.to[2]) < reach) say('nade_near');
}
function onBoom(e) {
  if (!vec3(e.p)) return;
  const p = seenBoom(e); L.boomAt = G.now; L.boomX = p[0]; L.boomZ = p[2];
  bus.emit('boom', { kind: e.kind, p, r: num(e.r) });
}
function onBlind(e) {
  const isMe = e.id === G.meId, dur = num(e.dur);
  if (isMe) G.self.blindUntil = Math.max(G.self.blindUntil, G.now + dur);
  bus.emit('blind', { id: e.id, dur, me: isMe });
}
function onTurret(e) {
  const struck = e.op === 'die' ? STRUCK.get(e.id) : null;
  if (struck) struck.kill = true;
  bus.emit('turret', { op: e.op, id: e.id, to: vec3(e.to) || typeof e.to === 'string' ? e.to : null, hit: e.hit === undefined ? null : e.hit });
}
function onDrop(e) {
  const isMe = e.by != null && e.by === G.meId;
  if (isMe && e.op === 'pick' && e.kind === 'overcharge') { G.self.overcharge = DROPS.overcharge.dur; say('overcharge'); }
  bus.emit('drop', { op: e.op, id: e.id, kind: e.kind, x: num(e.x), z: num(e.z), eta: num(e.eta), by: e.by == null ? null : e.by, me: isMe });
}
function onZone(e) {
  const team = num(e.team);
  bus.emit('zone', { op: e.op, team, x: num(e.x), z: num(e.z), mine: team !== 0 && team === myTeam() });
}
function onWave(e) {
  const boss = e.boss == null ? null : bossOf(e.boss);
  L.waveN = num(e.n); L.bossKind = boss ? boss.id : null; L.bossAt = G.now;      // the announcer names the boss (onSay)
  bus.emit('wave', { n: L.waveN, count: num(e.count), boss: L.bossKind });
}
/** Upgrades after a boss (SPEC 13.4), one shape for all three: ids = the targets on offer (player ids), id = the
 *  upgrade taken, by = who tagged it, at = where it hung (always a place), mine = I took it. */
function onPerk(e) {
  const out = { op: e.op, ids: [], id: null, by: null, at: null, mine: false };
  if (e.op === 'offer') {
    if (Array.isArray(e.ids)) for (const id of e.ids) if (typeof id === 'string' && id && !out.ids.includes(id) && out.ids.length < PERK_IDS.length) out.ids.push(id);
    if (!out.ids.length) return;
  } else if (e.op === 'take') {
    if (!own(PERKS, e.id)) return;
    const s = G.self;
    let x = s.x, y = CHEST, z = s.z;
    if (vec3(e.at)) { x = e.at[0]; y = e.at[1]; z = e.at[2]; }
    else for (let i = 0; i < L.list.length; i++) if (L.list[i].perk === e.id) { x = L.list[i].rx; z = L.list[i].rz; break; }
    out.id = e.id; out.by = typeof e.by === 'string' ? e.by : null; out.at = [x, y, z]; out.mine = out.by !== null && out.by === G.meId;
  } else if (e.op !== 'gone') return;
  bus.emit('perk', out);
  if (out.mine && out.id && own(LINES, 'perk_' + out.id)) say('perk_' + out.id);      // the upgrade I took, by name (SPEC 13.17)
}
/** Second chance (SPEC 13.16), only in a run played alone. offer: G.chance holds it until the host takes the answer
 *  or lets it pass. take: the cash is charged here, when the host says the player is back, never before. */
function onChance(e) {
  if (G.role !== 'solo') return;
  if (e.op === 'offer') {
    G.chance = { secs: clamp(num(e.secs) || CHANCE.secs, 1, CHANCE.hold), cost: CHANCE_COST, how: null, adUsed: false };
    bus.emit('chance', { op: 'offer', secs: G.chance.secs, cost: CHANCE_COST });
    return;
  }
  if (e.op !== 'take' && e.op !== 'gone') return;
  const c = G.chance;
  if (!c) return;
  G.chance = null;
  let paid = 0;
  if (e.op === 'take' && c.how === 'cash' && G.profile && payChance(G.profile, wall()).ok) { paid = CHANCE_COST; commit(G, 'chance'); }
  bus.emit('chance', { op: e.op, how: e.op === 'take' ? c.how : null, paid });
}
const forMe = (to) => to == null || to === G.meId || to === 't' + myTeam();
/** The host's lines (SPEC 13.17). "Next wave incoming" is not said over the first one. Two get more from what this client knows: a boss wave is called by the name of its
 *  boss when the wave news came with it, and a cleared wave before a boss wave says that a boss is next. */
function onSay(e) {
  if (!forMe(e.to) || (e.line === 'wave' && L.waveN === 1)) return;
  const named = e.line === 'boss' && L.bossKind && G.now - L.bossAt < 1 ? 'boss_' + L.bossKind : null;
  say(named && own(LINES, named) ? named : e.line);
  if (e.line === 'wave_clear' && L.waveN > 0 && (L.waveN + 1) % BOSS_EVERY === 0) say('boss_next');
}
function onEnergy(e) { if (e.id === G.meId) bus.emit('energy', { amt: num(e.amt), why: e.why }); }   // the count itself comes with the snapshot
function onToast(e) { if (forMe(e.to) && !(e.id && e.id === G.meId) && typeof e.text === 'string') bus.emit('toast', { text: e.text, kind: 'info', ...(typeof e.who === 'string' && { who: e.who, left: num(e.left) }) }); }

/** A round of a friend's went past me, as their camera saw it (the host says so right after their shot, `flew`): on which side and how far comes from there, GPS has no part in it. off: decimetres, minus = on my left as they see me.
 *  Where they stand comes from whereis.js; does nobody know, then it is heard in the middle and nothing is drawn (x, z and d are null). */
let flew = null; const PAST = new Set();      // PAST: the shots of this message that have just missed me
function onNear(e) {
  const s = G.self, f = flew && flew.by === e.by ? flew : null, v = G.players.get(e.by); if (e.to !== G.meId || !f || !vec3(f.d) || !v || !s.alive || G.world !== 'ar' || !num(e.off)) return;
  const w = Where.of(v, G.now, U.anglesFrom(f.d[0], f.d[1], f.d[2]).yaw), on = w.sure > 0, a = (w.yaw || 0) * DEG, x = -Math.sin(a), z = Math.cos(a), off = clamp(e.off, -25, 25) / 10; v._told = true;
  bus.emit('near', { by: e.by, w: f.w, x: on ? s.x - z * off : null, z: on ? s.z + x * off : null, d: on ? [x, 0, z] : null, o: on ? Where.hand(w, [0, 0, 0]) : null, miss: Math.abs(off), far: clamp(w.dist, 4, 14) });
}
const EVENTS = Object.assign(Object.create(null), {
  near: onNear, shot: onShot, dmg: onDmg, kill: onKill, spawn: onSpawn, reload: onReload, swap: onSwap, swing: onSwing, gadget: onGadget, boom: onBoom,
  blind: onBlind, turret: onTurret, drop: onDrop, zone: onZone, wave: onWave, perk: onPerk, say: onSay, energy: onEnergy, toast: onToast,
  chance: onChance,
});

function onEv(m) {
  if (!Array.isArray(m.e)) return;
  const live = inMatch();
  L.headshot = false; L.spoke = false;
  let q = null; PAST.clear(); for (const e of m.e) if (e && e.k === 'shot') q = e; else if (e && e.k === 'near' && q && q.by === e.by && e.to === G.meId) { PAST.add(q); const v = G.players.get(e.by); if (v) v._told = true; }      // before the shot itself is heard, or its first round would whistle twice
  for (const e of m.e) {
    const fn = e && EVENTS[e.k]; if (e && e.k === 'shot') flew = e;
    if (fn && (live || fn === onSay || fn === onToast)) fn(e, m.old === true);     // match events mean nothing once the match is over
  }
  if (L.headshot && !L.spoke) say('headshot');
  for (const [id, q] of STRUCK) confirmHit(id, 'body', Math.max(1, Math.round(q.dmg)), q.kill);
  STRUCK.clear();
}

/** Short names of what a new level opens in the shop: items with a level in (from, to], lowest level first.
 *  Upgrades are named once per mark ("Mk II upgrades"), not once per blaster. */
function unlockedBy(from, to) {
  const out = [];
  for (const it of ITEMS.filter((q) => q.lvl > from && q.lvl <= to).sort((a, b) => a.lvl - b.lvl)) {
    const name = it.kind === 'mark' ? MARKS[it.mk].name + ' upgrades' : it.name;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** A board row for the screens: what the host sent, plus out (true only in a one-life round, for whoever was tagged
 *  out) and w (the blaster in hand at the end; always one that exists). */
const boardRow = (r) => ({ ...r, out: r.out === true, w: own(WEAPONS, r.w) ? r.w : DEFAULT_SLOTS[0] });

/** Trying a blaster is over (left, or another match was started over it). */
function endTry() {
  const id = G.tryOut;
  if (!id) return;
  G.tryOut = null; L.slots = null; L.mk = null;
  bus.emit('tryout', { id, on: false });
}

/** My profile changed while I wait in a lobby or over the results (something bought or put on): tell the host what I bring now. */
function onEcon() { if ((G.phase === 'lobby' || G.phase === 'end') && G.meId && G.role !== 'solo') send(Client.hello()); }

/** The match key a profile was last paid for (host code and match number): a result is never paid twice, however
 *  often the page is reloaded or the host repeats it. '' when there is nothing to tell matches apart by. */
const matchKey = (n) => (G.net && G.net.code && Number.isFinite(n) ? G.net.code + ':' + n : '');

function onEnd(m) {
  const result = m.result;
  if (!result || typeof result !== 'object') return;
  if (G.tryOut) { if (ctx && ctx.Flow) ctx.Flow.leave(); return; }          // trying a blaster has no result: nothing is paid or counted (SPEC 14.9)
  if (inMatch()) {
    if (Number.isFinite(m.n) && L.matchN !== null && m.n !== L.matchN) return;   // the end of some other match, replayed
    settle(result, matchKey(Number.isFinite(m.n) ? m.n : L.matchN), true);
    return;
  }
  // Not in a match: a repeated end must not pay out twice. One case is news: I played that match, my page was
  // reloaded (or lost the host) before it ended, and I am back while the host still shows the result. Then it is
  // mine too, once: the results come up and I am paid for what I did in it (SPEC 13.11).
  const key = matchKey(m.n), prof = G.profile;
  if (G.phase !== 'lobby' || G.role === 'solo' || !key || !prof || prof.paidFor === key) return;
  if (!Array.isArray(result.board) || !result.board.some((r) => r && r.id === G.meId)) return;
  settle(result, key, false);
}

/** A result is in: work out my verdict, pay my profile once, and hand the result to the screens. live = it ended
 *  while I was playing it (the win or lose moment plays first); otherwise the results open at once. */
function settle(result, key, live) {
  const board = Array.isArray(result.board) ? result.board.filter((r) => r && typeof r === 'object').map(boardRow) : [], row = board.find((r) => r.id === G.meId) || null;
  const outcome = matchOutcome(result, G.meId, row ? row.team : myTeam()), prof = G.profile;
  const clean = { ...result, board, bosses: count(result.bosses, MAX_COUNT) };       // my copy: the host's message stays as it came
  if (Number.isFinite(result.secs)) clean.secs = Math.max(0, Math.floor(result.secs)); else delete clean.secs;   // not said = full length
  let pay = null, best = null, xp = { gained: 0, before: prof ? num(prof.xp) : 0, after: prof ? num(prof.xp) : 0 };
  if (prof && row && !(key && prof.paidFor === key)) {
    const st = prof.stats || (prof.stats = {});
    const add = (key, n) => { st[key] = num(st[key]) + num(n); };
    add('matches', 1); add('wins', outcome === 'win' ? 1 : 0); add('tags', row.k); add('downs', row.d); add('assists', row.a);
    add('heads', row.heads); add('shots', row.shots); add('hits', row.hits); add('waves', tally(clean, row).waves);
    st.bestStreak = Math.max(num(st.bestStreak), num(row.best));
    if (clean.mode === 'horde') {                                  // the most waves cleared in one run (SPEC 13.23)
      const waves = tally(clean, row).waves, before = num(st.bestWave);
      st.bestWave = Math.max(before, waves); best = { waves: st.bestWave, before, fresh: before > 0 && waves > before };
    }
    // XP (doubled by the Double XP boost), cash, level rewards and daily tasks, all in one place: core/economy.js
    pay = applyMatch(prof, { xp: matchXp(clean, row, outcome), result: clean, row, outcome, humans: board.filter((r) => !r.bot).length,
      used: live ? G.self.boosts.slice() : [], now: wall() });
    xp = pay.xp;
    if (key) prof.paidFor = key;
    commit(G, 'match');
  }
  const levelBefore = levelForXp(xp.before), levelAfter = levelForXp(xp.after);
  G.result = { ...clean, outcome, xp: { gained: xp.gained, before: xp.before, after: xp.after, levelBefore, levelAfter, unlocked: unlockedBy(levelBefore, levelAfter) }, pay, ...(best ? { best } : {}) };
  if (result.teamScore) G.teamScore = { 1: num(+result.teamScore[1]), 2: num(+result.teamScore[2]) };
  L.sendAt = 0; G.self.healing = false;
  G.endAt = live ? G.now : 0;                                      // the end moment is timed from here (SPEC 13.1)
  if (!live) G.result.late = true;                                 // a match long over has no such moment: the results open at once
  idle();
  for (let i = 0; i < L.list.length; i++) L.list[i].speed = 0;
  setPhase('end');
  if (G.role !== 'solo' && G.meId && result.reason !== 'lost') send(Client.hello());      // the next round may start straight from here: it starts from what my profile holds now
  bus.emit('result', { result: G.result });
  if (live) {
    if (outcome === 'win' && oneLife(G.set) && L.rIn && G.self.alive) {      // a win worth a word of its own (SPEC 13.17)
      if (L.rLast) say('clutch'); else if (!L.rHurt && L.rFaced) say('flawless');
    }
    const record = !!best && best.fresh;
    if (record) say('new_best');
    if (!record || outcome === 'win') say(outcome);                // a run that beat the best is no defeat
  }
}

/** The result of the match as this phone last saw it (endLocal): the board from the last snapshot, my own row with
 *  what the events told me (head tags, best streak) and what I counted myself (shots, hits). */
function localResult() {
  const horde = G.set.mode === 'horde', lives = !!livesOf(G.set), wave = G.ents.wave, s = G.self;
  const rows = [...G.players.values()].filter((v) => !v.perk && (!horde || !v.bot)).map((v) => ({
    id: v.id, name: v.name, team: v.team, bot: v.bot, k: v.k, d: v.d, a: v.a, score: v.score, heads: v.isMe ? L.heads : 0,
    shots: v.isMe ? s.stats.shots : 0, hits: v.isMe ? Math.min(s.stats.shots, s.stats.hits) : 0, dmg: 0, best: v.isMe ? Math.max(L.best, v.streak) : 0, obj: 0,
    out: lives && !v.alive && !(v.lives > 0), w: v.w, awards: [] }));
  rows.sort((a, b) => b.score - a.score || b.k - a.k || a.d - b.d || (a.name < b.name ? -1 : 1));
  return { mode: G.set.mode, reason: 'lost', winner: { team: 0, id: null, draw: true }, teamScore: { 1: num(G.teamScore[1]), 2: num(G.teamScore[2]) },
    waves: horde && wave ? Math.max(0, Math.floor(wave.next > 0 ? wave.n : wave.n - 1)) : 0, bosses: horde ? L.bosses : 0,
    secs: Math.max(0, Math.floor(num(G.set.mins) * 60 - num(G.clock.left))), board: rows };
}

const HANDLERS = Object.assign(Object.create(null), { welcome: onWelcome, kick: onKick, lobby: onLobby, phase: onPhase, snap: onSnap, ev: onEv, end: onEnd, wear: onWear });
/** Somebody has held a roll call (SPEC 11.2.1): what one of us wears. was: they are back under another id. */
function onWear(m) { if (typeof m.of !== 'string') return; Cloth.mine.delete(m.of); if (typeof m.was === 'string') Cloth.rename(m.was, m.of); const w = U.cleanWear(m.w); if (w) Cloth.named(m.of, w, G.now); }

/** Is there a fast lane to the host (SPEC 6.1.1)? */
const fastLine = () => { const net = ctx && ctx.mods && ctx.mods.Net, l = net && typeof net.line === 'function' ? net.line() : null; return !!l && l.fast; };
/** What I have said at a roll call and the host has not passed on yet, which I would hear too: my line may have been gone. Said again every AGAIN seconds, and no more than TIMES for one line (an older host never answers). */
const AGAIN = 2, TIMES = 3;
function unheard(now) { for (const [of, m] of Cloth.mine) { if (now < m.at) m.at = now; if (now - m.at > AGAIN && m.n < TIMES) { m.n++; m.at = now; send({ t: 'wear', of, w: m.w }); } } }
/** My pose for the host: TICK_HZ in a match, a 2 Hz heartbeat in the lobby and on the results screen. Over a fast lane
 *  twice as often: it costs little there, one that is lost matters less, and the host's next step has a fresher one. */
function report(now) {
  if (!G.meId || G.phase === 'home' || now < L.sendAt) return;
  const every = inMatch() ? (fastLine() ? TICK / 2 : TICK) : 0.5, s = G.self, ar = G.world === 'ar', pose = G.pose;
  L.sendAt = L.sendAt + every < now ? now + every : L.sendAt + every;
  const fix = ar && !pose.anchor && pose.fix ? pose.fix : null;
  if (Cloth.mine.size) unheard(now);
  if (ar && !inMatch()) {                                          // between matches there is no arena frame: raw GPS for the next origin
    if (pose.ok || !pose.camera || !(L.noAimAt >= 0)) L.noAimAt = now;      // its camera is on and it does not feel its own motion: after 2 s that is an answer
    const at = fix || pose.last || null, aim = pose.ok ? { aim: true } : now - L.noAimAt > 2 ? { aim: false } : null; send({ t: 'in', lat: at ? at.lat : null, lon: at ? at.lon : null, acc: at ? r1(num(at.acc)) : null, fix: !!at, cam: !!pose.camera, find: pose.vision || 'off', ...aim });
    return;
  }
  const m = {
    t: 'in', x: r2(s.x), z: r2(s.z), yaw: r1(s.yaw), pitch: r1(s.pitch), w: s.weapon, ads: s.ads > 0.5 && (s.zoomLv === 2 ? 2 : true),   // 2: a sniper scope at its second step
    fix: ar ? !!fix : true, acc: ar ? (fix ? r1(num(fix.acc)) : null) : 0, seen: ar && pose.seen !== undefined ? pose.seen : null,
    dark: ar && pose.dark === true ? true : undefined,               // is it night, or a hand over one lens? The others' phones know (whoIs)
    adrift: ar && (pose.ok === false || pose.heading === null) ? true : undefined,      // no compass vouches for where I point: my yaw tells nobody where I stand (whereis.js)
    see: ar ? Ties.look(now) || undefined : undefined, still: ar && Ties.still(now) ? true : undefined,      // whom my camera has, and at which bearing of my own gyro: a direction and a distance, no picture (SPEC 13.25)
  };
  if (ar && G.phase === 'countdown') m.find = pose.vision || 'off';           // the host holds the 3-2-1 for a phone that is still loading
  const hid = ar && G.role === 'guest' ? behindThings(now) : null; if (hid !== null) m.hid = hid;
  const at = ar && G.role === 'guest' ? inReach(now) : null; if (at) m.seats = at;
  send(m);
}
/** Friends: up to three places where a bot would be in this player's reach ([x, z, x, z, x, z], once a second), so that the host's bots do not stand behind the walls of a home he knows nothing of. Points in the match's
 *  frame and no more: no wall, no distance to one, no plan (src/room/seats.js; SPEC 18.3, 18.6). Already in the countdown: they come in at "Go". null: nothing to say now. */
function inReach(now) { const S = ctx.mods.Room && ctx.mods.Room.seats; if (!S) return null; S.tick(now, spaceOf(G.set)); return S.words(now); }
/** With friends every phone knows only its own room: a guest's names the bots something real hides from it ('b1 b4'), so that they do not see him either (SPEC, real things in the rules).
 *  Names of bots and no more: nothing about the room goes out. null: nothing to say now. */
const HID_GAP = 0.25, HID_MOST = 16;
function behindThings(now) {
  const Room = theRoom(); if (!Room || G.phase !== 'play') { L.hid = ''; return null; } if (now < L.hidAt) return null;
  let s = '', n = 0; for (let i = 0; i < L.list.length && n < HID_MOST; i++) { const v = L.list[i]; if (v.bot > 0 && v.alive && !v.perk && !Room.meets(v.rx, v.rz, sizeOf(v))) { s += (n ? ' ' : '') + v.id; n++; } }
  const was = L.hid; L.hid = s; if (!s && !was) return null; L.hidAt = now + HID_GAP - 0.01; return s;
}

/** Where a spot gadget lands: the aim point, pulled in to the gadget's range and into the play area. */
function gadgetSpot(g, s) {
  const a = s.aim, y = s.yaw * DEG;
  // Real world: a phone held level looks at the horizon. A throw at nobody stays inside the play space (SPEC 13.14);
  // a throw at someone in the sights goes all the way to them.
  // At a real wall (aim.flat: no) it goes that far, as long as the wall belongs to the play space.
  const sp = G.world === 'ar' && !s.target ? spaceOf(G.set) : null, reach = sp ? Math.min(g.range, !a.flat && a.ok && a.dist <= sp.radius ? sp.radius : sp.far) : g.range;
  let dx = Math.sin(y), dz = -Math.cos(y), far = g.id === 'turret' ? Math.min(g.range, 4) : reach;   // nothing under the crosshair: straight ahead
  if (a.ok && a.dist > 0.05) { dx = (a.x - s.x) / a.dist; dz = (a.z - s.z) / a.dist; far = Math.min(a.dist, reach); }
  else if (a.ok) far = 0;
  let x = s.x + dx * far, z = s.z + dz * far;
  if (G.world === 'sim') { const c = Arena.collide('sim', x, z, g.id === 'turret' ? TURRET_CLEAR : AIM_CLEAR); x = c.x; z = c.z; }   // on the range, clear of the fence
  else {
    const out = Math.hypot(x, z), most = Arena.AR_RADIUS - 1;
    if (out > most) { x *= most / out; z *= most / out; }
  }
  const there = far > 0 && far === a.dist; return { x, y: there ? a.y : 0, z, flat: !there || a.flat };      // pulled in: a place on the floor
}

// ---------------------------------------------------------------------------------------------------------------
// Module interface
// ---------------------------------------------------------------------------------------------------------------

export const Client = {
  init(c) {
    ctx = c;
    const seed = c && c.query && c.query.get('seed');
    L.rng = U.makeRng(seed != null && seed !== '' ? Number(seed) || 1 : G.test ? 20260 : (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0);
    L.said = {}; L.slots = null; L.mk = null; L.mark = 0;
    Arena = (c && c.Arena) || RealArena;
    if (!hooked) { hooked = true; bus.on('econ', onEcon); bus.on('phase', ({ to }) => { if (to === 'home') endTry(); }); bus.on('away', () => { if (G.self && !G.self.prime.out) dropPrime(G.self); }); }
    resetRound();
  },

  /** I have held a roll call: this one of us wears this (of, w: SPEC 7). */
  wore({ of, w }) { Cloth.mine.set(of, { w, at: G.now, n: 0 }); send({ t: 'wear', of, w }); },

  /** The hello for (re)connects. The loadout announced here is the one I play the next match with: only what my
   *  profile owns. use = the boosts I bring: armed and in stock, or, once I have used mine up for the match that is
   *  running, exactly those (so a receipt that got lost on a bad connection can be handed in again). */
  hello() {
    const host = ctx && ctx.mods && ctx.mods.Host;
    if (G.tryOut && (G.role !== 'solo' || (host && host.H && !host.H.set.free))) endTry();      // this is some other match
    const p = G.profile || {}, mine = loadout(p);
    L.slots = mine.slots; L.mk = mine.mk;
    const use = L.settled && inMatch() && G.self ? cleanBoosts(G.self.boosts, false) : mine.use;
    return { t: 'hello', pid: String(p.pid || anonPid), name: cleanName(p), ver: VERSION, slots: mine.slots.slice(), mk: mine.mk.slice(),
      skin: mine.skin, beam: mine.beam, use, level: levelForXp(num(p.xp)) };
  },

  onMessage(msg) {
    const fn = msg && typeof msg === 'object' ? HANDLERS[msg.t] : null;
    if (fn) fn(msg);
  },

  update(dt, now) {
    const s = G.self, live = inMatch();
    if (!s) return;
    if (!live) dropPrime(s);
    if (live) {
      if (L.list.length !== G.players.size) relist();
      if (G.world === 'ar') dress(now);
      const held = G.paused && G.role === 'solo';                  // a paused practice match: the host stands still too
      if (held) shiftTimers(dt); else tickClock(dt, now);
      if (G.paused) idle(); else simulate(dt, now);
      if (G.world === 'ar') { learn(); judgeOpen(now); judgeMarks(now); }
      if (!held) for (let i = 0; i < L.list.length; i++) if (!L.list[i].isMe) draw(L.list[i], now, dt);
      mirrorSelf();
    } else if (G.phase === 'end' && G.endAt > 0 && now - G.endAt < END_MOMENT && !G.paused) {
      look(s, gunOf(s), G.input); mirrorSelf();                    // the win moment sits over the live view: it still follows my aim
    }
    s.healing = live && s.alive && now - L.healAt < HEAL_SHOW;
    G.noHeal = G.phase === 'play' && noHeal(G.set, G.clock.left);
    report(now);
  },

  /** The picture of this moment has been drawn: shots until the next one go where its dot is (main.js). */
  shown(now) { const s = G.self, p = G.pose; SHOWN.at = s && p.ok ? now : -9; if (s) { SHOWN.yaw = s.yaw; SHOWN.pitch = s.pitch; SHOWN.look = num(p.yaw); SHOWN.tilt = num(p.pitch); } },

  /** The host is gone in the middle of play and I am a guest (SPEC 13.11): the match ends here, on this phone. The
   *  result is built from the last snapshot with reason 'lost' and no winner, and I am paid for what I did in it,
   *  like a match that was ended from the menu. True when a match was ended (Flow then shows why). */
  endLocal() {
    if (G.phase !== 'play' || G.role !== 'guest' || !G.meId || !G.self) return false;
    settle(localResult(), matchKey(L.matchN), true);
    return true;
  },

  /** Pull the trigger now (one press). True when a shot left the barrel. */
  fire() {
    if (!G.self) return false;
    L.pressAt = G.now;
    return pullTrigger(G.now, L.held);
  },

  reload() { return canAct() && !G.self.prime.on && startReload(G.now); },

  /** Draw something else (SPEC 14.3). to: 0 | 1 = the blaster in that slot, 2 = the blade, left out = what I had before.
   *  False when nothing changes. It can fire after its draw time, and never before the gap it still owes since its own
   *  last shot (the host holds it to that). A shot in the middle of a draw, a reload or a burst does not happen. With a
   *  grenade in hand it is put away first; one the arm is already throwing leaves first, and then the weapon comes up. */
  swap(to) {
    const s = G.self, now = G.now;
    if (!s || !s.alive || G.paused || !inMatch()) return false;
    if (stageOf(s.prime) === 'arm') { L.nextUp = to === 0 || to === 1 || to === 2 ? to : -1; return true; }
    const from = s.weapon, place = to === 0 || to === 1 ? s.slots[to] : to === 2 ? s.blade : undefined;
    if (to !== undefined && to !== null && !place) return false;
    if (!place && now < L.swapAt + SWAP_LOCK) return false;
    const has = (id) => id === s.blade || s.slots.includes(id), next = place || (has(s.lastGun) && s.lastGun !== from ? s.lastGun : s.slots[s.slots[0] === from ? 1 : 0]);
    if (!own(WEAPONS, next)) return false;
    const busy = s.prime.on;
    dropPrime(s);
    if (next === from) return busy;
    const w = myGun(next);
    s.lastGun = from; s.weapon = next; s.reloadUntil = 0; s.reloadDur = 0; s.drawDur = w.draw; s.drawUntil = now + w.draw;
    s.nextFire = Math.max(s.drawUntil, L.ready[next] || 0);
    hipFire(s);
    L.swapAt = now; L.bloom = 0; L.spray = 0; L.steady = false; L.burst = 0; L.windAt = 0; L.heavyAt = -9; L.pressAt = -9;
    setSpread(s, w);
    bus.emit('swap', { by: G.meId, w: next, from, draw: w.draw, mine: true });
    send({ t: 'swap', w: next });
    return true;
  },

  /** Try a blaster (or the blade) before buying it (SPEC 14.9): the training range alone with three Rookie drones that
   *  come back, that blaster at Mk I, nothing earned, used up or counted. Leave with Flow.leave(). Call from a tap.
   *  G.tryOut = the id meanwhile; bus 'tryout' { id, on } when it starts and when it is over. Resolves false for an
   *  unknown id or when the range could not be opened. */
  async tryOut(id) {
    const flow = ctx && ctx.Flow;
    if (!own(WEAPONS, id) || !flow || G.phase !== 'home') return false;
    try {
      const going = flow.practice({ ...TRY });                     // the old session is torn down before this returns, the new one says hello after it
      G.tryOut = id;
      bus.emit('tryout', { id, on: true });
      await going;
      return true;
    } catch (e) { endTry(); return false; }
  },

  /** Use a piece of gear this instant. A grenade asked for by its button comes here when it leaves the hand (stepThrow). */
  useGadget(id) {
    const g = own(GADGETS, id), s = G.self, now = G.now;
    if (!g || !canAct() || now - L.gadgetAt < 0.4 || !affords(g, s)) return false;
    const spot = g.aim === 'spot' ? gadgetSpot(g, s) : s;
    if (now >= L.energyHold) L.open = 0;
    L.open++; L.gadgetAt = now; L.energyHold = now + ANSWER_S; s.energy -= g.cost;     // spent until the host has answered: snapshots older than its answer are ignored
    const Room = theRoom(), m = { t: 'use', g: g.id, x: 0, z: 0, yaw: r1(s.yaw), pitch: r1(s.pitch) }; let up = 0; L.toss = null;
    if (Room && BY_HAND[g.id] && !aimsAtPerson(s)) { flyReal(g, s, spot); up = spot.y > 0.05 ? r2(spot.y) : 0; if (up) m.y = up; }
    else if (Room && g.id === 'turret') { if (Room.stand(spot.x, spot.z, FOOT)) { spot.x = FOOT[0]; spot.z = FOOT[1]; } }      // before the wall, not in it
    else if (Room && g.id === 'rocket') { setDir(s.yaw, s.pitch); const t = Room.wall(D, g.range, REAL); if (t < Infinity) m.far = r2(t); }
    m.x = r2(spot.x); m.z = r2(spot.z); L.sentTo = [m.x, up, m.z];
    if (BY_HAND[g.id] && aimsAtPerson(s)) seenThrow(g, s, now);
    send(m);
    return true;
  },

  setTeam(team) {
    if (team !== 0 && team !== 1 && team !== 2) return false;
    send({ t: 'team', team });
    return true;
  },

  /** Answer the second chance on offer (SPEC 13.16). 'cash': carry on for CHANCE_COST, charged when the host takes it.
   *  'ad': the offer waits while one rewarded ad plays; it is taken when the ad paid, and stands again when it did not.
   *  'no': the run ends. False when nothing is on offer, an answer is on its way, or the answer cannot be given (not
   *  enough cash, no ad to show, the ad was tried already). */
  secondChance(how) {
    const c = G.chance;
    if (!c || c.how) return false;
    if (how === 'cash') {
      if (!G.profile || num(G.profile.cash) < c.cost) return false;
      c.how = 'cash';
      send({ t: 'chance', take: true });
      return true;
    }
    if (how === 'ad') {
      const ads = ctx && ctx.mods && ctx.mods.Ads;
      if (c.adUsed || !ads || typeof ads.ready !== 'function' || !ads.ready()) return false;
      c.how = 'ad'; c.adUsed = true;
      send({ t: 'chance', hold: true });
      bus.emit('chance', { op: 'ad', on: true, ok: false });
      const done = (res) => {
        if (G.chance !== c) return;                                 // the run ended while the ad played
        const ok = !!(res && res.ok);
        bus.emit('chance', { op: 'ad', on: false, ok });
        if (ok) send({ t: 'chance', take: true });
        else { c.how = null; send({ t: 'chance', hold: false }); }
      };
      Promise.resolve().then(() => ads.rewarded()).then(done, () => done(null));
      return true;
    }
    if (how === 'no') { c.how = 'no'; send({ t: 'chance', take: false }); return true; }
    return false;
  },
};
