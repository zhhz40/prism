// The single client-side state object. Client writes players/self/ents/clock; Input writes input; Sensors writes pose.
// Renderers, HUD and audio only READ it (and listen to bus events). See SPEC.md section 4 for every field.
import { BLADE, RULES, DEFAULT_SLOTS, WEAPONS, gunAt } from './const.js';
import { markOf } from './economy.js';
import { bus } from './bus.js';
import { newPrime } from './throwing.js';
import { located } from './util.js';

export const G = {
  phase: 'home',          // home | lobby | countdown | play | end
  world: 'sim',           // sim | ar
  role: null,             // null | 'solo' | 'host' | 'guest'
  meId: null,
  now: 0,                 // seconds, performance clock at frame start
  dt: 0,
  // space: room | yard | field (real world); fair: stock blasters, no boosts; lives: 0 = respawn, 1 = one life each (ask livesOf / oneLife)
  set: { mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', space: 'yard', fair: false, lives: 0 },
  clock: { left: 0, countdown: 0, walk: false, wait: null },
  noHeal: false,          // the final minute of a match against people: health no longer grows back (SPEC 13.1)
  chance: null,           // the second chance on offer to me: { secs, cost, how: null | 'cash' | 'ad' | 'no', adUsed } (SPEC 13.16)
  endAt: 0,               // G.now when the result arrived; 0 outside a finished match
  players: new Map(),     // id -> player view (SPEC 4.2)
  self: null,             // local player sim (SPEC 4.3) — created by resetSelf()
  ents: { turrets: [], drops: [], zone: null, wave: null },   // wave: { n, left, next, boss (player id | null), perks { medic, overclock, plating, siphon }, pick }
  teamScore: { 1: 0, 2: 0 },
  lobby: { players: [], canStart: false, why: '' },
  result: null,
  input: { mx: 0, mz: 0, lookX: 0, lookY: 0, aimX: 0, fire: false, ads: false, reload: false, swap: false, slot: null, zoom: false, inspect: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false },
  // The phone as a window (written by Sensors). yaw/pitch/roll: degrees, the pose of the camera picture ON SCREEN
  // (lag seconds old, so holograms stay glued to the video). heading: yaw when a compass vouches for it, else null.
  // camAspect: width / height of the camera picture as the player sees it. vision: 'off' | 'loading' | 'on' | 'failed'
  // (the person detector); seen: true/false = somebody / nobody in the sights, null = not known; box: that person
  // in stage px {x, y, w, h, body: the whole of them now, away, id} or null; found: the last person a look showed, as directions (vision.js);
  // dark: the picture is too dark for the detector to see people (SPEC 13.13); blind: ... and has been black for long: GPS decides.
  // thin: in the dark, what each picture of an iPhone's camera has of the brightness a longer one would have had (night.js makes up for it), else 1.
  // moving: the player is walking (true/false, null = not known).
  // anchor: true = no usable GPS, the player is pinned at the arena origin. last: where GPS had me before it was let rest (sensors.js, restGps), or null.
  pose: { ok: false, yaw: 0, pitch: 0, roll: 0, turn: null, fix: null, acc: 999, heading: null, camera: false, camAspect: 16 / 9, lag: 0, thin: 1,
    vision: 'off', seen: null, box: null, found: null, dark: false, blind: false, moving: null, steps: false, anchor: true, last: null, err: '' },
  net: { code: '', status: 'idle', ping: 0 },
  origin: null,           // {lat, lon} of the arena origin in AR matches
  cfg: null,              // settings (core/store DEFAULT_CFG)
  profile: null,
  paused: false,
  calling: false,         // a roll call is on in the lobby (ui/roll.js): the finder looks there too
  tryOut: null,           // id of the blaster being tried on the range from the shop (Client.tryOut, SPEC 14.9), else null
  test: false,            // true when the page was opened with ?test=1
};

/** slots: the two blasters. marks: their upgrade marks [slot 1, slot 2] (left out = what the profile owns; [1, 1] in a fair match). */
export function resetSelf(slots, marks) {
  const s = (slots && slots.length === 2 ? slots : DEFAULT_SLOTS).slice();
  const mk = (i) => { const m = Array.isArray(marks) ? marks[i] : markOf(G.profile, s[i]); return m === 2 || m === 3 ? m : 1; };
  const m0 = mk(0), m1 = mk(1);
  G.self = {
    x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, speed: 0,
    hp: RULES.hp, alive: true, respawnAt: 0, guard: false, shield: 0, overcharge: 0,
    healing: false,                             // my health grew back within the last 0.4 s (not a respawn, not a med kit)
    slots: s, weapon: s[0], ammo: { [s[0]]: gunAt(s[0], m0).mag, [s[1]]: gunAt(s[1], m1).mag },
    marks: { [s[0]]: m0, [s[1]]: m1 },         // upgrade mark (1-3) of each carried blaster: use gunOf(G.self) for its numbers
    boosts: [],                                 // boost ids in effect this match (SPEC 12.4)
    blade: BLADE,                               // always carried, in the third place (never in `slots`); weapon === blade while it is out
    lastGun: s[1],                              // what a plain swap goes back to
    drawUntil: 0, drawDur: 0,                   // G.now when the blaster just drawn can fire, and how long its draw takes
    zoomLv: 0,                                  // scope step in use: 0 not aiming, 1, 2 (only blasters with `zooms` have 2)
    zoom: 1,                                    // magnification of the picture right now (1 at the hip, eased): read this, not WEAPONS[].zoom
    reloadUntil: 0, reloadDur: 0, nextFire: 0, lastShot: -9,
    sprayX: 0, sprayY: 0,                       // where the phone aims: how far off the dot the next shot of a held trigger goes (degrees right / up)
    ads: 0, adsOn: false, spread: WEAPONS[s[0]].spreadHip, kickPitch: 0, kickYaw: 0,
    energy: RULES.energyStart, blindUntil: 0,
    prime: newPrime(),                          // the grenade in my hand, from the press until the empty hand is gone (core/throwing.js)
    lastDamageAt: -9, lastDamageYaw: 0, killedBy: null, lives: 0,
    aim: { ok: false, x: 0, y: 0, z: 0, dist: 0, flat: true },   // the point under the crosshair (for gadgets): on the ground, or y metres up on a real thing; flat: a thing can lie there
    target: null,                               // {id, dist, zone} foe under the crosshair, or null
    stats: { shots: 0, hits: 0, heads: 0 },
  };
  return G.self;
}
export function resetMatch() {
  G.players.clear(); G.ents = { turrets: [], drops: [], zone: null, wave: null };
  G.teamScore = { 1: 0, 2: 0 }; G.result = null; G.clock = { left: 0, countdown: 0, walk: false, wait: null }; G.paused = false; G.noHeal = false; G.endAt = 0; G.chance = null;
}
export const me = () => G.players.get(G.meId) || null;
/** The numbers of the blaster in hand of a self-shaped object (weapon + marks), upgrades included. */
export const gunOf = (s) => gunAt(s && s.weapon, s && s.marks ? s.marks[s.weapon] : 1);
/** Real world: this person and I are not both placed (the host's `unplaced`, SPEC 13.14) - my phone has no position
 *  fix to report, or nobody knows where they are (acc null). A drone always stands where the rules hold it. Between
 *  two such people an area effect counts only when it lands on the other's own spot (AT_SPOT). */
export const unplaced = (v) => G.world === 'ar' && !!v && !v.bot && !((!G.pose.anchor && G.pose.fix) && located(v));
/** Are two player views on opposite sides? (FFA: everyone else; horde: humans vs bots.) */
export function isFoe(a, b) {
  if (!a || !b || a.id === b.id) return false;
  if (G.set.mode === 'horde') return !!a.bot !== !!b.bot;
  if (a.team && b.team) return a.team !== b.team;
  return true;
}
/** The only way to change G.phase. Emits 'phase' {from, to}. The end moment and the no-healing minute end with their phase. */
export function setPhase(to) {
  const from = G.phase;
  if (from === to) return;
  if (from === 'end') G.endAt = 0;
  if (to !== 'play') { G.noHeal = false; G.chance = null; }
  G.phase = to; bus.emit('phase', { from, to });
}
