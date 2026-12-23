// Prism Tag v2 — the host together with the real drone AI (src/host/bots.js): whole matches in every mode and both
// worlds with scripted people, checked against the books. Scenario tests with a scripted AI are in host.test.mjs.
// Run: node --test test/unit/host.soak.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { VERSION, TICK_HZ, RULES, WEAPONS, GADGETS, MODES, BOOSTS, BEAM_IDS, BOSSES, PERKS, PERK_IDS, PICK_S, CHANCE, WAVE_HP, gunAt } from '../../src/core/const.js';

const STEP = 1 / TICK_HZ;
const H = Host.H;
const TYPES = ['welcome', 'kick', 'hostbye', 'lobby', 'phase', 'snap', 'ev', 'end'];
const KINDS = ['shot', 'dmg', 'kill', 'spawn', 'reload', 'swap', 'gadget', 'boom', 'blind', 'turret', 'drop', 'zone', 'wave', 'say', 'energy', 'toast', 'perk', 'chance'];
const NUMS = ['x', 'z', 'yaw', 'pitch', 'hp', 'shield', 'energy', 'k', 'd', 'a', 'score', 'streak', 'lives'];
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

/** A person played by a script: wanders the range, shoots the nearest foe in sight, spends energy on every gadget. */
function person(id, rng, world, hitRate) {
  let goal = null, fireAt = 0;
  return () => {
    const p = H.players.get(id);
    if (!p) return;
    if (H.phase !== 'play' || !p.alive) { Host.onMessage(id, { t: 'in', x: p.x, z: p.z, yaw: p.yaw, pitch: 0, w: p.w, ads: false, fix: world === 'sim', acc: 0, seen: null }); return; }
    let x = p.x, z = p.z;
    if (world === 'sim') {
      if (!goal || U.dist2(x, z, goal.x, goal.z) < 1.5 || rng() < 0.01) goal = Arena.randomOpen('sim', rng);
      const b = U.bearing(x, z, goal.x, goal.z) * U.DEG, c = Arena.collide('sim', x + Math.sin(b) * RULES.walk * STEP, z - Math.cos(b) * RULES.walk * STEP);
      x = c.x; z = c.z;
    }
    let foe = null, near = 45;
    for (const q of H.players.values()) {
      const hostile = H.set.mode === 'horde' ? !!q.bot : !p.team || q.team !== p.team;
      const d = U.dist2(x, z, q.x, q.z);
      if (q !== p && q.alive && hostile && d < near && Arena.canSee(world, x, z, q.x, q.z)) { near = d; foe = q; }
    }
    const yaw = foe ? U.bearing(x, z, foe.x, foe.z) : p.yaw;
    Host.onMessage(id, { t: 'in', x, z, yaw, pitch: 0, w: p.w, ads: false, fix: world === 'sim', acc: 0, seen: null });
    if (!foe || H.now < fireAt) return;
    const w = WEAPONS[p.w], n = rng() < hitRate ? Math.ceil(w.pellets * (0.4 + 0.6 * rng())) : 0, hits = [];
    for (let i = 0; i < n; i++) hits.push({ id: foe.id, zone: rng() < 0.15 ? 'head' : 'body', dist: near });
    Host.onMessage(id, { t: 'fire', w: w.id, yaw, pitch: 0, hits });
    fireAt = H.now + w.gap;
    if (rng() < 0.03) Host.onMessage(id, { t: 'swap', w: p.slots[p.w === p.slots[0] ? 1 : 0] });
    if (rng() < 0.05) Host.onMessage(id, { t: 'use', g: U.pick(rng, Object.keys(GADGETS)), x: foe.x, z: foe.z, yaw, pitch: 2 });
  };
}

/** Play one whole match; every message is checked as it is sent. Returns the message stream and what happened. */
/** kit: every person brings upgraded blasters (Mk III, Mk II) and hands in a receipt for Armor and Fast Hands at GO. fair: the host's fair-play switch.
 *  lives: 1 = a one-life round (SPEC 13.2). wave: Last Stand starts at this wave (the test hook of SPEC 13.3). */
function play({ mode, world = 'sim', seed = '1', mins = 1.5, bots = 5, level = 2, guests = 0, hitRate = 0.45, idle = false, kit = false, fair = false, lives = 0, wave = 0 }) {
  if (Host.active) {                                             // a session left behind by a failed test: end it quietly
    Host.init({ G: { paused: false }, mods: { Net: { role: 'host', id: 'host', toAll() {}, to() {} }, Bots }, query: new URLSearchParams('') });
    Host.close();
  }
  const sent = [], solo = guests === 0, rng = U.makeRng(4711);
  const book = { k: {}, d: {}, a: {}, shots: {}, pulls: {}, down: new Set(), kinds: {}, says: {}, gadgets: {}, clears: 0, ends: 0, ticks: 0, playTicks: 0, closing: false,
    paid: false, fresh: new Set(), armored: 0, marks: new Set(), reloads: new Set(), spawns: {}, back: {}, perks: [], big: new Map(), targets: new Map(), waves: [], healed: 0, last: new Map(), held: null, waiting: false, waits: 0 };
  const note = (to, m) => { check(m, to); sent.push({ to, m }); };
  const check = (m) => {
    assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'wire-clean ' + m.t);
    assert.ok(TYPES.includes(m.t), 'message type ' + m.t);
    assert.equal(book.ends && m.t !== 'ev' && !book.closing ? m.t : null, null, 'nothing but keepalives after the result');
    if (m.t === 'snap') for (const q of m.players) {
      for (const k of NUMS) assert.ok(Number.isFinite(q[k]), 'snap ' + k + ' of ' + q.id + ' is ' + q[k]);
      assert.ok(q.hp >= 0 && q.hp <= (q.hpMax || RULES.hp) && q.energy >= 0 && q.energy <= RULES.energyMax && q.shield >= 0, 'in range: ' + JSON.stringify(q));
      const was = book.last.get(q.id);
      if (q.boss || q.perk || (q.bot && mode === 'horde')) assert.ok(!was || !was.alive || q.hp <= was.hp, 'nothing of a wave ever heals: ' + JSON.stringify([was, q]));
      else if (was && was.alive && q.alive && q.hp > was.hp && q.hp - was.hp <= 2) book.healed++;           // regenRate / TICK_HZ = 0.8 a tick: the slow climb, not a med kit
      book.last.set(q.id, { hp: q.hp, alive: q.alive });
      if (q.boss) { assert.ok(q.bot === 3 && q.hpMax > RULES.hp && BOSSES.some((b) => b.id === q.boss), 'a boss: ' + JSON.stringify(q)); book.big.set(q.id, q.hpMax); }
      if (q.perk) {                                                 // an upgrade target: stands where it was set down, as it was set down
        const t = book.targets.get(q.id), now = [q.perk, q.x, q.z, q.yaw, q.hp, q.hpMax, q.alive, q.bot];
        assert.ok(PERK_IDS.includes(q.perk) && q.hp === 1 && q.hpMax === 1 && q.alive && q.bot === 1, 'a target: ' + JSON.stringify(q));
        if (t) assert.deepEqual(now, t, q.id + ' never changes');
        book.targets.set(q.id, now);
      }
      assert.equal(q.alive, q.hp > 0, 'alive means health');
      assert.equal(q.acc, world === 'sim' || q.bot ? 0 : null, 'only a real-world person has a GPS error, unknown here (no fix)');
      if (world === 'sim') assert.ok(Math.abs(q.x) <= Arena.ARENA.w / 2 && Math.abs(q.z) <= Arena.ARENA.d / 2, q.id + ' is on the range');
      assert.ok([1, 2, 3].includes(q.mk) && BEAM_IDS.includes(q.beam), 'a mark and a beam: ' + JSON.stringify(q));
      if (q.bot || fair || !kit) assert.equal(q.mk, 1, 'drones, fair matches and stock players are Mk I');
      else book.marks.add(q.mk);
      if (book.fresh.has(q.id)) {                                 // the snapshot after a respawn: still guarded, so nothing was shot away (whoever fires in that tick gives the guard up)
        const armor = kit && !fair ? BOOSTS.armor.shield : 0;         // a Shield raised in the first tick back stands on top of it
        assert.ok(q.shield === armor || q.shield === armor + GADGETS.shield.absorb || (armor && !q.guard && q.shield < armor), q.id + ' comes back with' + (armor ? '' : 'out') + ' Armor: ' + q.shield);
        book.armored++;
      }
    }
    if (m.t === 'snap' && m.ents.wave) {
      const w = m.ents.wave, standing = m.players.filter((q) => q.perk).length;
      assert.ok(w.pick >= 0 && w.pick <= PICK_S && (standing > 0) === (w.pick > 0), 'targets stand exactly while the pick runs: ' + JSON.stringify(w));
      assert.equal(w.left >= m.players.filter((q) => q.bot && q.alive && !q.perk).length, true, 'targets are no drones of the wave');
      for (const id of PERK_IDS) assert.ok(w.perks[id] >= 0 && w.perks[id] <= PERKS[id].max);
    }
    if (m.t === 'snap') {                                          // a second chance on offer (SPEC 13.16): the run waits, only the offer's seconds move
      const w = m.ents.wave, on = !!w && w.chance > 0, rest = on ? JSON.stringify({ ...m, ents: { ...m.ents, wave: { ...w, chance: 0 } } }) : null;
      book.waiting = on && book.held !== null;
      if (book.waiting) { assert.equal(rest, book.held, 'while the offer stands nobody moves, nothing is hurt, scored or spent, and the clock stands'); book.waits++; }
      book.held = rest;
    }
    if (m.t === 'snap') book.fresh.clear();
    if (m.t === 'end') book.ends++;
    if (m.t !== 'ev') return;
    if (book.waiting) assert.deepEqual(m.e.filter((e) => e.k !== 'chance'), [], 'and nothing happens');
    for (const e of m.e) {
      assert.ok(KINDS.includes(e.k), 'event kind ' + e.k);
      bump(book.kinds, e.k);
      const actor = e.k === 'shot' || e.k === 'gadget' || e.k === 'reload' || e.k === 'swap' ? e.by : null;
      if (actor) assert.equal(book.down.has(actor), false, actor + ' is down and cannot ' + e.k);
      if (e.k === 'shot') { bump(book.shots, e.by); bump(book.pulls, e.by + ' ' + e.w); assert.ok(e.hits.length <= WEAPONS[e.w].pellets && e.n === WEAPONS[e.w].pellets); }
      if (e.k === 'dmg') assert.ok(e.amt >= 1 && e.hp >= 0 && e.hp <= (book.big.get(e.to) || (mode === 'horde' && !ids.includes(e.to) ? WAVE_HP : RULES.hp)) && e.absorbed >= 0 && e.absorbed <= e.amt, 'dmg ' + JSON.stringify(e));
      if (e.k === 'dmg' || e.k === 'kill') assert.equal(book.targets.has(e.to) || book.targets.has(e.by), false, 'an upgrade target is never hurt and never hurts');
      if (actor) assert.equal(book.targets.has(actor), false, 'an upgrade target does nothing');
      if (e.k === 'perk') book.perks.push(e);
      if (e.k === 'wave') book.waves.push(e);
      if (e.k === 'kill') {
        bump(book.d, e.to); book.down.add(e.to);
        if (e.by !== e.to) bump(book.k, e.by);
        for (const id of e.assists) { bump(book.a, id); assert.ok(id !== e.by && id !== e.to); }
      }
      if (e.k === 'spawn') {
        if (book.down.has(e.id)) bump(book.back, e.id);                 // set down again after being tagged out: a respawn
        book.down.delete(e.id); bump(book.spawns, e.id);
        if (world === 'sim') assert.equal(Arena.blocked('sim', e.x, e.z, 0.3), false, 'spawn in the open: ' + JSON.stringify(e));
        if (book.paid && ids.includes(e.id)) book.fresh.add(e.id);
      }
      if (e.k === 'reload') { assert.ok(e.dur > 0.5 && e.dur <= WEAPONS[e.w].reload + 1e-9, 'a reload never takes longer than stock: ' + JSON.stringify(e)); if (ids.includes(e.by)) book.reloads.add(e.w + ' ' + e.dur); }
      if (e.k === 'gadget') bump(book.gadgets, e.g);
      if (e.k === 'say') { bump(book.says, e.line); if (e.line === 'wave_clear' || e.line === 'perk') book.clears++; }
    }
  };
  const Net = { role: solo ? 'solo' : 'host', id: 'host', toAll: (m) => note(null, m), to: (id, m) => note(id, m) };
  Host.init({ G: { paused: false, test: wave > 0 }, mods: { Net, Bots }, query: new URLSearchParams('seed=' + seed) });
  const ids = ['host'];
  for (let i = 1; i <= guests; i++) ids.push('pguest' + i);
  Host.open({ mode, world, mins, botCount: bots, botLevel: level, hit: 'cam', fair, lives });
  let clock = 50;
  Host.update(clock);
  ids.forEach((id, i) => Host.onMessage(id, { t: 'hello', pid: 'pid-soak-' + i, name: 'Player ' + (i + 1), ver: VERSION, slots: i % 2 ? ['volt', 'longshot'] : ['pulse', 'scatter'], skin: 'stock', level: 2,
    ...(kit ? { mk: [3, 2], beam: 'ice', use: ['armor', 'hands'] } : {}) }));
  if (!solo && mode !== 'horde') for (let i = 0; i < bots; i++) Host.addBot(level);
  assert.equal(Host.start(), true, 'the match starts');
  if (wave) assert.equal(Host.skipToWave(wave), true);
  const people = idle ? [] : ids.map((id) => person(id, rng, world, hitRate));
  const quiet = () => { for (const id of ids) Host.onMessage(id, { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', ads: false, fix: false, acc: null, seen: null }); };
  while (H.phase !== 'end') {
    assert.ok(++book.ticks < TICK_HZ * (mins * 60 + 30), 'the match ends on time');
    if (idle) quiet(); else for (const act of people) act();
    if (kit && !book.paid && H.phase === 'play') { book.paid = true; for (const id of ids) Host.onMessage(id, { t: 'boost', use: ['armor', 'hands'] }); }
    if (!idle && H.phase === 'play' && rng() < 0.02) for (const id of ids) { const p = H.players.get(id); if (p && p.alive) Host.onMessage(id, { t: 'reload', w: p.w }); }
    const before = sent.length, playing = H.phase === 'play', onOffer = playing && !!H.ents.wave && H.ents.wave.chance > 0;
    clock += STEP; Host.update(clock);
    if (playing && !onOffer) book.playTicks++;                   // a tick with a second chance on offer is not played: the run waits (SPEC 13.16)
    const out = sent.slice(before).filter((s) => s.to === null).map((s) => s.m.t).join(' ');
    assert.match(out, /^(phase )?snap( ev)?( end)?$/, 'one snapshot and at most one event batch a tick');
  }
  for (let i = 0; i < TICK_HZ * 3; i++) { clock += STEP; Host.update(clock); }
  const result = sent.filter((s) => s.m.t === 'end')[0].m.result;
  book.closing = true;
  Host.close();
  assert.deepEqual(sent.filter((s) => s.m.t === 'hostbye').map((s) => s.to), ids.slice(1), 'closing tells every guest');
  return { sent, result, book, secs: book.playTicks * STEP, from: wave };
}

/** The result must agree with the event stream every client saw. */
function audit(g, mode) {
  const { result, book, secs } = g;
  assert.equal(book.ends, 1, 'exactly one result');
  assert.equal(result.mode, mode);
  for (const r of result.board) {
    assert.deepEqual([r.k, r.d, r.a, r.shots], [book.k[r.id] || 0, book.d[r.id] || 0, book.a[r.id] || 0, book.shots[r.id] || 0], 'the board row of ' + r.name + ' matches the events');
    assert.ok(r.hits <= r.shots && r.heads <= r.k && r.best <= r.k && r.dmg >= 0 && r.awards.length <= 1, 'row makes sense: ' + JSON.stringify(r));
    if (mode === 'ffa') assert.equal(r.score, 100 * r.k, 'free for all is scored by tags');
  }
  const scores = result.board.map((r) => r.score), one = result.board.some((r) => r.out) && mode !== 'horde';
  if (!one) assert.deepEqual(scores, scores.slice().sort((a, b) => b - a), 'sorted by score');
  assert.ok(Math.abs(result.secs - secs) <= 1 && Number.isInteger(result.secs), 'the result says how long it ran: ' + result.secs + ' of ' + secs.toFixed(1) + ' s');
  assert.equal(result.bosses, mode === 'horde' ? book.says.boss_down || 0 : 0, 'bosses brought down');
  const awards = result.board.flatMap((r) => r.awards);
  assert.equal(new Set(awards).size, awards.length, 'no award twice');
  for (const key in book.pulls) {                                // nobody fires faster than their blaster
    const w = WEAPONS[key.split(' ')[1]];
    assert.ok(book.pulls[key] <= (secs / w.gap) * (w.burst || 1) * 1.03 + 5 * (w.burst || 1), key + ': ' + book.pulls[key] + ' shots in ' + secs.toFixed(0) + ' s');
  }
  if (mode === 'team') {
    const tags = { 1: 0, 2: 0 };
    for (const r of result.board) tags[r.team] += r.k;
    assert.deepEqual(result.teamScore, tags, 'team score is team tags');
  }
  if (mode === 'horde') assert.equal(result.waves, book.clears && g.from ? g.from - 1 + book.clears : book.clears, 'waves cleared (counted on from the wave a test started at)');
  if (result.reason === 'limit') {
    const lim = MODES[mode].limit;
    assert.ok(MODES[mode].teams ? Math.max(result.teamScore[1], result.teamScore[2]) >= lim : result.board[0].k >= lim, 'the limit was reached');
  }
  return result;
}

test('practice, Free For All: a whole match with five drones adds up', () => {
  const g = play({ mode: 'ffa' }), r = audit(g, 'ffa');
  assert.ok(['time', 'limit'].includes(r.reason));
  assert.equal(r.board.length, 6);
  assert.ok(g.book.kinds.kill > 5 && g.book.kinds.shot > 300, 'drones and the player fought: ' + JSON.stringify(g.book.kinds));
  assert.ok(r.board.filter((x) => x.bot).some((x) => x.k > 0) && r.board.filter((x) => x.bot).every((x) => x.shots > 0), 'every drone fired, some scored');
  assert.equal(r.winner.draw ? null : r.winner.id, r.winner.draw ? null : r.board[0].id, 'the winner tops the board');
});

test('practice, Team Tag: seven drones, four a side', () => {
  const g = play({ mode: 'team', bots: 7 }), r = audit(g, 'team');
  assert.deepEqual([r.board.filter((x) => x.team === 1).length, r.board.filter((x) => x.team === 2).length], [4, 4]);
  assert.equal(r.board.find((x) => x.id === 'host').team, 1, 'the player is on Ember');
  assert.ok(r.teamScore[1] + r.teamScore[2] > 5);
  assert.equal(r.winner.team, r.teamScore[1] === r.teamScore[2] ? 0 : r.teamScore[1] > r.teamScore[2] ? 1 : 2);
});

test('practice, Hold The Zone: drones take and hold the zone, the score follows', () => {
  const g = play({ mode: 'zone', mins: 2.5 }), r = audit(g, 'zone');
  assert.ok(g.book.says.zone_ours >= 1 && g.book.says.zone_move >= 1, 'captures and a move: ' + JSON.stringify(g.book.says));
  assert.ok(r.teamScore[1] + r.teamScore[2] >= 10 && Math.max(r.teamScore[1], r.teamScore[2]) <= MODES.zone.limit, JSON.stringify(r.teamScore));
  assert.equal(r.board.reduce((s, x) => s + x.obj, 0) > 0, true, 'time in the zone is on the board');
});

test('practice, Last Stand: waves come until the player is out', () => {
  const g = play({ mode: 'horde', mins: 4, hitRate: 0.3 }), r = audit(g, 'horde');
  assert.ok(['wiped', 'time'].includes(r.reason));
  assert.deepEqual([r.board.length, r.board[0].id, r.winner], [1, 'host', { team: 0, id: null, draw: false }]);
  assert.ok(g.book.says.wave >= 1 && g.book.kinds.wave === g.book.says.wave);
  if (r.reason === 'wiped') assert.deepEqual([r.board[0].d, g.book.says.last_life], [MODES.horde.lives, 1], 'three lives, the last one called');
  if (r.reason === 'wiped') assert.deepEqual([g.book.kinds.chance, g.book.waits], [2, CHANCE.secs * TICK_HZ - 1], 'alone: a second chance was offered and ran out, and the run waited every tick of it');
});

test('real-world practice without GPS: all four modes play to the end around a pinned player', () => {
  for (const mode of ['ffa', 'team', 'zone', 'horde']) {
    const g = play({ mode, world: 'ar', bots: 3, mins: 1 }), r = audit(g, mode);
    assert.equal(g.sent.find((s) => s.m.t === 'phase').m.origin, null);
    assert.ok(g.book.kinds.shot > 50, mode + ': shots were fired');
    assert.ok(r.board.length >= 1);
  }
});

test('hosted match: three people and four Elite drones in Team Tag', () => {
  const g = play({ mode: 'team', guests: 2, bots: 4, level: 3 }), r = audit(g, 'team');
  assert.equal(r.board.length, 7);
  assert.equal(r.board.filter((x) => !x.bot).length, 3);
  assert.ok(Math.abs(r.board.filter((x) => x.team === 1).length - r.board.filter((x) => x.team === 2).length) <= 1, 'teams are balanced');
  assert.ok(Object.keys(g.book.gadgets).length >= 4, 'gadgets of many kinds were used: ' + JSON.stringify(g.book.gadgets));
});

test('hosted match with upgraded blasters and boosts: the books still add up, Armor at every spawn, quicker reloads', () => {
  const g = play({ mode: 'team', guests: 2, bots: 4, level: 3, kit: true }), r = audit(g, 'team');
  assert.equal(r.board.filter((x) => !x.bot).length, 3);
  assert.deepEqual([...g.book.marks].sort(), [2, 3], 'people were seen with both of their upgraded blasters');
  assert.ok(g.book.armored >= 3, `people came back with Armor (${g.book.armored} respawns checked)`);
  const quick = (id, mk) => id + ' ' + +(gunAt(id, mk).reload * BOOSTS.hands.reload).toFixed(2);
  const legal = [quick('pulse', 3), quick('scatter', 2), quick('volt', 3), quick('longshot', 2)];
  assert.ok(g.book.reloads.size >= 2 && [...g.book.reloads].every((x) => legal.includes(x)), 'every reload of a person is the upgraded one with Fast Hands: ' + [...g.book.reloads]);
});

test('the same hosted match with fair play: stock blasters, no Armor, stock reloads', () => {
  const g = play({ mode: 'team', guests: 2, bots: 4, level: 3, kit: true, fair: true }), r = audit(g, 'team');
  assert.equal(r.board.filter((x) => !x.bot).length, 3);
  assert.ok(g.book.armored >= 3, `respawns were checked (${g.book.armored})`);
  const stock = ['pulse', 'scatter', 'volt', 'longshot'].map((id) => id + ' ' + WEAPONS[id].reload);
  assert.ok(g.book.reloads.size >= 2 && [...g.book.reloads].every((x) => stock.includes(x)), 'stock reloads: ' + [...g.book.reloads]);
  assert.ok(g.sent.filter((x) => x.m.set).every((x) => x.m.set.fair === true), 'every settings message says fair');
});

test('a player who never touches the controls: Elite drones finish the match on their own', () => {
  const g = play({ mode: 'ffa', bots: 7, level: 3, idle: true, mins: 2 }), r = audit(g, 'ffa');
  const me = r.board.find((x) => x.id === 'host');
  assert.deepEqual([me.k, me.shots, me.score], [0, 0, 0]);
  assert.ok(me.d > 0 && r.board[0].bot === 3 && r.board[0].k > 3, 'the drones did the tagging');
});

test('the same seed replays the same match with the real drone AI, message for message', () => {
  const a = JSON.stringify(play({ mode: 'zone', seed: '31', mins: 1 }).sent);
  const b = JSON.stringify(play({ mode: 'zone', seed: '31', mins: 1 }).sent);
  const c = JSON.stringify(play({ mode: 'zone', seed: '32', mins: 1 }).sent);
  assert.equal(a === b, true, 'seed 31 twice');
  assert.equal(a === c, false, 'seed 32 differs');
});

// =====================================================================================================================
// One-life rounds, healing, boss waves and upgrades (SPEC 13) with the real drone AI
// =====================================================================================================================

test('one-life rounds: nobody comes back, the round ends with the last side standing, and the board lists who is still in first', () => {
  const cases = [{ mode: 'ffa', bots: 5 }, { mode: 'team', bots: 7 }, { mode: 'team', guests: 2, bots: 4, level: 3 }, { mode: 'ffa', guests: 3, bots: 2 }, { mode: 'ffa', guests: 3, bots: 0, mins: 2 },
    { mode: 'team', world: 'ar', bots: 3, mins: 1 }];
  let healed = 0;
  for (const cfg of cases) {
    const g = play({ ...cfg, lives: 1 }), r = audit(g, cfg.mode), tag = JSON.stringify(cfg), still = r.board.filter((x) => !x.out), people = r.board.filter((x) => !x.bot);
    assert.ok(g.sent.filter((x) => x.m.set).every((x) => x.m.set.lives === 1), tag + ': every settings message says one life');
    assert.ok(r.reason === 'last' && r.secs < 90, tag + ': over in ' + r.secs + ' s, long before the clock (' + r.reason + ')');
    for (const x of r.board) {
      assert.equal(g.book.back[x.id] || 0, 0, tag + ': ' + x.id + ' never comes back');
      // a drone in the real world may be brought round to the front once, at "Go" (SPEC 11.4)
      assert.ok(g.book.spawns[x.id] >= 1 && g.book.spawns[x.id] <= (cfg.world === 'ar' && x.bot ? 2 : 1), tag + ': ' + x.id + ' was set down at the start (' + g.book.spawns[x.id] + ' times)');
      assert.deepEqual([x.d, x.out], x.out ? [1, true] : [0, false], tag + ': out means tagged out once: ' + JSON.stringify(x));
    }
    assert.deepEqual(r.board.map((x) => x.out), r.board.map((x) => x.out).sort((a, b) => a - b), tag + ': still in first');
    const ks = still.map((x) => x.k);
    assert.deepEqual(ks, ks.slice().sort((a, b) => b - a), tag + ': those still in by tags');
    const sides = new Set(still.map((x) => (cfg.mode === 'team' ? x.team : x.id)));
    assert.ok(sides.size <= 1 || !still.some((x) => !x.bot), tag + ': one side left, or no person left to play on: ' + [...sides]);
    if (sides.size === 1) assert.deepEqual(r.winner, cfg.mode === 'team' ? { team: still[0].team, id: null, draw: false } : { team: 0, id: still[0].id, draw: false }, tag + ': the last side standing wins');
    else if (!r.winner.draw) assert.equal(cfg.mode === 'team' ? still.some((x) => x.team === r.winner.team) : still[0].id === r.winner.id, true, tag + ': the winner is still in');
    assert.equal(g.book.says.last_life || 0, 0, tag + ': no last-life call outside Last Stand');
    assert.equal(people.length, 1 + (cfg.guests || 0));
    healed += g.book.healed;
  }
  assert.ok(healed > 100, 'people and drones out of fire grew health back (' + healed + ' snapshots with a small climb)');
});

test('healing with respawns: a whole Team Tag match heals between fights, and nothing climbs in its final minute', () => {
  if (Host.active) Host.close();
  const g = play({ mode: 'team', bots: 7, mins: 2.5, hitRate: 0.2 }), r = audit(g, 'team');
  assert.ok(g.book.healed > 200, 'health grew back: ' + g.book.healed);
  assert.deepEqual([g.book.says.final_min, g.book.says.one_min || 0], [1, 0], 'the last minute is called as the one without healing');
  // from the call on, a living player's health only ever falls (a med kit aside: +100 at once)
  const stream = g.sent.filter((x) => x.to === null), from = stream.findIndex((x) => x.m.t === 'ev' && x.m.e.some((e) => e.k === 'say' && e.line === 'final_min'));
  const last = new Map();
  let climbs = 0, snaps = 0;
  for (const x of stream.slice(from)) {
    if (x.m.t !== 'snap') continue;
    snaps++;
    for (const q of x.m.players) { const was = last.get(q.id); if (was && was.alive && q.alive && q.hp > was.hp && q.hp - was.hp < 20) climbs++; last.set(q.id, { hp: q.hp, alive: q.alive }); }
  }
  assert.ok(snaps > 800 && climbs === 0, climbs + ' small climbs in the ' + snaps + ' snapshots of the final minute');
  assert.equal(r.reason === 'time' || r.reason === 'limit', true);
});

test('Last Stand from wave five: the boss walks in with its escorts, falls, an upgrade is taken by tagging its target, and the waves go on', () => {
  const solo = play({ mode: 'horde', mins: 4, wave: 5, hitRate: 0.9, seed: '6' }), squad = play({ mode: 'horde', mins: 4, wave: 5, hitRate: 0.7, seed: '9', guests: 2 });
  const out = play({ mode: 'horde', mins: 4, wave: 5, hitRate: 0.95, seed: '5', world: 'ar' });
  for (const [what, g, humans] of [['alone', solo, 1], ['three people', squad, 3], ['the real world', out, 1]]) {
    const r = audit(g, 'horde'), b = g.book, first = b.waves[0];
    assert.deepEqual([first.n, first.count, first.boss], [5, BOSSES[0].escorts + humans, 'anvil'], what + ': the first wave is the boss wave');
    assert.ok(b.says.boss >= 1 && b.says.boss_down >= 1 && r.bosses === b.says.boss_down, what + ': announced, and brought down ' + r.bosses + ' time(s)');
    assert.deepEqual([...b.big.values()].slice(0, 1), [Math.round(BOSSES[0].hp * (1 + 0.35 * (humans - 1)))], what + ': its health for ' + humans);
    const ops = b.perks.map((e) => e.op);
    assert.ok(ops.length >= 2 && ops.length % 2 === 0 && ops.every((op, i) => op === (i % 2 ? 'take' : 'offer')), what + ': every offer was taken: ' + ops);
    assert.equal(b.says.perk, ops.length / 2, what + ': "choose an upgrade" each time');
    assert.equal(b.targets.size, 3 * ops.length / 2, what + ': three targets an offer');
    const taken = b.perks.filter((e) => e.op === 'take'), counts = g.sent.filter((x) => x.m.t === 'snap').pop().m.ents.wave.perks;
    assert.ok(taken.every((e) => PERK_IDS.includes(e.id) && !e.by.startsWith('b')), what + ': by a person');
    for (const id of PERK_IDS) assert.equal(counts[id], taken.filter((e) => e.id === id).length, what + ': ' + id + ' stacks');
    assert.ok(b.waves.length >= 3 && b.waves.slice(1, 4).every((e, i) => e.n === 6 + i && e.boss === null), what + ': on to waves six and seven');
    assert.ok(b.waves.every((e) => (e.n % 5 === 0) === (e.boss !== null)));
    assert.ok(b.kinds.shot > 500 && r.board.length === humans);
  }
  assert.deepEqual(squad.book.waves.filter((e) => e.boss).map((e) => [e.n, e.boss]), [[5, 'anvil'], [10, 'mauler']], 'three people reach the second boss');
  assert.equal(squad.result.bosses, 2);
});
