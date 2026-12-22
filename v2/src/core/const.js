// Prism Tag v2 — shared rules tables. READ-ONLY for module authors (ask for changes in your report).
export const VERSION = '2.0';
export const NET_PREFIX = 'prismtag-v2-';
/** The public home of the game. Shown (with a QR code) wherever the camera or online play cannot work. */
export const PLAY_URL = 'https://zhhz40.github.io/prism/';
export const TICK_HZ = 15;            // host simulation + snapshot rate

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
  spawnGuard: 2.5,       // seconds of spawn protection (ends early when you fire)
  walk: 4.4,             // m/s in the sim arena
  adsWalk: 2.6,
  energyMax: 10,
  energyStart: 3,
  energyEvery: 12,       // +1 energy every N seconds alive
  energyPerTag: 2,
  energyPerAssist: 1,
  headMul: 1.6,
  assistWindow: 8,       // seconds: damage dealt this recently counts as an assist
  countdown: 4,          // seconds of 3-2-1 before play
  dropEvery: [40, 60],   // supply drop interval range (s)
  maxPlayers: 8,
};

/** Weapons. spread/kick in degrees, range in metres, gap/reload in seconds.
 *  falloff: [startDist, minMul] — damage scales linearly from 1 at startDist to minMul at range.
 *  cone: multiplier on the AR aim-cone tolerance (real people, GPS + compass). */
export const WEAPONS = {
  pulse:    { id: 'pulse',    name: 'Pulse Rifle', cls: 'Rifle',    auto: true,  mag: 24, gap: 0.15, dmg: 11, pellets: 1, range: 48, falloff: [30, 0.7],  reload: 1.7, spreadHip: 1.3, spreadAds: 0.25, bloom: 0.35, kick: [0.9, 0.35], zoom: 1.35, scope: false, move: 1.0,  cone: 1.0,  headMul: 1.6, tint: 0xffa040 },
  scatter:  { id: 'scatter',  name: 'Scatter',     cls: 'Shotgun',  auto: false, mag: 6,  gap: 0.85, dmg: 9,  pellets: 8, range: 20, falloff: [8, 0.35],  reload: 2.3, spreadHip: 4.2, spreadAds: 3.2,  bloom: 0,    kick: [4.5, 1.2],  zoom: 1.15, scope: false, move: 0.97, cone: 1.5,  headMul: 1.25, tint: 0xff7a2e },
  longshot: { id: 'longshot', name: 'Longshot',    cls: 'Marksman', auto: false, mag: 4,  gap: 1.2,  dmg: 70, pellets: 1, range: 95, falloff: [95, 1],    reload: 2.6, spreadHip: 3.5, spreadAds: 0.03, bloom: 0,    kick: [5.5, 0.8],  zoom: 3.4,  scope: true,  move: 0.9,  cone: 0.6,  headMul: 2.0, tint: 0x9fe8ff },
  volt:     { id: 'volt',     name: 'Volt',        cls: 'SMG',      auto: true,  mag: 32, gap: 0.08, dmg: 7,  pellets: 1, range: 28, falloff: [14, 0.55], reload: 1.4, spreadHip: 1.9, spreadAds: 0.9,  bloom: 0.22, kick: [0.55, 0.45], zoom: 1.2,  scope: false, move: 1.08, cone: 1.15, headMul: 1.5, tint: 0x7df9ff },
};
export const WEAPON_IDS = ['pulse', 'scatter', 'longshot', 'volt'];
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

export const MODES = {
  ffa:   { id: 'ffa',   name: 'Free For All',  teams: false, coop: false, limit: 20,  desc: 'Everyone for themselves. Most tags wins.' },
  team:  { id: 'team',  name: 'Team Battle',   teams: true,  coop: false, limit: 40,  desc: 'Ember against Frost. Most team tags wins.' },
  zone:  { id: 'zone',  name: 'Hold The Zone', teams: true,  coop: false, limit: 100, desc: 'Stand in the marked zone to score. First team to 100.', zoneR: 5, zoneMove: 60 },
  horde: { id: 'horde', name: 'Last Stand',    teams: false, coop: true,  limit: 0,   desc: 'Team up against waves of drones. Three lives each.', lives: 3 },
};
export const MODE_IDS = ['ffa', 'team', 'zone', 'horde'];
export const MINUTES = [3, 5, 8, 10];

/** Real-world play space (set.space): how far from the players drones, zones and supply pods are placed.
 *  near/far = spawn ring (m), radius = roaming limit around the centre (m), fight = the distance drones like to fight at. */
export const SPACES = {
  room:  { id: 'room',  name: 'Room',  hint: 'Indoors, a few steps each way',   near: 2.5, far: 6,  radius: 8,  fight: 4 },
  yard:  { id: 'yard',  name: 'Yard',  hint: 'A garden, driveway or courtyard', near: 5,   far: 13, radius: 18, fight: 8 },
  field: { id: 'field', name: 'Field', hint: 'A park or pitch with room to run', near: 9,  far: 24, radius: 45, fight: 14 },
};
export const SPACE_IDS = ['room', 'yard', 'field'];
/** The space of a match settings object (unknown or missing -> yard). */
export function spaceOf(set) { return SPACES[set && set.space] || SPACES.yard; }

/** Bot skill. react (s) before first shot, aimErr (deg), burst/rest ranges, move speed multiplier,
 *  gadgets = chance weight to use gadgets, hitBase = per-shot hit chance at 10 m on a still target. */
export const BOT_LEVELS = [null,
  { id: 1, name: 'Rookie',  react: 0.9,  aimErr: 6.5, burst: [2, 4], rest: [0.7, 1.4],  move: 0.7,  gadgets: 0,    hitBase: 0.28 },
  { id: 2, name: 'Veteran', react: 0.5,  aimErr: 3.6, burst: [3, 6], rest: [0.4, 0.9],  move: 0.85, gadgets: 0.35, hitBase: 0.40 },
  { id: 3, name: 'Elite',   react: 0.28, aimErr: 2.0, burst: [4, 8], rest: [0.25, 0.6], move: 1.0,  gadgets: 0.8,  hitBase: 0.52 },
];
export const BOT_NAMES = ['Viper', 'Mako', 'Onyx', 'Rook', 'Kestrel', 'Jinx', 'Talon', 'Echo', 'Brick', 'Nova', 'Sable', 'Flint'];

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
  one_min: 'One minute remaining.', ten_sec: 'Ten seconds.',
  win: 'Victory!', lose: 'Defeat.', draw: 'Draw.',
  zone_ours: 'Zone secured.', zone_lost: 'Zone lost.', zone_move: 'New zone marked.',
  drop: 'Supply drop inbound.', strike_in: 'Airstrike inbound. Take cover!', strike_out: 'Airstrike on the way.',
  turret_up: 'Turret online.', wave: 'Next wave incoming.', wave_clear: 'Wave cleared.', last_life: 'Last life. Make it count.',
};

export const DROPS = {
  energy:     { id: 'energy',     name: 'Energy Cell', give: 4 },
  health:     { id: 'health',     name: 'Med Kit',     heal: 100, shield: 40 },
  overcharge: { id: 'overcharge', name: 'Overcharge',  mul: 1.6, dur: 12 },
};

export const XP = { played: 100, win: 300, tag: 100, assist: 50, head: 25, wave: 120, zone: 2 };
export const RANKS = ['Recruit', 'Runner', 'Marksman', 'Vanguard', 'Specter', 'Warden', 'Apex'];
/** total xp needed to reach level n (n>=1). */
export function xpForLevel(n) { return n <= 1 ? 0 : Math.round(400 * Math.pow(n - 1, 1.5)); }
export function levelForXp(xp) { let n = 1; while (n < 99 && xp >= xpForLevel(n + 1)) n++; return n; }
export function rankForLevel(n) { return RANKS[Math.min(RANKS.length - 1, Math.floor((n - 1) / 3))]; }

/** Blaster finishes, unlocked by level. body/accent are 0xRRGGBB. */
export const SKINS = [
  { id: 'stock',  name: 'Stock',   lvl: 1,  body: 0x2a2e29, accent: 0xff6b1a },
  { id: 'range',  name: 'Range',   lvl: 2,  body: 0x4a5240, accent: 0xe8d9a0 },
  { id: 'frost',  name: 'Frost',   lvl: 3,  body: 0x23323c, accent: 0x3cc8ff },
  { id: 'hazard', name: 'Hazard',  lvl: 5,  body: 0x1c1c1a, accent: 0xf2c200 },
  { id: 'arctic', name: 'Arctic',  lvl: 7,  body: 0xd9ddd6, accent: 0xff3b4e },
  { id: 'carbon', name: 'Carbon',  lvl: 9,  body: 0x111312, accent: 0x7be36b },
  { id: 'gold',   name: 'Gilded',  lvl: 12, body: 0x8a6a1e, accent: 0xfff1b8 },
];
