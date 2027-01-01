// A match alone is a fight (SPEC 6.3.1): whole matches of the people in tools/player.mjs against the real bots under the real host, how good the bots
// are and how that follows the player, how they move, and what they may never do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { PEOPLE, load, solo } from '../../tools/player.mjs';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import { GROW, ROUND, formKey, newForm, onTag, onDown, onRound, offOf } from '../../src/core/form.js';
import { BOT_LEVELS, BOT_DMG, GUN_IDS, RULES, SPACES, TICK_HZ, VERSION, WEAPONS } from '../../src/core/const.js';
import { matchCash, matchXp, tagWorth } from '../../src/core/economy.js';
import * as U from '../../src/core/util.js';
const WARN = Bots._warn;

const STEP = 1 / TICK_HZ, H = Host.H, K = await load(fileURLToPath(new URL('../..', import.meta.url)));
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), mid = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], away = (a, b) => Math.abs(U.angDiff(a, b));
const from = (p, q) => U.bearing(p.x, p.z, q.x, q.z), dist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const series = (who, set, n = 8, o = {}) => { const R = []; for (let seed = 1; seed <= n; seed++) R.push(solo(K, set, PEOPLE[who], { seed, ...o })); return { R, k: mean(R.map((r) => r.k)), d: mean(R.map((r) => r.rival)), won: mean(R.map((r) => (r.win ? 1 : 0))), skill: mean(R.map((r) => r.skill)) }; };

/** A match with somebody who stands there and turns the phone where look(t, bots, me) says; every(now) after each tick. He is whole again after every tick unless mortal. */
function stand({ role = 'solo', friend = false, mode = 'ffa', space = 'yard', bots = 1, level = 2, seed = 'a', still = false, form, world = 'ar', lives = 0 } = {}) {
  if (Host.active) Host.close(); const events = [], T = { t: 100, events, ads: false, w: 'pulse', look: () => 0, api: null, mortal: false };
  const Net = { role, id: 'host', toAll(m) { if (m.t === 'ev') for (const e of m.e) events.push({ ...e, at: H.now }); }, to() {} }, mind = still ? { init(c, api) { T.api = api; }, create(p) { p.ai = {}; }, remove() {}, tick() {}, reset() {} } : { ...Bots, init(c, api) { T.api = api; Bots.init(c, api); } };
  Host.init({ G: { paused: false }, mods: { Net, Bots: mind, Room: null }, query: new URLSearchParams('seed=' + seed) }); Host.open({ mode, world, space, mins: 30, botCount: bots, botLevel: level, hit: 'both', lives, ...(form !== undefined && { form: { [formKey({ mode, world, lives }, level)]: form } }) });
  Host.onMessage('host', { t: 'hello', pid: 'pid-host-x', name: 'me', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 9 }); if (role === 'host') { T.fix = { lat: 52, lon: 13, acc: 5, fix: true }; for (let i = 0; i < bots; i++) Host.addBot(level); }
  if (friend) Host.onMessage('ann', { t: 'hello', pid: 'pid-ann-xx', name: 'ann', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 9 });
  T.me = () => H.players.get('host'); T.bots = () => [...H.players.values()].filter((p) => p.bot);
  T.run = (secs, every) => { for (let i = 0; i < Math.round(secs * TICK_HZ); i++) { Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: U.wrap360(T.look(T.t)), pitch: 0, w: T.w, ads: T.ads, fix: false, acc: null, ...T.fix }); T.t += STEP; Host.update(T.t); if (!T.mortal && T.me().alive) T.me().hp = RULES.hp; if (every) every(H.now); } return T; };
  T.run(0.2); Host.start(); T.run(H.playAt - H.now + 0.3); assert.equal(H.phase, 'play'); return T;
}

// ---------- how a match goes ----------
test('the player that was measured wins most matches against one Veteran, but close; before, no bot ever got him', () => {
  for (const space of ['yard', 'field']) { const s = series('him', { space, botLevel: 2 }); assert.ok(s.won >= 0.85, `${space}: wins ${s.won}`); assert.ok(s.k > 19 && s.d >= 7.5 && s.d <= 15, `${space}: 20 to ${s.d.toFixed(1)}`); }
  const r = series('him', { space: 'room', botLevel: 2 }); assert.ok(r.won >= 0.85 && r.d >= 5 && r.d <= 15, `room: 20 to ${r.d.toFixed(1)}`);
});
test('Elite is hard for him, Rookie is easy, and a beginner on Rookie wins without being crushed', () => {
  for (const space of ['yard', 'field']) {
    const easy = series('him', { space, botLevel: 1 }), hard = series('him', { space, botLevel: 3 }), first = series('fresh', { space, botLevel: 1 });
    assert.ok(easy.won === 1 && easy.d < 7, `${space}: Rookie 20 to ${easy.d.toFixed(1)}`); assert.ok(hard.d >= 14, `${space}: Elite ${hard.k.toFixed(1)} to ${hard.d.toFixed(1)}`); assert.ok(first.won >= 0.85 && first.d < first.k * 0.6, `${space}: a beginner, ${first.k.toFixed(1)} to ${first.d.toFixed(1)}`);
  }
});
test('three bots at a time are no wall either', () => { const s = series('him', { space: 'yard', botLevel: 2, botCount: 3 }, 6); assert.ok(s.won >= 0.8 && s.d >= 6 && s.d < 17, `20 to ${s.d.toFixed(1)}`); });
test('a closer match is not a much longer one', () => { const s = series('him', { space: 'yard', botLevel: 2 }); assert.ok(mean(s.R.map((r) => r.secs)) < 260, mean(s.R.map((r) => r.secs)).toFixed(0) + ' s'); });

// ---------- one life each ----------
test('one life: a beginner on Rookie wins most rounds, with one, three and seven bots; the measured player about half to two thirds with three Veterans', () => {
  for (const space of ['room', 'yard', 'field']) {
    for (const botCount of [1, 3, 7]) { const s = series('fresh', { space, lives: 1, botLevel: 1, botCount }, 40); assert.ok(s.won >= 0.6, `${space}, ${botCount} Rookies: a beginner wins ${s.won}`); }
    const Q = []; for (let c = 1; c <= 16; c++) { let form = 0; for (let i = 0; i < 6; i++) { const r = solo(K, { space, lives: 1, botLevel: 2, botCount: 3 }, PEOPLE.him, { seed: c * 50 + i, form }); form = r.skill - 2; Q.push(r.win ? 1 : 0); } } assert.ok(mean(Q) >= 0.5 && mean(Q) <= 0.75, `${space}, three Veterans, six rounds in a row: he wins ${mean(Q).toFixed(2)}`);
  }
});
test('one life: only the end of a round moves the skill, and three lost in a row, or won, settle it', () => {
  for (const level of [1, 2, 3]) { const f = newForm(level, 0, true); onTag(f); onDown(f); assert.equal(f.q, level, 'nothing within the round'); for (let i = 0; i < 3; i++) onRound(f, false); assert.equal(f.q, Math.max(GROW.lo, level - 1)); assert.equal(newForm(level, offOf(f), true).q, f.q, 'the next one starts where this one ended'); const was = f.q; onRound(f, true); assert.ok(Math.abs(f.q - was - ROUND.won[level]) < 1e-9); const n = newForm(level); onRound(n, false); assert.equal(n.q, level, 'only there'); }
  const g = newForm(2, 0, true); for (let i = 0; i < 3; i++) onRound(g, true); assert.ok(g.q > 2.85);
  const W = []; for (let c = 1; c <= 24; c++) { let form = 0; for (let i = 0; i < 6; i++) { const r = solo(K, { space: 'field', lives: 1, botLevel: 2, botCount: 3 }, PEOPLE.fresh, { seed: c * 50 + i, form }); form = r.skill - 2; (W[i] = W[i] || []).push(r.win ? 1 : 0); } } assert.ok(mean(W[0]) < 0.2 && mean([...W[3], ...W[4], ...W[5]]) >= 0.3, 'a beginner who picked too much: ' + W.map((w) => mean(w).toFixed(2)).join(' '));
});
test('one life: a round he ends himself settles nothing, nor one his side wins without him', () => {
  const play = (o) => { const T = stand({ lives: 1, bots: 3, still: true, ...o }); assert.equal(H.form.one, true); return T; }, gone = (p) => { p.guardUntil = 0; p.alive = false; p.out = true; p.outAt = H.now; };
  let T = play(); Host.endNow(); T.run(0.2); assert.equal(H.phase, 'end'); assert.equal(H.form.q, 2); T = play(); T.bots().forEach(gone); T.run(0.2); assert.equal(H.phase, 'end'); assert.ok(H.form.q > 2, 'won'); T = play(); gone(T.me()); T.run(0.2); assert.equal(H.phase, 'end'); assert.ok(H.form.q < 2, 'lost');
  T = play({ mode: 'team' }); const mine = T.bots().filter((b) => b.team === T.me().team), foes = T.bots().filter((b) => b.team !== T.me().team); assert.ok(mine.length === 1 && foes.length === 2 && H.form.foes === 2 && H.form.mates === 1, 'two against two'); foes.forEach(gone); gone(T.me()); T.run(0.2); assert.equal(H.phase, 'end'); assert.equal(H.form.q, 2, 'they won it without him');
  T = play({ mode: 'team' }); T.bots().filter((b) => b.team !== T.me().team).forEach(gone); T.run(0.2); assert.ok(H.form.q > 2); T = play({ mode: 'team' }); T.bots().filter((b) => b.team === T.me().team).forEach(gone); gone(T.me()); T.run(0.2); assert.ok(H.form.q < 2);
});

// ---------- what it pays (SPEC 13.2) ----------
/** Cash and XP an hour of the measured player, 45 s between two matches, with three bots before they followed him: Rookie, Veteran, Elite (14 rows of four matches). */
const BEFORE = { room: [[14763, 78574], [14452, 76556], [14081, 74030]], yard: [[12698, 66071], [12033, 62595], [11435, 59619]], field: [[10467, 54456], [10520, 54778], [10150, 52965]] };
const pay = (r) => { const row = r.result.board.find((x) => !x.bot), outcome = r.win ? 'win' : 'lose'; return [matchCash({ result: r.result, row, outcome }).total, matchXp(r.result, row, outcome)]; };
// BEFORE was measured while 40 % of every kick lifted the view: the same person is asked again (without it he earns 0 to 2 % more)
test('an hour alone on Veteran or Elite pays about what it paid, and a harder skill no less than an easier one', () => {
  for (const space of ['room', 'yard', 'field']) { const G = [1, 2, 3].map((botLevel) => { let secs = 0; const sum = [0, 0]; for (let c = 1; c <= 8; c++) { let form = 0; for (let i = 0; i < 4; i++) { const r = solo(K, { space, botLevel, botCount: 3 }, PEOPLE.him, { seed: c * 100 + i, form, kick: 0.4 }); form = r.skill - botLevel; secs += r.secs + 45; pay(r).forEach((x, j) => { sum[j] += x; }); } } return sum.map((x) => x * 3600 / secs); });
    for (const j of [0, 1]) { for (const i of [1, 2]) { const k = G[i][j] / BEFORE[space][i][j]; assert.ok(k > 0.88 && k < 1.12, `${space}, skill ${i + 1}: ${k.toFixed(2)} of the ${j ? 'XP' : 'cash'} before`); assert.ok(G[i][j] > G[i - 1][j] * 0.97, `${space}: ${G.map((g) => g[j].toFixed(0)).join(' ')}`); } } }
});
test('what a tag is worth is counted by the skill at that moment, said with the tag, and only alone', () => {
  const tag = (T, b) => { b.guardUntil = 0; b.hp = 0.1; b.hurtBy.clear(); const me = T.me(); me.guardUntil = 0; me.reloadUntil = 0; T.look = () => from(me, b); for (let i = 0; i < 40 && b.alive; i++) { Host.onMessage('host', { t: 'fire', w: 'pulse', o: [0, 1.5, 0], d: U.dirFrom(from(me, b), 0), hits: [{ id: b.id, zone: 'body' }], n: i + 1 }); T.run(STEP); } assert.equal(b.alive, false, 'tagged'); };
  const play = (o) => { const T = stand({ still: true, level: 3, ...o }); const b = T.bots()[0]; b.x = 0; b.z = -6; T.run(0.3); T.events.length = 0; tag(T, b); T.run(0.1); const kill = T.events.find((e) => e.k === 'kill'); Host.endNow(); T.run(0.2); return { kill, result: H.result }; };
  let r = play({}); assert.equal(r.kill.worth, Math.round(tagWorth(3, 1, 0, 'yard', false) * 1000) / 1000); assert.equal(r.result.worth, r.kill.worth); r = play({ level: 1 }); assert.equal(r.kill.worth, undefined, 'a plain Rookie'); assert.equal('worth' in r.result, false);
  r = play({ role: 'host', friend: true }); assert.equal(r.kill.worth, undefined, 'with a friend here'); assert.equal('worth' in r.result, false); const T = stand({ still: true, level: 3 }); Host.endNow(); T.run(0.2); assert.equal('worth' in H.result, false, 'nobody tagged');
});

// ---------- skill that follows the player ----------
test('the skill picked is where they start; a tag of his makes them better, one of theirs milder, within a level of what was picked', () => {
  for (const level of [1, 2, 3]) {
    const f = newForm(level); assert.equal(f.q, level); onTag(f); assert.ok(f.q > level); const up = f.q - level; f.q = level; onDown(f); assert.ok(f.q < level); assert.ok(Math.abs(up / (level - f.q) - GROW.want[level]) < 1e-9, 'it rests where he goes down want times for every tag');
    for (let i = 0; i < 99; i++) onTag(f); assert.equal(f.q, Math.min(GROW.hi, level + 1)); for (let i = 0; i < 99; i++) onDown(f); assert.equal(f.q, Math.max(GROW.lo, level - 1));
  }
  for (const [level, off] of [[2, NaN], [2, undefined], ['x', 0], [0, 9], [9, -9], [2, 'a'], [2, Infinity]]) { const f = newForm(level, off); assert.ok(f.q >= GROW.lo && f.q <= GROW.hi && f.level >= 1 && f.level <= 3, JSON.stringify([level, String(off), f])); }
});
test('the next match starts most of the way to where the last one ended: a rematch, and what the page kept', () => {
  assert.equal(newForm(2, 0.5).q, 2 + 0.5 * GROW.keep); const T = stand({ still: true, form: -0.5 }); assert.ok(Math.abs(H.form.q - (2 - 0.5 * GROW.keep)) < 1e-9); H.form.q = 2.6; H.endsAt = H.now; T.run(12); assert.equal(H.phase, 'end'); Host.rematch(); T.run(0.2); assert.ok(Math.abs(H.form.q - (2 + 0.6 * GROW.keep)) < 1e-9, 'q ' + H.form.q); assert.equal(offOf({ level: 2, q: 2.6 }), 0.6);
});
test('in a match it goes both ways: up for somebody they cannot hurt, down for somebody who only goes down', () => {
  const up = series('ace', { space: 'yard', botLevel: 1 }, 3), down = series('fresh', { space: 'field', botLevel: 3 }, 3); assert.ok(up.skill > 1.4, 'ace on Rookie ends at ' + up.skill.toFixed(2)); assert.ok(down.skill < 2.6, 'a beginner on Elite ends at ' + down.skill.toFixed(2));
});
test('with friends, in Last Stand and while trying things out the bots stay exactly what was picked', () => {
  for (const o of [{ role: 'host', friend: true, bots: 2, level: 2 }, { mode: 'horde', bots: 0 }]) { const T = stand(o); T.run(8); assert.equal(H.form, null); for (const b of T.bots()) { if (b.perk) continue; assert.ok(BOT_LEVELS.includes(b.ai.lvl) && b.ai.lvl.id === b.ai.id, 'the row of the table itself'); assert.equal(b.ai.q, 0); } }
  const T = stand({ role: 'host', friend: true, level: 2 }), b = T.bots()[0]; b.guardUntil = 0; b.hp = 0.5; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: from(T.me(), b), pitch: 0, hits: [{ id: b.id, zone: 'body', dist: dist(b, T.me()) }] }); T.run(0.1); assert.equal(b.alive, false); assert.ok(Math.abs(b.respawnAt - b.downAt - RULES.respawn) < 1e-9); assert.equal(H.form, null);
  const all = Bots._row(2); for (const k of Object.keys(BOT_LEVELS[2])) assert.deepEqual(all.lvl[k], BOT_LEVELS[2][k], k);
});

// ---------- how they move ----------
test('in the open he is never a statue: he sidesteps while he shoots, turns about every second or two and keeps his speed', () => {
  for (const level of [1, 2, 3]) {
    const T = stand({ level, seed: 'm' + level }), b = T.bots()[0]; T.look = () => from(T.me(), b); T.run(4); let x = b.x, z = b.z, slow = 0, run = 0, most = 0, n = 0, turns = 0, side = 0; const v = [], shot = []; T.events.length = 0;
    T.run(60, () => { if (!b.alive) return; const d = Math.hypot(b.x - x, b.z - z) / STEP, s = Math.sign((b.x - x) * -b.z + (b.z - z) * b.x); n++; v.push(d); if (H.now - b.ai.shotAt < 0.4) shot.push(d); if (s && side && s !== side) turns++; if (s) side = s; run = d < 0.3 ? run + STEP : 0; if (d < 0.3) slow++; most = Math.max(most, run); x = b.x; z = b.z; });
    const cap = 2.2 * BOT_LEVELS[level].move * Math.min(1, SPACES.yard.fight / 12); assert.ok(shot.length > 100 && mean(shot) > cap * 0.5, `level ${level}: ${mean(shot).toFixed(2)} m/s while he shoots, at most ${cap.toFixed(2)}`); assert.ok(most < 0.8 && slow / n < 0.08, `level ${level}: still for ${most.toFixed(1)} s, ${(100 * slow / n).toFixed(0)} % of the time`); assert.ok(turns >= 15, `level ${level}: turned about ${turns} times a minute`);
  }
});
test('he comes back from another side, and two or three do not stand on top of one another', () => {
  const turned = [], gaps = []; for (const seed of ['a', 'b', 'c']) {
    const T = stand({ seed, still: true }), b = T.bots()[0]; for (let i = 0; i < 12; i++) { const was = from(T.me(), b); b.guardUntil = 0; b.hp = 0.5; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: was, pitch: 0, hits: [{ id: b.id, zone: 'body', dist: dist(b, T.me()) }] }); T.run(4.2); assert.ok(b.alive); turned.push(away(was, from(T.me(), b))); }
    const S = stand({ seed, bots: 3 }); S.run(6); S.run(40, () => { const L = S.bots().filter((q) => q.alive).map((q) => from(S.me(), q)); if (L.length === 3) gaps.push(Math.min(away(L[0], L[1]), away(L[1], L[2]), away(L[0], L[2]))); });
  }
  assert.ok(turned.filter((a) => a >= 55).length >= turned.length * 0.9, 'turns: ' + turned.map((a) => a.toFixed(0)).join(' ')); assert.ok(mid(gaps) > 28, `the nearest two are ${mid(gaps).toFixed(0)} degrees apart`);
});
test('hurt in the open he gives ground and goes the other way', () => {
  let out = 0, n = 0; for (let k = 0; k < 24; k++) { const T = stand({ seed: 'g' + k, level: 3 }), b = T.bots()[0]; T.look = () => from(T.me(), b); T.run(5); if (!b.alive) continue; const a = U.bearing(0, 0, b.x, b.z) * U.DEG; b.x = Math.sin(a) * 6; b.z = -Math.cos(a) * 6; T.run(0.5); b.hp = 45; b.lastHurtBy = 'host'; const d = dist(b, T.me()); T.run(1.6); n++; if (dist(b, T.me()) > d + 0.8) out++; }
  assert.ok(n > 20 && out >= n * 0.7, `${out} of ${n} gave ground`);
});

// ---------- fair, always ----------
test('no first shot sooner than a quarter of a second after he comes to see somebody, at any skill, and never at somebody who has just come back', () => {
  for (const [level, form] of [[1, 1], [2, 0], [3, 1]]) {
    let least = 9, guard = 9; for (const seed of ['a', 'b', 'c', 'd', 'e']) { const T = stand({ level, form, seed }), born = new Map(), up = { at: 0 }; T.look = (t) => t * 40; T.mortal = true; T.events.length = 0;
      T.run(70, () => { for (const e of T.events.splice(0)) { if (e.k === 'spawn') { if (e.id === 'host') up.at = e.at; else born.set(e.id, e.at); } if (e.k === 'shot' && e.by !== 'host' && e.hits) { if (born.has(e.by)) { least = Math.min(least, e.at - born.get(e.by)); born.delete(e.by); } if (up.at) { guard = Math.min(guard, e.at - up.at); up.at = 0; } } } for (const b of T.bots()) if (b.alive && T.me().alive && T.me().guardUntil < H.now && Math.floor(H.now * TICK_HZ) % 90 === 0) { b.guardUntil = 0; b.hp = 0.5; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: b.id, zone: 'body', dist: dist(b, T.me()) }] }); } }); }
    assert.ok(least >= 0.25, `level ${level}: ${least.toFixed(2)} s`); assert.ok(guard > RULES.spawnGuard, `level ${level}: at a player who is back after ${guard.toFixed(2)} s`);
  }
  for (let q = GROW.lo; q <= GROW.hi; q += 0.05) { const r = Bots._row(q); assert.ok(r.lvl.react >= 0.25 && r.tr.turn <= 400 && r.tr.cap <= 0.85 && r.lvl.rest[0] > 0.1, 'skill ' + q.toFixed(2)); }
});
test('a bot does no more damage a second than BOT_DMG says, at his best', () => {
  for (const seed of ['a', 'b', 'c']) { const T = stand({ level: 3, form: 1, seed, space: 'room' }), b = T.bots()[0]; T.look = () => from(T.me(), b); H.form.q = GROW.hi; T.run(4); T.events.length = 0; let all = 0; T.run(40); const L = T.events.filter((e) => e.k === 'dmg' && e.to === 'host' && WEAPONS[e.src]); for (const e of L) all += e.amt; const most = Math.max(...Object.values(BOT_DMG));
    assert.ok(all > 100, 'he does hit: ' + all); assert.ok(all / 40 < most * 0.7, `${(all / 40).toFixed(0)} a second`); for (const e of L) { const sum = L.filter((o) => o.at >= e.at && o.at < e.at + 2).reduce((s, o) => s + o.amt, 0); assert.ok(sum <= most * 2 * 1.25, `${sum.toFixed(0)} in two seconds`); } }
});
/** An Elite bot `off` degrees from the middle of what he looks at, the whole time, with and without a scope up: the first hits after the first shot, and how many land once the warning is over. */
const aside = (off, o = {}) => { const R = { first: 99, early: 0, shots: 0, hits: 0 }; for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) { const T = stand({ level: 3, seed }), b = T.bots()[0]; T.look = () => from(T.me(), b) + off; Object.assign(T, o); T.me().slots[0] = T.w; T.run(25); const S = T.events.filter((e) => e.k === 'shot' && e.by === b.id), began = S[0].at;
  for (const e of S) { const hit = !!e.hits && e.hits.length > 0, after = e.at - began; if (hit) R.first = Math.min(R.first, after); if (after < WARN - 0.05) R.early += hit; else if (after > WARN + 0.1) { R.shots++; R.hits += hit; } } } R.rate = R.hits / R.shots; return R; };
test('no shot from outside his picture without a warning, and after it they count: the same with a scope up as without', () => {
  for (const [what, off, o] of [['behind him', 180, {}], ['behind him, a scope up', 180, { ads: true }], ['at the side', 60, {}], ['just outside a rifle scope', 30, { ads: true }], ['outside a 2.4x scope', 20, { ads: true, w: 'meridian' }], ['outside a sniper scope', 14, { ads: true, w: 'longshot' }], ['outside its second step', 8, { ads: 2, w: 'longshot' }]]) {
    const R = aside(off, o); assert.equal(R.early, 0, what + ': nothing hits in the first ' + WARN + ' s'); assert.ok(R.first < WARN + 2.5, `${what}: but then it does, ${R.first.toFixed(2)} s after the first shot`); assert.ok(R.shots > 60 && R.rate > 0.25, `${what}: ${R.hits} of ${R.shots} hit after that`);
  }
  const seen = aside(8, { ads: true, w: 'longshot' }), hip = aside(30), side = aside(180), scoped = aside(180, { ads: true }); assert.ok(seen.first < WARN && hip.first < WARN, 'whoever is in the picture needs no warning'); assert.ok(Math.abs(scoped.rate - side.rate) < 0.12, `a scope is no shelter: ${scoped.rate.toFixed(2)}, ${side.rate.toFixed(2)} without`);
});
test('no single hit of a bot puts down somebody who is whole while he is alone, whatever it carries, the head included; with a friend and in Last Stand it is as it was', () => {
  const worst = (o, w) => { const T = stand({ level: 3, bots: 1, still: true, ...o }), b = T.bots()[0], me = T.me(); if (!b) return null; b.x = me.x; b.z = me.z - 3; b.slots = [w, w]; b.w = w; b.guardUntil = me.guardUntil = 0; b.overUntil = H.now + 5; me.hp = RULES.hp; me.shield = me.armor = 0;
    assert.ok(T.api.fire(b, { w, yaw: from(b, me), pitch: 0, hit: { id: 'host', zone: 'head' } }), w + ' fires'); const left = me.alive ? me.hp : 0; return { left, amt: RULES.hp - left }; };
  for (const w of GUN_IDS) for (const o of [{}, { role: 'host' }, { mode: 'team' }, { lives: 1 }]) { const r = worst(o, w); assert.ok(r.amt > 0 && r.left >= RULES.hp * 0.2 - 1e-9, `${w} ${JSON.stringify(o)}: ${r.amt}, ${r.left} left`); }
  assert.equal(worst({ role: 'host', friend: true }, 'longshot').left, 0, 'with a friend here nothing is new'); assert.ok(worst({ lives: 1 }, 'longshot').amt > worst({}, 'longshot').amt * 0.7, 'one life: all of it is halved there already, nothing more is taken off');
});
test('nobody piles up where the player comes back: while he is down they give him room, and hold their fire until his guard is over', () => {
  const near = []; for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) { const T = stand({ level: 3, bots: 4, seed }); T.run(8); for (let i = 0; i < 4; i++) { const me = T.me(); me.guardUntil = 0; me.hp = 0.5; T.mortal = true; T.run(25, () => {}); T.mortal = false; let was = T.me().alive; T.run(6, () => { const up = T.me().alive; if (up && !was) for (const b of T.bots()) if (b.alive) near.push(dist(b, T.me())); was = up; }); } }
  if (near.length) { assert.ok(Math.min(...near) > SPACES.yard.near * 0.7, 'the nearest ' + Math.min(...near).toFixed(1) + ' m'); assert.ok(mid(near) > SPACES.yard.fight, 'the middle one ' + mid(near).toFixed(1) + ' m'); } assert.ok(near.length > 8, near.length + ' looks');
});
test('no bot sees through the smoke a blast leaves; it is gone soon, and beside it he sees as ever (Last Stand goes on as it was)', () => {
  const T = stand({ still: true }), b = T.bots()[0], me = T.me(), sees = (x, z) => { b.x = x; b.z = z; return T.api.canSee(b, me); }; assert.equal(sees(0, -8), true); me.energy = 5; me.gadgetAt = 0;
  Host.onMessage('host', { t: 'use', g: 'nade', x: 0, z: -4, yaw: 0, pitch: 0 }); b.x = 6; b.z = 6; T.events.length = 0; for (let i = 0; i < 60 && !T.events.some((e) => e.k === 'boom'); i++) T.run(STEP); assert.ok(T.events.some((e) => e.k === 'boom'), 'it went off');
  assert.equal(sees(0, -8), false, 'through it'); assert.equal(T.api.canSee(me, b), false, 'nor the other way'); assert.equal(sees(7, -4), true, 'past it'); assert.equal(sees(0, 6), true); T.run(1.6); assert.equal(sees(0, -8), true, 'gone');
  const L = stand({ mode: 'horde', still: true }); for (let i = 0; i < 20 && !L.bots().length; i++) L.run(1); const w = L.bots()[0], him = L.me(); him.energy = 5; him.gadgetAt = 0; w.x = 6; w.z = 6; Host.onMessage('host', { t: 'use', g: 'nade', x: 0, z: -4, yaw: 0, pitch: 0 }); L.events.length = 0;
  for (let i = 0; i < 60 && !L.events.some((e) => e.k === 'boom'); i++) L.run(STEP); assert.ok(L.events.some((e) => e.k === 'boom')); w.x = 0; w.z = -8; assert.equal(L.api.canSee(w, him), true, 'a wave sees as before');
});
