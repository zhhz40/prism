// Drone AI (host side). Pure logic: no DOM, no network — runs in Node. Contract: SPEC.md 6.3.
// A drone sees through api.canSee, remembers what it saw for a few seconds, and acts only by writing its own
// p.x / p.z / p.yaw / p.pitch (sim positions always through Arena.collide) and by calling the host api.
// The real world is open ground, unless a player is alone and his phone knows the room (api.room, src/room): then bots walk round the real things
// (Room.plan), look for a player they lost, and a hurt one steps behind something (hideStep, comeRound; SPEC, real things in the rules).
// With friends they keep to the places where the phones say that a bot is in reach of their players (api.posts, settle, orbitStep; SPEC 18.3).
import { BOT_LEVELS, botHead, botDmg, WEAPONS, GADGETS, RULES, TICK_HZ, EYE, BODY_R, HEAD_Y, HEAD_R, MOVE_R, SPACES, spaceOf, spaceSeen, spaceLook, zoomAt } from '../core/const.js';
import { skillAt } from '../core/form.js';
import * as Arena from '../core/arena.js';
import { clamp, lerp, damp, wrap360, angDiff, bearing, dist2, falloffMul, makeRng, DEG } from '../core/util.js';

/** What BOT_LEVELS leaves open about a skill level (index = level id). Degrees, metres, seconds.
 *  fov/sight/hear: what it notices · turn/turnK: how fast the muzzle swings · settle: time for the aim to steady ·
 *  memory: how long a lost foe is hunted · lead: how far ahead of a vanished foe it cuts · track: target speed that
 *  halves its accuracy · head: share of hits that are head hits · cap: best possible hit chance · strafe: how often
 *  it keeps moving in a fight · still: how long it plants its feet · unsteady: accuracy lost at full own speed ·
 *  coverHp: health below which it breaks for cover (0 = never) · hold: pause on the angle where a foe vanished ·
 *  hint: how often a patrol heads towards the action · repos: seconds between changes of firing position ·
 *  juke: seconds he sidesteps one way in the real world before he turns about · dodge: how often a hit makes him turn about at once ·
 *  pace: share of his running speed kept there while he shoots. */
const TRAITS = [null,
  { fov: 100, sight: 38, hear: 5, turn: 190, turnK: 6, settle: 0.95, memory: 3.5, lead: 0, track: 3.2, head: 0.03, cap: 0.56, strafe: 0.35, still: [0.8, 1.4], unsteady: 0.5, coverHp: 0, hold: [0.5, 1.0], hint: 0.45, repos: [9, 14], juke: [1.6, 3.4], dodge: 0.25, pace: 0.65 },
  { fov: 135, sight: 52, hear: 8, turn: 290, turnK: 9, settle: 0.65, memory: 6, lead: 0.4, track: 5, head: 0.07, cap: 0.70, strafe: 0.72, still: [0.3, 0.7], unsteady: 0.38, coverHp: 42, hold: [0.4, 1.1], hint: 0.6, repos: [6, 10], juke: [0.9, 2.3], dodge: 0.5, pace: 0.8 },
  { fov: 165, sight: 70, hear: 11, turn: 400, turnK: 13, settle: 0.42, memory: 9, lead: 0.8, track: 7, head: 0.12, cap: 0.82, strafe: 0.92, still: [0.15, 0.4], unsteady: 0.26, coverHp: 55, hold: [0.2, 0.9], hint: 0.75, repos: [4, 7], juke: [0.6, 1.6], dodge: 0.7, pace: 0.92 },
];

const AR_SPEED = 2.2;            // m/s for an Elite drone in a field (x level move x the space's pace): easy to follow with a phone
const AR_BAND = 25;              // metres: the ring the weapon bands were tuned for; a smaller space scales them down
const AR_ROOM = 3.5;             // nobody wants a drone standing on them: the most room a real person is given (less in a small space)
const AR_EASE = { react: 1.5, rest: 1.8, hit: 0.33, pellet: 0.5, flat: 10, burst: 1 };   // people out there have no cover and aim with their arms
/** The same for the bots of a match alone (H.form, SPEC 6.3.1). They follow the player, so they need no such leash: with it nobody ever lost to one. */
const AR_FORM = { react: 1.2, rest: 0.8, hit: 1.5, pellet: 0.5, flat: 10, burst: 1.5, place: true };
/** One life each (n: how many are against him for each on his side): the whole round has to be got through on one health bar, so they land less of it. hit: with three of them, a Rookie; more: with every
 *  level · many: the more there are, the less each (a power) · room, field: the same chances where one is close and quick to tag, and far. */
const AR_ONE = { hit: 0.36, more: 0.15, many: 0.45, room: 1.5, field: 0.9 };
const oneOf = (n, q) => ({ ...AR_FORM, hit: AR_FORM.hit * (AR_ONE.hit + AR_ONE.more * (q - 1)) * Math.pow(3 / n, AR_ONE.many) * (AR.fight < 6 ? AR_ONE.room : AR.fight > 12 ? AR_ONE.field : 1) });
const REACT = 0.25;              // s: nobody shoots sooner at somebody he has just seen (a very good person needs that long)
const CROWD = { sim: 0.4, ar: 1 };                     // how much each other drone on the same target spoils a shot
const FIGHT_PACE = 0.72;         // share of running speed kept while trading shots
const LOOKS = 2;                 // foes checked for line of sight per tick, besides the current target
const SEARCHES = 2;              // A* route searches allowed per tick over all drones
const STAND = 1.4;               // longest a drone stands still on purpose
const ROOT_T = 2, ROOT_R = 0.6;  // still within ROOT_R of where it was ROOT_T seconds ago: it has taken root
const TRAIL = 34;                // positions kept for that check (one per tick; covers ROOT_T at 15 Hz and faster)
const TELEPORT = 4;              // a jump this long between ticks means the host moved the drone
const REACH = 0.55, REACH_AR = 0.2, ARRIVE = 0.45;   // a real corner is taken closer: nothing slides a bot round it
const ROOM = 1.3;                // personal space kept from other players
const CAMP_R = 2.5, CAMP_T = 3.5; // a player who stays inside CAMP_R for CAMP_T seconds is camping
const BOOM_GAP = 10, ZONE_GAP = 25; // seconds before another explosive is sent at the same player / at the zone
/** How a drone works the trigger, by family: rounds in a burst and seconds of rest, against the level's own. Heavies
 *  lean on it and then let it cool; sidearms and shotguns answer quickly; a sniper's pause is its own bolt. */
const STYLE = { rifle: [1, 1], smg: [1.15, 0.9], heavy: [1.8, 1.7], sidearm: [0.8, 0.75], shotgun: [1, 0.8], sniper: [1, 0.6] };
const styleOf = (w) => STYLE[w.fam] || STYLE.rifle;
/** A boss (SPEC 13.3) is an Elite that walks at 60% speed, fires longer bursts with longer rests, and keeps its
 *  distance: 16 m on the range, 1.3 x the play space's fight distance in the real world (within BOSS_BAND metres). */
const BOSS_LVL = { ...BOT_LEVELS[3], move: BOT_LEVELS[3].move * 0.6, burst: [6, 10], rest: [0.8, 1.4] };
const BOSS_SIM = 16, BOSS_KEEP = 1.3, BOSS_BAND = 1.5;
const NONE = [], ORIGIN = { x: 0, z: 0 };
/** An upgrade target (SPEC 13.4): a wave record without a mind that drones take no notice of. */
const isPerk = (q) => !!q.perk, noPerk = (q) => !q.perk;

let api = null, H = null;
/** The real world is as big as the players said (set.space, SPEC 11.4): drones keep AR.near clear of a person, work
 *  out to AR.far and stay inside arLim of the play centre - the space's radius, pushed out to reach a person who has
 *  walked off. They fly slower where they are close, so the same turn of the phone follows them. Set every tick. */
let AR = SPACES.yard, arLim = SPACES.yard.radius, arLook = SPACES.yard.radius, arPace = 1, arRoom = AR_ROOM;
/** With real cover on the place is as big as the camera sees, whatever was picked: bots of a field nine metres off at least have nowhere to stand in a yard. H.space: for the host's waves, drops and zones too. */
function readSpace() {
  const R = room(), reach = R && R.plan ? R.plan.reach : 0; AR = H.space = reach ? spaceSeen(H.set, reach, H.space) : ((!api.alone || api.alone()) && H.space) || spaceOf(H.set); arPace = clamp(AR.fight / 12, 0.5, 1); arRoom = Math.min(AR_ROOM, AR.near * 0.75);
  const c = H.centre || ORIGIN; let out = 0;
  for (const q of H.players.values()) if (!q.bot && !q.away && finite(q)) out = Math.max(out, dist2(q.x, q.z, c.x, c.z));
  arLim = Math.min(Arena.AR_RADIUS, AR.radius + out); arLook = AR.id === spaceOf(H.set).id ? arLim - 0.6 : spaceLook(AR);
}
let epoch = 1;                   // bumped by reset(): every drone rebuilds its mind
let frame = 0, searches = 0, tickLen = 1 / TICK_HZ;
let spare = makeRng(0x51ed);     // only used when the host state carries no rng
const tracks = new Map();        // player id -> motion track shared by every drone
const booms = new Map();         // player id (or 'zone') -> no more explosives there before this time
const trust = {};                // pellet weapons: what a hit really costs the victim, relative to pelletsAt()
const forgetTrust = () => { for (const id of Object.keys(WEAPONS)) if (WEAPONS[id].pellets > 1) trust[id] = 1; };
forgetTrust();
const want = { vx: 0, vz: 0 };   // velocity asked for by the drone being stepped
const shot = { yaw: 0, pitch: 0 };

const rnd = () => (H && H.rng ? H.rng() : spare());
const rr = (a, b) => a + (b - a) * rnd();
const span = (r) => rr(r[0], r[1]);
const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 2;
const sim = () => H.world === 'sim';
const finite = (q) => Number.isFinite(q.x) && Number.isFinite(q.z);
const vitality = (q) => (q.hp || 0) + (q.shield || 0);
const guarded = (q, now) => Math.max(q.guardUntil || 0, q.easyUntil || 0) > now;      // nobody can hurt them, or they have just come back
const levelOf = (p) => clamp(Math.round(p.bot) || 1, 1, 3);
const zoneNow = () => (H.set.mode === 'zone' && H.ents ? H.ents.zone || null : null);
const run = (p, a) => (sim() ? RULES.walk * (WEAPONS[p.w] ? WEAPONS[p.w].move : 1) : AR_SPEED * arPace) * a.lvl.move;
const fight = (p, a) => run(p, a) * (sim() ? FIGHT_PACE : duel(a) ? a.tr.pace : 0.55);
/** Against one player alone a bot fights like somebody who wants to win: he sidesteps, breaks off when hurt, warns before he hits from behind. With friends and in Last Stand they stay as they are. */
const duel = (a) => !!api.alone && api.alone() && H.set.mode !== 'horde' && !a.boss;
const heading = (p, a) => (a.speed > 0.5 ? wrap360(Math.atan2(a.vx, -a.vz) / DEG) : p.yaw);
/** The distance a boss keeps from the people it fights (0: not a boss). */
const keepOf = (a) => (a.boss ? (sim() ? BOSS_SIM : AR.fight * BOSS_KEEP) : 0);

// ---------- the hit model ----------

/** Comfortable fighting distances for a weapon, read off the rules table. */
function bandOf(w) {
  const hi = Math.min(w.range * 0.9, w.falloff[0] * 1.1 + 2), lo = w.fam === 'sniper' ? 16 : w.pellets > 1 ? 3 : hi * 0.3;
  return { lo, hi, best: lo + (hi - lo) * 0.35 };
}
const BANDS = {};
for (const id of Object.keys(WEAPONS)) BANDS[id] = bandOf(WEAPONS[id]);

/** How tightly a weapon groups (degrees) for an aim that is `settle` (0..1) of the way to steady. */
const coneOf = (w, settle) => lerp(w.spreadHip, w.spreadAds, 0.3 + 0.7 * settle);

/** Chance that one trigger pull connects: the level's hitBase at 10 m on a still target with a steady aim, less with
 *  distance, a wide weapon cone, an unsettled aim, a target moving across the sights (drift, m/s), the drone's own
 *  speed (own, m/s) and other drones already firing at the same target (crowd; in the real world a whole pack
 *  lands no more than one drone would). `ar` applies the real-world easing: a fraction of the range's chance, and
 *  no better up close than at 10 m — a person on foot cannot dodge. */
function hitChance(lvl, tr, w, d, drift, own, settle, crowd, ar, ez = AR_EASE) {
  if (d > w.range) return 0;
  const m = Math.max(ar && ez.place ? d * Math.min(1, ez.flat / AR.fight) : d, ar ? ez.flat : 2.5);
  let c = 1 - Math.pow(1 - lvl.hitBase, 10 / m);
  c *= clamp(Math.atan2(BODY_R, m) / DEG / coneOf(w, settle), 0.15, 1);
  c *= 0.45 + 0.55 * settle;
  c /= 1 + drift / tr.track;
  c *= 1 - tr.unsteady * clamp(own / RULES.walk, 0, 1);
  c /= 1 + (ar ? CROWD.ar : CROWD.sim) * crowd;
  if (ar) c *= ez.hit * (w.pellets > 1 ? ez.pellet : 1);         // a full pattern is a third of a person's health
  return Math.min(c, tr.cap);
}

/** Pellets of a connecting multi-pellet shot expected on a body at distance d (the host decides how many count). */
const pelletsAt = (w, d) => Math.max(1, w.pellets * 0.75 * clamp(Math.atan2(BODY_R, Math.max(d, 0.5)) / DEG / w.spreadAds, 0, 1) ** 2);

/** Damage per second a weapon is worth at distance d (drives weapon choice; a drone leans to its favourite). */
function weaponScore(a, id, d) {
  const w = WEAPONS[id], b = BANDS[id];
  if (d > w.range) return 0;
  const fit = d < b.lo ? 0.5 + 0.5 * d / b.lo : d > b.hi ? (b.hi / d) ** 2 : 1;
  const perPull = botDmg(w) * (w.burst || 1) * (w.pellets > 1 ? pelletsAt(w, d) * trust[id] : 1);
  return perPull * falloffMul(d, w.falloff, w.range) / w.gap * fit * (id === a.fav ? 1.3 : 1);
}

// ---------- skill ----------

const ROWS = new Map();
const between = (x, y, f) => (Array.isArray(x) ? x.map((v, i) => between(v, y[i], f)) : typeof x === 'number' ? x + (y - x) * f : f < 0.5 ? x : y);
/** What a skill between two levels comes to (q: 1 = Rookie .. 3 = Elite, a little beyond at both ends): { lvl, tr } like a row of BOT_LEVELS and of TRAITS. */
function skillRow(q) {
  const key = Math.round(q * 20); let r = ROWS.get(key);
  if (r) return r;
  const v = key / 20, i = v < 2 ? 1 : 2, f = v - i, mix = (A) => { const o = {}; for (const k of Object.keys(A[i])) o[k] = between(A[i][k], A[i + 1][k], f); return o; };
  const lvl = mix(BOT_LEVELS), tr = mix(TRAITS);
  lvl.id = clamp(Math.round(v), 1, 3); lvl.name = BOT_LEVELS[lvl.id].name; lvl.react = Math.max(REACT, lvl.react); lvl.gadgets = clamp(lvl.gadgets, 0, 1); lvl.aimErr = Math.max(1, lvl.aimErr);
  lvl.burst = [Math.max(1, Math.round(lvl.burst[0])), Math.max(2, Math.round(lvl.burst[1]))]; lvl.rest = lvl.rest.map((x) => Math.max(0.15, x));
  tr.turn = clamp(tr.turn, 150, 400); tr.settle = Math.max(0.35, tr.settle); tr.head = clamp(tr.head, 0.02, 0.14); tr.cap = Math.min(0.85, tr.cap); tr.pace = Math.min(1, tr.pace); tr.coverHp = clamp(tr.coverHp, 0, 60);
  tr.juke = tr.juke.map((x) => Math.max(0.5, x)); tr.still = tr.still.map((x) => Math.max(0.1, x));
  ROWS.set(key, r = { lvl, tr }); return r;
}
/** Alone, the bots are as good as the match has made them (H.form); else what was picked. A friend may come or go at any time. */
function fit(p, a) {
  if (a.boss) return; const q = H.form ? skillAt(H.form, a.id) : 0; if (a.q === q) return; a.q = q;
  if (q) { const r = skillRow(q); a.lvl = r.lvl; a.tr = r.tr; a.ez = H.form.one ? oneOf(Math.max(1, H.form.foes / (1 + H.form.mates)), q) : AR_FORM; } else { a.lvl = BOT_LEVELS[a.id]; a.tr = TRAITS[a.id]; a.ez = AR_EASE; a.holdUntil = 0; }
}

// ---------- mind ----------

function makeAi(p) {
  const id = levelOf(p), boss = !!p.boss;
  return {
    epoch, boss, id, q: 0, lvl: boss ? BOSS_LVL : BOT_LEVELS[id], tr: TRAITS[id], ez: AR_EASE, seed: rnd(), saver: rnd() < 0.5, fav: 'pulse',
    live: false, bornAt: 0, foes: NONE, blind: false,
    state: 'patrol', px: 0, pz: 0, vx: 0, vz: 0, speed: 0, bump: 0,
    mem: new Map(), scan: 0, target: null, visible: false, pickedAt: 0, readyAt: 0, settle: 0,
    hp: 0, hurtAt: -99, hurtBy: null, hurtSum: 0, threatAt: -99, threatX: 0, threatZ: 0, dodge: false,
    ammo: {}, reload: null, reloadAt: 0, swapAt: 0, armAt: 0, nextShot: 0, burst: 0, restUntil: 0, shotAt: -99, duds: 0,
    errY: 0, errP: 0, wobY: 0, wobP: 0, wobAt: 0, lookYaw: 0, lookPitch: 0,
    goal: null, goalKey: null, goalAt: 0, path: NONE, pi: 0, wantPath: false, urgent: false,
    standUntil: 0, trail: new Float64Array(TRAIL * 3), ti: 0, trailAt: 0, strafe: 0, strafeUntil: 0, repos: false, reposAt: 0, reposEnd: 0, closing: false,
    coverAt: 0, coverEnd: 0, inCover: false, escapeUntil: 0, reel: 0,
    gadgetAt: 0, shieldAt: 0, fearUntil: 0, fearX: 0, fearZ: 0, fearR: 0, skipDrop: null, flank: null, orbit: { dir: 1, r: 14, swingAt: 0, rangeAt: 0, dodgeAt: 0, hub: null, out: 0, outAt: -1 }, holdUntil: 0, told: { id: null, at: 0, seen: 0 },
    rc: { mode: '', x: 0, z: 0, until: 0, end: 0, rounds: 0, at: 0, half: false, lostAt: -1, seen: false, turnAt: 0, aloneAt: 0, blind: 0, side: 0, hid: 0, to: null, met: false, till: 0, kept: false, intoAt: -99, thrown: -1, outAt: -99, putAt: -99, sawAt: -99, no: -99, gone: 0, still: -99 },      // behind real things: hideStep, comeRound
  };
}

/** The blaster a drone builds its fights around — the first one it carries: it closes to that weapon's range and
 *  draws the other when the distance or an empty magazine asks for it. */
const favourite = (p) => (Array.isArray(p.slots) && WEAPONS[p.slots[0]] ? p.slots[0] : WEAPONS[p.w] ? p.w : 'pulse');

/** Fresh start after a respawn or when the host moved the drone. */
function spawn(p, a, now) {
  if (!finite(p)) { const c = H.centre || ORIGIN; p.x = c.x; p.z = c.z; }
  if (!Number.isFinite(p.yaw)) p.yaw = 0;
  if (!Number.isFinite(p.pitch)) p.pitch = 0;
  a.live = true; a.bornAt = now; a.px = p.x; a.pz = p.z; a.vx = 0; a.vz = 0; a.speed = 0; a.bump = 0;
  a.mem.clear(); a.target = null; a.visible = false; a.settle = 0;
  a.hp = vitality(p); a.hurtAt = -99; a.hurtBy = null; a.hurtSum = 0; a.threatAt = -99;
  a.fav = favourite(p); a.ammo = {}; a.reload = null; a.armAt = 0; a.swapAt = now; a.nextShot = 0; a.burst = 0; a.restUntil = 0; a.duds = 0;
  a.errY = 0; a.errP = 0; a.wobAt = 0; a.lookYaw = p.yaw; a.lookPitch = 0;
  dropGoal(a); a.state = 'patrol'; a.standUntil = 0; a.trail.fill(Infinity); a.ti = 0; a.trailAt = -9;
  a.strafe = 0; a.strafeUntil = 0; a.repos = false; a.reposAt = now + span(a.tr.repos); a.closing = false;
  a.coverAt = now + 2; a.inCover = false; a.gadgetAt = now + rr(2, 5); a.skipDrop = null; a.flank = a.boss ? 0 : null;   // a boss comes straight on
  a.orbit.dir = rnd() < 0.5 ? 1 : -1; a.orbit.swingAt = now + rr(3, 8); a.orbit.rangeAt = 0;
  a.holdUntil = !sim() && duel(a) ? now + rr(1.1, RULES.spawnGuard) : 0; a.told.id = null;
  a.rc.mode = ''; a.rc.lostAt = -1; a.rc.seen = false; a.rc.at = 0; a.rc.aloneAt = now; a.rc.blind = a.rc.hid = 0; a.rc.to = null; a.rc.kept = false; a.rc.intoAt = -99;
}

function enter(a, state) {
  if (a.state === state) return;
  a.state = state; a.repos = false; a.closing = false;
}

// ---------- senses ----------

/** Smoothed velocity of every player and how long each has stayed in one spot. */
function trackPlayers(dt, now) {
  const k = 1 - Math.exp(-dt / (sim() ? 0.22 : 0.7)), top = sim() ? 7 : 3;
  for (const q of H.players.values()) {
    if (!finite(q) || q.perk) continue;
    let t = tracks.get(q.id);
    if (!t) { t = { x: q.x, z: q.z, vx: 0, vz: 0, speed: 0, ax: q.x, az: q.z, since: now, frame: 0 }; tracks.set(q.id, t); }
    const dx = q.x - t.x, dz = q.z - t.z;
    if (!q.alive || Math.hypot(dx, dz) > TELEPORT) { t.vx = 0; t.vz = 0; }
    else { t.vx += (dx / dt - t.vx) * k; t.vz += (dz / dt - t.vz) * k; }
    t.speed = Math.min(Math.hypot(t.vx, t.vz), top);
    t.x = q.x; t.z = q.z; t.frame = frame;
    if (Math.hypot(q.x - t.ax, q.z - t.az) > CAMP_R) { t.ax = q.x; t.az = q.z; t.since = now; }
  }
  if (frame % 90 === 0) for (const [id, t] of tracks) if (t.frame !== frame) tracks.delete(id);
}

function recall(a, f) {
  let m = a.mem.get(f.id);
  if (!m) { m = { id: f.id, vis: false, seenAt: -99, x: f.x, z: f.z, vx: 0, vz: 0, alert: -99, searched: false }; a.mem.set(f.id, m); }
  return m;
}

/** A new sighting needs attention: in front of the drone, close by, or the one that just shot it. */
function notices(p, a, f, m, d, now) {
  if (!sim() || d < a.tr.hear || (m && now - m.alert < 3)) return true;
  return Math.abs(angDiff(bearing(p.x, p.z, f.x, f.z), p.yaw)) <= a.tr.fov / 2;
}

function see(p, a, f, now) {
  if (!finite(f)) return;
  let m = a.mem.get(f.id);
  const d = dist2(p.x, p.z, f.x, f.z), known = !!m && m.vis;
  if (!(d <= a.tr.sight && (known || notices(p, a, f, m, d, now)) && api.canSee(p, f))) { if (known) m.vis = false; return; }
  if (!m) m = recall(a, f);
  const t = tracks.get(f.id);
  m.vis = true; m.x = f.x; m.z = f.z; m.vx = t ? t.vx : 0; m.vz = t ? t.vz : 0; m.seenAt = now; m.searched = false;
}

/** Who is hurting me? The host may say (p.lastHurtBy); otherwise the foe that can see me and points at me best. */
function attacker(p, foes) {
  if (p.lastHurtBy !== undefined) { for (const f of foes) if (f.id === p.lastHurtBy) return f; return null; }
  let best = null, least = 50;
  for (const f of foes) {
    if (!finite(f) || !api.canSee(f, p)) continue;
    const off = Math.abs(angDiff(bearing(f.x, f.z, p.x, p.z), f.yaw || 0)) + dist2(f.x, f.z, p.x, p.z) * 0.25;
    if (off < least) { least = off; best = f; }
  }
  return best;
}

/** A hostile turret that has the drone in its sights (drones cannot shoot turrets, only get out of their view). */
function turretOnMe(p, foes) {
  for (const t of (H.ents && H.ents.turrets) || NONE) {
    const owner = H.players.get(t.owner), hostile = owner ? foes.includes(owner) : !!t.team && t.team !== p.team;
    if (hostile && dist2(p.x, p.z, t.x, t.z) < GADGETS.turret.reach + 2 && Arena.canSee(H.world, t.x, t.z, p.x, p.z)) return t;
  }
  return null;
}

/** Notice damage: flinch, and work out where it comes from. */
function feel(p, a, foes, now) {
  const v = vitality(p);
  if (v < a.hp - 0.5) {
    a.hurtSum = (now - a.hurtAt < 2 ? a.hurtSum : 0) + a.hp - v;
    a.hurtAt = now; a.settle *= 0.6;
    const by = attacker(p, foes), turret = by && api.canSee(by, p) ? null : turretOnMe(p, foes), src = turret || by;
    a.hurtBy = by ? by.id : null; a.dodge = !!turret;
    if (src) { a.threatAt = now; a.threatX = src.x; a.threatZ = src.z; }
    if (by && !turret) { const m = recall(a, by); m.alert = now; if (!m.vis) { m.x = by.x; m.z = by.z; m.seenAt = now; } see(p, a, by, now); }
  }
  a.hp = v;
}

function perceive(p, a, foes, now) {
  for (const m of a.mem.values()) {
    const f = H.players.get(m.id);
    if (!f || !f.alive || f.away || now - m.seenAt > a.tr.memory || !foes.includes(f)) a.mem.delete(m.id);
  }
  const n = foes.length;
  for (let i = 0, left = LOOKS; i < n && left > 0; i++) {
    const f = foes[(a.scan + i) % n];
    if (f.id !== a.target) { see(p, a, f, now); left--; }
  }
  a.scan = n ? (a.scan + LOOKS) % n : 0;
  const cur = a.target && a.mem.has(a.target) ? H.players.get(a.target) : null;
  if (cur) see(p, a, cur, now);
}

/** Pick the foe to deal with: anything in view beats a memory; near, weak and "the one hitting me" score higher. */
function choose(p, a, now) {
  let best = null, top = -1e9;
  const committed = a.visible && now - a.pickedAt < 1.2;        // no dithering between two targets
  for (const m of a.mem.values()) {
    const f = H.players.get(m.id), d = dist2(p.x, p.z, m.x, m.z);
    if (!f) { a.mem.delete(m.id); continue; }                    // a foe the host lists but does not hold
    let s = m.vis ? 100 - d - vitality(f) * 0.08 - (guarded(f, now) ? 40 : 0) : -4 * (now - m.seenAt) - 0.3 * d;
    if (m.id === a.target) s += committed && m.vis ? 1000 : 6;
    if (m.id === a.hurtBy && now - a.hurtAt < 4) s += 10;
    if (s > top) { top = s; best = m; }
  }
  if (best && best.vis && best.seenAt !== now) see(p, a, H.players.get(best.id), now);   // a glimpse from an earlier tick: look again
  const id = best ? best.id : null, vis = !!best && best.vis;
  if (vis && (id !== a.target || !a.visible)) {                 // a new sighting: react first, then let the aim settle
    a.readyAt = now + a.lvl.react * rr(1, 1.35) * (sim() ? 1 : a.ez.react);
    a.settle = 0; a.burst = 0; a.pickedAt = now;
  }
  if (a.visible && !vis) a.standUntil = a.closing ? 0 : now + span(a.tr.hold);
  a.target = id; a.visible = vis;
}

// ---------- getting around ----------

const room = () => (api && api.room ? api.room() : null), SPOT = [0, 0];      // the real room around a player who is alone (src/room/room.js), or null
const SLIDE = 2.6, THROWN = 0.8, SHIFT = 0.6, STEPS = 0.25;                   // m/s: the fastest a bot is pushed along a thing; metres: put so much nearer to the player he is not pushed aside but thrown back; a place that is so much wrong is no place to stand; a step that would end so far from where it was meant is not taken
const free = (x, z) => (sim() ? !Arena.blocked('sim', x, z, 0.5) : dist2(x, z, (H.centre || ORIGIN).x, (H.centre || ORIGIN).z) < arLim - 1);
function inPlay(x, z) {
  const A = Arena.ARENA, c = H.centre || ORIGIN;
  return sim() ? x > A.minX + 0.6 && x < A.maxX - 0.6 && z > A.minZ + 0.6 && z < A.maxZ - 0.6 : dist2(x, z, c.x, c.z) < arLim - 0.5;
}

/** A free standing point between r0 and r1 metres from (x,z). */
function around(x, z, r0, r1) {
  for (let i = 0; i < 8; i++) {
    const ang = rnd() * Math.PI * 2, r = rr(r0, r1), px = x + Math.cos(ang) * r, pz = z + Math.sin(ang) * r;
    if (free(px, pz)) return { x: px, z: pz };
  }
  return Arena.collide(H.world, x, z, 0.5);
}

/** The real world: how far (x,z) is from the nearest real person, tagged out or not. */
function personNear(x, z) {
  let least = 1e9;
  for (const q of H.players.values()) if (!q.bot && !q.away && finite(q)) least = Math.min(least, dist2(q.x, q.z, x, z));
  return least;
}

function dropGoal(a) { a.goal = null; a.goalKey = null; a.path = NONE; a.pi = 0; a.wantPath = false; a.urgent = false; }
function setGoal(a, x, z, key, now) { a.goal = { x, z }; a.goalKey = key; a.goalAt = now; a.path = NONE; a.pi = 0; a.wantPath = true; }
/** Head for a moving destination without planning a new route every tick. */
function chase(a, x, z, key, now) {
  if (a.goal && a.goalKey === key && (dist2(a.goal.x, a.goal.z, x, z) < 3 || now - a.goalAt < 0.9)) return;
  setGoal(a, x, z, key, now);
}

/** Route to the goal: a straight walk when it is clear, otherwise A* (a few searches per tick over all drones). */
function plan(p, a) {
  const g = a.goal, s = Arena.collide(H.world, p.x, p.z, 0.43);     // a start that does not scrape the wall it stands at
  const R = REAL();
  if (R) { if (searches <= 0) return false; searches--; const way = R.plan.way(p.x, p.z, g.x, g.z, [], 1); if (!way && R.plan.more) return false; a.path = way || [g]; a.pi = 0; a.wantPath = false; a.urgent = false; return true; }      // round the sofa
  if (Arena.clearWalk(H.world, s.x, s.z, g.x, g.z)) a.path = [g];
  else if (a.urgent || searches > 0) { searches--; a.path = Arena.findPath(H.world, s.x, s.z, g.x, g.z); }
  else return false;
  a.pi = 0; a.wantPath = false; a.urgent = false;
  return true;
}

/** Steer along the route at `speed`. Returns 0 while on the way, 1 once there, 2 when there is no way. */
function follow(p, a, speed) {
  if (!a.goal) return 2;
  if (a.wantPath && !plan(p, a)) return 0;
  const path = a.path;
  if (!path.length) return 2;
  let wp = path[a.pi];
  while (a.pi < path.length - 1 && dist2(p.x, p.z, wp.x, wp.z) < (sim() ? REACH : REACH_AR)) wp = path[++a.pi];
  const dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz), last = a.pi === path.length - 1;
  if (last && d < ARRIVE) return 1;
  if (a.bump >= 4) { a.bump = 0; a.wantPath = true; a.urgent = true; }     // pushed off the route: plan again from here
  const v = last ? Math.min(speed, 1.2 + d * 3) : speed;
  want.vx = dx / d * v; want.vz = dz / d * v;
  return 0;
}

/** Note where the drone is. True when it never got further than ROOT_R from where it was ROOT_T seconds ago. */
function rooted(a, x, z, now) {
  const h = a.trail, n = h.length;
  if (now - a.trailAt < 0.06) return false;
  a.trailAt = now;
  let i = a.ti, q = -1;
  h[i] = x; h[i + 1] = z; h[i + 2] = now; a.ti = (i + 3) % n;
  for (let k = 1; k < TRAIL && q < 0; k++) { i = (i + n - 3) % n; if (now - h[i + 2] >= ROOT_T) q = i; }
  if (q < 0) return false;
  const still = sim() ? ROOT_R : ROOT_R * arPace;                        // a drone flying at half pace covers half the ground
  for (i = (q + 3) % n; i !== a.ti; i = (i + 3) % n) if (dist2(h[i], h[i + 1], h[q], h[q + 1]) > still) return false;
  return true;
}

/** Another of these places, straight to walk to and past nobody; or null. */
function otherPost(p, P) {
  const l = P.filter((s) => { const x = s.x - p.x, z = s.z - p.z, n = x * x + z * z; if (n < 1 || taken(s.x, s.z, p)) return false; for (const q of H.players.values()) { if (q.bot || q.away || !finite(q)) continue; const t = clamp(((q.x - p.x) * x + (q.z - p.z) * z) / n, 0, 1); if (dist2(p.x + x * t, p.z + z * t, q.x, q.z) < Math.max(leastTo(q), Math.min(AR.near, dist2(p.x, p.z, q.x, q.z), dist2(s.x, s.z, q.x, q.z)) - 0.3)) return false; } return true; }); return l.length ? l[Math.floor(rnd() * l.length) % l.length] : null;
}
/** It has hung about one spot for too long: shift to a place a few steps away that is certainly reachable — inside
 *  the zone for a drone holding it, in view of the foe it is fighting when there is such a place. */
function breakAway(p, a, now) {
  const s = Arena.collide(H.world, p.x, p.z, 0.43), zone = zoneNow(), f = a.visible ? H.players.get(a.target) : null;
  const hold = zone && holdsZone(p, a, zone) && dist2(p.x, p.z, zone.x, zone.z) < (zone.r || 5) ? zone : null;
  if (a.rc.blind > RC.back / 2) a.rc.blind = RC.back * 2 + 1;                // he was coming round to where he can be seen, and something is in his way: doors()
  const P = sim() ? null : placesOf(p, arHub(p, a.foes, null)); if (P) { a.trail.fill(Infinity); const s = otherPost(p, P); if (!s) { a.orbit.swingAt = 0; return; } enter(a, 'escape'); a.standUntil = 0; setGoal(a, s.x, s.z, 'escape', now); a.path = [a.goal]; a.wantPath = false; a.escapeUntil = now + 2.5; return; }      // a friend: to another of the places his phone says, and not behind his wall
  enter(a, 'escape');
  a.inCover = false; a.standUntil = 0;
  for (let i = 0; i < 14; i++) {
    const ang = rnd() * Math.PI * 2, r = sim() ? rr(2, 6) : rr(Math.min(2, AR.near * 0.6), Math.min(6, AR.far * 0.6)), x = p.x + Math.cos(ang) * r, z = p.z + Math.sin(ang) * r;
    if (!free(x, z) || !Arena.clearWalk(H.world, s.x, s.z, x, z)) continue;
    if (i < 8 && ((hold && dist2(x, z, hold.x, hold.z) > (hold.r || 5) - 0.6) || (f && !Arena.canSee(H.world, x, z, f.x, f.z)))) continue;
    if (i < 12 && !sim() && personNear(x, z) < arRoom + 1) continue;
    if (i < 12 && !sim() && room() && !(room().free(x, z) && room().way(p.x, p.z, x, z))) continue;
    setGoal(a, x, z, 'escape', now); a.path = [a.goal]; a.wantPath = false; a.escapeUntil = now + 2.5;
    return;
  }
  const g = Arena.randomOpen(H.world, rnd, H.centre || ORIGIN, sim() ? undefined : Math.max(2, arLim - 1.5)), R = REAL(); if (R && spotFor(p, R, g.x, g.z)) { g.x = SPOT[0]; g.z = SPOT[1]; }
  setGoal(a, g.x, g.z, 'escape', now); a.urgent = true; a.escapeUntil = now + 4;
}

/** How near he may come to a person: friends' phones may say that there is less room (posts.js). */
const leastTo = (q) => (api.posts && api.posts.any() ? api.posts.least(q) : arRoom);
/** Keep a little room from everyone else so drones never stack up — and a lot more from a real person out there. */
function makeRoom(p, a) {
  const ar = !sim();
  for (const q of H.players.values()) {
    const person = ar && !q.bot && !q.away;
    if (q === p || q.perk || !(q.alive || person) || !finite(q)) continue;       // an upgrade target is not in anyone's way
    let dx = p.x - q.x, dz = p.z - q.z;
    const d2 = dx * dx + dz * dz, room = person ? leastTo(q) : ROOM;
    if (d2 > room * room) continue;
    const d = Math.sqrt(d2), push = (room - d) / room * (person ? 5 : 2.2);
    if (d < 0.01) { dx = Math.sin(a.seed * 6.283); dz = Math.cos(a.seed * 6.283); } else { dx /= d; dz /= d; }
    want.vx += dx * push; want.vz += dz * push;
  }
}

// ---------- in the real room, or still outside it (SPEC, real things in the rules) ----------

/** A bot whose place turns out to be behind a wall or inside a thing is never pushed through it in full view: he is out of the game (p.away: not drawn, no shot, no zone) until he is set down, whole,
 *  where one can stand. That is at once where the room has a place for him. A small room (plan.seats) holds one or two of them, the others wait outside until a place has been free for LET seconds.
 *  here: how many are in the room; free: from when on the next one may come in; seats: how many it holds; look: ticks until that is asked again. */
const IN = { here: 0, free: 0, seats: Infinity, look: 0, out: false }, HERE = [0, 0], LET = [0.8, 1.6], AGAIN = 1.5, APART = 1.3, BEHIND_HIM = 60, TIGHT = 1.05, CLOSE = 0.05;
let seated = null;
const taken = (x, z, me = seated) => { for (const q of H.players.values()) if (q.bot && q !== me && q.alive && !q.away && !q.perk && dist2(q.x, q.z, x, z) < APART) return true; return false; };
/** Nor behind something, if there is another place: he would stand there and see nobody. */
const unmet = (x, z) => { const R = room(); return taken(x, z) || (!!R && !R.meets(x, z)); };
/** The player whose room it is. */
const owner = () => { for (const q of H.players.values()) if (!q.bot && !q.away && finite(q)) return q; return null; };
/** On his side? In a small room they never take every place: somebody has to be there to play against. */
const mate = (p) => { const q = owner(); return !!q && !!q.team && q.team === p.team; };
/** How near bots come to him here: what the sheet says (AR.near), and in a small room as near as they have to. */
const nearest = () => (IN.seats < Infinity ? TIGHT : Math.max(arRoom, Math.min(AR_ROOM, AR.near - CLOSE)));
/** The floor plan all at once, when somebody has to be set down before it has gone round: the room was known only this moment. */
function planNow(R) { if (R.plan.ok) return; R.plan.tick(60, nearest(), arLook); readSpace(); IN.seats = R.plan.seats(AR.near); R.plan.tick(60, nearest(), arLook); }
/** A place in the room for this bot, near (x, z) -> SPOT, or false. sure: where the camera has looked, if it can be (the only one there would else stand in the house behind the player). Where the plan has none and the room is big, the spot itself, unless that is on the player's side of a thing at his feet. */
function spotFor(p, R, x, z, sure, shy) { seated = p; if (shy) return R.plan.spot(x, z, AR.near, SPOT, (u, v) => taken(u, v) || watched(p, R, u, v), sure) && !watched(p, R, SPOT[0], SPOT[1]); if (R.plan.spot(x, z, AR.near, SPOT, unmet, sure) || R.plan.spot(x, z, AR.near, SPOT, taken, sure)) return true; if (IN.seats < Infinity) return false; R.stand(x, z, SPOT); const q = owner(); return !q || dist2(SPOT[0], SPOT[1], q.x, q.z) > nearest() - STEPS; }
/** The host brings a bot in at `at`: a start, a new life, a wave. -> true: he has a place, `at` is it; false: the room is full, he waits. */
function seat(p, at) {
  H = api ? api.H : null; const R = H && room(); if (!R || !R.plan || !finite(at)) return true; readSpace();
  planNow(R);
  let n = 0, mates = 0; for (const q of H.players.values()) if (q.bot && q !== p && q.alive && !q.away && !q.perk) { n++; if (mate(q)) mates++; }
  if (n >= IN.seats || (mate(p) && mates >= IN.seats - 1) || !spotFor(p, R, at.x, at.z, true)) { if (p.ai) p.ai.rc.outAt = H.now; IN.out = true; return false; }
  at.x = SPOT[0]; at.z = SPOT[1]; const q = owner(); if (q) at.yaw = bearing(at.x, at.z, q.x, q.z); IN.here = n + 1; return true;
}
/** He is at the edge of a thing and the step beside it would end in front of it or behind it, at (x, z). Where he is it is open as far as there, straight to or from the player: so he goes that way
 *  first, at his own pace, as one walks round a corner -> SPOT, true; false: there is no such way, it is a wall. */
function round(p, q, R, x, z, most) {
  if (!q) return false; const d = dist2(p.x, p.z, q.x, q.z), r = dist2(x, z, q.x, q.z); if (!(d > 0.5) || (r < d && r < nearest())) return false; const ux = (p.x - q.x) / d, uz = (p.z - q.z) / d, open = (m) => !R.stand(q.x + ux * m, q.z + uz * m, SPOT) || dist2(SPOT[0], SPOT[1], q.x + ux * m, q.z + uz * m) < CLOSE;
  const to = r > d ? Math.min(r, d + most) : Math.max(r, d - most); if (!open(r) || !open((r + d) / 2) || !open(to)) return false; SPOT[0] = q.x + ux * to; SPOT[1] = q.z + uz * to; return true;
}
/** Does the player see him right now? Then he is not gone in one step and somewhere else: a few metres he walks there, and for more he goes and comes back where nobody looks. */
const WALKS = 4, SHY = 1.5, watched = (p, R, x = p.x, z = p.z) => { const q = owner(); return !!q && R.meets(x, z) && Math.abs(angDiff(bearing(q.x, q.z, x, z), q.yaw)) < VIEW; };
/** One step in the real room, meant to end at (x, z): where it ends -> SPOT. */
function tread(p, a, R, x, z, top, dt, now) {
  const off = R.stand(p.x, p.z, HERE) ? dist2(HERE[0], HERE[1], p.x, p.z) : 0, most = Math.max(SLIDE, top) * dt;
  if (off > SHIFT && R.plan) {      // the camera has just seen what is there
    const seen = watched(p, R); if (seen && off < WALKS) { a.rc.thrown = now; const s = Math.min(1, most / off); SPOT[0] = p.x + (HERE[0] - p.x) * s; SPOT[1] = p.z + (HERE[1] - p.z) * s; return; }
    goOut(p, now); if (seen) a.rc.sawAt = now; SPOT[0] = p.x; SPOT[1] = p.z; return;
  }
  const q = R.plan && owner(); if (q) { const d = dist2(x, z, q.x, q.z), keep = Math.min(nearest(), dist2(p.x, p.z, q.x, q.z)); if (d < keep && d > 0.01) { x = q.x + (x - q.x) / d * keep; z = q.z + (z - q.z) / d * keep; } }      // nor nearer to the player than the sheet says
  if (!R.stand(x, z, SPOT)) { SPOT[0] = x; SPOT[1] = z; return; } if (R.plan && R.plan.back(x, z, SPOT) > THROWN) a.rc.thrown = now;
  if (dist2(SPOT[0], SPOT[1], x, z) > STEPS + most && !round(p, q, R, SPOT[0], SPOT[1], Math.max(1.2, top) * dt)) { SPOT[0] = off > 0 ? HERE[0] : p.x; SPOT[1] = off > 0 ? HERE[1] : p.z; a.vx = 0; a.vz = 0; }      // that way is a wall
  const dx = SPOT[0] - p.x, dz = SPOT[1] - p.z, d = Math.hypot(dx, dz), s = d > most ? most / d : 1; SPOT[0] = p.x + dx * s; SPOT[1] = p.z + dz * s;
}
/** He is out of the room and has nothing to do there any more. */
function goOut(p, now) { p.away = true; p.ai.rc.outAt = now; p.ai.rc.mode = ''; dropGoal(p.ai); }
function comeIn(p, x, z, now) {
  const a = p.ai, c = a.rc; c.blind = Math.min(c.blind, RC.back); if (now - c.outAt > 1) a.live = false; else { dropGoal(a); c.mode = ''; a.vx = 0; a.vz = 0; a.trail.fill(Infinity); }      // whoever waited begins anew
  api.set(p, x, z); a.px = p.x; a.pz = p.z; c.putAt = now; IN.here++;
}
/** The room as the player's phone sees it, in a match alone: also while nobody can say where things stand (room() is null then). */
const phone = () => (!sim() && api.eyes ? api.eyes() : null);
/** Something is seen on his side whose metres nobody has, and he may well be behind it (Room.aside): which way round the player is out of there, 0: he is not. */
const veiled = (p) => { const E = REAL() ? null : phone(); return E && E.aside ? E.aside(p.x, p.z) : 0; };
/** Somebody the player has not been able to see for HID seconds on end does not find the way out by himself: a pocket behind a door post, a house wall. He steps out where he can be seen, and nobody sees him do
 *  it: he is hidden here, and there it is right beside or out of the picture. Not while there is no such place. */
const HID = 7, VIEW = 45, BESIDE = 1.5;
function stepOut(dt) {
  const E = phone(), q = E && owner(); if (!q || !q.alive) return; const R = REAL(), now = H.now;
  for (const p of H.players.values()) {
    const c = p.bot && p.alive && !p.away && !p.perk && p.ai ? p.ai.rc : null; if (!c) continue; if (E.meets(p.x, p.z)) { c.hid = 0; continue; } c.hid += dt; if (c.hid < HID) continue; c.hid = HID - 1; seated = p;
    const no = (x, z) => taken(x, z) || !E.meets(x, z) || (!!E.aside && E.aside(x, z) !== 0) || (dist2(x, z, p.x, p.z) > BESIDE && Math.abs(angDiff(bearing(q.x, q.z, x, z), q.yaw)) < VIEW); let on = false;
    if (R) on = R.plan.spot(p.x, p.z, AR.near, SPOT, no, true) && !no(SPOT[0], SPOT[1]);
    else { const s = rnd() < 0.5 ? 1 : -1, r = clamp(dist2(p.x, p.z, q.x, q.z), AR.near + 0.5, AR.fight); for (let i = 0; i < 18 && !on; i++) { const g = (q.yaw + (i & 1 ? -s : s) * (VIEW + 10 + 15 * (i >> 1))) * DEG; SPOT[0] = q.x + Math.sin(g) * r; SPOT[1] = q.z - Math.cos(g) * r; on = free(SPOT[0], SPOT[1]) && !no(SPOT[0], SPOT[1]); } }
    if (on) { const x = SPOT[0], z = SPOT[1]; goOut(p, now); p.away = false; comeIn(p, x, z, now); IN.here--; c.hid = 0; }
  }
}
/** After everybody has moved: who has to wait, who comes in. */
function doors(now) {
  const R = room(), on = !!R && !!R.plan; if (!on && !IN.out) return; const q = owner(), foe = (p) => !mate(p); let here = 0, foes = 0; IN.out = false; if (!on) { IN.seats = Infinity; IN.look = 0; }      // no room any more: it holds everybody
  if (on && R.plan.ok && --IN.look <= 0) { IN.look = 8; IN.seats = R.plan.seats(AR.near); }
  for (const p of H.players.values()) if (p.bot && p.alive && !p.perk && p.ai && !p.away) { here++; if (foe(p)) foes++; }
  if (here < IN.here && IN.seats < Infinity) IN.free = now + span(LET); IN.here = here;
  if (on && R.plan.ok && q && IN.look === 8) for (const p of H.players.values()) {      // what the camera has never seen, behind his back. The first: sent off before anybody knew how big it is here; he would walk for half a minute
    if (!p.bot || !p.alive || p.away || p.perk || !p.ai || now - p.ai.rc.putAt < AGAIN || Math.abs(angDiff(bearing(q.x, q.z, p.x, p.z), q.yaw)) < BEHIND_HIM) continue; const lost = R.plan.lost(p.x, p.z);
    if (lost || p.ai.rc.blind > RC.back * 2) goOut(p, now);      // the second wanted to come round and could not: walls. He comes in where it is seen
  }
  for (;;) {                                                               // first the boss, then somebody against the player when there is nobody, then who has waited longest
    let first = null, most = -Infinity; for (const p of H.players.values()) { if (!p.bot || !p.alive || p.perk || !p.ai || !p.away || p.ai.rc.no === now) continue; IN.out = true; if (on && (now - p.ai.rc.putAt < AGAIN || (!foe(p) && here - foes >= IN.seats - 1))) continue; const v = (p.boss ? 2e6 : 0) + (!foes && foe(p) ? 1e6 : 0) + now - p.ai.rc.outAt; if (v > most) { most = v; first = p; } }
    if (!first) break; if (!on) { comeIn(first, first.x, first.z, now); continue; } planNow(R);
    if (IN.here >= IN.seats || (IN.seats < Infinity && now < IN.free)) break; if (spotFor(first, R, first.x, first.z, !foes || first.ai.rc.blind > RC.back, now - first.ai.rc.sawAt < SHY)) { comeIn(first, SPOT[0], SPOT[1], now); here++; if (foe(first)) foes++; } else { first.ai.rc.no = now; if (q) { const x = first.x - q.x, z = first.z - q.z; first.x = q.x - z; first.z = q.z + x; } }      // nowhere there: next time he asks a quarter round the player
  }
  if (IN.here > IN.seats && q) for (const p of H.players.values()) if (p.bot && p.alive && !p.away && !p.perk && !p.boss && p.ai && Math.abs(angDiff(bearing(q.x, q.z, p.x, p.z), q.yaw)) > BEHIND_HIM) { goOut(p, now); IN.out = true; IN.here--; break; }      // more than it holds: one the player does not see goes
}

/** Friends whose phones say places: he is not pushed out past those of the person he fights (there may be a wall), and no step ends nearer to any of them than it may, whoever he is after -> SPOT */
function offThem(p, a, x, z, now) {
  const o = a.orbit; if (o.outAt === now) { const q = o.hub, d = dist2(x, z, q.x, q.z), lim = Math.max(o.out, dist2(p.x, p.z, q.x, q.z)); if (d > lim) { x = q.x + (x - q.x) / d * lim; z = q.z + (z - q.z) / d * lim; } }
  for (const q of H.players.values()) { if (q.bot || q.away || !finite(q)) continue; const d = dist2(x, z, q.x, q.z), keep = Math.min(leastTo(q), dist2(p.x, p.z, q.x, q.z)); if (d < keep && d > 0.01) { x = q.x + (x - q.x) / d * keep; z = q.z + (z - q.z) / d * keep; } } SPOT[0] = x; SPOT[1] = z;
}
/** Apply the wanted velocity (smoothed), keep the drone out of boxes and inside the play area, never let it root. */
function move(p, a, dt, now) {
  if (now - a.rc.still < STILL) { want.vx = want.vz = a.vx = a.vz = 0; }
  if (a.state !== 'escape') makeRoom(p, a);
  const top = run(p, a), asked = Math.hypot(want.vx, want.vz);
  if (asked > top) { want.vx *= top / asked; want.vz *= top / asked; }    // being pushed never makes it faster than it can run
  const k = 1 - Math.exp(-dt * 9);
  a.vx += (want.vx - a.vx) * k; a.vz += (want.vz - a.vz) * k;
  if (!Number.isFinite(a.vx) || !Number.isFinite(a.vz)) { a.vx = 0; a.vz = 0; }
  let x = p.x + a.vx * dt, z = p.z + a.vz * dt;
  if (sim()) {
    const c = Arena.collide('sim', x, z); x = c.x; z = c.z;
    if (Arena.blocked('sim', x, z, MOVE_R - 0.01)) { x = p.x; z = p.z; }
  } else {
    const c = H.centre || ORIGIN, ox = x - c.x, oz = z - c.z, od = Math.hypot(ox, oz), lim = arLim - 0.5;
    if (od > lim) { x = c.x + ox / od * lim; z = c.z + oz / od * lim; }
    const R = room(); if (R) { tread(p, a, R, x, z, top, dt, now); x = SPOT[0]; z = SPOT[1]; } else if (api.posts && api.posts.any()) { offThem(p, a, x, z, now); x = SPOT[0]; z = SPOT[1]; }
  }
  const went = Math.hypot(x - p.x, z - p.z), meant = Math.min(asked, top) * dt;
  a.speed = went / dt;
  a.bump = meant > 0.04 && went < meant * 0.3 ? a.bump + 1 : 0;
  p.x = x; p.z = z; a.px = x; a.pz = z;
  if (rooted(a, x, z, now) && a.state !== 'escape' && !a.rc.mode) breakAway(p, a, now);
}

// ---------- behaviours: each one sets the wanted velocity and where to look when no foe is in view ----------

function patrolPoint(a, foes) {
  const z = zoneNow();
  if (z) return around(z.x, z.z, 6, 16);                                  // roamers screen the zone
  if (foes.length && rnd() < a.tr.hint) {
    const f = foes[Math.floor(rnd() * foes.length) % foes.length];
    if (finite(f)) return around(f.x, f.z, 5, 13);
  }
  return Arena.randomOpen(H.world, rnd, H.centre || ORIGIN, sim() ? undefined : Math.max(2, arLim - 1.5));
}

function patrolStep(p, a, foes, now) {
  enter(a, 'patrol');
  if (a.goalKey !== 'patrol' || now - a.goalAt > 25) { const g = patrolPoint(a, foes); setGoal(a, g.x, g.z, 'patrol', now); }
  if (follow(p, a, run(p, a) * 0.85)) dropGoal(a);
  a.lookYaw = heading(p, a) + 30 * Math.sin(now * 1.1 + a.seed * 40);    // sweep the muzzle while walking
  a.lookPitch = 0;
}

/** Go to where the foe was last seen (cutting ahead of it), look around once, then give up. */
function huntStep(p, a, m, now) {
  enter(a, 'hunt');
  a.lookYaw = bearing(p.x, p.z, m.x, m.z); a.lookPitch = 0;
  if (now < a.standUntil) return;                                         // holding the angle where it vanished
  if (a.goalKey !== m.id) {
    const c = Arena.collide(H.world, m.x + m.vx * a.tr.lead, m.z + m.vz * a.tr.lead, 0.5);
    setGoal(a, c.x, c.z, m.id, now);
  }
  if (!follow(p, a, run(p, a))) { if (a.speed > 0.5 && a.pi < a.path.length - 1) a.lookYaw = heading(p, a); return; }
  if (m.searched) { a.mem.delete(m.id); a.target = null; dropGoal(a); return; }
  m.searched = true;
  const sp = Math.hypot(m.vx, m.vz), g = sp > 0.5 ? Arena.collide(H.world, m.x + m.vx / sp * 7, m.z + m.vz / sp * 7, 0.5) : around(m.x, m.z, 4, 8);
  setGoal(a, g.x, g.z, m.id, now);
}

function wantRange(a, f, band) {
  if (a.boss) return keepOf(a);
  if (H.set.mode === 'horde') return band.lo + 2;                         // a wave keeps coming
  if (a.lvl.id > 1 && vitality(f) < 40) return Math.max(band.lo + 1, band.best * 0.6);   // finish a weak target
  return band.best;
}

/** Choose the next strafe: a side that is free (and keeps the target in view), or plant the feet for a moment. */
function pickStrafe(p, a, f, ux, uz, now) {
  if (a.strafe !== 0 && rnd() > a.tr.strafe) {
    a.strafe = 0; a.strafeUntil = now + span(a.tr.still); a.standUntil = a.strafeUntil;
    return;
  }
  let dir = rnd() < 0.5 ? 1 : -1;
  for (let k = 0; k < 2; k++, dir = -dir) {
    const x = p.x - uz * dir * 1.4, z = p.z + ux * dir * 1.4;
    if (Arena.blocked(H.world, x, z, MOVE_R) || (a.lvl.id > 1 && !Arena.canSee(H.world, x, z, f.x, f.z))) continue;
    a.strafe = dir; a.strafeUntil = now + rr(0.6, 1.5);
    return;
  }
  a.strafe = 0; a.strafeUntil = now + 0.3; a.reposAt = now;              // boxed in: find another firing position
}

/** Move to a new firing position that still sees the target. */
function relocate(p, a, f, band, now) {
  a.reposAt = now + span(a.tr.repos);
  for (let i = 0; i < 6; i++) {
    const ang = rnd() * Math.PI * 2, r = rr(4, 9), x = p.x + Math.cos(ang) * r, z = p.z + Math.sin(ang) * r;
    const d = dist2(x, z, f.x, f.z);
    if (d < band.lo || d > band.hi || !free(x, z) || !Arena.canSee(H.world, x, z, f.x, f.z)) continue;
    setGoal(a, x, z, 'repos', now); a.repos = true; a.reposEnd = now + 3.5;
    return true;
  }
  return false;
}

/** Fight a foe in view: close to the weapon's range, strafe, give ground when crowded, change position now and then. */
function engageStep(p, a, f, now) {
  enter(a, 'engage');
  const keep = keepOf(a), band = keep ? { lo: keep - BOSS_BAND, hi: keep + BOSS_BAND } : BANDS[a.fav];
  const dx = f.x - p.x, dz = f.z - p.z, d = Math.hypot(dx, dz) || 0.01, far = keep ? band.hi : wantRange(a, f, band) + 3;
  a.closing = d > far;
  if (a.closing) {                                                       // too far: walk a route towards it
    a.repos = false; chase(a, f.x, f.z, f.id, now);
    if (follow(p, a, d > band.hi ? run(p, a) : fight(p, a))) dropGoal(a);
    return;
  }
  if (a.repos) { if (follow(p, a, fight(p, a)) || now > a.reposEnd) { a.repos = false; dropGoal(a); } return; }
  if (now >= a.reposAt && relocate(p, a, f, band, now)) return;
  const ux = dx / d, uz = dz / d;
  if (now >= a.strafeUntil || a.bump >= 2) pickStrafe(p, a, f, ux, uz, now);
  const back = d < (keep ? band.lo : Math.max(band.lo, Math.min(far - 8, band.lo * 1.4))) ? -0.8 : 0;   // crowded: give ground
  const vx = ux * back - uz * a.strafe, vz = uz * back + ux * a.strafe, n = Math.hypot(vx, vz), v = fight(p, a);
  if (n > 0.01) { want.vx = vx / n * v; want.vz = vz / n * v; }
}

const wantsCover = (p, a, now) => a.tr.coverHp > 0 && H.set.mode !== 'horde' && now >= a.coverAt && now - a.threatAt < 1.2
  && !(p.shield > 0) && (a.dodge || p.hp <= a.tr.coverHp);

function takeCover(p, a, now) {
  a.coverAt = now + rr(9, 14);                                           // not again for a while, found or not
  const c = Arena.findCover(H.world, p.x, p.z, a.threatX, a.threatZ, rnd, 9);
  if (!c) return false;
  setGoal(a, c.x, c.z, 'cover', now); a.urgent = true;
  enter(a, 'cover'); a.inCover = false; a.coverEnd = now + 5;
  return true;
}

/** Run to the cover spot, catch a breath there (reloading), then go back to work. False once it is over. */
function coverStep(p, a, now) {
  a.lookYaw = bearing(p.x, p.z, a.threatX, a.threatZ); a.lookPitch = 0;
  if (a.inCover) return now < a.standUntil;
  if (now > a.coverEnd || a.goalKey !== 'cover') return false;
  const got = follow(p, a, run(p, a));
  if (got !== 1) return got === 0;
  a.inCover = true; a.standUntil = now + rr(1, STAND); dropGoal(a);
  const w = WEAPONS[p.w];
  if (w && !a.reload && a.ammo[p.w] < w.mag) beginReload(p, a, w, now);
  return true;
}

/** Most drones play the objective; the rest roam and only come when the zone needs taking. */
const holdsZone = (p, a, z) => a.seed < 0.7 || z.owner !== p.team;

/** A place to stand inside the zone. On the range better drones look for one the threat cannot see; in the real
 *  world it is the place that leaves the people in or near the zone the most room. */
function zonePoint(p, a, z) {
  const ar = !sim(), r = Math.max(0.5, (z.r || 5) - (ar ? 0.5 : 1.1)), m = a.target ? a.mem.get(a.target) : null;
  let pick = null, room = -1;
  for (let i = 0; i < 6; i++) {
    const ang = rnd() * Math.PI * 2, d = r * Math.sqrt(rnd()), x = z.x + Math.cos(ang) * d, zz = z.z + Math.sin(ang) * d;
    if (!free(x, zz) || dist2(x, zz, p.x, p.z) < 1.5) continue;
    if (ar) {                                                            // room at the spot and on the way to it
      const R = REAL(); if (R && i < 5 && !(R.free(x, zz) && R.meets(x, zz))) continue;      // not in the sofa, not where nobody finds him
      const clear = Math.min(personNear(x, zz), personNear((x + p.x) / 2, (zz + p.z) / 2), AR.near);
      if (clear > room) { room = clear; pick = { x, z: zz }; }
      continue;
    }
    if (!pick) pick = { x, z: zz };
    if (!m || a.lvl.id < 2) break;
    if (!Arena.canSee(H.world, x, zz, m.x, m.z)) { pick = { x, z: zz }; break; }   // a spot the threat cannot see
  }
  return pick || Arena.collide(H.world, z.x, z.z, 0.5);
}

/** Get into the zone and stay there: shift between spots inside the ring, fighting from wherever it stands. */
function zoneStep(p, a, z, now) {
  enter(a, 'objective');
  const r = z.r || 5, inside = dist2(p.x, p.z, z.x, z.z) < r - 0.4;
  const stale = a.goalKey !== 'zone' || !a.goal || dist2(a.goal.x, a.goal.z, z.x, z.z) > r - 0.4;
  // the real world: somebody walked up to the spot it stands on or is heading for
  const crowded = !sim() && !stale && now - a.goalAt > 0.8 && personNear(a.goal.x, a.goal.z) < arRoom + 0.5;
  if (stale || crowded) { const g = zonePoint(p, a, z); setGoal(a, g.x, g.z, 'zone', now); a.standUntil = 0; }
  a.lookYaw = inside ? bearing(z.x, z.z, p.x, p.z) + 50 * Math.sin(now * 0.9 + a.seed * 40) : heading(p, a);
  a.lookPitch = 0;
  if (inside && now < a.standUntil) return;
  const got = follow(p, a, inside && sim() ? fight(p, a) : run(p, a));
  if (!got) return;
  if (got === 1) a.standUntil = now + (a.visible ? span(a.tr.still) : rr(0.5, 1.4));   // a Rookie plants its feet for longer
  const g = zonePoint(p, a, z); setGoal(a, g.x, g.z, 'zone', now);
}

/** A supply drop worth walking to: landed ones nearby (a med kit from further away when hurt); better drones also
 *  wait under one that is still falling. In Last Stand the supplies are for the people holding out. */
function wantedDrop(p, a) {
  if (H.set.mode === 'horde') return null;
  let best = null, least = 1e9;
  for (const d of (H.ents && H.ents.drops) || NONE) {
    const ground = d.state === 'ground';
    if (d.id === a.skipDrop || (!ground && a.lvl.id < 2) || (!sim() && personNear(d.x, d.z) < arRoom + 1)) continue;   // theirs
    let reach = !ground ? 11 : d.kind === 'health' && p.hp < 60 ? 34 : 18;
    if (a.visible) reach *= 0.45;                                        // busy fighting: only one right next to me
    const far = dist2(p.x, p.z, d.x, d.z);
    if (far < reach && far < least) { least = far; best = d; }
  }
  return best;
}

function dropStep(p, a, d, now) {
  enter(a, 'objective');
  a.lookYaw = heading(p, a) + 40 * Math.sin(now * 1.3 + a.seed * 40); a.lookPitch = 0;
  const ground = d.state === 'ground';
  if (now < a.standUntil && !ground) return;
  if (a.goalKey !== d.id || (ground && (a.goal.x !== d.x || a.goal.z !== d.z))) setGoal(a, d.x, d.z, d.id, now);
  const got = follow(p, a, run(p, a));
  if (!got) return;
  if (ground || got === 2) { a.skipDrop = d.id; dropGoal(a); return; }    // standing on it and it is still there: not mine
  a.standUntil = now + rr(0.5, 1.2);                                     // waiting for it: pace around the spot
  const g = around(d.x, d.z, 1.5, 3); setGoal(a, g.x, g.z, d.id, now);
}

/** Last Stand: walk straight at the nearest human; from wave 3 on some drones swing round to a flank first. */
function advanceStep(p, a, foes, now) {
  enter(a, 'hunt');
  let f = null, least = 1e9;
  for (const q of foes) { if (!finite(q)) continue; const d = dist2(p.x, p.z, q.x, q.z); if (d < least) { least = d; f = q; } }
  if (!f) return patrolStep(p, a, foes, now);
  if (a.boss && least <= keepOf(a)) { dropGoal(a); a.lookYaw = bearing(p.x, p.z, f.x, f.z); a.lookPitch = 0; return; }   // close enough: face them
  if (a.flank === null) {
    const n = H.ents && H.ents.wave ? H.ents.wave.n || 1 : 1;
    a.flank = n >= 3 && rnd() < Math.min(0.66, (n - 2) * 0.22) ? (rnd() < 0.5 ? 1 : -1) : 0;
  }
  let gx = f.x, gz = f.z;
  if (a.flank && (least < 11 || now - a.bornAt > 16)) a.flank = 0;
  if (a.flank) {
    const b = (bearing(f.x, f.z, p.x, p.z) + a.flank * 80) * DEG, r = clamp(least * 0.7, 9, 16);
    const c = Arena.collide(H.world, f.x + Math.sin(b) * r, f.z - Math.cos(b) * r, 0.5);
    gx = c.x; gz = c.z;
  }
  chase(a, gx, gz, 'advance', now);
  if (follow(p, a, run(p, a))) { a.flank = 0; dropGoal(a); }
  a.lookYaw = heading(p, a); a.lookPitch = 0;
}

/** Blinded: no idea where anyone is. Reel about until it wears off. */
function stagger(p, a, now) {
  if (a.state !== 'blind') { a.reel = rnd() * 360; a.strafeUntil = now + rr(0.5, 1); }
  enter(a, 'blind');
  if (a.bump >= 2) { a.reel += rr(90, 270); a.strafeUntil = now + rr(0.5, 1); a.bump = 0; }       // walked into something
  else if (now >= a.strafeUntil) { a.reel += (rnd() < 0.5 ? 1 : -1) * rr(20, 55); a.strafeUntil = now + rr(0.5, 1); }
  const v = run(p, a) * 0.4;
  want.vx = Math.sin(a.reel * DEG) * v; want.vz = -Math.cos(a.reel * DEG) * v;
  a.lookYaw = p.yaw + 70 * Math.sin(now * 5 + a.seed * 9); a.lookPitch = -8;
}

function decideSim(p, a, foes, now) {
  const mode = H.set.mode, f = a.visible ? H.players.get(a.target) : null, z = zoneNow();
  const holding = !!z && holdsZone(p, a, z);
  if (a.state === 'cover') { if (coverStep(p, a, now)) return; dropGoal(a); }
  else if (wantsCover(p, a, now) && !(holding && dist2(p.x, p.z, z.x, z.z) < (z.r || 5)) && takeCover(p, a, now)) { coverStep(p, a, now); return; }
  if (holding) return zoneStep(p, a, z, now);
  const drop = wantedDrop(p, a);
  if (drop) return dropStep(p, a, drop, now);
  // a.flank === null: not decided yet. On open ground a drone sees its target from the start, so the choice cannot wait for a moment out of sight
  if (mode === 'horde' && foes.length && (!f || a.flank !== 0)) return advanceStep(p, a, foes, now);
  if (f) return engageStep(p, a, f, now);
  if (a.target && a.mem.has(a.target)) return huntStep(p, a, a.mem.get(a.target), now);
  patrolStep(p, a, foes, now);
}

// ---------- the real world: open ground, drones circle the players ----------

/** The real player this drone works around: whom it was sent to (visits), its target when that is a person, else the nearest person. */
function arHub(p, foes, f) {
  const to = p.ai.rc.to && H.players.get(p.ai.rc.to); if (to) return to;
  if (f && !f.bot) return f;
  let best = null, least = 1e9;
  for (const q of foes) { if (q.bot || !finite(q)) continue; const d = dist2(p.x, p.z, q.x, q.z); if (d < least) { least = d; best = q; } }
  if (!best && duel(p.ai)) for (const q of H.players.values()) {          // everybody is down: round the one who is about to come back, not through him
    if (q.bot || q.away || q.alive || !finite(q) || (q.team && q.team === p.team)) continue; const d = dist2(p.x, p.z, q.x, q.z); if (d < least) { least = d; best = q; }
  }
  return best || f;
}

function arRange(a, idle) {
  const near = AR.near + 0.5, span = AR.far - AR.near;
  if (idle) return rr(AR.fight, AR.far);
  if (H.set.mode === 'horde') return rr(near, AR.fight + span * 0.15);
  if (rnd() < 0.25) return rr(near, near + span * 0.2);                  // a pass close by
  const b = BANDS[a.fav], k = AR.far / AR_BAND, lo = clamp(b.lo * k, near + span * 0.1, AR.fight);
  return rr(lo, clamp(b.hi * k, lo + span * 0.2, AR.far - span * 0.1));
}

const BACK = 2.5, APART_DEG = 55;        // s a hurt one goes on giving ground after the last hit; two of them should stand this far apart round the player
/** Not both from the same side: with another bot this close on the round, away from him, and for longer. */
function sideOfMyOwn(p, a, hub, now) {
  const me = bearing(hub.x, hub.z, p.x, p.z); let least = APART_DEG, side = 0;
  for (const q of H.players.values()) { if (q === p || !q.bot || !q.alive || q.away || q.perk || (q.team && q.team === p.team)) continue; const d = angDiff(me, bearing(hub.x, hub.z, q.x, q.z)); if (Math.abs(d) < least) { least = Math.abs(d); side = d < 0 || (d === 0 && a.seed < 0.5) ? -1 : 1; } }
  if (side) { a.orbit.dir = side; a.orbit.swingAt = Math.max(a.orbit.swingAt, now + rr(1.2, 2.2)); }
}

/** Circle the hub at a radius that changes every few seconds, reversing now and then (in a fight every second or two); never leave the play circle. */
function orbitStep(p, a, foes, now) {
  enter(a, a.visible ? 'engage' : 'patrol');
  const c = H.centre || ORIGIN, o = a.orbit, f = a.target ? H.players.get(a.target) : null, hub = arHub(p, foes, f) || c;
  const keep = hub === c ? 0 : keepOf(a), P = placesOf(p, hub), out = P ? outTo(p, hub, P) : 0; let room = keep ? Math.min(AR.near + 0.5, keep - 1) : AR.near + 0.5;
  const fights = duel(a) && hub !== c;
  if (fights && a.hurtAt === now && now > o.dodgeAt && rnd() < a.tr.dodge) { o.dodgeAt = now + 1.1; o.swingAt = now; }       // hit: the other way, at once
  if (now >= o.swingAt || a.bump >= 3) { o.dir = -o.dir; o.swingAt = now + (fights && a.visible ? span(a.tr.juke) : rr(3, 8)); a.bump = 0; if (fights) sideOfMyOwn(p, a, hub, now); }
  if (keep) o.r = keep;
  else if (now >= o.rangeAt) { o.r = arRange(a, hub === c); o.rangeAt = now + (fights ? rr(2.5, 6) : rr(4, 9)); }
  // room between them: a hurt one gives ground (in a real room he looks for something to step behind instead: hideStep), and the player is down and comes back where he is
  if (fights && a.hurtAt === now && a.lvl.id > 1 && p.hp <= RC.hp[a.lvl.id] && !REAL()) { o.r = Math.max(o.r, Math.min(AR.far - 0.5, dist2(p.x, p.z, hub.x, hub.z) + AR.near * 0.6)); o.rangeAt = now + BACK; }
  if (fights && !hub.alive) o.r = Math.max(o.r, Math.min(AR.far - 0.5, AR.fight * 1.2));
  if (hub === c || hub.bot || api.canSee(p, hub)) a.rc.aloneAt = now;
  const alone = now - a.rc.aloneAt > RC.alone; if (P) { const to = api.posts.side(hub, P, p.x, p.z); room = Math.max(leastTo(hub) + 0.1, Math.min(room, out - 0.3)); o.r = alone ? out : Math.max(room, Math.min(o.r, out + PAST)); if (to) { o.dir = to > 0 ? 1 : -1; o.swingAt = Math.max(o.swingAt, now + 0.6); } o.hub = hub; o.out = out + PAST; o.outAt = now; }      // a friend: he keeps to the sides and as far out as this person's phone says
    else if (alone) o.r = room;      // behind a real wall: nearer, until he is seen
  const R = REAL(), side = R && !keep ? a.rc.side : 0, back = side && a.rc.blind > RC.back;
  if (back) o.dir = side > 0 ? 1 : -1; else if (R && !side && a.rc.blind > 0 && R.plan.side(p.x - o.dir * (p.z - hub.z) * 0.2, p.z + o.dir * (p.x - hub.x) * 0.2)) o.dir = -o.dir;      // where the camera never looked may be a house: he does not stay there, he comes round, and not back at once
  const veil = fights ? veiled(p) : 0; if (veil) { o.dir = veil > 0 ? 1 : -1; o.swingAt = Math.max(o.swingAt, now + 1); } else if (fights && veiled({ x: p.x - o.dir * (p.z - hub.z) * 0.2, z: p.z + o.dir * (p.x - hub.x) * 0.2 })) o.dir = -o.dir;      // out of there, and not back into it
  let rx = p.x - hub.x, rz = p.z - hub.z;
  const d = Math.hypot(rx, rz);
  if (d < 0.01) { rx = Math.sin(a.seed * 6.283); rz = Math.cos(a.seed * 6.283); } else { rx /= d; rz /= d; }
  const near = P && !back && !veil && a.rc.to === hub.id && spotOf(hub) ? nearPlace(p, P) : null;      // sent to people at one spot and not where their places are: to the nearest of them, on foot and straight, if that is not a way round the people
  const into = near && (d > out + PAST || api.posts.side(hub, P, p.x, p.z) !== 0) && dist2(p.x, p.z, near.x, near.z) < INTO && Math.abs(angDiff(bearing(hub.x, hub.z, p.x, p.z), bearing(hub.x, hub.z, near.x, near.z))) < ROUND ? near : null; if (into) a.rc.intoAt = now;
  const off = back || !!veil || !!into || (!!a.rc.to && !a.rc.met && d > o.r + 1);                     // on his way to somebody who sees nobody: straight there, and no stopping to shoot
  const radial = clamp((o.r - d) * (alone ? 1.5 : 0.45), -1, 1), tang = off && !back && !veil ? 0.2 * o.dir : Math.sqrt(1 - 0.75 * radial * radial) * o.dir;
  let vx = rx * radial - rz * tang, vz = rz * radial + rx * tang, pressed = false;
  if (into) { const l = dist2(p.x, p.z, into.x, into.z) || 1; vx = (into.x - p.x) / l; vz = (into.z - p.z) / l; }
  for (const q of H.players.values()) {                                  // never crowd a real person, tagged out or not
    if (q.bot || q.away || !finite(q)) continue;
    const qd = dist2(p.x, p.z, q.x, q.z);
    const lim = P && q !== hub ? leastTo(q) + 0.1 : room; if (qd < lim && qd > 0.01) { const push = (lim - qd) * 1.2; vx += (p.x - q.x) / qd * push; vz += (p.z - q.z) / qd * push; pressed = true; }
  }
  const ox = p.x - c.x, oz = p.z - c.z, od = Math.hypot(ox, oz), edge = arLim - Math.min(4, arLim * 0.12);
  if (od > edge) {                                                       // near the rim: slide along it and drift back in
    const nx = ox / od, nz = oz / od, out = vx * nx + vz * nz;
    if (out > 0) { vx -= nx * out; vz -= nz * out; }
    vx -= nx * (od - edge) / 4; vz -= nz * (od - edge) / 4;
  }
  // it slows down to shoot, but not with somebody walking up to it
  const n = Math.hypot(vx, vz) || 1, v = !pressed && !off && a.visible && now - a.shotAt < 0.5 && d < AR.far ? fight(p, a) : run(p, a);
  want.vx = vx / n * v; want.vz = vz / n * v;
  a.lookYaw = bearing(p.x, p.z, hub.x, hub.z); a.lookPitch = 0;
}

// ---------- the real world with its real things (SPEC, real things in the rules): only for a player alone, whose phone knows the room ----------

/** hp: health at or below which a hurt bot looks for something to stand behind, by level. grace: s of a match before anybody does. wait, shoot: s behind it and out again;
 *  rounds: how often, then he fights in the open for rest s. stay, trip: see visits. alone: s that a bot his player cannot see circles on before he comes nearer. back: s he stays where the camera has never looked (twice that, and there is a wall in his way: doors). lost: s he goes round a thing on purpose before he walks as he always did. Nobody hides in Last Stand. */
const RC = { hp: [0, 50, 65, 80], grace: 6, wait: [0.9, 1.8], half: [1.6, 2.4], shoot: [1, 1.7], rounds: [2, 3], rest: [7, 12], lost: 5, look: 0.7, alone: 2, back: 6, stay: 5, trip: 6 };
const LONE = 2.5;                                                          // the time where the camera never looked runs so much faster for a bot who is the only one there: the player has nobody else
const LOOKED = 6;                                                          // directions of the floor plan looked at anew every tick
const REAL = () => { const R = room(); return R && R.plan && R.plan.ok ? R : null; };
const halt = () => { want.vx = 0; want.vz = 0; };
/** Take the way that the plan found. */
function take(a, path, key, now) { const g = path[path.length - 1]; setGoal(a, g.x, g.z, key, now); a.path = path; a.wantPath = false; }

/** At most half of the living bots stand behind something at a time; the last one alone may. */
function mayHide(p) {
  let live = 0, away = 0;
  for (const q of H.players.values()) {
    if (!q.bot || !q.alive || q.perk || !q.ai || q.away) continue;
    live++;
    if (q !== p && (q.ai.rc.mode === 'go' || q.ai.rc.mode === 'wait')) away++;
  }
  return live === 1 || away < Math.floor(live / 2);
}
function lookAtLast(p, a, q) { const m = a.mem.get(q.id) || q; a.lookYaw = bearing(p.x, p.z, m.x, m.z); a.lookPitch = 0; }
/** When he should have walked it: five seconds and one more for every metre of the way, for round the sofa it can be 8 m. */
function due(p, path, now) { let l = 5, x = p.x, z = p.z; for (const q of path) { l += Math.hypot(q.x - x, q.z - z); x = q.x; z = q.z; } return now + l; }
function endHide(a, now) { a.rc.mode = ''; a.rc.at = now + span(RC.rest); dropGoal(a); return false; }

/** Behind something, out again, shoot, back. -> true while it is his business. */
function hideStep(p, a, q, R, now) {
  const c = a.rc;
  if (!c.mode) {
    if (now - H.playAt < RC.grace || now < c.at || now - a.hurtAt > 2.5 || p.hp > RC.hp[a.lvl.id] || p.shield > 0 || !mayHide(p) || searches <= 0) return false;
    searches--; c.at = now + (duel(a) ? rr(0.6, 1.2) : rr(1.5, 3)); const path = R.plan.hide(p.x, p.z, [], 1); if (!path) { if (R.plan.more) c.at = now; return false; }
    c.mode = 'go'; c.end = due(p, path, now); c.rounds = Math.round(span(RC.rounds)); c.half = path.half; c.x = path[path.length - 1].x; c.z = path[path.length - 1].z; take(a, path, 'hide', now);
  }
  if (c.mode !== 'wait' && now - c.thrown < 0.2) return endHide(a, now);        // the camera sees a wall where the way was: no running to and fro
  enter(a, 'cover'); lookAtLast(p, a, q); const v = run(p, a);
  if (c.mode === 'go') {
    const on = follow(p, a, v); if (now > c.end || on === 2) return endHide(a, now); if (!on) return true;
    c.mode = 'wait'; c.until = now + span(c.half ? RC.half : RC.wait); const w = WEAPONS[p.w]; if (w && !a.reload && a.ammo[p.w] < w.mag * 0.7) beginReload(p, a, w, now);
  }
  if (c.mode === 'wait') {
    const dx = c.x - p.x, dz = c.z - p.z; want.vx = dx * 2; want.vz = dz * 2; if (now < c.until) return true;      // the last half metre, until all of him is behind it
    const path = c.half ? null : R.plan.see(p.x, p.z, [], 1); if (!path) return (!c.half && R.plan.more) || endHide(a, now); c.mode = 'lean'; c.end = due(p, path, now); take(a, path, 'lean', now);
  }
  if (c.mode === 'lean') { const on = follow(p, a, v); if (now > c.end || on === 2) return endHide(a, now); if (!on || !R.meets(p.x, p.z)) return on ? endHide(a, now) : true; c.mode = 'shoot'; c.until = now + a.lvl.react * a.ez.react + span(RC.shoot); }
  halt(); if (now < c.until) { const s = Math.sin(now * 2.2 + a.seed * 9) * 0.3 * v; want.vx = -Math.cos(p.yaw * DEG) * s; want.vz = -Math.sin(p.yaw * DEG) * s; return true; }
  if (c.rounds <= 1 || !mayHide(p)) return endHide(a, now); const path = R.plan.way(p.x, p.z, c.x, c.z, [], 1); if (!path) return R.plan.more || endHide(a, now); c.rounds--; c.mode = 'go'; c.end = due(p, path, now); take(a, path, 'hide', now); return true;
}

/** From the end of this way on he circles away from the thing, not back behind it. */
function circleOn(p, a, q, now) { a.orbit.dir = angDiff(bearing(q.x, q.z, a.goal.x, a.goal.z), bearing(q.x, q.z, p.x, p.z)) < 0 ? -1 : 1; a.orbit.swingAt = now + rr(4, 8); }
/** He does not see the player: hold the angle a moment, then round the thing to the nearest place from where he does. -> false: he walks as he always did */
function comeRound(p, a, q, R, now) {
  const c = a.rc;
  if (api.canSee(p, q)) {
    c.lostAt = -1; c.seen = true; if (a.goalKey !== 'round') return false;
    enter(a, 'engage'); lookAtLast(p, a, q); if (!follow(p, a, run(p, a))) return true; dropGoal(a); return false;      // on to the end of the way, clear of the edge
  }
  if (c.lostAt < 0) { c.lostAt = now; c.turnAt = 0; } if ((now - c.lostAt) % (RC.lost + 2) > RC.lost) return false;
  enter(a, 'hunt'); lookAtLast(p, a, q); if (c.seen && now < a.standUntil) { halt(); return true; }
  if ((a.goalKey !== 'round' || now >= c.turnAt) && searches > 0) { searches--; c.turnAt = now + RC.look; const path = R.plan.see(p.x, p.z, [], 1); if (!path) { if (R.plan.more) c.turnAt = now; return false; } take(a, path, 'round', now); circleOn(p, a, q, now); }
  if (a.goalKey !== 'round') { halt(); return true; } if (follow(p, a, run(p, a))) dropGoal(a); return true;
}
/** -> true: the real things decide what he does now. */
function realStep(p, a, foes, now) {
  const R = REAL(), q = R ? arHub(p, foes, null) : null; if (!q || q.bot) { a.rc.mode = ''; return false; }
  return (H.set.mode !== 'horde' && !a.boss && hideStep(p, a, q, R, now)) || comeRound(p, a, q, R, now);
}

/** Friends, each with real things of his own: the bots may all be after one of them, behind the other one's walls. Whoever has not seen one living bot for RC.alone seconds is
 *  visited: the nearest bot that is free comes near him until he is seen, and stays RC.stay seconds more. Free is also who stays with somebody that has another one to look at;
 *  those who hold the zone come last. He has RC.trip seconds and one for every metre to get there.
 *  A player alone needs none of it: every bot is about him anyway. Where nobody's phone knows real things everybody sees everybody, and nobody is sent. */
const lone = new Map(); let visitAt = 0;                                   // person -> { at: when he last saw one, n: how many he sees }
function visits(now) {
  if (sim() || (now < visitAt && visitAt - now < 1)) return; visitAt = now + 0.25; let people = 0;
  for (const q of H.players.values()) if (!q.bot && q.alive && !q.away && finite(q)) people++;
  for (const b of H.players.values()) { const c = b.bot && b.ai && b.ai.rc; if (!c || !c.to) continue; const q = H.players.get(c.to), tie = q && !q.away && c.met && !zoneNow() ? spotOf(q) : null; if (tie && !q.alive && !q.out) continue;      // held at one spot and tagged out: he is back there in a moment, and so are the others; not if he is out for good
    if (people < 2 || !q || !q.alive || q.away || (now > c.till && !(c.kept = !!tie))) { c.to = null; c.kept = false; } }
  if (people < 2) { lone.clear(); return; } const z = zoneNow();
  for (const q of H.players.values()) {
    if (q.bot) continue; let L = lone.get(q.id); if (!L) lone.set(q.id, L = { at: now, n: 0 }); L.n = 0; if (!q.alive || q.away || !finite(q)) { L.at = now; continue; }
    let any = false, sent = false, best = null, least = Infinity, slow = false; const P = postsOf(q), tie = P && !z ? spotOf(q) : null; let foes = 0, held = 0, spare = null, next = Infinity, there = false;
    for (const b of H.players.values()) {
      const a = b.ai; if (!b.bot || !b.alive || b.perk || !a || !a.live || !a.foes || !a.foes.includes(q)) continue; any = true; const c = a.rc, here = P ? api.posts.reaches(b, q) : api.canSee(b, q);
      if (here) { L.n++; if (c.to === q.id && !c.met && (!tie || api.posts.among(b, q, b.team))) { c.met = true; c.till = now + RC.stay; } }
      if (c.to === q.id) { if (P && L.n && !c.met && !tie) c.to = null; else if (P && !c.met && api.posts.watched(b)) slow = true; else sent = true; } const K = c.to && c.met ? lone.get(c.to) : null, d = dist2(b.x, b.z, q.x, q.z) + (z && holdsZone(b, a, z) ? 100 : 0) + (P ? (onlyOne(b, q) ? 200 : 0) + (api.posts.watched(b) ? 400 : 0) : 0); if (d < least && (!c.to || (K && K.n > 1) || (c.kept && c.to !== q.id))) { least = d; best = a.rc; }
      if (!tie) continue; foes++; const mate = c.to && c.to !== q.id ? tie.find((h) => h.id === c.to) : null;      // who stays with him or with somebody at his spot where he has him too, or is on his way to that
      if (c.to === q.id || (mate && (c.met ? here : api.posts.shares(mate, q, b.team)))) held++; else if (!c.to && !(z && holdsZone(b, a, z)) && !onlyOne(b, q)) { const on = here && api.posts.among(b, q, b.team), e = dist2(b.x, b.z, q.x, q.z) + (on ? 0 : here ? 25 : 50); if (e < next) { next = e; spare = c; there = on; } }
    }
    if (L.n || !any) L.at = now; else if (!sent && best && !(slow && least >= 400) && now - L.at > RC.alone) { best.to = q.id; best.met = false; best.kept = false; best.till = now + RC.trip + least % 100; best.aloneAt = -99; spare = null; }
    if (spare && held < Math.min(KEPT, foes)) { spare.to = q.id; spare.met = there; spare.kept = false; spare.till = now + (there ? RC.stay : RC.trip + next % 25); if (!there) spare.aloneAt = -99; }
  }
}
/** People who are held at one spot (posts.spot; SPEC 18.3, "Two and more at one spot"): a bot at a place is at that place for all of them, so KEPT of the bots a person can fight stay with him, and when their time is up they
 *  stay on (rc.kept) until they are tagged or somebody who has had nobody for RC.alone seconds takes one: with a place that counts for all (posts.shared) two bots are enough for everybody, without one the bots take turns. */
const KEPT = 2, INTO = 4.5, ROUND = 75, spotOf = (q) => (api.posts && q && !q.bot ? api.posts.spot(q) : null);
/** The places a bot keeps to round this person: his own; for a bot who is sent to one of several at one spot those that count for the most of them. */
const placesOf = (p, hub) => { const P = postsOf(hub); return P && p.ai.rc.to === hub.id ? api.posts.shared(hub, p.team) || P : P; };
const nearPlace = (p, P) => { let best = null, least = Infinity; for (const s of P) { const d = dist2(p.x, p.z, s.x, s.z); if (d < least) { least = d; best = s; } } return best; };

/** Friends whose phones say where a bot is in their reach (api.posts, posts.js; SPEC 18.3). null: nobody said any for this person, or one player is alone; then nothing here is done at all. */
const postsOf = (q) => (api.posts && q && !q.bot ? api.posts.of(q) : null);
/** Is he the only bot another person has in reach? */
const onlyOne = (b, q) => { for (const [id, L] of lone) if (id !== q.id && L.n === 1) { const h = H.players.get(id); if (h && h.alive && !h.away && api.posts.reaches(b, h)) return true; } return false; };
/** GONE: s on end that no living person he is after has him in reach, until he goes to a place of one of them. Whoever is sent to somebody (visits) goes at once. Not from beside somebody whose phone says no places (an older page): there all is as it was. Only while nobody has him before his eyes, and to
 *  where nobody looks: until then he walks (orbitStep). SETTLED: s before he may shoot from there; by then every phone has seen him and said whether something hides him. STILL: s he stands still before
 *  he goes from inside somebody's picture: what that phone says of him is up to 0.4 s old, and with one more step he might be seen. */
const GONE = 2.5, SETTLED = 0.8, STILL = 0.45;
function settle(dt, now) {
  if (sim() || !api.posts || !api.posts.any()) return; const z = zoneNow();
  for (const p of H.players.values()) {
    const a = p.ai, c = p.bot && p.alive && !p.away && !p.perk && a && a.live && a.foes ? a.rc : null; if (!c) continue; let man = null, seen = false, near = Infinity;
    for (const q of a.foes) { if (q.bot || q.away || !q.alive || !finite(q)) continue; const d = dist2(p.x, p.z, q.x, q.z); if (d < near) { near = d; man = q; } if (!seen) seen = api.posts.reaches(p, q); }
    c.gone = seen || !postsOf(man) ? 0 : c.gone + dt; const to = c.to && !c.met ? H.players.get(c.to) : null; if (to ? !postsOf(to) || now - c.intoAt < 0.2 : c.gone < GONE || (z && holdsZone(p, a, z))) { c.still = -99; continue; } if (now - c.putAt < AGAIN || api.posts.watched(p)) { c.still = -99; continue; }
    if (api.posts.faced(p)) { if (now - c.still > 1) c.still = now; if (now - c.still < STILL) continue; } c.still = -99; c.putAt = now;
    for (const q of to ? [to] : api.posts.needy(p)) { const s = postsOf(q) && api.posts.place(p, q, false, to ? api.posts.shared(q, p.team) : null); if (!s) continue; api.set(p, s.x, s.z, q); spawn(p, a, now); a.armAt = now + SETTLED; c.to = q.id; c.met = false; c.till = now + RC.trip; c.gone = 0; break; }
  }
}
/** How far out the places of this person are on this side of him: a bot fights no farther than a little past them, and there may be a wall. */
const PAST = 0.35, ABOUT = 35;
function outTo(p, hub, P) { const me = bearing(hub.x, hub.z, p.x, p.z); let least = Infinity, r = 0, most = 0; for (const s of P) { const off = Math.abs(angDiff(bearing(hub.x, hub.z, s.x, s.z), me)), d = dist2(hub.x, hub.z, s.x, s.z); if (off < least) { least = off; r = d; } if (off < ABOUT) most = Math.max(most, d); } return Math.max(r, most); }

function decideAr(p, a, foes, now) {
  const z = zoneNow();
  if (z && !a.rc.to && holdsZone(p, a, z)) return zoneStep(p, a, z, now);
  if (room() && realStep(p, a, foes, now)) return;
  const drop = a.rc.to ? null : wantedDrop(p, a);
  if (drop) return dropStep(p, a, drop, now);
  orbitStep(p, a, foes, now);
}

/** Is the drone at, or on its way into, the spot where its own grenade, flash or strike is about to go off? */
function nearBlast(p, a) {
  return dist2(p.x, p.z, a.fearX, a.fearZ) < a.fearR + 2 || (!!a.goal && dist2(a.goal.x, a.goal.z, a.fearX, a.fearZ) < a.fearR);
}

/** Stay out of that circle until it has gone off, pacing along its edge; whatever it was doing goes on afterwards. */
function waitOut(p, a, now) {
  enter(a, 'clear');
  if (a.goalKey !== 'clear') {
    const back = Math.atan2(p.z - a.fearZ, p.x - a.fearX);
    let g = null;
    for (let i = 0; i < 6 && !g; i++) {
      const ang = back + rr(-0.7, 0.7), r = a.fearR + rr(1, 4.5), x = a.fearX + Math.cos(ang) * r, z = a.fearZ + Math.sin(ang) * r;
      if (free(x, z) && dist2(x, z, p.x, p.z) > 1.5) g = { x, z };
    }
    if (!g) g = Arena.collide(H.world, p.x + Math.cos(back) * 4, p.z + Math.sin(back) * 4, 0.5);
    setGoal(a, g.x, g.z, 'clear', now);
  }
  if (follow(p, a, run(p, a))) dropGoal(a);
  a.lookYaw = bearing(p.x, p.z, a.fearX, a.fearZ); a.lookPitch = 0;
}

function decide(p, a, foes, blind, now) {
  if (a.state === 'escape') {
    if (now < a.escapeUntil && !follow(p, a, run(p, a))) { a.lookYaw = heading(p, a); a.lookPitch = 0; return; }
    dropGoal(a); enter(a, 'patrol');
  }
  if (blind) stagger(p, a, now);
  else if (now < a.fearUntil && (a.state === 'clear' || nearBlast(p, a))) waitOut(p, a, now);
  else if (sim()) decideSim(p, a, foes, now);
  else decideAr(p, a, foes, now);
}

// ---------- aiming and shooting ----------

/** Swing the muzzle towards the foe in view (with an error that shrinks as the aim settles) or the look direction. */
function aim(p, a, dt, now) {
  let yaw = a.lookYaw, pitch = a.lookPitch;
  const f = a.visible ? H.players.get(a.target) : null;
  if (f) {
    if (now >= a.readyAt) a.settle = Math.min(1, a.settle + dt / a.tr.settle);
    if (now >= a.wobAt) {
      const amp = a.lvl.aimErr * (0.3 + 1.1 * (1 - a.settle));
      a.wobY = gauss() * amp; a.wobP = gauss() * amp * 0.4; a.wobAt = now + rr(0.2, 0.45);
    }
    a.errY = damp(a.errY, a.wobY, 6, dt); a.errP = damp(a.errP, a.wobP, 6, dt);
    yaw = bearing(p.x, p.z, f.x, f.z) + a.errY;
    pitch = Math.atan2(1.15 - EYE, Math.max(0.5, dist2(p.x, p.z, f.x, f.z))) / DEG + a.errP;
  }
  const step = a.tr.turn * dt, s = 1 - Math.exp(-dt * a.tr.turnK);
  p.yaw = wrap360(p.yaw + clamp(angDiff(yaw, p.yaw) * s, -step, step));
  p.pitch = clamp(p.pitch + clamp((pitch - p.pitch) * s, -step, step), -80, 80);
}

function aimAtPoint(p, x, y, z) {
  const dx = x - p.x, dz = z - p.z;
  shot.yaw = wrap360(Math.atan2(dx, -dz) / DEG); shot.pitch = clamp(Math.atan2(y - EYE, Math.hypot(dx, dz)) / DEG, -80, 80);
}
/** A shot that connects passes through the claimed hit volume. */
function onTarget(p, f, zone, ux, uz) {
  const head = zone === 'head', side = (rnd() * 2 - 1) * (head ? HEAD_R * 0.5 : BODY_R * 0.6);
  aimAtPoint(p, f.x - uz * side, head ? HEAD_Y + (rnd() - 0.5) * HEAD_R : rr(0.5, 1.3), f.z + ux * side);
}
/** A miss goes visibly wide — past the side the muzzle is drifting to, or over the head — never through the body. */
function offTarget(a, d, to) {
  const wide = a.lvl.aimErr * (0.6 + 0.8 * (1 - a.settle));
  if (d > 1.5 && rnd() < 0.2) {
    shot.yaw = wrap360(to + gauss() * Math.min(wide, Math.atan2(0.3, d) / DEG));
    shot.pitch = Math.min(80, Math.atan2(HEAD_Y + HEAD_R + 0.15 - EYE, d) / DEG + Math.abs(gauss()) * wide * 0.5);
    return;
  }
  const clear = Math.asin(Math.min(1, (BODY_R + 0.12) / d)) / DEG;        // half the angle the body fills, and a bit
  shot.yaw = wrap360(to + (a.errY >= 0 ? 1 : -1) * (clear + Math.abs(gauss()) * wide));
  shot.pitch = d < 0.6 ? 0 : Math.atan2(rr(0.4, 1.8) - EYE, d) / DEG;
}

/** Other drones firing at the same target right now. */
function crowd(p, f, now) {
  let n = 0;
  for (const q of H.players.values()) if (q !== p && q.bot && q.ai && q.ai.target === f.id && now - q.ai.shotAt < 0.7) n++;
  return n;
}

/** Compare what a pellet hit really cost the victim with what the pattern promised. */
function learn(w, f, before, d, zone) {
  const lost = before - vitality(f);
  if (!f.alive || lost <= 0) return;
  const one = botDmg(w) * falloffMul(d, w.falloff, w.range) * (zone === 'head' ? botHead(w) : 1);
  trust[w.id] = clamp(lerp(trust[w.id], lost / (one * pelletsAt(w, d)), 0.25), 0.1, 1.5);
}

/** The host turned a trigger pull down (it owns cadence and ammunition): try again next tick, and when it keeps
 *  saying no its magazine must be empty — reload along with it. */
function turnedDown(a, w) {
  a.nextShot = 0;
  if (++a.duds < 3) return;
  a.duds = 0; a.ammo[w.id] = 0; a.burst = 0;
}

function burstSize(a, w) {
  const n = (a.lvl.burst[0] + Math.floor(rnd() * (a.lvl.burst[1] - a.lvl.burst[0] + 1))) * (sim() ? 1 : a.ez.burst);
  const shots = Math.max(1, Math.round(n * Math.min(2.2, 0.15 / w.gap) * styleOf(w)[0]));        // same burst duration whatever the fire rate
  return w.burst ? Math.max(1, Math.round(n * 0.15 / w.gap)) * w.burst : shots;                  // a burst blaster only fires whole ones
}

/** Somebody who cannot have him in the picture is warned before anything hits: for WARN seconds from the first shot out there every one goes past him, long enough to hear it, see its tracer and turn.
 *  Then they count, and the edge that glows says where from. The same with a scope up as without; only the picture is the scope's: LENS is half the width of what a phone's camera shows. */
const SIDE = 42, LENS = Math.tan(33 * DEG), WARN = 1.2, AGO = 3;
const sideOf = (f) => (f.ads ? Math.min(SIDE, Math.atan(LENS / zoomAt(WEAPONS[f.w], f.step)) / DEG) : SIDE);
function unwarned(p, a, f, now) {
  if (f.bot || !duel(a)) return false;
  const t = a.told, out = Math.abs(angDiff(bearing(f.x, f.z, p.x, p.z), f.yaw || 0)) > sideOf(f);
  if (!out) { t.id = f.id; t.at = -99; t.seen = now; return false; }
  if (t.id !== f.id || (now - t.seen > AGO && t.at < 0)) { t.id = f.id; t.at = now; }      // not in his picture for a while: this is the first he hears of him
  else if (t.at < 0) return false;
  if (now - a.shotAt > AGO) t.at = now;
  return now - t.at < WARN;
}

/** One trigger pull: decide hit or miss, tell the host, keep the books. */
function pull(p, a, f, w, d, to, now) {
  const t = tracks.get(f.id), ux = (f.x - p.x) / d, uz = (f.z - p.z) / d;
  const drift = t ? Math.min(Math.abs(t.vz * ux - t.vx * uz) + 0.25 * Math.abs(t.vx * ux + t.vz * uz), t.speed) : 0;
  const early = unwarned(p, a, f, now), hit = rnd() < hitChance(a.lvl, a.tr, w, d, drift, a.speed, a.settle, crowd(p, f, now), !sim(), a.ez) && !early;
  let claim = null;
  if (hit) {
    claim = { id: f.id, zone: rnd() < a.tr.head * (w.pellets > 1 ? 0.5 : 1) ? 'head' : 'body' };
    onTarget(p, f, claim.zone, ux, uz);
  } else offTarget(a, d, to);
  const before = vitality(f);
  if (api.fire(p, { w: w.id, yaw: shot.yaw, pitch: shot.pitch, hit: claim }) === false) { turnedDown(a, w); return; }
  if (claim && w.pellets > 1) learn(w, f, before, d, claim.zone);
  a.ammo[w.id]--; a.burst--; a.shotAt = now; a.duds = 0;
  // sustained automatic fire keeps to a grid of w.gap, so the average cadence is exact however the ticks fall
  if (w.burst) a.nextShot = a.burst % w.burst ? now + w.burstGap : now + (w.gap - (w.burst - 1) * w.burstGap) * rr(1.05, 1.3);
  else a.nextShot = w.auto ? (now - a.nextShot < tickLen ? a.nextShot : now) + w.gap : now + w.gap * rr(1.05, 1.3);
  if (a.burst <= 0) a.restUntil = now + span(a.lvl.rest) * (a.boss ? 1 : styleOf(w)[1]) * (sim() ? 1 : a.ez.rest);
  if (hit) a.wobY *= 0.4;                                                // the muzzle follows the shot
  else { a.wobY = clamp(angDiff(shot.yaw, to), -a.lvl.aimErr * 2, a.lvl.aimErr * 2); a.wobAt = now + 0.25; }
}

function shoot(p, a, now) {
  const w = WEAPONS[p.w];
  if (!w || !a.visible || a.reload || now < a.readyAt || now < a.armAt || now < a.nextShot) return;
  const f = H.players.get(a.target);
  if (!f || !f.alive) return;
  if (!sim() && duel(a) && now < a.holdUntil && guarded(p, now) && now - a.hurtAt > 1) return;      // he has just come back: first out of the way, then the first shot, which ends his guard
  if (guarded(f, now)) { a.readyAt = Math.max(a.readyAt, now + Math.max(duel(a) ? REACT : 0, a.lvl.react * 0.5)); return; }   // fresh spawn: wait it out
  if (a.burst <= 0 && now < a.restUntil) return;
  const d = Math.max(0.05, dist2(p.x, p.z, f.x, f.z)), to = bearing(p.x, p.z, f.x, f.z);
  if (d > w.range * 0.97 || Math.abs(angDiff(to, p.yaw)) > 4 + a.lvl.aimErr * 1.6) return;       // out of reach or still swinging on
  if (!api.canSee(p, f)) return;                                         // one of us stepped out of sight this tick
  if (a.burst <= 0) a.burst = burstSize(a, w);
  pull(p, a, f, w, d, to, now);
}

// ---------- weapon upkeep ----------

/** The magazine is full one tick after the reload time: hosts refill after the drones have had their turn. */
function beginReload(p, a, w, now) { a.reload = w.id; a.reloadAt = now + w.reload + tickLen - 1e-6; a.burst = 0; api.reload(p); }

function swapTo(p, a, id, now) {
  a.swapAt = now;
  api.swap(p, id);
  if (p.w !== id) return;                                                // the host said no
  a.armAt = now + WEAPONS[id].draw + 0.1; a.reload = null; a.burst = 0; a.nextShot = 0; a.settle *= 0.5;
}

function otherSlot(p) {
  for (const id of Array.isArray(p.slots) ? p.slots : NONE) if (id !== p.w && WEAPONS[id] && !WEAPONS[id].melee) return id;
  return null;
}

/** Track the magazines, reload when empty (or top up in a quiet moment — the holstered blaster too) and carry the
 *  weapon that suits the range. */
function arm(p, a, now) {
  const id = p.w, w = WEAPONS[id];
  if (!w) return;
  if (a.ammo[id] === undefined) a.ammo[id] = w.mag;
  if (a.reload && a.reload !== id) a.reload = null;
  if (a.reload) { if (now >= a.reloadAt) { a.ammo[id] = w.mag; a.reload = null; } return; }
  const other = otherSlot(p), m = a.target ? a.mem.get(a.target) : null, d = m ? dist2(p.x, p.z, m.x, m.z) : 18;
  if (other && a.ammo[other] === undefined) a.ammo[other] = WEAPONS[other].mag;
  const hands = other && now >= a.armAt && now - a.swapAt > 1;            // free to change blasters
  if (a.ammo[id] <= 0) {
    const rel = hands ? weaponScore(a, other, d) / (weaponScore(a, id, d) || 1e-6) : 0;
    // drawing a loaded blaster beats reloading under fire; with both empty, reload the one that suits the range
    if (a.ammo[other] > 0 ? a.visible && a.lvl.id > 1 && rel > 0.5 : rel > 1.25) swapTo(p, a, other, now);
    else beginReload(p, a, w, now);
    return;
  }
  if (a.burst > 0 && now - a.shotAt < 0.6) return;                        // in the middle of a burst
  const quiet = !a.visible && now - a.shotAt > 1.5;
  if (quiet && a.ammo[id] < w.mag * 0.45) { beginReload(p, a, w, now); return; }
  if (!hands) return;
  if (quiet && a.ammo[other] < WEAPONS[other].mag * 0.45) { swapTo(p, a, other, now); return; }
  if (now - a.swapAt > 3 && a.ammo[other] > 0 && weaponScore(a, other, d) > weaponScore(a, id, d) * 1.25) swapTo(p, a, other, now);
}

// ---------- gadgets ----------

const busy = (key, now) => now < (booms.get(key) || 0);

/** Ask the host for a gadget; the next one comes sooner the keener the level. Explosives note who they were sent
 *  at, so no player is carpeted by a whole team, and the drone remembers where its own one lands (see waitOut). */
function spend(p, a, g, x, z, yaw, pitch, now, key) {
  const G = GADGETS[g], ok = !!api.use(p, g, { x, z, yaw, pitch });
  a.gadgetAt = now + (ok ? rr(5, 9) / a.lvl.gadgets : 2);
  if (!ok || !G.radius) return ok;
  if (key) booms.set(key, now + (key === 'zone' ? ZONE_GAP : BOOM_GAP));
  for (const m of a.mem.values()) if (dist2(m.x, m.z, x, z) < G.radius) booms.set(m.id, now + BOOM_GAP);
  if (G.aim !== 'spot') return true;
  a.fearX = x; a.fearZ = z; a.fearR = G.radius * (G.blasts ? 1.1 : 1) + 1.5;                        // a strike scatters its blasts
  a.fearUntil = now + (G.warn ? G.warn + G.spreadT : G.flight + G.fuse) + 0.2;
  return true;
}

/** Remembered foes seen in the last few seconds within r of a point. */
function knownNear(a, x, z, r, now) {
  let n = 0;
  for (const m of a.mem.values()) if (now - m.seenAt < 4 && dist2(m.x, m.z, x, z) < r) n++;
  return n;
}
/** A recently seen foe with company: at least `need` foes within r of it. */
function knot(a, r, now, need) {
  for (const m of a.mem.values()) if (now - m.seenAt < 2.5 && knownNear(a, m.x, m.z, r, now) >= need) return m;
  return null;
}
/** A recently seen foe that has not left its spot for `secs`. */
function camper(a, now, secs) {
  for (const m of a.mem.values()) { const t = tracks.get(m.id); if (t && now - m.seenAt < 2.5 && now - t.since > secs) return m; }
  return null;
}
/** The foe that just ducked out of sight. */
function hidden(a, now) {
  const m = a.target && !a.visible ? a.mem.get(a.target) : null;
  return m && now - m.seenAt > 0.4 && now - m.seenAt < 2.5 ? m : null;
}
/** In reach, in the play area, clear of me and of my friends. */
function safeSpot(p, foes, x, z, range, clear) {
  const d = dist2(p.x, p.z, x, z);
  if (d > range - 0.5 || d < clear || !inPlay(x, z)) return false;
  for (const q of H.players.values()) if (q !== p && q.alive && !q.perk && finite(q) && !foes.includes(q) && dist2(q.x, q.z, x, z) < clear) return false;
  return true;
}

/** A bubble when it is being focused (a lot of damage in a moment, or hit while already low): one roll per fight. */
function tryShield(p, a, keen, now) {
  const k = (p.hpMax || RULES.hp) / RULES.hp;                            // a Last Stand drone has more to lose
  if (now < a.shieldAt || p.shield > 0 || now - a.hurtAt > 0.7 || (a.hurtSum < 22 * k && p.hp > 55 * k)) return false;
  const ok = rnd() < keen * 0.5 && spend(p, a, 'shield', p.x, p.z, p.yaw, p.pitch, now);
  a.shieldAt = now + (ok ? rr(30, 45) : 8);
  return ok;
}

/** An airstrike on a zone held by foes, on a knot of three, or on someone dug in for a long time. */
function tryStrike(p, a, foes, keen, now) {
  const g = GADGETS.strike, z = zoneNow();
  const held = z && z.owner && z.owner !== p.team && knownNear(a, z.x, z.z, (z.r || 5) + 1.5, now) > 0;
  const spot = held ? z : knot(a, g.radius * 0.6, now, 3) || camper(a, now, 6), key = held ? 'zone' : spot && spot.id;
  if (!spot || busy(key, now) || !safeSpot(p, foes, spot.x, spot.z, g.range, g.radius + 3)) return false;
  return rnd() < keen * 0.6 && spend(p, a, 'strike', spot.x, spot.z, bearing(p.x, p.z, spot.x, spot.z), 0, now, key);
}

/** A turret to guard the zone its team holds, or a supply drop it is waiting for. */
function tryTurret(p, a, keen, now) {
  const g = GADGETS.turret, z = zoneNow();
  let post = z && (z.owner === p.team || z.cap === p.team) && dist2(p.x, p.z, z.x, z.z) < (z.r || 5) + 2 ? z : null;
  if (!post && a.state === 'objective') for (const d of (H.ents && H.ents.drops) || NONE) if (d.id === a.goalKey && d.state !== 'ground') post = d;
  if (!post) return false;
  for (const t of (H.ents && H.ents.turrets) || NONE) if ((t.owner === p.id || (t.team && t.team === p.team)) && dist2(t.x, t.z, post.x, post.z) < 12) return false;
  const s = around(p.x, p.z, 2, 5), far = dist2(p.x, p.z, s.x, s.z);
  if (far < 1.5 || far > g.range - 0.5 || Arena.blocked(H.world, s.x, s.z, 0.7) || !inPlay(s.x, s.z)) return false;
  return rnd() < keen * 0.5 && spend(p, a, 'turret', s.x, s.z, bearing(p.x, p.z, s.x, s.z), 0, now);
}

/** A rocket at a foe that holds still: at its feet (led a little), or at its chest over low cover. */
function tryRocket(p, a, foes, keen, now) {
  const g = GADGETS.rocket, f = a.visible && now >= a.readyAt ? H.players.get(a.target) : null, t = f ? tracks.get(f.id) : null;
  if (!f || !t || t.speed > 1.5 || guarded(f, now) || busy(f.id, now)) return false;
  const lead = dist2(p.x, p.z, f.x, f.z) / g.speed, x = f.x + t.vx * lead, z = f.z + t.vz * lead, d = dist2(p.x, p.z, x, z);
  if (d < 12 || d > 45 || !safeSpot(p, foes, x, z, g.range, g.radius + 3) || rnd() >= keen * 0.25) return false;
  const y = Arena.los(H.world, p.x, EYE, p.z, x, 0.3, z) ? 0.3 : 1.1;
  const yaw = wrap360(bearing(p.x, p.z, x, z) + gauss() * a.lvl.aimErr * 0.3);
  return spend(p, a, 'rocket', x, z, yaw, Math.atan2(y - EYE, d) / DEG, now, f.id);
}

/** A grenade on foes bunched together or on a camper; now and then after the one that just ducked out of sight. */
function tryNade(p, a, foes, keen, now) {
  const g = GADGETS.nade, sure = knot(a, g.radius * 0.7, now, 2) || camper(a, now, CAMP_T), m = sure || hidden(a, now);
  if (!m || busy(m.id, now) || !safeSpot(p, foes, m.x, m.z, g.range, g.radius + 2)) return false;
  return rnd() < keen * (sure ? 0.5 : 0.15) && spend(p, a, 'nade', m.x, m.z, bearing(p.x, p.z, m.x, m.z), 20, now, m.id);
}

/** A flash round the corner a foe just vanished behind, then push in. */
function tryFlash(p, a, foes, keen, now) {
  const g = GADGETS.flash, m = hidden(a, now);
  if (!m || busy(m.id, now) || !safeSpot(p, foes, m.x, m.z, g.range, g.radius + 1.5)) return false;
  if (!(rnd() < keen * 0.4 && spend(p, a, 'flash', m.x, m.z, bearing(p.x, p.z, m.x, m.z), 15, now, m.id))) return false;
  a.standUntil = now + 0.9;
  return true;
}

/** Twice a second, look for an opening for a gadget the drone can afford. Rookies (weight 0) never use any; half
 *  the others are savers, who spend on a shield, rocket, grenade or flash only what they hold above the price of
 *  an airstrike. In the real world drones only ever shield themselves: nobody on foot can get out of a blast, or
 *  out of a turret's sight, the way a thumbstick can. */
function gadgets(p, a, foes, now) {
  if (now < a.gadgetAt) return;
  a.gadgetAt = now + 0.5;
  const e = p.energy || 0, loose = a.saver ? e - GADGETS.strike.cost : e, keen = a.lvl.gadgets;
  if (loose >= GADGETS.shield.cost && tryShield(p, a, keen, now)) return;
  if (!sim()) return;
  if (e >= GADGETS.turret.cost && tryTurret(p, a, keen, now)) return;
  if (e >= GADGETS.strike.cost && tryStrike(p, a, foes, keen, now)) return;
  if (loose >= GADGETS.rocket.cost && tryRocket(p, a, foes, keen, now)) return;
  if (loose >= GADGETS.nade.cost && tryNade(p, a, foes, keen, now)) return;
  if (loose >= GADGETS.flash.cost) tryFlash(p, a, foes, keen, now);
}

// ---------- one tick: every drone looks at the same world first, then they all act ----------

function sense(p, now) {
  let a = p.ai;
  if (!a || a.epoch !== epoch || a.id !== levelOf(p) || a.boss !== !!p.boss) a = p.ai = makeAi(p);
  fit(p, a);
  if (!p.alive) { a.live = false; return; }
  if (p.away) return;                                                    // outside a real room that is full (doors)
  if (!a.live || !finite(p) || dist2(p.x, p.z, a.px, a.pz) > TELEPORT) spawn(p, a, now);
  const foes = api.foes(p) || NONE;
  a.foes = foes.some(isPerk) ? foes.filter(noPerk) : foes;               // never a foe, whatever the host says
  a.blind = (p.blindUntil || 0) > now;
  feel(p, a, a.foes, now);
  if (a.blind) { a.mem.clear(); a.target = null; a.visible = false; a.burst = 0; }
  else { perceive(p, a, a.foes, now); choose(p, a, now); }
}

function act(p, dt, now) {
  const a = p.ai;
  if (!a.live || !p.alive || p.away) return;                                       // down, or tagged earlier in this very tick
  want.vx = 0; want.vz = 0; const R = REAL(); a.rc.side = R ? R.plan.side(p.x, p.z) : 0; a.rc.blind = Math.max(0, a.rc.blind + (a.rc.side ? (IN.here === 1 ? LONE : 1) * dt : -dt / 3));      // whatever he does there, and to and fro at the edge does not help: orbitStep, doors
  decide(p, a, a.foes, a.blind, now);
  move(p, a, dt, now);
  aim(p, a, dt, now);
  if (a.blind) return;
  arm(p, a, now);
  shoot(p, a, now);
  if (a.lvl.gadgets > 0) gadgets(p, a, a.foes, now);
}

/** Forget everything (new match): every drone starts with a fresh mind on its next tick. */
function reset() { epoch++; frame = 0; tracks.clear(); booms.clear(); lone.clear(); visitAt = 0; forgetTrust(); IN.here = IN.free = IN.look = 0; IN.seats = Infinity; IN.out = false; }

function init(ctx, hostApi) { api = hostApi; reset(); }

/** Attach AI state to a bot player record (tick() also adopts any bot record it meets without one). */
function create(p) { H = api ? api.H : null; if (p && !p.perk) p.ai = makeAi(p); }

function remove(p) { if (!p) return; p.ai = null; tracks.delete(p.id); booms.delete(p.id); }

function tick(dt, now) {
  H = api ? api.H : null;
  if (!H || !H.players || !H.set || (H.phase && H.phase !== 'play')) return;
  if (!(dt > 0)) dt = 1 / TICK_HZ;
  frame++; searches = SEARCHES; tickLen = dt;
  if (!sim()) { readSpace(); const R = room(); if (R && R.plan) { arRoom = Math.max(arRoom, nearest()); R.plan.tick(LOOKED, nearest(), arLook); } }
  trackPlayers(dt, now);
  for (const p of H.players.values()) if (p.bot && !p.perk) sense(p, now);        // an upgrade target has no mind
  visits(now); settle(dt, now);
  for (const p of H.players.values()) if (p.bot && p.ai && !p.perk) act(p, dt, now);
  if (!sim()) { stepOut(dt); doors(now); }
}

/** Hit chance of one trigger pull (the same function the drones use). opts: {drift, own, settle, crowd, ar}. */
function odds(level, weaponId, d, opts = {}) {
  const { drift = 0, own = 0, settle = 1, crowd: others = 0, ar = false } = opts;
  return hitChance(BOT_LEVELS[level], TRAITS[level], WEAPONS[weaponId], d, drift, own, settle, others, ar);
}

export const Bots = { init, create, remove, tick, reset, seat, _odds: odds, _row: skillRow, _one: AR_ONE, _warn: WARN };
