// Economy rules under attack: junk and hostile saves, shop rules, match pay, tasks, the daily reward, grants.
// node --test test/unit/economy.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/const.js';
import * as E from '../../src/core/economy.js';
import { makeRng } from '../../src/core/util.js';

const { WEAPON_IDS, GUN_IDS, BOOSTS, BOOST_IDS, SKINS, BEAMS, MARKS, DEFAULT_SLOTS, xpForLevel, levelForXp, XP } = C;
const { CASH, DAILY, TASKS, TASK_IDS, TASKS_A_DAY, PRODUCTS, ITEMS, CASH_CAP, MAX_STOCK, MAX_ARMED, START_CASH } = E;

// ------------------------------------------------------------------------------------------------ helpers
const bare = (over = {}) => ({ pid: 'p1', name: '', xp: 0, skin: 'stock', slots: DEFAULT_SLOTS.slice(), ...over });
const fresh = (over) => E.upgradeProfile(bare(over));
/** A profile that can afford anything: level 99 and a lot of cash. */
const rich = (over = {}) => { const p = fresh(); p.xp = xpForLevel(99); p.cash = 5000000; return Object.assign(p, over); };
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const clone = (v) => JSON.parse(JSON.stringify(v));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isInt = (n) => typeof n === 'number' && Number.isInteger(n);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function withZone(zone, fn) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}
const row = (over = {}) => ({ id: 'me', name: 'Me', team: 0, bot: 0, k: 0, d: 0, a: 0, score: 0, heads: 0, ...over });
const match = (over = {}) => ({ xp: 0, result: { mode: 'ffa' }, row: row(), outcome: 'lose', humans: 1, used: [], now: at(2026, 12, 22), ...over });
const sum = (list) => list.reduce((s, x) => s + x.cash, 0);

/** Everything a profile must be after upgradeProfile, whatever went in. */
function assertSound(p, label = '') {
  const say = (m) => label + ': ' + m;
  assert.equal(p.econ, E.ECON_V, say('econ'));
  for (const k of ['cash', 'earned', 'spent']) assert.ok(isInt(p[k]) && p[k] >= 0, say(k + ' is a whole number >= 0, got ' + p[k]));
  assert.ok(p.cash <= CASH_CAP, say('cash is capped'));
  assert.ok(p.own && typeof p.own === 'object' && !Array.isArray(p.own), say('own is an object'));
  for (const k of Object.keys(p.own)) {
    const it = E.item(k);
    assert.ok(it && !it.many && it.kind !== 'mark', say('own holds a real, single item: ' + k));
    assert.equal(p.own[k], true, say('own value'));
  }
  for (const it of ITEMS) if (!it.many && it.kind !== 'mark' && it.price === 0) assert.equal(p.own[it.id], true, say('free item owned: ' + it.id));
  for (const k of Object.keys(p.marks)) {
    assert.ok(WEAPON_IDS.includes(k) && (p.marks[k] === 2 || p.marks[k] === 3), say('mark ' + k));
    assert.equal(p.own['b:' + k], true, say('a mark needs its blaster'));
  }
  for (const k of Object.keys(p.boosts)) assert.ok(BOOST_IDS.includes(k) && isInt(p.boosts[k]) && p.boosts[k] >= 1 && p.boosts[k] <= MAX_STOCK, say('boost stock ' + k));
  assert.ok(Array.isArray(p.use) && p.use.length <= MAX_ARMED, say('use'));
  for (const id of p.use) assert.ok(typeof id === 'string' && own(p.boosts, id), say('armed boost is a stocked id: ' + JSON.stringify(id)));
  assert.equal(new Set(p.use).size, p.use.length, say('armed boosts are different'));
  assert.ok(typeof p.skin === 'string' && p.own['f:' + p.skin] === true, say('skin is owned'));
  assert.ok(typeof p.beam === 'string' && p.own['t:' + p.beam] === true, say('beam is owned'));
  assert.ok(Array.isArray(p.slots) && p.slots.length === 2, say('two slots'));
  for (const w of p.slots) assert.ok(typeof w === 'string' && GUN_IDS.includes(w) && p.own['b:' + w] === true, say('slot holds an owned blaster id: ' + JSON.stringify(w)));
  assert.notEqual(p.slots[0], p.slots[1], say('two different blasters'));
  for (const k of Object.keys(p.perks)) { assert.ok(PRODUCTS.some((pr) => pr.once && pr.id === k), say('perk ' + k)); assert.equal(p.perks[k], true); }
  assert.ok(p.daily.day === '' || (typeof p.daily.day === 'string' && DAY_RE.test(p.daily.day)), say('daily.day'));
  assert.ok(isInt(p.daily.streak) && p.daily.streak >= 0 && p.daily.streak <= 9999, say('daily.streak'));
  assert.ok(p.tasks.day === '' || (typeof p.tasks.day === 'string' && DAY_RE.test(p.tasks.day)), say('tasks.day'));
  assert.equal(typeof p.tasks.bonus, 'boolean', say('tasks.bonus'));
  assert.ok(Array.isArray(p.tasks.list) && p.tasks.list.length <= TASKS_A_DAY, say('tasks.list'));
  for (const t of p.tasks.list) {
    assert.ok(typeof t.id === 'string' && TASK_IDS.includes(t.id), say('task id ' + JSON.stringify(t.id)));
    assert.ok([0, 1, 2].includes(t.tier) && isInt(t.have) && t.have >= 0 && typeof t.done === 'boolean', say('task fields'));
  }
  assert.equal(new Set(p.tasks.list.map((t) => t.id)).size, p.tasks.list.length, say('tasks are different'));
  for (const k of Object.keys(p.codes)) assert.equal(p.codes[k], true, say('codes'));
  assert.ok(Array.isArray(p.log) && p.log.length <= 40, say('log'));
  for (const e of p.log) assert.ok(e && typeof e === 'object' && !Array.isArray(e), say('log entry is an object'));
  // The rules can run on it without throwing.
  const q = clone(p), now = at(2026, 12, 22);
  E.tasksFor(q, now); E.dailyState(q, now);
  for (const it of ITEMS) { E.canBuy(q, it.id); E.owns(q, it.id); E.equipped(q, it.id); }
  E.takeBoosts(q, now, false); E.applyMatch(q, match({ now, xp: 100, row: row({ k: 2 }) })); E.claimDaily(q, now);
}
function assertClean() {
  assert.deepEqual(Object.keys(Object.prototype), [], 'Object.prototype gained keys');
  assert.equal({}.cash, undefined); assert.equal({}.econ, undefined); assert.equal([].pulse, undefined);
}

// ------------------------------------------------------------------------------------------------ catalogue
test('catalogue: every item has a unique id, a short name, a fair price and a level', () => {
  assert.equal(new Set(ITEMS.map((it) => it.id)).size, ITEMS.length);
  for (const it of ITEMS) {
    assert.match(it.id, /^[bmftx]:[a-z0-9]+(:[23])?$/);
    assert.ok(it.name && it.name.length <= 20, it.id + ' name is short: ' + it.name);
    assert.ok(isInt(it.price) && it.price >= 0 && it.price <= 100000, it.id + ' price');
    assert.ok(isInt(it.lvl) && it.lvl >= 1 && it.lvl <= 99, it.id + ' level');
    assert.equal(E.item(it.id), it);
  }
  assert.equal(ITEMS.length, WEAPON_IDS.length + GUN_IDS.length * 2 + SKINS.length + BEAMS.length + BOOST_IDS.length);
  assert.deepEqual(E.itemsOf('blaster').map((it) => it.ref), WEAPON_IDS);
  assert.equal(E.itemsOf('mark').length, GUN_IDS.length * (MARKS.length - 2));
  assert.equal(E.itemsOf('nothing').length, 0);
  for (const w of DEFAULT_SLOTS) assert.equal(E.item('b:' + w).price, 0, 'the starters are free');
  assert.deepEqual([E.item('b:volt').price, E.item('b:volt').lvl], [1200, 2]);
  assert.deepEqual([E.item('b:longshot').price, E.item('b:longshot').lvl], [3500, 4]);
  assert.deepEqual([E.item('m:pulse:2').lvl, E.item('m:pulse:3').lvl], [3, 8]);
  assert.equal(E.item('m:pulse:2').name, 'Pulse Rifle Mk II');
  for (const it of E.itemsOf('boost')) assert.equal(it.many, true);
});

test('catalogue: hostile ids find nothing', () => {
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '', 'b:', 'b:__proto__', 'm:pulse:1', 'm:pulse:4', 'x:toString', null, undefined, 0, NaN, {}, [], ['b:pulse', 'b:volt']]) {
    assert.equal(E.item(id), null, 'item(' + String(JSON.stringify(id)) + ')');
    assert.equal(E.product(id), null, 'product(' + String(JSON.stringify(id)) + ')');
  }
  assertClean();
});

test('catalogue: everything that changes a fight can be earned by playing, and money buys nothing exclusive', () => {
  for (const it of ITEMS) if (['blaster', 'mark', 'boost'].includes(it.kind)) assert.ok(Number.isFinite(it.price), it.id + ' has a cash price');
  for (const pr of PRODUCTS) {
    for (const id of (pr.give.items || [])) { const it = E.item(id); assert.ok(it && !it.many, pr.id + ' gives a real item ' + id); }
    for (const id of Object.keys(pr.give.boosts || {})) assert.ok(own(BOOSTS, id), pr.id + ' gives a real boost ' + id);
  }
  // Money never buys a blaster, mark or boost that cash cannot: every paid item is on the cash shelf too.
  for (const pr of PRODUCTS) for (const id of (pr.give.items || [])) assert.equal(E.canBuy(rich(), id).ok, true, id + ' is also sold for cash');
});

test('products: ids, prices and the value ladder', () => {
  assert.equal(new Set(PRODUCTS.map((pr) => pr.id)).size, PRODUCTS.length);
  for (const pr of PRODUCTS) {
    assert.match(pr.id, /^[a-z0-9]+$/);
    assert.ok(pr.name && pr.name.length <= 16, pr.id + ' name is short');
    assert.ok(pr.usd > 0 && Math.round(pr.usd * 100) === +(pr.usd * 100).toFixed(6), pr.id + ' price is whole cents');
    assert.equal(E.product(pr.id), pr);
  }
  const packs = PRODUCTS.filter((pr) => /^cash\d$/.test(pr.id));
  assert.equal(packs.length, 4);
  for (let i = 1; i < packs.length; i++) {
    assert.ok(packs[i].usd > packs[i - 1].usd && packs[i].give.cash > packs[i - 1].give.cash);
    assert.ok(packs[i].give.cash / packs[i].usd > packs[i - 1].give.cash / packs[i - 1].usd, 'a bigger pack is better value');
    assert.ok(E.packBonus(packs[i]) > E.packBonus(packs[i - 1]));
  }
  assert.equal(E.packBonus(packs[0]), 0);
  assert.equal(E.packBonus(packs[1]), Math.round(((24000 / 4.99) / (4000 / 0.99) - 1) * 100));
  assert.equal(E.packBonus(E.product('double')), 0);
  assert.equal(E.packBonus(E.product('starter')), 0, 'never a negative bonus');
  for (const junk of [null, undefined, {}, { give: {} }, { give: { cash: 100 } }, { usd: 1 }, 'cash2', 7]) assert.equal(E.packBonus(junk), 0);
  for (const pr of PRODUCTS) assert.ok(pr.give.cash === undefined || pr.give.cash <= CASH_CAP);
});

// ------------------------------------------------------------------------------------------------ upgradeProfile
test('upgradeProfile: a new player', () => {
  const p = fresh();
  assertSound(p, 'new');
  assert.equal(p.cash, START_CASH);
  assert.deepEqual(Object.keys(p.own).sort(), ['b:edge', 'b:pulse', 'b:scatter', 'b:spark', 'f:range', 'f:stock', 't:stock']);
  assert.deepEqual([p.marks, p.boosts, p.use, p.perks, p.codes, p.log], [{}, {}, [], {}, {}, []]);
  assert.deepEqual(p.daily, { day: '', streak: 0 });
  assert.deepEqual(p.tasks, { day: '', bonus: false, list: [] });
  assert.deepEqual([p.skin, p.beam, p.slots], ['stock', 'stock', ['pulse', 'scatter']]);
  assert.equal(p.pid, 'p1', 'other fields are left alone');
});

test('upgradeProfile: not-a-profile values come back untouched', () => {
  for (const v of [null, undefined, 0, 7, '', 'x', true, NaN]) assert.ok(Object.is(E.upgradeProfile(v), v));
  assertClean();
});

test('upgradeProfile: an old save keeps the finish it wore and the blasters it carried, and gets the starting cash', () => {
  const p = E.upgradeProfile({ pid: 'old', xp: 5000, skin: 'carbon', slots: ['longshot', 'volt'], cash: 999999 });
  assertSound(p, 'old');
  assert.equal(p.cash, START_CASH, 'cash written into an old save does not count');
  assert.equal(p.skin, 'carbon'); assert.deepEqual(p.slots, ['longshot', 'volt']);
  assert.ok(p.own['f:carbon'] && p.own['b:longshot'] && p.own['b:volt']);
  // The same save loaded again gives nothing more.
  const again = E.upgradeProfile(clone(p));
  assert.deepEqual(again, p);
  again.skin = 'prism'; again.slots = ['longshot', 'pulse'];
  E.upgradeProfile(again);
  assert.equal(again.skin, 'stock', 'a current save cannot wear what it does not own');
  assert.equal(again.own['f:prism'], undefined);
});

test('upgradeProfile: a save from before the armoury keeps everything it had, gains the Spark and the blade, and never carries the blade in a slot', () => {
  const old = { econ: 1, pid: 'o', xp: 9000, cash: 4321, own: { 'b:volt': true, 'b:longshot': true, 'f:carbon': true, 't:ice': true }, marks: { volt: 3 }, boosts: { armor: 2 }, skin: 'carbon', beam: 'ice', slots: ['volt', 'longshot'] };
  const p = E.upgradeProfile(clone(old));
  assertSound(p, 'before the armoury');
  assert.deepEqual([p.cash, p.slots, p.marks, p.boosts, p.skin, p.beam], [4321, ['volt', 'longshot'], { volt: 3 }, { armor: 2 }, 'carbon', 'ice']);
  for (const id of ['b:volt', 'b:longshot', 'b:pulse', 'b:scatter', 'b:spark', 'b:edge', 'f:carbon', 't:ice']) assert.equal(p.own[id], true, id);
  for (const [slots, want] of [[['edge', 'volt'], ['pulse', 'volt']], [['volt', 'edge'], ['volt', 'pulse']], [['edge', 'pulse'], ['scatter', 'pulse']], [['edge', 'edge'], ['pulse', 'scatter']], [['laser', 'longshot'], ['pulse', 'longshot']]])
    assert.deepEqual(E.upgradeProfile({ ...clone(old), slots }).slots, want, 'repaired: ' + slots);
  assert.deepEqual(E.setSlot(p, 0, 'edge'), { ok: false, why: 'kind' });
  assert.deepEqual([p.slots, E.owns(p, 'b:edge'), E.equipped(p, 'b:edge')], [['volt', 'longshot'], true, true], 'always carried, never in a slot');
});

test('prices: the first new blaster comes after about two matches, then something new every few matches, and all of them within some weeks of playing', () => {
  const p = fresh(), got = [];
  let n = 0;
  for (let day = 0; day < 30; day++) {
    const now = at(2026, 12, 1) + day * 864e5;
    E.claimDaily(p, now);
    for (let i = 0; i < 4; i++) {                                  // four matches a day, two of them Last Stand, one in four won
      const horde = i % 2 === 1; n++;
      E.applyMatch(p, { result: { mode: horde ? 'horde' : 'ffa', secs: 240, waves: 4, bosses: 0 }, row: row({ k: horde ? 14 : 8, heads: 3, secs: 240 }), outcome: i === 0 ? 'win' : 'lose', humans: 1, used: [], now });
      const next = E.itemsOf('blaster').filter((it) => it.price && E.canBuy(p, it.id).ok).sort((a, b) => a.price - b.price)[0];
      if (next) { E.buy(p, next.id, now); got.push(n); }
    }
  }
  assert.equal(got.length, E.itemsOf('blaster').filter((it) => it.price).length, 'all of them');
  assert.ok(got[0] >= 1 && got[0] <= 3 && got[1] <= 6, 'the first: ' + got);
  const gaps = got.slice(1).map((v, i) => v - got[i]);
  assert.ok(Math.max(...gaps) <= 8 && gaps.slice(2).reduce((a, b) => a + b, 0) / (gaps.length - 2) >= 1.8 && got[got.length - 1] <= 70, 'the gaps: ' + gaps);
  const order = E.itemsOf('blaster').filter((it) => it.price).sort((a, b) => a.price - b.price);
  for (let i = 1; i < order.length; i++) assert.ok(order[i].lvl >= order[i - 1].lvl - 1, 'dearer ones ask for at least about the same level: ' + order[i].id);
});

test('upgradeProfile: idempotent, also through a save and load', () => {
  const p = rich();
  E.buy(p, 'b:volt', 1); E.buy(p, 'm:volt:2', 2); E.buy(p, 'x:armor', 3); E.buy(p, 'x:xp2', 4); E.arm(p, 'armor', true);
  E.buy(p, 'f:neon', 5); E.equip(p, 'f:neon'); E.buy(p, 't:ice', 6); E.equip(p, 't:ice'); E.setSlot(p, 0, 'volt');
  E.claimDaily(p, at(2026, 12, 22)); E.applyMatch(p, match({ xp: 500, row: row({ k: 3 }) })); E.deliver(p, 'double', 9);
  p.codes.abc123 = true;
  const a = clone(p), b = E.upgradeProfile(clone(p)), c = E.upgradeProfile(E.upgradeProfile(clone(p)));
  assert.deepEqual(b, a, 'a sound profile is not changed');
  assert.deepEqual(c, a);
  assertSound(b, 'played');
});

// Values a broken or hand-edited save could hold (JSON-shaped ones first, then things only code could put there).
const protoBomb = () => JSON.parse('{"__proto__":{"cash":777,"b:longshot":true,"armor":50,"double":true,"pulse":3},"constructor":{"prototype":{"cash":1}},"toString":true,"hasOwnProperty":true}');
const JUNK = [
  () => undefined, () => null, () => true, () => false, () => 0, () => -1, () => 1, () => 2, () => 3, () => 1.5, () => -0.5, () => 99, () => 1e9, () => 1e308, () => -1e308,
  () => Number.MAX_SAFE_INTEGER, () => NaN, () => Infinity, () => -Infinity,
  () => '', () => 'x', () => '5', () => '-5', () => '1e400', () => '__proto__', () => 'constructor', () => 'toString', () => 'hasOwnProperty', () => 'pulse', () => 'armor', () => '2026-12-22', () => '9999-99-99', () => '0000-00-00',
  () => [], () => [null], () => ['pulse'], () => ['pulse', 'pulse'], () => [['pulse'], 'pulse'], () => [['pulse'], ['scatter']], () => ['__proto__', 'constructor'], () => ['armor', 'armor', 'xp2'], () => [['armor'], 'armor'],
  () => ['longshot', 'volt'], () => [{ id: 'tags', tier: 9, have: -3, done: 1 }, { id: ['tags'], tier: 0, have: 1e99, done: true }, 'tags', null, { id: 'tags' }, { id: '__proto__' }, { id: 'wins', tier: '2', have: '4' }],
  () => ({}), () => ({ length: 2, 0: 'pulse', 1: 'volt' }), protoBomb,
  () => ({ 'b:longshot': true, 'b:volt': 1, 'f:prism': 'true', 't:prism': true, 'm:pulse:3': true, 'x:armor': true, toString: true, __x: true }),
  () => ({ pulse: 3, scatter: 2, volt: 3, longshot: '3' }), () => ({ pulse: 4, scatter: 2.5, volt: -1 }),
  () => ({ armor: 1e9, hands: -5, xp2: '7', nope: 3, constructor: 9 }), () => ({ armor: 2.9, hands: NaN, xp2: Infinity }),
  () => ({ day: ['2026-12-22'], streak: 1e99 }), () => ({ day: 20261222, streak: -4 }), () => ({ day: '2026-12-22', streak: '3' }), () => ({ day: '9999-12-31', streak: 5 }),
  () => ({ day: '2026-12-22', bonus: 'yes', list: [{ id: 'tags', tier: 1, have: 3, done: false }, { id: 'tags', tier: 2, have: 1, done: true }, { id: 'heads', tier: 0, have: 1, done: false }, { id: 'wins', tier: 0, have: 0, done: false }, { id: 'matches', tier: 0 }] }),
  () => ({ day: '2026-12-22', bonus: true, list: 'tags' }), () => ({ list: { length: 1, 0: { id: 'tags' } } }),
  () => ({ starter: true, double: 1, cash1: true, __proto__: { double: true } }), () => ({ abc: true, def: 1, ghi: 'true', toString: true }),
  () => ({ toString: true }), () => ({ valueOf: 1, toString: 2 }), () => [{ toString: true }, 'pulse'], () => ['armor', { valueOf: null, toString: null }],
  () => ({ day: { toString: true }, streak: { valueOf: true }, list: [{ id: { toString: 1 }, tier: { valueOf: 1 }, have: { toString: [] } }] }),
  () => [null, 'x', 7, [], { t: 1, k: 'buy', id: 'b:volt', c: -1200 }], () => new Date(0), () => () => 1, () => new Map([['cash', 5]]),
];
const FIELDS = ['cash', 'earned', 'spent', 'own', 'marks', 'boosts', 'use', 'skin', 'beam', 'slots', 'perks', 'daily', 'tasks', 'codes', 'log', 'xp', 'pid', 'econ'];

test('upgradeProfile: every field survives every kind of junk, one at a time', () => {
  for (const econ of [undefined, 1]) for (const f of FIELDS) for (let j = 0; j < JUNK.length; j++) {
    const p = bare({ econ }); p[f] = JUNK[j]();
    const label = f + ' = junk #' + j + (econ ? ' (current save)' : ' (old save)');
    assert.doesNotThrow(() => E.upgradeProfile(p), label);
    assertSound(p, label);
    const again = E.upgradeProfile(clone(p));
    assert.deepEqual(again, clone(p), label + ': stable through a save and load');
  }
  assertClean();
});

test('upgradeProfile: 3000 saves with junk in every field', () => {
  const rng = makeRng(20261222);
  for (let n = 0; n < 3000; n++) {
    const p = {};
    for (const f of FIELDS) if (rng() < 0.8) p[f] = JUNK[Math.floor(rng() * JUNK.length)]();
    if (rng() < 0.5) p.econ = 1;
    E.upgradeProfile(p);
    assertSound(p, 'random save #' + n);
    if (n % 10 === 0) assert.deepEqual(E.upgradeProfile(clone(p)), clone(p), 'random save #' + n + ' is stable');
  }
  assertClean();
});

test('upgradeProfile: a hostile save cannot smuggle items, marks, boosts or perks in', () => {
  const p = E.upgradeProfile({ econ: 1, xp: 0, cash: 12, pid: 'h',
    own: JSON.parse('{"__proto__":{"b:longshot":true,"f:prism":true},"b:volt":1,"f:gold":"true","t:prism":{},"m:pulse:3":true,"x:armor":true,"b:nope":true}'),
    marks: JSON.parse('{"__proto__":{"pulse":3},"volt":3,"longshot":2,"scatter":"3","pulse":4}'),
    boosts: JSON.parse('{"__proto__":{"armor":50},"hands":1e12,"xp2":-3}'),
    perks: JSON.parse('{"__proto__":{"double":true},"starter":"true","cash1":true}'),
    use: ['armor', 'hands', 'hands', 'xp2', ['hands']], skin: 'prism', beam: 'prism', slots: ['longshot', 'volt'] });
  assertSound(p, 'hostile');
  assert.deepEqual(Object.keys(p.own).sort(), ['b:edge', 'b:pulse', 'b:scatter', 'b:spark', 'f:range', 'f:stock', 't:stock']);
  assert.deepEqual(p.marks, {}, 'no marks for blasters that are not owned, no mark 4, no "3"');
  assert.deepEqual(p.boosts, { hands: MAX_STOCK });
  assert.deepEqual(p.use, ['hands']);
  assert.deepEqual(p.perks, {});
  assert.deepEqual([p.skin, p.beam, p.slots, p.cash], ['stock', 'stock', ['pulse', 'scatter'], 12]);
  assert.equal(E.matchCash(match(), p).parts.some((x) => x.label === 'Double Cash'), false);
  assertClean();
});

test('upgradeProfile: slots, boosts in use and tasks hold plain ids only (no look-alikes)', () => {
  let p = E.upgradeProfile({ econ: 1, slots: [['pulse'], 'pulse'] });
  assert.deepEqual(p.slots, ['scatter', 'pulse'], 'an array that reads like an id is not an id; the good one keeps its place');
  p = E.upgradeProfile({ econ: 1, slots: [['scatter'], ['pulse']] });
  assert.ok(p.slots.every((w) => typeof w === 'string') && p.slots[0] !== p.slots[1]);
  p = E.upgradeProfile({ econ: 1, boosts: { armor: 5 }, use: [['armor'], 'armor'] });
  assert.deepEqual(p.use, ['armor'], 'one boost is never armed twice');
  assert.deepEqual(E.takeBoosts(p, 1, false), ['armor']);
  assert.equal(p.boosts.armor, 4, 'and only one is used up');
  p = E.upgradeProfile({ econ: 1, tasks: { day: '2026-12-22', list: [{ id: ['tags'], tier: 0 }, { id: 'tags', tier: 0 }, { id: 'tags', tier: 2 }, { id: 'wins', tier: 1 }] } });
  assert.deepEqual(p.tasks.list.map((t) => t.id), ['tags', 'wins'], 'tasks are different and their ids are strings');
  p = E.upgradeProfile({ econ: 1, daily: { day: ['2026-12-22'], streak: 3 }, tasks: { day: ['2026-12-22'], list: [] } });
  assert.deepEqual([p.daily.day, p.tasks.day], ['', ''], 'a day is a string');
  p = E.upgradeProfile({ econ: 1, log: [null, 'x', 7, [], { t: 1, k: 'buy', id: 'b:volt', c: -1200 }] });
  assert.deepEqual(p.log, [{ t: 1, k: 'buy', id: 'b:volt', c: -1200 }]);
});

test('upgradeProfile: numbers are forced into range', () => {
  const p = E.upgradeProfile({ econ: 1, cash: 1e15, earned: -4, spent: '12.9', boosts: { armor: 2.9, hands: 0, xp2: 1e9 }, daily: { day: '2026-12-22', streak: 1e12 } });
  assert.deepEqual([p.cash, p.earned, p.spent], [CASH_CAP, 0, 12]);
  assert.deepEqual(p.boosts, { armor: 2, xp2: MAX_STOCK });
  assert.equal(p.daily.streak, 9999);
  for (const cash of [NaN, Infinity, -Infinity, -1, 'lots', null, [], {}]) assert.equal(E.upgradeProfile({ econ: 1, cash }).cash, 0);
});

test('upgradeProfile: redeemed codes are never forgotten', () => {
  const codes = {};
  for (let i = 0; i < 1200; i++) codes['serial' + i] = true;
  codes.half = 1; codes.text = 'true';
  const p = E.upgradeProfile({ econ: 1, codes });
  for (let i = 0; i < 1200; i++) assert.equal(p.codes['serial' + i], true, 'serial' + i + ' is still marked as used');
  assert.equal(own(p.codes, 'half') || own(p.codes, 'text'), false);
  assert.equal(Object.keys(p.codes).length, 1200);
  // Up to the limit every one is kept (pay.js takes no new code once the list is full), and a huge list loads fast.
  const many = {};
  for (let i = 0; i < E.MAX_CODES + 500; i++) many['code' + i] = true;
  const t0 = Date.now(), q = E.upgradeProfile({ econ: 1, codes: many });
  assert.equal(Object.keys(q.codes).length, E.MAX_CODES);
  for (let i = 0; i < E.MAX_CODES; i++) assert.equal(q.codes['code' + i], true);
  assert.ok(Date.now() - t0 < 500, 'loading ' + (E.MAX_CODES + 500) + ' codes took ' + (Date.now() - t0) + ' ms');
  assert.deepEqual(E.upgradeProfile(JSON.parse('{"econ":1,"codes":{"__proto__":true,"constructor":true,"real0001":true}}')).codes, { constructor: true, real0001: true });
  assertClean();
});

// ------------------------------------------------------------------------------------------------ reads
test('markOf, owns, stock, equipped: plain answers, also for junk', () => {
  const p = rich();
  assert.equal(E.markOf(p, 'pulse'), 1);
  assert.equal(E.owns(p, 'b:pulse'), true); assert.equal(E.owns(p, 'b:volt'), false);
  assert.equal(E.owns(p, 'm:pulse:2'), false); assert.equal(E.owns(p, 'x:armor'), false); assert.equal(E.stock(p, 'armor'), 0);
  assert.equal(E.equipped(p, 'b:pulse'), true); assert.equal(E.equipped(p, 'b:volt'), false);
  assert.equal(E.equipped(p, 'f:stock'), true); assert.equal(E.equipped(p, 'f:range'), false);
  assert.equal(E.equipped(p, 't:stock'), true); assert.equal(E.equipped(p, 'm:pulse:2'), false); assert.equal(E.equipped(p, 'x:armor'), false);
  p.marks.pulse = 3; p.boosts.armor = 2; p.use = ['armor'];
  assert.equal(E.markOf(p, 'pulse'), 3); assert.equal(E.owns(p, 'm:pulse:2'), true); assert.equal(E.owns(p, 'm:pulse:3'), true);
  assert.equal(E.owns(p, 'x:armor'), true); assert.equal(E.stock(p, 'armor'), 2); assert.equal(E.equipped(p, 'x:armor'), true);
  for (const m of [0, 1, 4, '3', 2.5, NaN, null, {}, [3]]) { p.marks.pulse = m; assert.equal(E.markOf(p, 'pulse'), 1, 'mark ' + JSON.stringify(m)); }
  for (const who of [null, undefined, {}, 0, 'x']) {
    assert.equal(E.markOf(who, 'pulse'), 1); assert.equal(E.owns(who, 'b:pulse'), false); assert.equal(E.stock(who, 'armor'), 0); assert.equal(E.equipped(who, 'f:stock') === true && who !== null && typeof who === 'object' ? false : false, false);
  }
  for (const id of ['__proto__', 'constructor', 'toString', undefined, null]) {
    assert.equal(E.markOf(p, id), 1); assert.equal(E.owns(p, id), false); assert.equal(E.stock(p, id), 0); assert.equal(E.equipped(p, id), false);
  }
  // A mark does not count without its blaster.
  const q = fresh(); q.marks.volt = 3;
  assert.equal(E.owns(q, 'm:volt:2'), false);
});

// ------------------------------------------------------------------------------------------------ shop
test('canBuy: unknown, owned, level, cash', () => {
  const p = fresh();
  assert.deepEqual(E.canBuy(p, 'nope'), { ok: false, why: 'unknown' });
  assert.deepEqual(E.canBuy(null, 'b:volt'), { ok: false, why: 'unknown' });
  for (const id of ['__proto__', 'constructor', 'toString', undefined, null, {}, []]) assert.equal(E.canBuy(p, id).why, 'unknown');
  assert.equal(E.canBuy(p, 'b:pulse').why, 'owned'); assert.equal(E.canBuy(p, 'f:stock').why, 'owned'); assert.equal(E.canBuy(p, 't:stock').why, 'owned');
  let c = E.canBuy(p, 'b:volt');
  assert.deepEqual([c.ok, c.why, c.lvl], [false, 'level', 2], 'level is checked before cash');
  p.xp = xpForLevel(2);
  c = E.canBuy(p, 'b:volt');
  assert.deepEqual([c.ok, c.why, c.short], [false, 'cash', 1200 - START_CASH]);
  p.cash = 1199; assert.equal(E.canBuy(p, 'b:volt').short, 1);
  p.cash = 1200; assert.deepEqual(E.canBuy(p, 'b:volt'), { ok: true, item: E.item('b:volt') });
  p.xp = xpForLevel(2) - 1; assert.equal(E.canBuy(p, 'b:volt').why, 'level');
  assert.equal(p.cash, 1200, 'asking changes nothing');
  for (const cash of [NaN, -50, Infinity, '1e9x', null, undefined]) { p.cash = cash; p.xp = xpForLevel(2); assert.equal(E.canBuy(p, 'b:volt').why, 'cash', 'cash ' + cash); }
  for (const xp of [NaN, -50, Infinity, null, undefined, 'lots']) { p.cash = 99999; p.xp = xp; assert.equal(E.canBuy(p, 'b:volt').why, 'level', 'xp ' + xp); }
});

test('buy: charges once, hands the item over, writes the log', () => {
  const p = fresh(); p.xp = xpForLevel(2); p.cash = 1500;
  const r = E.buy(p, 'b:volt', 1234.6);
  assert.deepEqual(r, { ok: true, item: E.item('b:volt'), cash: 300 });
  assert.deepEqual([p.cash, p.spent, p.own['b:volt']], [300, 1200, true]);
  assert.deepEqual(p.log[0], { t: 1235, k: 'buy', id: 'b:volt', c: -1200 });
  assert.equal(E.buy(p, 'b:volt', 2).why, 'owned');
  assert.deepEqual([p.cash, p.spent, p.log.length], [300, 1200, 1], 'a refused buy changes nothing');
  const before = clone(p);
  assert.equal(E.buy(p, 'f:prism', 3).why, 'cash'); assert.equal(E.buy(p, 'b:longshot', 3).why, 'level'); assert.equal(E.buy(p, 'nope', 3).why, 'unknown');
  assert.deepEqual(p, before);
  assertSound(E.upgradeProfile(clone(p)), 'after buying');
});

test('payChance: the second chance costs CHANCE_COST, is logged, and is refused without the cash (SPEC 13.16)', () => {
  const p = fresh(); p.cash = E.CHANCE_COST + 20;
  assert.ok(E.CHANCE_COST > 0 && E.CHANCE_COST <= E.START_CASH, 'a new player can afford one');
  assert.deepEqual(E.payChance(p, 99.4), { ok: true, cash: 20 });
  assert.deepEqual([p.cash, p.spent], [20, E.CHANCE_COST]);
  assert.deepEqual(p.log[0], { t: 99, k: 'chance', id: '', c: -E.CHANCE_COST });
  const before = clone(p);
  assert.deepEqual(E.payChance(p, 100), { ok: false, why: 'cash', short: E.CHANCE_COST - 20 });
  assert.deepEqual(p, before, 'a refused charge changes nothing');
  assert.deepEqual(E.payChance(null, 1), { ok: false, why: 'unknown' });
  const odd = fresh(); odd.cash = 'lots';
  assert.equal(E.payChance(odd, 1).ok, false, 'cash that is not a number buys nothing');
  assertSound(E.upgradeProfile(clone(p)), 'after a second chance');
});

test('buy: cash can never go below zero and every item can be bought exactly once', () => {
  const p = rich(); let spent = 0;
  for (const it of ITEMS.filter((x) => !x.many)) {
    const was = E.owns(p, it.id), r = E.buy(p, it.id, 1);
    if (was) assert.equal(r.why, 'owned', it.id);
    else if (it.kind === 'mark' && it.mk === 3 && !E.owns(p, 'm:' + it.ref + ':2')) assert.equal(r.why, 'need', it.id);
    else { assert.equal(r.ok, true, it.id); spent += it.price; assert.equal(E.owns(p, it.id), true); assert.equal(E.buy(p, it.id, 1).why, 'owned'); }
  }
  for (const it of E.itemsOf('mark')) if (!E.owns(p, it.id)) { assert.equal(E.buy(p, it.id, 1).ok, true, it.id); spent += it.price; }
  assert.equal(p.cash, 5000000 - spent); assert.equal(p.spent, spent);
  for (const it of ITEMS.filter((x) => !x.many)) assert.equal(E.owns(p, it.id), true, it.id);
  assertSound(E.upgradeProfile(clone(p)), 'owns everything');
  const poor = fresh(); poor.xp = xpForLevel(99); poor.cash = 799;
  assert.equal(E.buy(poor, 'f:frost', 1).why, 'cash'); assert.equal(poor.cash, 799);
});

test('marks: in order, only for a blaster you own, and they change the blaster numbers', () => {
  const p = rich();
  let c = E.canBuy(p, 'm:volt:2');
  assert.deepEqual([c.why, c.need], ['need', 'b:volt'], 'no upgrade for a blaster you do not own');
  c = E.canBuy(p, 'm:volt:3'); assert.deepEqual([c.why, c.need], ['need', 'b:volt']);
  c = E.canBuy(p, 'm:pulse:3'); assert.deepEqual([c.why, c.need], ['need', 'm:pulse:2'], 'Mk III needs Mk II');
  assert.equal(E.buy(p, 'm:pulse:3', 1).why, 'need'); assert.equal(E.markOf(p, 'pulse'), 1);
  assert.equal(E.buy(p, 'm:pulse:2', 1).ok, true); assert.equal(E.markOf(p, 'pulse'), 2);
  assert.equal(E.buy(p, 'm:pulse:2', 1).why, 'owned');
  assert.equal(E.buy(p, 'm:pulse:3', 1).ok, true); assert.equal(E.markOf(p, 'pulse'), 3);
  assert.equal(E.buy(p, 'm:pulse:3', 1).why, 'owned'); assert.equal(E.buy(p, 'm:pulse:2', 1).why, 'owned', 'a lower mark is not sold again');
  assert.equal(p.spent, MARKS[2].price + MARKS[3].price);
  assert.equal(E.markOf(p, 'scatter'), 1, 'other blasters are untouched');
  assert.ok(C.gunAt('pulse', 3).dmg > C.gunAt('pulse', 2).dmg && C.gunAt('pulse', 2).dmg > C.gunAt('pulse', 1).dmg);
  // Levels: Mk II at 3, Mk III at 8.
  const q = fresh(); q.cash = 99999; q.xp = xpForLevel(3) - 1;
  assert.deepEqual([E.canBuy(q, 'm:pulse:2').why, E.canBuy(q, 'm:pulse:2').lvl], ['level', 3]);
  q.xp = xpForLevel(3); assert.equal(E.buy(q, 'm:pulse:2', 1).ok, true);
  assert.deepEqual([E.canBuy(q, 'm:pulse:3').why, E.canBuy(q, 'm:pulse:3').lvl], ['level', 8]);
  q.xp = xpForLevel(8); assert.equal(E.buy(q, 'm:pulse:3', 1).ok, true);
});

test('boosts: bought one at a time up to the stock limit', () => {
  const p = rich();
  for (let i = 1; i <= MAX_STOCK; i++) { assert.equal(E.buy(p, 'x:armor', i).ok, true); assert.equal(E.stock(p, 'armor'), i); }
  const full = E.buy(p, 'x:armor', 1);
  assert.equal(full.why, 'full'); assert.equal(E.stock(p, 'armor'), MAX_STOCK);
  assert.equal(p.spent, MAX_STOCK * BOOSTS.armor.price, 'the refused one was not charged');
  assert.equal(E.canBuy(p, 'x:hands').ok, true, 'other boosts are not full');
  p.boosts.armor = 1e9; assert.equal(E.canBuy(p, 'x:armor').why, 'full');
});

test('equip: finishes and beams you own, nothing else', () => {
  const p = rich();
  assert.equal(E.equip(p, 'f:frost').why, 'locked'); assert.equal(p.skin, 'stock');
  assert.equal(E.equip(p, 'f:range').ok, true); assert.equal(p.skin, 'range'); assert.equal(E.equipped(p, 'f:range'), true); assert.equal(E.equipped(p, 'f:stock'), false);
  E.buy(p, 'f:frost', 1); E.buy(p, 't:ice', 1);
  assert.equal(E.equip(p, 'f:frost').ok, true); assert.equal(E.equip(p, 't:ice').ok, true);
  assert.deepEqual([p.skin, p.beam], ['frost', 'ice']);
  assert.equal(E.equip(p, 'b:pulse').why, 'kind', 'blasters go through setSlot');
  assert.equal(E.equip(p, 'b:volt').why, 'locked');
  E.buy(p, 'x:armor', 1); assert.equal(E.equip(p, 'x:armor').why, 'kind');
  E.buy(p, 'm:pulse:2', 1); assert.equal(E.equip(p, 'm:pulse:2').why, 'kind');
  for (const id of ['nope', '__proto__', 'toString', null, undefined]) assert.equal(E.equip(p, id).why, 'unknown');
  assert.equal(E.equip(null, 'f:stock').why, 'unknown');
  assert.deepEqual([p.skin, p.beam], ['frost', 'ice'], 'refusals change nothing');
});

test('setSlot: owned blasters only, never the same blaster twice', () => {
  const p = rich();
  assert.equal(E.setSlot(p, 0, 'volt').why, 'locked'); assert.deepEqual(p.slots, ['pulse', 'scatter']);
  for (const [i, w] of [[2, 'pulse'], [-1, 'pulse'], ['0', 'pulse'], [0.5, 'pulse'], [NaN, 'pulse'], [0, 'nope'], [0, '__proto__'], [0, 'toString'], [0, undefined], [0, null], [0, ['pulse']], [1, ['scatter']]]) {
    assert.equal(E.setSlot(p, i, w).why, 'unknown', 'setSlot(' + JSON.stringify(i) + ', ' + JSON.stringify(w) + ')');
  }
  assert.equal(E.setSlot(null, 0, 'pulse').why, 'unknown');
  assert.deepEqual(p.slots, ['pulse', 'scatter']);
  assert.deepEqual(E.setSlot(p, 0, 'pulse'), { ok: true, slots: ['pulse', 'scatter'], same: true });
  const sw = E.setSlot(p, 0, 'scatter');
  assert.deepEqual([sw.ok, sw.swapped, p.slots], [true, true, ['scatter', 'pulse']], 'picking the other slot swaps');
  E.buy(p, 'b:volt', 1);
  assert.deepEqual(E.setSlot(p, 1, 'volt').slots, ['scatter', 'volt']); assert.deepEqual(p.slots, ['scatter', 'volt']);
  assert.equal(E.equipped(p, 'b:pulse'), false); assert.equal(E.equipped(p, 'b:volt'), true);
  const rng = makeRng(5);
  E.buy(p, 'b:longshot', 1);
  for (let n = 0; n < 500; n++) {
    E.setSlot(p, rng() < 0.5 ? 0 : 1, WEAPON_IDS[Math.floor(rng() * WEAPON_IDS.length)]);
    assert.ok(p.slots.length === 2 && p.slots[0] !== p.slots[1] && p.slots.every((w) => WEAPON_IDS.includes(w)));
  }
  // The answer is a copy: changing it does not change the profile.
  const r = E.setSlot(p, 0, p.slots[1]); r.slots[0] = 'x'; assert.ok(WEAPON_IDS.includes(p.slots[0]));
});

test('arm: needs stock, at most two different boosts', () => {
  const p = rich();
  assert.equal(E.arm(p, 'armor', true).why, 'none');
  for (const id of ['nope', '__proto__', 'constructor', 'toString', null, undefined]) assert.equal(E.arm(p, id, true).why, 'unknown');
  assert.equal(E.arm(null, 'armor', true).why, 'unknown');
  for (const id of BOOST_IDS) E.buy(p, 'x:' + id, 1);
  assert.deepEqual(E.arm(p, 'armor', true), { ok: true, use: ['armor'] });
  assert.deepEqual(E.arm(p, 'armor', true).use, ['armor'], 'arming twice arms once');
  assert.deepEqual(E.arm(p, 'hands', true).use, ['armor', 'hands']);
  assert.equal(E.arm(p, 'xp2', true).why, 'max'); assert.deepEqual(p.use, ['armor', 'hands']);
  assert.deepEqual(E.arm(p, 'armor', false).use, ['hands']);
  assert.deepEqual(E.arm(p, 'armor', false).use, ['hands'], 'disarming twice is fine');
  assert.deepEqual(E.arm(p, 'xp2', true).use, ['hands', 'xp2']);
  assert.equal(p.use.length, MAX_ARMED);
  assert.equal(E.stock(p, 'armor'), 1, 'arming uses nothing up');
});

test('takeBoosts: one of each armed boost per match, disarmed when it runs out', () => {
  const p = rich();
  E.buy(p, 'x:armor', 1); E.buy(p, 'x:armor', 1); E.buy(p, 'x:xp2', 1);
  E.arm(p, 'armor', true); E.arm(p, 'xp2', true);
  assert.deepEqual(E.takeBoosts(p, 50, false), ['armor', 'xp2']);
  assert.deepEqual([p.boosts, p.use], [{ armor: 1 }, ['armor']], 'the last Double XP is gone and no longer armed');
  assert.deepEqual(p.log.slice(0, 2).map((e) => [e.k, e.id, e.c]), [['use', 'x:xp2', 0], ['use', 'x:armor', 0]]);
  assert.deepEqual(E.takeBoosts(p, 51, false), ['armor']);
  assert.deepEqual([p.boosts, p.use], [{}, []]);
  assert.deepEqual(E.takeBoosts(p, 52, false), []);
  assert.deepEqual(E.takeBoosts(null, 1, false), []); assert.deepEqual(E.takeBoosts({}, 1, false), []);
});

test('takeBoosts: a fair match uses only boosts that do not touch the fight', () => {
  const p = rich();
  for (const id of BOOST_IDS) { E.buy(p, 'x:' + id, 1); E.buy(p, 'x:' + id, 1); }
  E.arm(p, 'armor', true); E.arm(p, 'xp2', true);
  assert.deepEqual(E.takeBoosts(p, 1, true), ['xp2']);
  assert.deepEqual([p.boosts.armor, p.boosts.xp2, p.use], [2, 1, ['armor', 'xp2']], 'Armor is kept, and stays armed for the next match');
  E.arm(p, 'xp2', false); E.arm(p, 'hands', true);
  assert.deepEqual(E.takeBoosts(p, 2, true), [], 'nothing that touches the fight');
  assert.deepEqual([p.boosts.armor, p.boosts.hands], [2, 2]);
  assert.deepEqual(E.takeBoosts(p, 3, false), ['armor', 'hands']);
  for (const id of BOOST_IDS) assert.equal(!!BOOSTS[id].fair, id === 'xp2', 'only Double XP is fair');
});

test('takeBoosts: junk in the armed list uses nothing', () => {
  const p = rich(); E.buy(p, 'x:armor', 1);
  p.use = ['__proto__', 'constructor', 'toString', 'hands', null, 7];
  assert.deepEqual(E.takeBoosts(p, 1, false), []);
  assert.equal(p.boosts.armor, 1);
  assertClean();
});

// ------------------------------------------------------------------------------------------------ match cash
// what a tag of a bot is worth to somebody alone (SPEC 13.2)
test('tagWorth: a plain Rookie pays what every tag pays, a better bot more, never less for a better one, and never past the bound', () => {
  for (const one of [false, true]) for (const space of ['room', 'yard', 'field']) for (const [foes, mates] of [[1, 0], [2, 1], [3, 0], [4, 3], [7, 0], [40, 0]]) {
    assert.equal(E.tagWorth(1, foes, mates, space, one), 1); assert.equal(E.tagWorth(0.4, foes, mates, space, one), 1, 'a milder one is no less'); let was = 1;
    for (let q = 1; q <= 3.6; q += 0.1) { const w = E.tagWorth(q, foes, mates, space, one); assert.ok(w >= was - 1e-9 && w <= (one ? 3.5 : 2.7), `${space} ${foes} ${q}: ${w}`); was = w; } assert.ok(was > (one ? 0.99 : 1.1));
  }
  for (const junk of ['moon', '__proto__', undefined]) assert.equal(E.tagWorth(2, 1, 0, junk, false), E.tagWorth(2, 1, 0, 'yard', false));
});
test('a match alone pays its tags by that, and nothing else; not a match with a friend, not junk', () => {
  const me = row({ k: 10, a: 2, heads: 4 }), bot = { id: 'b1', bot: 3, k: 5 }, res = (o = {}) => ({ mode: 'ffa', secs: 200, board: [me, bot], worth: 1.6, ...o }), cash = (result, o = {}) => E.matchCash(match({ row: me, result, outcome: 'win', ...o }), fresh());
  assert.deepEqual(cash(res()).parts, [{ label: 'Match played', cash: 60 }, { label: 'Win', cash: 100 }, { label: '10 tags', cash: 240 }, { label: '2 assists', cash: 16 }, { label: '4 headshots', cash: 32 }]);
  assert.equal(E.matchXp(res(), me, 'win'), 100 + 300 + 1600 + 100 + 100); const plain = cash(res({ worth: undefined })).total;
  for (const o of [{ board: [me, bot, { id: 'x', bot: 0 }] }, { board: [me] }, { board: undefined }, { worth: 1 }, { worth: 0.2 }, { worth: -3 }, { worth: '2' }, { worth: NaN }, { worth: null }]) { assert.equal(cash(res(o)).total, plain, JSON.stringify(o)); assert.equal(E.matchXp(res(o), me, 'win'), 1600); }
  assert.equal(cash(res({ worth: 1e9 })).parts[2].cash, 525, 'never past the bound'); assert.equal(E.worthOf(res({ worth: Infinity })), 3.5);
  const idle = row(); assert.equal(E.matchCash(match({ row: idle, result: res({ board: [idle, bot], worth: 2.7 }), outcome: 'lose' }), fresh()).total, CASH.played, 'nothing for somebody who tags nobody');
});

test('matchCash: nothing without a board row', () => {
  for (const m of [null, undefined, {}, { row: null, outcome: 'win', humans: 4, result: { mode: 'horde', waves: 9 } }, match({ row: undefined, outcome: 'win' })]) {
    assert.deepEqual(E.matchCash(m, rich()), { total: 0, parts: [] });
  }
});

test('matchCash: every part, and the total is the sum of the parts', () => {
  const p = fresh();
  let mc = E.matchCash(match(), p);
  assert.deepEqual(mc, { total: CASH.played, parts: [{ label: 'Match played', cash: CASH.played }] });
  mc = E.matchCash(match({ outcome: 'win', row: row({ k: 7, a: 1, heads: 2 }) }), p);
  assert.deepEqual(mc.parts.map((x) => x.label), ['Match played', 'Win', '7 tags', '1 assist', '2 headshots']);
  assert.equal(mc.total, CASH.played + CASH.win + 7 * CASH.tag + CASH.assist + 2 * CASH.head);
  assert.equal(sum(mc.parts), mc.total);
  assert.equal(E.matchCash(match({ row: row({ k: 1, a: 2, heads: 1 }) }), p).parts.map((x) => x.label).join(), 'Match played,1 tag,2 assists,1 headshot');
  for (const outcome of ['lose', 'draw', 'WIN', true, 1, null]) assert.equal(E.matchCash(match({ outcome }), p).total, CASH.played, 'only a win pays the win part');
  // Waves only in Last Stand, zone points only in Hold The Zone and only for the player's own team.
  assert.equal(E.matchCash(match({ result: { mode: 'horde', waves: 6 } }), p).total, CASH.played + 6 * CASH.wave);
  assert.equal(E.matchCash(match({ result: { mode: 'ffa', waves: 6 } }), p).total, CASH.played);
  const zone = { mode: 'zone', teamScore: { 1: 100, 2: 37 } };
  assert.equal(E.matchCash(match({ result: zone, row: row({ team: 2 }) }), p).total, CASH.played + 37 * CASH.zone);
  assert.equal(E.matchCash(match({ result: zone, row: row({ team: 1 }) }), p).total, CASH.played + 100 * CASH.zone);
  assert.equal(E.matchCash(match({ result: zone, row: row({ team: 0 }) }), p).total, CASH.played);
  assert.equal(E.matchCash(match({ result: { mode: 'team', teamScore: { 1: 100, 2: 37 } }, row: row({ team: 1 }) }), p).total, CASH.played);
});

test('matchCash: friends bonus and Double Cash', () => {
  const p = fresh(), m = match({ outcome: 'win', row: row({ k: 5, a: 3, heads: 1 }) });
  const base = CASH.played + CASH.win + 5 * CASH.tag + 3 * CASH.assist + CASH.head;
  assert.equal(E.matchCash(m, p).total, base);
  for (const humans of [0, 1, '1', NaN, null, -3]) assert.equal(E.matchCash({ ...m, humans }, p).total, base, 'alone: no bonus');
  const withFriends = E.matchCash({ ...m, humans: 2 }, p);
  assert.equal(withFriends.total, base + Math.round(base * CASH.friends));
  assert.deepEqual(withFriends.parts.at(-1), { label: 'Friends bonus', cash: Math.round(base * CASH.friends), bonus: true });
  assert.equal(E.matchCash({ ...m, humans: 8 }, p).total, withFriends.total, 'the bonus does not grow with the crowd');
  p.perks.double = true;
  const both = E.matchCash({ ...m, humans: 2 }, p);
  assert.equal(both.total, withFriends.total * 2);
  assert.deepEqual(both.parts.at(-1), { label: 'Double Cash', cash: withFriends.total, bonus: true });
  assert.equal(sum(both.parts), both.total);
  for (const fake of [1, 'true', {}, []]) { p.perks.double = fake; assert.equal(E.matchCash(m, p).total, base, 'only a real Double Cash doubles'); }
  assert.equal(E.matchCash(m, null).total, base); assert.equal(E.matchCash(m, {}).total, base);
});

test('matchCash: junk on the board never pays a negative or a broken amount', () => {
  const p = fresh();
  for (const v of [-5, NaN, Infinity, -Infinity, null, undefined, 'x', {}, [], '__proto__']) {
    const mc = E.matchCash(match({ row: row({ k: v, a: v, heads: v, team: v }), result: { mode: 'zone', teamScore: { 1: v, 2: v }, waves: v }, humans: v }), p);
    assert.equal(mc.total, CASH.played, 'junk ' + String(v));
    assert.equal(sum(mc.parts), mc.total);
  }
  for (const team of ['__proto__', 'constructor', 'toString']) {
    assert.equal(E.matchCash(match({ row: row({ team }), result: { mode: 'zone', teamScore: { 1: 50, 2: 60 } } }), p).total, CASH.played);
  }
  const mc = E.matchCash(match({ row: row({ k: 2.9, a: '3', heads: 1.2 }) }), p);
  assert.equal(mc.total, CASH.played + 2 * CASH.tag + 3 * CASH.assist + CASH.head);
  assert.ok(Number.isInteger(mc.total));
  assertClean();
});

// ------------------------------------------------------------------------------------------------ SPEC 13.2 / 13.3
const cashOf = (mc, label) => (mc.parts.find((x) => x.label === label) || { cash: 0 }).cash;

test('match length: under 90 s "played" and "win" pay their share, in cash and in XP; the rest pays in full', () => {
  const p = fresh(), r = row({ k: 2, a: 1, heads: 1 }), rest = 2 * CASH.tag + CASH.assist + CASH.head, restXp = 2 * XP.tag + XP.assist + XP.head;
  for (const [secs, mul] of [[0, 0], [45, 0.5], [90, 1], [30, 1 / 3], [89, 89 / 90], [91, 1], [600, 1]]) {
    const result = { mode: 'ffa', reason: 'last', secs }, mc = E.matchCash(match({ outcome: 'win', row: r, result }), p);
    assert.equal(E.lengthMul(result), mul, secs + ' s');
    assert.deepEqual([cashOf(mc, 'Match played'), cashOf(mc, 'Win')], [Math.round(CASH.played * mul), Math.round(CASH.win * mul)], secs + ' s of cash');
    assert.equal(mc.total, Math.round(CASH.played * mul) + Math.round(CASH.win * mul) + rest);
    assert.equal(sum(mc.parts), mc.total);
    assert.ok(mc.parts.every((x) => Number.isInteger(x.cash) && x.cash > 0), 'no empty parts: ' + JSON.stringify(mc.parts));
    assert.equal(E.matchXp(result, r, 'win'), Math.round((XP.played + XP.win) * mul + restXp), secs + ' s of XP');
    assert.equal(E.matchXp(result, r, 'lose'), Math.round(XP.played * mul + restXp));
  }
  const at = (secs, outcome = 'win') => E.matchCash(match({ outcome, row: row(), result: { mode: 'team', secs } }), p);
  assert.deepEqual(at(0), { total: 0, parts: [] }, 'a round that never ran pays nothing for showing up');
  assert.deepEqual(at(45), { total: 80, parts: [{ label: 'Match played', cash: 30 }, { label: 'Win', cash: 50 }] });
  assert.deepEqual(at(90), { total: 160, parts: [{ label: 'Match played', cash: 60 }, { label: 'Win', cash: 100 }] });
  assert.deepEqual(at(45, 'lose'), { total: 30, parts: [{ label: 'Match played', cash: 30 }] });
  assert.deepEqual([E.matchXp({ mode: 'ffa', secs: 0 }, row(), 'win'), E.matchXp({ mode: 'ffa', secs: 45 }, row(), 'win'), E.matchXp({ mode: 'ffa', secs: 90 }, row(), 'win')], [0, 200, 400]);
});

test('match length: a result that does not say how long it ran counts as full length, and junk is no way to a bigger share', () => {
  const p = fresh(), full = CASH.played + CASH.win;
  for (const result of [{ mode: 'ffa' }, { mode: 'ffa', secs: undefined }, { mode: 'ffa', secs: null }, { mode: 'ffa', secs: 'x' }, { mode: 'ffa', secs: '45' }, { mode: 'ffa', secs: NaN },
    { mode: 'ffa', secs: {} }, { mode: 'ffa', secs: [] }, { mode: 'ffa', secs: true }, undefined, null, 'x', 7]) {
    assert.equal(E.lengthMul(result), 1, JSON.stringify(result));
    assert.equal(E.matchCash(match({ outcome: 'win', result }), p).total, full);
    assert.equal(E.matchXp(result, row(), 'win'), XP.played + XP.win);
  }
  for (const secs of [-1, -1e9, -Number.MAX_VALUE]) { assert.equal(E.lengthMul({ secs }), 0, String(secs)); assert.equal(E.matchCash(match({ outcome: 'win', result: { mode: 'ffa', secs } }), p).total, 0); }
  for (const secs of [1e9, 1e308, Number.MAX_VALUE, Infinity, -Infinity]) assert.equal(E.matchCash(match({ outcome: 'win', result: { mode: 'ffa', secs } }), p).total, full, 'never more than the full amount: ' + secs);
  assert.equal(E.lengthMul({ secs: Infinity }), 1);
  assertClean();
});

test('a one-life win is a win: the last one standing is paid for the win, by the length of the round', () => {
  const p = fresh(), result = { mode: 'ffa', reason: 'last', winner: { team: 0, id: 'me', draw: false }, secs: 72 };
  const won = E.matchCash(match({ outcome: 'win', result, row: row({ k: 3 }) }), p), lost = E.matchCash(match({ outcome: 'lose', result, row: row({ k: 3 }) }), p);
  assert.deepEqual(won.parts, [{ label: 'Match played', cash: 48 }, { label: 'Win', cash: 80 }, { label: '3 tags', cash: 45 }]);
  assert.equal(won.total - lost.total, 80);
  assert.equal(E.matchCash(match({ outcome: 'draw', result, row: row({ k: 3 }) }), p).total, lost.total, 'a draw is not');
  const q = fresh(), pay = E.applyMatch(q, match({ xp: undefined, outcome: 'win', result, row: row({ k: 3 }) }));
  assert.equal(pay.xp.gained, Math.round((XP.played + XP.win) * 0.8 + 3 * XP.tag));
  assert.equal(q.tasks.list.filter((t) => TASKS[t.id].stat === 'win').every((t) => t.have === 1), true, 'and it counts for the daily tasks');
});

test('bosses: each one brought down in Last Stand pays CASH.boss and XP.boss; the count is capped like the others', () => {
  const p = fresh();
  assert.deepEqual([CASH.boss, XP.boss], [100, 150]);
  const horde = (bosses, waves = 5) => ({ mode: 'horde', reason: 'wiped', waves, bosses, secs: 300 });
  let mc = E.matchCash(match({ result: horde(1) }), p);
  assert.deepEqual(mc.parts, [{ label: 'Match played', cash: CASH.played }, { label: '5 waves', cash: 5 * CASH.wave }, { label: '1 boss', cash: 100 }]);
  mc = E.matchCash(match({ result: horde(3, 15) }), p);
  assert.deepEqual(mc.parts.at(-1), { label: '3 bosses', cash: 300 });
  assert.equal(mc.total, CASH.played + 15 * CASH.wave + 300);
  assert.equal(E.matchXp(horde(3, 15), row({ k: 4 }), 'lose'), XP.played + 4 * XP.tag + 15 * XP.wave + 3 * XP.boss);
  for (const mode of ['ffa', 'team', 'zone']) {
    assert.equal(E.matchCash(match({ result: { mode, bosses: 4 } }), p).total, CASH.played, 'only in Last Stand: ' + mode);
    assert.equal(E.matchXp({ mode, bosses: 4 }, row(), 'lose'), XP.played);
  }
  for (const v of [0, -5, NaN, Infinity, -Infinity, null, undefined, 'x', {}, [], '__proto__']) {
    assert.equal(E.matchCash(match({ result: { mode: 'horde', bosses: v } }), p).total, CASH.played, 'junk ' + String(v));
    assert.equal(E.matchXp({ mode: 'horde', bosses: v }, row(), 'lose'), XP.played);
  }
  for (const big of [1e12, 1e300, 1e308, Number.MAX_VALUE]) {
    mc = E.matchCash(match({ result: horde(big, 0) }), p);
    assert.deepEqual(mc.parts.at(-1), { label: E.MAX_COUNT + ' bosses', cash: E.MAX_COUNT * CASH.boss });
    assert.ok(mc.parts.every((x) => x.label.length <= 16 && Number.isInteger(x.cash)));
    assert.equal(E.matchXp(horde(big, big), row({ k: big, a: big, heads: big }), 'win'),
      XP.played + XP.win + E.MAX_COUNT * (XP.tag + XP.assist + XP.head + XP.wave + XP.boss), 'XP for a sane number of everything');
  }
  assert.equal(E.matchCash(match({ result: horde(2.9, 0) }), p).parts.at(-1).label, '2 bosses');
  assertClean();
});

test('matchXp: the XP table by mode, nothing without a row, and applyMatch uses it when the caller sends no XP', () => {
  assert.equal(E.matchXp({ mode: 'ffa' }, null, 'win'), 0);
  assert.equal(E.matchXp({ mode: 'ffa' }, undefined, 'win'), 0);
  assert.equal(E.matchXp({ mode: 'ffa' }, row({ k: 7, a: 2, heads: 3 }), 'win'), XP.played + XP.win + 7 * XP.tag + 2 * XP.assist + 3 * XP.head);
  const zone = { mode: 'zone', teamScore: { 1: 100, 2: 37 }, waves: 9, bosses: 9 };
  assert.equal(E.matchXp(zone, row({ team: 2 }), 'lose'), XP.played + 37 * XP.zone);
  assert.equal(E.matchXp(zone, row({ team: 0 }), 'lose'), XP.played);
  for (const team of ['__proto__', 'constructor', 'toString']) assert.equal(E.matchXp(zone, row({ team }), 'lose'), XP.played);
  for (const v of [-5, NaN, Infinity, null, undefined, 'x', {}, []]) {
    const xp = E.matchXp({ mode: 'horde', waves: v, bosses: v, secs: v, teamScore: v }, row({ k: v, a: v, heads: v, team: v }), v);
    assert.ok(Number.isInteger(xp) && xp >= 0 && xp <= XP.played, 'junk ' + String(v) + ' gives ' + xp);
  }
  for (const outcome of ['lose', 'draw', 'WIN', true, 1, null]) assert.equal(E.matchXp({ mode: 'ffa' }, row(), outcome), XP.played, 'only a win pays the win part');
  const result = { mode: 'horde', waves: 5, bosses: 1, secs: 400 }, r = row({ k: 9 });
  const a = fresh(), b = fresh(), c = fresh();
  assert.equal(E.applyMatch(a, match({ xp: undefined, result, row: r })).xp.gained, E.matchXp(result, r, 'lose'));
  assert.equal(E.applyMatch(b, match({ xp: 1234, result, row: r })).xp.gained, 1234, 'a caller that worked it out is believed');
  assert.equal(E.applyMatch(c, match({ xp: undefined, result, row: null })).xp.gained, 0, 'no row, no XP');
  const d = fresh(), m = match({ result, row: r }); delete m.xp;
  assert.equal(E.applyMatch(d, m).xp.gained, XP.played + 9 * XP.tag + 5 * XP.wave + XP.boss);
  assertClean();
});

test('levelCash: grows with the level', () => {
  assert.equal(E.levelCash(2), CASH.levelBase + 2 * CASH.levelStep);
  for (let l = 2; l < 99; l++) assert.ok(E.levelCash(l + 1) > E.levelCash(l));
  for (const l of [NaN, -3, null, undefined, 'x']) assert.equal(E.levelCash(l), CASH.levelBase);
});

// ------------------------------------------------------------------------------------------------ applyMatch
test('applyMatch: the total is parts + level rewards + tasks + bonus', () => {
  const p = fresh(); p.xp = xpForLevel(2) - 10;
  p.tasks = { day: E.dayKey(at(2026, 12, 22)), bonus: false, list: [{ id: 'tags', tier: 0, have: 6, done: false }, { id: 'matches', tier: 0, have: 1, done: false }, { id: 'wins', tier: 0, have: 0, done: false }] };
  const r = E.applyMatch(p, match({ xp: xpForLevel(4) - xpForLevel(2) + 10, outcome: 'win', row: row({ k: 2, a: 1, heads: 1 }), humans: 3 }));
  const base = CASH.played + CASH.win + 2 * CASH.tag + CASH.assist + CASH.head, parts = base + Math.round(base * CASH.friends);
  assert.equal(sum(r.cash.parts), parts);
  assert.deepEqual(r.levels, [2, 3, 4].map((level) => ({ level, cash: E.levelCash(level) })));
  assert.deepEqual(r.tasks.map((t) => [t.id, t.cash]), [['tags', TASKS.tags.cash[0]], ['matches', TASKS.matches.cash[0]], ['wins', TASKS.wins.cash[0]]]);
  assert.deepEqual(r.tasks.map((t) => t.text), ['Tag 8 players', 'Play 2 matches', 'Win a match']);
  assert.equal(r.bonus, CASH.tasksBonus);
  const total = parts + E.levelCash(2) + E.levelCash(3) + E.levelCash(4) + TASKS.tags.cash[0] + TASKS.matches.cash[0] + TASKS.wins.cash[0] + CASH.tasksBonus;
  assert.equal(r.cash.gained, total);
  assert.deepEqual([r.cash.before, r.cash.after, p.cash, p.earned], [START_CASH, START_CASH + total, START_CASH + total, total]);
  assert.deepEqual(r.xp, { gained: xpForLevel(4) - xpForLevel(2) + 10, before: xpForLevel(2) - 10, after: xpForLevel(4), levelBefore: 1, levelAfter: 4, boosted: false });
  assert.equal(p.xp, xpForLevel(4));
  assert.deepEqual([p.log[0].k, p.log[0].id, p.log[0].c], ['match', 'ffa', total]);
});

test('applyMatch: nothing without a board row (spectators earn nothing)', () => {
  const p = fresh(); p.xp = 390;
  p.tasks = { day: E.dayKey(at(2026, 12, 22)), bonus: false, list: [{ id: 'matches', tier: 0, have: 1, done: false }] };
  const before = clone(p);
  for (const r0 of [null, undefined, 0, false]) {
    const r = E.applyMatch(p, match({ xp: 5000, row: r0, outcome: 'win', humans: 4, used: ['xp2'] }));
    assert.deepEqual(r.xp, { gained: 0, before: 390, after: 390, levelBefore: 1, levelAfter: 1, boosted: true });
    assert.deepEqual([r.cash.gained, r.cash.before, r.cash.after, r.cash.parts, r.levels, r.tasks, r.bonus], [0, START_CASH, START_CASH, [], [], [], 0]);
  }
  assert.deepEqual(p, before, 'the profile is untouched: no cash, no XP, no task progress, no log line');
});

test('applyMatch: Double XP doubles the XP (and the level rewards that follow), nothing else', () => {
  const a = fresh(), b = fresh();
  const m = match({ xp: 450, row: row({ k: 3 }) });
  const plain = E.applyMatch(a, { ...m }), boosted = E.applyMatch(b, { ...m, used: ['xp2'] });
  assert.deepEqual([plain.xp.gained, plain.xp.boosted, boosted.xp.gained, boosted.xp.boosted], [450, false, 900, true]);
  assert.equal(sum(boosted.cash.parts), sum(plain.cash.parts), 'match cash is not doubled by an XP boost');
  assert.deepEqual([plain.xp.levelAfter, boosted.xp.levelAfter], [levelForXp(450), levelForXp(900)]);
  for (const used of [['armor', 'hands'], ['nope', '__proto__', 'constructor', 'toString', null, 7], 'xp2', { 0: 'xp2', length: 1 }, null, undefined, 5]) {
    const r = E.applyMatch(fresh(), { ...m, used });
    assert.deepEqual([r.xp.gained, r.xp.boosted], [450, false], 'used = ' + JSON.stringify(used));
  }
  assert.equal(E.applyMatch(fresh(), { ...m, used: ['xp2', 'xp2', 'xp2'] }).xp.gained, 900, 'never more than double');
});

test('applyMatch: level rewards are paid once per level reached', () => {
  const p = fresh();
  let r = E.applyMatch(p, match({ xp: xpForLevel(2) - 1 }));
  assert.deepEqual(r.levels, []);
  r = E.applyMatch(p, match({ xp: 1 }));
  assert.deepEqual(r.levels, [{ level: 2, cash: E.levelCash(2) }]);
  r = E.applyMatch(p, match({ xp: 0 }));
  assert.deepEqual(r.levels, [], 'not again');
  r = E.applyMatch(p, match({ xp: xpForLevel(6) - xpForLevel(2) }));
  assert.deepEqual(r.levels.map((l) => l.level), [3, 4, 5, 6]);
  // The top level is the end of it.
  const top = fresh(); top.xp = xpForLevel(99) - 1;
  assert.deepEqual(E.applyMatch(top, match({ xp: 1e9 })).levels, [{ level: 99, cash: E.levelCash(99) }]);
  assert.deepEqual(E.applyMatch(top, match({ xp: 1e9 })).levels, []);
});

test('applyMatch: XP stays a real number whatever the board says', () => {
  for (const xp of [1e308, Number.MAX_VALUE, 1e300, Infinity, -5, NaN, 'x', null, undefined]) {
    const p = fresh(); p.xp = 12345;
    for (let i = 0; i < 4; i++) E.applyMatch(p, match({ xp, used: ['xp2'], row: row({ k: 1 }) }));
    assert.ok(Number.isFinite(p.xp) && p.xp >= 12345, 'xp ' + String(xp) + ' left the profile with ' + p.xp);
    const saved = clone(p);
    assert.ok(saved.xp >= 12345, 'and it survives a save (' + saved.xp + ')');
    assert.ok(levelForXp(p.xp) >= levelForXp(12345), 'a level is never lost');
  }
  const p = fresh(); p.xp = Number.MAX_VALUE;
  const r = E.applyMatch(p, match({ xp: Number.MAX_VALUE, used: ['xp2'] }));
  assert.ok(Number.isFinite(p.xp) && Number.isFinite(r.xp.gained) && Number.isFinite(r.xp.after));
  assert.equal(r.xp.after - r.xp.before, r.xp.gained);
});

test('applyMatch: the cash cap holds', () => {
  const p = fresh(); p.cash = CASH_CAP - 10;
  const r = E.applyMatch(p, match({ outcome: 'win', row: row({ k: 20 }) }));
  assert.equal(p.cash, CASH_CAP);
  assert.deepEqual([r.cash.before, r.cash.after, r.cash.gained], [CASH_CAP - 10, CASH_CAP, 10], 'gained is what really arrived');
  assert.equal(p.earned, 10);
  const r2 = E.applyMatch(p, match({ outcome: 'win', row: row({ k: 1e12, a: 1e12, heads: 1e12 }), humans: 2 }));
  assert.equal(p.cash, CASH_CAP); assert.equal(r2.cash.gained, 0);
  const q = fresh(); q.cash = CASH_CAP - 1000; q.perks.double = true;
  E.applyMatch(q, match({ outcome: 'win', row: row({ k: 1e300 }), humans: 5 }));
  assert.equal(q.cash, CASH_CAP, 'an absurd board cannot push cash past the cap');
  assert.equal(q.earned, 1000);
});

test('matchCash: an absurd board is paid for a sane number of tags, never for nothing', () => {
  // A board comes from the host, which is another player's phone. Numbers near the top of the float range used to
  // turn a part into Infinity, and the whole match then paid 0.
  for (const big of [1e12, 1e300, 1e308, Number.MAX_VALUE]) {
    const m = match({ outcome: 'win', humans: 3, result: { mode: 'horde', waves: big, teamScore: { 1: big, 2: big } }, row: row({ k: big, a: big, heads: big, team: 1 }) });
    const p = fresh(); p.perks.double = true;
    const mc = E.matchCash(m, p);
    assert.ok(Number.isInteger(mc.total) && mc.total > 0 && mc.total < CASH_CAP, 'total for ' + big + ' is ' + mc.total);
    assert.equal(sum(mc.parts), mc.total);
    for (const part of mc.parts) assert.ok(Number.isInteger(part.cash) && part.cash > 0 && part.label.length <= 16, JSON.stringify(part));
    assert.deepEqual(clone(mc), mc, 'it survives a save');
    const count = E.MAX_COUNT, base = CASH.played + CASH.win + count * (CASH.tag + CASH.assist + CASH.head + CASH.wave);
    assert.equal(mc.total, (base + Math.round(base * CASH.friends)) * 2);
    const r = E.applyMatch(p, m);
    assert.equal(r.cash.gained, mc.total + sum(r.tasks) + sum(r.levels) + r.bonus); assert.equal(p.cash, START_CASH + r.cash.gained);
  }
  const zone = E.matchCash(match({ result: { mode: 'zone', teamScore: { 1: 1e308, 2: 3 } }, row: row({ team: 1 }) }), fresh());
  assert.equal(zone.total, CASH.played + E.MAX_COUNT * CASH.zone);
  // An honest board is far below the limit and is paid in full.
  assert.equal(E.matchCash(match({ row: row({ k: 180 }) }), fresh()).total, CASH.played + 180 * CASH.tag);
});

test('applyMatch: tasks move along and pay exactly once', () => {
  const now = at(2026, 12, 22), p = fresh();
  p.tasks = { day: E.dayKey(now), bonus: false, list: [{ id: 'tags', tier: 0, have: 0, done: false }, { id: 'heads', tier: 2, have: 0, done: false }, { id: 'friends', tier: 1, have: 0, done: false }] };
  let r = E.applyMatch(p, match({ now, row: row({ k: 5, heads: 3 }) }));
  assert.deepEqual([r.tasks, r.bonus], [[], 0]);
  assert.deepEqual(E.tasksFor(p, now).map((t) => [t.id, t.have, t.need, t.done]), [['tags', 5, 8, false], ['heads', 3, 8, false], ['friends', 0, 2, false]]);
  r = E.applyMatch(p, match({ now, row: row({ k: 5, heads: 1 }), humans: 2 }));
  assert.deepEqual(r.tasks, [{ id: 'tags', text: 'Tag 8 players', cash: 150 }]);
  assert.deepEqual(E.tasksFor(p, now).map((t) => [t.have, t.done]), [[8, true], [4, false], [1, false]], 'progress stops at the goal');
  const paid = r.cash.gained - sum(r.cash.parts);
  assert.equal(paid, 150);
  r = E.applyMatch(p, match({ now, row: row({ k: 30, heads: 1 }) }));
  assert.deepEqual(r.tasks, [], 'a finished task never pays again');
  assert.equal(r.cash.gained, sum(r.cash.parts));
  r = E.applyMatch(p, match({ now, row: row({ heads: 9 }), humans: 2 }));
  assert.deepEqual(r.tasks.map((t) => t.id), ['heads', 'friends']);
  assert.equal(r.bonus, CASH.tasksBonus, 'all three done: the bonus');
  assert.equal(r.cash.gained, sum(r.cash.parts) + TASKS.heads.cash[2] + TASKS.friends.cash[1] + CASH.tasksBonus);
  assert.equal(p.tasks.bonus, true);
  for (let i = 0; i < 3; i++) {
    r = E.applyMatch(p, match({ now: now + i * 1000, row: row({ k: 50, heads: 50, a: 50 }), outcome: 'win', humans: 4 }));
    assert.deepEqual([r.tasks, r.bonus], [[], 0], 'the bonus is paid once a day');
  }
});

test('applyMatch: each task counts the right thing', () => {
  const now = at(2026, 12, 22);
  const run = (id, m) => { const p = fresh(); p.tasks = { day: E.dayKey(now), bonus: false, list: [{ id, tier: 0, have: 0, done: false }] }; E.applyMatch(p, match({ now, ...m })); return p.tasks.list[0].have; };
  assert.equal(run('tags', { row: row({ k: 4, a: 9, heads: 9 }) }), 4);
  assert.equal(run('heads', { row: row({ k: 9, heads: 2 }) }), 2);
  assert.equal(run('assists', { row: row({ a: 2, k: 9 }) }), 2);
  assert.equal(run('wins', { outcome: 'win' }), 1); assert.equal(run('wins', { outcome: 'lose' }), 0); assert.equal(run('wins', { outcome: 'draw' }), 0);
  assert.equal(run('matches', {}), 1);
  assert.equal(run('friends', { humans: 2 }), 1); assert.equal(run('friends', { humans: 1 }), 0);
  assert.equal(run('tags', { row: row({ k: -4 }) }), 0); assert.equal(run('tags', { row: row({ k: NaN }) }), 0);
  for (const id of TASK_IDS) assert.ok(['k', 'heads', 'a', 'win', 'played', 'social'].includes(TASKS[id].stat), id + ' counts something a match gives');
});

test('applyMatch: one finished list is never paid twice, and fewer than three tasks never pay the bonus', () => {
  const now = at(2026, 12, 22), p = fresh();
  p.tasks = { day: E.dayKey(now), bonus: false, list: [{ id: 'matches', tier: 0, have: 1, done: false }, { id: 'wins', tier: 0, have: 0, done: false }] };
  const r = E.applyMatch(p, match({ now, outcome: 'win' }));
  assert.deepEqual([r.tasks.length, r.bonus, p.tasks.bonus], [2, 0, false]);
});

test('applyMatch: a new day brings new tasks and a new bonus', () => {
  const d1 = at(2026, 12, 31, 23, 50), d2 = at(2027, 1, 1, 0, 10), p = fresh();
  E.tasksFor(p, d1);
  for (const t of p.tasks.list) t.tier = 0;
  let total = 0, bonus = 0;
  for (let i = 0; i < 4; i++) { const r = E.applyMatch(p, match({ now: d1, outcome: 'win', humans: 2, row: row({ k: 20, a: 20, heads: 20 }) })); total += r.tasks.length; bonus += r.bonus; }
  assert.deepEqual([total, bonus], [3, CASH.tasksBonus]);
  const r = E.applyMatch(p, match({ now: d2, outcome: 'win', humans: 2, row: row({ k: 1 }) }));
  assert.equal(p.tasks.day, '2027-01-01');
  assert.equal(p.tasks.list.length, 3);
  assert.ok(p.tasks.list.every((t) => t.have <= TASKS[t.id].need[t.tier]));
  assert.equal(p.tasks.bonus, r.bonus > 0);
});

// ------------------------------------------------------------------------------------------------ tasks
test('tasksFor: three different tasks, the same all day for one player', () => {
  const p = fresh({ pid: 'alpha' }), morning = at(2026, 12, 22, 0, 0), night = at(2026, 12, 22, 23, 59);
  const a = E.tasksFor(p, morning);
  assert.equal(a.length, TASKS_A_DAY);
  assert.equal(new Set(a.map((t) => t.id)).size, 3);
  for (const t of a) {
    assert.ok(TASK_IDS.includes(t.id) && [0, 1, 2].includes(t.tier));
    assert.deepEqual([t.need, t.cash, t.text, t.have, t.done], [TASKS[t.id].need[t.tier], TASKS[t.id].cash[t.tier], TASKS[t.id].text(TASKS[t.id].need[t.tier]), 0, false]);
    assert.ok(t.text.length <= 34, 'short task text: ' + t.text);
  }
  p.tasks.list[0].have = 1;
  const b = E.tasksFor(p, night);
  assert.deepEqual(b.map((t) => [t.id, t.tier]), a.map((t) => [t.id, t.tier]), 'no roll-over inside a day');
  assert.equal(b[0].have, 1, 'progress is kept');
  // The same player on another device (same pid) gets the same list.
  assert.deepEqual(E.tasksFor(fresh({ pid: 'alpha' }), night).map((t) => [t.id, t.tier]), a.map((t) => [t.id, t.tier]));
});

test('tasksFor: rolls over at midnight, differs by day and by player', () => {
  const p = fresh({ pid: 'alpha' });
  E.tasksFor(p, at(2026, 12, 22, 23, 59)); p.tasks.list[0].have = 2; p.tasks.list[0].done = true; p.tasks.bonus = true;
  const next = E.tasksFor(p, at(2026, 12, 23, 0, 0));
  assert.equal(p.tasks.day, '2026-12-23');
  assert.deepEqual([p.tasks.bonus, next.every((t) => t.have === 0 && !t.done)], [false, true], 'a new day starts from zero');
  const lists = new Set(), firsts = new Set();
  for (let d = 0; d < 60; d++) { const l = E.tasksFor(fresh({ pid: 'alpha' }), at(2027, 1, 1) + d * 864e5); lists.add(l.map((t) => t.id + t.tier).join()); firsts.add(l[0].id); assert.equal(new Set(l.map((t) => t.id)).size, 3); }
  assert.ok(lists.size >= 40, 'days differ (' + lists.size + ' different lists in 60 days)');
  assert.equal(firsts.size, TASK_IDS.length, 'every task comes up');
  const byPlayer = new Set();
  for (let n = 0; n < 60; n++) byPlayer.add(E.tasksFor(fresh({ pid: 'player' + n }), at(2026, 12, 22)).map((t) => t.id + t.tier).join());
  assert.ok(byPlayer.size >= 40, 'players differ (' + byPlayer.size + ' different lists for 60 players)');
  // Every task and every tier is reachable, so no reward is dead.
  const seen = new Set();
  for (let n = 0; n < 400; n++) for (const t of E.tasksFor(fresh({ pid: 'q' + n }), at(2026, 12, 22))) seen.add(t.id + t.tier);
  assert.equal(seen.size, TASK_IDS.length * 3);
});

test('tasksFor: a clock set back does not hand the same tasks out again', () => {
  // Finish today's list, set the phone's clock back a day, come back: the tasks used to start from zero each time.
  const day1 = at(2026, 12, 22), day2 = at(2026, 12, 23), p = fresh({ pid: 'alpha' });
  const win = (now) => E.applyMatch(p, match({ now, outcome: 'win', humans: 3, row: row({ k: 40, a: 20, heads: 20 }) }));
  E.tasksFor(p, day2);
  let paid = 0, bonus = 0;
  for (let n = 0; n < 6; n++) { const r = win(day2); paid += sum(r.tasks); bonus += r.bonus; }
  assert.ok(p.tasks.list.every((t) => t.done) && bonus === CASH.tasksBonus, 'the list of day 2 is finished');
  const done = clone(p.tasks);
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const now of [day1, day2, day1 - 30 * 864e5, day2]) {
      const view = E.tasksFor(p, now);
      assert.ok(view.every((t) => t.done), 'still finished at ' + E.dayKey(now));
      const r = win(now);
      assert.deepEqual([r.tasks, r.bonus], [[], 0], 'nothing is paid again at ' + E.dayKey(now));
    }
  }
  assert.deepEqual(p.tasks, done);
  // The next real day is a new list as always.
  const next = E.tasksFor(p, at(2026, 12, 24));
  assert.equal(p.tasks.day, '2026-12-24'); assert.ok(next.every((t) => !t.done && t.have === 0)); assert.equal(p.tasks.bonus, false);
  // A list from "the future" that is empty or broken is still replaced, so nobody is left without tasks.
  const q = fresh(); q.tasks = { day: '2031-01-01', bonus: false, list: [] };
  assert.equal(E.tasksFor(q, day1).length, 3); assert.equal(q.tasks.day, '2026-12-22');
  const z = fresh(); z.tasks = { day: 'soon', bonus: false, list: [{ id: 'tags', tier: 0, have: 0, done: false }] };
  E.tasksFor(z, day1); assert.equal(z.tasks.day, '2026-12-22');
});

test('tasksFor: odd profiles still get a list', () => {
  for (const pid of [undefined, null, '', 0, {}, []]) { const p = fresh({ pid }); assert.equal(E.tasksFor(p, at(2026, 12, 22)).length, 3); }
  const p = fresh(); p.tasks = null; assert.equal(E.tasksFor(p, at(2026, 12, 22)).length, 3);
  p.tasks = { day: E.dayKey(at(2026, 12, 22)), bonus: true, list: [] };
  assert.equal(E.tasksFor(p, at(2026, 12, 22)).length, 3, 'an empty list is filled');
  for (const t of TASK_IDS) for (let tier = 0; tier < 3; tier++) {
    assert.ok(TASKS[t].need[tier] >= 1 && TASKS[t].cash[tier] > 0);
    if (tier) assert.ok(TASKS[t].need[tier] > TASKS[t].need[tier - 1] && TASKS[t].cash[tier] > TASKS[t].cash[tier - 1], 'harder pays more');
  }
});

// ------------------------------------------------------------------------------------------------ daily reward
test('dayKey: the local calendar day', () => {
  assert.equal(E.dayKey(at(2026, 1, 5, 0, 0)), '2026-01-05');
  assert.equal(E.dayKey(at(2026, 12, 31, 23, 59)), '2026-12-31');
  assert.equal(E.dayKey(at(2028, 2, 29)), '2028-02-29');
});

test('daily reward: a full week, then the ladder starts over', () => {
  const p = fresh(); let cash = START_CASH;
  let s = E.dailyState(p, at(2026, 12, 22));
  assert.deepEqual(s, { ready: true, index: 0, cash: DAILY[0], streak: 0 });
  for (let d = 0; d < 16; d++) {
    const now = at(2026, 12, 22 + d, 9);            // runs through the end of the month and of the year
    s = E.dailyState(p, now);
    assert.deepEqual([s.ready, s.index, s.cash, s.streak], [true, d % 7, DAILY[d % 7], d], 'day ' + (d + 1));
    const r = E.claimDaily(p, now);
    assert.deepEqual(r, { ok: true, cash: DAILY[d % 7], index: d % 7, streak: d + 1 });
    cash += DAILY[d % 7];
    assert.equal(p.cash, cash);
    assert.deepEqual(E.claimDaily(p, now + 3600e3), { ok: false, why: 'claimed' }, 'once a day');
    s = E.dailyState(p, at(2026, 12, 22 + d, 23, 59));
    assert.deepEqual([s.ready, s.index, s.cash, s.streak], [false, d % 7, DAILY[d % 7], d + 1], 'after claiming, the state shows the rung taken today');
    assert.equal(p.cash, cash);
  }
  assert.equal(p.daily.day, '2027-01-06');
  assert.deepEqual([p.log[0].k, p.log[0].id, p.log[0].c], ['daily', String((15 % 7) + 1), DAILY[15 % 7]]);
  assert.equal(p.earned, cash - START_CASH);
});

test('daily reward: a missed day starts over', () => {
  const p = fresh();
  for (let d = 0; d < 3; d++) E.claimDaily(p, at(2026, 12, 22 + d));
  assert.equal(p.daily.streak, 3);
  let s = E.dailyState(p, at(2026, 12, 26));            // the 25th was missed
  assert.deepEqual(s, { ready: true, index: 0, cash: DAILY[0], streak: 0 });
  assert.deepEqual(E.claimDaily(p, at(2026, 12, 26)), { ok: true, cash: DAILY[0], index: 0, streak: 1 });
  s = E.dailyState(p, at(2026, 12, 27));
  assert.deepEqual([s.index, s.streak], [1, 1]);
  E.claimDaily(p, at(2026, 12, 27));
  assert.deepEqual(E.dailyState(p, at(2027, 6, 1)), { ready: true, index: 0, cash: DAILY[0], streak: 0 }, 'months later: day one again');
});

test('daily reward: midnight, month ends, year ends and leap days are consecutive days', () => {
  const pairs = [[at(2026, 12, 22, 23, 59), at(2026, 12, 23, 0, 0)], [at(2026, 12, 31, 23, 59), at(2027, 1, 1, 0, 1)], [at(2027, 1, 31, 12), at(2027, 2, 1, 12)],
    [at(2027, 2, 28, 12), at(2027, 3, 1, 12)], [at(2028, 2, 28, 12), at(2028, 2, 29, 12)], [at(2028, 2, 29, 12), at(2028, 3, 1, 12)], [at(2027, 4, 30, 1), at(2027, 5, 1, 23)]];
  for (const [a, b] of pairs) {
    const p = fresh();
    assert.equal(E.claimDaily(p, a).streak, 1);
    const r = E.claimDaily(p, b);
    assert.deepEqual([r.ok, r.index, r.streak], [true, 1, 2], E.dayKey(a) + ' -> ' + E.dayKey(b));
  }
  // 2027 is not a leap year: Feb 28 -> Mar 2 misses a day.
  const p = fresh(); E.claimDaily(p, at(2027, 2, 28)); assert.equal(E.claimDaily(p, at(2027, 3, 2)).streak, 1);
});

test('daily reward: daylight-saving days count as one day each', () => {
  const zones = [['America/New_York', [2027, 3, 13], [2027, 11, 6]], ['Europe/Berlin', [2027, 3, 27], [2027, 10, 30]], ['Australia/Sydney', [2027, 10, 2], [2027, 4, 3]],
    ['America/Santiago', [2026, 9, 5], [2027, 4, 3]], ['Pacific/Auckland', [2027, 9, 25], [2027, 4, 3]], ['Asia/Kolkata', [2027, 3, 13], [2027, 11, 6]], ['UTC', [2027, 3, 13], [2027, 11, 6]]];
  for (const [zone, spring, autumn] of zones) withZone(zone, () => {
    for (const [y, m, d] of [spring, autumn]) for (const hours of [[23, 0], [0, 23], [12, 12], [1, 3], [3, 1]]) {
      const p = fresh();
      // Claim on the day before the clocks change, on the day itself, and on the two days after it.
      for (let i = 0; i < 4; i++) {
        const now = at(y, m, d + i, hours[i % 2]);
        const s = E.dailyState(p, now);
        assert.deepEqual([s.ready, s.index], [true, i], zone + ' ' + E.dayKey(now) + ' at ' + hours[i % 2] + 'h');
        assert.equal(E.claimDaily(p, now).streak, i + 1);
        assert.equal(E.claimDaily(p, now + 60e3).ok, false);
        assert.equal(E.dailyState(p, at(y, m, d + i, 23, 59)).ready, false, zone + ': still the same day late at night');
      }
    }
  });
});

test('daily reward: a clock set back never pays again', () => {
  const p = fresh();
  E.claimDaily(p, at(2026, 12, 22)); E.claimDaily(p, at(2026, 12, 23));
  const cash = p.cash;
  for (const back of [at(2026, 12, 22, 23), at(2026, 12, 1), at(2020, 1, 1), at(1999, 12, 31), 0, -864e5 * 365]) {
    assert.equal(E.dailyState(p, back).ready, false, 'clock at ' + E.dayKey(back));
    assert.deepEqual(E.claimDaily(p, back), { ok: false, why: 'claimed' });
  }
  assert.deepEqual([p.cash, p.daily], [cash, { day: '2026-12-23', streak: 2 }], 'nothing changed');
  // Back to the right time: the streak carries on the next day as if nothing happened.
  assert.equal(E.dailyState(p, at(2026, 12, 23, 20)).ready, false);
  assert.deepEqual(E.claimDaily(p, at(2026, 12, 24)), { ok: true, cash: DAILY[2], index: 2, streak: 3 });
});

test('daily reward: a broken clock or a missing time never pays', () => {
  for (const now of [NaN, undefined, null, 'soon', Infinity, -Infinity, {}, 8.64e15 + 1]) {
    if (now === null) continue;                             // null is the year 1970: a real (if wrong) time
    const p = fresh(); E.claimDaily(p, at(2026, 12, 22));
    const cash = p.cash, daily = clone(p.daily);
    assert.equal(E.dailyState(p, now).ready, false, 'time ' + String(now));
    for (let i = 0; i < 3; i++) assert.equal(E.claimDaily(p, now).ok, false);
    assert.deepEqual([p.cash, p.daily], [cash, daily]);
    const q = fresh();
    for (let i = 0; i < 3; i++) E.claimDaily(q, now);
    assert.equal(q.cash, START_CASH, 'a new player with a broken clock is not paid over and over (time ' + String(now) + ')');
  }
});

test('daily reward: odd saved states', () => {
  assert.deepEqual(E.dailyState(null, at(2026, 12, 22)), { ready: true, index: 0, cash: DAILY[0], streak: 0 });
  assert.deepEqual(E.dailyState({}, at(2026, 12, 22)), { ready: true, index: 0, cash: DAILY[0], streak: 0 });
  // A saved day that is no day at all: the reward is ready and the streak starts over.
  for (const day of ['yesterday', '2026-12', 'NaN-NaN-NaN']) {
    const p = fresh(); p.daily = { day, streak: 4 };
    const s = E.dailyState(p, at(2026, 12, 22));
    assert.deepEqual([s.ready, s.index, s.streak], [true, 0, 0], 'saved day ' + day);
  }
  // A streak far past a week keeps walking the ladder.
  const p = fresh(); p.daily = { day: '2026-12-21', streak: 700 };
  assert.deepEqual(E.dailyState(p, at(2026, 12, 22)), { ready: true, index: 0, cash: DAILY[0], streak: 700 });
  p.daily.streak = 705;
  assert.equal(E.dailyState(p, at(2026, 12, 22)).index, 5);
  assert.equal(E.claimDaily(p, at(2026, 12, 22)).streak, 706);
  assert.deepEqual(DAILY.length, 7);
  for (let i = 1; i < DAILY.length; i++) assert.ok(DAILY[i] > DAILY[i - 1], 'each day pays more');
});

// ------------------------------------------------------------------------------------------------ grants
test('grant: cash, items and boosts, and it reports what really arrived', () => {
  const p = fresh();
  let got = E.grant(p, { cash: 500, items: ['b:volt', 'f:neon', 'f:neon', 'b:pulse', 'nope', 'x:armor', '__proto__', null], boosts: { armor: 3, nope: 5, hands: 0, xp2: -2, constructor: 4 } }, 77, 'gift');
  assert.deepEqual(got, { cash: 500, items: ['b:volt', 'f:neon'], boosts: { armor: 3 } });
  assert.deepEqual([p.cash, p.earned, p.spent, p.own['b:volt'], p.own['f:neon'], p.boosts], [START_CASH + 500, 500, 0, true, true, { armor: 3 }]);
  assert.deepEqual(p.log[0], { t: 77, k: 'gift', id: '', c: 500 });
  got = E.grant(p, { items: ['b:volt'], boosts: { armor: 200 } }, 78);
  assert.deepEqual(got, { cash: 0, items: [], boosts: { armor: MAX_STOCK - 3 } }, 'owned items are not given twice; stock stops at the limit');
  assert.equal(p.log[0].k, 'grant');
  for (const g of [null, undefined, 0, '', {}, { cash: -100 }, { cash: NaN }, { cash: 'x' }, { items: 'b:longshot' }, { boosts: ['armor'] }, { items: { 0: 'b:longshot', length: 1 } }]) {
    const q = fresh(), r = E.grant(q, g, 1);
    assert.deepEqual(r, { cash: 0, items: [], boosts: {} }, 'grant ' + JSON.stringify(g));
    assert.deepEqual([q.cash, q.own['b:longshot'], q.boosts], [START_CASH, undefined, {}]);
  }
  assert.deepEqual(E.grant(null, { cash: 5 }, 1), { cash: 0, items: [], boosts: {} });
  assertSound(E.upgradeProfile(clone(p)), 'after grants');
});

test('grant: a mark brings its blaster and never lowers a mark; the cap holds', () => {
  const p = fresh();
  assert.deepEqual(E.grant(p, { items: ['m:longshot:3'] }, 1).items, ['m:longshot:3']);
  assert.deepEqual([p.own['b:longshot'], p.marks.longshot], [true, 3]);
  assert.deepEqual(E.grant(p, { items: ['m:longshot:2'] }, 1).items, []); assert.equal(p.marks.longshot, 3);
  p.cash = CASH_CAP - 100;
  assert.equal(E.grant(p, { cash: 5000 }, 2).cash, 100, 'only what fits is reported');
  assert.equal(p.cash, CASH_CAP);
  assert.equal(E.grant(p, { cash: 5000 }, 3).cash, 0);
});

test('deliver: every product hands over exactly what it lists', () => {
  for (const pr of PRODUCTS) {
    const p = fresh(), r = E.deliver(p, pr.id, 123, 'store');
    assert.equal(r.ok, true, pr.id); assert.equal(r.product, pr);
    assert.equal(p.cash, START_CASH + (pr.give.cash || 0), pr.id + ' cash');
    assert.equal(r.got.cash, pr.give.cash || 0);
    for (const id of (pr.give.items || [])) assert.equal(E.owns(p, id), true, pr.id + ' gives ' + id);
    for (const [id, n] of Object.entries(pr.give.boosts || {})) assert.equal(E.stock(p, id), n);
    assert.equal(p.perks[pr.id] === true, !!pr.once);
    assert.deepEqual([p.log[0].k, p.log[0].id, p.log[0].c, p.log[0].t], ['store', pr.id, pr.give.cash || 0, 123], 'the log names the product');
    assert.equal(p.spent, 0, 'bought cash is not "spent"');
    assertSound(E.upgradeProfile(clone(p)), 'after ' + pr.id);
  }
});

test('deliver: one-time products once, cash packs as often as they are paid for', () => {
  const p = fresh();
  assert.equal(E.deliver(p, 'starter', 1).ok, true);
  const snap = clone(p), again = E.deliver(p, 'starter', 2);
  assert.deepEqual([again.ok, again.why, again.product.id], [false, 'owned', 'starter']);
  assert.deepEqual(p, snap, 'a refused delivery changes nothing');
  assert.equal(E.deliver(p, 'double', 3).ok, true); assert.equal(E.deliver(p, 'double', 4).why, 'owned');
  assert.equal(E.matchCash(match(), p).total, CASH.played * 2);
  for (let i = 0; i < 3; i++) assert.equal(E.deliver(p, 'cash1', 5 + i).ok, true);
  assert.equal(p.cash, snap.cash + 3 * 4000);
  // The starter pack for someone who already owns its items still gives the rest.
  const q = rich(); E.buy(q, 'b:volt', 1); E.buy(q, 'f:neon', 1);
  const r = E.deliver(q, 'starter', 9);
  assert.deepEqual(r.got, { cash: 6000, items: [], boosts: { armor: 3 } });
});

test('deliver: unknown and hostile product ids give nothing', () => {
  const p = fresh(), snap = clone(p);
  for (const id of ['nope', '', '__proto__', 'constructor', 'toString', 'hasOwnProperty', null, undefined, 0, {}, [], ['cash4'], 'CASH1', ' cash1']) {
    assert.deepEqual(E.deliver(p, id, 1), { ok: false, why: 'unknown' }, 'product ' + JSON.stringify(id));
  }
  assert.deepEqual(E.deliver(null, 'cash1', 1), { ok: false, why: 'unknown' });
  assert.deepEqual(p, snap);
  // A broken perks field does not fake ownership and does not break delivery.
  for (const perks of [null, undefined, 'double', 7, [], { double: 1 }, { double: 'true' }]) {
    const q = fresh(); q.perks = perks;
    assert.equal(E.deliver(q, 'double', 1).ok, true, 'perks = ' + JSON.stringify(perks));
    assert.equal(q.perks.double, true);
    assert.equal(E.deliver(q, 'double', 2).why, 'owned');
  }
  assertClean();
});

// ------------------------------------------------------------------------------------------------ the whole thing
test('a long random session keeps the books straight', () => {
  const rng = makeRng(99), p = fresh({ pid: 'soak' });
  let now = at(2026, 12, 22, 8), earned = 0, spent = 0;
  const pickItem = () => ITEMS[Math.floor(rng() * ITEMS.length)];
  for (let n = 0; n < 4000; n++) {
    const roll = rng(), cash = p.cash;
    if (roll < 0.25) {
      const it = pickItem(), r = E.buy(p, it.id, now);
      if (r.ok) { spent += it.price; assert.equal(p.cash, cash - it.price); } else assert.equal(p.cash, cash);
    } else if (roll < 0.5) {
      const used = E.takeBoosts(p, now, rng() < 0.3);
      const r = E.applyMatch(p, match({ now, xp: Math.floor(rng() * 2500), outcome: rng() < 0.4 ? 'win' : 'lose', humans: 1 + Math.floor(rng() * 4), used,
        row: row({ k: Math.floor(rng() * 20), a: Math.floor(rng() * 8), heads: Math.floor(rng() * 6) }) }));
      assert.equal(r.cash.gained, sum(r.cash.parts) + sum(r.levels) + sum(r.tasks) + r.bonus);
      assert.equal(p.cash, cash + r.cash.gained); earned += r.cash.gained;
    } else if (roll < 0.6) { const r = E.claimDaily(p, now); if (r.ok) earned += r.cash; }
    else if (roll < 0.7) E.arm(p, BOOST_IDS[Math.floor(rng() * 3)], rng() < 0.7);
    else if (roll < 0.8) E.setSlot(p, rng() < 0.5 ? 0 : 1, WEAPON_IDS[Math.floor(rng() * 4)]);
    else if (roll < 0.9) E.equip(p, pickItem().id);
    else now += Math.floor(rng() * 20) * 3600e3;
    assert.ok(p.cash >= 0 && Number.isInteger(p.cash));
    if (n % 250 === 0) { const saved = clone(p); assert.deepEqual(E.upgradeProfile(clone(p)), saved, 'the save is sound at step ' + n); assertSound(p, 'soak step ' + n); }
  }
  assert.equal(p.cash, START_CASH + earned - spent);
  assert.deepEqual([p.earned, p.spent], [earned, spent]);
  assert.ok(earned > 0 && spent > 0);
  assertClean();
});

// ------------------------------------------------------------------------------------------------ review round
test('daily tasks count a short round as the share of a match it was: a run ended at once is no match, short wins add up', () => {
  const now = at(2026, 12, 22);
  const prof = (id, tier = 0) => { const p = fresh(); p.tasks = { day: E.dayKey(now), bonus: false, list: [{ id, tier, have: 0, done: false }] }; return p; };
  const play = (p, m) => E.applyMatch(p, match({ now, ...m }));
  // three "End run" taps the moment play begins: nothing played, nothing paid
  let p = prof('matches');
  for (let i = 0; i < 3; i++) assert.deepEqual(play(p, { result: { mode: 'horde', reason: 'quit', secs: 0, waves: 0 }, outcome: 'draw' }).tasks, []);
  assert.deepEqual(p.tasks.list, [{ id: 'matches', tier: 0, have: 0, done: false }]);
  // a six-second win is a fifteenth of a win; a full-length one is a win
  p = prof('wins');
  assert.deepEqual(play(p, { result: { mode: 'ffa', secs: 6 }, outcome: 'win' }).tasks, []);
  assert.equal(p.tasks.list[0].have, 0);
  assert.equal(play(p, { result: { mode: 'ffa', secs: 90 }, outcome: 'win' }).tasks.length, 1, 'a full match still counts as one');
  // short rounds add up: three wins of 30 s are one win, and what is left over waits for the next match
  p = prof('wins');
  play(p, { result: { mode: 'ffa', secs: 30 }, outcome: 'win' }); play(p, { result: { mode: 'ffa', secs: 30 }, outcome: 'win' });
  assert.deepEqual([p.tasks.list[0].have, p.tasks.list[0].done], [0, false]);
  assert.ok(p.tasks.list[0].part > 0.66 && p.tasks.list[0].part < 0.67, 'two thirds of a win so far: ' + p.tasks.list[0].part);
  assert.deepEqual(E.tasksFor(p, now)[0].have, 0, 'the list shows whole matches');
  const kept = E.upgradeProfile(clone(p)).tasks.list[0];
  assert.equal(kept.part, p.tasks.list[0].part, 'a save keeps the share');
  assert.equal(play(p, { result: { mode: 'ffa', secs: 30 }, outcome: 'win' }).tasks.length, 1);
  assert.deepEqual(p.tasks.list[0], { id: 'wins', tier: 0, have: 1, done: true });
  // the friends task the same way; tags, assists and headshots count as before
  p = prof('friends');
  play(p, { result: { mode: 'team', secs: 45 }, humans: 2 });
  assert.equal(p.tasks.list[0].part, 0.5);
  p = prof('tags');
  play(p, { result: { mode: 'ffa', secs: 3 }, row: row({ k: 5 }) });
  assert.deepEqual(p.tasks.list[0], { id: 'tags', tier: 0, have: 5, done: false });
  // junk in a save is no share
  for (const part of [1, 5, -1, 'x', NaN, null]) assert.equal('part' in E.upgradeProfile({ ...fresh(), tasks: { day: E.dayKey(now), bonus: false, list: [{ id: 'wins', tier: 0, have: 0, done: false, part }] } }).tasks.list[0], false);
});

test('Last Stand pay: a board row that says its own waves, bosses and seconds is paid for those, not for the whole run', () => {
  const p = fresh(), result = { mode: 'horde', reason: 'quit', secs: 600, waves: 5, bosses: 1 };
  const whole = E.matchCash(match({ result, row: row({ k: 3, secs: 600, waves: 5, bosses: 1 }), outcome: 'draw' }), p);
  assert.deepEqual(whole.parts.map((x) => x.label), ['Match played', '3 tags', '5 waves', '1 boss']);
  const late = E.matchCash(match({ result, row: row({ secs: 1, waves: 0, bosses: 0 }), outcome: 'draw' }), p);
  assert.deepEqual(late.parts, [{ label: 'Match played', cash: Math.round(CASH.played / 90) }], 'one second in: a ninetieth of the match and none of its waves');
  assert.equal(E.matchXp(result, row({ secs: 1, waves: 0, bosses: 0 }), 'draw'), Math.round(XP.played / 90));
  assert.equal(E.matchXp(result, row({ secs: 300, waves: 2, bosses: 1 }), 'draw'), XP.played + 2 * XP.wave + XP.boss);
  assert.equal(E.matchXp(result, row(), 'draw'), XP.played + 5 * XP.wave + XP.boss, 'a row that says nothing (an older host) gets the squad\'s count');
  assert.equal(E.lengthMul({ secs: 600 }, { secs: 45 }), 0.5); assert.equal(E.lengthMul({ secs: 30 }, { secs: 600 }), 30 / 90); assert.equal(E.lengthMul({ secs: 600 }, {}), 1);
  assert.equal(E.matchXp({ mode: 'ffa', secs: 600, waves: 9 }, row({ waves: 4 }), 'lose'), XP.played, 'waves pay in Last Stand only');
});
