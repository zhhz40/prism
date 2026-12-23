// What the shop says about a blaster (src/ui/gunfacts.js): the numbers come from the table, nothing is written by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, GUN_IDS, WEAPON_IDS, gunAt, zoneMul } from '../../src/core/const.js';
import { falloffMul } from '../../src/core/util.js';
import { facts, downs, downsTable, compare, traits, DOWN_AT } from '../../src/ui/gunfacts.js';

test('shots to down: the table, the zone and the distance decide', () => {
  assert.deepEqual(DOWN_AT, [5, 15, 30]);
  const p = WEAPONS.pulse;                                         // 22 a hit, head x4
  assert.equal(downs(p, 'body', 5), 5);
  assert.equal(downs(p, 'head', 5), 2);
  for (const id of GUN_IDS) for (const mk of [1, 2, 3]) for (const zone of ['body', 'head']) for (const m of DOWN_AT) {
    const w = gunAt(id, mk), n = downs(w, zone, m);
    if (m > w.range) { assert.equal(n, 0, id + ' cannot reach ' + m); continue; }
    const hit = w.dmg * w.pellets * zoneMul(w, zone) * falloffMul(m, w.falloff, w.range);
    assert.ok(n * hit >= 100 - 1e-6 && (n - 1) * hit < 100, `${id} ${zone} ${m} m: ${n} x ${hit}`);
  }
  assert.equal(downs(WEAPONS.longshot, 'body', 30), 1);
  assert.equal(downs(WEAPONS.scatter, 'body', 30), 0, 'out of reach');
  assert.equal(downs({ ...p, dmg: 25 }, 'body', 5), 4, 'exactly 100 is enough');
});
test('the table has a body and a head row; the blade has a quick and a slow swing, in front and from behind', () => {
  const t = downsTable(WEAPONS.pulse);
  assert.deepEqual(t.cols, ['5 m', '15 m', '30 m']);
  assert.deepEqual(t.rows.map((r) => r.k), ['Body', 'Head']);
  assert.deepEqual(t.rows[0].v, [5, 5, 5]);
  const b = downsTable(WEAPONS.edge);
  assert.deepEqual(b.cols, ['In front', 'From behind']);
  assert.deepEqual(b.rows, [{ k: 'Quick swing', v: [3, 2] }, { k: 'Heavy swing', v: [2, 1] }]);
});
test('six facts with a real number and a bar between 0 and 1; the best of all fills its bar', () => {
  const best = {};
  for (const id of WEAPON_IDS) {
    const f = facts(gunAt(id, 1));
    assert.deepEqual(f.map((x) => x.k), WEAPONS[id].melee ? ['Damage', 'Rate of fire', 'Range', 'Moving speed', 'Draw time'] : ['Damage', 'Rate of fire', 'Range', 'Control', 'Moving speed', 'Draw time']);
    for (const x of f) { assert.ok(x.v > 0 && x.v <= 1, `${id} ${x.k} ${x.v}`); assert.ok(x.t.length > 0 && !/NaN|undefined|Infinity/.test(x.t)); best[x.k] = Math.max(best[x.k] || 0, x.v); }
  }
  for (const k of ['Rate of fire', 'Range', 'Control', 'Moving speed', 'Draw time']) assert.ok(best[k] > 0.97, k + ' ' + best[k]);
  const s = facts(WEAPONS.scatter), t = facts(WEAPONS.trident);
  assert.equal(s[0].t, `${WEAPONS.scatter.dmg} × ${WEAPONS.scatter.pellets}`); assert.equal(s[4].t, '97%'); assert.equal(s[5].t, '0.65 s');
  assert.equal(facts(WEAPONS.pulse)[1].t, Math.round(60 / 0.095) + ' a min');
  assert.equal(t[1].t, Math.round(3 * 60 / 0.42) + ' a min', 'a burst counts every shot');
});
test('compare: up is better for the player, also where a smaller number is better', () => {
  const c = compare(WEAPONS.spark, WEAPONS.pulse), by = Object.fromEntries(c.map((x) => [x.k, x.d]));
  assert.equal(by['Damage'], -1); assert.equal(by['Moving speed'], 1); assert.equal(by['Draw time'], 1, 'drawn faster');
  assert.ok(compare(WEAPONS.pulse, WEAPONS.pulse).every((x) => x.d === 0));
  assert.equal(compare(WEAPONS.edge, WEAPONS.pulse).length, 5, 'only what both have');
});
test('traits say in words what the numbers do not', () => {
  assert.ok(traits(WEAPONS.trident).includes('Three-shot burst'));
  assert.ok(traits(WEAPONS.longshot).some((x) => /two steps/.test(x)));
  assert.ok(traits(WEAPONS.hush).includes('Quiet'));
  for (const id of WEAPON_IDS) assert.ok(traits(WEAPONS[id]).length >= 1 && traits(WEAPONS[id]).length <= 3, id);
});
