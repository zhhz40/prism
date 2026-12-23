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
  regenDelay: 5,         // seconds out of fire before health starts to grow back (SPEC 13.1)
  regenRate: 12,         // health per second while it does
  oneLifeDmg: 0.5,       // one-life rounds: all damage to players is halved, so everyone lasts twice as long (SPEC 13.2)
};
/** Seconds the win / lose moment stays over the live view before the results open (SPEC 13.5). */
export const END_MOMENT = 1.6;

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
/** The one piece of gear on the simple play screen (SPEC 13.14). */
export const SIMPLE_GADGET = 'nade';

export const MODES = {
  ffa:   { id: 'ffa',   name: 'Free For All',  teams: false, coop: false, limit: 20,  desc: 'Everyone for themselves. Most tags wins.' },
  team:  { id: 'team',  name: 'Team Battle',   teams: true,  coop: false, limit: 40,  desc: 'Ember against Frost. Most team tags wins.' },
  zone:  { id: 'zone',  name: 'Hold The Zone', teams: true,  coop: false, limit: 100, desc: 'Stand in the marked zone to score. First team to 100.', zoneR: 5, zoneMove: 60 },
  horde: { id: 'horde', name: 'Last Stand',    teams: false, coop: true,  limit: 0,   desc: 'Team up against waves of drones. Three lives each.', lives: 3 },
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

/** Last Stand bosses (SPEC 13.3): every BOSS_EVERY-th wave brings the next one. hp is for one human (+35% for each
 *  more); size scales the drone rig and its hit volumes; escorts arrive with it. */
export const BOSS_EVERY = 5;
export const BOSSES = [
  { id: 'anvil',  name: 'Anvil',  hp: 600,  size: 1.8, level: 3, escorts: 2, tint: 0xff4a3d },
  { id: 'mauler',   name: 'Mauler',   hp: 850,  size: 1.8, level: 3, escorts: 2, tint: 0xff9a2e },
  { id: 'lancer',   name: 'Lancer',   hp: 1100, size: 1.9, level: 3, escorts: 3, tint: 0xc77dff },
  { id: 'tempest',  name: 'Tempest',  hp: 1400, size: 1.9, level: 3, escorts: 3, tint: 0x3cc8ff },
  { id: 'colossus', name: 'Colossus', hp: 1800, size: 2.2, level: 3, escorts: 4, tint: 0xffd24a },
];
export const bossOf = (id) => BOSSES.find((b) => b.id === id) || null;
/** Upgrades the squad picks after a boss (SPEC 13.4): "tag one to take it". max = how often it can be taken. */
export const PERKS = {
  medic:     { id: 'medic',     name: 'Medic',     text: 'Full health and a life back', max: 99, tint: 0x7be36b },
  overclock: { id: 'overclock', name: 'Overclock', text: '+15% damage',                 max: 3,  tint: 0xff6b1a, dmg: 0.15 },
  plating:   { id: 'plating',   name: 'Plating',   text: '+30 armor every wave',        max: 3,  tint: 0x3cc8ff, armor: 30 },
  siphon:    { id: 'siphon',    name: 'Siphon',    text: 'Each drone you tag heals 8',  max: 3,  tint: 0xc77dff, heal: 8 },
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
  clutch: 'Clutch!', flawless: 'Flawless!', level_up: 'Level up!',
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
 *  glow (accent lines light up) | flow (alt drifts along the body) | holo (colour shifts with the view). lvl is kept at 1. */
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
