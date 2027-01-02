// Prism Tag v2 — authoritative match rules (SPEC 6.2, 7, 8). Pure logic: no DOM, no three.js, runs under node --test.
// The host owns health, score, energy, gadgets, drops, objectives and the clock. Every client (the host's own one
// included, through the Net loopback) sends poses and hit claims; what they see comes back as one snap + one ev a tick.
// Real things (src/room): the phone of the host answers for the host only (eyes, room), a guest's phone says which bots it cannot see (onHidden)
// and three places a second where one would be in his reach; with friends in the match the bots go by these (posts.js).
import { VERSION, TICK_HZ, NET, EYE, HEAD_Y, RULES, WEAPONS, GUN_IDS, BLADE, ZONES, SHIELD_PEN, zoneMul, botDmg, botHead, WAVE_HP, BODY_R, DEFAULT_SLOTS, GADGETS, MODES, MODE_IDS, BOT_NAMES, STREAKS, DROPS, SKINS, BEAM_IDS,
  BOOSTS, SPACE_IDS, gunAt, livesOf, oneLife, noHeal, spaceOf, startSeconds, PHONE_HOLD, PHONE_WAIT, LINE_KEEP, FIX_WAIT, isOldName, readyName, BOSS_EVERY, FIRST_WAVE, BOSSES, bossOf, PERKS, PERK_IDS, PICK_S, CHANCE, AT_SPOT } from '../core/const.js';
import { MAX_ARMED, tagWorth } from '../core/economy.js';
import * as RealArena from '../core/arena.js';
import { makePosts } from './posts.js';
import * as U from '../core/util.js';
import { AGE, KEEP, STOOD, TELL, cleanLook } from '../core/told.js';
import { newForm, onTag, onDown, onRound, offOf, formKey } from '../core/form.js';

const STEP = 1 / TICK_HZ;
const SLEEP_GAP = 3;                      // a longer gap between updates means this device slept: forgive it (v1)
const STALL_GAP = 0.25;                   // alone, the most one countdown frame counts: what the page's own clocks count for it (main.js)
const AWAY_AFTER = 15, DROP_AFTER = 75;   // seconds of silence before a guest is away / dropped (v1)
const FIX_FRESH = 45;                     // a lobby fix this recent lets a real-world match start (v1 needFix)
const FIX_LIVE = 12;                      // a fix this recent is trusted for range checks (v1 fresh)
const LEFT_GRACE = 20;                    // an empty side has this long to reconnect before the match ends ('left')
const HOST_STALL = 28, STALL_BLAME = 90;  // this page stood still that long (guests give the host up after 30 s): whoever goes in the next 90 s went because of it
const SEEN_SLACK = 0.15, LAST_WORD = 0.1;    // s: a picture may be older than a shooter's line and playback explain by · a last shot may be later than its line is long by
const LATE = 1.2;                          // s: an open shot may be claimed for this long (the picture it is judged by, and the way here)
const FIRE_SLACK = 0.35, SLOW_SLACK = 0.2; // s of bunched packets the fire-rate bucket forgives: fast blasters / a gap of FIRE_SLACK s and more
const HOLD_S = 1.5, HOLD_R = 3;           // after the host places a player, poses from before the teleport are ignored
const TWIN_S = 1.2;                       // a record heard from this recently is not taken over by another connection
const SPEED_SLACK = 1.3, STEP_SLACK = 1.5;
const LOBBY_EVERY = 1.5;                  // lobby refresh / end-screen keepalive (guests resend hello after 4 s of silence)
const CAPTURE_S = 4, WAVE_GAP = 8;
const DROP_ETA = 6, DROP_REACH = 2, DROP_LIFE = 75, DROP_MAX = 3;
const ROCKET_PROX = 1.4, SELF_BLAST = 0.5, STRIKE_BLAST = 0.7, STRIKE_SCATTER = 0.4;
const TURRET_TURN = 240, TURRET_LOCK = 0.45, TURRET_ARM = 1, TURRET_R = 0.5, TURRET_Y = 0.7;
const GADGET_GAP = 0.35, TELL_GAP = 0.25, MED_SHIELD_S = 20, CORPSE_S = 3;
const CHEST_Y = 1.1, BLAST_Y = 0.5, LIE_MOST = 2.2;
const HIT_Y = { head: HEAD_Y, body: CHEST_Y, belly: 0.8, legs: 0.35 };
const BLADE_REACH = 1.15, BLADE_BACK = 70, BLADE_CONE = 60;   // share of its range the blade is given · degrees: a swing this close to the way they face comes from behind · how far off the middle it may land
const OVER_MUL = DROPS.overcharge.mul;
const BOSS_TOUGH = 2.5;                   // how much gear counts against a boss: its health (BOSSES) was raised by this much with the armoury
const BOSS_MORE = 0.35, BOSS_AGAIN = 0.25, BOSS_CALL = 2;   // boss health per extra human / per round past the list; escorts per call
const BOSS_SLOTS = ['pulse', 'volt'];
const PERK_NEXT = 3, PERK_ARM = 1, PERK_SIM_R = 6, PERK_FAN = 24;   // s to the next wave after a take · s before a target can be tagged · m · degrees
const PTS = { tag: 100, assist: 50, zone: 10, wave: 100 };
const SET_KEYS = ['mode', 'mins', 'world', 'botCount', 'botLevel', 'hit', 'space', 'fair', 'lives', 'free'];

/** The geometry in use: core/arena.js, or ctx.Arena when the caller hands one in (tests stand blockers on the open range). */
let Arena = RealArena;
let ctx = null, gen = U.makeRng(1), events = [], M = freshMatch();
let lastWall = null, acc = 0, stepN = 0, lobbyAt = 0, placeAt = 0, botSeq = 0, turretSeq = 0, dropSeq = 0, botErr = null;
let matchN = 0;                           // matches started in this session: phase and end messages carry it
let forms = {};                           // how far off the skill picked the bots start: what the last matches alone came to, by formKey (form.js)
let skipTo = 0;                           // test hook (skipToWave): the number of the next wave that starts
let soonAt = 0;                           // the word of a shot may leave again from then on (tellSoon)

/** Host state. One object for the whole session (the drone AI keeps a live reference through api.H). */
const H = {
  players: new Map(),                     // id -> player record (humans and drones)
  set: defaultSet(), world: 'sim', phase: 'lobby', now: 0,
  centre: { x: 0, z: 0 },                 // real-world play centre in arena metres (the match origin)
  origin: null,                           // {lat, lon} of the arena origin in a real-world match
  ents: { turrets: [], drops: [], zone: null, wave: null },
  space: null,                            // the play space as real cover sees it (Bots, readSpace); null: as it was picked
  rng: () => gen(),                       // stable function; reseeded on open()
  score: { 1: 0, 2: 0 },
  fx: [],                                 // grenades, rockets and strike blasts in flight
  gone: new Map(),                        // pid -> record of a player who dropped mid-match (results, rejoin)
  byPid: new Map(),                       // pid -> current connection id
  wear: new Map(),                        // id -> the numbers of what they wear, as a roll call said (onWear); gone with the lobby
  idOf: new Map(),                        // pid -> the last connection id, also of who has gone: whoever comes back wears the same (sameWear)
  playAt: 0, endsAt: 0, result: null,
  form: null,                             // alone against bots: how good they are right now (src/core/form.js), else null
};

function defaultSet() { return { mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', space: 'yard', fair: false, lives: 0 }; }
function freshMatch() {
  return { firstTag: false, leader: null, oneMin: false, tenSec: false, dropAt: 0, queue: [], spawnAt: 0, waves: 0, bosses: 0, ending: null, leftAt: 0, held: 0, holdAt: 0, holdFor: '',
    t0: 0, contest: false, stallAt: -1e9, smoke: [], worth: 0, tags: 0 };
}

const r1 = (v) => Math.round(v * 10) / 10 + 0;          // "+ 0": never -0 on the wire
const r2 = (v) => Math.round(v * 100) / 100 + 0, r3 = (v) => Math.round(v * 1000) / 1000;
const r4 = (v) => Math.round(v * 10000) / 10000 + 0;
const P3 = (x, y, z) => [r2(x), r2(y), r2(z)];
const D3 = (d) => [r4(d[0]), r4(d[1]), r4(d[2])];
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const okPos = (la, lo) => Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180;
const ms = (t) => Math.round(t * 1000) + 0;
const net = () => ctx.mods.Net;
/** The clock of the match between two steps, and on it the moment `t` of the page clock (msg.when, SPEC 6.1.2: when a
 *  message was sent). No moment given (my own client, an older version of the game): now. */
const hostNow = () => H.now + acc;
const hostTime = (t) => (Number.isFinite(t) && lastWall !== null ? Math.min(H.now + acc + t - lastWall, H.now + acc + STEP) : hostNow());
/** The real room the player stands in (src/room/room.js), for matches alone: what this phone sees may decide where bots stand. With friends it may not. */
const room = () => (H.world === 'ar' && alone() && ctx.mods.Room && (ctx.mods.Room.mapped === undefined ? ctx.mods.Room.ready : ctx.mods.Room.mapped) ? ctx.mods.Room : null), SPOT = [0, 0];
/** The same room as an eye: what stands between a bot and the player who holds this phone. With friends too, but only for himself: nobody else stands where he does. */
const eyes = () => (H.world === 'ar' && ctx.mods.Room && ctx.mods.Room.ready ? ctx.mods.Room : null);
/** Moves a spot out of real walls and furniture. */
function inRoom(at) { const R = room(); if (R && Number.isFinite(at.x) && Number.isFinite(at.z) && R.stand(at.x, at.z, SPOT)) { at.x = SPOT[0]; at.z = SPOT[1]; } return at; }
/** How big it is here: what was picked, or less, when real cover sees that the walls are nearer (Bots says it every tick). */
const space = () => H.space || spaceOf(H.set);
const isSolo = () => (net().role || (ctx.G && ctx.G.role)) === 'solo';
/** Nobody here but the player of this phone: practice, or a match of his own no friend is in. A friend who is only away for a moment is here. Whatever the bots do for one player alone
 *  (SPEC 6.3.1) goes by this: his real room, the skill that follows him, how they move and warn, smoke, the wait for the look round. With a friend in the list all of it is off. */
function alone() { if (isSolo()) return true; let n = 0; for (const p of H.players.values()) if (!p.bot) n++; return n === 1; }
const selfId = () => net().id || 'host';
const mode = () => MODES[H.set.mode];
const inMatch = () => H.phase === 'countdown' || H.phase === 'play';
const everyone = () => [...H.players.values()];
const humans = () => everyone().filter((p) => !p.bot);
const seats = () => everyone().filter((p) => !p.wave).length;
const emit = (k, data) => { events.push({ k, ...data }); };

/** Announcer line. to: null = everyone, a player id, or 't1' / 't2'. Drones do not listen. */
function say(line, to = null) {
  const p = typeof to === 'string' ? H.players.get(to) : null;
  if (!p || !p.bot) emit('say', { line, to });
}
/** Call into the drone AI. A bug there must not freeze the match: the first error is rethrown at the end of update(). */
function botCall(fn, a, b) {
  const B = ctx.mods.Bots;
  try { if (B && typeof B[fn] === 'function') B[fn](a, b); } catch (err) { if (!botErr) botErr = err; }
}

/** Opposite sides? Same rule as core/state.js isFoe, on host records. An upgrade target is nobody's foe: only a
 *  person's blaster shot touches it (onFire). */
function isFoe(a, b) {
  if (!a || !b || a === b || a.perk || b.perk) return false;
  if (H.set.mode === 'horde') return !!a.bot !== !!b.bot;
  if (a.team && b.team) return a.team !== b.team;
  return true;
}
const foesOf = (p) => everyone().filter((q) => q.alive && !q.away && q.lostAt === null && isFoe(p, q));

// ---------- player records ----------
function matchFields() {
  return { hp: RULES.hp, alive: true, respawnAt: 0, guardUntil: 0, easyUntil: 0, shield: 0, shieldUntil: 0, overUntil: 0, blindUntil: 0,
    energy: RULES.energyStart, energyT: 0, k: 0, d: 0, a: 0, score: 0, obj: 0, streak: 0, best: 0, lives: 0, out: false, outAt: 0, hurtAt: -99,
    heads: 0, shots: 0, hits: 0, dmg: 0, tok: {}, tokAt: {}, open: [], swingAt: 0, nearAt: -9, ammo: {}, reloadUntil: 0, reloadW: null,
    swapUntil: 0, gadgetAt: 0, toldAt: { reload: -9, swap: -9 }, hurtBy: new Map(), lastKiller: null, removeAt: 0, hold: null,
    veil: null, veilAt: -99, see: null, seeAt: -99, stoodAt: -99, posts: null, shade: null, as: null, known: null, close: -99, struck: new Map(), hist: [], trail: [], poseAt: H.now, placedAt: -99, downAt: -99, ads: false, step: 1, pitch: 0, boosts: [], paid: false, armor: 0, inAt: 0, goneAt: 0, w0: 0, b0: 0 };
}
// ---------- loadout: upgrades and boosts (SPEC 12.4) ----------
/** The upgrade mark a player's blaster counts as right now: drones are always Mk I, and so is everyone in a fair match. */
function markOf(p, w) {
  const i = p.bot || H.set.fair ? -1 : p.slots.indexOf(w), m = i < 0 || !Array.isArray(p.mk) ? 1 : p.mk[i];
  return m === 2 || m === 3 ? m : 1;
}
/** A player's blaster numbers (damage, magazine, reload), upgrades included. Never read WEAPONS[id] for a player. */
const gun = (p, w) => gunAt(w, markOf(p, w));
/** In hand can be a slot's blaster or the blade, which everyone carries. */
const carries = (p, w) => p.slots.includes(w) || w === BLADE;
const has = (p, boost) => p.boosts.includes(boost);
const reloadTime = (p, w) => gun(p, w).reload * (has(p, 'hands') ? BOOSTS.hands.reload : 1);
/** A boost list from the wire: known ids, each once, at most MAX_ARMED. */
function cleanBoosts(list) {
  const out = [];
  if (Array.isArray(list)) for (const id of list) if (own(BOOSTS, id) && !out.includes(id) && out.length < MAX_ARMED) out.push(id);
  return out;
}
/** Armor boost: bonus shield on top of whatever else is up. It lasts until it is shot away (or the player goes down). */
function addArmor(p) {
  if (!has(p, 'armor') || !p.alive) return;
  p.shield += BOOSTS.armor.shield - p.armor; p.armor = BOOSTS.armor.shield;
}
/** {t:'boost', use} — the client's receipt: these boosts were used up on its profile for the match that is running.
 *  One receipt per player and match. Only what was armed in the hello counts, and in a fair match only boosts that do
 *  not touch the fight. Nothing is ever applied without a receipt. */
function onBoost(p, m) {
  if (!inMatch() || p.paid) return;
  p.paid = true;
  p.boosts = cleanBoosts(m.use).filter((id) => p.use.includes(id) && (!H.set.fair || BOOSTS[id].fair === true));
  addArmor(p);
}
function loadWeapons(p) { p.w = p.slots[0]; p.ammo = {}; for (const w of p.slots) p.ammo[w] = gun(p, w).mag; }
function newPlayer(id, over) {
  const p = { id, pid: null, name: 'Player', team: 0, bot: 0, host: false, level: 1, skin: 'stock', beam: 'stock', wave: false,
    slots: DEFAULT_SLOTS.slice(), mk: [1, 1], use: [], w: DEFAULT_SLOTS[0], x: 0, z: 0, yaw: 0, fix: null, fixAt: -99, acc: 99, cam: null, find: null, aim: null, cameAt: H.now,
    seen: H.now, away: false, lostAt: null, posAt: H.now, ai: null, ...matchFields(), ...over };
  loadWeapons(p);
  return p;
}
function resetForMatch(p) {
  Object.assign(p, matchFields()); if (p.bot) p.away = false;
  loadWeapons(p);
  p.lives = p.wave ? 0 : livesOf(H.set);
}
function cleanName(raw, id, pid) {
  const said = String(raw == null ? '' : raw).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 14).trim(), base = !said || isOldName(said) ? readyName(String(pid || id)) : said;      // an older page may still call itself "Player 9747"
  const taken = (s) => everyone().some((q) => q.id !== id && q.name.toLowerCase() === s.toLowerCase());
  if (!taken(base)) return base;
  for (let n = 2; n < 30; n++) { const s = base.slice(0, 12).trim() + ' ' + n; if (!taken(s)) return s; }
  return base;
}
/** The loadout a hello announces. Nobody can check what a player owns (there is no server), so this only makes it
 *  safe: two different known blasters, marks 1-3, a known finish and beam, at most two different known boosts. */
function profileOf(m) {
  const ok = Array.isArray(m.slots) && m.slots.length === 2 && m.slots.every((w) => GUN_IDS.includes(w)) && m.slots[0] !== m.slots[1];
  const mark = (v) => (v === 2 || v === 3 ? v : 1), mk = ok && Array.isArray(m.mk) ? m.mk : [];
  return { slots: ok ? m.slots.slice() : DEFAULT_SLOTS.slice(), mk: [mark(mk[0]), mark(mk[1])],
    skin: SKINS.some((s) => s.id === m.skin) ? m.skin : 'stock', beam: BEAM_IDS.includes(m.beam) ? m.beam : 'stock',
    use: cleanBoosts(m.use), level: U.clamp(Math.round(num(m.level, 1)), 1, 99) };
}
const teamSize = (t, skip) => everyone().filter((p) => p !== skip && !p.wave && p.team === t).length;
const smallerTeam = (skip) => (teamSize(1, skip) <= teamSize(2, skip) ? 1 : 2);
/** Teams follow the mode: 1/2 in team modes (existing choices kept), 0 otherwise. Last Stand has no lobby drones. */
function reTeam() {
  if (H.set.mode === 'horde') for (const p of everyone()) if (p.bot) removeBotRec(p);
  for (const p of everyone()) {
    if (!mode().teams) p.team = 0;
    else if (p.team !== 1 && p.team !== 2) p.team = smallerTeam(p);
  }
}

// ---------- drones ----------
function botName() {
  const used = new Set(everyone().map((p) => p.name));
  const free = BOT_NAMES.filter((n) => !used.has(n));
  if (free.length) return U.pick(H.rng, free);
  for (let n = 2; ; n++) { const s = BOT_NAMES[(botSeq + n) % BOT_NAMES.length] + ' ' + n; if (!used.has(s)) return s; }
}
/** What a drone brings: anything with a magazine, by its skill and by how far apart the fight is. First its favourite,
 *  then something of another family for the other distance. Rookies carry simple blasters and never a sniper. */
const ARMS = {                       // [least level, share close (a room), share at middle distance (a yard, the range), share far (a field)]
  pulse: [1, 3, 5, 5], volt: [1, 5, 3, 1], scatter: [1, 3, 2, 0.4], wasp: [1, 4, 3, 1.5], buzz: [1, 3, 1, 0], spark: [1, 2, 1, 0.5], cyclone: [1, 3, 2, 1],
  trident: [2, 1.5, 3, 4], forge: [2, 1.5, 3, 4], torrent: [2, 3, 1.5, 0], brute: [2, 1.5, 1.5, 1], hush: [2, 1.5, 1, 0.5], monsoon: [2, 0.7, 1, 1.5],
  meridian: [3, 0.3, 1.5, 3], cadence: [3, 0, 0.8, 2.5], skylark: [3, 0, 1, 2.5], longshot: [3, 0, 1, 2.5],
};
function drawArm(level, far, not) {
  const list = GUN_IDS.filter((id) => ARMS[id] && ARMS[id][0] <= level && ARMS[id][far] > 0 && !(not && WEAPONS[id].fam === WEAPONS[not].fam));
  let r = H.rng() * list.reduce((n, id) => n + ARMS[id][far], 0);
  for (const id of list) if ((r -= ARMS[id][far]) < 0) return id;
  return list[list.length - 1];
}
function botSlots(level) {
  const fight = H.set.world === 'ar' ? spaceOf(H.set).fight : 10, far = fight < 6 ? 1 : fight < 12 ? 2 : 3;
  const first = drawArm(level, far, null), reach = WEAPONS[first].falloff[0];
  return [first, drawArm(level, reach > 20 ? 1 : 2, first)];      // the second one is for the distance the first is not
}
function makeBot(level, team, wave) {
  const p = newPlayer('b' + (++botSeq), { name: botName(), bot: level, team, wave: !!wave, slots: botSlots(level) });
  H.players.set(p.id, p);
  botCall('create', p);
  return p;
}
function removeBotRec(p) {
  if (!p.perk) botCall('remove', p);      // an upgrade target was never handed to the AI
  H.players.delete(p.id);
  dropOwned(p.id);
}
const lobbyBots = () => everyone().filter((p) => p.bot && !p.wave);
function syncBotCount() { if (!isSolo()) H.set.botCount = lobbyBots().length; }

// ---------- options ----------
function applyOption(set, key, v) {
  if (key === 'mode') { if (!MODE_IDS.includes(v)) return false; set.mode = v; }
  else if (key === 'mins') { const n = Number(v); if (!(n > 0) || !Number.isFinite(n)) return false; set.mins = U.clamp(n, 0.25, 60); }
  else if (key === 'world') { if (v !== 'sim' && v !== 'ar') return false; set.world = v; }
  else if (key === 'botCount') { const n = Number(v); if (!Number.isFinite(n)) return false; set.botCount = U.clamp(Math.round(n), 0, RULES.maxPlayers - 1); }
  else if (key === 'botLevel') { const n = Number(v); if (!Number.isFinite(n)) return false; set.botLevel = U.clamp(Math.round(n), 1, 3); }
  else if (key === 'hit') { if (!['both', 'cam', 'gps'].includes(v)) return false; set.hit = v; }
  else if (key === 'space') { if (!SPACE_IDS.includes(v)) return false; set.space = v; }
  else if (key === 'fair') { if (typeof v !== 'boolean') return false; set.fair = v; }
  else if (key === 'lives') { if (v !== 0 && v !== 1) return false; set.lives = v; }
  else if (key === 'free') { if (typeof v !== 'boolean') return false; if (v) set.free = true; else delete set.free; }      // the range for trying things: no tag limit
  else return false;
  return true;
}

// ---------- what clients are told ----------
const freshFix = (p) => !!p.fix && H.now - p.fix.at < FIX_FRESH;
const liveFix = (p) => H.now - p.fixAt < FIX_LIVE;
/** Real world, two people, and no live fix on at least one of them: nobody knows how far apart they stand (without
 *  any fix both are held at the origin; a lost fix leaves a phone at its last spot). Like the blaster, an area effect
 *  between them then goes by the camera: it counts only when it was thrown at the other's own spot (farFrom), which
 *  is where the client lands it with that person in the sights. Drones always stand where the rules hold them. */
const unplaced = (a, b) => H.world !== 'sim' && a !== b && !a.bot && !b.bot && !(liveFix(a) && liveFix(b));
const farFrom = (q, x, z) => U.dist2(q.x, q.z, x, z) > AT_SPOT;
/** GPS uncertainty to publish for a real-world human: widened while the fix ages, null once nobody knows where they
 *  are (v1 pub; clients then leave them out of everything that goes by position). */
function pubAcc(p) {
  if (H.world === 'sim' || p.bot) return 0;
  const age = H.now - p.fixAt;
  return age < FIX_FRESH ? Math.min(150, Math.round(p.acc + Math.max(0, age - 3) * 1.5)) : null;
}
/** Extra reach granted to a real-world human for their GPS error: the full allowance when it is unknown. */
function gpsSlack(p, most) {
  const a = pubAcc(p);
  return a === null ? most : Math.min(a, most);
}
function pubPlayer(p) {
  const o = { id: p.id, name: p.name, team: p.team, bot: p.bot, skin: p.skin, beam: p.beam, mk: markOf(p, p.w), w: p.w, x: r2(p.x), z: r2(p.z), yaw: r1(p.yaw), pitch: r1(p.pitch),
    ads: !!p.ads, hp: p.alive ? Math.ceil(p.hp) : 0, alive: p.alive, guard: p.alive && H.now < p.guardUntil, shield: Math.round(p.shield),
    over: H.now < p.overUntil, energy: p.energy, k: p.k, d: p.d, a: p.a, score: p.score, streak: p.streak, lives: p.lives, away: p.away, acc: pubAcc(p), at: ms(p.bot ? H.now : Math.min(H.now, p.poseAt)) };
  if (p.boss) o.boss = p.boss;
  if (p.hpMax && p.hpMax !== RULES.hp) o.hpMax = p.hpMax;
  if (p.perk) o.perk = p.perk;
  if (p.dark && !p.bot) o.dark = true;
  if (p.adrift && !p.bot) o.adrift = true;
  if (p.top >= 0) o.top = p.top;
  if (p.see && H.now - p.seeAt < KEEP) o.see = p.see; if (H.now - p.stoodAt < STOOD) o.still = true;
  return o;
}
function pubEnts() {
  const z = H.ents.zone, w = H.ents.wave;
  return {
    turrets: H.ents.turrets.map((u) => ({ id: u.id, owner: u.owner, team: u.team, x: r2(u.x), z: r2(u.z), yaw: r1(u.yaw), hp: Math.max(0, Math.ceil(u.hp)) })),
    drops: H.ents.drops.map((d) => ({ id: d.id, kind: d.kind, x: r2(d.x), z: r2(d.z), state: d.state })),
    zone: z ? { x: r2(z.x), z: r2(z.z), r: z.r, owner: z.owner, cap: z.cap, prog: r2(z.prog), contested: z.contested } : null,
    wave: w ? { n: w.n, left: w.left, next: r1(w.next), boss: w.boss, perks: { ...w.perks }, pick: r1(w.pick), chance: r1(w.chance) } : null,
  };
}
const leftNow = () => (H.phase === 'play' ? Math.max(0, H.endsAt - H.now) : H.phase === 'countdown' ? H.set.mins * 60 : 0);
/** at = the time of the match in ms; a player's own at = when they stood there (a guest's pose was on its way for a while). */
const snapMsg = () => ({ t: 'snap', at: ms(H.now), left: r1(leftNow()), players: everyone().map(pubPlayer), ents: pubEnts(), score: { 1: H.score[1], 2: H.score[2] } });
/** to: the player this copy is for (a hello answer). Someone whose boost receipt the host already holds for this
 *  match is told so (boosts), so that a page that was reloaded does not use its boosts up a second time. */
function phaseMsg(to) {
  const m = { t: 'phase', phase: H.phase, n: matchN, set: { ...H.set }, countdown: H.phase === 'countdown' ? r1(Math.max(0, H.playAt - H.now)) : 0,
    origin: H.origin ? { lat: H.origin.lat, lon: H.origin.lon } : null };
  if (to && to.paid && inMatch()) m.boosts = to.boosts.slice();
  return m;
}
function sendTick() {
  net().toAll(snapMsg(), events.length > 0);
  if (events.length) { const e = events; events = []; net().toAll({ t: 'ev', e }); }
}
/** The word of a hit does not wait for the tick (SPEC 6.1.2): what a person's trigger has done to somebody leaves at once, one message every SOON seconds at the most. While anything else waits,
 *  a tag above all, everything waits with it: the end of a round, a player who comes in and the next wave belong to the snapshot that knows of them, and nothing overtakes them. */
const SOON = 0.02, QUICK = new Set(['shot', 'near', 'dmg', 'energy', 'reload', 'swap']);
function tellSoon() {
  if (!events.length || H.phase !== 'play' || hostNow() < soonAt || !events.every((e) => QUICK.has(e.k)) || !events.some((e) => e.k === 'dmg')) return;
  soonAt = hostNow() + SOON; const e = events; events = []; net().toAll({ t: 'ev', e });
}

// ---------- lobby ----------
/** Humans who still owe a location fix before a real-world match may start. Port of v1 needFix: positions decide
 *  hits in 'gps' mode and in 'both' with more than two people (a duel is settled by the camera), and Hold The Zone
 *  is about where you stand. */
const placed = (set) => set.world === 'ar' && (set.hit !== 'cam' || set.mode === 'zone');
function needFix() {
  const hs = humans(), must = H.set.hit === 'gps' || H.set.mode === 'zone';
  if (!must && !(H.set.hit === 'both' && hs.length > 2)) return [];
  return hs.filter((p) => !freshFix(p) && (must || H.now - Math.max(p.cameAt, placeAt) < FIX_WAIT)).map((p) => p.name);      // the place only helps here: he who has none is waited for FIX_WAIT s, no longer (SPEC 15.9)
}
function startState() {
  if (H.phase !== 'lobby') return { ok: false, why: 'Waiting for the host to open the lobby.' };
  if (isSolo()) return { ok: true, why: '' };
  if (H.set.mode !== 'horde' && seats() < 2) return { ok: false, why: 'Add a bot or invite a friend to start.' };
  if (H.set.world === 'ar') {
    const miss = needFix();
    if (miss.length) return { ok: false, why: 'Waiting for a location fix from ' + miss.join(', ') + '.' };
  }
  return { ok: true, why: '' };
}
/** cam: what the phone last said about its camera (true on, false off; null = it has not said, and for a drone); find: how far its finder of people is (FINDER); aim: does it feel its own motion (null = not said). */
const lobbyRow = (p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, host: p.host, fix: freshFix(p), cam: p.cam, find: p.find, aim: p.aim, level: p.level, skin: p.skin,
  beam: p.beam, mk: markOf(p, p.w), ...(p.top >= 0 ? { top: p.top } : null) });      // top: only when they have said it
function lobbyMsg() {
  const st = startState();
  return { t: 'lobby', set: { ...H.set }, players: everyone().filter((p) => !p.wave).map(lobbyRow), canStart: st.ok, why: st.why };
}
/** Clients switch to the lobby screen on this message, so it is only broadcast while the host is in the lobby. */
function pushLobby() { if (H.phase !== 'lobby') return; lobbyAt = H.now; net().toAll(lobbyMsg()); }

/** A record changes connection id (rejoin): everything that points at the old id follows. */
function reId(a, b) {
  for (const u of H.ents.turrets) if (u.owner === a) u.owner = b;
  for (const f of H.fx) if (f.owner === a) f.owner = b;
  for (const p of H.players.values()) {
    if (p.lastKiller === a) p.lastKiller = b;
    if (p.hurtBy.has(a)) { p.hurtBy.set(b, p.hurtBy.get(a)); p.hurtBy.delete(a); }
  }
  if (M.leader === a) M.leader = b;
  if (!H.result) return;
  for (const r of H.result.board) if (r.id === a) r.id = b;
  if (H.result.winner.id === a) H.result.winner.id = b;
  const tied = H.result.winner.ids;
  if (tied && tied.includes(a)) tied[tied.indexOf(a)] = b;
}
function onHello(id, m) {
  if (String(m.ver) !== VERSION) {
    net().to(id, { t: 'kick', why: 'This match runs version ' + VERSION + '. Reload the page to update, then join again.' });
    return;
  }
  let pid = typeof m.pid === 'string' && m.pid.length >= 6 && m.pid.length <= 16 ? m.pid : null;
  let p = H.players.get(id), back = false;
  if (!p && pid) {                         // a known device on a new connection keeps its record: score, health, team
    const oid = H.byPid.get(pid), old = oid && oid !== id ? H.players.get(oid) : null, gone = H.gone.get(pid);
    if (old && (oid === selfId() || (old.lostAt === null && H.now - old.seen < TWIN_S))) pid = null;   // that record is alive: two devices share a pid
    else if (old) { H.players.delete(oid); p = old; }
    else if (gone && seats() < RULES.maxPlayers) { H.gone.delete(pid); p = gone; }
    if (p) { reId(p.id, id); p.id = id; H.players.set(id, p); back = true; }
  }
  const fresh = !p;
  if (fresh) {
    if (seats() >= RULES.maxPlayers) { net().to(id, { t: 'kick', why: 'That match is full (' + RULES.maxPlayers + ' players).' }); return; }
    p = newPlayer(id, { pid, host: id === selfId() });
    H.players.set(id, p);
    p.team = mode().teams ? smallerTeam(p) : 0;
  }
  if (fresh || H.phase === 'lobby' || H.phase === 'end') { Object.assign(p, profileOf(m)); p.name = cleanName(m.name, id, m.pid); loadWeapons(p); }
  else if (!p.paid) p.use = cleanBoosts(m.use);          // back mid-match without a receipt: what is armed now is what may be used
  p.top = Number.isInteger(m.top) && m.top >= 0 && m.top < 8 ? m.top : -1;      // an older page says what colour its top is, and another older page wants to know: handed on, nothing more
  if (pid) { const was = H.idOf.get(pid); H.byPid.set(pid, id); H.idOf.set(pid, id); if (was && was !== id) sameWear(was, id); }
  const held = p.lostAt !== null; if (!back) onLine(p); p.seen = H.now; p.away = false; p.lostAt = null;
  if (inMatch() && (fresh || back)) { setForm(); enterRunning(p, fresh, held); }
  net().to(id, { t: 'welcome', id, ver: VERSION, set: { ...H.set }, phase: H.phase, hid: 1 });      // hid: this host understands onHidden()
  for (const [of, w] of H.wear) if (of !== id) net().to(id, { t: 'wear', of, w });
  if (inMatch()) { net().to(id, phaseMsg(p)); net().to(id, snapMsg()); }
  else if (H.phase === 'lobby') pushLobby();
  else helloAtEnd(id, back);
}
/** A roll call (ui/roll.js): one phone has seen who is who, and all phones of the match hear it. Numbers about clothes, which the host keeps while the lobby is open, for whoever comes in later.
 *  A roll call is held before a match or after one; its last names may come when the next one has just begun. Nobody says more of them than WEARS in ten seconds, and what all have heard already goes back to the one who says it again, for he asks whether it has come. */
const WEARS = 16, LATE_WEAR = 10;
function onWear(from, m) {
  const p = typeof m.of === 'string' ? H.players.get(m.of) : null, w = U.cleanWear(m.w); if (!p || p.bot || !w || (H.phase === 'play' && H.now - M.t0 > LATE_WEAR)) return;
  if (!(H.now - from.wearAt < 10)) { from.wearAt = H.now; from.wears = 0; } if (++from.wears > WEARS) return;
  if (JSON.stringify(H.wear.get(p.id)) === JSON.stringify(w)) { net().to(from.id, { t: 'wear', of: p.id, w }); return; }
  H.wear.set(p.id, w); net().toAll({ t: 'wear', of: p.id, w });
}
/** The same player under another id: the phones know what they wear under the old one. */
function sameWear(was, id) { const w = H.wear.get(was); if (w) { H.wear.set(id, w); H.wear.delete(was); } if (H.world === 'ar') net().toAll({ t: 'wear', of: id, was }); }
/** Hello while the result is up. Whoever played gets the result (a client that already has it ignores a repeat).
 *  Before it, a new connection gets the roster: a page that was reloaded has no match to end and waits in the lobby,
 *  while a client still in its match is not moved by roster news. Strangers get the roster alone. */
function helloAtEnd(id, back) {
  const played = !!H.result && H.result.board.some((r) => r.id === id);
  if (back || !played) net().to(id, lobbyMsg());
  if (played) net().to(id, { t: 'end', n: matchN, result: H.result });
}
/** Someone joins or returns while the match is running. A one-life round that is being played has no way in:
 *  whoever is new to it or comes back to it is out until the next round. A newcomer is listed last on the board; a
 *  returning player keeps the record they had and is listed by when they went. */
function enterRunning(p, fresh, held = false) {
  const shut = oneLife(H.set) && H.phase === 'play' && !held, late = shut && (fresh || !p.out);      // held: back within LINE_KEEP s, he goes on as he was
  emit('toast', { ...(!fresh && { who: p.name }), text: p.name + (fresh ? (late ? ' joined.' : ' joined the match.') : ' is back.') + (late ? ' In from the next round.' : ''), to: null, ...(fresh && late && { id: p.id }) });
  if (fresh) { resetForMatch(p); if (H.phase === 'play') Object.assign(p, { inAt: H.now, w0: M.waves, b0: M.bosses }); }   // paid from here on (buildResult)
  if (late) Object.assign(p, { alive: false, hp: 0, shield: 0, armor: 0, lives: 0, out: true, outAt: fresh ? 0 : p.outAt || H.now, respawnAt: Infinity });
  else if (fresh) respawn(p);
  else if (p.alive) place(p, p.x, p.z, p.yaw);
  else if (!p.out) p.respawnAt = Math.min(p.respawnAt, H.now + RULES.respawn);
}
function dropOwned(id) {
  for (let i = H.ents.turrets.length - 1; i >= 0; i--) if (H.ents.turrets[i].owner === id) endTurret(i, 'expire');
  for (let i = H.fx.length - 1; i >= 0; i--) if (H.fx[i].owner === id) H.fx.splice(i, 1);
}
/** The line of a guest is gone and nobody said goodbye: a page that is loaded again, a call, a dead spot. In a match the place, the health and the score are kept for LINE_KEEP s and the round
 *  goes on with him in it (SPEC 15.9). The real person still stands there, so he can be tagged all the same (or a reload would be a way out of a fight); only bots leave him alone. */
function loseLine(id) {
  const p = H.players.get(id);
  if (!p || p.bot || id === selfId() || !inMatch() || p.lostAt !== null) { if (p && p.lostAt === null) dropPlayer(id); return; }
  p.lostAt = H.now; p.away = false;
  if (!p.out) emit('toast', { text: p.name + ' lost the line.', who: p.name, left: LINE_KEEP, to: null });
}
/** He is heard again on the same wire, a hello of his first or anything else: whoever read "lost the line" and sees the number run reads that he is back. */
function onLine(p) {
  const at = p.lostAt; if (at === null) return; p.lostAt = null;
  if (inMatch() && (!p.out || p.outAt > at)) emit('toast', { text: p.name + ' is back.', who: p.name, to: null });
}
/** A guest left or was lost (v1 hostDrop). Mid-match the record is kept for the results and for a rejoin by pid. */
function dropPlayer(id) {
  const p = H.players.get(id);
  if (!p || p.bot || id === selfId()) return;
  H.players.delete(id);
  if (p.pid && H.byPid.get(p.pid) === id) H.byPid.delete(p.pid);
  if (H.phase === 'lobby') { pushLobby(); return; }
  if (p.pid) H.gone.set(p.pid, p);
  dropOwned(id);
  if (!inMatch()) return;
  setForm();
  if (!p.out) p.outAt = H.now;              // a one-life board lists whoever walked away by when they went
  p.goneAt = p.lostAt ?? H.now; p.lostAt = null;
  emit('toast', { text: p.name + ' left the match.', who: p.name, to: null });
  if (sidesLeft() < 2 && !M.leftAt) M.leftAt = p.goneAt + LEFT_GRACE;
}
/** How many sides can still fight each other. Last Stand never ends because someone left. */
function sidesLeft() {
  if (H.set.mode === 'horde') return 2;
  if (mode().teams) return (teamSize(1) ? 1 : 0) + (teamSize(2) ? 1 : 0);
  return H.players.size;
}
function tickLinks() {
  const me = selfId();
  for (const p of everyone()) {
    if (p.bot || p.id === me) continue;
    const quiet = H.now - p.seen;
    if (p.lostAt !== null) { if (H.now - p.lostAt >= LINE_KEEP) dropPlayer(p.id); continue; }
    if (quiet > DROP_AFTER) dropPlayer(p.id); else p.away = quiet > AWAY_AFTER;
  }
}

// ---------- poses ----------
/** Accept a claimed position. Sim: never through boxes, never faster than a sprint; real world: metres from the origin. */
function movePlayer(p, x, z) {
  if (H.world !== 'sim') {
    if (Math.abs(x) < 3000 && Math.abs(z) < 3000) { p.x = x; p.z = z; p.posAt = H.now; }
    return;
  }
  if (!p.alive) return;
  if (p.hold) {
    if (H.now < p.hold.until && U.dist2(x, z, p.hold.x, p.hold.z) > HOLD_R) return;
    p.hold = null;
  }
  const reach = RULES.walk * SPEED_SLACK * Math.min(SLEEP_GAP, Math.max(0, H.now - p.posAt)) + STEP_SLACK;
  const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d > reach) { x = p.x + (dx / d) * reach; z = p.z + (dz / d) * reach; }
  const c = Arena.collide('sim', x, z);
  p.x = c.x; p.z = c.z; p.posAt = H.now;
}
/** Where a player stood lately, for claims about what a shooter saw then (SPEC 6.1.2). */
function leaveTrail(p, t) {
  const b = p.trail, last = b[b.length - 1];
  if (last && t <= last.t) { last.x = p.x; last.z = p.z; return; }
  b.push({ t, x: p.x, z: p.z });
  while (b.length > 2 && b[1].t < H.now - NET.lookBack - 0.2) b.shift();
}
/** The place at time t: between the poses of that time, never beyond the first or the last. t null = now. */
function whereAt(p, t) {
  const b = p.trail;
  if (t === null || !b.length || t >= b[b.length - 1].t) return p;
  let i = b.length - 1;
  while (i > 0 && b[i].t > t) i--;
  const a = b[i], c = b[i + 1];
  if (!c) return a;                          // only one pose since they were put there
  const f = U.clamp((t - a.t) / (c.t - a.t), 0, 1);
  return { x: a.x + (c.x - a.x) * f, z: a.z + (c.z - a.z) * f };
}
/** Nothing is judged further back than NET.lookBack: whoever got away by then is safe. What a slow line brings later than
 *  that is not void, it counts as that old (somebody who has not moved since is hit all the same). */
const lately = (t) => U.clamp(t, hostNow() - NET.lookBack, hostNow());
/** When a shot was fired, on the clock of the match; null when the message does not say. */
const firedAt = (m) => (m.when === undefined ? null : lately(hostTime(m.when)));
/** msg.when counts the quickest news of a line as on time (net/lane.js), so it is late by the way that takes: half of there and
 *  back. Nobody whose messages say nothing about their line (this phone's own, an older version) is given any. */
const wayOf = (p) => (p.trip === undefined ? 0 : Math.min(p.trip, NET.lookBack) / 2);
/** The moment of the picture a claim was made on: people are drawn a little in the past, and the claim says how far. No
 *  further than the line of this shooter and the longest wait of the playback explain. A claim without a word about it: the
 *  moment of the shot (a real person in the camera is seen as they stand). */
const seenAt = (p, c, ft) => (Number.isFinite(c.at) ? Math.max(lately(c.at / 1000), p.trip === undefined ? 0 : (ft === null ? hostNow() : ft) - p.trip - NET.delayMax - SEEN_SLACK) : ft);
/** The claim is about the life before: they came back into the match after the picture (or the shot), whenever that was. */
const lifeBefore = (v, c, m) => (Number.isFinite(c.at) ? c.at / 1000 : m.when === undefined ? Infinity : hostTime(m.when)) < v.placedAt;
const FINDER = ['off', 'loading', 'on', 'failed'];
function onIn(p, m) {
  if (Number.isFinite(m.trip)) p.trip = m.trip;                                           // how long their line is, there and back
  if (typeof m.cam === 'boolean' && m.cam !== p.cam) { p.cam = m.cam; pushLobby(); }      // the lobby says whose camera is still off
  if (m.find !== p.find && FINDER.includes(m.find)) { p.find = m.find; pushLobby(); }
  if (typeof m.aim === 'boolean' && m.aim !== p.aim) { p.aim = m.aim; pushLobby(); }
  if (okPos(m.lat, m.lon) && m.fix !== false) {
    const had = freshFix(p);
    p.fix = { lat: m.lat, lon: m.lon, acc: U.clamp(num(m.acc, 30), 3, 150), at: H.now };
    if (!had) pushLobby();                  // the start button unlocks the moment the last fix arrives
  }
  if (!inMatch()) return;
  if (m.fix === true) { p.fixAt = H.now; p.acc = U.clamp(num(m.acc, 30), 3, 150); }
  if (carries(p, m.w)) p.w = m.w;
  if (m.hid !== undefined) onHidden(p, m.hid);
  p.ads = !!m.ads && p.alive; p.step = m.ads === 2 ? 2 : 1; p.dark = m.dark === true; p.adrift = m.adrift === true;
  if (Number.isFinite(m.yaw)) p.yaw = U.wrap360(m.yaw);
  if (Number.isFinite(m.pitch)) p.pitch = U.clamp(m.pitch, -80, 80);
  if (Number.isFinite(m.x) && Number.isFinite(m.z) && (H.world === 'sim' || m.fix === true || p.fixAt < 0)) movePlayer(p, m.x, m.z);      // no fix now, but there was one: a page that was loaded again says 0, 0. They stand where they were last known to be
  if (m.seats !== undefined) posts.hear(p, m.seats);
  if ((!p.alive && H.world === 'sim') || (H.ents.wave && H.ents.wave.chance > 0)) return;     // down on the range they stay where they fell; while a second chance is on offer the clock stands
  p.poseAt = Math.max(p.poseAt, hostTime(m.when), hostNow() - NET.lookBack);
  leaveTrail(p, p.poseAt);
  if (m.still === true && H.world === 'ar') p.stoodAt = H.now; if (m.see !== undefined) onSee(p, m.see);
}
/** {see}: whom his camera has, and where (SPEC 13.25, core/told.js). The others work out from it where he is; nothing here goes by it. The word of a stranger: somebody who is really in the match and not he himself, numbers that
 *  can be, and no more of them than a phone says. */
function onSee(p, l) {
  if (H.world !== 'ar' || (H.now >= p.seeAt && H.now - p.seeAt < TELL * 0.75)) return; const o = cleanLook(l, AGE); if (!o) return;
  if (typeof o[0] === 'string') { const q = H.players.get(o[0]); if (!q || q.bot || q === p) return; } o[4] = Math.max(0, ms(p.poseAt) - o[4]); p.see = o; p.seeAt = H.now;
}
/** {hid: 'b1 b4'}: the bots a guest's phone cannot see because something real stands before them (SPEC, real things in the rules). Good for a second, for this guest only:
 *  they do not see him either. A bot he has just hit, and one right before him, see him whatever he says. */
const HID_S = 1, HIT_S = 2, HID_MOST = 16, HID_LONG = 160, NOSE = 1.5;
function onHidden(p, s) {
  p.veil = null; if (typeof s !== 'string' || !s || s.length > HID_LONG || H.world !== 'ar' || p.id === selfId()) return;
  const set = new Set(); for (const id of s.split(' ')) { const b = H.players.get(id); if (b && b.bot && set.size < HID_MOST) set.add(id); }
  if (set.size) { p.veil = set; p.veilAt = H.now; }
}
/** Real world: does something real stand between these two? Known only between a bot and a person who sees that place through his own phone. */
function apart(a, b) {
  if (H.world !== 'ar' || !a || !b) return false; if (a.bot && b.bot) { const R = room(); return !!R && !a.perk && !b.perk && R.between(a.x, CHEST_Y, a.z, b.x, CHEST_Y, b.z) && R.between(a.x, EYE, a.z, b.x, EYE, b.z); } if (!a.bot === !b.bot) return false; const bot = a.bot ? a : b, man = a.bot ? b : a; if (bot.perk) return false;
  if (man.id === selfId()) { const E = eyes(), R = room(); if (E && !E.meets(bot.x, bot.z, sizeOf(bot))) return true; if (!R || (E && Math.abs(U.angDiff(U.bearing(man.x, man.z, bot.x, bot.z), man.yaw)) < 25)) return false; return R.between(bot.x, CHEST_Y, bot.z, man.x, CHEST_Y, man.z) && R.between(bot.x, EYE, bot.z, man.x, EYE, man.z); }
  return !!man.veil && H.now - man.veilAt <= HID_S && man.veil.has(bot.id) && !(H.now - (man.struck.get(bot.id) || -99) < HIT_S) && U.dist2(man.x, man.z, bot.x, bot.z) > NOSE;
}
/** Friends: where each of them has a bot in reach, as the phones say (posts.js). */
const posts = makePosts({ H, alone, eyes, space, apart, selfId, rng: () => H.rng() });
function onTeam(p, m) {
  if (H.phase !== 'lobby' || !mode().teams) return;
  p.team = m.team === 1 || m.team === 2 ? m.team : p.team === 1 ? 2 : 1;
  pushLobby();
}

// ---------- spawns ----------
const due = (t) => H.now >= t - 1e-6;
const EDGE = [...Arena.ARENA.spawns[0], ...Arena.ARENA.spawns[1], ...Arena.ARENA.spawns[2]].filter((s) => Math.abs(s.x) > 20 || Math.abs(s.z) > 17);
function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(H.rng() * (i + 1)); const q = a[i]; a[i] = a[j]; a[j] = q; }
  return a;
}
/** Put a player somewhere and tell everyone. Their own client teleports on the spawn event; until its poses arrive
 *  from the new spot the old ones are ignored (otherwise lag would drag the record back to where it was). */
function place(p, x, z, yaw, quiet = false) {
  p.x = x; p.z = z; p.yaw = U.wrap360(yaw); p.pitch = 0; p.hist.length = 0; p.trail.length = 0; p.posAt = p.placedAt = H.now; p.poseAt = Math.max(p.poseAt, H.now);
  p.hold = H.world === 'sim' && !p.bot ? { x, z, until: H.now + HOLD_S } : null;
  if (!quiet) emit('spawn', { id: p.id, x: r2(x), z: r2(z), yaw: r1(p.yaw), ...(p.bot && p.hp < (p.hpMax || RULES.hp) && { hp: Math.ceil(p.hp) }) });      // hp: somebody hurt who is only set down elsewhere (api.set)
}
/** A bot comes: a start, a new life, a wave. In the real room he gets a place where one can stand; when it is full (a small one holds one or two) he waits outside, unseen, until Bots lets him in. */
function bring(p, s) { const B = ctx.mods.Bots; p.away = !!room() && !!B && typeof B.seat === 'function' && !B.seat(p, s); place(p, s.x, s.z, s.yaw, p.away); }
const crowded = (p, s) => everyone().some((q) => q !== p && q.alive && U.dist2(q.x, q.z, s.x, s.z) < 1.5);
function spawnPoint(p) {
  if (H.world !== 'sim') return arSpawn(p);
  const threats = foesOf(p);
  let s = null;
  for (let n = 0; n < 6; n++) { s = Arena.pickSpawn(H.world, p.team, threats, H.rng, H.centre); if (!crowded(p, s)) break; }
  return s;
}
const BOT_BACK = 3;                       // s: alone in the real world a bot is back a second sooner than a person, so a closer match is not a much longer one (his figure lies there for 2.9 s: src/render/actors.js)
const UNSEEN = 180;                       // so many degrees less is a place worth where the camera has never looked: it may be the house behind the player
const APART = 60;                         // deg round the player between where a bot fell, the others are and where he comes back
/** The real world (drones only): a drone arrives just outside the distance it fights at - the play space decides how
 *  far that is (SPEC 11.4) - around one of the people playing, mostly in the arc they face (Arena.arrival), and not from where the last one fell. */
function arSpawn(p) {
  const sp = space(), hs = humans().filter((h) => !h.away && Number.isFinite(h.x) && Number.isFinite(h.z));
  const said = posts.any() ? posts.come(p) : null; if (said && said.at) return said.at;      // friends whose phones know places: there, for whoever has the fewest
  const up = hs.filter((h) => h.alive), pool = up.length ? up : hs, hub = said && said.hub ? said.hub : pool.length ? pool[Math.floor(H.rng() * pool.length) % pool.length] : null;
  let s = null, best = null, most = -Infinity;
  const R = room(), E = alone() ? eyes() : null, wave = !alone() || H.set.mode === 'horde' || !hub, from = (q) => U.bearing(hub.x, hub.z, q.x, q.z), fell = !wave && H.phase === 'play' && p.d > 0 && Number.isFinite(p.x) ? from(p) : NaN;
  for (let n = 0; n < 6; n++) {
    s = inRoom(Arena.arrival(sp, hs, hub, H.centre, H.rng)); if (wave) { if (!crowded(p, s) && !(said && posts.behind(hub, s.x, s.z))) break; continue; }
    // not where he fell and not beside another one, seen from the player: he has to look round for him
    const at = from(s); let gap = fell === fell ? Math.abs(U.angDiff(at, fell)) : 180;
    for (const q of everyone()) if (q !== p && q.bot && q.alive && !q.away) gap = Math.min(gap, Math.abs(U.angDiff(at, from(q))));
    if ((R && R.plan && R.plan.side(s.x, s.z)) || (E && E.aside && E.aside(s.x, s.z))) gap -= UNSEEN; if (crowded(p, s)) gap -= 360; if (gap > most) { most = gap; best = s; } if (gap >= APART) break;
  }
  return best || s;
}
/** Where a wave drone walks in from: an edge of the range far from the humans and, when possible, out of their sight. */
function edgeSpawn(p) {
  if (H.world !== 'sim') return arSpawn(p);
  const hs = humans().filter((h) => h.alive);
  let best = EDGE[0], bs = -1;
  for (const s of EDGE) {
    if (crowded(p, s)) continue;
    let near = 99, seen = false;
    for (const h of hs) { near = Math.min(near, U.dist2(h.x, h.z, s.x, s.z)); seen = seen || Arena.canSee('sim', h.x, h.z, s.x, s.z); }
    const score = Math.min(near, 30) + (seen ? 0 : 12) + H.rng() * 10;
    if (score > bs) { bs = score; best = s; }
  }
  return { x: best.x, z: best.z, yaw: U.bearing(best.x, best.z, 0, 0) };
}
function respawn(p) {
  p.alive = true; p.hp = RULES.hp; p.shield = 0; p.armor = 0; p.shieldUntil = 0; p.blindUntil = 0; p.reloadUntil = 0; p.hurtBy.clear();
  addArmor(p);
  p.guardUntil = 0; p.easyUntil = Math.max(H.now, H.playAt) + RULES.spawnGuard;      // no shield: a shot at who is back counts at once; only bots hold their fire for a moment
  if (p.bot) for (const w of p.slots) p.ammo[w] = gun(p, w).mag;
  if (p.bot) bring(p, spawnPoint(p));
  else if (H.world === 'sim') { const s = spawnPoint(p); place(p, s.x, s.z, s.yaw); }
  else place(p, p.x, p.z, p.yaw);          // real people come back where they stand
  if (p.lives === 1) say('last_life', p.id);
}
/** Free For All start: take the free spawn farthest from everyone already placed, preferably out of their sight. */
function farSpawn(list, taken) {
  let best = null, bs = -Infinity;
  for (const s of list) {
    if (taken.includes(s)) continue;
    let room = 60;
    for (const t of taken) room = Math.min(room, U.dist2(s.x, s.z, t.x, t.z) - (Arena.canSee('sim', s.x, s.z, t.x, t.z) ? 12 : 0));
    const score = room + H.rng() * 4;
    if (score > bs) { bs = score; best = s; }
  }
  return best;
}
function placeAll() {
  const lists = { 0: shuffled(Arena.ARENA.spawns[0]), 1: shuffled(Arena.ARENA.spawns[1]), 2: shuffled(Arena.ARENA.spawns[2]) };
  const used = { 0: 0, 1: 0, 2: 0 }, hs = humans(), taken = [];
  for (const p of everyone()) {
    if (H.world !== 'sim') {
      if (p.bot) continue;                 // drones are placed once the people are (arSpawn works around them)
      const ok = H.origin && freshFix(p), at = ok ? U.toArena(p.fix.lat, p.fix.lon, H.origin) : { x: 0, z: 0 };
      if (ok) { p.fixAt = p.fix.at; p.acc = p.fix.acc; }
      place(p, at.x, at.z, p.yaw);
    } else if (H.set.mode === 'horde') {    // back to back in the middle of the range
      const a = (hs.indexOf(p) / hs.length) * Math.PI * 2, c = Arena.collide('sim', Math.sin(a) * 2.2, -Math.cos(a) * 2.2);
      place(p, c.x, c.z, U.bearing(0, 0, c.x, c.z));
    } else {
      const list = lists[p.team] || lists[0], i = used[p.team]++, lap = Math.floor(i / list.length);
      const s = (!p.team && farSpawn(list, taken)) || list[i % list.length];
      const c = Arena.collide('sim', s.x - Math.sign(s.x) * lap * 1.6, s.z);
      taken.push(s);
      place(p, c.x, c.z, s.yaw);
    }
  }
  if (H.world !== 'sim') placeDrones();
}
/** The real world: put every lobby drone on its arrival ring around the people. At "Go" the host knows which way each
 *  phone points, so a drone that nobody is facing (`unseen`) is brought round to the front; the others stay put. Friends
 *  whose phones say where a bot is in reach: all come to those places then, but for whoever is before somebody's eyes. */
function placeDrones(unseen = false) {
  const hs = humans().filter((h) => h.alive && !h.away && Number.isFinite(h.yaw)), all = everyone().filter((p) => p.bot && !p.wave), R = room();
  if (R) { for (const p of all) p.away = true; if (hs[0] && hs[0].team) all.sort((a, b) => (a.team === hs[0].team) - (b.team === hs[0].team)); }      // the room is known now: everybody gets a place in it, those against the player first
  for (const p of all) {
    const stays = unseen && posts.any() ? posts.watched(p) : unseen && hs.some((h) => Math.abs(U.angDiff(U.bearing(h.x, h.z, p.x, p.z), h.yaw)) <= 80); if (stays && !R) continue;
    bring(p, stays ? { x: p.x, z: p.z, yaw: p.yaw } : arSpawn(p));
  }
}

// ---------- match flow ----------
/** Solo practice: drones up to set.botCount. Teams come out even with the human on Ember (an odd drone joins Ember). */
function fillSolo() {
  if (H.set.mode === 'horde') return;
  const hs = humans(), want = U.clamp(H.set.botCount, 0, RULES.maxPlayers - hs.length);
  if (mode().teams) for (const h of hs) h.team = 1;
  for (let i = lobbyBots().length; i < want; i++) makeBot(H.set.botLevel, mode().teams ? (i % 2 ? 1 : 2) : 0, false);
}
function balanceTeams() {
  const all = everyone();
  if (!mode().teams) { for (const p of all) p.team = 0; return; }
  for (const p of all) if (p.team !== 1 && p.team !== 2) p.team = smallerTeam(p);
  if (all.length > 1 && (!teamSize(1) || !teamSize(2))) {
    all.filter((p) => !p.bot).concat(all.filter((p) => p.bot)).forEach((p, i) => { p.team = i % 2 ? 2 : 1; });
  }
}
/** Real-world matches are laid out around the centroid of the humans' fixes; without any fix everyone is pinned there. */
function setOrigin() {
  H.centre.x = 0; H.centre.z = 0; H.origin = null;
  if (H.world === 'sim') return;
  const fx = humans().filter(freshFix).map((p) => p.fix);
  if (!fx.length) return;
  const mean = (k) => +(fx.reduce((s, f) => s + f[k], 0) / fx.length).toFixed(7);
  H.origin = { lat: mean('lat'), lon: mean('lon') };
}
function clearMatch() {
  M = freshMatch(); events = []; H.fx.length = 0; H.result = null; H.score[1] = 0; H.score[2] = 0;
  H.ents.turrets.length = 0; H.ents.drops.length = 0; H.ents.zone = null; H.ents.wave = null; H.space = null; posts.reset();
}
function startMatch() {
  if (isSolo()) fillSolo();
  if (!startState().ok) { pushLobby(); return false; }
  balanceTeams();
  clearMatch(); H.gone.clear();
  H.world = H.set.world;
  setOrigin();
  H.phase = 'countdown'; H.playAt = H.now + startSeconds(H.set, humans().length); matchN++;
  H.form = null; setForm();
  for (const p of everyone()) { resetForMatch(p); p.easyUntil = H.playAt + RULES.spawnGuard; }
  // Two sides at the start make it a round somebody can be the last of, whoever is still here at "Go": an opponent
  // who drops in the countdown ends it there (practice alone on the range is no such round)
  M.contest = sidesIn().n > 1;
  placeAll();
  net().toAll(phaseMsg());
  sendTick();
  return true;
}
/** The bots of a match alone follow the player (form.js), all others are what was picked. Asked when a match starts and whenever somebody comes or goes in it. */
function setForm() {
  const on = alone() && H.set.mode !== 'horde' && !H.set.free; if (on === !!H.form) return;
  if (!on) { keepForm(); H.form = null; M.smoke.length = 0; return; }
  const L = lobbyBots(), level = L.length ? Math.round(L.reduce((n, p) => n + p.bot, 0) / L.length) : H.set.botLevel, me = H.players.get(selfId()), mine = (p) => !!me && !!p.team && p.team === me.team;
  H.form = newForm(level, forms[formKey(H.set, level)], oneLife(H.set), L.filter((p) => !mine(p)).length, L.filter(mine).length);
}
/** One life: he was the last one in, or his side was and he with it: won. Tagged out: lost, unless his side won it without him. Whoever ends it himself settles nothing. */
function countRound(r) {
  const me = H.players.get(selfId()), w = r.winner; if (!me || (r.reason !== 'last' && r.reason !== 'time')) return;
  const won = w.id === me.id || (w.team > 0 && w.team === me.team); if (won === !me.out) onRound(H.form, won);
}
/** What a tag is worth to somebody alone right now (economy.js). The range counts as ever: its bots only follow him, they do not fight any other way. */
const worthNow = () => (H.world === 'ar' ? r3(tagWorth(H.form.q, H.form.foes, H.form.mates, H.set.space, H.form.one)) : 1);
function keepForm() { if (H.form) forms[formKey(H.set, H.form.level)] = offOf(H.form); }
/** A friend's phone may still be loading what finds people in its picture. Everybody walks apart meanwhile; when the 3-2-1 would come the clock stands for it, and the
 *  phase is said again with the names. An older page knows no names: it is told twice a second, or it would count on by itself. M.held: when "Go" was to be; it is never more than PHONE_WAIT s later,
 *  however often a phone says "loading" again. */
function holdForPhones() {
  if (H.world !== 'ar' || H.set.hit === 'gps' || H.playAt - H.now > PHONE_HOLD) return;
  const who = (!M.held || H.playAt < M.held + PHONE_WAIT - 1e-6) && humans().length > 1 ? humans().filter((p) => p.find === 'loading' && !p.away && p.lostAt === null).map((p) => p.id) : [];
  if (who.length) { M.held = M.held || H.playAt; H.playAt = Math.min(H.now + PHONE_HOLD, M.held + PHONE_WAIT); } else if (!M.holdAt) return;
  if (who.length && H.now - M.holdAt < 0.5 - 1e-6 && who.join() === M.holdFor) return;
  M.holdAt = who.length ? H.now : 0; M.holdFor = who.join(); net().toAll({ ...phaseMsg(), wait: who });
}
function beginPlay() {
  H.phase = 'play'; H.endsAt = H.now + H.set.mins * 60; M.t0 = H.now;
  M.contest = M.contest || sidesIn().n > 1; // ... and so does somebody who joined in the countdown
  M.dropAt = H.now + U.rand(H.rng, RULES.dropEvery[0], RULES.dropEvery[1]);
  for (const p of everyone()) p.easyUntil = H.now + RULES.spawnGuard;
  if (H.world !== 'sim') placeDrones(true);
  if (H.set.mode === 'zone') newZone(null);
  if (H.set.mode === 'horde') H.ents.wave = { n: 0, left: 0, next: FIRST_WAVE, boss: null, perks: Object.fromEntries(PERK_IDS.map((id) => [id, 0])), pick: 0, chance: 0, chanced: false, held: false };
  net().toAll(phaseMsg());
}
/** Back to the lobby with the same people (and lobby drones). */
/** A match is over and put away: clean scores, nobody out, no wave drones left. */
function putAway() {
  for (const p of everyone()) {
    if (p.wave) { removeBotRec(p); continue; }
    resetForMatch(p);
    if (p.bot) { botCall('remove', p); botCall('create', p); }
  }
  clearMatch(); H.gone.clear(); H.origin = null;
  H.phase = 'lobby';
}
function toLobby() { putAway(); net().toAll(phaseMsg()); pushLobby(); }
function tickClock() {
  const left = H.endsAt - H.now, total = H.set.mins * 60;
  if (!M.oneMin && total > 90 && left <= 60) { M.oneMin = true; say(noHeal(H.set, left) ? 'final_min' : 'one_min'); }
  if (!M.tenSec && total > 20 && left <= 10) { M.tenSec = true; say('ten_sec'); }
  if (left <= 1e-6) endMatch('time');
}
/** The match is decided. The result goes out after this tick's snap and events, so nobody misses the last tag. */
function endMatch(reason) { if (!M.ending) M.ending = reason; }
function checkLimit() {
  const lim = mode().limit;
  if (!lim || H.set.free) return;
  if (mode().teams ? H.score[1] >= lim || H.score[2] >= lim : everyone().some((p) => p.k >= lim)) endMatch('limit');
}
function finish() {
  H.result = buildResult(M.ending);
  if (H.form && H.form.one) countRound(H.result);
  keepForm();
  M.ending = null; events = []; H.fx.length = 0;
  H.phase = 'end'; lobbyAt = H.now;
  net().toAll({ t: 'end', n: matchN, result: H.result });
}

// ---------- one-life rounds (SPEC 13.2) ----------
/** Still in the round: present and not tagged out. */
const stillIn = (p) => !p.out && !p.wave && H.players.get(p.id) === p;
/** Still in when the round is decided: nobody can tag a player whose phone has gone quiet (away), so such a player
 *  cannot be the one who wins it and is listed as out. */
const standing = (p) => stillIn(p) && (p.bot || !p.away);       // a bot that is away waits outside a full room (Bots.seat)
/** The other players went because this page stood still (a locked phone, a call), not because they chose to: such a
 *  match has no winner. */
const hostFault = () => [...H.gone.values()].some((p) => p.goneAt >= M.stallAt && p.goneAt - M.stallAt < STALL_BLAME);
const byStanding = (a, b) => b.k - a.k || Math.ceil(b.hp) - Math.ceil(a.hp);
/** Sides that can still win (ffa: players, team: teams), and whether a person who is here is among them. */
function sidesIn() {
  const inn = everyone().filter(stillIn);
  return { n: mode().teams ? new Set(inn.map((p) => p.team)).size : inn.length, human: inn.some((p) => !p.bot && !p.away) };
}
/** The round is over once one side is left, or once every person here has been tagged out (nobody watches drones). The
 *  last guest to go out may have fired before that: the verdict waits for as long as a shot of theirs is on its way, so
 *  that whoever pulled the trigger first does not lose because of the line. If it lands on the last one in, it is a draw. */
function tickLast() {
  const s = sidesIn();
  if (!M.contest || (s.n > 1 && s.human)) return;
  if (!everyone().some((p) => p.out && p.trip !== undefined && H.now - p.downAt < wayOf(p) + LAST_WORD)) endMatch(hostFault() ? 'left' : 'last');
}
/** However the round ended: ffa - the only player still in, else most tags, then most health; team - more players
 *  still in, then more team tags. Level, or nobody in: a draw. */
function lastWinner(present) {
  const draw = { team: 0, id: null, draw: true }, inn = present.filter(standing);
  if (!inn.length) return draw;
  if (mode().teams) {
    const a = inn.filter((p) => p.team === 1).length, b = inn.length - a;
    const t = a !== b ? (a > b ? 1 : 2) : H.score[1] !== H.score[2] ? (H.score[1] > H.score[2] ? 1 : 2) : 0;
    return t ? { team: t, id: null, draw: false } : draw;
  }
  inn.sort(byStanding);
  return inn.length > 1 && !byStanding(inn[0], inn[1]) ? { ...draw, ids: inn.filter((p) => !byStanding(inn[0], p)).map((p) => p.id) } : { team: 0, id: inn[0].id, draw: false };
}

// ---------- results ----------
function winnerOf(reason, present) {
  const none = { team: 0, id: null, draw: false };
  if (H.set.mode === 'horde') return none;
  if (reason === 'quit') return { ...none, draw: true };      // ended from the menu: nobody wins it (SPEC 13.11)
  if (reason === 'left' && hostFault()) return { ...none, draw: true };   // nor a match this phone slept through
  if (oneLife(H.set)) return lastWinner(present);
  if (mode().teams) {
    if (reason === 'left') { const t = teamSize(1) ? 1 : teamSize(2) ? 2 : 0; return t ? { team: t, id: null, draw: false } : { ...none, draw: true }; }
    if (H.score[1] === H.score[2]) return { ...none, draw: true };
    return { team: H.score[1] > H.score[2] ? 1 : 2, id: null, draw: false };
  }
  const top = present.slice().sort((a, b) => b.k - a.k)[0], tied = top ? present.filter((p) => p.k === top.k) : [];
  if (!top) return { ...none, draw: true };
  if (tied.length > 1) return { ...none, draw: true, ids: tied.map((p) => p.id) };     // a draw for those at the top; everyone below them lost
  return { team: 0, id: top.id, draw: false };
}
/** One award per player and one player per award, handed out in this order down the board. "Best accuracy" is not
 *  said of someone who missed more than three shots in four (the MVP's award is taken, so it falls to the next). */
const SHARP_MIN = 0.25;
function giveAwards(board) {
  const give = (name, val, ok) => {
    let best = null, bv = -Infinity;
    for (const r of board) { if (r.awards.length || !ok(r)) continue; const v = val(r); if (v > bv) { bv = v; best = r; } }
    if (best) best.awards.push(name);
  };
  give('mvp', (r) => r.score, (r) => r.score > 0);
  give('sharpshooter', (r) => r.hits / r.shots, (r) => r.shots >= 8 && r.hits / r.shots >= SHARP_MIN);
  give('headhunter', (r) => r.heads, (r) => r.heads > 0);
  give('support', (r) => r.a, (r) => r.a > 0);
  give('survivor', (r) => -r.d, (r) => r.k + r.a > 0);
}
/** secs: whole seconds of play (0 when it ended in the countdown) - the economy pays short rounds less. A one-life
 *  board lists who is still in first (tags, then health), then the others, the last one out first. Every row says
 *  what its player was there for: secs (seconds of play since they came in), and in Last Stand the waves and bosses
 *  cleared since then - whoever joins a run late is paid from that moment on. */
function buildResult(reason) {
  const present = everyone().filter((p) => !p.wave), one = oneLife(H.set), inn = (p) => (one && standing(p) ? 1 : 0);
  const secs = H.phase === 'play' ? Math.floor(H.now - M.t0 + 1e-6) : 0, horde = H.set.mode === 'horde';
  const there = (p) => (H.phase === 'play' ? Math.max(0, Math.min(secs, Math.floor(H.now - Math.max(M.t0, p.inAt) + 1e-6))) : 0);
  const rows = present.concat([...H.gone.values()]).filter((p) => H.set.mode !== 'horde' || !p.bot);
  const went = (p) => (stillIn(p) ? 1e9 : p.outAt);            // away at the end: listed first among the others
  rows.sort((a, b) => (one ? inn(b) - inn(a) || (inn(a) ? byStanding(a, b) : went(b) - went(a)) : 0)
    || b.score - a.score || b.k - a.k || a.d - b.d || b.a - a.a || (a.name < b.name ? -1 : 1));
  const board = rows.map((p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, k: p.k, d: p.d, a: p.a, score: p.score, heads: p.heads,
    shots: p.shots, hits: p.hits, dmg: Math.round(p.dmg), best: p.best, obj: p.obj, out: one ? !inn(p) : p.out, w: p.w, secs: there(p),
    waves: horde ? Math.max(0, M.waves - p.w0) : 0, bosses: horde ? Math.max(0, M.bosses - p.b0) : 0, awards: [] }));
  giveAwards(board);
  return { mode: H.set.mode, reason, winner: winnerOf(reason, present), teamScore: { 1: H.score[1], 2: H.score[2] }, waves: M.waves, bosses: M.bosses, secs, board, ...(H.form && M.worth > M.tags && { worth: r3(M.worth / M.tags) }) };
}

// ---------- damage, tags, energy ----------
function gain(p, amt, why) {
  const got = Math.min(amt, RULES.energyMax - p.energy);
  if (got <= 0) return;
  p.energy += got;
  if (!p.bot) emit('energy', { id: p.id, amt: got, why });
}
/** Free For All is ranked by tags alone, so only tags score there; elsewhere assists and objectives count too. */
function addScore(p, pts, tag) { if (tag || H.set.mode !== 'ffa') p.score += pts; }
function leaderNow() {
  if (mode().teams) return H.score[1] > H.score[2] ? 't1' : H.score[2] > H.score[1] ? 't2' : null;
  if (H.set.mode !== 'ffa') return null;
  let top = null, tie = false;
  for (const p of H.players.values()) {
    if (!top || p.k > top.k) { top = p; tie = false; } else if (p.k === top.k) tie = true;
  }
  return top && top.k > 0 && !tie ? top.id : null;
}
/** The new leader when the lead changed hands (a tie changes nothing). The old leader is told here. */
function leadChange() {
  const lead = leaderNow();
  if (!lead || lead === M.leader) return null;
  if (M.leader) say('lead_lost', M.leader);
  M.leader = lead;
  return lead;
}
/** One line per tag for the tagger, most important first, so the announcer never talks over herself. */
function announceTag(killer, v, first) {
  const lead = leadChange(), streak = STREAKS.find((s) => s.n === killer.streak), payback = killer.lastKiller === v.id;
  if (payback) killer.lastKiller = null;
  if (first) { say('first'); return; }
  if (streak) say(streak.line, killer.id);
  else if (payback) say('payback', killer.id);
  else if (lead === killer.id) say('lead_taken', killer.id);
  if (lead && lead !== killer.id) say('lead_taken', lead);
}
function down(v, by, src, head) {
  const killer = by && by !== v ? by : null, assists = []; let worth = 1;
  v.alive = false; v.hp = 0; v.d++; v.streak = 0; v.shield = 0; v.armor = 0; v.shieldUntil = 0; v.overUntil = 0; v.blindUntil = 0; v.ads = false;
  v.respawnAt = H.now + (H.form && v.bot && H.world === 'ar' ? BOT_BACK : RULES.respawn); v.downAt = H.now;
  for (const [id, t] of v.hurtBy) {
    const q = H.players.get(id);
    if (!q || q === killer || H.now - t > RULES.assistWindow || !isFoe(q, v)) continue;
    q.a++; addScore(q, PTS.assist, false); gain(q, RULES.energyPerAssist, 'assist'); assists.push(id);
  }
  v.hurtBy.clear();
  let first = false;
  if (killer) {
    killer.k++; killer.streak++; killer.best = Math.max(killer.best, killer.streak);
    if (head) killer.heads++;
    addScore(killer, PTS.tag, true); gain(killer, RULES.energyPerTag, 'tag');
    if (H.set.mode === 'team') H.score[killer.team]++;
    first = !M.firstTag; M.firstTag = true;
    v.lastKiller = killer.id;
    if (H.form && !killer.bot && v.bot) { worth = worthNow(); M.worth += worth; M.tags++; onTag(H.form); } else if (H.form && killer.bot && !v.bot) onDown(H.form);
  }
  emit('kill', { by: killer ? killer.id : v.id, to: v.id, src, head: !!head && !!killer, streak: killer ? killer.streak : 0, assists, first, ...(worth > 1 && { worth }) });
  if (killer) announceTag(killer, v, first);
  if (v.wave) {
    v.respawnAt = Infinity; v.removeAt = H.now + CORPSE_S;
    if (killer && !killer.bot && killer.alive) killer.hp = Math.min(RULES.hp, killer.hp + PERKS.siphon.heal * perkN('siphon'));
    if (v.boss) { M.bosses++; H.ents.wave.boss = null; say('boss_down'); }
  } else if (livesOf(H.set)) {              // Last Stand and one-life rounds: out of lives is out
    v.lives = Math.max(0, v.lives - 1);
    if (!v.lives) { v.out = true; v.outAt = H.now; v.respawnAt = Infinity; }
  }
  checkLimit();
}
/** Apply damage. from === to: own explosive (already halved by the caller). A shield soaks first, but pen x SHIELD_PEN of a
 *  blaster's hit gets past it (explosives and turrets: nothing does). What a shield cannot take goes to health. Spawn guard, friends
 *  and players who lost their connection take nothing. In a one-life round everything that hits a player counts
 *  RULES.oneLifeDmg. Returns the points that landed. */
function damage(from, to, amt, src, zone, pen = 0) {
  if (!to || !to.alive || !(amt > 0) || H.now < to.guardUntil) return 0;
  if (from !== to && (to.away || !isFoe(from, to))) return 0;
  if (oneLife(H.set)) amt *= RULES.oneLifeDmg;
  const past = to.shield > 0 ? amt * pen * SHIELD_PEN : 0;
  const absorbed = Math.min(to.shield, amt - past), taken = Math.min(to.hp, amt - absorbed);
  to.shield -= absorbed; to.hp -= taken; to.hurtAt = H.now;
  if (to.shield < 0.5) { to.shield = 0; to.shieldUntil = 0; }
  if (to.armor > to.shield) to.armor = to.shield;         // a timed shield on top of the armor is shot away first
  if (from !== to) { to.hurtBy.set(from.id, H.now); from.dmg += absorbed + taken; }
  const dead = to.hp < 0.01;
  emit('dmg', { to: to.id, by: from.id, amt: Math.max(1, Math.round(amt)), src, zone, hp: dead ? 0 : Math.ceil(to.hp), absorbed: Math.round(absorbed) });
  if (dead) down(to, from, src, zone === 'head');
  else if (to.boss) bossCalls(to);
  return absorbed + taken;
}

// ---------- fire ----------
/** Token bucket per weapon (v1 p.tok): the legal cadence, tolerant of packets that arrive in a bunch (FIRE_SLACK s of
 *  them). A slow blaster (a gap of FIRE_SLACK s or more) holds one shot and SLOW_SLACK s on top, never a second shot:
 *  two Longshot or Scatter pulls cannot land together, whatever a client does with its swaps. Drones have no network
 *  to forgive: they keep at most one tick of credit, so a rested drone can never double-tap a Longshot. t: when the shot
 *  was fired, so that shots a bad line held up and brings in one go all count. */
function takeToken(p, w, t = H.now) {
  const n = w.burst || 1;                  // a burst is that many shots a gap, and the bucket holds one whole burst
  const cap = n * (p.bot ? 1 + STEP / w.gap : w.gap >= FIRE_SLACK ? 1 + SLOW_SLACK / w.gap : Math.max(2, Math.ceil(FIRE_SLACK / w.gap) + 1));
  const had = p.tokAt[w.id] === undefined ? (p.bot ? n : cap) : Math.min(cap, p.tok[w.id] + (Math.max(0, t - p.tokAt[w.id]) / w.gap) * n * (p.bot ? 1 : 1.03));
  const ok = had >= 1 - 1e-9;
  p.tokAt[w.id] = Math.max(t, p.tokAt[w.id] === undefined ? t : p.tokAt[w.id]);
  p.tok[w.id] = ok ? had - 1 : had;
  return ok;
}
/** Line of sight for a hit claim. People shoot at what they saw a moment ago, so the victim (and the shooter) are
 *  also tried where they stood up to a third of a second back. Drones shoot from exact positions. tv, from: a claim that
 *  says when its picture was taken - the victim as they stood then, seen from the place the shot was fired at. */
function sees(a, b, tv = null, from = a) {
  if (H.world !== 'sim') return !(a.bot && apart(a, b));             // what a person hits his own phone has judged, by the picture of that moment
  if (tv !== null) return [tv, tv - STEP, tv + STEP].some((t) => { const q = whereAt(b, t); return Arena.canSee('sim', from.x, from.z, q.x, q.z); });
  if (Arena.canSee('sim', a.x, a.z, b.x, b.z)) return true;
  if (a.bot) return false;
  for (let k = 1; k < 6; k += 2) {
    const hb = b.hist[k], ha = a.hist[k];
    if (hb && (Arena.canSee('sim', a.x, a.z, hb.x, hb.z) || (ha && Arena.canSee('sim', ha.x, ha.z, hb.x, hb.z)))) return true;
  }
  return false;
}
/** Last Stand drones carry more health than a player (WAVE_HP) to outlast blasters: some blasters count for more against them
 *  (WEAPONS stand), and gear does to them what it always did. */
const punch = (w, v) => (v.wave ? w.stand || 1 : 1);
const tough = (v) => (v.boss ? BOSS_TOUGH : v.wave ? WAVE_HP / RULES.hp : 1);
/** How much bigger than a player this record's body and head are (a boss: BOSSES size). */
const sizeOf = (v) => (v.boss ? bossOf(v.boss).size : 1);
/** Host distance to a claimed victim (a foe, or an upgrade target), or -1 when the claim cannot be true. Every
 *  allowance for the body grows with a boss's size. ft, tv: when it was fired and the moment of the picture it was aimed
 *  at, so both stand where they stood then (null: where they stand now). */
function claimDist(p, w, v, c, yaw, ft = null, tv = null) {
  if (!v || v === p || !v.alive || v.away || !(isFoe(p, v) || v.perk) || H.now < v.guardUntil) return -1;
  const from = whereAt(p, ft), to = whereAt(v, tv), dist = U.dist2(from.x, from.z, to.x, to.z), s = sizeOf(v);
  if (H.world !== 'sim') {
    if (v.bot) return dist <= w.range * 1.15 + 2 * s + gpsSlack(p, 15) ? dist : -1;
    // two real people (v1): camera and compass picked the victim; GPS may only veto while both fixes are live
    const strict = H.set.hit === 'gps' || (H.set.hit === 'both' && foesOf(p).length > 1);
    const live = liveFix(p) && liveFix(v), slack = p.acc + v.acc;
    if (strict && live && dist > w.range + slack + 10) return -1;
    // how far away they stood, the camera saw better than two phones that are fifteen metres wrong each: a blast across the room is a whole
    // blast. It is believed as far as both phones can be wrong
    const told = num(c.dist, dist);
    return U.clamp(told, live ? Math.max(0, dist - slack) : 0, live ? dist + slack : Math.max(dist, w.range));
  }
  if (dist > w.range * 1.15 + 2 * s) return -1;
  if (Math.abs(num(c.dist, dist) - dist) > 4 * s + dist * 0.15) return -1;
  if (dist > 2.5 * s && Math.abs(U.angDiff(U.bearing(from.x, from.z, to.x, to.z), yaw)) > 10 + w.spreadHip * 2 + Math.atan2(3 * s, dist) / U.DEG) return -1;
  return sees(p, v, tv, from) ? dist : -1;
}
/** from: the place the shot was fired at. */
function turretClaim(p, w, id, from) {
  const u = H.ents.turrets.find((t) => t.id === id), o = u ? H.players.get(u.owner) : null;
  if (!u || o === p || (o && !isFoe(p, o)) || U.dist2(from.x, from.z, u.x, u.z) > w.range * 1.15 + 2) return null;
  const open = H.world !== 'sim' || Arena.los('sim', from.x, EYE, from.z, u.x, TURRET_Y, u.z) || Arena.los('sim', from.x, EYE, from.z, u.x, TURRET_Y + 0.4, u.z);
  return open ? u : null;
}
function shotEvent(p, w, d, hits, stop) {
  const wall = Arena.ray(H.world, p.x, EYE, p.z, d[0], d[1], d[2], w.range);
  emit('shot', { by: p.id, w: w.id, o: P3(p.x, EYE, p.z), d: D3(d), len: r2(Math.min(wall.t, stop)), n: w.pellets, hits });
}
/** Where a claimed hit counts as landing (SPEC 14.2): the zones there are, anything else is the body; so is a real person
 *  found through the camera, and an upgrade target has no zones. */
const hitZone = (v, z) => ((z === 'head' || own(ZONES, z)) && !v.perk && (H.world === 'sim' || v.bot) ? z : 'body');
/** {t:'swing', heavy, yaw, hits:[one at most]} - the blade (SPEC 14.5), told when the swing lands. The host holds it to
 *  its cadence, reach, a foe and sight; in the real world it never touches a person. From behind it counts double. */
function onSwing(p, m) {
  if (H.phase !== 'play' || M.ending || !p.alive) return;
  const w = WEAPONS[BLADE], heavy = m.heavy === true, blow = heavy ? w.heavy : w, ft = firedAt(m), t = ft === null ? H.now : ft;
  if (t < p.swingAt - SLOW_SLACK) return;
  p.swingAt = Math.max(t, p.swingAt) + (heavy ? w.heavy.gap - w.heavy.wind : w.gap);   // from here to when the next one can land
  p.w = BLADE; p.guardUntil = p.easyUntil = 0;
  const yaw = U.wrap360(num(m.yaw, p.yaw)), c = Array.isArray(m.hits) ? m.hits[0] : null, v = c && typeof c === 'object' ? H.players.get(c.id) : null;
  const tv = v ? seenAt(p, c, ft) : null, ok = !!v && v !== p && v.alive && !v.away && (isFoe(p, v) || v.perk) && !(H.now < v.guardUntil) && !lifeBefore(v, c, m) && (H.world === 'sim' || v.bot);
  const from = whereAt(p, ft), to = ok ? whereAt(v, tv) : v, d = ok ? U.dist2(from.x, from.z, to.x, to.z) : 0, r = ok ? BODY_R * sizeOf(v) : 0;
  const near = ok && d - r <= w.range * BLADE_REACH && (d <= r + 0.5 || Math.abs(U.angDiff(U.bearing(from.x, from.z, to.x, to.z), yaw)) <= BLADE_CONE) && sees(p, v, tv, from);
  const zone = near ? hitZone(v, c.zone) : 'body';
  emit('swing', { by: p.id, heavy, hit: near ? { id: v.id, zone, p: P3(v.x, HIT_Y[zone] * sizeOf(v), v.z) } : null });
  if (!near) return;
  if (v.perk) { takePerk(p, v); return; }
  const over = (H.now < p.overUntil ? OVER_MUL : 1) * (1 + PERKS.overclock.dmg * perkN('overclock'));
  const back = Math.abs(U.angDiff(yaw, v.yaw)) <= BLADE_BACK ? 2 : 1;
  damage(p, v, blow.dmg * zoneMul(w, zone) * punch(w, v) * back * over, w.id, zone, w.pen);
}
/** One trigger pull from a client: every pellet's claim is checked, damage is summed per target. A pellet on an
 *  upgrade target takes the upgrade instead (the first one, if the pattern covers two). A shot counts from the moment it was
 *  fired: one from before its shooter went down still lands, whatever its way to here takes (up to NET.lookBack). */
function onFire(p, m) {
  const ft = firedAt(m);
  if (H.phase !== 'play' || M.ending || !(p.alive || (ft !== null && ft - wayOf(p) < p.downAt))) return;
  const w = own(WEAPONS, m.w) && p.slots.includes(m.w) ? gun(p, m.w) : null;
  if (!w || !takeToken(p, w, ft === null ? H.now : ft)) return;
  p.w = w.id; p.guardUntil = p.easyUntil = 0; p.shots++;
  const yaw = U.wrap360(num(m.yaw, p.yaw)), pitch = U.clamp(num(m.pitch, p.pitch), -89, 89);
  const over = (H.now < p.overUntil ? OVER_MUL : 1) * (1 + PERKS.overclock.dmg * perkN('overclock'));
  const claims = Array.isArray(m.hits) ? m.hits.slice(0, w.pellets) : [];
  if (H.world !== 'sim' && Number.isSafeInteger(m.n) && claims.length < w.pellets) { p.open = p.open.filter((q) => H.now - q.at <= LATE).slice(-7); p.open.push({ n: m.n, m, w, yaw, over, ft: ft === null ? H.now : ft, left: w.pellets - claims.length, at: H.now, hit: false }); }
  if (!land(p, w, claims, m, ft, yaw, over, (hits, reach) => shotEvent(p, w, U.dirFrom(yaw, pitch), hits, w.pellets === 1 ? reach : Infinity))) { if (H.world !== 'sim' && !claims.length) wentBy(p, m.near); return; }
  p.hits++; const o = p.open.length && p.open[p.open.length - 1]; if (o && o.m === m) o.hit = true;
}
/** near: [id, decimetres to the side]: the shooter's camera saw this round go past a real person of the other side. They are told, for the whistle; no oftener than every 0.15 s (SPEC 6.1.3). */
function wentBy(p, near) {
  const v = Array.isArray(near) && typeof near[0] === 'string' ? H.players.get(near[0]) : null, off = v && Number.isFinite(near[1]) ? Math.round(U.clamp(near[1], -25, 25)) : 0;
  if (!off || v === p || v.bot || p.bot || !v.alive || v.away || !isFoe(p, v) || H.now - v.nearAt < 0.15) return;
  v.nearAt = H.now; emit('near', { by: p.id, to: v.id, off });
}
/** {t:'late', n, hits} - what the open shot n has hit after all: the shooter's camera was still looking when it was fired
 *  (SPEC 11.2.1). Judged as the shot itself would have been, once, for the pellets it had left. */
function onLate(p, m) {
  const i = p.open.findIndex((q) => q.n === m.n), o = p.open[i];
  if (!o) return;
  p.open.splice(i, 1);
  if (H.phase !== 'play' || M.ending || H.now - o.at > LATE) return;
  if (land(p, o.w, Array.isArray(m.hits) ? m.hits.slice(0, o.left) : [], o.m, o.ft, o.yaw, o.over) && !o.hit) p.hits++;      // one trigger pull is one hit
}
/** Check these claims of one trigger pull, add them up per target and let them hurt. tell(hits, reach): before anybody is. -> has it hurt anybody? */
function land(p, w, claims, m, ft, yaw, over, tell = null) {
  const hits = [], tally = new Map(), from = whereAt(p, ft);
  let reach = Infinity, pick = null;
  for (const c of claims) {
    if (!c || typeof c !== 'object') continue;
    const u = typeof c.turret === 'string' ? turretClaim(p, w, c.turret, from) : null, v = u ? null : H.players.get(c.id);
    const tv = u ? null : seenAt(p, c, ft), dist = u ? U.dist2(from.x, from.z, u.x, u.z) : claimDist(p, w, v, c, yaw, ft, tv);
    if (dist < 0 || (v && lifeBefore(v, c, m))) continue;
    const zone = u ? 'body' : hitZone(v, c.zone), at = u || whereAt(v, tv), sum = tally.get(u || v) || { amt: 0, zone: 'body', top: 0, turret: !!u };
    reach = Math.min(reach, dist);
    hits.push(u ? { turret: u.id, zone: 'body', p: P3(u.x, TURRET_Y, u.z) } : { id: v.id, zone, p: P3(at.x, HIT_Y[zone] * sizeOf(v), at.z) });
    if (v && v.perk) { pick = pick || v; continue; }
    const amt = w.dmg * U.falloffMul(dist, w.falloff, w.range) * (u ? 1 : zoneMul(w, zone) * punch(w, v)) * over;
    if (v && v.bot && p.veil) p.struck.set(v.id, H.now);
    sum.amt += amt;
    if (sum.zone !== 'head' && (zone === 'head' || amt > sum.top)) { sum.zone = zone; sum.top = amt; }      // a pattern is told by its head hit, else by its best one
    tally.set(u || v, sum);
  }
  if (tell) tell(hits, reach);
  let landed = !!pick;
  if (pick) takePerk(p, pick);
  for (const [t, sum] of tally) landed = (sum.turret ? hurtTurret(t, sum.amt, p) : damage(p, t, sum.amt, w.id, sum.zone, w.pen) > 0) || landed;
  return landed;
}
/** Reloads and swaps are the client's business (it owns its ammunition); the host only tells the others, at most
 *  once per quarter second each so that a broken client cannot flood everyone's event stream. */
function tell(p, k, w) {
  if (H.now - p.toldAt[k] < TELL_GAP) return;
  p.toldAt[k] = H.now;
  emit(k, k === 'reload' ? { by: p.id, w, dur: r2(reloadTime(p, w)) } : { by: p.id, w });
}
function onReload(p, m) { if (H.phase === 'play' && p.alive && p.slots.includes(m.w)) tell(p, 'reload', m.w); }
function onSwap(p, m) { if (inMatch() && p.alive && carries(p, m.w)) { p.w = m.w; tell(p, 'swap', m.w); } }

// ---------- what the drone AI may do (SPEC 6.3) ----------
function botReload(bot) {
  if (H.phase !== 'play' || !bot || !bot.alive || bot.reloadUntil) return false;
  const w = gun(bot, bot.w), dur = reloadTime(bot, w.id);
  if (bot.ammo[w.id] >= w.mag) return false;
  bot.reloadUntil = H.now + dur; bot.reloadW = w.id;
  emit('reload', { by: bot.id, w: w.id, dur: r2(dur) });
  return true;
}
function botSwap(bot, id) {
  if (!inMatch() || !bot || !bot.alive || id === bot.w || !bot.slots.includes(id)) return false;
  bot.w = id; bot.reloadUntil = 0; bot.swapUntil = H.now + WEAPONS[id].draw;
  emit('swap', { by: bot.id, w: id });
  return true;
}
/** The most health one hit of a bot takes from a player who is alone (SPEC 6.3.1): nobody who is whole goes down before he knew of it. */
const ONCE = 0.8 * RULES.hp;
/** One trigger pull from a drone. The AI decides hit or miss; the host still owns cadence, ammunition (an empty
 *  magazine starts a reload), range, sight and spawn guard. Returns true when the shot went out. */
function botFire(bot, a) {
  if (H.phase !== 'play' || M.ending || !bot || !bot.alive || !a) return false;
  if (a.w !== bot.w && bot.slots.includes(a.w)) { botSwap(bot, a.w); return false; }
  const w = gun(bot, bot.w);
  if (!due(bot.swapUntil) || bot.reloadUntil) return false;
  if (bot.ammo[w.id] <= 0) { botReload(bot); return false; }
  if (!takeToken(bot, w)) return false;
  bot.ammo[w.id]--; bot.guardUntil = bot.easyUntil = 0; bot.shots++;
  const v = a.hit ? H.players.get(a.hit.id) : null;
  const dist = v && v.alive && !v.away && isFoe(bot, v) && !(H.now < v.guardUntil) ? U.dist2(bot.x, bot.z, v.x, v.z) : -1;
  if (dist < 0 || dist > w.range || !sees(bot, v)) {
    shotEvent(bot, w, U.dirFrom(num(a.yaw, bot.yaw), U.clamp(num(a.pitch, bot.pitch), -89, 89)), [], Infinity);
    return true;
  }
  const head = a.hit.zone === 'head', y = head ? HEAD_Y : CHEST_Y, len = Math.hypot(v.x - bot.x, y - EYE, v.z - bot.z) || 1;
  const n = w.pellets === 1 ? 1 : Math.max(1, Math.round(w.pellets * U.clamp(1.15 - dist / w.range, 0.2, 1) * (0.5 + 0.5 * H.rng())));
  const hits = [];
  for (let i = 0; i < n; i++) hits.push({ id: v.id, zone: head ? 'head' : 'body', p: P3(v.x, y, v.z) });
  shotEvent(bot, w, [(v.x - bot.x) / len, (y - EYE) / len, (v.z - bot.z) / len], hits, w.pellets === 1 ? len : Infinity);
  // in a drone's hands every blaster of a family is worth the same a second (BOT_DMG), so what it carries sets its style, not how long a person lasts
  let amt = n * botDmg(w) * U.falloffMul(dist, w.falloff, w.range) * (head ? botHead(w) : 1) * (H.now < bot.overUntil ? OVER_MUL : 1);
  if (!v.bot && !bot.boss && H.set.mode !== 'horde' && alone()) amt = Math.min(amt, ONCE / (oneLife(H.set) ? RULES.oneLifeDmg : 1));
  if (damage(bot, v, amt, w.id, head ? 'head' : 'body', w.pen) > 0) bot.hits++;
  return true;
}
const api = {
  H,
  foes: (p) => (p ? foesOf(p) : []),
  alone,
  canSee: (a, b) => !!a && !!b && Arena.canSee(H.world, a.x, a.z, b.x, b.z) && !(M.smoke.length && smoky(a, b)) && !apart(a, b),
  fire: botFire,
  use: (bot, g, at) => useGadget(bot, { ...(at || {}), g }),
  reload: botReload,
  swap: botSwap,
  room, eyes: () => (alone() ? eyes() : null), posts,
  /** He stands there from now on, whole and at once: his figure appears there, nothing of it is seen on the way. */
  set(p, x, z, to) { const h = to || humans().find((q) => !q.away); p.away = false; place(p, x, z, h ? U.bearing(x, z, h.x, h.z) : p.yaw); },
};

// ---------- gadgets ----------
/** Real world: does a real thing keep what `by` did at (x, y, z) from q? Only this phone's own room is known here: what a guest throws lies in his, and goes off
 *  as it always did. Only for bots and the player whose phone this is; chest and head both have to be behind it. */
function shelter(by, q, x, y, z) {
  const mine = (p) => p.bot || p.id === selfId(), R = eyes(); if (!R || (by && !mine(by)) || q.perk || !mine(q)) return false; const s = sizeOf(q);
  return R.between(x, y, z, q.x, CHEST_Y * s, q.z) && R.between(x, y, z, q.x, EYE * s, q.z);
}
/** A legal ground spot for a thrown or placed gadget: pulled inside the gadget's range, clear of anything
 *  solid and inside the fence (sim), or inside the play radius around the centre (real world). */
function spotFor(p, g, x, z, r) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  let dx = x - p.x, dz = z - p.z;
  const d = Math.hypot(dx, dz);
  if (d > g.range) { dx *= g.range / d; dz *= g.range / d; }
  x = p.x + dx; z = p.z + dz;
  if (H.world === 'sim') return Arena.collide('sim', x, z, r);
  const far = U.dist2(x, z, H.centre.x, H.centre.z);
  if (far <= Arena.AR_RADIUS) return { x, z };                             // a person may stand anywhere in the big circle, so a gadget may land there
  return { x: H.centre.x + ((x - H.centre.x) * Arena.AR_RADIUS) / far, z: H.centre.z + ((z - H.centre.z) * Arena.AR_RADIUS) / far };
}
/** {g, x, z, yaw, pitch} from a client or a drone. Returns true when the gadget was used (energy spent). */
function useGadget(p, m) {
  if (H.phase !== 'play' || M.ending || !p || !p.alive || !m || !own(GADGETS, m.g)) return false;
  const g = GADGETS[m.g];
  if (p.energy < g.cost || !due(p.gadgetAt)) return false;
  const spot = g.aim === 'spot' ? spotFor(p, g, m.x, m.z, g.id === 'turret' ? TURRET_R : 0.3) : null;
  if (g.aim === 'spot' && !spot) return false;
  p.energy -= g.cost; p.gadgetAt = H.now + GADGET_GAP;
  if (spot && p.bot && room()) inRoom(spot);                                   // not into the wardrobe
  const up = H.world === 'ar' && !p.bot ? U.clamp(num(m.y, 0), 0, LIE_MOST) : 0;      // how high it lies: on a table (the phone of the thrower has seen it come to rest there)
  if (g.id === 'shield') {
    p.shield = g.absorb + p.armor; p.shieldUntil = H.now + g.dur;
    emit('gadget', { by: p.id, g: g.id, dur: g.dur });
    return true;
  }
  p.guardUntil = p.easyUntil = 0;           // going on the attack ends any protection, like firing
  if (g.id === 'flash' || g.id === 'nade') {
    H.fx.push({ kind: g.id, owner: p.id, x: spot.x, y: BLAST_Y + up, z: spot.z, at: H.now + g.flight + g.fuse });
    emit('gadget', { by: p.id, g: g.id, from: P3(p.x, EYE - 0.2, p.z), to: P3(spot.x, up, spot.z), dur: g.flight, fuse: g.fuse });
  } else if (g.id === 'rocket') launchRocket(p, g, m);
  else if (g.id === 'turret') placeTurret(p, g, spot);
  else callStrike(p, g, spot);
  return true;
}
/** The wall the rocket will hit is known at launch; on the way it only watches for foes coming close. */
function launchRocket(p, g, m) {
  const d = U.dirFrom(U.wrap360(num(m.yaw, p.yaw)), U.clamp(num(m.pitch, p.pitch), -89, 89)), y = EYE - 0.12;
  let far = Arena.ray(H.world, p.x, y, p.z, d[0], d[1], d[2], g.range).t;
  if (H.world === 'ar') {                                                     // the real wall: a person's phone says how far it is, for a bot this one is asked. It can only be nearer
    const R = p.bot ? room() : null, t = R ? R.ray([p.x, y, p.z], d, g.range) : num(m.far, Infinity); if (t !== null && (!p.bot || t > 0.6)) far = Math.min(far, Math.max(0.3, t));
  }
  const maxT = far / g.speed;
  H.fx.push({ kind: 'rocket', owner: p.id, o: [p.x, y, p.z], d, t: 0, t0: H.now, maxT, speed: g.speed });
  emit('gadget', { by: p.id, g: g.id, from: P3(p.x, y, p.z), d: D3(d), speed: g.speed, maxT: r2(maxT) });
}
function placeTurret(p, g, spot) {
  const old = H.ents.turrets.findIndex((u) => u.owner === p.id);
  if (old >= 0) endTurret(old, 'expire');   // one turret each
  const u = { id: 't' + (++turretSeq), owner: p.id, team: p.team, x: spot.x, z: spot.z, yaw: U.bearing(p.x, p.z, spot.x, spot.z),
    hp: g.hp, until: H.now + g.life, next: H.now + TURRET_ARM, tgt: null };
  H.ents.turrets.push(u);
  emit('gadget', { by: p.id, g: g.id, to: P3(u.x, 0, u.z), id: u.id });
  say('turret_up', p.id);
}
function callStrike(p, g, spot) {
  for (let i = 0; i < g.blasts; i++) {      // the first blast lands on the mark, the rest scatter around it
    const a = H.rng() * Math.PI * 2, off = i ? g.radius * STRIKE_SCATTER * Math.sqrt(H.rng()) : 0;
    const raw = { x: spot.x + Math.cos(a) * off, z: spot.z + Math.sin(a) * off }, at = H.world === 'sim' ? Arena.collide('sim', raw.x, raw.z, 0.3) : raw;
    H.fx.push({ kind: 'strike', owner: p.id, x: at.x, y: BLAST_Y, z: at.z, mark: spot, at: H.now + g.warn + (g.blasts > 1 ? (i * g.spreadT) / (g.blasts - 1) : 0) });
  }
  emit('gadget', { by: p.id, g: g.id, to: P3(spot.x, 0, spot.z), dur: g.warn });
  let ownIn = false;
  for (const q of everyone()) {             // "take cover" only for those the strike can hurt: in the real world never its caller (SPEC 13.14)
    if (!q.alive || q.away || U.dist2(q.x, q.z, spot.x, spot.z) > g.radius) continue;
    if (q === p ? H.world !== 'sim' : !isFoe(p, q) || (unplaced(p, q) && farFrom(q, spot.x, spot.z))) continue;
    ownIn = ownIn || q === p;
    say('strike_in', q.id);
  }
  if (!ownIn) say('strike_out', p.id);
}
/** What a blast leaves in the air hides, for bots as for people: a ball `share` of its reach across for `secs` (what the effect draws thick, src/render/fx.js). No bot sees through it.
 *  Not in Last Stand: its waves are priced without (with it a squad gets as far as the second boss half as often). */
const SMOKE = { share: 0.26, most: 2.2, secs: 1.4 };
function smoky(a, b) {
  for (const s of M.smoke) {
    if (s.until <= H.now) continue;
    const dx = b.x - a.x, dz = b.z - a.z, l = dx * dx + dz * dz, k = l > 1e-6 ? U.clamp(((s.x - a.x) * dx + (s.z - a.z) * dz) / l, 0, 1) : 0;
    if (Math.hypot(a.x + dx * k - s.x, a.z + dz * k - s.z) < s.r) return true;
  }
  return false;
}
/** An explosion: foes take U.blastDmg, the owner half of it, friends nothing. Solid things give shelter on the range.
 *  aim: where it was thrown or called (an airstrike's mark; otherwise the blast itself) - all that counts between two
 *  people the rules cannot place (unplaced). */
function blast(owner, src, x, y, z, radius, dmg, aim) {
  if (alone() && H.set.mode !== 'horde') { M.smoke = M.smoke.filter((s) => s.until > H.now); M.smoke.push({ x, z, r: Math.min(SMOKE.most, radius * SMOKE.share), until: H.now + SMOKE.secs }); }
  const by = Math.max(y, BLAST_Y), open = (tx, ty, tz) => H.world !== 'sim' || Arena.los('sim', x, by, z, tx, ty, tz), to = aim || { x, z };
  for (const q of everyone()) {
    if (!q.alive || (q === owner ? H.world === 'ar' : !isFoe(owner, q))) continue;    // real world: nobody can step back from their own blast (SPEC 13.14)
    if (unplaced(owner, q) && farFrom(q, to.x, to.z)) continue;
    const d = Math.hypot(q.x - x, q.z - z, by - U.clamp(by, 0.2, 1.5));
    if (d >= radius || !(open(q.x, CHEST_Y, q.z) || open(q.x, EYE, q.z)) || shelter(owner, q, x, by, z)) continue;
    damage(owner, q, U.blastDmg(d, radius, dmg) * (q === owner ? SELF_BLAST : 1) * tough(q), src, 'body');
  }
  for (const u of H.ents.turrets.slice()) {
    const o = H.players.get(u.owner), d = U.dist2(u.x, u.z, x, z);
    if (o === owner || (o && !isFoe(owner, o)) || d >= radius || !open(u.x, TURRET_Y, u.z)) continue;
    hurtTurret(u, U.blastDmg(d, radius, dmg), owner);
  }
}
function flashBang(f, o) {
  const g = GADGETS.flash;
  emit('boom', { kind: 'flash', p: P3(f.x, f.y, f.z), r: g.radius });
  for (const q of everyone()) {
    if (!q.alive || q.away || q.perk || H.now < q.guardUntil || U.dist2(q.x, q.z, f.x, f.z) > g.radius) continue;
    if (H.world !== 'sim' && (q === o || (unplaced(o, q) && farFrom(q, f.x, f.z)))) continue;   // real world: never the thrower - nobody can step back from their own flash either
    if (H.world === 'sim' ? !Arena.los('sim', f.x, f.y, f.z, q.x, EYE, q.z) : shelter(o, q, f.x, f.y, f.z)) continue;
    const dur = g.blind * (q === o || !isFoe(o, q) ? 0.5 : 1);     // friends (and the thrower) recover in half the time
    q.blindUntil = Math.max(q.blindUntil, H.now + dur);
    emit('blind', { id: q.id, dur: r2(dur) });
  }
}
/** Advance a rocket by one tick. True when it went off. */
function flyRocket(f, o) {
  const g = GADGETS.rocket, t1 = Math.min(H.now - f.t0, f.maxT);
  const at = (t) => [f.o[0] + f.d[0] * f.speed * t, f.o[1] + f.d[1] * f.speed * t, f.o[2] + f.d[2] * f.speed * t];
  let hit = null;
  for (let s = 1; s <= 4 && !hit; s++) {    // sub-steps: 30 m/s is 2 m a tick
    const c = at(f.t + ((t1 - f.t) * s) / 4);
    for (const q of everyone()) {
      if (!q.alive || q.away || !isFoe(o, q) || unplaced(o, q)) continue;     // nobody knows whether it passes that person: no fuse, the blast decides
      const s = sizeOf(q), qy = U.clamp(c[1], 0.3, 1.5 * s);
      if (Math.hypot(q.x - c[0], qy - c[1], q.z - c[2]) > ROCKET_PROX * s) continue;
      if (H.world === 'sim' ? !Arena.los('sim', c[0], c[1], c[2], q.x, qy, q.z) : shelter(o, q, c[0], c[1], c[2])) continue;      // it would do nothing to them, as in blast()
      hit = c; break;
    }
  }
  f.t = t1;
  if (!hit && t1 < f.maxT - 1e-6) return false;
  const c = hit || at(Math.max(0, f.maxT - 0.25 / f.speed));       // just short of the wall, so the blast is in the open
  emit('boom', { kind: 'rocket', p: P3(c[0], Math.max(c[1], 0.1), c[2]), r: g.radius });
  blast(o, 'rocket', c[0], c[1], c[2], g.radius, g.dmg);
  return true;
}
function tickFx() {
  for (const f of H.fx.slice()) {
    const o = H.players.get(f.owner);
    let done = !o;
    if (o && f.kind === 'rocket') done = flyRocket(f, o);
    else if (o && due(f.at)) {
      done = true;
      if (f.kind === 'flash') flashBang(f, o);
      else {
        const g = GADGETS[f.kind], r = f.kind === 'strike' ? g.radius * STRIKE_BLAST : g.radius;
        emit('boom', { kind: f.kind, p: P3(f.x, f.y, f.z), r: r2(r) });
        blast(o, f.kind, f.x, f.y, f.z, r, g.dmg, f.mark);
      }
    }
    if (done) { const i = H.fx.indexOf(f); if (i >= 0) H.fx.splice(i, 1); }
  }
}

// ---------- turrets ----------
function endTurret(i, op) { const u = H.ents.turrets.splice(i, 1)[0]; emit('turret', { op, id: u.id }); }
function hurtTurret(u, amt, by) {
  const i = H.ents.turrets.indexOf(u);
  if (i < 0 || !(amt > 0)) return false;
  u.hp -= amt;
  if (u.hp > 0) return true;
  endTurret(i, 'die');
  emit('boom', { kind: 'turret', p: P3(u.x, TURRET_Y, u.z), r: 2 });
  gain(by, 1, 'turret');
  return true;
}
function turretTarget(u, o, g) {
  let best = null, bd = g.reach;
  for (const q of H.players.values()) {
    if (!q.alive || q.away || H.now < q.guardUntil || !isFoe(o, q)) continue;
    const d = U.dist2(u.x, u.z, q.x, q.z);
    if (d >= bd) continue;
    if (H.world === 'sim' && !Arena.los('sim', u.x, TURRET_Y + 0.2, u.z, q.x, CHEST_Y, q.z) && !Arena.los('sim', u.x, TURRET_Y + 0.2, u.z, q.x, EYE, q.z)) continue;
    if (H.world !== 'sim' && shelter(o, q, u.x, TURRET_Y + 0.2, u.z)) continue;
    bd = d; best = q;
  }
  return best;
}
/** Turrets sweep while idle, turn onto the nearest visible foe, take a moment to lock, then fire in a steady rhythm.
 *  They miss more at the edge of their reach, so running is an answer as well as shooting them. */
function tickTurrets() {
  const g = GADGETS.turret;
  for (let i = H.ents.turrets.length - 1; i >= 0; i--) {
    const u = H.ents.turrets[i], o = H.players.get(u.owner);
    if (!o || due(u.until)) { endTurret(i, 'expire'); continue; }
    const q = turretTarget(u, o, g);
    if (!q) { u.tgt = null; u.yaw = U.wrap360(u.yaw + 40 * STEP); continue; }
    if (u.tgt !== q.id) { u.tgt = q.id; u.next = Math.max(u.next, H.now + TURRET_LOCK); }
    const want = U.bearing(u.x, u.z, q.x, q.z), turn = TURRET_TURN * STEP;
    u.yaw = U.wrap360(u.yaw + U.clamp(U.angDiff(want, u.yaw), -turn, turn));
    if (!due(u.next) || Math.abs(U.angDiff(want, u.yaw)) > 8) continue;
    u.next = H.now + g.gap;
    const hit = H.rng() < 0.85 - 0.35 * (U.dist2(u.x, u.z, q.x, q.z) / g.reach), side = hit ? 0 : (H.rng() < 0.5 ? -0.9 : 0.9);
    emit('turret', { op: 'fire', id: u.id, to: P3(q.x + side, CHEST_Y, q.z + side * 0.5), hit });
    if (hit) damage(o, q, g.dmg * tough(q), 'turret', 'body');
  }
}

// ---------- supply drops ----------
function callDrop() {
  if (H.ents.drops.length >= DROP_MAX) return;
  const free = Arena.ARENA.drops.filter((s) => !H.ents.drops.some((d) => U.dist2(d.x, d.z, s.x, s.z) < 1));
  if (H.world === 'sim' && !free.length) return;
  const at = H.world === 'sim' ? U.pick(H.rng, free) : Arena.randomOpen('ar', H.rng, H.centre, Math.min(14, space().radius * 0.7));
  const d = { id: 'd' + (++dropSeq), kind: U.pick(H.rng, Object.keys(DROPS)), x: at.x, z: at.z, state: 'falling', landAt: H.now + DROP_ETA, until: 0 };
  inRoom(d); H.ents.drops.push(d);
  emit('drop', { op: 'call', id: d.id, kind: d.kind, x: r2(d.x), z: r2(d.z), eta: DROP_ETA });
  say('drop');
}
function takeDrop(p, d) {
  const k = DROPS[d.kind];
  if (d.kind === 'energy') gain(p, k.give, 'drop');
  else if (d.kind === 'health') {
    p.hp = Math.min(RULES.hp, p.hp + k.heal);
    p.shield = Math.max(p.shield, k.shield + p.armor); p.shieldUntil = Math.max(p.shieldUntil, H.now + MED_SHIELD_S);
  } else p.overUntil = H.now + k.dur;
  emit('drop', { op: 'pick', id: d.id, kind: d.kind, x: r2(d.x), z: r2(d.z), by: p.id });
}
function tickDrops() {
  if (due(M.dropAt)) { M.dropAt = H.now + U.rand(H.rng, RULES.dropEvery[0], RULES.dropEvery[1]); callDrop(); }
  for (let i = H.ents.drops.length - 1; i >= 0; i--) {
    const d = H.ents.drops[i];
    if (d.state === 'falling') {
      if (due(d.landAt)) { d.state = 'ground'; d.until = H.now + DROP_LIFE; emit('drop', { op: 'land', id: d.id, kind: d.kind, x: r2(d.x), z: r2(d.z) }); }
      continue;
    }
    let taker = null, bd = Infinity;
    for (const q of H.players.values()) {   // wave drones leave the humans' supplies alone
      if (!q.alive || q.away || q.wave) continue;
      const dd = U.dist2(q.x, q.z, d.x, d.z), reach = DROP_REACH + gpsSlack(q, 10);
      if (dd <= reach && dd < bd) { bd = dd; taker = q; }
    }
    if (taker) takeDrop(taker, d);
    if (taker || due(d.until)) H.ents.drops.splice(i, 1);
  }
}

// ---------- Hold The Zone ----------
/** Mark a zone. The first one is the middle of the range (fair to both spawns); later ones are somewhere else. */
function newZone(prev) {
  let at = { x: 0, z: 0 };
  if (H.world !== 'sim') {
    const reach = Math.min(12, space().radius * 0.6), apart = reach * 0.66;      // a zone stays within reach of the space
    at = Arena.randomOpen('ar', H.rng, H.centre, reach);
    for (let n = 0; prev && n < 8 && U.dist2(at.x, at.z, prev.x, prev.z) < apart; n++) at = Arena.randomOpen('ar', H.rng, H.centre, reach);
  } else if (prev) at = U.pick(H.rng, Arena.ARENA.zones.filter((s) => U.dist2(s.x, s.z, prev.x, prev.z) > 1));
  if (H.world !== 'sim') at = inRoom({ x: at.x, z: at.z });
  H.ents.zone = { x: at.x, z: at.z, r: H.world === 'sim' ? MODES.zone.zoneR : Math.min(MODES.zone.zoneR, r1(space().radius * 0.3)), owner: 0, cap: 0, prog: 0, contested: false, moveAt: H.now + MODES.zone.zoneMove, bank: 0 };
  emit('zone', { op: 'move', team: 0, x: r2(at.x), z: r2(at.z) });
  if (prev) say('zone_move');
}
function captureZone(z, team, cappers) {
  const prev = z.owner;
  z.owner = team; z.cap = 0; z.prog = 0; z.bank = 0;
  for (const p of cappers) { p.obj += 5; addScore(p, PTS.zone * 5, false); }
  emit('zone', { op: 'cap', team, x: r2(z.x), z: r2(z.z) });
  say('zone_ours', 't' + team);
  if (!prev) return;
  emit('zone', { op: 'lost', team: prev, x: r2(z.x), z: r2(z.z) });
  say('zone_lost', 't' + prev);
}
function scoreZone(z, holders) {
  z.bank += STEP;
  while (z.bank >= 1 - 1e-6) {
    z.bank -= 1; H.score[z.owner]++;
    for (const p of holders) { p.obj++; addScore(p, PTS.zone, false); }
    const lead = leadChange();
    if (lead) say('lead_taken', lead);
    checkLimit();
  }
}
/** Stand in the zone alone for CAPTURE_S to take it; the owner scores a point a second while holding it uncontested. */
function tickZone() {
  if (due(H.ents.zone.moveAt)) newZone(H.ents.zone);
  const z = H.ents.zone, inside = { 1: [], 2: [] };
  for (const p of H.players.values()) {
    if (p.alive && !p.away && (p.team === 1 || p.team === 2) && U.dist2(p.x, p.z, z.x, z.z) <= z.r) inside[p.team].push(p);
  }
  const lone = inside[1].length && !inside[2].length ? 1 : inside[2].length && !inside[1].length ? 2 : 0;
  z.contested = inside[1].length > 0 && inside[2].length > 0;
  if (z.contested) return;
  if (!lone || lone === z.owner) {          // nobody is taking it: a half-finished capture drains away
    z.prog = Math.max(0, z.prog - (STEP / CAPTURE_S) * 2);
    if (!z.prog) z.cap = 0;
  } else {
    if (z.cap !== lone) { z.cap = lone; z.prog = 0; }
    z.prog = Math.min(1, z.prog + STEP / CAPTURE_S);
    if (z.prog >= 1 - 1e-6) captureZone(z, lone, inside[lone]);
  }
  if (lone && lone === z.owner) scoreZone(z, inside[lone]);
}

// ---------- Last Stand ----------
const waveDrones = () => everyone().filter((p) => p.wave && p.alive && !p.perk).length;
/** Stacks of an upgrade the squad holds (0 outside Last Stand). */
const perkN = (id) => (H.ents.wave ? H.ents.wave.perks[id] : 0);
const droneLevel = (n, least) => U.clamp(Math.floor(1 + (n - 1) / 4 + H.rng()), least, 3);
/** q: a skill level, or { def, hp } for the boss - a wave drone with the boss's name, body and health. */
function spawnDrone(q) {
  const b = typeof q === 'object' ? q : null, level = b ? b.def.level : q;
  const p = newPlayer('b' + (++botSeq), b ? { name: b.def.name.toUpperCase(), bot: level, wave: true, slots: BOSS_SLOTS.slice(), boss: b.def.id, hpMax: b.hp, hp: b.hp, calls: 0 }
    : { name: botName(), bot: level, wave: true, slots: botSlots(level), hpMax: WAVE_HP, hp: WAVE_HP });
  H.players.set(p.id, p);
  bring(p, edgeSpawn(p));
  p.guardUntil = H.now + 1;
  if (b) H.ents.wave.boss = p.id;
  botCall('create', p);
}
/** The boss of wave n (SPEC 13.3): the next one on the list, the last one again with more health once the list is
 *  through; more health for every further human. */
function bossFor(n, hn) {
  const i = n / BOSS_EVERY - 1, def = BOSSES[Math.min(i, BOSSES.length - 1)], again = Math.max(0, i - BOSSES.length + 1);
  return { def, hp: Math.round(def.hp * (1 + BOSS_AGAIN * again) * (1 + BOSS_MORE * (hn - 1))) };
}
/** A boss calls two more escorts the first time its health drops under two thirds, and again under one third. */
function bossCalls(b) {
  for (; b.calls < 2 && b.hp < (b.hpMax * (2 - b.calls)) / 3; b.calls++) for (let i = 0; i < BOSS_CALL; i++) M.queue.push(droneLevel(H.ents.wave.n, 2));
}
/** Wave n brings 2 + n + humans drones; their skill climbs from Rookie to Elite over the first nine waves. Every
 *  BOSS_EVERY-th wave is a boss with its escorts (Veterans or better) instead. Plating is topped up as a wave starts. */
function startWave(w) {
  w.n = skipTo || w.n + 1; skipTo = 0; w.next = 0;
  const hn = humans().filter((h) => !h.away).length, boss = w.n % BOSS_EVERY ? null : bossFor(w.n, Math.max(1, hn));
  const count = boss ? boss.def.escorts + hn : 2 + w.n + hn, plate = PERKS.plating.armor * w.perks.plating;
  M.queue = boss ? [boss] : [];
  while (M.queue.length < count) M.queue.push(droneLevel(w.n, boss ? 2 : 1));
  if (plate) for (const h of humans()) if (h.alive && h.armor < plate) { h.shield += plate - h.armor; h.armor = plate; }
  w.left = count; M.spawnAt = H.now;
  emit('wave', { n: w.n, count, boss: boss ? boss.def.id : null });
  say(boss ? 'boss' : 'wave');
}
function clearWave(w) {
  const boss = w.n % BOSS_EVERY === 0;
  M.waves = w.n; w.next = WAVE_GAP;
  if (!boss) say('wave_clear');
  for (const h of humans()) {
    if (h.away) continue;
    if (h.out) { h.out = false; h.lives = 1; respawn(h); }           // reinforcements: back in with one life
    else { h.obj++; addScore(h, PTS.wave, false); }
    gain(h, 2, 'wave');
  }
  if (boss && !offerPerks(w)) say('wave_clear');
}

// ---------- upgrades (SPEC 13.4): "tag one to take it" ----------
/** Three different upgrades (none at its limit) stand in a fan in front of the first living human: wave records
 *  without a mind. They cannot be tagged for a moment, so the burst that felled the last drone does not choose. */
function offerPerks(w) {
  const pool = shuffled(PERK_IDS.filter((id) => w.perks[id] < PERKS[id].max)).slice(0, 3), ids = [];
  const h = humans().find((q) => q.alive && !q.away) || humans()[0], r = H.world === 'sim' ? PERK_SIM_R : space().near + 1;
  if (!pool.length || !h) return false;
  const spots = H.world === 'sim' ? Arena.fan(h.x, h.z, h.yaw, r, pool.length, PERK_FAN) : pool.map((id, i) => { const b = (h.yaw + (i - (pool.length - 1) / 2) * PERK_FAN) * U.DEG; return inRoom({ x: h.x + Math.sin(b) * r, z: h.z - Math.cos(b) * r }); });
  pool.forEach((id, i) => {
    const at = spots[i];
    const t = newPlayer('b' + (++botSeq), { name: PERKS[id].name.toUpperCase(), bot: 1, wave: true, perk: id, hp: 1, hpMax: 1, x: at.x, z: at.z,
      yaw: U.bearing(at.x, at.z, h.x, h.z), guardUntil: H.now + PERK_ARM });
    H.players.set(t.id, t); ids.push(t.id);
  });
  w.pick = PICK_S; w.next = PICK_S + PERK_NEXT;
  emit('perk', { op: 'offer', ids });
  say('perk');
  return true;
}
/** The pick is over: all the targets leave at once. */
function endPick(w) {
  w.pick = 0;
  for (const q of everyone()) if (q.perk) H.players.delete(q.id);
}
/** Medic: full health and a life back (never more than a fresh start); whoever is out comes back. */
function patchUp(h) {
  if (h.out) { h.out = false; h.lives = 1; respawn(h); return; }
  h.lives = Math.min(MODES.horde.lives, h.lives + 1);
  if (h.alive) h.hp = RULES.hp;
}
/** A person's shot hit a target: the whole squad has the upgrade. No tag: nothing is scored and nobody is told of one. */
function takePerk(p, t) {
  const w = H.ents.wave;
  w.perks[t.perk]++;
  if (t.perk === 'medic') for (const h of humans()) patchUp(h);
  emit('perk', { op: 'take', id: t.perk, by: p.id, at: P3(t.x, CHEST_Y, t.z) });
  endPick(w); w.next = PERK_NEXT;
}
// ---------- second chance (SPEC 13.16) ----------
/** A run played alone, once: the last life is gone and the player may carry on. True when the offer is made, in the
 *  tick the last life went; from the next tick on the whole run waits for the answer (waitChance). A run whose clock
 *  runs out in this same tick has nothing left to carry on: it is lost, not held to the end. */
function offerChance(w) {
  if (w.chanced || !isSolo() || H.endsAt - H.now <= 1e-6) return false;
  w.chanced = true; w.chance = CHANCE.secs;
  emit('chance', { op: 'offer', secs: CHANCE.secs });
  return true;
}
/** One tick with the offer standing. The run waits exactly as a paused one does: no host time passes, so no drone
 *  moves or shoots, no gear fires or goes off, nothing heals and no second is played (result.secs) - gear left behind
 *  must not go on scoring for a player who is out. Only the offer's own seconds run, and the snapshot still goes out
 *  so that the card can show them. The run ends here when they run out, or when it was ended meanwhile (the answer
 *  "no", the pause sheet). */
function waitChance(w) {
  if (!M.ending && (w.chance -= STEP) <= 1e-6) { emit('chance', { op: 'gone' }); endMatch('wiped'); }
  if (M.ending) w.chance = 0;
  sendTick();
  if (M.ending) finish();
}
/** The answer: take: true = back in with full health; hold: true = an ad is playing, wait for it (once); hold:
 *  false = that ad did not pay, the offer stands for CHANCE.secs more; anything else ends the run (on the host's next
 *  tick, still without a tick of play: waitChance). Counts only while the offer stands and the run is not ending
 *  already, from the player it was made to. */
function onChance(p, msg) {
  const w = H.ents.wave;
  if (H.phase !== 'play' || M.ending || !w || !(w.chance > 0) || !p.out) return;
  if (msg.hold === true) { if (!w.held) { w.held = true; w.chance = CHANCE.hold; } return; }
  if (msg.hold === false) { if (w.held) w.chance = Math.min(w.chance, CHANCE.secs); return; }
  if (msg.take !== true) { emit('chance', { op: 'gone' }); endMatch('wiped'); return; }
  w.chance = 0;
  p.out = false; p.lives = 1;
  p.tok = {}; p.tokAt = {};                 // no host time passed on the card: the blasters come back rested, as on the phone (its revive resets them)
  respawn(p);
  p.guardUntil = H.now + CHANCE.guard;
  emit('chance', { op: 'take' });
  say('last_life', p.id);
}
function tickHorde() {
  const w = H.ents.wave, hs = humans().filter((h) => !h.away);
  if (!hs.length || hs.every((h) => h.out)) { if (hs.length && offerChance(w)) return; endMatch('wiped'); return; }
  if (w.pick > 0 && (w.pick = Math.max(0, w.pick - STEP)) < 1e-6) { endPick(w); emit('perk', { op: 'gone' }); }
  if (w.next > 0) {
    w.next = Math.max(0, w.next - STEP);
    if (w.next < 1e-6) startWave(w);
    return;
  }
  if (M.queue.length && waveDrones() < U.clamp(11 - hs.length, 4, 8) && due(M.spawnAt)) { spawnDrone(M.queue.shift()); M.spawnAt = H.now + 0.6; }
  w.left = M.queue.length + waveDrones();
  if (!w.left) clearWave(w);
}

// ---------- the fixed step ----------
function tickPlayers() {
  const heal = !noHeal(H.set, H.endsAt - H.now);
  for (const p of everyone()) {
    if (p.perk) continue;
    if (!p.alive) {
      if (p.wave) { if (due(p.removeAt)) removeBotRec(p); continue; }
      if (p.out || !due(p.respawnAt)) continue;
      respawn(p);
    }
    if (p.shield > p.armor && due(p.shieldUntil)) { p.shield = p.armor; p.shieldUntil = 0; }   // the timed part ends, armor stays
    // out of fire for a while: health grows back (never a wave drone's, never in the final minute)
    if (heal && !p.wave && p.lostAt === null && p.hp < RULES.hp && H.now - p.hurtAt >= RULES.regenDelay - 1e-6) p.hp = Math.min(RULES.hp, p.hp + RULES.regenRate * STEP);
    if (!p.away && p.energy < RULES.energyMax) {
      p.energyT += STEP;
      if (p.energyT >= RULES.energyEvery - 1e-6) { p.energyT = 0; gain(p, 1, 'time'); }
    }
    if (p.reloadUntil && due(p.reloadUntil)) { p.ammo[p.reloadW] = gun(p, p.reloadW).mag; p.reloadUntil = 0; }
    p.hist.unshift({ x: p.x, z: p.z });
    if (p.hist.length > 8) p.hist.length = 8;
    if (p.bot) leaveTrail(p, H.now);
  }
}
function tickPlay() {
  posts.tick(); botCall('tick', STEP, H.now);
  tickPlayers(); tickFx(); tickTurrets(); tickDrops();
  if (H.set.mode === 'zone') tickZone();
  if (H.set.mode === 'horde') tickHorde();
  if (oneLife(H.set)) tickLast();
  tickClock();
}
function step() {
  if (H.phase === 'play' && H.ents.wave && H.ents.wave.chance > 0) { waitChance(H.ents.wave); return; }   // before the clock moves: this tick is not played
  stepN++; H.now = stepN / TICK_HZ;
  tickLinks();
  if (H.phase === 'lobby') { if (H.now - lobbyAt >= LOBBY_EVERY - 1e-6) pushLobby(); return; }
  if (H.phase === 'end') {                  // nothing changes any more, but guests must keep hearing the host
    if (H.now - lobbyAt >= LOBBY_EVERY - 1e-6) { lobbyAt = H.now; net().toAll({ t: 'ev', e: [] }); }
    return;
  }
  if (H.phase === 'countdown' && H.world === 'ar' && alone() && ctx.mods.Room && ctx.mods.Room.hold) H.playAt = Math.max(H.playAt, H.now + RULES.countdown - 0.5);      // alone: the player still shows the phone his floor (src/room), some seconds at most
  if (H.phase === 'countdown') { holdForPhones(); posts.tick(); } if (H.phase === 'countdown' && due(H.playAt)) beginPlay();
  if (H.phase === 'play') tickPlay();
  if (M.leftAt && sidesLeft() >= 2) M.leftAt = 0;
  if (M.leftAt && due(M.leftAt)) endMatch('left');
  sendTick();
  if (M.ending) finish();
}
/** ?seed=... makes a session repeatable (a number, or any text); ?test=1 alone means seed 1; otherwise a fresh seed. */
function seedOf() {
  const s = ctx.query && typeof ctx.query.get === 'function' ? ctx.query.get('seed') : null;
  if (s == null || s === '') return ctx.G && ctx.G.test ? 1 : (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  if (Number.isFinite(Number(s))) return Number(s) >>> 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** Back to nothing. The session clock restarts too, so a seeded session replays exactly whatever was played before. */
function wipe() {
  H.players.clear(); H.gone.clear(); H.byPid.clear(); H.wear.clear(); H.idOf.clear();
  clearMatch();
  H.phase = 'lobby'; H.origin = null; H.centre.x = 0; H.centre.z = 0;
  botSeq = 0; turretSeq = 0; dropSeq = 0; matchN = 0; skipTo = 0; soonAt = 0; lastWall = null; acc = 0; stepN = 0; H.now = 0; lobbyAt = 0; placeAt = 0;
  botCall('reset');
}

export const Host = {
  active: false,
  H,
  init(c) {
    ctx = c;
    Arena = c.Arena || RealArena;
    ctx.mods.Bots.init(ctx, api);
  },
  /** Fresh lobby with these settings. */
  open(set) {
    if (this.active) this.close();
    gen = U.makeRng(seedOf());
    wipe();
    delete H.set.free; H.form = null; forms = set && set.form && typeof set.form === 'object' && !Array.isArray(set.form) ? { ...set.form } : {};      // form: what flow.js kept of the last matches
    Object.assign(H.set, defaultSet());
    if (set && typeof set === 'object') for (const k of SET_KEYS) if (k in set) applyOption(H.set, k, set[k]);
    if (!isSolo()) H.set.botCount = 0;      // online, drones only come from addBot
    H.world = H.set.world;
    this.active = true;
  },
  /** Is nobody here but the player of this phone (alone)? */
  alone() { return this.active && alone(); },
  /** What the matches alone came to, for the next ones (form.js). */
  get forms() { return forms; },
  /** End the session. Guests are told the host left (the host's own client is not: it is the one leaving). */
  close() {
    if (!this.active) return;
    const me = selfId();
    for (const p of humans()) if (p.id !== me) net().to(p.id, { t: 'hostbye' });
    this.active = false;
    wipe();
  },
  onMessage(fromId, msg) {
    if (!this.active || !msg || typeof msg !== 'object' || typeof fromId !== 'string') return;
    if (msg.t === 'hello') { onHello(fromId, msg); return; }
    const p = H.players.get(fromId);
    if (!p || p.bot) return;
    p.seen = H.now; p.away = false; onLine(p);
    if (msg.t === 'in') onIn(p, msg);
    else if (msg.t === 'fire') { onFire(p, msg); tellSoon(); }
    else if (msg.t === 'late') { onLate(p, msg); tellSoon(); }
    else if (msg.t === 'swing') onSwing(p, msg);
    else if (msg.t === 'use') useGadget(p, msg);
    else if (msg.t === 'reload') onReload(p, msg);
    else if (msg.t === 'swap') onSwap(p, msg);
    else if (msg.t === 'team') onTeam(p, msg);
    else if (msg.t === 'boost') onBoost(p, msg);
    else if (msg.t === 'chance') onChance(p, msg);
    else if (msg.t === 'wear') onWear(p, msg);
    else if (msg.t === 'bye') dropPlayer(fromId);
  },
  onPeer(id, what) {
    if (this.active && what === 'close') loseLine(id);
  },
  /** Host-only lobby settings: mode, mins, world, botCount, botLevel, hit, space, fair (stock blasters, no boosts),
   *  lives (0 respawn, 1 one life each: ffa and team only). */
  setOption(key, value) {
    if (!this.active || H.phase !== 'lobby') return false;
    const before = H.set.mode, out = placed(H.set);
    if (key === 'free' || !applyOption(H.set, key, value)) return false;      // free: only from open()
    if (H.set.mode !== before) reTeam(); if (!out && placed(H.set)) placeAt = H.now;
    H.world = H.set.world;
    if (key === 'botCount' && !isSolo()) {
      const want = H.set.mode === 'horde' ? 0 : Math.min(H.set.botCount, RULES.maxPlayers - humans().length);
      while (lobbyBots().length < want) makeBot(H.set.botLevel, mode().teams ? smallerTeam() : 0, false);
      while (lobbyBots().length > want) removeBotRec(lobbyBots().pop());
    }
    syncBotCount();
    pushLobby();
    return true;
  },
  /** Add a drone to the lobby. Returns its id, or null when there is no room (or in Last Stand, which brings its own). */
  addBot(level, team) {
    if (!this.active || H.phase !== 'lobby' || H.set.mode === 'horde' || seats() >= RULES.maxPlayers) return null;
    const lv = U.clamp(Math.round(num(Number(level), H.set.botLevel)), 1, 3);
    const p = makeBot(lv, mode().teams ? (team === 1 || team === 2 ? team : smallerTeam()) : 0, false);
    syncBotCount();
    pushLobby();
    return p.id;
  },
  /** Remove one lobby drone: the given id, or the last one added. */
  removeBot(id) {
    if (!this.active || H.phase !== 'lobby') return false;
    const list = lobbyBots(), p = id == null ? list[list.length - 1] : list.find((q) => q.id === id);
    if (!p) return false;
    removeBotRec(p);
    syncBotCount();
    pushLobby();
    return true;
  },
  start() {
    return this.active && H.phase === 'lobby' ? startMatch() : false;
  },
  /** Tests only: put a living player somewhere, the way a respawn does (their client follows the spawn event). */
  _place(id, x, z, yaw) {
    const p = H.players.get(id);
    if (!this.active || !p || !p.alive || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    place(p, x, z, Number.isFinite(yaw) ? yaw : p.yaw);
    return true;
  },
  /** The person who runs the match ends it now (SPEC 13.11): a proper end with reason 'quit', so everybody gets the
   *  results and is paid for what they did. True when a running match was ended. */
  endNow() {
    if (!this.active || H.phase !== 'play' || M.ending) return false;
    endMatch('quit');
    return true;
  },
  /** Test hook (SPEC 13.3), only with ?test=1 (ctx.G.test): the next wave that starts is wave n. True when it took. */
  skipToWave(n) {
    if (!this.active || !ctx.G || !ctx.G.test || !(n >= 1)) return false;
    skipTo = Math.min(999, Math.floor(n));
    return true;
  },
  /** After a match: everyone back to the lobby with the same settings. Solo practice starts again straight away. */
  rematch() {
    if (!this.active || H.phase === 'lobby') return false;
    toLobby();
    return isSolo() ? startMatch() : true;
  },
  /** After a match with friends: straight into the next round, with the same settings (SPEC 15.9). Where it cannot start the lobby opens and says what is missing. True when it started. */
  next() {
    if (!this.active || H.phase !== 'end') return false;
    putAway(); if (startState().ok) return startMatch();
    net().toAll(phaseMsg()); pushLobby(); return false;
  },
  /** Fixed steps of 1 / TICK_HZ. A sleep is forgiven, a solo pause stops the clock (every timer runs on H.now). */
  update(now) {
    if (!this.active) return;
    const gap = lastWall === null ? 0 : now - lastWall;
    lastWall = now;
    if (ctx.G && ctx.G.paused && isSolo()) return;
    if (gap >= HOST_STALL && inMatch()) M.stallAt = H.now;       // the guests gave this host up meanwhile: nobody wins by that (hostFault)
    // Alone, the countdown waits for the page: a frame that stalled (the range being built and first drawn) counts
    // as the quarter second the client's clock counts for it, so the 3-2-1 is seen and heard in full. With friends
    // the countdown keeps real time, and every phone follows it (Client tickClock).
    const most = H.phase === 'countdown' && isSolo() ? STALL_GAP : SLEEP_GAP;
    if (gap > 0) acc += gap > SLEEP_GAP ? STEP : Math.min(gap, most);
    while (acc >= STEP - 1e-9) { acc -= STEP; step(); }
    tellSoon();                                                  // what had to wait because one had just left
    if (botErr) { const err = botErr; botErr = null; throw err; }
  },
};
