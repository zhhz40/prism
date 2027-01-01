// Prism Tag v2 — shared rules tables. READ-ONLY for module authors (ask for changes in your report).
export const VERSION = '2.1';           // two pages of different versions never meet in one match: the host turns the other one away
export const NET_PREFIX = 'prismtag-v2-';
/** The public home of the game. Shown (with a QR code) wherever the camera or online play cannot work. */
export const PLAY_URL = 'https://zhhz40.github.io/prism/';
export const TICK_HZ = 15;            // host simulation + snapshot rate
/** The line between the phones (SPEC 6.1.1 - 6.1.3). Bytes, snapshots (n) and seconds. */
export const NET = {
  packet: 1100,         // the most text in one packet: more would travel as two, and be lost twice as often
  channel: 10,          // id of the fast channel, the same at both ends (the library's own channel has 0 or 1)
  fastFull: 2400,       // bytes still unsent on the fast channel after which the next frame is left out
  sureFull: 4096,       // ... on the sure one, after which a snapshot or a pose is not put there as well
  keep: 48,             // n: snapshots both sides remember to build the next one on
  fullEvery: 75,        // n: a whole one this often, when it fits into a packet
  copiesDown: 4, copiesUp: 8,     // times an unconfirmed message rides along on the fast lane, from the host / from a guest
  quiet: 0.8,           // s without anything on the fast lane until it counts as shut
  clockWindow: 2, clockJump: 3, clockLate: 0.4,   // s: how long the quickest message counts as "on time" / a phone this far behind has slept / so has one when five in a row are this late
  delayMin: 0.03, delayMax: 0.35, // s: people are drawn at least / at most this far behind the quickest news of them
  carry: 0.25,          // s: how long a gap is bridged with their last movement
  lookBack: 0.8,        // s: the oldest picture a hit is judged by; what is older counts as this old
};

// Body metrics (metres). A standing player is a cylinder (feet at y=0) plus a head sphere.
export const EYE = 1.62;
export const BODY_R = 0.42;
export const BODY_H = 1.46;
export const HEAD_Y = 1.64;
export const HEAD_R = 0.23;
export const MOVE_R = 0.38;

export const RULES = {
  hp: 100,
  respawn: 4,            // seconds down before respawn
  spawnGuard: 2.5,       // seconds bots hold their fire at who has just come back (until they fire); shots of people count at once
  walk: 4.4,             // m/s in the sim arena
  adsWalk: 2.6,
  energyMax: 10,
  energyStart: 3,
  energyEvery: 12,       // +1 energy every N seconds alive
  energyPerTag: 2,
  energyPerAssist: 1,
  headMul: 1.6,
  assistWindow: 8,       // seconds: damage dealt this recently counts as an assist
  countdown: 4,          // seconds of 3-2-1 before play (with friends in the real world: WALK_APART)
  dropEvery: [40, 60],   // supply drop interval range (s)
  maxPlayers: 8,
  regenDelay: 5,         // seconds out of fire before health starts to grow back (SPEC 13.1)
  regenRate: 12,         // health per second while it does
  oneLifeDmg: 0.5,       // one-life rounds: all damage to players is halved, so everyone lasts twice as long (SPEC 13.2)
};
/** Seconds the win / lose moment stays over the live view before the results open (SPEC 13.5). */
export const END_MOMENT = 1.6;

/** Hit zones (SPEC 14.2): what one hit counts for, by where it lands. The head multiplier is each blaster's own headMul.
 *  Heights are for a life-size figure (a boss scales them): under LEGS_Y = legs, under BELLY_Y = belly, above = body. */
export const ZONES = { body: 1, belly: 1.25, legs: 0.75 };
export const LEGS_Y = 0.62;
export const BELLY_Y = 0.98;
/** Shields still do most of the work: at best this share of a hit gets past one (times the blaster's pen). */
export const SHIELD_PEN = 0.45;
/** Zone of a hit on the body cylinder at height y (metres above the floor; k = size of the figure). */
export const zoneAt = (y, k = 1) => (y < LEGS_Y * k ? 'legs' : y < BELLY_Y * k ? 'belly' : 'body');
/** What a hit in `zone` multiplies the blaster's damage by. Unknown zones count as the body. */
export const zoneMul = (w, zone) => (zone === 'head' ? w.headMul : Object.prototype.hasOwnProperty.call(ZONES, zone) ? ZONES[zone] : 1);

/** Weapons (SPEC 14.1). spread/kick in degrees, range in metres, times in seconds.
 *  fam: rifle | smg | sidearm | sniper | shotgun | heavy | blade. code: the stencil on its side.
 *  dmg: one hit on the body with no shield. pen: how well it goes through a shield (0..1): the share of a hit that
 *  reaches health past a raised shield is pen x SHIELD_PEN, the rest wears the shield down.
 *  gap: between shots (for a burst: between bursts, counted from its first shot). burst: shots per pull, burstGap apart.
 *  falloff: [startDist, minMul] - damage scales linearly from 1 at startDist to minMul at range.
 *  draw: from the press on a slot until it can fire. spray: how the shots walk while the trigger is held (client.js).
 *  zoom: how far Scope magnifies; zooms: two steps of a sniper scope (zoom = the first). scope: true = a full scope picture
 *  replaces the blaster; sight: what is looked through ('iron' | 'dot' | 'ring' | 'scope'). quiet: no loud report, no visible beam.
 *  stand: what a hit counts for against Last Stand drones, which have more health than a player (left out = 1): blasters that
 *  hit hard and seldom would otherwise be no use there.
 *  melee: a blade - no magazine, dmg/gap are the quick swing, heavy the slow one. cone: multiplier on the AR aim cone (people). */
export const WEAPONS = {
  pulse:    { id: 'pulse',    name: 'Pulse Rifle', cls: 'Rifle',     fam: 'rifle',   code: 'PR-30',  auto: true,  mag: 30,  gap: 0.095, dmg: 22,  pen: 0.70, pellets: 1, range: 90,  falloff: [28, 0.75], reload: 2.0, draw: 0.60, spreadHip: 1.3, spreadAds: 0.22, bloom: 0.30, kick: [0.9, 0.35],  spray: { up: 1.0, side: 0.7, turn: 9 },  zoom: 1.35, sight: 'dot',   scope: false, move: 1.0,  cone: 1.0,  headMul: 4.0, tint: 0xffa040 },
  scatter:  { id: 'scatter',  name: 'Scatter',     cls: 'Shotgun',   fam: 'shotgun', code: 'SC-06',  auto: false, mag: 6,   gap: 0.85,  dmg: 15,  pen: 0.50, pellets: 8, range: 24,  falloff: [7, 0.25],  reload: 2.4, draw: 0.65, spreadHip: 4.2, spreadAds: 3.2,  bloom: 0,    kick: [4.5, 1.2],   spray: null,                             zoom: 1.15, sight: 'iron',  scope: false, move: 0.97, cone: 1.5,  headMul: 1.5, stand: 1.4, tint: 0xff7a2e },
  longshot: { id: 'longshot', name: 'Longshot',    cls: 'Sniper',    fam: 'sniper',  code: 'LS-05',  auto: false, mag: 5,   gap: 1.35,  dmg: 110, pen: 0.97, pellets: 1, range: 160, falloff: [160, 1],   reload: 2.9, draw: 1.00, spreadHip: 4.0, spreadAds: 0.03, bloom: 0,    kick: [5.5, 0.8],   spray: null,                             zoom: 3.2, zooms: [3.2, 7], sight: 'scope', scope: true, move: 0.85, cone: 0.6, headMul: 2.0, stand: 2.2, tint: 0x9fe8ff },
  volt:     { id: 'volt',     name: 'Volt',        cls: 'SMG',       fam: 'smg',     code: 'VT-32',  auto: true,  mag: 32,  gap: 0.062,  dmg: 17,  pen: 0.55, pellets: 1, range: 45,  falloff: [10, 0.5],  reload: 1.6, draw: 0.50, spreadHip: 1.9, spreadAds: 0.9,  bloom: 0.22, kick: [0.55, 0.45], spray: { up: 0.9, side: 1.1, turn: 6 },  zoom: 1.2,  sight: 'dot',   scope: false, move: 1.08, cone: 1.15, headMul: 3.5, tint: 0x7df9ff },
  forge:    { id: 'forge',    name: 'Forge',       cls: 'Rifle',     fam: 'rifle',   code: 'FG-30',  auto: true,  mag: 30,  gap: 0.12, dmg: 27,  pen: 0.78, pellets: 1, range: 95,  falloff: [30, 0.7], reload: 2.3, draw: 0.70, spreadHip: 1.6, spreadAds: 0.24, bloom: 0.42, kick: [1.35, 0.5],  spray: { up: 1.35, side: 1.0, turn: 8 }, zoom: 1.3,  sight: 'iron',  scope: false, move: 0.96, cone: 1.0,  headMul: 4.0, tint: 0xff5a36 },
  trident:  { id: 'trident',  name: 'Trident',     cls: 'Rifle',     fam: 'rifle',   code: 'TR-27',  auto: false, burst: 3, burstGap: 0.065, mag: 27, gap: 0.42, dmg: 25, pen: 0.70, pellets: 1, range: 90, falloff: [28, 0.75], reload: 2.2, draw: 0.60, spreadHip: 1.4, spreadAds: 0.2, bloom: 0.25, kick: [0.8, 0.3], spray: { up: 0.9, side: 0.4, turn: 5 }, zoom: 1.4, sight: 'ring', scope: false, move: 0.99, cone: 1.0, headMul: 4.0, tint: 0xb8ff5c },
  meridian: { id: 'meridian', name: 'Meridian',    cls: 'Rifle',     fam: 'rifle',   code: 'MD-30',  auto: true,  mag: 30,  gap: 0.10,  dmg: 24,  pen: 0.90, pellets: 1, range: 110, falloff: [40, 0.9],  reload: 2.6, draw: 0.75, spreadHip: 1.7, spreadAds: 0.12, bloom: 0.30, kick: [0.95, 0.4],  spray: { up: 1.0, side: 0.6, turn: 10 }, zoom: 2.4,  sight: 'scope', scope: true,  move: 0.94, cone: 0.9,  headMul: 4.0, tint: 0x6fa8ff },
  wasp:     { id: 'wasp',     name: 'Wasp',        cls: 'SMG',       fam: 'smg',     code: 'WS-30',  auto: true,  mag: 30,  gap: 0.085,  dmg: 20,  pen: 0.62, pellets: 1, range: 50,  falloff: [15, 0.6],  reload: 1.9, draw: 0.55, spreadHip: 1.5, spreadAds: 0.5,  bloom: 0.16, kick: [0.42, 0.28], spray: { up: 0.6, side: 0.5, turn: 8 },  zoom: 1.25, sight: 'ring',  scope: false, quiet: true, move: 1.05, cone: 1.1, headMul: 3.5, tint: 0xffe45c },
  cyclone:  { id: 'cyclone',  name: 'Cyclone',     cls: 'SMG',       fam: 'smg',     code: 'CY-50',  auto: true,  mag: 50,  gap: 0.072,  dmg: 17,  pen: 0.68, pellets: 1, range: 48,  falloff: [14, 0.55],  reload: 2.7, draw: 0.60, spreadHip: 1.9, spreadAds: 0.85, bloom: 0.15, kick: [0.48, 0.4],  spray: { up: 0.7, side: 0.9, turn: 12 }, zoom: 1.25, sight: 'dot',   scope: false, move: 1.02, cone: 1.15, headMul: 3.5, tint: 0x5cffc8 },
  spark:    { id: 'spark',    name: 'Spark',       cls: 'Sidearm',   fam: 'sidearm', code: 'SP-18',  auto: false, mag: 18,  gap: 0.15,  dmg: 17,  pen: 0.47, pellets: 1, range: 40,  falloff: [12, 0.55], reload: 1.7, draw: 0.38, spreadHip: 1.1, spreadAds: 0.35, bloom: 0.35, kick: [0.9, 0.3],   spray: null,                             zoom: 1.2,  sight: 'iron',  scope: false, move: 1.1,  cone: 1.1,  headMul: 4.0, stand: 1.7, tint: 0xffb347 },
  hush:     { id: 'hush',     name: 'Hush',        cls: 'Sidearm',   fam: 'sidearm', code: 'HS-12',  auto: false, mag: 12,  gap: 0.17,  dmg: 22,  pen: 0.50, pellets: 1, range: 48,  falloff: [16, 0.65], reload: 1.8, draw: 0.42, spreadHip: 0.9, spreadAds: 0.22, bloom: 0.40, kick: [0.8, 0.25],  spray: null,                             zoom: 1.25, sight: 'iron',  scope: false, quiet: true, move: 1.08, cone: 1.05, headMul: 4.0, stand: 1.7, tint: 0x9db4ff },
  buzz:     { id: 'buzz',     name: 'Buzz',        cls: 'Sidearm',   fam: 'sidearm', code: 'BZ-20',  auto: true,  mag: 20,  gap: 0.095, dmg: 17,  pen: 0.60, pellets: 1, range: 32,  falloff: [8, 0.45],  reload: 1.9, draw: 0.40, spreadHip: 2.1, spreadAds: 1.1,  bloom: 0.30, kick: [0.95, 0.7],  spray: { up: 1.2, side: 1.3, turn: 5 },  zoom: 1.15, sight: 'iron',  scope: false, move: 1.08, cone: 1.2,  headMul: 3.5, stand: 1.3, tint: 0xff6fd8 },
  brute:    { id: 'brute',    name: 'Brute',       cls: 'Sidearm',   fam: 'sidearm', code: 'BR-07',  auto: false, mag: 7,   gap: 0.27,  dmg: 42,  pen: 0.93, pellets: 1, range: 60,  falloff: [20, 0.75], reload: 2.1, draw: 0.55, spreadHip: 1.6, spreadAds: 0.25, bloom: 1.10, kick: [3.4, 0.9],   spray: null,                             zoom: 1.3,  sight: 'iron',  scope: false, move: 1.02, cone: 1.0,  headMul: 3.5, stand: 1.6, tint: 0xffcf6b },
  skylark:  { id: 'skylark',  name: 'Skylark',     cls: 'Sniper',    fam: 'sniper',  code: 'SK-10',  auto: false, mag: 10,  gap: 1.05,  dmg: 80,  pen: 0.85, pellets: 1, range: 150, falloff: [120, 0.95], reload: 2.5, draw: 0.80, spreadHip: 2.6, spreadAds: 0.04, bloom: 0,   kick: [3.6, 0.6],   spray: null,                             zoom: 3.0, zooms: [3, 6], sight: 'scope', scope: true, move: 1.03, cone: 0.7, headMul: 2.5, stand: 1.9, tint: 0xa8f0d0 },
  cadence:  { id: 'cadence',  name: 'Cadence',     cls: 'Sniper',    fam: 'sniper',  code: 'CD-20',  auto: false, mag: 20,  gap: 0.36,  dmg: 58,  pen: 0.82, pellets: 1, range: 150, falloff: [120, 0.95], reload: 3.1, draw: 0.95, spreadHip: 3.4, spreadAds: 0.08, bloom: 0.5, kick: [2.0, 0.6],   spray: null,                             zoom: 3.0, zooms: [3, 6], sight: 'scope', scope: true, move: 0.86, cone: 0.7, headMul: 2.5, tint: 0xd9b3ff },
  torrent:  { id: 'torrent',  name: 'Torrent',     cls: 'Shotgun',   fam: 'shotgun', code: 'TT-07',  auto: false, mag: 7,   gap: 0.45,  dmg: 17,  pen: 0.60, pellets: 6, range: 20,  falloff: [5, 0.25],  reload: 2.8, draw: 0.75, spreadHip: 5.0, spreadAds: 4.2,  bloom: 0.4,  kick: [3.0, 1.0],   spray: null,                             zoom: 1.15, sight: 'ring',  scope: false, move: 0.93, cone: 1.45, headMul: 1.5, stand: 1.2, tint: 0xff9a5c },
  monsoon:  { id: 'monsoon',  name: 'Monsoon',     cls: 'Heavy',     fam: 'heavy',   code: 'MN-100', auto: true,  mag: 100, gap: 0.092,  dmg: 21,  pen: 0.75, pellets: 1, range: 90,  falloff: [26, 0.75], reload: 4.6, draw: 1.10, spreadHip: 3.8, spreadAds: 1.2,  bloom: -0.09, kick: [0.8, 0.6],  spray: { up: 0.7, side: 1.2, turn: 14 }, zoom: 1.25, sight: 'dot',   scope: false, move: 0.75, cone: 1.1,  headMul: 3.0, tint: 0xff4d5e },
  edge:     { id: 'edge',     name: 'Edge',        cls: 'Blade',     fam: 'blade',   code: 'ED-1',   auto: false, melee: true, mag: 0, gap: 0.45, dmg: 40, pen: 0.85, pellets: 1, range: 2.4, falloff: [2.4, 1], reload: 0, draw: 0.30, spreadHip: 0, spreadAds: 0, bloom: 0, kick: [0.6, 0.4], spray: null, heavy: { dmg: 85, gap: 1.0, wind: 0.22 }, zoom: 1, sight: 'iron', scope: false, move: 1.12, cone: 2.0, headMul: 1.0, stand: 2, tint: 0x7be36b },
};
export const WEAPON_IDS = ['pulse', 'scatter', 'longshot', 'volt', 'forge', 'trident', 'meridian', 'wasp', 'cyclone', 'spark', 'hush', 'buzz', 'brute', 'skylark', 'cadence', 'torrent', 'monsoon', 'edge'];
/** The longest range any weapon has (m): as far as people are found, marked and shown on the radar. */
export const REACH = Math.max(...WEAPON_IDS.map((id) => WEAPONS[id].range));
/** Everything with a magazine: what a loadout slot can hold. The blade is always carried as well, in the third place. */
export const GUN_IDS = WEAPON_IDS.filter((id) => !WEAPONS[id].melee);
export const BLADE = 'edge';
/** Families in the order the shop shows them. */
export const FAMS = [['rifle', 'Rifles'], ['smg', 'SMGs'], ['sidearm', 'Sidearms'], ['sniper', 'Snipers'], ['shotgun', 'Shotguns'], ['heavy', 'Heavy'], ['blade', 'Blade']];
/** Magnification of blaster `w` at scope step lv (1 or 2). */
export const zoomAt = (w, lv) => (w.zooms ? w.zooms[lv === 2 ? 1 : 0] : w.zoom);
export const DEFAULT_SLOTS = ['pulse', 'scatter'];

/** Gadgets cost energy. aim: 'self' | 'spot' (ground point you aim at) | 'dir' (fired along your aim).
 *  dmg: [centre, edge] with linear falloff across radius. */
export const GADGETS = {
  shield: { id: 'shield', name: 'Shield',    cost: 2, aim: 'self', dur: 6, absorb: 80 },
  flash:  { id: 'flash',  name: 'Flash',     cost: 3, aim: 'spot', range: 22, radius: 8,   blind: 2.8, fuse: 0.35, flight: 0.7 },
  nade:   { id: 'nade',   name: 'Grenade',   cost: 3, aim: 'spot', range: 26, radius: 6.5, dmg: [95, 25], fuse: 1.1, flight: 0.8 },
  rocket: { id: 'rocket', name: 'Rocket',    cost: 4, aim: 'dir',  range: 70, speed: 30, radius: 4.5, dmg: [110, 30] },
  turret: { id: 'turret', name: 'Turret',    cost: 5, aim: 'spot', range: 14, life: 30, hp: 90, reach: 18, gap: 0.33, dmg: 6 },
  strike: { id: 'strike', name: 'Airstrike', cost: 7, aim: 'spot', range: 80, radius: 9,   dmg: [100, 30], warn: 3, blasts: 3, spreadT: 1.2 },
};
export const GADGET_IDS = ['shield', 'flash', 'nade', 'rocket', 'turret', 'strike'];
/** The one piece of gear on the simple play screen (SPEC 13.14). */
export const SIMPLE_GADGET = 'nade';

export const MODES = {
  ffa:   { id: 'ffa',   name: 'Free For All',  teams: false, coop: false, limit: 20,  desc: 'Everyone for themselves. Most tags wins.' },
  team:  { id: 'team',  name: 'Team Battle',   teams: true,  coop: false, limit: 40,  desc: 'Ember against Frost. Most team tags wins.' },
  zone:  { id: 'zone',  name: 'Hold The Zone', teams: true,  coop: false, limit: 100, desc: 'Stand in the marked zone to score. First team to 100.', zoneR: 5, zoneMove: 60 },
  horde: { id: 'horde', name: 'Last Stand',    teams: false, coop: true,  limit: 0,   desc: 'Team up against waves of bots. Three lives each.', lives: 3 },
};
export const MODE_IDS = ['ffa', 'team', 'zone', 'horde'];
/** Lives each player has under these match settings: 0 = respawn for ever (SPEC 13.2). Never work it out elsewhere. */
export function livesOf(set) {
  const m = MODES[set && set.mode];
  if (!m) return 0;
  if (m.lives) return m.lives;
  return (m.id === 'ffa' || m.id === 'team') && set.lives === 1 ? 1 : 0;
}
/** A one-life round: tagged out means out until the round ends, and the last side standing wins. */
export const oneLife = (set) => !!set && set.mode !== 'horde' && livesOf(set) === 1;
/** Health stops growing back in the final minute of a match against people (`left` = seconds on the clock). */
export const noHeal = (set, left) => !!set && set.mode !== 'horde' && set.mins * 60 > 90 && left <= 60;
export const MINUTES = [3, 5, 8, 10];

/** Real-world play space (set.space): how far from the players drones, zones and supply pods are placed.
 *  near/far = spawn ring (m), radius = roaming limit around the centre (m), fight = the distance drones like to fight at.
 *  open = so many metres of open ground the camera has to see before a place counts as one of these (spaceSeen). */
export const SPACES = {
  room:  { id: 'room',  name: 'Room',  hint: 'Indoors, a few steps each way',   near: 2.5, far: 6,  radius: 8,  fight: 4, open: 0 },
  yard:  { id: 'yard',  name: 'Yard',  hint: 'A garden, driveway or courtyard', near: 5,   far: 13, radius: 18, fight: 8, open: 8 },
  field: { id: 'field', name: 'Field', hint: 'A park or pitch with room to run', near: 9,  far: 24, radius: 45, fight: 14, open: 19 },
};
export const SPACE_IDS = ['room', 'yard', 'field'];
/** The space of a match settings object (unknown or missing -> yard). */
export function spaceOf(set) { return SPACES[set && set.space] || SPACES.yard; }
/** Seconds from Start to "Go" in the real world with two or more real people in: time to walk apart, by place (SPEC 13.5). Everybody else has RULES.countdown. */
export const WALK_APART = { room: 10, yard: 15, field: 20 };
/** A phone that is still loading its finder of people holds that clock PHONE_HOLD s before "Go", PHONE_WAIT s at most (SPEC 15.9). */
export const PHONE_HOLD = 3.9, PHONE_WAIT = 10;
/** Seconds a place in the round is kept for somebody whose line went away without a goodbye: a reload, a call, a dead spot (SPEC 15.9). Who taps Leave is gone at once. */
export const LINE_KEEP = 20;
/** With three and more outdoors the place helps to tell people apart. Nobody waits longer than this many s for a phone that has none (or said no): the game starts without it. Only Hold The Zone and the tag check by location need every place. */
export const FIX_WAIT = 10;
export const startSeconds = (set, people) => (set && set.world === 'ar' && people > 1 ? WALK_APART[spaceOf(set).id] : RULES.countdown);
/** The same with real cover on, when the camera has seen how far the walls are (reach, metres; Infinity: open country, or not known): what was picked, and never bigger than the place is. was: the
 *  space it counted as until now; it does not go to and fro between two. */
export function spaceSeen(set, reach, was) {
  let i = SPACE_IDS.indexOf(spaceOf(set).id); while (i > 0 && !(reach >= SPACES[SPACE_IDS[i]].open * (was && was.id === SPACE_IDS[i] ? 0.85 : 1))) i--; return SPACES[SPACE_IDS[i]];
}
/** How far the plan of the real room has to look to tell this space from the next bigger one. */
export function spaceLook(space) { const n = SPACES[SPACE_IDS[SPACE_IDS.indexOf(space.id) + 1]]; return n ? n.open * 1.2 : space.radius; }

/** Bot skill. react (s) before first shot, aimErr (deg), burst/rest ranges, move speed multiplier,
 *  gadgets = chance weight to use gadgets, hitBase = per-shot hit chance at 10 m on a still target. */
export const BOT_LEVELS = [null,
  { id: 1, name: 'Rookie',  react: 0.9,  aimErr: 6.5, burst: [2, 4], rest: [0.7, 1.4],  move: 0.7,  gadgets: 0,    hitBase: 0.28 },
  { id: 2, name: 'Veteran', react: 0.5,  aimErr: 3.6, burst: [3, 6], rest: [0.4, 0.9],  move: 0.85, gadgets: 0.35, hitBase: 0.40 },
  { id: 3, name: 'Elite',   react: 0.28, aimErr: 2.0, burst: [4, 8], rest: [0.25, 0.6], move: 1.0,  gadgets: 0.8,  hitBase: 0.52 },
];
/** What a blaster is worth in a drone's hands: points a second on a standing body, by family, whatever the table says it
 *  does in a person's. So a drone's blaster gives it a rhythm and a reach, and how long a person lasts in a fight stays put. */
export const BOT_DMG = { rifle: 73, smg: 80, sidearm: 62, sniper: 70, shotgun: 85, heavy: 95 };
/** ... and what a head hit counts for there, not the blaster's own headMul: no full pattern to the head downs a healthy person. */
export const botHead = (w) => (w.pellets > 1 ? 1.25 : 1.6);
/** One hit (one pellet) of blaster `w` fired by a drone. */
export const botDmg = (w) => (BOT_DMG[w.fam] || BOT_DMG.rifle) * w.gap / (w.pellets * (w.burst || 1));
/** Health of an ordinary Last Stand drone. More than a player's, so a wave still lasts with blasters that down a player in five hits. */
export const WAVE_HP = 330;
/** The name of somebody who gave himself none (SPEC 15.9): two short friendly words, never one of a bot or a thing in the game. readyName(number or text): the same one for the same. */
const NAME_WORDS = [['Gold', 'Green', 'Pink', 'Lime', 'Mint', 'Plum', 'Grey', 'Coral'], ['Fox', 'Bear', 'Owl', 'Frog', 'Tiger', 'Panda', 'Koala', 'Otter', 'Seal', 'Lion', 'Duck', 'Robin', 'Goose']];
export function readyName(of) {
  let n = 0; if (typeof of === 'string') for (const c of of) n = (n * 31 + c.charCodeAt(0)) >>> 0; else n = Math.abs(Math.floor(of)) % 1e6 || 0;
  const [a, b] = NAME_WORDS; return a[n % a.length] + ' ' + b[n % b.length];      // 8 and 13 have no divisor in common: 104 names one after another
}
const OLD_NAME = /^Player(\d\d| \d{4})$/;      // what the game of before gave: "Player 9747"
export const isOldName = (n) => OLD_NAME.test(n || ''), isReadyName = (n) => { const [a, b, c] = String(n || '').split(' '); return isOldName(n) || (!c && NAME_WORDS[0].includes(a) && NAME_WORDS[1].includes(b)); };
export const BOT_NAMES = ['Viper', 'Mako', 'Onyx', 'Rook', 'Kestrel', 'Jinx', 'Talon', 'Echo', 'Brick', 'Nova', 'Sable', 'Flint'];

/** Last Stand bosses (SPEC 13.3): every BOSS_EVERY-th wave brings the next one. hp is for one human (+35% for each
 *  more); size scales the drone rig and its hit volumes; escorts arrive with it. */
export const BOSS_EVERY = 5, FIRST_WAVE = 3;      // and s of play until the first wave stands there
export const BOSSES = [
  { id: 'anvil',  name: 'Anvil',  hp: 1500,  size: 1.8, level: 3, escorts: 2, tint: 0xff4a3d },
  { id: 'mauler',   name: 'Mauler',   hp: 2100,  size: 1.8, level: 3, escorts: 2, tint: 0xff9a2e },
  { id: 'lancer',   name: 'Lancer',   hp: 2750, size: 1.9, level: 3, escorts: 3, tint: 0xc77dff },
  { id: 'tempest',  name: 'Tempest',  hp: 3500, size: 1.9, level: 3, escorts: 3, tint: 0x3cc8ff },
  { id: 'colossus', name: 'Colossus', hp: 4500, size: 2.2, level: 3, escorts: 4, tint: 0xffd24a },
];
export const bossOf = (id) => BOSSES.find((b) => b.id === id) || null;
/** Upgrades the squad picks after a boss (SPEC 13.4): "tag one to take it". max = how often it can be taken. */
export const PERKS = {
  medic:     { id: 'medic',     name: 'Medic',     text: 'Full health and a life back', max: 99, tint: 0x7be36b },
  overclock: { id: 'overclock', name: 'Overclock', text: '+15% damage',                 max: 3,  tint: 0xff6b1a, dmg: 0.15 },
  plating:   { id: 'plating',   name: 'Plating',   text: '+30 armor every wave',        max: 3,  tint: 0x3cc8ff, armor: 30 },
  siphon:    { id: 'siphon',    name: 'Siphon',    text: 'Each bot you tag heals 8',  max: 3,  tint: 0xc77dff, heal: 8 },
};
export const PERK_IDS = ['medic', 'overclock', 'plating', 'siphon'];
export const PICK_S = 12;             // seconds the squad has to tag an upgrade
/** Second chance (SPEC 13.16): a Last Stand run played alone may be carried on once. secs = how long the offer stands,
 *  guard = seconds of protection on coming back, hold = how long the host waits for an ad that is playing. */
export const CHANCE = { secs: 8, guard: 3, hold: 240 };
/** Real world, two people who are not both placed (SPEC 13.14): a gadget that lands within this many metres of the spot
 *  a player is held at was thrown at them. The host judges by it, the client warns by it. */
export const AT_SPOT = 1;

/** team 0 = no team (FFA / horde humans). In FFA every foe is drawn in HOSTILE. */
export const TEAM = {
  0: { key: 'solo',  name: 'Solo',  hex: '#e9eee4', int: 0xe9eee4 },
  1: { key: 'ember', name: 'Ember', hex: '#ff7a2e', int: 0xff7a2e },
  2: { key: 'frost', name: 'Frost', hex: '#3cc8ff', int: 0x3cc8ff },
};
export const HOSTILE = { hex: '#ff4a3d', int: 0xff4a3d };
export const FRIENDLY = { hex: '#7be36b', int: 0x7be36b };

export const STREAKS = [
  { n: 2, line: 'double', label: 'Double Tag' },
  { n: 3, line: 'triple', label: 'Triple Tag' },
  { n: 5, line: 'rampage', label: 'Rampage' },
  { n: 7, line: 'unstoppable', label: 'Unstoppable' },
  { n: 10, line: 'legendary', label: 'Legendary' },
];

/** Announcer lines: id -> spoken/on-screen text. Audio may have a recorded take per id. */
export const LINES = {
  three: 'Three', two: 'Two', one: 'One', go: 'Go!',
  first: 'First tag!', double: 'Double tag!', triple: 'Triple tag!', rampage: 'Rampage!',
  unstoppable: 'Unstoppable!', legendary: 'Legendary!', headshot: 'Headshot!', payback: 'Payback!',
  lead_taken: 'You have the lead.', lead_lost: 'You lost the lead.',
  one_min: 'One minute remaining.', ten_sec: 'Ten seconds.', final_min: 'Final minute. No healing.',
  boss: 'Boss incoming.', boss_down: 'Boss down.', perk: 'Pick an upgrade.',
  win: 'Victory!', lose: 'Defeat.', draw: 'Draw.',
  zone_ours: 'Zone secured.', zone_lost: 'Zone lost.', zone_move: 'New zone marked.',
  drop: 'Supply drop inbound.', strike_in: 'Airstrike inbound. Take cover!', strike_out: 'Airstrike on the way.',
  turret_up: 'Turret online.', wave: 'Next wave incoming.', wave_clear: 'Wave cleared.', last_life: 'Last life. Make it count.',
  // said by the client itself (SPEC 13.17)
  nade_near: 'Grenade! Move!', nade_out: 'Grenade out!', flash_out: 'Flash out!',
  behind: 'Behind you!', side_l: 'On your left!', side_r: 'On your right!', low_hp: 'Health low. Take cover.', low_hp_solo: 'Health low.',
  out: "You're out.", last_alive: "You're the last one left.", duel: 'One left. Finish it.', mate_down: 'Teammate down.', foe_down: 'Enemy down.',
  clutch: 'Clutch!', flawless: 'Flawless!', level_up: 'Level up!', new_best: 'New personal best!',
  boss_anvil: 'Anvil incoming.', boss_mauler: 'Mauler incoming.', boss_lancer: 'Lancer incoming.', boss_tempest: 'Tempest incoming.',
  boss_colossus: 'Colossus incoming.', boss_half: 'Boss at half health.', boss_next: 'Boss wave next.',
  perk_medic: 'Medic online.', perk_overclock: 'Overclock online.', perk_plating: 'Plating online.', perk_siphon: 'Siphon online.',
  overcharge: 'Overcharge!',
};

export const DROPS = {
  energy:     { id: 'energy',     name: 'Energy Cell', give: 4 },
  health:     { id: 'health',     name: 'Med Kit',     heal: 100, shield: 40 },
  overcharge: { id: 'overcharge', name: 'Overcharge',  mul: 1.6, dur: 12 },
};

export const XP = { played: 100, win: 300, tag: 100, assist: 50, head: 25, wave: 120, zone: 2, boss: 150 };
export const RANKS = ['Recruit', 'Runner', 'Marksman', 'Vanguard', 'Specter', 'Paragon', 'Apex'];
/** total xp needed to reach level n (n>=1). */
export function xpForLevel(n) { return n <= 1 ? 0 : Math.round(400 * Math.pow(n - 1, 1.5)); }
export function levelForXp(xp) { let n = 1; while (n < 99 && xp >= xpForLevel(n + 1)) n++; return n; }
export function rankForLevel(n) { return RANKS[Math.min(RANKS.length - 1, Math.floor((n - 1) / 3))]; }

/** Blaster finishes, bought in the shop (price in cash; 0 = free). body/accent/alt are 0xRRGGBB.
 *  style: plain | stripes (diagonal bands of alt) | camo (blocks of alt) | weave (fine carbon weave) | metal (polished) |
 *  glow (accent lines light up) | flow (alt drifts along the body) | holo (colour shifts with the view) | fade (body runs
 *  into alt along the barrel) | patina (heat-tempered steel bands) | contour (map lines of alt) | circuit (alt traces, lit
 *  accent nodes) | marble (alt veins). lvl is kept at 1. */
export const SKINS = [
  { id: 'stock',   name: 'Stock',   lvl: 1, price: 0,     style: 'plain',   body: 0x2a2e29, accent: 0xff6b1a },
  { id: 'range',   name: 'Range',   lvl: 1, price: 0,     style: 'plain',   body: 0x4a5240, accent: 0xe8d9a0 },
  { id: 'frost',   name: 'Frost',   lvl: 1, price: 800,   style: 'plain',   body: 0x23323c, accent: 0x3cc8ff },
  { id: 'hazard',  name: 'Hazard',  lvl: 1, price: 1500,  style: 'stripes', body: 0x1c1c1a, accent: 0xf2c200, alt: 0xf2c200 },
  { id: 'arctic',  name: 'Arctic',  lvl: 1, price: 2500,  style: 'plain',   body: 0xd9ddd6, accent: 0xff3b4e },
  { id: 'carbon',  name: 'Carbon',  lvl: 1, price: 4000,  style: 'weave',   body: 0x111312, accent: 0x7be36b, alt: 0x2a2f2c },
  { id: 'digital', name: 'Digital', lvl: 1, price: 6000,  style: 'camo',    body: 0x3b4636, accent: 0xd6e08f, alt: 0x1f2a1c },
  { id: 'tiger',   name: 'Tiger',   lvl: 1, price: 6000,  style: 'stripes', body: 0xd9822b, accent: 0xfff1b8, alt: 0x1a1208 },
  { id: 'neon',    name: 'Neon',    lvl: 1, price: 9000,  style: 'glow',    body: 0x0d0f14, accent: 0x39ff88 },
  { id: 'gold',    name: 'Gilded',  lvl: 1, price: 12000, style: 'metal',   body: 0x8a6a1e, accent: 0xfff1b8 },
  { id: 'dusk',    name: 'Dusk',    lvl: 1, price: 7500,  style: 'fade',    body: 0xff6a3d, accent: 0xffe0b0, alt: 0x4a2a8c },
  { id: 'temper',  name: 'Temper',  lvl: 1, price: 8000,  style: 'patina',  body: 0x3a4a78, accent: 0xffc46b, alt: 0xb0682c },
  { id: 'contour', name: 'Contour', lvl: 1, price: 8500,  style: 'contour', body: 0x20302e, accent: 0x8fe0c0, alt: 0x5fa890 },
  { id: 'circuit', name: 'Circuit', lvl: 1, price: 14000, style: 'circuit', body: 0x0c1814, accent: 0x5cffb0, alt: 0x2f8f63 },
  { id: 'marble',  name: 'Marble',  lvl: 1, price: 16000, style: 'marble',  body: 0xe6e2da, accent: 0xc8a24a, alt: 0x3a3632 },
  { id: 'magma',   name: 'Magma',   lvl: 1, price: 20000, style: 'flow',    body: 0x1a0d08, accent: 0xff5a1a, alt: 0xffc23a },
  { id: 'prism',   name: 'Prism',   lvl: 1, price: 25000, style: 'holo',    body: 0x1b1e2b, accent: 0xffffff },
];

/** Beam colours (tracers, muzzle flash, impact sparks of your shots). tint null = each blaster's own colour;
 *  'cycle' = the hue moves on with every shot. */
export const BEAMS = [
  { id: 'stock',  name: 'Standard', price: 0,     tint: null },
  { id: 'ice',    name: 'Ice',      price: 1000,  tint: 0x7df9ff },
  { id: 'lime',   name: 'Lime',     price: 1000,  tint: 0x9dff5a },
  { id: 'violet', name: 'Violet',   price: 1500,  tint: 0xc77dff },
  { id: 'rose',   name: 'Rose',     price: 1500,  tint: 0xff5fa2 },
  { id: 'gold',   name: 'Gold',     price: 3000,  tint: 0xffd24a },
  { id: 'white',  name: 'Whiteout', price: 3000,  tint: 0xf4f7ff },
  { id: 'prism',  name: 'Prism',    price: 15000, tint: 'cycle' },
];
export const BEAM_IDS = BEAMS.map((b) => b.id);

/** Blaster upgrades. Each mark multiplies the stock numbers: damage, magazine (rounded), reload time. */
export const MARKS = [null,
  { mk: 1, name: 'Mk I',   price: 0,    lvl: 1, dmg: 1,    mag: 1,   reload: 1 },
  { mk: 2, name: 'Mk II',  price: 2500, lvl: 3, dmg: 1.05, mag: 1.1, reload: 0.93 },
  { mk: 3, name: 'Mk III', price: 9000, lvl: 8, dmg: 1.1,  mag: 1.2, reload: 0.86 },
];
const GUNS = {};
/** A blaster's numbers at an upgrade mark (1-3): the WEAPONS[id] shape plus mk. Shared, frozen objects: never change them.
 *  Unknown ids give the Pulse Rifle, unknown marks give Mk I. Use this wherever a PLAYER's blaster is meant. */
export function gunAt(id, mk) {
  const w = Object.prototype.hasOwnProperty.call(WEAPONS, id) ? WEAPONS[id] : WEAPONS.pulse, m = mk === 2 || mk === 3 ? mk : 1, key = w.id + m;
  if (!GUNS[key]) { const M = MARKS[m]; GUNS[key] = Object.freeze({ ...w, mk: m, dmg: +(w.dmg * M.dmg).toFixed(2), mag: Math.round(w.mag * M.mag), reload: +(w.reload * M.reload).toFixed(2) }); }
  return GUNS[key];
}

/** Boosts: used up one per match while armed. shield = bonus shield at every spawn, reload = reload time multiplier,
 *  xp = XP multiplier. fair = still works when the host switches upgrades and boosts off (it does not touch the fight). */
export const BOOSTS = {
  armor: { id: 'armor', name: 'Armor',      price: 150, text: 'Start every life with +30 shield.', shield: 30 },
  hands: { id: 'hands', name: 'Fast Hands', price: 120, text: 'Reload 20% faster.',                reload: 0.8 },
  xp2:   { id: 'xp2',   name: 'Double XP',  price: 200, text: 'Twice the XP from the match.',      xp: 2, fair: true },
};
export const BOOST_IDS = ['armor', 'hands', 'xp2'];

/** Real-money store (SPEC 12.6). provider: 'off' hides it · 'links' opens each product's checkout page (links: { product id: url })
 *  and the buyer comes back with a licence key or a code · 'test' is the sandbox for tests (never reachable in a shipped build).
 *  gumroad: { product id: Gumroad product id } - the game asks Gumroad whether a pasted licence key is real and unused,
 *  and Gumroad counts the use, so a key pays out once. keys: public keys (JWK, ECDSA P-256) that signed redeem codes
 *  (gifts, promotions, other shops) are checked against. Neither = no code field. help: where a buyer can ask for help. */
export const PAY = { provider: 'off', links: {}, gumroad: {}, keys: [], help: '' };
/** Rewarded ads (SPEC 12.7). provider: 'off' | 'gpt' (Google Publisher Tag rewarded slot; unit = '/network/ad-unit') | 'test'. */
export const ADS = { provider: 'off', unit: '' };
