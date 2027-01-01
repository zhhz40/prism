// Prism Tag v2 — Economy (SPEC 12): cash, the shop, blaster upgrades, boosts, the daily reward, daily tasks and the
// real-money products. Pure logic on a profile object: no DOM, no storage, no clock. Callers pass `now` (ms since
// epoch) and save the profile afterwards (store.js: commit). READ-ONLY for module authors (ask for changes).
import { WEAPONS, WEAPON_IDS, GUN_IDS, BLADE, DEFAULT_SLOTS, SKINS, BEAMS, BOOSTS, BOOST_IDS, MARKS, XP, levelForXp } from './const.js';

export const ECON_V = 1;
export const START_CASH = 300;
export const CASH_CAP = 9999999;
export const MAX_ARMED = 2;           // boosts that can ride into one match
export const MAX_STOCK = 99;          // of one boost
export const MAX_CODES = 5000;        // redeemed code serials a profile remembers (pay.js stops redeeming there: none is ever forgotten)
export const XP_CAP = 1e9;            // far past the top level; keeps XP a number that survives a save
export const MAX_COUNT = 9999;        // most tags, assists, headshots, waves, bosses or zone points one match is paid for (a board is only as honest as its host)
export const FULL_SECS = 90;          // a match this long pays in full for playing and winning (SPEC 13.2)

/** Cash paid at the end of a match. friends = extra share when another person played; level rewards on top. */
export const CASH = { played: 60, win: 100, tag: 15, assist: 8, head: 5, wave: 30, boss: 100, zone: 1, friends: 0.5, levelBase: 150, levelStep: 50, tasksBonus: 300 };
/** Daily reward ladder: day 1..7 of a streak, then it starts over. Missing a day starts over too. */
export const DAILY = [100, 150, 200, 250, 300, 400, 800];
/** Blasters: [cash, level]. The three starters and the blade are free. */
export const BLASTER_PRICE = { pulse: [0, 1], scatter: [0, 1], spark: [0, 1], edge: [0, 1], hush: [900, 1], buzz: [1100, 2], volt: [1200, 2],
  trident: [1600, 2], brute: [1800, 3], wasp: [1900, 3], skylark: [2400, 3], torrent: [2800, 4], cyclone: [2900, 5], forge: [3200, 4],
  longshot: [3500, 4], meridian: [4200, 6], monsoon: [5500, 7], cadence: [6500, 8] };

/** Daily tasks. need/cash by tier (0 easy .. 2 hard). stat = what a finished match adds (see applyMatch). */
export const TASKS = {
  tags:    { id: 'tags',    stat: 'k',      need: [8, 12, 16], cash: [150, 250, 350], text: (n) => 'Tag ' + n + ' players' },
  heads:   { id: 'heads',   stat: 'heads',  need: [3, 5, 8],   cash: [150, 250, 350], text: (n) => 'Land ' + n + ' headshots' },
  wins:    { id: 'wins',    stat: 'win',    need: [1, 2, 3],   cash: [200, 300, 450], text: (n) => (n === 1 ? 'Win a match' : 'Win ' + n + ' matches') },
  matches: { id: 'matches', stat: 'played', need: [2, 3, 4],   cash: [120, 200, 280], text: (n) => 'Play ' + n + ' matches' },
  assists: { id: 'assists', stat: 'a',      need: [3, 5, 7],   cash: [150, 250, 350], text: (n) => 'Get ' + n + ' assists' },
  friends: { id: 'friends', stat: 'social', need: [1, 2, 3],   cash: [250, 350, 450], text: (n) => (n === 1 ? 'Play a match with a friend' : 'Play ' + n + ' matches with friends') },
};
export const TASK_IDS = Object.keys(TASKS);
export const TASKS_A_DAY = 3;

/** Things sold for real money (prices in US dollars; the checkout page has the final say). once = one per profile.
 *  give: { cash, items: [item ids], boosts: { boost id: count } }. The 'double' product doubles match cash for good. */
export const PRODUCTS = [
  { id: 'cash1',   name: 'Stack',        usd: 0.99,  give: { cash: 4000 } },
  { id: 'cash2',   name: 'Case',         usd: 4.99,  give: { cash: 24000 } },
  { id: 'cash3',   name: 'Vault',        usd: 9.99,  give: { cash: 55000 } },
  { id: 'cash4',   name: 'Bank',         usd: 19.99, give: { cash: 125000 }, tag: 'Best value' },
  { id: 'starter', name: 'Starter pack', usd: 1.99,  once: true, give: { cash: 6000, items: ['b:volt', 'f:neon'], boosts: { armor: 3 } }, tag: 'One time' },
  { id: 'double',  name: 'Double Cash',  usd: 4.99,  once: true, give: {}, text: 'Twice the cash from every match, for good.' },
];
const PRODUCT = {}; for (const pr of PRODUCTS) PRODUCT[pr.id] = pr;
export const product = (id) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(PRODUCT, id) ? PRODUCT[id] : null);
/** How much more cash per dollar a pack gives than the smallest one, in percent (0 for the smallest). */
export function packBonus(pr) {
  const base = PRODUCTS[0], c = pr && pr.give && pr.give.cash;
  if (!c || !pr.usd || pr.id === base.id) return 0;
  return Math.max(0, Math.round(((c / pr.usd) / (base.give.cash / base.usd) - 1) * 100));
}

// ---------------------------------------------------------------- catalogue
// Item ids: b:<weapon> blaster · m:<weapon>:<2|3> upgrade mark · f:<skin> finish · t:<beam> beam · x:<boost> boost.
function build() {
  const out = [];
  for (const id of WEAPON_IDS) { const pr = BLASTER_PRICE[id] || [0, 1]; out.push({ id: 'b:' + id, kind: 'blaster', ref: id, name: WEAPONS[id].name, price: pr[0], lvl: pr[1] }); }
  for (const id of GUN_IDS) for (let mk = 2; mk < MARKS.length; mk++) out.push({ id: 'm:' + id + ':' + mk, kind: 'mark', ref: id, mk, name: WEAPONS[id].name + ' ' + MARKS[mk].name, price: MARKS[mk].price, lvl: MARKS[mk].lvl });
  for (const s of SKINS) out.push({ id: 'f:' + s.id, kind: 'finish', ref: s.id, name: s.name, price: s.price || 0, lvl: 1 });
  for (const b of BEAMS) out.push({ id: 't:' + b.id, kind: 'beam', ref: b.id, name: b.name, price: b.price || 0, lvl: 1 });
  for (const id of BOOST_IDS) out.push({ id: 'x:' + id, kind: 'boost', ref: id, name: BOOSTS[id].name, price: BOOSTS[id].price, lvl: 1, many: true });
  return out;
}
export const ITEMS = build();
const BY_ID = {}; for (const it of ITEMS) BY_ID[it.id] = it;
const has = (o, k) => !!o && typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);   // ids are strings: ['pulse'] is not 'pulse'
export const item = (id) => (has(BY_ID, id) ? BY_ID[id] : null);
/** The quality step of an item, 1..5, by what it costs (the line under it: tokens.css .q-1 to .q-5). */
export const bandOf = (id) => { const p = (item(id) || { price: 0 }).price; return p <= 0 ? 1 : p <= 1500 ? 2 : p <= 4000 ? 3 : p <= 9000 ? 4 : 5; };
export const itemsOf = (kind) => ITEMS.filter((it) => it.kind === kind);

// ---------------------------------------------------------------- helpers
const int = (v) => { const n = typeof v === 'number' || typeof v === 'string' ? Math.floor(+v) : NaN; return Number.isFinite(n) && n > 0 ? n : 0; };
const str = (v) => (typeof v === 'string' ? v : '');
const count = (v) => Math.min(MAX_COUNT, int(v));
/** A share of one match that a short round left on a task (applyMatch): more than nothing, less than one. */
const isPart = (v) => typeof v === 'number' && v > 0 && v < 1;
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const pad = (n) => (n < 10 ? '0' : '') + n;
/** The player's calendar day, as 'YYYY-MM-DD' in local time. */
export function dayKey(now) { const d = new Date(now); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function dayNumber(key) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || ''); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5) : NaN; }
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function note(p, now, k, id, c) { if (!Array.isArray(p.log)) p.log = []; p.log.unshift({ t: Math.round(+now) || 0, k, id, c }); if (p.log.length > 40) p.log.length = 40; }
/** Adds cash up to the cap and returns what really arrived. */
function addCash(p, n) { const before = Math.min(CASH_CAP, int(p.cash)), add = Math.min(int(n), CASH_CAP - before); p.cash = before + add; p.earned = int(p.earned) + add; return add; }
const isDay = (k) => typeof k === 'string' && Number.isFinite(dayNumber(k));

/** The upgrade mark (1-3) of a blaster on this profile. */
export function markOf(p, weaponId) { const m = p && p.marks && has(p.marks, weaponId) ? p.marks[weaponId] : 1; return m === 2 || m === 3 ? m : 1; }
export function owns(p, id) {
  const it = item(id); if (!it || !p) return false;
  if (it.kind === 'mark') return has(p.own, 'b:' + it.ref) && markOf(p, it.ref) >= it.mk;
  if (it.kind === 'boost') return int(p.boosts && p.boosts[it.ref]) > 0;
  return has(p.own, id) && p.own[id] === true;
}
export const stock = (p, boostId) => int(p && p.boosts && has(p.boosts, boostId) ? p.boosts[boostId] : 0);
/** Is this item in use: a blaster in a slot (the blade always is: everyone carries it), the finish or beam worn, a boost armed for the next match. */
export function equipped(p, id) {
  const it = item(id); if (!it || !p) return false;
  if (it.kind === 'blaster') return it.ref === BLADE || (Array.isArray(p.slots) && p.slots.indexOf(it.ref) >= 0);
  if (it.kind === 'finish') return p.skin === it.ref;
  if (it.kind === 'beam') return (p.beam || 'stock') === it.ref;
  if (it.kind === 'boost') return Array.isArray(p.use) && p.use.indexOf(it.ref) >= 0;
  return false;
}

/** Bring any saved profile up to the current shape (new players, old saves, hand-edited junk). Idempotent. */
export function upgradeProfile(p) {
  if (!p || typeof p !== 'object') return p;
  const fresh = !(int(p.econ) >= 1);
  p.cash = fresh ? START_CASH : Math.min(CASH_CAP, int(p.cash));
  p.earned = int(p.earned); p.spent = int(p.spent);
  const own = {}, s = (Array.isArray(p.slots) ? p.slots : []).map(str);
  if (p.own && typeof p.own === 'object') for (const k of Object.keys(p.own)) { const it = item(k); if (it && !it.many && it.kind !== 'mark' && p.own[k] === true) own[k] = true; }
  for (const it of ITEMS) if (!it.many && it.kind !== 'mark' && it.price === 0) own[it.id] = true;
  if (fresh && typeof p.skin === 'string' && item('f:' + p.skin)) own['f:' + p.skin] = true;        // an old save keeps the finish it wore
  if (fresh) for (const w of s) if (item('b:' + w)) own['b:' + w] = true;   // ...and the blasters it carried
  p.own = own;
  const marks = {};
  for (const id of GUN_IDS) { const m = p.marks && has(p.marks, id) ? p.marks[id] : 1; if ((m === 2 || m === 3) && own['b:' + id]) marks[id] = m; }
  p.marks = marks;
  const boosts = {};
  for (const id of BOOST_IDS) { const n = Math.min(MAX_STOCK, int(p.boosts && has(p.boosts, id) ? p.boosts[id] : 0)); if (n) boosts[id] = n; }
  p.boosts = boosts;
  const use = [];
  if (Array.isArray(p.use)) for (const id of p.use) if (has(boosts, id) && use.indexOf(id) < 0 && use.length < MAX_ARMED) use.push(id);
  p.use = use;
  if (!(typeof p.skin === 'string' && own['f:' + p.skin])) p.skin = SKINS[0].id;
  if (!(typeof p.beam === 'string' && own['t:' + p.beam])) p.beam = BEAMS[0].id;
  const mine = GUN_IDS.filter((id) => own['b:' + id]), fits = (id) => mine.includes(id);          // the blade is never in a slot
  if (!(s.length === 2 && s[0] !== s[1] && fits(s[0]) && fits(s[1]))) {
    const a = fits(s[0]) ? s[0] : mine.find((id) => id !== s[1]), b = fits(s[1]) && s[1] !== a ? s[1] : mine.find((id) => id !== a);
    p.slots = a && b ? [a, b] : DEFAULT_SLOTS.slice();
  } else p.slots = s;
  const perks = {};
  if (p.perks && typeof p.perks === 'object') for (const pr of PRODUCTS) if (pr.once && p.perks[pr.id] === true) perks[pr.id] = true;
  p.perks = perks;
  const d = p.daily && typeof p.daily === 'object' ? p.daily : {};
  p.daily = { day: isDay(d.day) ? d.day : '', streak: Math.min(int(d.streak), 9999) };
  const t = p.tasks && typeof p.tasks === 'object' ? p.tasks : {}, seen = {};
  p.tasks = { day: isDay(t.day) ? t.day : '', bonus: t.bonus === true,
    list: (Array.isArray(t.list) ? t.list : []).filter((x) => x && has(TASKS, x.id) && !seen[x.id] && (seen[x.id] = true)).slice(0, TASKS_A_DAY)
      .map((x) => { const t = { id: x.id, tier: Math.min(2, int(x.tier)), have: int(x.have), done: x.done === true }; if (isPart(x.part)) t.part = x.part; return t; }) };
  const codes = {}; let kept = 0;
  if (p.codes && typeof p.codes === 'object') for (const k of Object.keys(p.codes)) if (p.codes[k] === true && kept < MAX_CODES) { codes[k] = true; kept++; }
  p.codes = codes;
  p.log = Array.isArray(p.log) ? p.log.filter((e) => e && typeof e === 'object' && !Array.isArray(e)).slice(0, 40) : [];
  p.econ = ECON_V;
  return p;
}

// ---------------------------------------------------------------- shop
/** Can this profile buy the item now? { ok, item } or { ok: false, why } with why one of:
 *  'unknown' · 'owned' · 'need' (+ need: the item to own first) · 'level' (+ lvl) · 'cash' (+ short) · 'full' (boost stock). */
export function canBuy(p, id) {
  const it = item(id);
  if (!it || !p) return { ok: false, why: 'unknown' };
  if (!it.many && owns(p, id)) return { ok: false, why: 'owned', item: it };
  if (it.kind === 'mark') {
    if (!owns(p, 'b:' + it.ref)) return { ok: false, why: 'need', need: 'b:' + it.ref, item: it };
    if (markOf(p, it.ref) < it.mk - 1) return { ok: false, why: 'need', need: 'm:' + it.ref + ':' + (it.mk - 1), item: it };
  }
  if (it.many && stock(p, it.ref) >= MAX_STOCK) return { ok: false, why: 'full', item: it };
  if (levelForXp(int(p.xp)) < it.lvl) return { ok: false, why: 'level', lvl: it.lvl, item: it };
  if (int(p.cash) < it.price) return { ok: false, why: 'cash', short: it.price - int(p.cash), item: it };
  return { ok: true, item: it };
}
function give(p, id, n) {
  const it = item(id); if (!it) return false;
  if (it.kind === 'mark') { p.own['b:' + it.ref] = true; p.marks[it.ref] = Math.max(markOf(p, it.ref), it.mk); }
  else if (it.kind === 'boost') p.boosts[it.ref] = Math.min(MAX_STOCK, stock(p, it.ref) + Math.max(1, int(n)));
  else p.own[id] = true;
  return true;
}
/** Buy one item with cash. Same answers as canBuy; on success the profile is charged and { ok, item, cash } returns. */
export function buy(p, id, now) {
  const c = canBuy(p, id); if (!c.ok) return c;
  const it = c.item;
  p.cash = int(p.cash) - it.price; p.spent = int(p.spent) + it.price;
  give(p, id, 1); note(p, now, 'buy', id, -it.price);
  return { ok: true, item: it, cash: p.cash };
}
/** Second chance (SPEC 13.16): carrying on a Last Stand run played alone costs this much cash, once a run. */
export const CHANCE_COST = 150;
/** Charge it. { ok, cash } or { ok: false, why: 'unknown' | 'cash', short }. */
export function payChance(p, now) {
  if (!p) return { ok: false, why: 'unknown' };
  if (int(p.cash) < CHANCE_COST) return { ok: false, why: 'cash', short: CHANCE_COST - int(p.cash) };
  p.cash = int(p.cash) - CHANCE_COST; p.spent = int(p.spent) + CHANCE_COST;
  note(p, now, 'chance', '', -CHANCE_COST);
  return { ok: true, cash: p.cash };
}
/** Wear a finish or a beam you own. Blasters go through setSlot, boosts through arm. */
export function equip(p, id) {
  const it = item(id);
  if (!it || !p) return { ok: false, why: 'unknown' };
  if (!owns(p, id)) return { ok: false, why: 'locked', item: it };
  if (it.kind === 'finish') p.skin = it.ref; else if (it.kind === 'beam') p.beam = it.ref; else return { ok: false, why: 'kind', item: it };
  return { ok: true, item: it };
}
/** Put an owned blaster in slot 0 or 1 (the blade has its own place: 'kind'). Picking the blaster of the other slot swaps the two. */
export function setSlot(p, i, weaponId) {
  if (!p || (i !== 0 && i !== 1) || typeof weaponId !== 'string' || !item('b:' + weaponId)) return { ok: false, why: 'unknown' };
  if (!GUN_IDS.includes(weaponId)) return { ok: false, why: 'kind' };
  if (!owns(p, 'b:' + weaponId)) return { ok: false, why: 'locked' };
  const s = Array.isArray(p.slots) && p.slots.length === 2 ? p.slots.slice() : DEFAULT_SLOTS.slice();
  if (s[i] === weaponId) return { ok: true, slots: s, same: true };
  let swapped = false;
  if (s[1 - i] === weaponId) { s.reverse(); swapped = true; } else s[i] = weaponId;
  p.slots = s;
  return { ok: true, slots: s.slice(), swapped };
}
/** Arm (or disarm) a boost for the coming matches. Up to MAX_ARMED different boosts; needs stock. */
export function arm(p, boostId, on) {
  if (!p || !has(BOOSTS, boostId)) return { ok: false, why: 'unknown' };
  const use = Array.isArray(p.use) ? p.use.filter((id) => id !== boostId) : [];
  if (on) {
    if (!stock(p, boostId)) return { ok: false, why: 'none' };
    if (use.length >= MAX_ARMED) return { ok: false, why: 'max' };
    use.push(boostId);
  }
  p.use = use;
  return { ok: true, use: use.slice() };
}
/** A match starts: use up one of each armed boost and return their ids. A boost that runs out is disarmed.
 *  fair = the host switched upgrades and boosts off: only boosts that do not touch the fight (xp) are used. */
export function takeBoosts(p, now, fair) {
  const used = [];
  if (!p || !Array.isArray(p.use)) return used;
  for (const id of p.use.slice()) {
    if (!has(BOOSTS, id) || !stock(p, id) || (fair && !BOOSTS[id].fair)) continue;
    p.boosts[id] = stock(p, id) - 1; used.push(id); note(p, now, 'use', 'x:' + id, 0);
    if (!p.boosts[id]) { delete p.boosts[id]; p.use = p.use.filter((x) => x !== id); }
  }
  return used;
}

// ---------------------------------------------------------------- earning
export const levelCash = (level) => CASH.levelBase + CASH.levelStep * int(level);
/** The share of the "played" and "win" pay a match of this length earns (SPEC 13.2): secs / FULL_SECS, at most 1.
 *  A result that does not say how long it ran (an older host) counts as full length. With a board row that says how
 *  long its player was in the match (row.secs: someone who joined late), the shorter of the two counts. */
export function lengthMul(result, row) {
  const of = (o) => { const secs = o && typeof o === 'object' ? o.secs : undefined; return typeof secs === 'number' && Number.isFinite(secs) ? Math.min(1, Math.max(0, secs / FULL_SECS)) : 1; };
  return Math.min(of(result), of(row));
}
/** What a tag of a bot is worth to somebody who is alone, by how good they were at that moment (q of form.js: 1 = Rookie .. 3 = Elite), how many were against him and with him, and where. Against better
 *  ones an hour brings fewer tags; this way it brings the same (SPEC 13.2). Only what a tag pays grows: who idles or loses on purpose gains nothing.
 *  Rows: with one, three and seven against him; measured with tools/solo.mjs. ONE: a round with one life each, where a better bot ends it sooner. */
const WORTH = { room: [0.14, 0.4, 0.22], yard: [0.31, 0.6, 0.65], field: [0.27, 0.5, 0.68] }, WORTH_ONE = { room: [0, 0.14, 0.35], yard: [0.22, 0.4, 0.4], field: [0.12, 0.35, 0.28] }, WORTH_MOST = [2.7, 3.5];
export function tagWorth(q, foes, mates, space, one) {
  const T = one ? WORTH_ONE : WORTH, W = has(T, space) ? T[space] : T.yard, n = one ? foes : foes / Math.sqrt(1 + mates);
  const k = (n <= 3 ? W[0] + (W[1] - W[0]) * Math.max(0, n - 1) / 2 : W[1] + (W[2] - W[1]) * Math.min(1, (n - 3) / 4)) * (one ? 1 + 0.25 * mates : 1);
  return Math.min(WORTH_MOST[one ? 1 : 0], 1 + k * Math.pow(Math.max(0, q - 1), one ? 2.5 : 1.25));
}
/** The same for a finished match: what its host says a tag was worth on average (result.worth), and nothing more than 1 with another person on the board. */
export function worthOf(result) {
  const w = result && result.worth, B = result && Array.isArray(result.board) ? result.board : [];
  return typeof w === 'number' && w > 1 && B.some((r) => r && r.bot) && B.filter((r) => r && !r.bot).length === 1 ? Math.min(WORTH_MOST[1], w) : 1;
}
/** What one board row is paid for, every count capped: tags, assists, headshots, and by mode waves, bosses, zone points.
 *  Waves and bosses are the row's own where the host says them (cleared while that player was in the squad: SPEC
 *  13.11), else the squad's. */
export function tally(result, row) {
  const horde = result.mode === 'horde', zone = result.mode === 'zone' && row.team && result.teamScore;
  const mine = (key) => (!horde ? 0 : count(typeof row[key] === 'number' && Number.isFinite(row[key]) ? row[key] : result[key]));
  return { k: count(row.k), a: count(row.a), heads: count(row.heads), waves: mine('waves'), bosses: mine('bosses'),
    zone: zone ? count(result.teamScore[row.team]) : 0 };
}
/** XP for one finished match, from the XP table (0 without a board row: spectators earn nothing). */
export function matchXp(result, row, outcome) {
  if (!row || typeof row !== 'object') return 0;
  const r = result && typeof result === 'object' ? result : {}, t = tally(r, row);
  return Math.round((XP.played + (outcome === 'win' ? XP.win : 0)) * lengthMul(r, row) + Math.round(XP.tag * t.k * worthOf(r)) + XP.assist * t.a + XP.head * t.heads
    + XP.wave * t.waves + XP.boss * t.bosses + XP.zone * t.zone);
}
/** Cash for one finished match. m: { result, row, outcome, humans }. Returns { total, parts: [{ label, cash, bonus? }] }.
 *  A part that pays nothing is left out. */
export function matchCash(m, p) {
  const result = m && m.result && typeof m.result === 'object' ? m.result : {}, row = m && m.row, parts = [];
  if (!row || typeof row !== 'object') return { total: 0, parts };
  const t = tally(result, row), mul = lengthMul(result, row), worth = worthOf(result), played = Math.round(CASH.played * mul), win = m.outcome === 'win' ? Math.round(CASH.win * mul) : 0;
  if (played) parts.push({ label: 'Match played', cash: played });
  if (win) parts.push({ label: 'Win', cash: win });
  if (t.k) parts.push({ label: plural(t.k, 'tag'), cash: Math.round(t.k * CASH.tag * worth) });
  if (t.a) parts.push({ label: plural(t.a, 'assist'), cash: t.a * CASH.assist });
  if (t.heads) parts.push({ label: plural(t.heads, 'headshot'), cash: Math.round(t.heads * CASH.head * worth) });
  if (t.waves) parts.push({ label: plural(t.waves, 'wave'), cash: t.waves * CASH.wave });
  if (t.bosses) parts.push({ label: t.bosses + (t.bosses === 1 ? ' boss' : ' bosses'), cash: t.bosses * CASH.boss });
  if (t.zone) parts.push({ label: 'Zone points', cash: t.zone * CASH.zone });
  let total = parts.reduce((s, x) => s + x.cash, 0);
  if (int(m.humans) >= 2) { const b = Math.round(total * CASH.friends); parts.push({ label: 'Friends bonus', cash: b, bonus: true }); total += b; }
  if (p && p.perks && p.perks.double === true) { parts.push({ label: 'Double Cash', cash: total, bonus: true }); total *= 2; }
  return { total, parts };
}

/** Today's tasks for this profile (rolls the list over on a new day). Each: { id, tier, need, have, cash, text, done }. */
export function tasksFor(p, now) {
  const day = dayKey(now);
  const back = !!p.tasks && isDay(p.tasks.day) && dayNumber(day) < dayNumber(p.tasks.day);   // a clock set back keeps the list it has: a day's tasks never pay twice
  if (!p.tasks || (p.tasks.day !== day && !back) || !Array.isArray(p.tasks.list) || !p.tasks.list.length) {
    const pool = TASK_IDS.slice(), list = [];
    let h = hash(day + '|' + str(p.pid));
    while (list.length < TASKS_A_DAY && pool.length) {
      const id = pool.splice(h % pool.length, 1)[0]; h = hash(id + h);
      list.push({ id, tier: h % 3, have: 0, done: false }); h = hash('t' + h);
    }
    p.tasks = { day, bonus: false, list };
  }
  return p.tasks.list.map((t) => { const T = TASKS[t.id], need = T.need[t.tier]; return { id: t.id, tier: t.tier, need, have: Math.min(need, int(t.have)), cash: T.cash[t.tier], text: T.text(need), done: t.done === true }; });
}

/** The daily reward: { ready, index (0-6: the rung to claim now, or the one claimed today), cash, streak }. */
export function dailyState(p, now) {
  const today = dayKey(now), last = p && p.daily ? p.daily.day : '', streak = int(p && p.daily && p.daily.streak);
  const gap = last ? dayNumber(today) - dayNumber(last) : Infinity;
  const ready = Number.isFinite(dayNumber(today)) && !(gap < 1);   // a clock set back (gap < 0) never pays again; no real time, no pay
  const run = ready ? (gap === 1 ? streak : 0) + 1 : Math.max(1, streak);
  const index = (run - 1) % DAILY.length;
  return { ready, index, cash: DAILY[index], streak: ready ? run - 1 : streak };
}
export function claimDaily(p, now) {
  const s = dailyState(p, now);
  if (!s.ready) return { ok: false, why: 'claimed' };
  p.daily = { day: dayKey(now), streak: s.streak + 1 };
  addCash(p, s.cash); note(p, now, 'daily', String(s.index + 1), s.cash);
  return { ok: true, cash: s.cash, index: s.index, streak: p.daily.streak };
}

/** A match ended: add XP and cash, pay level rewards, move the daily tasks along. Mutates the profile.
 *  The tasks that count matches ("play", "win", "with a friend") count a short round as the share of a match it was
 *  (lengthMul, the same share its pay gets): a run ended at once is no match played, three wins of 30 s are one win.
 *  What is left of a share waits on the task (part) for the next match of the day.
 *  m: { xp (what the caller worked out from the XP table; left out, matchXp works it out), result, row, outcome ('win'|'lose'|'draw'),
 *  humans (people in the match), used: [boost ids], now }.
 *  Returns what the end screen shows:
 *  { xp: { gained, before, after, levelBefore, levelAfter, boosted }, cash: { gained, before, after, parts },
 *    levels: [{ level, cash }], tasks: [{ id, text, cash }], bonus (all-tasks bonus paid, or 0) }. */
export function applyMatch(p, m) {
  const now = m.now, row = m.row, used = Array.isArray(m.used) ? m.used : [];
  let xpMul = 1; for (const id of used) if (has(BOOSTS, id) && BOOSTS[id].xp > 1) xpMul = Math.max(xpMul, BOOSTS[id].xp);
  const xpBefore = Math.min(XP_CAP, int(p.xp)), xpGain = row ? Math.min(XP_CAP - xpBefore, Math.round((m.xp === undefined ? matchXp(m.result, row, m.outcome) : int(m.xp)) * xpMul)) : 0, xpAfter = xpBefore + xpGain;
  const levelBefore = levelForXp(xpBefore), levelAfter = levelForXp(xpAfter);
  const cashBefore = int(p.cash), mc = matchCash(m, p), parts = mc.parts.slice(), levels = [], tasks = [];
  let bonus = 0;
  p.xp = xpAfter;
  if (row) {
    for (let l = levelBefore + 1; l <= levelAfter; l++) levels.push({ level: l, cash: levelCash(l) });
    const share = lengthMul(m.result, row);
    const add = { k: int(row.k), heads: int(row.heads), a: int(row.a), win: m.outcome === 'win' ? share : 0, played: share, social: int(m.humans) >= 2 ? share : 0 };
    const view = tasksFor(p, now);
    p.tasks.list.forEach((t, i) => {
      if (t.done) return;
      const T = TASKS[t.id], need = T.need[t.tier], got = (isPart(t.part) ? t.part : 0) + (add[T.stat] || 0), whole = Math.floor(got + 1e-4);
      const part = Math.round(Math.max(0, got - whole) * 1e6) / 1e6;
      t.have = Math.min(need, int(t.have) + whole);
      if (isPart(part) && t.have < need) t.part = part; else delete t.part;
      if (t.have >= need) { t.done = true; tasks.push({ id: t.id, text: view[i].text, cash: T.cash[t.tier] }); }
    });
    if (!p.tasks.bonus && p.tasks.list.length >= TASKS_A_DAY && p.tasks.list.every((t) => t.done)) { p.tasks.bonus = true; bonus = CASH.tasksBonus; }
  }
  let gained = mc.total;
  for (const l of levels) gained += l.cash;
  for (const t of tasks) gained += t.cash;
  gained += bonus;
  const paid = addCash(p, gained);
  if (row) note(p, now, 'match', (m.result && m.result.mode) || '', paid);
  return {
    xp: { gained: xpGain, before: xpBefore, after: xpAfter, levelBefore, levelAfter, boosted: xpMul > 1 },
    cash: { gained: paid, before: cashBefore, after: int(p.cash), parts },
    levels, tasks, bonus,
  };
}

// ---------------------------------------------------------------- grants (store purchases, codes, gifts)
/** Give things without charging. g: { cash, items: [item ids], boosts: { boost id: count } }. Returns what was added. */
export function grant(p, g, now, why) {
  const got = { cash: 0, items: [], boosts: {} };
  if (!p || !g) return got;
  if (int(g.cash)) got.cash = addCash(p, g.cash);
  if (Array.isArray(g.items)) for (const id of g.items) { const it = item(id); if (it && !it.many && !owns(p, id) && give(p, id, 1)) got.items.push(id); }
  if (g.boosts && typeof g.boosts === 'object') for (const id of Object.keys(g.boosts)) if (has(BOOSTS, id) && int(g.boosts[id])) { const b = stock(p, id); give(p, 'x:' + id, g.boosts[id]); got.boosts[id] = stock(p, id) - b; }
  note(p, now, why || 'grant', '', got.cash);
  return got;
}
/** Hand over a real-money product (after the store or a code says it is paid for). { ok, product, got } or { ok: false, why }. */
export function deliver(p, productId, now, why) {
  const pr = product(productId);
  if (!pr || !p) return { ok: false, why: 'unknown' };
  if (pr.once && p.perks && p.perks[pr.id] === true) return { ok: false, why: 'owned', product: pr };
  const got = grant(p, pr.give, now, why || 'store');
  p.log[0].id = pr.id;                                         // the history says which product it was
  if (pr.once) { if (!p.perks || typeof p.perks !== 'object') p.perks = {}; p.perks[pr.id] = true; }
  return { ok: true, product: pr, got };
}
